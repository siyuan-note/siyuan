// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// rpcOrderTestMethods 注册记录开始顺序的方法，hold 在 finish(name) 之后才完成。
const rpcOrderTestMethods = `(async () => {
	globalThis.started = [];
	globalThis.held = {};
	globalThis.finish = (name) => { held[name](name); };
	await Promise.all([
		siyuan.rpc.bind("mark", (name) => { started.push(name); return name; }),
		siyuan.rpc.bind("hold", (name) => { started.push(name); return new Promise((resolve) => { held[name] = resolve; }); })
	]);
	return "ready";
})()`

func initRPCOrderTestMethods(t *testing.T, p *KernelPlugin) {
	t.Helper()
	// RPC 方法异步注册，必须等待两个方法均注册成功后再发送请求。
	if got := evalRuntimeTestAsync(t, p, rpcOrderTestMethods); got != "ready" {
		t.Fatalf("RPC methods not registered: %s", got)
	}
}

func writeRPCOrderTest(t *testing.T, conn *websocket.Conn, message string) {
	t.Helper()
	if err := conn.WriteMessage(websocket.TextMessage, []byte(message)); err != nil {
		t.Fatal(err)
	}
}

func readRPCOrderTest(t *testing.T, conn *websocket.Conn) string {
	t.Helper()
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, payload, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("no RPC reply: %v", err)
	}
	return string(payload)
}

func rpcOrderTestReply(name string) string {
	return fmt.Sprintf(`{"jsonrpc":"2.0","result":%q,"id":%q}`, name, name)
}

func rpcOrderTestLeases(p *KernelPlugin) (count int) {
	p.rpcWriteLeases.Range(func(_, _ any) bool { count++; return true })
	return
}

// 同一连接上未完成的调用不推迟后面的调用、批量调用与通知，它们的回复可以先于前面的调用。
func TestRPCWebSocketSlowCallDoesNotBlockLaterCalls(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p, dial := startRPCSocketTest(t)
	initRPCOrderTestMethods(t, p)
	conn := dial()

	writeRPCOrderTest(t, conn, `{"jsonrpc":"2.0","method":"hold","params":["slow"],"id":"slow"}`)
	writeRPCOrderTest(t, conn, `{"jsonrpc":"2.0","method":"mark","params":["notification"]}`)
	writeRPCOrderTest(t, conn, `{"jsonrpc":"2.0","method":"mark","params":["fast"],"id":"fast"}`)
	if got, want := readRPCOrderTest(t, conn), rpcOrderTestReply("fast"); got != want {
		t.Fatalf("reply = %s, want %s", got, want)
	}
	writeRPCOrderTest(t, conn, `[{"jsonrpc":"2.0","method":"mark","params":["batch"],"id":"batch"}]`)
	if got, want := readRPCOrderTest(t, conn), "["+rpcOrderTestReply("batch")+"]"; got != want {
		t.Fatalf("batch reply = %s, want %s", got, want)
	}
	evalRuntimeTest(t, p, `finish("slow"); 0`)
	if got, want := readRPCOrderTest(t, conn), rpcOrderTestReply("slow"); got != want {
		t.Fatalf("slow reply = %s, want %s", got, want)
	}
	if got := evalRuntimeTest(t, p, `started.join()`); got != "slow,notification,fast,batch" {
		t.Fatalf("start order = %s", got)
	}
}

// 同一连接上的通知与调用按发送顺序开始执行，批量中的各项按数组顺序开始执行并保持回复顺序。
func TestRPCWebSocketStartsCallsInOrder(t *testing.T) {
	setRuntimeTestWorkspace(t)
	const count = 500
	for _, kind := range []string{"notification", "call", "mixed", "batch"} {
		t.Run(kind, func(t *testing.T) {
			p, dial := startRPCSocketTest(t)
			initRPCOrderTestMethods(t, p)
			conn := dial()

			var messages, replies, order []string
			for i := range count {
				name := fmt.Sprint(i)
				order = append(order, name)
				if kind == "notification" || kind != "call" && i%2 == 0 {
					messages = append(messages, fmt.Sprintf(`{"jsonrpc":"2.0","method":"mark","params":[%q]}`, name))
				} else {
					messages = append(messages, fmt.Sprintf(`{"jsonrpc":"2.0","method":"mark","params":[%q],"id":%q}`, name, name))
					replies = append(replies, rpcOrderTestReply(name))
				}
			}
			if kind == "batch" {
				messages, replies = []string{"[" + strings.Join(messages, ",") + "]"}, []string{"[" + strings.Join(replies, ",") + "]"}
			}
			go func() {
				for _, message := range messages {
					if conn.WriteMessage(websocket.TextMessage, []byte(message)) != nil {
						return
					}
				}
			}()

			waiting := map[string]bool{}
			for _, reply := range replies {
				waiting[reply] = true
			}
			for range replies {
				reply := readRPCOrderTest(t, conn)
				if !waiting[reply] {
					t.Fatalf("unexpected reply: %.200s", reply)
				}
				delete(waiting, reply)
			}
			waitRuntimeTest(t, "all calls", func() bool { return evalRuntimeTest(t, p, `String(started.length)`) == fmt.Sprint(count) })
			started := strings.Split(evalRuntimeTest(t, p, `started.join()`), ",")
			for i := range order {
				if started[i] != order[i] {
					t.Fatalf("message %s started at position %d, want %s", started[i], i, order[i])
				}
			}
		})
	}
}

// 同时进行的调用各自持有写入租约，准入逐次检查；断开连接不会提前释放仍在执行的方法的租约。
func TestRPCWebSocketConcurrentCallsKeepLeases(t *testing.T) {
	setRuntimeTestWorkspace(t)
	oldReadOnly, oldLangs := util.ReadOnly, util.Langs
	util.Langs = map[string]map[int]string{"en": {34: "Read only"}}
	t.Cleanup(func() { util.ReadOnly, util.Langs = oldReadOnly, oldLangs })
	p, dial := startRPCSocketTest(t)
	initRPCOrderTestMethods(t, p)
	conn := dial()

	for _, name := range []string{"first", "second", "third"} {
		writeRPCOrderTest(t, conn, fmt.Sprintf(`{"jsonrpc":"2.0","method":"hold","params":[%q],"id":%q}`, name, name))
	}
	waitRuntimeTest(t, "three running calls", func() bool { return evalRuntimeTest(t, p, `started.join()`) == "first,second,third" })
	if leases := rpcOrderTestLeases(p); leases != 3 {
		t.Fatalf("three running calls hold %d leases", leases)
	}

	setReadOnly := func(value bool) {
		if _, err := p.worker.RunSync(func(*goja.Runtime) (any, error) { util.ReadOnly = value; return nil, nil }); err != nil {
			t.Fatal(err)
		}
	}
	setReadOnly(true)
	writeRPCOrderTest(t, conn, `{"jsonrpc":"2.0","method":"mark","params":["denied"],"id":"denied"}`)
	var denied JsonRpcErrorResponse
	if reply := readRPCOrderTest(t, conn); json.Unmarshal([]byte(reply), &denied) != nil || denied.ID != "denied" || denied.Error == nil || !strings.Contains(fmt.Sprint(denied.Error.Data), "Read only") {
		t.Fatalf("read-only call was admitted: %s", reply)
	}
	setReadOnly(false)

	evalRuntimeTest(t, p, `finish("second"); 0`)
	if got, want := readRPCOrderTest(t, conn), rpcOrderTestReply("second"); got != want {
		t.Fatalf("reply = %s, want %s", got, want)
	}
	if leases := rpcOrderTestLeases(p); leases != 2 {
		t.Fatalf("two running calls hold %d leases", leases)
	}

	conn.Close()
	waitRuntimeTest(t, "disconnect during running calls", func() bool { return len(rpcSocketsOf(p)) == 0 })
	if leases := rpcOrderTestLeases(p); leases != 2 {
		t.Fatalf("disconnect left %d leases for two running calls", leases)
	}
	evalRuntimeTest(t, p, `finish("first"); finish("third"); 0`)
	waitRuntimeTest(t, "leases to be released", func() bool { return rpcOrderTestLeases(p) == 0 })
}

// 停止插件时，同一连接上未完成的调用全部结束等待，连接关闭，租约释放。
func TestRPCWebSocketConcurrentCallsEndWithPlugin(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p, dial := startRPCSocketTest(t)
	initRPCOrderTestMethods(t, p)
	conn := dial()
	for i := range 3 {
		writeRPCOrderTest(t, conn, fmt.Sprintf(`{"jsonrpc":"2.0","method":"hold","params":["%d"],"id":%d}`, i, i))
	}
	waitRuntimeTest(t, "three running calls", func() bool { return evalRuntimeTest(t, p, `started.join()`) == "0,1,2" })
	if !runtimeTestCalls("startRpcMethod") {
		t.Fatal("no goroutine waits for the running calls")
	}

	runtimeTestWithin(t, 5*time.Second, "plugin stop", func() { p.stop() })
	waitRuntimeTest(t, "waiting goroutines to exit", func() bool { return !runtimeTestCalls("startRpcMethod") })
	if leases := rpcOrderTestLeases(p); leases != 0 {
		t.Fatalf("stopped plugin holds %d leases", leases)
	}
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		if _, _, err := conn.ReadMessage(); err != nil { // 关闭前可能收到取消错误的回复
			if netErr, ok := err.(net.Error); ok && netErr.Timeout() {
				t.Fatal("plugin stop did not close the connection")
			}
			break
		}
	}
}

// 停止插件时，排队的调用立即以错误结束，不推迟 onunload；已收到的通知仍在 onunload 之前执行。
func TestRPCQueuedCallsDoNotDelayUnload(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPluginOnce(t, `
		let notified = false;
		siyuan.rpc.bind("busy", () => { for (const end = Date.now() + 50; Date.now() < end;) {} });
		siyuan.rpc.bind("notify", () => { notified = true; });
		siyuan.plugin.lifecycle.onunload = () => siyuan.storage.put("unloaded.txt", String(notified));`)

	const count = 200 // 全部执行需要 10 秒，超过 onunload 开始前最多等待的 5 秒
	calls := strings.Repeat(`{"jsonrpc":"2.0","method":"busy","id":1},`, count)
	parsed := parseRpcRequests([]byte("[" + calls + `{"jsonrpc":"2.0","method":"notify"}]`))
	wait := p.startRpcRequests(p.context, parsed.Requests)
	runtimeTestWithin(t, 10*time.Second, "stop", func() { p.stop() })

	if data, err := os.ReadFile(filepath.Join(p.storageDir, "unloaded.txt")); err != nil || string(data) != "true" {
		t.Errorf("onunload saved %q, %v", data, err)
	}
	last := wait()[count-1]
	if last.Error == nil || !strings.Contains(fmt.Sprint(last.Error.Error.Data), "not running") {
		t.Errorf("last queued call = %+v", last)
	}
}
