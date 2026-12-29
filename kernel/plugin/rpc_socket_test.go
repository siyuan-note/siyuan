// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"fmt"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

// startRPCSocketTest 启动插件与 RPC WebSocket 服务，返回插件与建立连接的函数。
func startRPCSocketTest(t *testing.T) (*KernelPlugin, func() *websocket.Conn) {
	t.Helper()
	p := startRuntimeTestPlugin(t, `siyuan.rpc.bind("large", (size) => "x".repeat(size));`)
	GetManager().plugins.Store(p.Name, p)
	engine := gin.New()
	engine.GET("/ws/plugin/rpc/:name", rpcWebSocketContractTestHandler)
	server := httptest.NewServer(engine)
	t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
	t.Cleanup(server.CloseClientConnections)

	dialer := websocket.Dialer{NetDial: func(network, addr string) (net.Conn, error) {
		conn, err := net.Dial(network, addr)
		if tcp, ok := conn.(*net.TCPConn); ok {
			tcp.SetReadBuffer(64 << 10) // 限制停读客户端的缓冲区，同时避免正常读取时过小窗口导致超时
		}
		return conn, err
	}}
	return p, func() *websocket.Conn {
		t.Helper()
		tracked := len(rpcSocketsOf(p))
		conn, _, err := dialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws/plugin/rpc/"+p.Name, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		waitRuntimeTest(t, "RPC connection", func() bool { return len(rpcSocketsOf(p)) == tracked+1 })
		return conn
	}
}

func rpcSocketsOf(p *KernelPlugin) (sockets []*rpcSocket) {
	p.socketsMu.RLock()
	defer p.socketsMu.RUnlock()
	for _, socket := range p.sockets {
		sockets = append(sockets, socket)
	}
	return
}

func setRPCSocketLimits(t *testing.T, pending int64, wait time.Duration) {
	t.Helper()
	oldPending, oldWait := rpcSocketPendingLimit, rpcBroadcastWaitLimit
	rpcSocketPendingLimit, rpcBroadcastWaitLimit = pending, wait
	t.Cleanup(func() { rpcSocketPendingLimit, rpcBroadcastWaitLimit = oldPending, oldWait })
}

func TestBroadcastSurvivesClientThatStopsReading(t *testing.T) {
	setRuntimeTestWorkspace(t)
	setRPCSocketLimits(t, 1<<30, 300*time.Millisecond)
	p, dial := startRPCSocketTest(t)
	healthy, stuck := dial(), dial()

	const count = 100
	received := make(chan error, 1)
	go func() {
		for i := range count {
			healthy.SetReadDeadline(time.Now().Add(5 * time.Second))
			_, payload, err := healthy.ReadMessage()
			if err == nil && !strings.HasPrefix(string(payload), fmt.Sprintf(`{"jsonrpc":"2.0","method":"event","params":[%d,`, i)) {
				err = fmt.Errorf("message %d = %.60s", i, payload)
			}
			if err != nil {
				received <- err
				return
			}
		}
		received <- nil
	}()

	evalRuntimeTest(t, p, fmt.Sprintf(`
		globalThis.settled = 0;
		globalThis.payload = "x".repeat(65536);
		for (let i = 0; i < %d; i++) { siyuan.rpc.broadcast("event", [i, payload]).then(() => { settled++; }); }
		0`, count))
	// 插件在客户端停止读取期间仍能执行其他任务，正常客户端按顺序收到全部通知。
	runtimeTestWithin(t, 2*time.Second, "unrelated task", func() { evalRuntimeTest(t, p, `0`) })
	if err := <-received; err != nil {
		t.Fatal(err)
	}
	waitRuntimeTest(t, "broadcast promises", func() bool { return evalRuntimeTest(t, p, `String(settled)`) == fmt.Sprint(count) })

	// 先确认停读客户端确实积压；不能因测试机的 TCP 缓冲区较大而跳过停读场景。
	waitRuntimeTest(t, "stalled client", func() bool {
		for _, socket := range rpcSocketsOf(p) {
			if socket.stalled.Load() {
				return true
			}
		}
		return false
	})
	// 已知停止读取的客户端不再拖慢后续广播，但连接保留，恢复读取后按顺序收到全部通知。
	start := time.Now()
	evalRuntimeTest(t, p, `siyuan.rpc.broadcast("event", ["last"]).then(() => { settled = "last"; }); 0`)
	waitRuntimeTest(t, "broadcast after stall", func() bool { return evalRuntimeTest(t, p, `String(settled)`) == "last" })
	if elapsed := time.Since(start); elapsed >= rpcBroadcastWaitLimit {
		t.Fatalf("broadcast still waited %s for the stalled client", elapsed)
	}
	stuck.SetReadDeadline(time.Now().Add(30 * time.Second))
	for i := range count + 1 {
		_, payload, err := stuck.ReadMessage()
		want := fmt.Sprintf(`"params":[%d,`, i)
		if i == count {
			want = `"params":["last"]`
		}
		if err != nil || !strings.Contains(string(payload[:min(len(payload), 80)]), want) {
			t.Fatalf("resumed client message %d = %.80s, %v", i, payload, err)
		}
	}
	waitRuntimeTest(t, "pending bytes to drain", func() bool {
		for _, socket := range rpcSocketsOf(p) {
			if socket.pending.Load() != 0 || socket.stalled.Load() {
				return false
			}
		}
		return true
	})
}

func TestRPCSocketIsDroppedAbovePendingLimit(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	setRPCSocketLimits(t, 1<<20, 300*time.Millisecond)
	for _, source := range []string{"broadcast", "reply"} {
		t.Run(source, func(t *testing.T) {
			p, dial := startRPCSocketTest(t)
			stuck := dial()
			before := strings.Count(readLog(), "not keeping up")
			for i := range 200 {
				if source == "broadcast" {
					evalRuntimeTest(t, p, `siyuan.rpc.broadcast("event", ["x".repeat(65536)]); 0`)
				} else if stuck.WriteMessage(websocket.TextMessage, fmt.Appendf(nil, `{"jsonrpc":"2.0","method":"large","params":[65536],"id":%d}`, i)) != nil {
					break // 连接已被断开
				}
			}
			waitRuntimeTest(t, "connection to be dropped", func() bool { return len(rpcSocketsOf(p)) == 0 })
			if count := strings.Count(readLog(), "not keeping up") - before; count != 1 {
				t.Fatalf("drop logged %d times, want once", count)
			}
			evalRuntimeTest(t, p, `0`)
		})
	}
}

// 读取较慢但没有停止的客户端不会因为短时间内的大量通知而断开。
func TestBroadcastKeepsSlowClient(t *testing.T) {
	setRuntimeTestWorkspace(t)
	setRPCSocketLimits(t, 1<<20, 2*time.Second)
	p, dial := startRPCSocketTest(t)
	slow := dial()
	const count = 50 // 约 3.2 MB，超过停止读取时的限制，但不到仍在接收时的限制
	evalRuntimeTest(t, p, fmt.Sprintf(`for (let i = 0; i < %d; i++) { siyuan.rpc.broadcast("event", [i, "x".repeat(65536)]); } 0`, count))
	for i := range count {
		slow.SetReadDeadline(time.Now().Add(5 * time.Second))
		if _, payload, err := slow.ReadMessage(); err != nil || !strings.Contains(string(payload[:min(len(payload), 80)]), fmt.Sprintf(`"params":[%d,`, i)) {
			t.Fatalf("message %d = %.80s, %v", i, payload, err)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(rpcSocketsOf(p)) != 1 {
		t.Fatal("slow client was disconnected")
	}
}

func TestBroadcastWithoutClientsSettles(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.result = "pending";
		siyuan.rpc.broadcast("event").then((value) => { result = String(value); });
	`)
	waitRuntimeTest(t, "broadcast promise", func() bool { return evalRuntimeTest(t, p, `result`) == "null" })
}
