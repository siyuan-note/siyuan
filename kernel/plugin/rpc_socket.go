// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/lxzan/gws"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var (
	// rpcSocketPendingLimit 是单个 RPC WebSocket 连接在 rpcBroadcastWaitLimit 内没有写出任何消息时允许积压的字节数，仍在接收的
	// 客户端允许积压到它的四倍，超出时断开连接，避免待发送的消息无限占用内存。客户端断开后不会自动重连，因此限制放得较宽，被系统
	// 挂起的页面恢复后仍能收到期间的通知。
	rpcSocketPendingLimit int64 = 64 << 20

	// rpcBroadcastWaitLimit 是 siyuan.rpc.broadcast 返回的 Promise 等待客户端接收通知的最长时间，到期后通知仍留在发送队列中。
	rpcBroadcastWaitLimit = 10 * time.Second
)

// rpcSocket 是一条入站 RPC WebSocket 连接的发送端。
type rpcSocket struct {
	conn     *gws.Conn
	name     string // 插件名称，用于日志
	pending  atomic.Int64
	progress atomic.Int64 // 最近一次写出消息或开始积压的时间（纳秒）
	stalled  atomic.Bool  // 客户端在 rpcBroadcastWaitLimit 内没有接收通知，再次写出消息前广播不再等待它
	drop     sync.Once
}

// send 按调用顺序将消息放入发送队列并立即返回，可以在事件循环上调用；写入结束（包括失败）后调用一次 done。payload 可以由多条连接
// 共享，写入结束前不能修改。
func (s *rpcSocket) send(payload []byte, done func()) {
	size, now := int64(len(payload)), time.Now().UnixNano()
	pending := s.pending.Add(size)
	if pending == size {
		s.progress.Store(now)
	}
	if pending > 4*rpcSocketPendingLimit || pending > rpcSocketPendingLimit && now-s.progress.Load() > int64(rpcBroadcastWaitLimit) {
		s.drop.Do(func() {
			logging.LogWarnf("[plugin:%s] RPC WebSocket client is not keeping up, closing the connection with %d bytes pending", s.name, pending)
			s.conn.NetConn().Close()
		})
	}
	s.conn.WriteAsync(gws.OpcodeText, payload, func(err error) {
		s.progress.Store(time.Now().UnixNano())
		s.pending.Add(-size)
		s.stalled.Store(false)
		// 连接断开后队列中剩余的消息都会以 ErrConnClosed 失败，不逐条记录。
		if err != nil && !errors.Is(err, gws.ErrConnClosed) {
			logging.LogWarnf("[plugin:%s] RPC WebSocket write failed: %s", s.name, err)
		}
		if done != nil {
			done()
		}
	})
}

// BroadcastNotification 将 JSON-RPC 2.0 通知放入全部入站 RPC WebSocket 连接的发送队列后立即返回，可以在事件循环上调用。
// 全部写入结束或等待超过 rpcBroadcastWaitLimit 后调用一次 done，调用可能发生在当前 goroutine。
func (p *KernelPlugin) BroadcastNotification(method string, params util.Optional[any], done func()) {
	notification, err := pluginRPCNotification(method, params)
	if err != nil {
		logging.LogWarnf("[plugin:%s] broadcast marshal: %s", p.Name, err)
		done()
		return
	}
	data, err := json.Marshal(apicontract.RPCNotificationMessage(notification))
	if err != nil {
		logging.LogWarnf("[plugin:%s] broadcast marshal: %s", p.Name, err)
		done()
		return
	}

	p.socketsMu.RLock()
	sockets := slices.Collect(maps.Values(p.sockets))
	p.socketsMu.RUnlock()

	written := make([]atomic.Bool, len(sockets))
	finish := sync.OnceFunc(done)
	timeout := time.AfterFunc(rpcBroadcastWaitLimit, func() {
		for i, socket := range sockets {
			if !written[i].Load() && socket.stalled.CompareAndSwap(false, true) {
				logging.LogWarnf("[plugin:%s] RPC WebSocket client did not receive a notification within %s", p.Name, rpcBroadcastWaitLimit)
			}
		}
		finish()
	})

	var waiting atomic.Int64
	waiting.Store(1) // 全部消息入队前不结束等待
	settle := func() {
		if waiting.Add(-1) == 0 {
			timeout.Stop()
			finish()
		}
	}
	for i, socket := range sockets {
		if socket.stalled.Load() {
			written[i].Store(true)
			socket.send(data, nil)
			continue
		}
		waiting.Add(1)
		socket.send(data, func() {
			written[i].Store(true)
			settle()
		})
	}
	settle()
}
