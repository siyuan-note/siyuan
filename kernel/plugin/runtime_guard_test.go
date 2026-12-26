// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"errors"
	"fmt"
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
	runtimeTestWithin(t, 5*time.Second, "plugin start", func() {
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
			h.BindOnClose(&WsManager{BufferedAmount: &atomic.Int64{},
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
		{"rejection value", `Promise.reject({toString() { throw new Error("nested"); }})`, "unhandled promise rejection: failed to describe the error"},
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
	const want = "maximum call stack size exceeded"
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
	// 在普通的 Promise 回调中超出限制时，运行时仍然正常。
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

// 异步函数超出调用深度后 goja 运行时不再执行任何微任务，插件应转入错误状态，而不是使等待它的调用、停用与退出一直挂起。
func TestAsyncRecursionStopsPlugin(t *testing.T) {
	const recurse = `function recurse(n) { return recurse(n + 1) + 1; }
		async function recurseAwait() { await recurseAwait(); }
		siyuan.plugin.lifecycle.onunload = async () => { await null; };
	`
	for name, trigger := range map[string]string{
		"async function": `siyuan.rpc.bind("trigger", async () => recurse(0));`,
		"after await":    `siyuan.rpc.bind("trigger", async () => { await null; recurse(0); });`,
		"async chain":    `siyuan.rpc.bind("trigger", () => recurseAwait());`,
		"timer":          `siyuan.rpc.bind("trigger", () => new Promise(() => setTimeout(async () => recurse(0), 0)));`,
		"stream in timer": `siyuan.rpc.bind("trigger", () => new Promise((_, reject) => setTimeout(() => {
			new ReadableStream({start(c) { c.enqueue(1); }}).pipeTo(new WritableStream({async write() { recurse(0); }})).catch(reject);
		}, 0)));`,
		"stream before timer": `siyuan.rpc.bind("trigger", async () => {
			let i = 0;
			new ReadableStream({async pull(c) { if (i++ < 2) { c.enqueue(i); } else { recurse(0); } }}, {highWaterMark: 3});
			await new Promise((resolve) => setTimeout(resolve, 100));
		});`,
		"nested generators": `siyuan.rpc.bind("trigger", () => {
			function* walk(n) { yield n === 0 ? recurse(0) : 0; for (const x of walk(n - 1)) { yield x; } }
			return [...walk(3)];
		});`,
	} {
		t.Run(name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			p := startRuntimeTestPlugin(t, recurse+trigger)
			runtimeTestWithin(t, 10*time.Second, "RPC method", func() {
				if _, rpcError := p.callRpcMethod(context.Background(), "trigger", nil); rpcError == nil {
					t.Error("RPC method succeeded")
				}
			})
			waitRuntimeTest(t, "error state", func() bool { return p.State() == PluginStateError })
			p.rpcWriteLeases.Range(func(any, any) bool { t.Error("workspace write lease is still held"); return false })
			if !strings.Contains(readLog(), "maximum call stack size was exceeded in an async function") {
				t.Error("the reason was not logged")
			}
			if err := p.worker.Run(func(*goja.Runtime) (any, error) { return nil, nil }, nil); err == nil {
				t.Error("event loop is still running")
			}
		})
	}

	for name, script := range map[string]string{
		"top level":          recurse + `recurseAwait();`,
		"top level stream":   recurse + `new ReadableStream({async pull() { recurse(0); }});`,
		"onload":             recurse + `siyuan.plugin.lifecycle.onload = async () => { recurse(0); };`,
		"onload after await": recurse + `siyuan.plugin.lifecycle.onload = async () => { await new Promise((resolve) => setTimeout(resolve, 10)); recurse(0); };`,
		"before async onload": recurse + `setTimeout(async () => recurse(0), 0);
			siyuan.plugin.lifecycle.onload = async () => { await new Promise((resolve) => setTimeout(resolve, 100)); };`,
	} {
		t.Run("start/"+name, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test", Kernel: model.KernelPetal{JS: script, Existed: true}})
			runtimeTestWithin(t, 10*time.Second, "plugin start", func() {
				pluginMu := GetManager().getPluginMu(p.Name) // 与 StartPlugin 相同
				pluginMu.Lock()
				defer pluginMu.Unlock()
				_ = p.start() // 在 onload 的最后才出错时，启动可能已经完成
			})
			waitRuntimeTest(t, "error state", func() bool { return p.State() == PluginStateError })
		})
	}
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
