// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"fmt"
	"net"
	"strings"
	"sync/atomic"
	"time"

	"github.com/dop251/goja"
	"github.com/lxzan/gws"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
)

const (
	webSocketCloseNoStatus = 1005 // 对方的关闭帧没有关闭代码
	webSocketCloseAbnormal = 1006 // 没有收到对方的关闭帧，或者没有建立连接
)

// webSocketCloseTimeout 是 close() 之后等待对方的时限，超过后直接断开。socket.close() 发出排队的消息与关闭帧并等待对方的关闭帧共用一个
// 时限；port.close() 的客户端可能经过较慢的网络接收，只要仍在接收排队的消息就重新计时。
var webSocketCloseTimeout = 10 * time.Second

type WsManager struct {
	ReadyState *atomic.Int64 // 当前状态，close() 也会修改它

	InvokeHook    func(rt *goja.Runtime, eventName string, args ...goja.Value)
	SetProtocol   func(rt *goja.Runtime, protocol string)
	SetReadyState func(rt *goja.Runtime, state WebSocketState)
}

// reportClosed 报告连接已经结束，每个连接只调用一次。err 不为 nil 时表示不是正常关闭，先触发 onerror 再触发 onclose。
func (m *WsManager) reportClosed(rt *goja.Runtime, code uint16, reason string, err error) {
	m.SetReadyState(rt, WebSocketReadyStateClosed)
	if err != nil {
		event := rt.NewObject()
		event.Set("type", rt.ToValue("error"))
		event.Set("error", rt.NewGoError(err))
		m.InvokeHook(rt, "onerror", event)
	}

	event := rt.NewObject()
	event.Set("type", rt.ToValue("close"))
	event.Set("code", rt.ToValue(code))
	event.Set("reason", rt.ToValue(reason))
	event.Set("wasClean", rt.ToValue(err == nil))
	m.InvokeHook(rt, "onclose", event)
}

// webSocketDialer 建立的连接在 ctx 取消时断开，包括握手期间；gws 自身只能等待握手超时。
type webSocketDialer struct {
	ctx context.Context
}

func (d webSocketDialer) Dial(network, addr string) (net.Conn, error) {
	conn, err := (&net.Dialer{Timeout: 5 * time.Second}).DialContext(d.ctx, network, addr)
	if err == nil {
		context.AfterFunc(d.ctx, func() { conn.Close() })
	}
	return conn, err
}

// webSocketServerConn 是插件服务的 WebSocket 连接，供 gws 写入。
type webSocketServerConn struct {
	net.Conn
	closing   atomic.Bool // 已开始限制等待对方的时间
	closeSent bool        // gws 在持有连接的锁时写入，每次写入一个完整的帧
}

// beginClose 在 port.close() 之后开始限制等待对方的时间，见 webSocketCloseTimeout。
func (c *webSocketServerConn) beginClose() {
	c.closing.Store(true)
	c.SetDeadline(time.Now().Add(webSocketCloseTimeout))
}

func (c *webSocketServerConn) Write(data []byte) (n int, err error) {
	if len(data) > 0 && data[0] == 0x88 { // 关闭帧
		if c.closeSent {
			// gws 收到对方对关闭帧的回应时会再发送一个关闭帧，Chromium 收到后将报告连接异常，而不是正常关闭。
			return len(data), nil
		}
		c.closeSent = true
	}
	for n < len(data) && err == nil {
		var written int
		written, err = c.Conn.Write(data[n:min(len(data), n+64*1024)])
		n += written
		if err == nil && c.closing.Load() {
			c.SetDeadline(time.Now().Add(webSocketCloseTimeout))
		}
	}
	return
}

// webSocketStateError 在调用 close() 之后或连接结束后返回错误，此时不能再发送消息与控制帧。
func webSocketStateError(state int64) error {
	if state < WebSocketReadyStateClosing {
		return nil
	}
	return fmt.Errorf("WebSocket is not open (state: %d)", state)
}

// enqueueWebSocketWrite 将控制帧的写入放入连接的发送队列，结束后在事件循环上完成 Promise。它们与消息共用一个队列，按调用顺序写出：在事件循环上
// 直接写入时，接收缓慢的对方会阻塞事件循环，关闭帧还会先于排队的消息写出，使这些消息丢失。
func enqueueWebSocketWrite(p *KernelPlugin, socket *gws.Conn, label string, write func() error, resolve, reject func(any) error) {
	socket.Async(func() {
		writeErr := write()
		p.worker.Run(func(rt *goja.Runtime) (_ any, _ error) {
			if writeErr == nil {
				if resolveErr := resolve(nil); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] %s resolve: %v", p.Name, label, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(writeErr)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] %s reject: %v", p.Name, label, rejectErr)
				}
			}
			return
		}, nil)
	})
}

// webSocketClosePayload 返回关闭帧的内容。控制帧最多 125 字节，过长的 reason 会被截断。
func webSocketClosePayload(code uint16, reason string) []byte {
	if code < 1000 {
		code = 1000
	}
	reason = strings.ToValidUTF8(reason[:min(len(reason), 123)], "")
	return append([]byte{byte(code >> 8), byte(code)}, reason...)
}

// WsEventHandler implements gws.Event with settable callback fields so closures
// capturing the JS runtime context can be assigned after the upgrader/dialer is created.
type WsEventHandler struct {
	gws.BuiltinEventHandler
	onOpen    func(*gws.Conn)
	onClose   func(*gws.Conn, error)
	onPing    func(*gws.Conn, []byte)
	onPong    func(*gws.Conn, []byte)
	onMessage func(*gws.Conn, *gws.Message)

	p *KernelPlugin
}

// webSocketMessageOf 取得 send() 要发送的消息：ArrayBuffer、TypedArray、DataView、Buffer、Blob 与 File 以二进制帧发送，其他值按
// String(value) 以文本帧发送。参数只在 send() 被调用期间有效，因此不能推迟到工作线程的任务中读取。
func webSocketMessageOf(p *KernelPlugin, rt *goja.Runtime,
	call goja.FunctionCall) (opcode gws.Opcode, data []byte, err error) {
	if len(call.Arguments) == 0 {
		err = rt.Try(func() { panic(rt.NewTypeError("send() requires the data to be sent")) })
		return
	}
	message, err := scriptDataOf(p, rt, call.Argument(0))
	return lo.Ternary(message.binary, gws.OpcodeBinary, gws.OpcodeText), message.bytes, err
}

func (h *WsEventHandler) OnOpen(socket *gws.Conn) {
	if h.onOpen != nil {
		h.onOpen(socket)
	}
}

func (h *WsEventHandler) OnClose(socket *gws.Conn, err error) {
	if h.onClose != nil {
		h.onClose(socket, err)
	}
}

func (h *WsEventHandler) OnPing(socket *gws.Conn, payload []byte) {
	if h.onPing != nil {
		h.onPing(socket, payload)
	}
}

func (h *WsEventHandler) OnPong(socket *gws.Conn, payload []byte) {
	if h.onPong != nil {
		h.onPong(socket, payload)
	}
}

func (h *WsEventHandler) OnMessage(socket *gws.Conn, message *gws.Message) {
	defer message.Close()
	if h.onMessage != nil {
		h.onMessage(socket, message)
	}
}

// invoke 在事件循环上执行 WebSocket 事件的脚本回调并等待结束。插件停止时会关闭全部连接，事件循环随后不再接受任务，不视为错误。
func (h *WsEventHandler) invoke(event string, executor TaskExecutor) {
	if _, err := h.p.worker.RunSync(executor); err != nil && !h.p.stopped() {
		logging.LogErrorf("[plugin:%s] invoke websocket.%s handler error: %v", h.p.Name, event, err)
	}
}

func (h *WsEventHandler) BindOnOpen(manager *WsManager) {
	h.onOpen = func(conn *gws.Conn) {
		h.invoke("onopen", func(rt *goja.Runtime) (_ any, _ error) {
			if manager.ReadyState.Load() > WebSocketReadyStateOpen {
				return // 已经调用 close()
			}
			manager.SetProtocol(rt, conn.SubProtocol())
			manager.SetReadyState(rt, WebSocketReadyStateOpen)
			event := rt.NewObject()
			event.Set("type", rt.ToValue("open"))
			manager.InvokeHook(rt, "onopen", event)
			return
		})
	}
}

func (h *WsEventHandler) BindOnClose(manager *WsManager) {
	h.onClose = func(conn *gws.Conn, err error) {
		h.invoke("onclose", func(rt *goja.Runtime) (_ any, _ error) {
			if closeError, ok := err.(*gws.CloseError); ok && closeError.Code != webSocketCloseAbnormal {
				code := closeError.Code
				if code == 0 {
					code = webSocketCloseNoStatus
				}
				manager.reportClosed(rt, code, string(closeError.Reason), nil)
				return
			}
			manager.reportClosed(rt, webSocketCloseAbnormal, "", fmt.Errorf("WebSocket connection failed: %w", err))
			return
		})
	}
}

func (h *WsEventHandler) BindOnPing(manager *WsManager) {
	h.onPing = func(conn *gws.Conn, payload []byte) {
		h.invoke("onping", func(rt *goja.Runtime) (_ any, _ error) {
			event := rt.NewObject()
			event.Set("type", rt.ToValue("ping"))
			event.Set("data", rt.ToValue(string(payload)))
			manager.InvokeHook(rt, "onping", event)
			return
		})
	}
}

func (h *WsEventHandler) BindOnPong(manager *WsManager) {
	h.onPong = func(conn *gws.Conn, payload []byte) {
		h.invoke("onpong", func(rt *goja.Runtime) (_ any, _ error) {
			event := rt.NewObject()
			event.Set("type", rt.ToValue("pong"))
			event.Set("data", rt.ToValue(string(payload)))
			manager.InvokeHook(rt, "onpong", event)
			return
		})
	}
}

func (h *WsEventHandler) BindOnMessage(manager *WsManager) {
	h.onMessage = func(conn *gws.Conn, message *gws.Message) {
		opcode := message.Opcode
		data := make([]byte, message.Data.Len())
		copy(data, message.Bytes()) // message.Bytes() points into gws-managed memory reclaimed by message.Close() (deferred above)
		h.invoke("onmessage", func(rt *goja.Runtime) (_ any, _ error) {
			event := rt.NewObject()
			switch opcode {
			case gws.OpcodeText:
				event.Set("type", rt.ToValue("text"))
				event.Set("data", rt.ToValue(string(data)))
			case gws.OpcodeBinary:
				event.Set("type", rt.ToValue("binary"))
				event.Set("data", rt.ToValue(rt.NewArrayBuffer(data)))
			default:
				return
			}
			manager.InvokeHook(rt, "onmessage", event)
			return
		})
	}
}
