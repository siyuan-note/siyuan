// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"fmt"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// runtimeTestLogRow 匹配插件的一行日志，分组为级别与内容。
var runtimeTestLogRow = regexp.MustCompile(`^([TDIWE]) \d{4}/\d\d/\d\d \d\d:\d\d:\d\d \S+\.go:\d+: \[plugin:runtime-test\] (.*)$`)

// pluginLogRows 返回日志中各行的“级别 内容”，任何一行缺少级别、时间或插件名都会使测试失败。
func pluginLogRows(t *testing.T, log string) (rows []string) {
	t.Helper()
	for line := range strings.Lines(log) {
		match := runtimeTestLogRow.FindStringSubmatch(strings.TrimRight(line, "\r\n"))
		if match == nil {
			t.Fatalf("unexpected log line %q", line)
		}
		rows = append(rows, match[1]+" "+match[2])
	}
	return
}

func TestPluginLogOrder(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		siyuan.plugin.lifecycle.onunload = () => { for (let i = 0; i < 500; i++) { console.log("unload " + i); } };
	`)
	var want []string
	want = append(want, "D started")
	for i := range 1000 {
		want = append(want, fmt.Sprintf("I line %d", i), fmt.Sprintf("W first %d", i), fmt.Sprintf("W second %d", i), fmt.Sprintf("E error %d", i))
	}
	for i := range 500 {
		want = append(want, fmt.Sprintf("I unload %d", i))
	}
	want = append(want, "D stopped")
	evalRuntimeTest(t, p, `for (let i = 0; i < 1000; i++) {
		console.log("line " + i); siyuan.logger.warn("first " + i + "\nsecond " + i); console.error("error", i);
	} 0`)
	// 停止之后，此前的全部日志都已写入。
	runtimeTestWithin(t, 5*time.Second, "plugin stop", func() { p.stop() })
	if got := pluginLogRows(t, readLog()); !slices.Equal(got, want) {
		for i := range min(len(got), len(want)) {
			if got[i] != want[i] {
				t.Fatalf("row %d = %q, want %q", i, got[i], want[i])
			}
		}
		t.Fatalf("%d rows, want %d", len(got), len(want))
	}
}

// 脚本输出的日志排在它随后引发的错误之前，启动失败时也全部写入。
func TestPluginLogsPrecedeErrors(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	assertBefore := func(first, second string) {
		t.Helper()
		log := readLog()
		if i, j := strings.Index(log, first), strings.Index(log, second); i < 0 || j < i {
			t.Errorf("want %q (%d) before %q (%d)", first, i, second, j)
		}
	}
	const lines = `for (let i = 0; i < 200; i++) { console.log(prefix, i); }`

	p := startRuntimeTestPlugin(t, `
		function lines(prefix) { `+lines+` }
		siyuan.event.handler = () => { lines("event"); throw new Error("event-failed"); };
		siyuan.plugin.lifecycle.onrunning = async () => { lines("hook"); await null; throw new Error("hook-failed"); };
	`)
	assertBefore("hook 199", "hook-failed")
	evalRuntimeTest(t, p, `setTimeout(() => { lines("timer"); throw new Error("timer-failed"); }); lines("rejection"); Promise.reject(new Error("rejection-failed")); 0`)
	p.runtimeEventHandler(createEventMessage("test", nil))
	for _, name := range []string{"timer", "rejection", "event"} {
		waitRuntimeTest(t, name+" error", func() bool { return strings.Contains(readLog(), name+"-failed") })
	}
	assertBefore("timer 199", "timer-failed")
	assertBefore("rejection 199", "rejection-failed")
	assertBefore("event 199", "event-failed")

	failing := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test",
		Kernel: model.KernelPetal{JS: `const prefix = "start"; ` + lines + "\nthrow new Error('start-failed');", Existed: true}})
	if err := failing.start(); err == nil || !strings.Contains(err.Error(), "Error: start-failed\n    at runtime-test/kernel.js:2:") {
		t.Fatalf("start error = %v", err)
	}
	if log := readLog(); strings.Count(log, "] start ") != 200 {
		t.Fatalf("%d lines were written before the start error, want 200", strings.Count(log, "] start "))
	}
}

// 连接的事件回调抛出错误时，回调此前输出的日志同样排在前面。
func TestPluginLogsPrecedeConnectionHookErrors(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	engine.GET("/socket", gin.WrapF(acceptWebSocket(func(conn *websocket.Conn) { readWebSocket(conn) })))
	engine.GET("/events", func(c *gin.Context) {
		writeEventStream(c.Writer)
		<-c.Request.Context().Done()
	})
	server := httptest.NewServer(engine)
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})
	previousPort := util.ServerPort
	util.ServerPort = server.URL[strings.LastIndex(server.URL, ":")+1:]
	t.Cleanup(func() { util.ServerPort = previousPort })
	p := startRuntimeTestPlugin(t, `
		const fail = (name) => () => { siyuan.logger.info("before " + name); throw new Error("failed in " + name); };
		siyuan.server.private.ws.handler = (r) => { r.port.onopen = fail("server socket"); };
		siyuan.server.private.es.handler = (r) => { r.port.onopen = fail("server events"); };
		const connect = async (connection, onopen) => { connection = await connection; connection.onopen = onopen; connection.open?.(); };
		globalThis.reports = {
			"client socket": () => connect(siyuan.client.socket("/socket"), fail("client socket")),
			"client events": () => connect(siyuan.client.event("/events"), fail("client events")),
			"server socket": () => connect(siyuan.client.socket("/plugin/private/runtime-test/x")),
			"server events": () => connect(siyuan.client.event("/plugin/private/runtime-test/x")),
		};
	`)
	GetManager().plugins.Store(p.Name, p)
	t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
	for _, name := range []string{"client socket", "client events", "server socket", "server events"} {
		// 暂停写入插件的日志，直到错误已经写入或正在等待此前的日志。
		waitRuntimeTest(t, "previous logs", func() bool {
			p.logs.mu.Lock()
			defer p.logs.mu.Unlock()
			idle := !p.logs.running
			p.logs.running = true
			return idle
		})
		evalRuntimeTest(t, p, `reports["`+name+`"](); 0`)
		waitRuntimeTest(t, name+" error", func() bool {
			return runtimeTestCalls("(*KernelPlugin).flushLogs(") || strings.Contains(readLog(), "failed in "+name)
		})
		p.logs.write("[plugin:runtime-test] ")
		waitRuntimeTest(t, name+" error", func() bool { return strings.Contains(readLog(), "failed in "+name) })
		if log := readLog(); strings.Index(log, "before "+name) > strings.Index(log, "failed in "+name) {
			t.Errorf("the error in %s was logged before the line that precedes it", name)
		}
	}
}

// 写入速度跟不上时，队列的长度有限，脚本等待写入而不丢弃日志。
func TestPluginLogQueueIsBounded(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test"})
	release := make(chan struct{})
	var written strings.Builder
	slow := logLevel{
		write: func(format string, v ...any) {
			<-release
			fmt.Fprintf(&written, format, v...)
		},
		format: (*logging.Logger).Infof,
	}
	const count, size = 60, 64 << 10
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := range count {
			p.log(slow, fmt.Sprintf("<%d>", i)+strings.Repeat("x", size))
		}
	}()
	queued := func() (size, pushed int) {
		p.logs.mu.Lock()
		defer p.logs.mu.Unlock()
		return p.logs.size, p.logs.pushed
	}
	waitRuntimeTest(t, "the queue to fill", func() bool { bytes, _ := queued(); return bytes > logQueueMaxSize-2*size })
	time.Sleep(20 * time.Millisecond)
	if bytes, pushed := queued(); bytes > logQueueMaxSize || pushed == count {
		t.Fatalf("%d entries with %d bytes are queued, want at most %d bytes", pushed, bytes, logQueueMaxSize)
	}
	close(release)
	runtimeTestWithin(t, 5*time.Second, "writing the queue", func() { <-done; p.flushLogs() })
	previous := -1
	for i := range count {
		position := strings.Index(written.String(), fmt.Sprintf("<%d>", i))
		if position <= previous {
			t.Fatalf("entry %d is at %d, after %d", i, position, previous)
		}
		previous = position
	}
	if bytes, _ := queued(); bytes != 0 {
		t.Fatalf("%d bytes are left in the queue", bytes)
	}
}

func TestPluginLogLevels(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	evalRuntimeTest(t, p, `
		for (const level of ["debug", "log", "info", "warn", "error"]) { console[level]("console", level); }
		for (const level of ["trace", "debug", "info", "warn", "error"]) { siyuan.logger[level]("logger", level); }
		siyuan.logger.info({a: 1, list: [true, null, "x"]}, "text", 1.5, undefined);
		0`)
	p.flushLogs()
	want := []string{"D started", "I console debug", "I console log", "I console info", "W console warn", "E console error",
		"D logger debug", "I logger info", "W logger warn", "E logger error", `I {"a":1,"list":[true,null,"x"]} text 1.5 undefined`}
	if got := pluginLogRows(t, readLog()); !slices.Equal(got, want) {
		t.Fatalf("rows = %q\nwant %q", got, want)
	}
}

func TestRPCFailuresAreLogged(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		function fail(text) { throw new Error(text, {cause: new TypeError("reason of " + text)}); }
		siyuan.rpc.bind("sync", () => fail("sync-failed"));
		siyuan.rpc.bind("async", async () => { await null; fail("async-failed"); });
		siyuan.rpc.bind("value", async () => { throw {code: 7}; });
		siyuan.rpc.bind("aggregate", () => Promise.any([Promise.reject(new Error("first-inner"))]));
		siyuan.rpc.bind("slow", () => new Promise((_, reject) => { globalThis.rejectSlow = () => reject(new Error("slow-failed")); }));
	`)
	for _, test := range []struct{ method, response, log string }{
		{"sync", `error invoking method "sync": Error: sync-failed at fail \(runtime-test/kernel\.js:2:\d+\(\d+\)\)`,
			`RPC method \[sync\] failed: Error: sync-failed\n.*    at fail \(runtime-test/kernel\.js:2:[^\n]+\n.*    at runtime-test/kernel\.js:3:(?s:.+)\[cause\]: TypeError: reason of sync-failed\n`},
		{"async", `error invoking method "async": promise rejected: Error: async-failed`,
			`RPC method \[async\] failed: Error: async-failed\n.*    at fail \(runtime-test/kernel\.js:2:(?s:.+)\[cause\]: TypeError: reason of async-failed\n`},
		{"value", `error invoking method "value": promise rejected: map\[code:7\]`, `RPC method \[value\] failed: \{ code: 7 \}\n`},
		{"aggregate", `error invoking method "aggregate": promise rejected: AggregateError.*`,
			`RPC method \[aggregate\] failed: AggregateError(?s:.+)\[errors\]: \[(?s:.+)Error: first-inner\n`},
	} {
		_, rpcError := p.callRpcMethod(context.Background(), test.method, nil)
		if rpcError == nil || !regexp.MustCompile("^"+test.response+"$").MatchString(fmt.Sprint(rpcError.Data)) {
			t.Errorf("%s response = %+v", test.method, rpcError)
		}
		pattern := regexp.MustCompile(`E [^\n]+ \[plugin:runtime-test\] ` + test.log)
		waitRuntimeTest(t, test.method+" log", func() bool { return pattern.MatchString(readLog()) })
	}

	// 方法不存在与调用方取消不是插件的错误。
	before := strings.Count(readLog(), "failed")
	if _, rpcError := p.callRpcMethod(context.Background(), "missing", nil); rpcError == nil || rpcError.Code != JsonRpcErrorCodeMethodNotFound {
		t.Errorf("missing method = %+v", rpcError)
	}
	ctx, cancel := context.WithCancel(context.Background())
	entered := make(chan struct{})
	go func() {
		defer close(entered)
		for evalRuntimeTest(t, p, `typeof rejectSlow`) != "function" {
			time.Sleep(time.Millisecond)
		}
		cancel()
	}()
	if _, rpcError := p.callRpcMethod(ctx, "slow", nil); rpcError == nil {
		t.Error("cancelled call succeeded")
	}
	<-entered
	evalRuntimeTest(t, p, `rejectSlow(); 0`)
	evalRuntimeTest(t, p, `0`)
	p.flushLogs()
	if log := readLog(); strings.Count(log, "failed") != before {
		t.Errorf("a cancelled call or missing method was logged:\n%s", log)
	}
}

func TestStoppedRPCIsNotLogged(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		siyuan.rpc.bind("wait", () => new Promise((_, reject) => { globalThis.rejectWait = reject; }));
	`)
	done := make(chan struct{})
	go func() {
		defer close(done)
		p.callRpcMethod(context.Background(), "wait", nil)
	}()
	waitRuntimeTest(t, "the call", func() bool { return evalRuntimeTest(t, p, `typeof rejectWait`) == "function" })
	p.cancel()
	evalRuntimeTest(t, p, `rejectWait(new Error("rejected-by-stop")); 0`)
	runtimeTestWithin(t, 5*time.Second, "plugin stop", func() { p.stop(); <-done })
	if log := readLog(); strings.Contains(log, "RPC method") || strings.Contains(log, "rejected-by-stop") {
		t.Errorf("a call ended by stopping the plugin was logged:\n%s", log)
	}
}

func TestLifecycleErrorsIncludeStack(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	startRuntimeTestPlugin(t, `
		function fail(text) { throw new Error(text, {cause: "why"}); }
		siyuan.plugin.lifecycle.onload = () => fail("load-failed");
		siyuan.plugin.lifecycle.onrunning = async () => { await null; fail("running-failed"); };
	`)
	for _, want := range []string{
		`lifecycle hook \["onload"\] error: Error: load-failed\n    at fail \(runtime-test/kernel\.js:2:(?s:.+?)\[cause\]: 'why'\n`,
		`lifecycle hook \["onrunning"\] error: Error: running-failed\n    at fail \(runtime-test/kernel\.js:2:(?s:.+?)\[cause\]: 'why'\n`,
	} {
		if !regexp.MustCompile(want).MatchString(readLog()) {
			t.Errorf("the log does not match %s:\n%s", want, readLog())
		}
	}
}

func TestScriptErrorTextIsBounded(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	evalRuntimeTest(t, p, `setTimeout(() => { throw new Error("large " + "x".repeat(1e6), {cause: new Error("kept")}); });
		setTimeout(() => {
			let error = new Error("cause 0");
			for (let i = 1; i < 10; i++) { error = new Error("cause " + i, {cause: error}); }
			throw error;
		});
		setTimeout(() => { throw {code: 1}; }); 0`)
	log := ""
	waitRuntimeTest(t, "errors", func() bool { // 延迟相同的定时器执行顺序不固定
		log = readLog()
		return strings.Count(log, " uncaught error in setTimeout callback: ") == 3 && strings.HasSuffix(log, "\n")
	})
	if !strings.Contains(log, "callback: { code: 1 }\n    at <eval>:") {
		t.Error("the error value was logged without its position")
	}
	if len(log) > 2*logTextMaxSize || !strings.Contains(log, "more characters") || !strings.Contains(log, "[cause]: Error: kept") {
		t.Errorf("%d bytes were written for the large error", len(log))
	}
	_, chain, _ := strings.Cut(log, "callback: Error: cause 9")
	chain, _, _ = strings.Cut(chain, "\nE ")
	if lines := strings.Count(chain, "\n"); lines > scriptErrorMaxLines || !strings.Contains(chain, "[cause]: Error: cause 7") {
		t.Errorf("%d lines were written for the chain of causes:%s", lines, chain)
	}
}
