// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"sync/atomic"

	"github.com/dop251/goja"
	"github.com/lxzan/gws"
	"github.com/siyuan-note/logging"
)

type WsManager struct {
	BufferedAmount *atomic.Int64

	InvokeHook    func(rt *goja.Runtime, eventName string, args ...goja.Value)
	SetProtocol   func(rt *goja.Runtime, protocol string)
	SetReadyState func(rt *goja.Runtime, state WebSocketState)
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
			if err != nil {
				errEvent := rt.NewObject()
				errEvent.Set("type", rt.ToValue("error"))
				errEvent.Set("error", rt.NewGoError(err))
				manager.InvokeHook(rt, "onerror", errEvent)
			}

			if closeError, ok := err.(*gws.CloseError); ok {
				manager.SetReadyState(rt, WebSocketReadyStateClosing)
				closeEvent := rt.NewObject()
				closeEvent.Set("type", rt.ToValue("close"))
				closeEvent.Set("code", rt.ToValue(closeError.Code))
				closeEvent.Set("reason", rt.ToValue(string(closeError.Reason)))
				closeEvent.Set("wasClean", rt.ToValue(manager.BufferedAmount.Load() == 0))
				manager.InvokeHook(rt, "onclose", closeEvent)
			}
			manager.SetReadyState(rt, WebSocketReadyStateClosed)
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
