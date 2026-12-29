// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// connectionTestScript 提供记录事件的函数，每条记录都以 readyState 是否全等于标准中的数值来描述状态。
const connectionTestScript = `
	globalThis.logs = {};
	const stateOf = (target) => ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].find((_, i) => target.readyState === i);
	globalThis.record = (name, line) => (logs[name] ??= []).push(line);
	globalThis.socket = async (name, path) => {
		const s = await siyuan.client.socket(path);
		s.onopen = () => record(name, "open " + stateOf(s));
		s.onmessage = (e) => record(name, "message " + stateOf(s) + " " + e.data);
		s.onerror = (e) => record(name, "error " + stateOf(s) + " " + (e.error instanceof Error));
		s.onclose = (e) => record(name, ["close", stateOf(s), e.code, JSON.stringify(e.reason), e.wasClean].join(" "));
		return s;
	};
	globalThis.events = async (name, path) => {
		const es = await siyuan.client.event(path);
		const state = () => ["CONNECTING", "OPEN", "CLOSED"].find((_, i) => es.readyState === i);
		record(name, "created " + state());
		es.onopen = () => record(name, "open " + state());
		es.onmessage = (e) => record(name, "message " + state() + " " + JSON.stringify([e.type, e.data.length > 99 ? e.data.length : e.data, e.lastEventId]));
		es.onerror = (e) => record(name, "error " + state() + " " + e.error.message);
		es.onclose = () => record(name, "close " + state());
		return es;
	};
`

// startConnectionTest 启动由 handler 处理请求的内核替身，以及能够连接它的插件。
func startConnectionTest(t *testing.T, handler http.Handler) *KernelPlugin {
	t.Helper()
	setRuntimeTestWorkspace(t)
	server := httptest.NewServer(handler)
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})
	serverURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	originalPort := util.ServerPort
	util.ServerPort = serverURL.Port()
	t.Cleanup(func() { util.ServerPort = originalPort })
	return startRuntimeTestPlugin(t, connectionTestScript)
}

// connectionTestLog 返回脚本以 name 记录的事件。
func connectionTestLog(t *testing.T, p *KernelPlugin, name string) (lines []string) {
	t.Helper()
	if err := json.Unmarshal([]byte(evalRuntimeTest(t, p, fmt.Sprintf(`JSON.stringify(logs[%q] ?? [])`, name))), &lines); err != nil {
		t.Fatal(err)
	}
	return
}

// waitConnectionTestLog 等待出现以 prefix 开头的事件，返回到此为止的全部事件。
func waitConnectionTestLog(t *testing.T, p *KernelPlugin, name, prefix string) (lines []string) {
	t.Helper()
	waitRuntimeTest(t, name+": "+prefix, func() bool {
		lines = connectionTestLog(t, p, name)
		return slices.ContainsFunc(lines, func(line string) bool { return strings.HasPrefix(line, prefix) })
	})
	return
}

// acceptWebSocket 返回接受连接并交给 handle 的处理函数。
func acceptWebSocket(handle func(conn *websocket.Conn)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		handle(conn)
	}
}

// readWebSocket 读取消息直到连接结束；gorilla/websocket 在读取时回应对方的关闭帧。
func readWebSocket(conn *websocket.Conn) (messages []string, err error) {
	for {
		_, data, readErr := conn.ReadMessage()
		if readErr != nil {
			return messages, readErr
		}
		messages = append(messages, string(data))
	}
}

func TestClientSocketReportsEveryEnding(t *testing.T) {
	const text, closing = websocket.TextMessage, websocket.CloseMessage
	mux := http.NewServeMux()
	received := make(chan error, 1)
	mux.HandleFunc("/own-close", acceptWebSocket(func(conn *websocket.Conn) {
		_, err := readWebSocket(conn)
		received <- err
	}))
	mux.HandleFunc("/server-close", acceptWebSocket(func(conn *websocket.Conn) {
		conn.WriteMessage(text, []byte("a"))
		conn.WriteMessage(text, []byte("b"))
		conn.WriteMessage(closing, websocket.FormatCloseMessage(4000, "done"))
		readWebSocket(conn)
	}))
	mux.HandleFunc("/server-close-empty", acceptWebSocket(func(conn *websocket.Conn) {
		conn.WriteMessage(closing, nil)
		readWebSocket(conn)
	}))
	// /ws/network/proxy 以这样的关闭帧转告目标连接已经中断。
	mux.HandleFunc("/server-close-abnormal", acceptWebSocket(func(conn *websocket.Conn) {
		conn.WriteMessage(closing, []byte{1006 >> 8, 1006 & 0xff})
		readWebSocket(conn)
	}))
	mux.HandleFunc("/drop", acceptWebSocket(func(conn *websocket.Conn) { conn.WriteMessage(text, []byte("a")) }))
	mux.HandleFunc("/drop-after-close", acceptWebSocket(func(conn *websocket.Conn) {
		conn.SetCloseHandler(func(int, string) error { return nil }) // 不回应关闭帧，直接断开
		readWebSocket(conn)
	}))
	mux.HandleFunc("/unauthorized", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) })
	p := startConnectionTest(t, mux)

	tests := map[string]struct {
		onopen string
		want   []string
	}{
		"own-close": {`record("own-close", "before " + s.readyState); s.close(3001, "bye"); record("own-close", "after " + s.readyState); s.close(3002);`,
			[]string{"open OPEN", "before 1", "after 2", `close CLOSED 3001 "" true`}},
		"server-close":          {``, []string{"open OPEN", "message OPEN a", "message OPEN b", `close CLOSED 4000 "done" true`}},
		"server-close-empty":    {``, []string{"open OPEN", `close CLOSED 1005 "" true`}},
		"server-close-abnormal": {``, []string{"open OPEN", "error CLOSED true", `close CLOSED 1006 "" false`}},
		"drop":                  {``, []string{"open OPEN", "message OPEN a", "error CLOSED true", `close CLOSED 1006 "" false`}},
		"drop-after-close":      {`s.close();`, []string{"open OPEN", "error CLOSED true", `close CLOSED 1006 "" false`}},
		"unauthorized":          {``, []string{"error CLOSED true", `close CLOSED 1006 "" false`, "rejected unexpected status code: 401"}},
	}
	for name, test := range tests {
		evalRuntimeTest(t, p, fmt.Sprintf(`socket(%[1]q, "/" + %[1]q).then(async (s) => {
			const log = s.onopen;
			s.onopen = () => { log(); %[2]s };
			await s.open().catch((e) => record(%[1]q, "rejected " + e.message));
			globalThis.sockets = {...globalThis.sockets, [%[1]q]: s};
		}); 0`, name, test.onopen))
	}
	for name := range tests {
		waitConnectionTestLog(t, p, name, "close ")
	}
	evalRuntimeTest(t, p, `for (const s of Object.values(sockets)) { s.close(); } 0`)
	time.Sleep(50 * time.Millisecond) // 重复的事件会在此期间出现
	for name, test := range tests {
		if got := connectionTestLog(t, p, name); !slices.Equal(got, test.want) {
			t.Errorf("%s: events = %q, want %q", name, got, test.want)
		}
	}
	var closeError *websocket.CloseError
	if err := <-received; !errors.As(err, &closeError) || closeError.Code != 3001 || closeError.Text != "bye" {
		t.Errorf("server received %v, want the code and reason passed to close()", err)
	}
}

func TestClientSocketReadyStateAfterOpen(t *testing.T) {
	p := startConnectionTest(t, acceptWebSocket(func(conn *websocket.Conn) { readWebSocket(conn) }))
	evalRuntimeTest(t, p, `(async () => {
		const s = await siyuan.client.socket("/");
		const states = [s.readyState];
		await s.open();
		states.push(s.readyState);
		s.onopen = () => {
			states.push(s.readyState);
			record("states", JSON.stringify(states));
		};
	})(); 0`)
	if got := waitConnectionTestLog(t, p, "states", "[")[0]; got != "[0,1,1]" {
		t.Fatalf("readyState = %s", got)
	}
}

func TestClientSocketCloseWhileConnecting(t *testing.T) {
	requested, released := make(chan struct{}), make(chan struct{})
	p := startConnectionTest(t, http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/connecting" {
			close(requested)
			defer close(released)
		}
		<-r.Context().Done() // 不完成握手
	}))
	start := time.Now()
	evalRuntimeTest(t, p, `
		socket("connecting", "/connecting").then((s) => {
			s.open().catch((e) => record("connecting", "rejected " + e.message.includes("before the connection was established")));
			globalThis.closeConnecting = () => { s.close(); record("connecting", "after " + s.readyState); s.close(); };
		});
		socket("same-task", "/").then((s) => {
			s.open().catch(() => record("same-task", "rejected"));
			s.close();
		});
		socket("unopened", "/").then(async (s) => {
			await s.close();
			record("unopened", "after " + s.readyState);
			await s.open().catch(() => record("unopened", "rejected"));
		});
		0`)
	sseTestWait(t, requested, "the handshake request")
	evalRuntimeTest(t, p, `closeConnecting(); 0`)
	for name, want := range map[string][]string{
		"connecting": {"after 2", "error CLOSED true", `close CLOSED 1006 "" false`, "rejected true"},
		"same-task":  {"error CLOSED true", `close CLOSED 1006 "" false`, "rejected"},
		"unopened":   {"after 3", "rejected"},
	} {
		if got := waitConnectionTestLog(t, p, name, "rejected"); !slices.Equal(got, want) {
			t.Errorf("%s: events = %q, want %q", name, got, want)
		}
	}
	sseTestWait(t, released, "the abandoned handshake to be disconnected")
	if elapsed := time.Since(start); elapsed > 4*time.Second {
		t.Errorf("closing took %s, want no wait for the handshake timeout", elapsed)
	}
}

func TestClientSocketCloseSendsQueuedMessages(t *testing.T) {
	const count = 50
	type result struct {
		messages []string
		err      error
	}
	results := make(chan result, 1)
	p := startConnectionTest(t, acceptWebSocket(func(conn *websocket.Conn) {
		conn.WriteMessage(websocket.TextMessage, []byte("unread")) // 客户端断开时尚未读取的数据不能使消息丢失
		messages, err := readWebSocket(conn)
		results <- result{messages, err}
	}))
	evalRuntimeTest(t, p, fmt.Sprintf(`socket("queued", "/").then(async (s) => {
		await s.open();
		for (let i = 0; i < %d; i++) { s.send("x".repeat(10000)).catch((e) => record("queued", "send rejected " + e.message)); }
		await s.close(4001, "多".repeat(60));
		record("queued", "closed");
	}); 0`, count))
	waitConnectionTestLog(t, p, "queued", `close CLOSED 4001 "" true`)
	received := <-results
	var closeError *websocket.CloseError
	if len(received.messages) != count || !errors.As(received.err, &closeError) || closeError.Text != strings.Repeat("多", 41) {
		t.Errorf("server received %d messages and %v", len(received.messages), received.err)
	}
	for _, line := range connectionTestLog(t, p, "queued") {
		if strings.HasPrefix(line, "send rejected") {
			t.Error(line)
		}
	}
}

// 空消息不占用 bufferedAmount，关闭帧仍须在它们之后发送。
func TestClientSocketCloseSendsEmptyMessages(t *testing.T) {
	const count = 600
	received := make(chan string, 1)
	p := startConnectionTest(t, acceptWebSocket(func(conn *websocket.Conn) {
		messages, err := readWebSocket(conn)
		received <- fmt.Sprintf("%d messages, %v", len(messages), err)
	}))
	evalRuntimeTest(t, p, fmt.Sprintf(`socket("empty", "/").then(async (s) => {
		await s.open();
		const sent = Array.from({length: %d}, () => s.send(""));
		s.close(4001, "bye");
		record("empty", "sent " + (await Promise.allSettled(sent)).filter((r) => r.status === "fulfilled").length);
	}); 0`, count))
	if got, want := <-received, fmt.Sprintf("%d messages, websocket: close 4001: bye", count); got != want {
		t.Errorf("server received %s, want %s", got, want)
	}
	if got, want := waitConnectionTestLog(t, p, "empty", "sent")[0], fmt.Sprintf("sent %d", count); got != want {
		t.Errorf("promises: %s, want %s", got, want)
	}
}

// 对方不读取时，控制帧与消息一起排队，不占用事件循环。
func TestClientSocketControlFramesDoNotBlock(t *testing.T) {
	const size = 16 << 20 // 超过连接的缓冲区
	started, release := make(chan struct{}), make(chan struct{})
	received := make(chan string, 1)
	p := startConnectionTest(t, acceptWebSocket(func(conn *websocket.Conn) {
		var frames []string
		conn.SetPingHandler(func(data string) error { frames = append(frames, "ping "+data); return nil })
		conn.SetPongHandler(func(data string) error { frames = append(frames, "pong "+data); return nil })
		_, reader, err := conn.NextReader()
		close(started) // 消息的开头已经到达，其余部分仍在写入
		<-release
		if err == nil {
			var n int64
			n, err = io.Copy(io.Discard, reader)
			frames = append(frames, fmt.Sprintf("%d bytes", n))
		}
		if err == nil {
			_, err = readWebSocket(conn)
		}
		received <- fmt.Sprintf("%s, %v", strings.Join(frames, ", "), err)
	}))
	resume := sync.OnceFunc(func() { close(release) })
	defer resume()
	evalRuntimeTest(t, p, fmt.Sprintf(`socket("busy", "/").then(async (s) => {
		globalThis.s = s;
		await s.open();
		s.send("x".repeat(%d));
	}); 0`, size))
	sseTestWait(t, started, "the message")
	serviceTestEval(t, p, `s.ping("a").then(() => record("busy", "ping")); s.pong("b").then(() => record("busy", "pong")); 0`)
	serviceTestEval(t, p, `record("busy", "peer reads"); 0`)
	resume()
	if got, want := waitConnectionTestLog(t, p, "busy", "pong"), []string{"open OPEN", "peer reads", "ping", "pong"}; !slices.Equal(got, want) {
		t.Errorf("events = %q, want %q", got, want)
	}
	evalRuntimeTest(t, p, `s.close(4001, "bye"); 0`)
	if got, want := <-received, fmt.Sprintf("%d bytes, ping a, pong b, websocket: close 4001: bye", size); got != want {
		t.Errorf("server received %s, want %s", got, want)
	}
}

func TestClientSocketCloseWithoutAnswer(t *testing.T) {
	original := webSocketCloseTimeout
	webSocketCloseTimeout = 100 * time.Millisecond
	t.Cleanup(func() { webSocketCloseTimeout = original })
	release := make(chan struct{})
	p := startConnectionTest(t, acceptWebSocket(func(*websocket.Conn) { <-release }))
	t.Cleanup(func() { close(release) })
	evalRuntimeTest(t, p, `socket("silent", "/").then((s) => { s.open(); s.onopen = () => s.close(); }); 0`)
	want := []string{"error CLOSED true", `close CLOSED 1006 "" false`}
	if got := waitConnectionTestLog(t, p, "silent", "close"); !slices.Equal(got, want) {
		t.Fatalf("events = %q, want %q", got, want)
	}
}

// 在 onunload 中调用 close() 而没有返回它的 Promise 时，此前的消息与关闭帧仍会送达，连接也不会一直保留。
func TestClientSocketCloseInUnload(t *testing.T) {
	const size = 16 << 20 // 超过连接的缓冲区
	original := webSocketCloseTimeout
	t.Cleanup(func() { webSocketCloseTimeout = original })
	for _, tt := range []struct {
		name, script string
		timeout      time.Duration
		answer       bool
		want         string
	}{
		{"idle", `s.close(4001, "bye");`, original, true, "0 bytes, websocket: close 4001: bye"},
		{"queued", fmt.Sprintf(`s.send("x".repeat(%d)); s.close(4001, "bye");`, size), original, true, fmt.Sprintf("%d bytes, websocket: close 4001: bye", size)},
		{"silent", `s.close(4001, "bye");`, 500 * time.Millisecond, false, "0 bytes, websocket: close 4001: bye"},
		{"busy", `s.close(4001, "bye"); for (;;) {}`, original, true, "0 bytes, websocket: close 1006 (abnormal closure): unexpected EOF"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			webSocketCloseTimeout = tt.timeout
			if tt.name == "busy" {
				setLifecycleTestLimits(t)
			}
			stopped, received := make(chan struct{}), make(chan string, 1)
			p := startConnectionTest(t, acceptWebSocket(func(conn *websocket.Conn) {
				<-stopped // 插件停止后才开始读取
				if !tt.answer {
					conn.SetCloseHandler(func(int, string) error { return nil })
				}
				messages, err := readWebSocket(conn)
				io.Copy(io.Discard, conn.NetConn()) // 等待对方断开
				received <- fmt.Sprintf("%d bytes, %v", len(strings.Join(messages, "")), err)
			}))
			evalRuntimeTest(t, p, `socket("unload", "/").then((s) => {
				siyuan.plugin.lifecycle.onunload = () => { `+tt.script+` };
				s.open();
			}); 0`)
			waitConnectionTestLog(t, p, "unload", "open")
			p.stop()
			close(stopped)
			select {
			case got := <-received:
				if got != tt.want {
					t.Errorf("server received %s, want %s", got, tt.want)
				}
			case <-time.After(5 * time.Second):
				t.Error("the connection was not closed")
			}
		})
	}
}

// 插件服务的 WebSocket 端口与 siyuan.client.socket 使用同一套事件。
func TestServicePortReportsClose(t *testing.T) {
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	p := startConnectionTest(t, engine)
	GetManager().plugins.Store(p.Name, p)
	t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
	evalRuntimeTest(t, p, `
		siyuan.server.private.ws.handler = ({port, url}) => {
			const name = "port?" + url.search;
			port.onopen = () => {
				record(name, "open " + (port.readyState === 1));
				if (url.search === "server") { port.close(4002, "by server"); }
			};
			port.onerror = () => record(name, "error");
			port.onclose = (e) => record(name, ["close", port.readyState === 3, e.code, e.reason, e.wasClean].join(" "));
		};
		socket("by-server", "/plugin/private/runtime-test/ws?server").then((s) => s.open());
		socket("by-client", "/plugin/private/runtime-test/ws?client").then(async (s) => { await s.open(); s.close(4003, "by client"); });
		0`)
	for name, want := range map[string]string{
		"by-server":   `close CLOSED 4002 "by server" true`,
		"by-client":   `close CLOSED 4003 "" true`,
		"port?server": "close true 4002  true",
		"port?client": "close true 4003 by client true",
	} {
		got := waitConnectionTestLog(t, p, name, "close")
		if got[len(got)-1] != want || slices.ContainsFunc(got, func(line string) bool { return strings.HasPrefix(line, "error") }) {
			t.Errorf("%s: events = %q, want a final %q and no error", name, got, want)
		}
	}
}

// writeEventStream 发送响应头与 chunks，每段立即发出。
func writeEventStream(w http.ResponseWriter, chunks ...string) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	w.(http.Flusher).Flush()
	for _, chunk := range chunks {
		io.WriteString(w, chunk)
		w.(http.Flusher).Flush()
	}
}

func TestClientEventReconnects(t *testing.T) {
	type request struct {
		at          time.Time
		lastEventID string
	}
	requests := make(chan request, 10)
	var count atomic.Int64
	p := startConnectionTest(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- request{time.Now(), r.Header.Get("Last-Event-ID")}
		switch count.Add(1) {
		case 1:
			writeEventStream(w, "retry: 150\nid: 1\ndata: first\n\n", ": heartbeat\n\n", "event: named\ndata: second\n\n")
			panic(http.ErrAbortHandler)
		case 2: // 发送事件的途中断开
			writeEventStream(w, "id: 2\ndata: {\"complete\":true}\n\nid: 3\ndata: {\"comp")
			panic(http.ErrAbortHandler)
		case 3:
			http.Error(w, "starting", http.StatusServiceUnavailable)
		default:
			writeEventStream(w)
			<-r.Context().Done()
		}
	}))
	evalRuntimeTest(t, p, `events("events", "/").then((es) => { globalThis.es = es; }); 0`)
	waitRuntimeTest(t, "the fourth connection", func() bool {
		got := connectionTestLog(t, p, "events")
		return len(got) > 0 && got[len(got)-1] == "open OPEN" && count.Load() == 4
	})
	want := []string{
		"created CONNECTING",
		"open OPEN", `message OPEN ["message","first","1"]`, `message OPEN ["named","second","1"]`,
		"error CONNECTING unexpected EOF", "close CONNECTING",
		"open OPEN", `message OPEN ["message","{\"complete\":true}","2"]`,
		"error CONNECTING unexpected EOF", "close CONNECTING",
		"error CONNECTING event stream request failed with HTTP status 503 Service Unavailable",
		"open OPEN",
	}
	if got := connectionTestLog(t, p, "events"); !slices.Equal(got, want) {
		t.Errorf("events = %q\nwant %q", got, want)
	}
	previous := <-requests
	for _, wantID := range []string{"1", "2", "2"} {
		next := <-requests
		if next.lastEventID != wantID {
			t.Errorf("Last-Event-ID = %q, want %q", next.lastEventID, wantID)
		}
		if delay := next.at.Sub(previous.at); delay < 140*time.Millisecond {
			t.Errorf("reconnected after %s, want the 150 ms requested by the server", delay)
		}
		previous = next
	}
	if state := evalRuntimeTest(t, p, `es.close(); String(es.readyState === 2)`); state != "true" {
		t.Error("readyState after close() is not CLOSED")
	}
	time.Sleep(200 * time.Millisecond)
	if got := connectionTestLog(t, p, "events"); len(got) != len(want) || count.Load() != 4 {
		t.Errorf("close() was followed by %q and %d requests", got[len(want):], count.Load())
	}
}

// 事件流中断时先触发 onerror 再触发 onclose，在 onerror 中调用 close() 之后不再触发。
func TestClientEventCloseInErrorHandler(t *testing.T) {
	p := startConnectionTest(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeEventStream(w)
		panic(http.ErrAbortHandler)
	}))
	evalRuntimeTest(t, p, `events("events", "/").then((es) => {
		const log = es.onerror;
		es.onerror = (e) => { log(e); es.close(); };
	}); 0`)
	want := []string{"created CONNECTING", "open OPEN", "error CONNECTING unexpected EOF"}
	if got := waitConnectionTestLog(t, p, "events", "error"); !slices.Equal(got, want) {
		t.Errorf("events = %q, want %q", got, want)
	}
}

// 提供事件流的插件停止时事件流中断，而不是正常结束，因此会在插件再次启动后继续收到事件。
func TestClientEventReconnectsAfterServiceRestart(t *testing.T) {
	engine := gin.New()
	engine.Use(model.Recover)
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	p := startConnectionTest(t, engine)
	start := func(run string) (stop context.CancelFunc) {
		_, stop = newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{es:{handler:({port})=>{ port.send({retry: 100, data: "`+run+`"}); }}}}};`)
		return
	}
	stop := start("first")
	evalRuntimeTest(t, p, `events("events", "/plugin/private/contract-service/events"); 0`)
	waitConnectionTestLog(t, p, "events", "message")
	stop()
	want := []string{"created CONNECTING", "open OPEN", `message OPEN ["message","first",""]`, "error CONNECTING unexpected EOF", "close CONNECTING"}
	if got := waitConnectionTestLog(t, p, "events", "close"); !slices.Equal(got[:min(len(got), len(want))], want) {
		t.Fatalf("events = %q, want %q", got, want)
	}
	start("second")
	waitConnectionTestLog(t, p, "events", `message OPEN ["message","second",""]`)
}

// 服务端正常结束后不重连，否则只读取一次有限事件流的插件会反复发出相同的请求。
func TestClientEventEndsWithServer(t *testing.T) {
	var requests atomic.Int64
	p := startConnectionTest(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		writeEventStream(w, "retry: 100\ndata: first\n\n", "data: last") // 末尾的事件没有空行
	}))
	evalRuntimeTest(t, p, `events("events", "/"); 0`)
	want := []string{"created CONNECTING", "open OPEN", `message OPEN ["message","first",""]`, `message OPEN ["message","last",""]`, "close CLOSED"}
	if got := waitConnectionTestLog(t, p, "events", "close"); !slices.Equal(got, want) {
		t.Errorf("events = %q, want %q", got, want)
	}
	time.Sleep(200 * time.Millisecond)
	if got := connectionTestLog(t, p, "events"); len(got) != len(want) || requests.Load() != 1 {
		t.Errorf("the end was followed by %q and %d requests", got[len(want):], requests.Load())
	}
}

func TestClientEventReportsFinalErrors(t *testing.T) {
	var requests atomic.Int64
	mux := http.NewServeMux()
	mux.HandleFunc("/html", func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.Header().Set("Content-Type", "text/html")
		io.WriteString(w, "<html>")
	})
	mux.HandleFunc("/no-content", func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusNoContent)
	})
	p := startConnectionTest(t, mux)
	wants := map[string]string{
		"/html":       `error CLOSED event stream response has content type "text/html" instead of text/event-stream`,
		"/no-content": "error CLOSED event stream request failed with HTTP status 204 No Content",
	}
	for path, want := range wants {
		evalRuntimeTest(t, p, fmt.Sprintf(`events(%[1]q, %[1]q); 0`, path))
		if got := waitConnectionTestLog(t, p, path, "error"); !slices.Equal(got, []string{"created CONNECTING", want}) {
			t.Errorf("%s: events = %q, want %q", path, got, want)
		}
	}
	time.Sleep(eventStreamDefaultRetry + 100*time.Millisecond)
	if got := requests.Load(); got != int64(len(wants)) {
		t.Errorf("%d requests, want no reconnecting", got)
	}
}

func TestClientEventReceivesLargeEvents(t *testing.T) {
	const size = 1 << 20
	p := startConnectionTest(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeEventStream(w, "data: "+strings.Repeat("x", 70000)+"\n\n", "data: "+strings.Repeat("x", size), "\n\ndata: next\n\n")
		<-r.Context().Done()
	}))
	evalRuntimeTest(t, p, `events("large", "/"); 0`)
	want := []string{"created CONNECTING", "open OPEN", `message OPEN ["message",70000,""]`,
		fmt.Sprintf(`message OPEN ["message",%d,""]`, size), `message OPEN ["message","next",""]`}
	if got := waitConnectionTestLog(t, p, "large", want[len(want)-1]); !slices.Equal(got, want) {
		t.Fatalf("events = %q, want %q", got, want)
	}
}

// startEventStreamTest 返回把回调写入 log 的事件流，事件大小上限为 1000 字节。
func startEventStreamTest(url string, log *[]string) *eventStream {
	stream := newEventStream(url, "secret")
	stream.maxEventSize = 1000
	stream.retry = time.Millisecond
	stream.onOpen = func() { *log = append(*log, "open") }
	stream.onMessage = func(m eventStreamMessage) { *log = append(*log, fmt.Sprintf("%s|%s|%s", m.event, m.data, m.id)) }
	stream.onEnd = func(err error, opened, retrying bool) {
		*log = append(*log, fmt.Sprintf("end opened=%v retrying=%v: %v", opened, retrying, err))
	}
	return stream
}

func TestEventStreamStopsReconnecting(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/failing" {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		writeEventStream(w, "data: "+strings.Repeat("x", 1001)+"\n\n")
	}))
	defer server.Close()
	run := func(stream *eventStream) {
		runtimeTestWithin(t, 5*time.Second, "event stream", func() { stream.run(context.Background()) })
	}

	var log []string
	run(startEventStreamTest(server.URL, &log))
	if want := []string{"open", "end opened=true retrying=false: event is too large: the limit is 1000 bytes"}; !slices.Equal(log, want) {
		t.Errorf("oversized event: %q, want %q", log, want)
	}

	log = nil
	stream := startEventStreamTest(server.URL+"/failing", &log)
	stream.giveUpAfter = 20 * time.Millisecond
	run(stream)
	if last := log[len(log)-1]; len(log) < 2 || last != "end opened=false retrying=false: gave up reconnecting after 20ms: "+
		"event stream request failed with HTTP status 502 Bad Gateway" {
		t.Errorf("failing server: %q", log)
	}
}

func TestEventStreamReconnectDelay(t *testing.T) {
	stream := newEventStream("", "")
	for failures, want := range map[int]time.Duration{0: 500 * time.Millisecond, 1: 500 * time.Millisecond, 2: time.Second,
		4: 4 * time.Second, 8: time.Minute, 1000: time.Minute} {
		if got := stream.reconnectDelay(failures); got != want {
			t.Errorf("delay after %d failures = %s, want %s", failures, got, want)
		}
	}
	for value, want := range map[string]time.Duration{"0": eventStreamMinRetry, "300000": 5 * time.Minute, "-1": 5 * time.Minute,
		"1s": 5 * time.Minute, "": 5 * time.Minute, "99999999999999999999": eventStreamMaxRetry} {
		stream.retry = 5 * time.Minute
		stream.parseField([]byte("retry: "+value), &eventStreamMessage{}, nil)
		if got := stream.reconnectDelay(0); got != want {
			t.Errorf("delay with retry %q = %s, want %s", value, got, want)
		}
	}
}

func TestEventStreamParsesEvents(t *testing.T) {
	long := strings.Repeat("y", 900)
	for _, test := range []struct {
		input string
		want  []string
	}{
		{"data: a\n\ndata:b\n\ndata:  c\n\n", []string{"|a|", "|b|", "| c|"}},
		{"\xEF\xBB\xBFdata: a\r\n\r\ndata: b\r\rdata: c\n\n", []string{"|a|", "|b|", "|c|"}},
		{"data: a\ndata\ndata: b\nother: x\n\n", []string{"|a\n\nb|"}},
		{"id: 1\ndata: a\n\n: comment\n\nid: 2\n\nretry: 200\n\ndata: b\n\nid\ndata: c\n\n", []string{"|a|1", "|b|2", "|c|"}},
		{"id: a\x00b\ndata: a\n\n", []string{"|a|"}},
		{"data:\n\nevent: done\n\nevent: e\ndata: x\n\ndata: y\n\n", []string{"||", "done||", "e|x|", "|y|"}},
		{"data: last", []string{"|last|"}},
		{": x\n\n\n", nil},
		{"data: " + long + "\n\ndata: " + long + "\n\n", []string{"|" + long + "|", "|" + long + "|"}},
	} {
		var log []string
		if err := startEventStreamTest("", &log).read(strings.NewReader(test.input)); err != nil || !slices.Equal(log, test.want) {
			t.Errorf("read(%q) = %q, %v; want %q", test.input, log, err, test.want)
		}
	}
	var log []string
	input := strings.Repeat("data: 0123456789\n", 100) + "\n"
	if err := startEventStreamTest("", &log).read(strings.NewReader(input)); !errors.Is(err, errEventTooLarge) || len(log) != 0 {
		t.Errorf("an event with many lines above the limit: %q, %v", log, err)
	}

	// 以 CR 结尾的行不等待下一个字节就能确定事件已经结束。
	reader, writer := io.Pipe()
	defer writer.Close()
	received := make(chan struct{})
	stream := startEventStreamTest("", &log)
	stream.onMessage = func(eventStreamMessage) { close(received) }
	go stream.read(reader)
	io.WriteString(writer, "data: a\r\r")
	sseTestWait(t, received, "an event with CR line endings")
}

// 内核的访问令牌不能随重定向发送给其他服务。
func TestEventStreamKeepsTokenOnRedirect(t *testing.T) {
	tokens := make(chan string, 2)
	record := func(w http.ResponseWriter, r *http.Request) {
		tokens <- r.Header.Get(model.XAuthTokenKey)
		writeEventStream(w, "data: a\n\n")
	}
	other := httptest.NewServer(http.HandlerFunc(record))
	defer other.Close()
	mux := http.NewServeMux()
	mux.Handle("/other", http.RedirectHandler(other.URL, http.StatusFound))
	mux.Handle("/same", http.RedirectHandler("/target", http.StatusFound))
	mux.HandleFunc("/target", record)
	server := httptest.NewServer(mux)
	defer server.Close()
	for path, want := range map[string]string{"/other": "", "/same": "secret"} {
		var log []string
		if opened, _, err := startEventStreamTest(server.URL+path, &log).connect(context.Background()); !opened {
			t.Fatal(err)
		}
		if got := <-tokens; got != want {
			t.Errorf("%s: token = %q, want %q", path, got, want)
		}
	}
}

// connectionTestServer 统计尚未结束的连接，/ws 与 /es 一直保持连接直到客户端断开。
type connectionTestServer struct {
	live atomic.Int64
}

func (s *connectionTestServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.live.Add(1)
	defer s.live.Add(-1)
	if r.URL.Path == "/es" {
		writeEventStream(w, "data: a\n\n")
		<-r.Context().Done()
		return
	}
	acceptWebSocket(func(conn *websocket.Conn) { readWebSocket(conn) })(w, r)
}

func TestClientConnectionsDoNotLeak(t *testing.T) {
	const count = 30
	server := &connectionTestServer{}
	p := startConnectionTest(t, server)
	evalRuntimeTest(t, p, `
		globalThis.done = 0;
		globalThis.round = async () => {
			const s = await siyuan.client.socket("/ws");
			const closed = new Promise((resolve) => { s.onclose = resolve; });
			await s.open();
			await s.send("x");
			await s.close();
			await closed;
			const abandoned = await siyuan.client.socket("/ws");
			abandoned.open().catch(() => {});
			abandoned.close();
			const es = await siyuan.client.event("/es");
			await new Promise((resolve) => { es.onmessage = resolve; });
			es.close();
			done++;
		};
		0`)
	runRounds := func(n int) {
		evalRuntimeTest(t, p, fmt.Sprintf(`done = 0; for (let i = 0; i < %d; i++) { round(); } 0`, n))
		waitRuntimeTest(t, "rounds", func() bool { return evalRuntimeTest(t, p, `String(done)`) == fmt.Sprint(n) })
		waitRuntimeTest(t, "server connections to end", func() bool { return server.live.Load() == 0 })
	}
	runRounds(1)
	before := runtime.NumGoroutine()
	runRounds(count)
	waitRuntimeTest(t, "goroutines to end", func() bool { return runtime.NumGoroutine() <= before+count/3 })
}

func TestPluginStopEndsClientConnections(t *testing.T) {
	const count = 10
	server := &connectionTestServer{}
	before := runtime.NumGoroutine()
	p := startConnectionTest(t, server)
	var afterStop atomic.Int64
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("notify", func() {
			if p.stopped() {
				afterStop.Add(1)
			}
		})
	}); err != nil {
		t.Fatal(err)
	}
	evalRuntimeTest(t, p, fmt.Sprintf(`
		globalThis.ready = 0;
		for (let i = 0; i < %d; i++) {
			siyuan.client.socket("/ws").then((s) => {
				s.onopen = () => { ready++; };
				s.onerror = s.onclose = notify;
				s.open();
			});
			siyuan.client.event("/es").then((es) => {
				es.onmessage = () => { ready++; };
				es.onerror = es.onclose = notify;
			});
		}
		0`, count))
	waitRuntimeTest(t, "connections", func() bool { return evalRuntimeTest(t, p, `String(ready)`) == fmt.Sprint(2*count) })
	runtimeTestWithin(t, 5*time.Second, "plugin stop", func() {
		if ok, err := p.stop(); !ok || err != nil {
			t.Errorf("stop = %v, %v", ok, err)
		}
	})
	waitRuntimeTest(t, "server connections to end", func() bool { return server.live.Load() == 0 })
	waitRuntimeTest(t, "goroutines to end", func() bool { return runtime.NumGoroutine() <= before+count/2 })
	if got := afterStop.Load(); got != 0 {
		t.Errorf("%d events fired after the plugin stopped", got)
	}
}

func TestClientFetchRejectsWhenBodyEndsEarly(t *testing.T) {
	p := startConnectionTest(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		io.WriteString(w, "first")
		w.(http.Flusher).Flush()
		conn, _, err := w.(http.Hijacker).Hijack()
		if err == nil {
			conn.(*net.TCPConn).Close()
		}
	}))
	evalRuntimeTest(t, p, `(async () => {
		const reader = (await siyuan.client.fetch("/")).body.getReader();
		let text = "";
		try {
			for (;;) {
				const {done, value} = await reader.read();
				if (done) { text += " done"; break; }
				text += new TextDecoder().decode(value);
			}
		} catch (e) { text += " " + e.message; }
		record("stream", text);
		await (await siyuan.client.fetch("/")).text().then((s) => record("text", s), (e) => record("text", e.message));
	})(); 0`)
	for name, want := range map[string]string{"stream": "first unexpected EOF", "text": "failed to read response body: unexpected EOF"} {
		if got := waitConnectionTestLog(t, p, name, "")[0]; got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
}
