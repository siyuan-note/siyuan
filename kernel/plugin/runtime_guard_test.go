// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"weak"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// setRuntimeTestWorkspace 把数据目录与日志指向临时目录，返回读取日志内容的函数。
func setRuntimeTestWorkspace(t *testing.T) (readLog func() string) {
	t.Helper()
	oldDataDir, oldConf := util.DataDir, model.Conf
	util.DataDir = t.TempDir()
	model.Conf = model.NewAppConf()
	model.Conf.Sync.Store(conf.NewSync())
	logPath := filepath.Join(t.TempDir(), "runtime.log")
	logging.SetLogPath(logPath)
	t.Cleanup(func() {
		util.DataDir, model.Conf = oldDataDir, oldConf
		logging.SetLogPath(util.LogPath)
	})
	return func() string {
		data, err := os.ReadFile(logPath)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		return string(data)
	}
}

// 深层异步递归使用真实调用深度限制，为 CI 共享运行器的并发测试保留有界的执行时间。
const runtimeRecursionTestDeadline = 20 * time.Second

// runtimeTestWithin 执行 fn，超过时限则测试失败。
func runtimeTestWithin(t *testing.T, limit time.Duration, label string, fn func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		fn()
	}()
	select {
	case <-done:
	case <-time.After(limit):
		t.Fatalf("%s did not finish within %s", label, limit)
	}
}

// startRuntimeTestPlugin 按正式流程启动以 script 为 kernel.js 的插件，测试结束时停止。
func startRuntimeTestPlugin(t *testing.T, script string) *KernelPlugin {
	t.Helper()
	p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test", Kernel: model.KernelPetal{JS: script, Existed: true}})
	// CI 并行运行大量内核测试，启动仍必须有界，但为共享运行器留出合理的调度时间。
	runtimeTestWithin(t, 15*time.Second, "plugin start", func() {
		if err := p.start(); err != nil {
			t.Error(err)
		}
	})
	if t.Failed() {
		t.FailNow()
	}
	t.Cleanup(func() { runtimeTestWithin(t, 5*time.Second, "plugin stop", func() { p.stop() }) })
	return p
}

// evalRuntimeTest 在事件循环上执行脚本并返回结果的字符串形式。
func evalRuntimeTest(t *testing.T, p *KernelPlugin, script string) string {
	t.Helper()
	var result any
	var err error
	runtimeTestWithin(t, 10*time.Second, "script", func() {
		result, err = p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
			value, runErr := rt.RunString(script)
			if runErr != nil {
				return nil, runErr
			}
			return value.String(), nil
		})
	})
	if err != nil {
		t.Fatalf("script failed: %v\n%s", err, script)
	}
	return result.(string)
}

// waitRuntimeTest 轮询直到 condition 成立。
func waitRuntimeTest(t *testing.T, label string, condition func() bool) {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); !condition(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", label)
		}
	}
}

// runtimeTestCalls 返回是否有 goroutine 正在执行名称包含 function 的函数。
func runtimeTestCalls(function string) bool {
	stacks := make([]byte, 1<<20)
	return strings.Contains(string(stacks[:runtime.Stack(stacks, true)]), function)
}

func TestTopLevelTimersDoNotBlockLifecycle(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.order = [];
		globalThis.ticks = 0;
		setInterval(() => { ticks++; }, 1);
		setTimeout(() => {}, 60000);
		siyuan.plugin.lifecycle.onload = () => { order.push("onload"); };
		siyuan.plugin.lifecycle.onrunning = () => { order.push("onrunning"); };
	`)
	if state := p.State(); state != PluginStateRunning {
		t.Fatalf("state = %s, want running", state)
	}
	if got := evalRuntimeTest(t, p, `order.join()`); got != "onload,onrunning" {
		t.Fatalf("lifecycle order = %s", got)
	}
	waitRuntimeTest(t, "interval", func() bool { return evalRuntimeTest(t, p, `String(ticks > 2)`) == "true" })
	runtimeTestWithin(t, 5*time.Second, "plugin stop", func() {
		if ok, err := p.stop(); !ok || err != nil {
			t.Errorf("stop = %v, %v", ok, err)
		}
	})
}

func TestStopReleasesRuntime(t *testing.T) {
	setRuntimeTestWorkspace(t)
	// 在单独的函数中创建并停止插件，使栈上不再引用它。
	loops := func() (loops []weak.Pointer[eventloop.EventLoop]) {
		for range 5 {
			p := startRuntimeTestPluginOnce(t, `
				globalThis.payload = new Uint8Array(1 << 16);
				setInterval(() => payload.length, 1);
				setTimeout(() => payload.length, 3600000);
			`)
			loops = append(loops, weak.Make(p.runtime))
			h := &WsEventHandler{p: p}
			h.BindOnClose(&WsManager{ReadyState: &atomic.Int64{},
				InvokeHook:    func(*goja.Runtime, string, ...goja.Value) {},
				SetReadyState: func(*goja.Runtime, WebSocketState) {}})
			if ok, err := p.stop(); !ok || err != nil {
				t.Fatalf("stop = %v, %v", ok, err)
			}
			// 停止后才到达的连接关闭回调不能永久等待事件循环。
			runtimeTestWithin(t, 3*time.Second, "close callback after stop", func() { h.OnClose(nil, errors.New("closed")) })
		}
		return
	}()
	waitRuntimeTest(t, "stopped runtimes to be collected", func() bool {
		runtime.GC()
		for _, loop := range loops {
			if loop.Value() != nil {
				return false
			}
		}
		return true
	})
}

func startRuntimeTestPluginOnce(t *testing.T, script string) *KernelPlugin {
	t.Helper()
	p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test", Kernel: model.KernelPetal{JS: script, Existed: true}})
	if err := p.start(); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCloseClearsRegistrationsFromQueuedTasks(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	name := pluginCapabilityModelName(p.Name, "late")
	entered, release := make(chan struct{}), make(chan struct{})
	p.worker.Run(func(*goja.Runtime) (any, error) {
		close(entered)
		<-release
		return nil, nil
	}, nil)
	<-entered
	registerErr := errors.New("the queued registration did not run before the event loop stopped")
	p.worker.Run(func(*goja.Runtime) (any, error) {
		registerErr = p.registerAgentCapability("late", &tools.Tool{Name: name, Description: "late",
			InputSchema: tools.ToolSchema{Type: "object"}, CapabilityID: tools.BuildCapabilityID("plugin", "backend", p.Name, "late")})
		return nil, nil
	}, nil)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		p.Clear()
		p.cancel()
		p.close()
	}()
	<-p.context.Done()
	close(release)
	<-stopped
	if registerErr != nil {
		t.Fatal(registerErr)
	}
	if tools.GetTool(name) != nil {
		t.Fatal("capability registered while stopping is still in the shared registry")
	}
}

func TestTimersAcceptAnyHandle(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	// 在定时器回调中调用：此处的 Go panic 不经过 Worker，会使内核退出。
	evalRuntimeTest(t, p, `
		globalThis.fired = [];
		globalThis.finished = false;
		setTimeout((first, second) => {
			fired.push(first + second);
			clearInterval(setTimeout(() => fired.push("timeout"), 5));
			clearTimeout(setInterval(() => fired.push("interval"), 5));
			clearTimeout(setImmediate(() => fired.push("immediate")));
			for (const clear of [clearTimeout, clearInterval, clearImmediate]) {
				for (const value of [undefined, null, 0, "1", {}, () => {}, {get id() { throw new Error("getter"); }}]) {
					clear(value);
				}
				clear();
			}
			setTimeout(() => { finished = true; }, 50);
		}, 0, "a", "b");
		0`)
	waitRuntimeTest(t, "timers", func() bool { return evalRuntimeTest(t, p, `String(finished)`) == "true" })
	if got := evalRuntimeTest(t, p, `fired.join()`); got != "ab" {
		t.Fatalf("fired = %s, want only the first callback", got)
	}
	if got := evalRuntimeTest(t, p, `[typeof setTimeout(), typeof setInterval(1), typeof setImmediate("x")].join()`); got != "undefined,undefined,undefined" {
		t.Fatalf("scheduling a non-function returned %s", got)
	}
}

func TestScriptErrorsAreLogged(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		siyuan.event.handler = (event) => {
			if (event.type === "sync-error") { throw new Error("from-sync-handler"); }
			if (event.type === "async-error") { return Promise.reject(new Error("from-async-handler")); }
		};
	`)
	for _, test := range []struct{ name, script, want string }{
		{"timeout", `setTimeout(() => { throw new Error("from-timeout"); }, 0)`, "uncaught error in setTimeout callback: Error: from-timeout"},
		{"interval", `globalThis.runs = 0; setInterval(() => { runs++; throw new Error("from-interval"); }, 1)`, "uncaught error in setInterval callback: Error: from-interval"},
		{"immediate", `setImmediate(() => { throw "from-immediate"; })`, "uncaught error in setImmediate callback: from-immediate"},
		{"rejection", `(async () => { throw new Error("from-async"); })()`, "unhandled promise rejection: Error: from-async"},
		{"rejection value", `Promise.reject({toString() { throw new Error("nested"); }})`, "unhandled promise rejection: { toString: [Function: toString] }"},
	} {
		evalRuntimeTest(t, p, test.script+"; 0")
		waitRuntimeTest(t, test.name+" log", func() bool { return strings.Contains(readLog(), test.want) })
	}
	for kind, want := range map[string]string{
		"sync-error":  "uncaught error in event handler: Error: from-sync-handler",
		"async-error": "unhandled promise rejection: Error: from-async-handler",
	} {
		p.runtimeEventHandler(createEventMessage(kind, nil))
		waitRuntimeTest(t, kind+" log", func() bool { return strings.Contains(readLog(), want) })
	}

	// 每个定时器重复的错误只记录一次。
	waitRuntimeTest(t, "interval", func() bool { return evalRuntimeTest(t, p, `String(runs > 5)`) == "true" })
	if count := strings.Count(readLog(), "from-interval"); count != 1 {
		t.Fatalf("repeated interval error logged %d times", count)
	}

	// 当前任务结束前得到处理的拒绝不是错误；日志按顺序写入，之后的标记出现时前面的检查已经完成。
	evalRuntimeTest(t, p, `
		Promise.reject(new Error("handled-directly")).catch(() => {});
		const late = Promise.reject(new Error("handled-in-same-task"));
		Promise.resolve().then(() => late.catch(() => {}));
		const reader = new ReadableStream({start(c) { c.error(new Error("stream-error")); }}).getReader();
		0`)
	evalRuntimeTest(t, p, `Promise.reject(new Error("marker")); 0`)
	waitRuntimeTest(t, "marker log", func() bool { return strings.Contains(readLog(), "marker") })
	for _, unexpected := range []string{"handled-directly", "handled-in-same-task", "stream-error"} {
		if strings.Contains(readLog(), unexpected) {
			t.Fatalf("handled rejection was logged: %s", unexpected)
		}
	}
}

func TestStopDoesNotReportCancelledOperations(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	p.cancel()
	evalRuntimeTest(t, p, `Promise.reject(new Error("caused-by-stop")); 0`)
	evalRuntimeTest(t, p, `0`)
	if strings.Contains(readLog(), "caused-by-stop") {
		t.Fatal("rejection caused by stopping the plugin was logged")
	}
}

func TestInfiniteRecursionFailsOnlyCurrentTask(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		function recurse(n) { return recurse(n + 1) + 1; }
		function deep(n) { return n === 0 ? 0 : deep(n - 1) + 1; }
		siyuan.rpc.bind("recurse", () => recurse(0));
		siyuan.rpc.bind("recurseGenerator", () => { function* g() { yield recurse(0); } return [...g()]; });
		siyuan.rpc.bind("ok", async () => { await null; return "ok"; });
		siyuan.rpc.bind("deep", () => deep(5000));
	`)
	const want = "RangeError: Maximum call stack size exceeded"
	for _, method := range []string{"recurse", "recurseGenerator"} {
		var rpcError *JsonRpcError
		runtimeTestWithin(t, 10*time.Second, "recursive RPC method "+method, func() {
			_, rpcError = p.callRpcMethod(context.Background(), method, nil)
		})
		if rpcError == nil || !strings.Contains(fmt.Sprint(rpcError.Data), want) {
			t.Fatalf("%s error = %+v", method, rpcError)
		}
	}
	evalRuntimeTest(t, p, `setTimeout(() => recurse(0), 0); 0`)
	waitRuntimeTest(t, "recursion log", func() bool { return strings.Contains(readLog(), "setTimeout callback: "+want) })
	if result, rpcError := p.callRpcMethod(context.Background(), "deep", nil); rpcError != nil || result != int64(5000) {
		t.Fatalf("legitimate recursion = %v, %+v", result, rpcError)
	}
	before := strings.Count(readLog(), want)
	evalRuntimeTest(t, p, `setTimeout(() => { Promise.resolve().then(() => { recurse(0); }); }, 0); 0`)
	waitRuntimeTest(t, "promise callback log", func() bool { return strings.Count(readLog(), want) > before })
	if result, rpcError := p.callRpcMethod(context.Background(), "ok", nil); rpcError != nil || result != "ok" {
		t.Fatalf("async method after recursion = %v, %+v", result, rpcError)
	}
	if state := p.State(); state != PluginStateRunning {
		t.Fatalf("state = %s, want running", state)
	}
}

// ok 使用异常、生成器与异步函数，确认超出调用深度后它们仍然正常。
const recursionTestHelpers = `function recurse(n) { return recurse(n + 1) + 1; }
	async function recurseAwait() { await recurseAwait(); }
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	siyuan.plugin.lifecycle.onunload = async () => { await null; };
	siyuan.rpc.bind("ok", async () => {
		const events = [];
		try { try { throw new Error("inner"); } finally { events.push("finally"); } } catch (e) { events.push(e.message); }
		function* numbers() { try { yield 1; yield 2; } finally { events.push("closed"); } }
		for (const n of numbers()) { events.push(n); break; }
		try { await (async () => { await sleep(1); throw new Error("async"); })(); } catch (e) { events.push(e.message); }
		return events.join();
	});
`

// checkRuntimeAfterRecursion 确认插件仍在运行，且脚本的执行结果正确。
func checkRuntimeAfterRecursion(t *testing.T, p *KernelPlugin) {
	t.Helper()
	const want = "finally,inner,1,closed,async"
	runtimeTestWithin(t, 5*time.Second, "RPC method after recursion", func() {
		if result, rpcError := p.callRpcMethod(context.Background(), "ok", nil); rpcError != nil || result != want {
			t.Errorf("RPC method after recursion = %v, %+v, want %s", result, rpcError, want)
		}
	})
	if state := p.State(); state != PluginStateRunning {
		t.Errorf("state = %s, want running", state)
	}
}

// 超出调用深度后运行时仍然正常时插件继续运行：等待结果的代码得到错误，已经完成的 Promise 仍会通知等待它的代码。
func TestRecursionKeepsWorkingPluginRunning(t *testing.T) {
	const overflow = "RangeError: Maximum call stack size exceeded"
	for name, test := range map[string]struct{ trigger, result, err string }{
		"async function":         {`async () => recurse(0)`, "", overflow},
		"try in async function":  {`async () => { try { recurse(0); } catch (e) { return "caught"; } finally { await null; } }`, "", overflow},
		"generator":              {`() => { function* g() { yield recurse(0); } return [...g()]; }`, "", overflow},
		"host function":          {`() => { const f = new FormData(); f.append("a", "b"); f.forEach(() => recurse(0)); }`, "", overflow},
		"then":                   {`() => sleep(1).then(() => recurse(0))`, "", overflow},
		"then in async function": {`async () => { await sleep(1).then(() => recurse(0)); }`, "", overflow},
		"async then callback":    {`() => sleep(1).then(async () => recurse(0))`, "", overflow},
		"catch":                  {`() => Promise.reject(1).catch(() => recurse(0))`, "", overflow},
		"finally":                {`() => sleep(1).finally(() => recurse(0))`, "", overflow},
		"caught": {`() => sleep(1).then(() => recurse(0)).catch((e) => [e instanceof RangeError, e.message, e.stack.split("\n").length,
			e.stack.startsWith("RangeError: " + e.message + "\n\tat recurse (runtime-test/kernel.js:1:")].join())`,
			"true,Maximum call stack size exceeded,12,true", ""},
		"nobody waits":        {`async () => { Promise.resolve().then(() => recurse(0)); await sleep(5); return "done"; }`, "done", ""},
		"settled in timer":    {`() => new Promise((resolve) => setTimeout(() => { resolve("done"); recurse(0); }, 1)).then((s) => s)`, "done", ""},
		"settled immediately": {`() => new Promise((resolve) => setImmediate(() => { resolve("done"); recurse(0); })).then((s) => s)`, "done", ""},
		"other callbacks": {`async () => {
			const done = [Promise.resolve(1).then(() => recurse(0)).catch(() => "caught"), Promise.resolve(2).then((n) => n)];
			return (await Promise.all(done)).join();
		}`, "caught,2", ""},
		"abort listener": {`() => {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", () => recurse(0));
			controller.signal.addEventListener("abort", {handleEvent() { recurse(0); }});
			try { controller.abort(); throw new Error("next"); } catch (e) { return e.message; }
		}`, "next", ""},
		"async abort listener": {`() => {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", async () => recurse(0));
			const abort = () => {
				try { controller.abort(); } catch (e) { return "wrong catch"; }
				throw new Error("next");
			};
			try { return abort(); } catch (e) { return e.message; }
		}`, "next", ""},
		"async function in abort listener": {`() => {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", () => { (async () => recurse(0))(); });
			try { controller.abort(); } catch (e) { return "wrong catch"; }
			throw new Error("next");
		}`, "", "next"},
		"async chain":                 {`() => recurseAwait()`, "", overflow},
		"async chain in then":         {`() => sleep(1).then(recurseAwait)`, "", overflow},
		"async chain nobody waits":    {`() => sleep(1).then(() => { recurseAwait(); return "saved"; })`, "", overflow},
		"async chain in catch":        {`() => Promise.reject(1).catch(() => { recurseAwait(); })`, "", overflow},
		"async chain after a promise": {`() => { Promise.resolve().then(() => { globalThis.ran = true; }); recurseAwait(); }`, "", overflow},
		"async chain in timer":        {`() => new Promise((resolve) => setTimeout(() => { resolve("done"); recurseAwait(); }, 1))`, "done", ""},
		"async chain in map":          {`() => Promise.all([1, 2].map(async () => { await recurseAwait(); }))`, "", overflow},
		"generator in async method": {`async () => { try { for (const x of (function* () { recurse(0); yield 0; })()) {} } catch (e) { return "caught"; } return "done"; }`,
			"", overflow},
		"async host callback in async method": {`async () => {
			const f = new FormData();
			f.append("a", "b");
			try { f.forEach(async () => { recurse(0); }); } catch (e) { return "caught"; }
			return "done";
		}`, "caught", ""},
		// 宿主函数直接作为 Promise 或定时器的回调，同时有其他 Promise 回调在排队。
		"form data method as callback": {`() => {
			const f = new FormData(), start = sleep(1), other = start.then(() => 1).then(() => "other done");
			f.append("a", "b");
			start.then(FormData.prototype.forEach.bind(f, () => { recurse(0); })).catch(() => {});
			return other;
		}`, "other done", ""},
		"search params method as callback": {`() => {
			const start = sleep(1), other = start.then(() => 1).then(() => "other done");
			start.then(URLSearchParams.prototype.forEach.bind(new URLSearchParams("a=b"), () => { recurse(0); })).catch(() => {});
			return other;
		}`, "other done", ""},
		"buffer function as callback": {`() => {
			const start = sleep(1).then(() => ({valueOf() { recurse(0); }})), other = start.then(() => 1).then(() => "other done");
			start.then(Buffer.from).catch(() => {});
			return other;
		}`, "other done", ""},
		"method in timer": {`() => {
			const f = new FormData();
			f.append("a", "b");
			return new Promise((resolve) => {
				setTimeout(FormData.prototype.forEach.bind(f, () => { Promise.resolve("done").then(resolve); recurse(0); }), 1);
			});
		}`, "done", ""},
		"nested generators": {`() => {
			function* walk(n) { yield n === 0 ? recurse(0) : 0; for (const x of walk(n - 1)) { yield x; } }
			return [...walk(3)];
		}`, "", overflow},
		"delegating generator": {`() => { function* g() { yield* g(); } try { return [...g()]; } catch (e) { return [e instanceof RangeError, e.message].join(); } }`,
			"true,Maximum call stack size exceeded", ""},
		"delegating generator in async function": {`async () => { await null; function* walk(node) { for (const child of node) { yield* walk(child); } } const node = []; node.push(node); return [...walk(node)]; }`,
			"", overflow},
		"stream source":       {`() => new ReadableStream({pull() { recurse(0); }}).getReader().read()`, "", overflow},
		"async stream source": {`() => new ReadableStream({async start() { recurse(0); }}).getReader().read()`, "", overflow},
		"stream transformer": {`() => new ReadableStream({start(c) { c.enqueue(1); }})
			.pipeThrough(new TransformStream({transform() { recurse(0); }})).getReader().read()`, "", overflow},
		"async stream sink": {`() => new Promise((_, reject) => setTimeout(() => {
			new ReadableStream({start(c) { c.enqueue(1); }}).pipeTo(new WritableStream({async write() { recurse(0); }})).catch(reject);
		}, 0))`, "", overflow},
		"async chain in stream sink": {`() => new Promise((_, reject) => setTimeout(() => {
			new ReadableStream({start(c) { c.enqueue(1); }}).pipeTo(new WritableStream({write: recurseAwait})).catch(reject);
		}, 0))`, "", overflow},
	} {
		t.Run(name, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			p := startRuntimeTestPlugin(t, recursionTestHelpers+`siyuan.rpc.bind("trigger", `+test.trigger+`);`)
			runtimeTestWithin(t, runtimeRecursionTestDeadline, "RPC method", func() {
				result, rpcError := p.callRpcMethod(context.Background(), "trigger", nil)
				if rpcError == nil && (test.err != "" || result != test.result) {
					t.Errorf("result = %v, want %s%s", result, test.result, test.err)
				} else if rpcError != nil && (test.err == "" || !strings.Contains(fmt.Sprint(rpcError.Data), test.err)) {
					t.Errorf("RPC error = %+v, want %s%s", rpcError, test.result, test.err)
				}
			})
			p.rpcWriteLeases.Range(func(any, any) bool { t.Error("workspace write lease is still held"); return false })
			checkRuntimeAfterRecursion(t, p)
			if name == "async chain after a promise" && evalRuntimeTest(t, p, "String(globalThis.ran)") != "true" {
				t.Error("a waiting promise callback was lost")
			}
		})
	}

	for name, script := range map[string]string{
		"onload":        `siyuan.plugin.lifecycle.onload = async () => { recurse(0); };`,
		"onload then":   `siyuan.plugin.lifecycle.onload = () => sleep(1).then(() => recurse(0));`,
		"during onload": `setTimeout(async () => recurse(0), 0); siyuan.plugin.lifecycle.onload = () => sleep(20);`,
		"timer":         `setTimeout(recurseAwait, 0); siyuan.plugin.lifecycle.onload = () => sleep(20);`,
		"stream":        `new ReadableStream({async pull() { recurse(0); }});`,
	} {
		t.Run("start/"+name, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			checkRuntimeAfterRecursion(t, startRuntimeTestPlugin(t, recursionTestHelpers+script))
		})
	}
}

// 未超过限制的 yield* 不受影响，包括提前结束时逐层执行的 finally。
func TestDelegatingGeneratorsBelowLimit(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.closed = 0;
		function* nested(n) { try { if (n > 0) { return 1 + (yield* nested(n - 1)); } yield "value"; return 0; } finally { closed++; } }
	`)
	for script, want := range map[string]string{
		`(() => { const g = nested(9000), first = g.next(); return JSON.stringify([first, g.next(), g.next()]); })()`:                        `[{"value":"value","done":false},{"value":9000,"done":true},{"done":true}]`,
		`(() => { const g = nested(3000); g.next(); closed = 0; return JSON.stringify([g.return("end"), closed]); })()`:                      `[{"value":"end","done":true},3001]`,
		`JSON.stringify([nested(0).next.name, nested(0).next.length, Object.keys(Object.getPrototypeOf(Object.getPrototypeOf(nested(0))))])`: `["next",1,[]]`,
	} {
		if got := evalRuntimeTest(t, p, script); got != want {
			t.Errorf("%s = %s, want %s", script, got, want)
		}
	}
}

// 递归位于多层异步函数之内时插件继续运行，日志中有递归函数的位置；在 await 之后时插件会停止，日志中也有位置。
func TestAsyncRecursionReportsPosition(t *testing.T) {
	const caught, position = `async () => { try { await parse(); } catch (e) { siyuan.logger.error(e); } }`, "recurse (runtime-test/kernel.js:1:"
	helpers := recursionTestHelpers + `async function parse() { recurse(0); }; `
	for name, script := range map[string]string{
		"nested": `siyuan.plugin.lifecycle.onrunning = () => { setImmediate(` + caught + `); };`,
		"try":    `siyuan.plugin.lifecycle.onrunning = () => { setImmediate(async () => { try { parse(); } catch (e) { return "caught"; } }); };`,
		"abort": `siyuan.plugin.lifecycle.onrunning = () => {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", async () => { recurse(0); });
			controller.abort();
		};`,
		"stream after await": `siyuan.plugin.lifecycle.onrunning = () => {
			const source = new ReadableStream({start(c) { c.enqueue(1); c.close(); }});
			source.pipeThrough(new TransformStream({async transform() { await null; recurse(0); }})).getReader().read();
		};`,
		"await":   `siyuan.plugin.lifecycle.onrunning = () => { setImmediate(async () => { await null; recurse(0); }); };`,
		"then":    `siyuan.plugin.lifecycle.onrunning = () => { sleep(1).then(async () => { await parse(); }); };`,
		"timer":   `siyuan.plugin.lifecycle.onrunning = () => { setTimeout(` + caught + `, 0); };`,
		"event":   `siyuan.event.handler = ` + caught + `;`,
		"running": `siyuan.plugin.lifecycle.onrunning = ` + caught + `;`,
	} {
		t.Run(name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			p := startRuntimeTestPlugin(t, helpers+script)
			if name == "event" {
				p.runtimeEventHandler(createEventMessage("go", nil))
			}
			waitRuntimeTest(t, "position in the log", func() bool { return strings.Contains(readLog(), position) })
			if strings.HasSuffix(name, "await") {
				waitBrokenRuntimeTest(t, p, readLog)
			} else {
				checkRuntimeAfterRecursion(t, p)
			}
		})
	}
}

// 监听函数抛出的值无论能否转换为文本，都不影响其他监听函数与依赖的信号。
func TestAbortListenerErrorsAreIndependent(t *testing.T) {
	const long = "l1\\nl2\\nl3\\nl4\\nl5\\nl6\\nl7\\nl8\\nl9\\nl10\\nl11\\nl12"
	for name, test := range map[string]struct{ thrown, log string }{
		"message":           {`new Error("plain message")`, "abort listener: Error: plain message\n\tat "},
		"long message":      {`new Error("` + long + `")`, "l12\n\tat "},
		"string":            {`"plain text"`, "abort listener: plain text at "},
		"undefined":         {`undefined`, "abort listener: undefined at "},
		"null prototype":    {`Object.create(null)`, "abort listener: failed to describe the error"},
		"toString throws":   {`({toString() { throw new Error("inner"); }})`, "abort listener: failed to describe the error"},
		"message throws":    {`new (class extends Error { get message() { throw new Error("inner"); } })()`, "abort listener: "},
		"proxy":             {`new Proxy(new Error("x"), {get() { throw new Error("trap"); }})`, "abort listener: failed to describe the error"},
		"toString recurses": {`({toString() { recurse(0); }})`, "abort listener: failed to describe the error"},
		"stack recurses":    {`Object.defineProperty(new Error("x"), "stack", {get() { recurse(0); }})`, "abort listener: Error: x at "},
	} {
		t.Run(name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			p := startRuntimeTestPlugin(t, recursionTestHelpers)
			if got := evalRuntimeTestAsync(t, p, `(async () => {
				const events = [], controller = new AbortController(), dependent = AbortSignal.any([controller.signal]);
				controller.signal.addEventListener("abort", () => { Promise.resolve().then(() => events.push("queued")); throw `+test.thrown+`; });
				controller.signal.addEventListener("abort", () => { events.push("second"); });
				dependent.addEventListener("abort", () => { events.push("dependent"); });
				try { controller.abort(); } catch (e) { events.push("abort() threw"); }
				await sleep(1);
				return events.sort().join() + " " + dependent.aborted;
			})()`); got != "dependent,queued,second true" {
				t.Errorf("events = %s", got)
			}
			waitRuntimeTest(t, "error in the log", func() bool { return strings.Contains(readLog(), test.log) })
			checkRuntimeAfterRecursion(t, p)
		})
	}
}

const brokenRuntimeTestLog = "plugin stopped: the script can no longer run"

// waitBrokenRuntimeTest 等待插件因运行时不可用而停止，并确认租约与事件循环已经释放。
func waitBrokenRuntimeTest(t *testing.T, p *KernelPlugin, readLog func() string) {
	t.Helper()
	waitRuntimeTest(t, "error state", func() bool { return p.State() == PluginStateError })
	p.rpcWriteLeases.Range(func(any, any) bool { t.Error("workspace write lease is still held"); return false })
	if !strings.Contains(readLog(), brokenRuntimeTestLog) {
		t.Error("the reason was not logged")
	}
	if err := p.worker.Run(func(*goja.Runtime) (any, error) { return nil, nil }, nil); err == nil {
		t.Error("event loop is still running")
	}
}

// 在 await 之后超出调用深度时，goja 不再执行 Promise 回调，插件应转入错误状态，而不是使等待它的调用一直挂起。
func TestAsyncRecursionStopsPlugin(t *testing.T) {
	for name, trigger := range map[string]string{
		"after await":   `async () => { await null; recurse(0); }`,
		"after timer":   `async () => { await sleep(1); recurse(0); }`,
		"after storage": `async () => { await siyuan.storage.list("/"); recurse(0); }`,
		"async chain":   `async () => { await null; await recurseAwait(); }`,
		"nested generators": `async () => {
			await null;
			function* walk(n) { yield n === 0 ? recurse(0) : 0; for (const x of walk(n - 1)) { yield x; } }
			return [...walk(3)];
		}`,
		"timer":         `() => new Promise(() => setTimeout(async () => { await null; recurse(0); }, 0))`,
		"immediate":     `() => new Promise(() => setImmediate(async () => { await null; recurse(0); }))`,
		"native caller": `() => Promise.all([1, 2].map(async () => { await sleep(1); recurse(0); }))`,
		"then callback": `() => sleep(1).then(async () => { await null; recurse(0); })`,
		"stream source": `async () => {
			const reader = new ReadableStream({async pull() { await sleep(1); recurse(0); }}, {highWaterMark: 0}).getReader();
			await reader.read();
		}`,
		"nested callbacks": `() => {
			const signal = AbortSignal.timeout(1); // 宿主代码触发事件，执行监听函数之前先执行已排队的回调
			return new Promise(() => signal.addEventListener("abort", async () => { await null; recurse(0); }));
		}`,
		"stream sink": `() => new Promise((_, reject) => setTimeout(() => {
			new ReadableStream({start(c) { c.enqueue(1); }}).pipeTo(new WritableStream({async write() { await null; recurse(0); }})).catch(reject);
		}, 0))`,
		"abort listener": `async () => {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", async () => { await null; recurse(0); });
			await null;
			controller.abort();
			await sleep(60000);
		}`,
	} {
		t.Run(name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			p := startRuntimeTestPlugin(t, recursionTestHelpers+`siyuan.rpc.bind("trigger", `+trigger+`);`)
			runtimeTestWithin(t, runtimeRecursionTestDeadline, "RPC method", func() {
				if _, rpcError := p.callRpcMethod(context.Background(), "trigger", nil); rpcError == nil {
					t.Error("RPC method succeeded")
				}
			})
			waitBrokenRuntimeTest(t, p, readLog)
		})
	}

	const handler = `siyuan.event.handler = async (event) => { if (event.type === "go") { await null; recurse(0); } };
		siyuan.server.private.http.handler = async () => { await null; recurse(0); };`
	t.Run("event handler", func(t *testing.T) {
		readLog := setRuntimeTestWorkspace(t)
		p := startRuntimeTestPlugin(t, recursionTestHelpers+handler)
		p.runtimeEventHandler(createEventMessage("go", nil))
		waitBrokenRuntimeTest(t, p, readLog)
	})
	t.Run("HTTP handler", func(t *testing.T) {
		readLog := setRuntimeTestWorkspace(t)
		p := startRuntimeTestPlugin(t, recursionTestHelpers+handler)
		GetManager().plugins.Store(p.Name, p)
		t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
		service := startServiceTestServer(t, p)
		runtimeTestWithin(t, 5*time.Second, "HTTP request", func() {
			if response, err := http.Get(service + "/"); err == nil {
				response.Body.Close()
				if response.StatusCode < 500 {
					t.Errorf("status = %d", response.StatusCode)
				}
			}
		})
		waitBrokenRuntimeTest(t, p, readLog)
	})
	t.Run("onunload", func(t *testing.T) {
		readLog := setRuntimeTestWorkspace(t)
		p := startRuntimeTestPluginOnce(t, recursionTestHelpers+`siyuan.plugin.lifecycle.onunload = async () => { await null; recurse(0); };`)
		runtimeTestWithin(t, 5*time.Second, "stop", func() {
			if ok, err := p.stop(); !ok || err != nil {
				t.Errorf("stop = %v, %v", ok, err)
			}
		})
		if state := p.State(); state != PluginStateStopped || !strings.Contains(readLog(), brokenRuntimeTestLog) {
			t.Errorf("state = %s, want stopped with the reason in the log", state)
		}
	})

	for name, script := range map[string]string{
		"top level":           `recurseAwait();`,
		"top level await":     `(async () => { await null; recurse(0); })();`,
		"onload after await":  `siyuan.plugin.lifecycle.onload = async () => { await sleep(1); recurse(0); };`,
		"before async onload": `(async () => { await sleep(1); recurse(0); })(); siyuan.plugin.lifecycle.onload = () => sleep(60000);`,
	} {
		t.Run("start/"+name, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test", Kernel: model.KernelPetal{JS: recursionTestHelpers + script, Existed: true}})
			runtimeTestWithin(t, runtimeRecursionTestDeadline, "plugin start", func() {
				pluginMu := GetManager().getPluginMu(p.Name) // 与 StartPlugin 相同
				pluginMu.Lock()
				defer pluginMu.Unlock()
				if err := p.start(); err == nil {
					t.Error("start succeeded")
				}
			})
			waitRuntimeTest(t, "error state", func() bool { return p.State() == PluginStateError })
		})
	}
}

// 宿主函数作为 Promise 回调执行时，它调用的异步函数超出调用深度，而宿主函数自身正常返回。
func TestAsyncRecursionCalledFromHostFunctionStopsPlugin(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, recursionTestHelpers)
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("host", func(call goja.FunctionCall) goja.Value {
			callback, _ := goja.AssertFunction(call.Argument(0))
			_, _ = callback(goja.Undefined())
			return goja.Undefined()
		})
	}); err != nil {
		t.Fatal(err)
	}
	evalRuntimeTest(t, p, `setTimeout(() => Promise.resolve(async () => { await null; recurse(0); }).then(host), 0); 0`)
	waitBrokenRuntimeTest(t, p, readLog)
}

// 宿主函数中的 Go panic 与超出调用深度相同：等待结果的代码得到错误，运行时不可用时插件停止。
func TestPanicInHostFunction(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, recursionTestHelpers+`
		siyuan.rpc.bind("sync", () => crash());
		siyuan.rpc.bind("async", async () => crash());
		siyuan.rpc.bind("then", () => sleep(1).then(() => crash()));
		siyuan.rpc.bind("timer", () => new Promise((resolve) => setTimeout(() => { resolve(); crash(); }, 1)));
		siyuan.rpc.bind("after await", async () => { await null; crash(); });
	`)
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("crash", func(goja.FunctionCall) goja.Value { panic("test panic") })
	}); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"sync", "async", "then", "timer"} {
		runtimeTestWithin(t, 5*time.Second, "RPC method "+method, func() {
			_, rpcError := p.callRpcMethod(context.Background(), method, nil)
			if method != "timer" && (rpcError == nil || !strings.Contains(fmt.Sprint(rpcError.Data), "test panic")) {
				t.Errorf("RPC error of %s = %+v", method, rpcError)
			}
		})
		checkRuntimeAfterRecursion(t, p)
	}
	if !strings.Contains(readLog(), "panic in script callback: test panic\ngoroutine ") {
		t.Error("the panic was logged without its stack")
	}
	runtimeTestWithin(t, 5*time.Second, "RPC method", func() {
		if _, rpcError := p.callRpcMethod(context.Background(), "after await", nil); rpcError == nil {
			t.Error("RPC method succeeded")
		}
	})
	waitBrokenRuntimeTest(t, p, readLog)
}

// 替换后的 Promise.prototype.then 外观与原来的相同，回调仍按登记顺序执行。
func TestPromiseThenKeepsItsBehaviour(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for script, want := range map[string]string{
		`JSON.stringify([Promise.prototype.then.name, Promise.prototype.then.length, Object.getOwnPropertyDescriptor(Promise.prototype, "then")])`: `["then",2,{"writable":true,"enumerable":false,"configurable":true}]`,
		`(() => { try { Promise.prototype.then.call({}, () => {}); } catch (e) { return e.name; } })()`:                                            "TypeError",
		`(() => { class P extends Promise {} return String(P.resolve(1).then((n) => n) instanceof P); })()`:                                        "true",
	} {
		if got := evalRuntimeTest(t, p, script); got != want {
			t.Errorf("%s = %s, want %s", script, got, want)
		}
	}
	evalRuntimeTest(t, p, `
		globalThis.events = [];
		const log = (value) => () => { events.push(value); };
		(async () => { log("a1")(); await null; log("a2")(); await null; log("a3")(); })();
		Promise.resolve().then(log("b1")).then(log("b2")).then(log("b3"));
		new Promise((resolve) => resolve({then(r) { log("c1")(); r(); }})).then(log("c2"));
		Promise.resolve().then(() => Promise.resolve().then(log("d1"))).then(log("d2"));
		Promise.reject(1).catch(function () { "use strict"; log("e" + (this === undefined))(); });
		Promise.resolve(5).then(undefined, 1).then((n) => events.push("f" + n));
		0`)
	if got, want := evalRuntimeTest(t, p, `events.join()`), "a1,a2,b1,c1,etrue,a3,b2,c2,d1,f5,b3,d2"; got != want {
		t.Errorf("order = %s, want %s", got, want)
	}
}

// 更新引擎时保证仍能匹配代理对以及包含它们的分支、分组与重复，期望值与 Node.js 一致。
func TestRegularExpressionsMatchEmoji(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for script, want := range map[string]string{
		`"- [ ] 任务 📅 2026-12-27".match(/(?:due|📅)\s*(\d{4}-\d\d-\d\d)/)?.[1]`: `2026-12-27`,
		`"- 📅".search(/foo|📅/)`:                                                `2`,
		`"完成 ✅ 😀".search(/\s😀/)`:                                               `4`,
		`"ok👍".search(/[a-z]+👍/)`:                                              `0`,
		`"5👍".search(/\d(?:😀|👍)/)`:                                             `0`,
		`"🇺🇸🇨🇳".search(/🇨🇳|🇯🇵/)`:                                               `4`,
		`"爸爸👨‍👩‍👧".replace(/👨‍👩‍👧|👨‍👩/g, "x")`:                                 `爸爸x`,
		`"去𠮷野家".search(/𠮷|𠀀/)`:                                                 `1`,
		`"𠮷𠮷𠮷".match(/(?:𠮷){2}/)?.[0].length`:                                  `4`,
		`"A😀".search(/a😀|b👍/i)`:                                                `0`,
		`"x📅1".search(/(?<=📅)\d/)`:                                             `3`,
		`"😀x😁x".search(/(?:[^😀]|a)x/u)`:                                        `3`,
		`"📅 a ⏰ b".split(/📅|⏰/).join("|")`:                                     `| a | b`,
		`"😀😀a".replace(/^😀+/u, "")`:                                            `a`,
		`"a😀".match(/.$/u)[0].length`:                                          `2`,
		`"a😀".match(/.$/)[0].length`:                                           `1`,
		`"🔼高 🔽低".replace(/(?<icon>🔼|🔽)/g, "[$<icon>]")`:                        `[🔼]高 [🔽]低`,
		`"#标签 😀#tag".match(/#[^\s#😀]+/gu).join()`:                              `#标签,#tag`,
		`"❤️ 1️⃣".replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\ufe0f?/gu, "x")`: `x 1️⃣`,
		`"中文😀abc".replace(/[^\u4e00-\u9fa5a-z]/g, "").length`:                  `5`,
		`/^[\ud83c-\ud83e][\udc00-\udfff]$/.test("👍")`:                         `true`,
		`"a👍🏽b".replace(/👍(?:🏻|🏼|🏽)?/u, "x")`:                                  `axb`,
	} {
		if got := evalRuntimeTest(t, p, `String(`+script+`)`); got != want {
			t.Errorf("%s = %s, want %s", script, got, want)
		}
	}
}

// 各延迟之间的间隔远大于创建全部定时器所需的时间，机器繁忙时结果也相同。setTimeout 与 setInterval 按到期时间、创建顺序执行，setImmediate 按创建顺序执行。
func TestTimersRunInOrder(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for _, test := range []struct{ name, script, want string }{
		{"equal delays", `for (let i = 0; i < 100; i++) { setTimeout(() => log(i), i % 2 * 200); }
			setTimeout(() => finish(), 400);`,
			`Array.from({length: 100}, (_, i) => i).sort((a, b) => a % 2 - b % 2 || a - b).join()`},
		{"close delays", `for (let i = 0; i < 40; i++) { setTimeout(() => log(39 - i), (40 - i) * 20); }
			setTimeout(() => finish(), 1000);`,
			`Array.from({length: 40}, (_, i) => i).join()`},
		{"busy loop", `setTimeout(() => log("c"), 9); setTimeout(() => log("b"), 5); setTimeout(() => log("a"), 1);
			setTimeout(() => log("d"), 9); setTimeout(() => finish(), 9);
			for (const end = Date.now() + 15; Date.now() < end;) {}`,
			`"a,b,c,d"`},
		{"intervals", `let i = 0;
			const interval = setInterval(() => { log("i" + i); if (++i === 2) { clearInterval(interval); finish(); } }, 10);
			setTimeout(() => log("t10"), 10); setTimeout(() => log("t5"), 5);`,
			`"t5,i0,t10,i1"`},
		{"nested", `setTimeout(() => { log(1); setTimeout(() => { log(4); finish(); }, 0); Promise.resolve().then(() => log(2)); }, 0); setTimeout(() => log(3), 0);
			for (const end = Date.now() + 3; Date.now() < end;) {}`,
			`"1,2,3,4"`},
		{"immediates", `for (let i = 0; i < 50; i++) { setImmediate(log, i); } setImmediate(finish);`,
			`Array.from({length: 50}, (_, i) => i).join()`},
	} {
		evalRuntimeTest(t, p, `{ const events = globalThis.events = []; globalThis.finished = false;
			const log = (value) => { events.push(value); }, finish = () => { finished = true; };
			`+test.script+` } 0`)
		waitRuntimeTest(t, test.name, func() bool { return evalRuntimeTest(t, p, `String(finished)`) == "true" })
		if got, want := evalRuntimeTest(t, p, `events.join()`), evalRuntimeTest(t, p, test.want); got != want {
			t.Errorf("%s = %s, want %s", test.name, got, want)
		}
	}
}

// 在其他回调与自身的回调中清除定时器，且大量定时器都只执行一次。
func TestTimersClearedDuringExecution(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	evalRuntimeTest(t, p, `
		globalThis.events = [];
		globalThis.runs = new Map();
		const later = [];
		setTimeout(() => { later.forEach(clearTimeout); events.push("cleared"); }, 1);
		later.push(setTimeout(() => events.push("timeout"), 1), setInterval(() => events.push("interval"), 1), setTimeout(() => events.push("later"), 5));
		const self = setTimeout(() => { clearTimeout(self); clearTimeout(self); events.push("self"); }, 2);
		const other = setInterval(() => { clearInterval(other); setTimeout(() => events.push("restarted"), 1); throw new Error("ignored"); }, 3);
		const count = 5000, pending = [];
		for (let i = 0; i < count; i++) {
			pending.push(setTimeout((index) => {
				runs.set(index, (runs.get(index) ?? 0) + 1);
				if (index % 5 === 0) { clearTimeout(pending[index + 1]); }
			}, i % 7, i));
		}
		for (let i = 2; i < count; i += 5) { clearInterval(pending[i]); }
		setTimeout(() => { globalThis.finished = true; }, 30);
		0`)
	waitRuntimeTest(t, "timers", func() bool { return evalRuntimeTest(t, p, `String(globalThis.finished)`) == "true" })
	if got := evalRuntimeTest(t, p, `events.join()`); got != "cleared,self,restarted" {
		t.Errorf("events = %s", got)
	}
	if got := evalRuntimeTest(t, p, `String([...runs.values()].every((n) => n === 1) && [...runs.keys()].every((i) => i % 5 !== 2) &&
		Array.from({length: 5000}, (_, i) => i).every((i) => i % 5 === 1 || i % 5 === 2 || runs.has(i)))`); got != "true" {
		t.Error("timers were lost, repeated or ran after being cleared")
	}
}

// 系统定时器提前触发时，未到期的回调既不提前执行也不丢失。
func TestTimerQueueWaitsWhenWokenEarly(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	evalRuntimeTest(t, p, `const begin = Date.now(); setTimeout(() => { globalThis.elapsed = Date.now() - begin; }, 40); 0`)
	for range 10 {
		if _, err := p.worker.RunSync(func(*goja.Runtime) (any, error) { p.timers.runDue(); return nil, nil }); err != nil {
			t.Fatal(err)
		}
	}
	if got := evalRuntimeTest(t, p, `typeof globalThis.elapsed`); got != "undefined" {
		t.Fatal("the callback ran early")
	}
	waitRuntimeTest(t, "timer", func() bool { return evalRuntimeTest(t, p, `String(globalThis.elapsed >= 39)`) == "true" })
}

func TestHooksSetAfterTopLevelAwaitAreCalled(t *testing.T) {
	setRuntimeTestWorkspace(t)
	for range 20 {
		p := startRuntimeTestPlugin(t, `
			globalThis.order = [];
			(async () => {
				await siyuan.rpc.bind("first", () => {});
				for (let i = 0; i < 5000; i++) { order.length = 0; }
				await siyuan.rpc.bind("second", () => {});
				siyuan.plugin.lifecycle.onload = () => { order.push("onload"); };
			})();
		`)
		if got := evalRuntimeTest(t, p, `order.join()`); got != "onload" {
			t.Fatalf("called hooks = %q, want onload", got)
		}
		p.stop()
	}
}

// 顶层代码登记监听后立即出错时，关闭监听器不能与仍在执行的登记相互等待。
func TestFailedStartClosesStorageWatcher(t *testing.T) {
	setRuntimeTestWorkspace(t)
	for range 40 {
		p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test",
			Kernel: model.KernelPetal{JS: `siyuan.storage.watcher.add("/"); throw new Error("halfway");`, Existed: true}})
		runtimeTestWithin(t, 5*time.Second, "failed start", func() {
			if err := p.start(); err == nil || !strings.Contains(err.Error(), "halfway") {
				t.Errorf("start error = %v", err)
			}
		})
		if state := p.State(); state != PluginStateError {
			t.Fatalf("state = %s, want error", state)
		}
	}
}
