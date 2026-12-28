// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// setLifecycleTestLimits 缩短停止插件的时限。
func setLifecycleTestLimits(t *testing.T) {
	t.Helper()
	task, unload, interrupt, storage, start := pluginTaskTimeout, pluginUnloadTimeout, pluginInterruptTimeout, pluginStorageTimeout, pluginsStartTimeout
	pluginTaskTimeout, pluginUnloadTimeout, pluginInterruptTimeout = 150*time.Millisecond, 300*time.Millisecond, 300*time.Millisecond
	pluginsStartTimeout = 300 * time.Millisecond
	t.Cleanup(func() {
		pluginTaskTimeout, pluginUnloadTimeout, pluginInterruptTimeout, pluginStorageTimeout, pluginsStartTimeout = task, unload, interrupt, storage, start
	})
}

// newLifecycleTestManager 返回源码变更时不重新加载的插件管理器，测试结束时停止其中的插件。
func newLifecycleTestManager(t *testing.T) *PluginManager {
	t.Helper()
	model.Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	m := &PluginManager{context: context.Background(), pluginsDir: filepath.Join(util.DataDir, "plugins"),
		sourceWatch: newPluginSourceWatchState(func(string) {}), sourceWatchMode: pluginSourceWatchPolling}
	stopTestPluginsOnCleanup(t, m)
	return m
}

func stopTestPluginsOnCleanup(t *testing.T, m *PluginManager) {
	t.Cleanup(func() {
		m.plugins.Range(func(name, _ any) bool {
			m.StopPlugin(&model.Petal{Name: name.(string)})
			return true
		})
	})
}

func lifecycleTestPetal(name, script string) *model.Petal {
	return &model.Petal{Name: name, Enabled: true, Kernel: model.KernelPetal{JS: script, Existed: true}}
}

// loadLifecycleTestPetals 在测试工作空间中安装并启用以 scripts 为 kernel.js 的插件。
func loadLifecycleTestPetals(t *testing.T, scripts map[string]string) {
	t.Helper()
	files, petals := map[string]string{}, []*model.Petal{}
	for name, script := range scripts {
		dir := filepath.Join(util.DataDir, "plugins", name)
		files[filepath.Join(dir, "plugin.json")] = fmt.Sprintf(`{"name": %q, "version": "1.0.0", "kernels": ["all"]}`, name)
		files[filepath.Join(dir, "index.js")] = ""
		files[filepath.Join(dir, "kernel.js")] = script
		petals = append(petals, &model.Petal{Name: name, Enabled: true})
	}
	data, err := json.Marshal(petals)
	if err != nil {
		t.Fatal(err)
	}
	files[filepath.Join(util.DataDir, "storage", "petal", "petals.json")] = string(data)
	for path, content := range files {
		if err = os.MkdirAll(filepath.Dir(path), 0755); err == nil {
			err = os.WriteFile(path, []byte(content), 0644)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if loaded := model.LoadKernelPetals(); len(loaded) != len(scripts) {
		t.Fatalf("%d of %d plugins are loaded", len(loaded), len(scripts))
	}
}

// lifecycleTestStuck 等待脚本把 name 报告为已进入的位置。
func lifecycleTestStuck(t *testing.T, readLog func() string, name string) {
	t.Helper()
	waitRuntimeTest(t, name, func() bool { return strings.Contains(readLog(), "stuck in "+name) })
}

// 无论脚本停在哪里，停用插件都在有限的时间内完成，并释放租约；之后可以用新的运行时再次启动。
func TestStopInterruptsStuckPlugin(t *testing.T) {
	const helpers = `
		const spin = (name) => { siyuan.logger.info("stuck in " + name); while (true) { try { while (true) {} } catch (e) {} finally { continue; } } };
		const continued = () => { siyuan.logger.info("the script continued"); };
		siyuan.event.handler = (event) => { if (event.type === "go") { go(); } };
		siyuan.plugin.lifecycle.onunload = () => { siyuan.logger.info("onunload called"); };
		siyuan.rpc.bind("ping", () => "pong");
	`
	for _, test := range []struct {
		name, script string
		trigger      func(p *KernelPlugin)
	}{
		{"timer", `globalThis.go = () => { setTimeout(() => spin("timer"), 1); };`, nil},
		{"interval", `globalThis.go = () => { setInterval(() => spin("interval"), 1); };`, nil},
		{"immediate", `globalThis.go = () => { for (let i = 0; i < 50; i++) { setImmediate(() => spin("immediate")); } };`, nil},
		{"promise callback", `globalThis.go = () => { setTimeout(() => { Promise.resolve().then(() => spin("promise callback")); }, 1); };`, nil},
		{"async function", `globalThis.go = () => { setTimeout(async () => { await null; spin("async function"); }, 1); };`, nil},
		{"endless promises", `globalThis.go = () => { setTimeout(async () => { siyuan.logger.info("stuck in endless promises"); while (true) { await null; } }, 1); };`, nil},
		{"event getter", `class Item { constructor() { Object.defineProperty(this, "value", {enumerable: true, get() { spin("event getter"); }}); } }
			globalThis.go = () => { siyuan.event.emit("plugin", new Item()); };`, nil},
		{"native callback", `globalThis.go = () => { setTimeout(() => { [1, 2, 3].map(() => [2, 1].sort(() => spin("native callback"))); }, 1); };`, nil},
		{"getter", `globalThis.go = () => { setTimeout(() => { ({get value() { return spin("getter"); }}).value; continued(); }, 1); };`, nil},
		{"proxy", `globalThis.go = () => { setTimeout(() => { "x" in new Proxy({}, {has: () => spin("proxy")}); continued(); }, 1); };`, nil},
		{"string conversion", `globalThis.go = () => { setTimeout(() => { "" + {toString() { return spin("string conversion"); }}; continued(); }, 1); };`, nil},
		{"replace callback", `globalThis.go = () => { setTimeout(() => { "aa".replace(/a/g, () => spin("replace callback")); continued(); }, 1); };`, nil},
		{"JSON reviver", `globalThis.go = () => { setTimeout(() => { JSON.parse("[1, 2]", () => spin("JSON reviver")); continued(); }, 1); };`, nil},
		{"generator", `function* inner() { try { yield 1; spin("generator"); } finally { yield 2; } }
			function* outer() { try { yield* inner(); } finally { yield 3; } }
			globalThis.go = () => { setTimeout(() => { for (const value of outer()) {} continued(); }, 1); };`, nil},
		{"async chain", `const chain = async (depth) => { try { await null; if (depth > 0) { await chain(depth - 1); } else { spin("async chain"); } } finally { continued(); } };
			globalThis.go = () => { setTimeout(() => chain(20).then(continued, continued), 1); };`, nil},
		{"abort listener", `const controller = new AbortController();
			for (let i = 0; i < 3; i++) { controller.signal.addEventListener("abort", () => spin("abort listener")); }
			globalThis.go = () => { setTimeout(() => { controller.abort(); continued(); }, 1); };`, nil},
		{"log argument", `globalThis.go = () => { setTimeout(() => { console.log("%s", {toString() { return spin("log argument"); }}); continued(); }, 1); };`, nil},
		{"stream", `globalThis.go = () => { setTimeout(() => { new ReadableStream({pull(c) { c.enqueue(1); spin("stream"); }}, {highWaterMark: 5}); Promise.resolve().then(continued); }, 1); };`, nil},
		{"rpc method", `siyuan.rpc.bind("spin", () => spin("rpc method"));`, func(p *KernelPlugin) {
			for range 20 {
				go p.callRpcMethod(context.Background(), "spin", nil)
			}
		}},
		{"repeated calls", `globalThis.go = () => spin("repeated calls");`, func(p *KernelPlugin) {
			// 同一任务中的 Go 代码在一次调用被中断后继续调用脚本。
			p.worker.Run(func(rt *goja.Runtime) (any, error) {
				spin, _ := goja.AssertFunction(rt.Get("go"))
				for range 5 {
					spin(goja.Undefined())
				}
				return nil, nil
			}, nil)
		}},
		{"event handler", `globalThis.go = () => spin("event handler");`, func(p *KernelPlugin) {
			for range 20 {
				p.runtimeEventHandler(createEventMessage("go", nil))
			}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			setLifecycleTestLimits(t)
			m := newLifecycleTestManager(t)
			petal := lifecycleTestPetal("stuck", helpers+test.script)
			if !m.StartPlugin(petal) {
				t.Fatal("start failed")
			}
			p := m.GetPlugin("stuck")
			if test.trigger == nil {
				p.runtimeEventHandler(createEventMessage("go", nil))
			} else {
				test.trigger(p)
			}
			lifecycleTestStuck(t, readLog, test.name)
			var stopped bool
			runtimeTestWithin(t, 10*time.Second, "stop", func() { stopped = m.StopPlugin(petal) })
			if !stopped || p.State() != PluginStateStopped {
				t.Fatalf("stopped = %v, state = %s", stopped, p.State())
			}
			p.rpcWriteLeases.Range(func(any, any) bool { t.Error("workspace write lease is still held"); return false })
			if err := p.worker.Run(func(*goja.Runtime) (any, error) { return nil, nil }, nil); err == nil {
				t.Error("event loop is still running")
			}
			log := readLog()
			if !strings.Contains(log, `[plugin:stuck] lifecycle hook ["onunload"] error: not called because the script has been busy`) {
				t.Errorf("the reason was not logged: %s", log)
			}
			if strings.Contains(log, "onunload called") || strings.Contains(log, "the script continued") {
				t.Errorf("the script ran after it was interrupted: %s", log)
			}
			if strings.Contains(log, "panic") {
				t.Errorf("the interrupt caused a panic: %s", log)
			}

			if !m.StartPlugin(lifecycleTestPetal("stuck", helpers)) {
				t.Fatal("restart failed")
			}
			if result, rpcError := m.GetPlugin("stuck").callRpcMethod(context.Background(), "ping", nil); rpcError != nil || result != "pong" {
				t.Fatalf("restarted plugin = %v, %v", result, rpcError)
			}
		})
	}
}

// 正在启动的插件在请求停止后立即放弃启动，启动期间也不影响其他插件。
func TestStopAbandonsUnfinishedStart(t *testing.T) {
	for name, script := range map[string]string{
		"top level":               `siyuan.logger.info("stuck in start"); while (true) {}`,
		"top level promise":       `(async () => { await null; siyuan.logger.info("stuck in start"); while (true) {} })();`,
		"onload loop":             `siyuan.plugin.lifecycle.onload = () => { siyuan.logger.info("stuck in start"); while (true) {} };`,
		"onload never settles":    `siyuan.plugin.lifecycle.onload = () => { siyuan.logger.info("stuck in start"); return new Promise(() => {}); };`,
		"onload slow":             `siyuan.plugin.lifecycle.onload = () => { siyuan.logger.info("stuck in start"); return new Promise((r) => setTimeout(r, 60000)); };`,
		"onrunning loop":          `siyuan.plugin.lifecycle.onrunning = () => { siyuan.logger.info("stuck in start"); while (true) {} };`,
		"onrunning never settles": `siyuan.plugin.lifecycle.onrunning = () => { siyuan.logger.info("stuck in start"); return new Promise(() => {}); };`,
	} {
		t.Run(name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			setLifecycleTestLimits(t)
			m := newLifecycleTestManager(t)
			petal := lifecycleTestPetal("starting", `siyuan.rpc.bind("ping", () => "pong");`+script)
			finished := make(chan struct{})
			go func() { m.StartPlugin(petal); close(finished) }()
			lifecycleTestStuck(t, readLog, "start")
			p := m.GetPlugin("starting")
			m.sourceWatch.mu.Lock()
			watched := m.sourceWatch.entries["starting"] != nil
			m.sourceWatch.mu.Unlock()
			if !watched {
				t.Error("changes of the source are not watched during the start")
			}

			runtimeTestWithin(t, 10*time.Second, "other plugin", func() {
				other := lifecycleTestPetal("other", ``)
				if !m.StartPlugin(other) || !m.StopPlugin(other) {
					t.Error("another plugin could not be started and stopped")
				}
			})
			select {
			case <-finished:
				t.Fatal("start finished without a stop request")
			case <-time.After(20 * time.Millisecond):
			}

			// 重新加载：放弃原来的启动，并以新的代码启动。
			runtimeTestWithin(t, 10*time.Second, "reload", func() {
				if !m.StartPlugin(lifecycleTestPetal("starting", `siyuan.rpc.bind("ping", () => "new");`)) {
					t.Error("reload failed")
				}
			})
			<-finished
			if state := p.State(); state != PluginStateStopped {
				t.Fatalf("state = %s, want stopped", state)
			}
			if result, rpcError := m.GetPlugin("starting").callRpcMethod(context.Background(), "ping", nil); rpcError != nil || result != "new" {
				t.Fatalf("reloaded plugin = %v, %v", result, rpcError)
			}
			if strings.Contains(readLog(), "start failed") {
				t.Error("a cancelled start was reported as a failure")
			}
		})
	}
}

// onunload 有足够的时间完成最后一次保存，超过时限后被中断；尚未完成的 RPC 调用的租约随之释放。
func TestUnloadHookIsLimited(t *testing.T) {
	const rpc = `siyuan.rpc.bind("never", () => new Promise(() => {}));`
	for _, test := range []struct {
		name, script string
		limited      bool
	}{
		{"loop", `() => { while (true) {} }`, true},
		{"loop after await", `async () => { await siyuan.storage.put("state.json", "x"); while (true) {} }`, true},
		{"never settles", `() => new Promise(() => {})`, true},
		{"slow save", `async () => { await new Promise((r) => setTimeout(r, 200)); await siyuan.storage.put("state.json", "saved"); }`, false},
		{"save without waiting", `() => { setImmediate(() => { for (const end = Date.now() + 30; Date.now() < end;) {} }); siyuan.storage.put("state.json", "saved"); }`, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			readLog := setRuntimeTestWorkspace(t)
			setLifecycleTestLimits(t)
			if !test.limited {
				pluginUnloadTimeout = 10 * time.Second
			}
			p := startRuntimeTestPluginOnce(t, rpc+`siyuan.plugin.lifecycle.onunload = `+test.script)
			failed := make(chan *JsonRpcError, 1)
			go func() {
				_, rpcError := p.callRpcMethod(context.Background(), "never", nil)
				failed <- rpcError
			}()
			leases := func() (count int) {
				p.rpcWriteLeases.Range(func(any, any) bool { count++; return true })
				return
			}
			waitRuntimeTest(t, "RPC lease", func() bool { return leases() == 1 })
			runtimeTestWithin(t, 10*time.Second, "stop", func() {
				if ok, err := p.stop(); !ok || err != nil {
					t.Errorf("stop = %v, %v", ok, err)
				}
			})
			if count := leases(); count != 0 {
				t.Errorf("%d workspace write leases are still held", count)
			}
			if rpcError := <-failed; rpcError == nil {
				t.Error("the pending RPC call succeeded")
			}
			if logged := strings.Contains(readLog(), `[plugin:runtime-test] lifecycle hook ["onunload"] error: did not finish within`); logged != test.limited {
				t.Errorf("limit logged = %v, want %v: %s", logged, test.limited, readLog())
			}
			if !test.limited {
				if data, err := os.ReadFile(filepath.Join(p.storageDir, "state.json")); err != nil || string(data) != "saved" {
					t.Errorf("final save = %q, %v", data, err)
				}
			}
		})
	}
}

// 没有 onunload 时，stop 事件的处理函数中没有等待的保存也会完成。
func TestStopEventSavesWithoutUnloadHook(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPluginOnce(t, `
		const busy = () => { for (const end = Date.now() + 30; Date.now() < end;) {} };
		siyuan.event.handler = (event) => {
			if (event.type !== "stop") { return; }
			busy(); // 停止过程此时已经排入对 onunload 的调用
			setImmediate(busy);
			for (let i = 0; i < 5; i++) { siyuan.storage.put(i + ".json", "saved"); }
		};
	`)
	runtimeTestWithin(t, 10*time.Second, "stop", func() {
		if ok, err := p.stop(); !ok || err != nil {
			t.Errorf("stop = %v, %v", ok, err)
		}
	})
	for i := range 5 {
		if data, err := os.ReadFile(filepath.Join(p.storageDir, fmt.Sprintf("%d.json", i))); err != nil || string(data) != "saved" {
			t.Errorf("save %d = %q, %v", i, data, err)
		}
	}
}

// 脚本阻塞在 Go 函数中时无法中断：停止仍在有限的时间内完成，函数返回后再释放事件循环。
func TestStopAbandonsBlockedRuntime(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	p := startRuntimeTestPluginOnce(t, ``)
	entered, release := make(chan struct{}), make(chan struct{})
	p.worker.Run(func(*goja.Runtime) (any, error) {
		close(entered)
		<-release
		return nil, nil
	}, nil)
	<-entered
	ran, queued := false, make(chan error, 1)
	p.worker.Run(func(*goja.Runtime) (any, error) { ran = true; return nil, nil }, func(_ *goja.Runtime, _ any, err error) { queued <- err })
	runtimeTestWithin(t, 10*time.Second, "stop", func() { p.stop() })
	if state := p.State(); state != PluginStateStopped {
		t.Fatalf("state = %s, want stopped", state)
	}
	if !strings.Contains(readLog(), "[plugin:runtime-test] the script could not be interrupted") {
		t.Error("the abandoned runtime was not logged")
	}
	close(release)
	if err := <-queued; err != errPluginStopped || ran {
		t.Fatalf("queued task: ran = %v, error = %v", ran, err)
	}
	waitRuntimeTest(t, "event loop to end", func() bool {
		return p.worker.Run(func(*goja.Runtime) (any, error) { return nil, nil }, nil) != nil
	})
}

// 迟迟不结束的存储写入不能使停止一直等待；在它结束之前保留租约。
func TestStopLimitsStorageWrites(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	pluginStorageTimeout = 100 * time.Millisecond
	p := startRuntimeTestPluginOnce(t, `siyuan.rpc.bind("never", () => new Promise(() => {}));`)
	go p.callRpcMethod(context.Background(), "never", nil)
	leases := func() (count int) {
		p.rpcWriteLeases.Range(func(any, any) bool { count++; return true })
		return
	}
	waitRuntimeTest(t, "RPC lease", func() bool { return leases() == 1 })
	done, err := p.beginStorageWrite()
	if err != nil {
		t.Fatal(err)
	}
	runtimeTestWithin(t, 10*time.Second, "stop", func() { p.stop() })
	if !strings.Contains(readLog(), "[plugin:runtime-test] storage writes did not finish") {
		t.Error("the unfinished write was not logged")
	}
	if leases() != 1 {
		t.Error("the lease was released during a storage write")
	}
	done()
	waitRuntimeTest(t, "lease release", func() bool { return leases() == 0 })
}

// 启动全部插件时，无法完成启动的插件不影响其他插件，也不影响停止；多个停不下来的插件同时停止。
func TestManagerIsNotBlockedByStuckPlugins(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	m := newLifecycleTestManager(t)
	spin := func(name string) string {
		return fmt.Sprintf(`siyuan.plugin.lifecycle.onrunning = () => { setTimeout(() => { siyuan.logger.info("stuck in %s"); while (true) {} }, 0); };`, name)
	}
	loadLifecycleTestPetals(t, map[string]string{
		"good":   `siyuan.rpc.bind("ping", () => "pong");`,
		"onload": `siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`,
		"top":    `while (true) {}`,
		"loop-1": spin("loop-1"),
		"loop-2": spin("loop-2"),
		"loop-3": spin("loop-3"),
		"unload": `siyuan.plugin.lifecycle.onunload = () => new Promise(() => {});`,
	})
	for range 2 {
		runtimeTestWithin(t, 10*time.Second, "start of all plugins", m.Start)
		if state := m.State(); state != PluginManagerStateRunning {
			t.Fatalf("state = %v, want running", state)
		}
		waitRuntimeTest(t, "good plugin", func() bool { p := m.GetPlugin("good"); return p != nil && p.State() == PluginStateRunning })
		for i := range 3 {
			lifecycleTestStuck(t, readLog, fmt.Sprintf("loop-%d", i+1))
		}
		runtimeTestWithin(t, 10*time.Second, "stop of all plugins", m.Stop)
		m.plugins.Range(func(name, _ any) bool { t.Errorf("plugin %s is still loaded", name); return true })
		if state := m.State(); state != PluginManagerStateStopped {
			t.Fatalf("state = %v, want stopped", state)
		}
	}
}

// 同时停止全部插件：每个 onunload 都等待其他插件的 onunload 开始执行。
func TestManagerStopsPluginsInParallel(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	m := newLifecycleTestManager(t)
	loadLifecycleTestPetals(t, map[string]string{"a": waitForOthers, "b": waitForOthers, "c": waitForOthers})
	<-m.startAll()
	var unloading atomic.Int32
	for _, name := range []string{"a", "b", "c"} {
		if _, err := m.GetPlugin(name).worker.RunSync(func(rt *goja.Runtime) (any, error) {
			return nil, errors.Join(rt.Set("arrive", func() { unloading.Add(1) }), rt.Set("arrived", func() int32 { return unloading.Load() }))
		}); err != nil {
			t.Fatal(err)
		}
	}
	runtimeTestWithin(t, 30*time.Second, "stop of all plugins", m.Stop)
	if log := readLog(); strings.Contains(log, "did not finish") || unloading.Load() != 3 {
		t.Fatalf("%d plugins were unloaded in parallel: %s", unloading.Load(), log)
	}
}

const waitForOthers = `siyuan.plugin.lifecycle.onunload = async () => {
	arrive();
	while (arrived() < 3) { await new Promise((resolve) => setTimeout(resolve, 1)); }
};`

// 停止全部插件时，尚未开始启动的插件不再启动。
func TestManagerStopCancelsPendingStarts(t *testing.T) {
	setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	petals := map[string]string{}
	for i := range 10 {
		petals[fmt.Sprintf("p%d", i)] = `siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`
	}
	m := newLifecycleTestManager(t)
	loadLifecycleTestPetals(t, petals)
	for range 3 {
		started := m.startAll()
		runtimeTestWithin(t, 10*time.Second, "stop of all plugins", m.Stop)
		runtimeTestWithin(t, 10*time.Second, "pending starts", func() { <-started })
		m.plugins.Range(func(name, _ any) bool { t.Errorf("plugin %s is still loaded", name); return true })
	}
}

// 停止全部插件的过程中单独启动的插件不能继续运行，再次启动全部插件后才能启动。
func TestManagerStopPreventsLaterStarts(t *testing.T) {
	setRuntimeTestWorkspace(t)
	m := newLifecycleTestManager(t)
	loadLifecycleTestPetals(t, map[string]string{"slow": `siyuan.plugin.lifecycle.onunload = () => new Promise((resolve) => setTimeout(resolve, 100));`})
	<-m.startAll()
	stopped := make(chan struct{})
	go func() { m.Stop(); close(stopped) }()
	waitRuntimeTest(t, "stop", m.stopped.Load)
	if m.StartPlugin(lifecycleTestPetal("slow", ``)) || m.StartPlugin(lifecycleTestPetal("other", ``)) {
		t.Error("a plugin was started while all plugins are being stopped")
	}
	runtimeTestWithin(t, 10*time.Second, "stop of all plugins", func() { <-stopped })
	m.plugins.Range(func(name, _ any) bool { t.Errorf("plugin %s is still loaded", name); return true })
	<-m.startAll()
	if !m.StartPlugin(lifecycleTestPetal("other", ``)) || m.GetPlugin("slow") == nil {
		t.Error("plugins cannot be started again")
	}
}

// 启动全部插件的过程中停用、卸载或更新的插件，无论先后顺序如何都以单独的操作为准。
func TestChangesDuringStartOfAllPluginsWin(t *testing.T) {
	const name, script = "target", `siyuan.rpc.bind("version", () => "%s");`
	const slow = `siyuan.plugin.lifecycle.onload = () => new Promise((resolve) => setTimeout(resolve, 50));`
	kernelJS := func() string { return filepath.Join(util.DataDir, "plugins", name, "kernel.js") }
	disable := func() error { _, err := model.SetPetalEnabled(name, false); return err }
	enable := func() error { _, err := model.SetPetalEnabled(name, true); return err }
	uninstall := func() error { return model.UninstallPackage("plugins", name) }
	update := func() error {
		return errors.Join(disable(), os.WriteFile(kernelJS(), fmt.Appendf(nil, script+slow, "new"), 0644), enable())
	}
	for _, test := range []struct {
		name, moment string
		change       func() error
		want         string // 最终运行的版本，空字符串表示没有运行
	}{
		{"disabled", "before the list", disable, ""},
		{"disabled", "during the list", disable, ""},
		{"disabled", "before the start", disable, ""},
		{"disabled", "after the start", disable, ""},
		{"uninstalled", "during the list", uninstall, ""},
		{"uninstalled", "before the start", uninstall, ""},
		{"uninstalled", "around the start", uninstall, ""},
		{"updated", "during the list", update, "new"},
		{"updated", "during the start", update, "new"},
	} {
		t.Run(test.name+" "+test.moment, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			confDir := util.ConfDir
			util.ConfDir = t.TempDir()
			t.Cleanup(func() { util.ConfDir = confDir })
			m := newLifecycleTestManager(t)
			loadLifecycleTestPetals(t, map[string]string{name: fmt.Sprintf(script, "old")})
			// 读取列表时停止需要更高版本的插件，它排在 target 之后，因此可以在读取 target 之后、启动之前执行操作。
			addNewerLifecycleTestPetal(t)
			change := func() {
				if err := test.change(); err != nil {
					t.Error(err)
				}
			}
			changed := make(chan struct{})
			changeInBackground := func() { change(); close(changed) }
			var duringList, aroundStart sync.Once
			start, stop := model.OnKernelPluginStart, model.OnKernelPluginStop
			t.Cleanup(func() { model.OnKernelPluginStart, model.OnKernelPluginStop = start, stop })
			model.OnKernelPluginStart = func(petal *model.Petal) { m.StartPlugin(petal) }
			model.OnKernelPluginStop = func(petal *model.Petal) {
				m.StopPlugin(petal)
				if petal.Name != name && test.moment == "during the list" {
					duringList.Do(change)
				}
				if petal.Name != name && test.moment == "during the start" {
					// 从列表启动时，单独启动的实例仍在执行 onload。
					duringList.Do(func() {
						go changeInBackground()
						waitRuntimeTest(t, "separate start", func() bool { return m.GetPlugin(name) != nil })
					})
				}
				if petal.Name == name && test.moment == "around the start" {
					aroundStart.Do(func() { <-m.startAll() })
				}
			}

			runtimeTestWithin(t, 20*time.Second, "start of all plugins", func() {
				switch test.moment {
				case "before the list":
					change()
					<-m.startAll()
				case "during the list":
					<-m.startAll()
				case "before the start":
					// 启动全部插件时等待插件的锁，操作完成前后获得它的先后顺序不固定。
					pluginMu := m.getPluginMu(name)
					pluginMu.Lock()
					started := m.startAll()
					go changeInBackground()
					waitRuntimeTest(t, "both operations", func() bool {
						return pluginMu.waiting.Load() == 1 && runtimeTestCalls("(*PluginManager).startPlugin(")
					})
					pluginMu.Unlock()
					<-changed
					<-started
				case "during the start":
					<-m.startAll()
					<-changed
				case "after the start":
					<-m.startAll()
					change()
				case "around the start":
					change()
				}
			})
			var got any = ""
			if p := m.GetPlugin(name); p != nil {
				var rpcError *JsonRpcError
				if got, rpcError = p.callRpcMethod(context.Background(), "version", nil); rpcError != nil {
					t.Fatalf("version = %+v", rpcError)
				}
			}
			if got != test.want {
				t.Errorf("running version = %q, want %q", got, test.want)
			}
		})
	}
}

// addNewerLifecycleTestPetal 在插件列表的末尾加入需要更高版本的插件。
func addNewerLifecycleTestPetal(t *testing.T) {
	t.Helper()
	dir, list := filepath.Join(util.DataDir, "plugins", "newer"), filepath.Join(util.DataDir, "storage", "petal", "petals.json")
	petals := []*model.Petal{}
	data, err := os.ReadFile(list)
	if err == nil {
		err = json.Unmarshal(data, &petals)
	}
	if err == nil {
		data, err = json.Marshal(append(petals, &model.Petal{Name: "newer", Enabled: true}))
	}
	if err == nil {
		err = errors.Join(os.WriteFile(list, data, 0644), os.MkdirAll(dir, 0755),
			os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(`{"name": "newer", "version": "1.0.0", "minAppVersion": "999.0.0", "kernels": ["all"]}`), 0644))
	}
	if err != nil {
		t.Fatal(err)
	}
}

// 中断脚本后，插件的网络请求、入站连接、存储监听与 goroutine 都不再保留。
func TestStopInterruptedPluginReleasesResources(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	requested, cancelled := make(chan struct{}), make(chan struct{})
	engine := gin.New()
	engine.GET("/ws/plugin/rpc/:name", rpcWebSocketContractTestHandler)
	engine.GET("/slow", func(c *gin.Context) {
		close(requested)
		<-c.Request.Context().Done()
		close(cancelled)
	})
	server := httptest.NewServer(engine)
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})
	previousPort := util.ServerPort
	util.ServerPort = server.URL[strings.LastIndex(server.URL, ":")+1:]
	t.Cleanup(func() { util.ServerPort = previousPort })

	before := runtime.NumGoroutine()
	p := startRuntimeTestPluginOnce(t, `
		siyuan.plugin.lifecycle.onload = () => siyuan.storage.watcher.add("/");
		siyuan.client.fetch("/slow").catch(() => {});
		setInterval(() => {}, 1);
		setTimeout(() => {}, 3600000);
		siyuan.event.handler = (event) => { if (event.type === "go") { siyuan.logger.info("stuck in resources"); while (true) {} } };
	`)
	GetManager().plugins.Store(p.Name, p)
	t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws/plugin/rpc/"+p.Name, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	<-requested
	p.runtimeEventHandler(createEventMessage("go", nil))
	lifecycleTestStuck(t, readLog, "resources")

	runtimeTestWithin(t, 10*time.Second, "stop", func() { p.stop() })
	runtimeTestWithin(t, 10*time.Second, "request cancellation", func() { <-cancelled })
	runtimeTestWithin(t, 10*time.Second, "connection close", func() {
		for err == nil {
			_, _, err = conn.ReadMessage()
		}
	})
	if p.watcher != nil {
		t.Error("the storage watcher is still open")
	}
	conn.Close()
	server.CloseClientConnections()
	httpClient.GetClient().CloseIdleConnections()
	waitRuntimeTest(t, "goroutines to end", func() bool { return runtime.NumGoroutine() <= before+2 })
}
