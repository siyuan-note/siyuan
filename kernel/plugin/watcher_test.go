// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/asaskevich/EventBus"
	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestPluginSourceWatchStateDebouncesChangedContent(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	pluginDir := filepath.Join(pluginsDir, name)
	if err := os.MkdirAll(pluginDir, 0755); err != nil {
		t.Fatal(err)
	}
	sourcePath := filepath.Join(pluginDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("initial"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 4)
	state := newPluginSourceWatchState(func(pluginName string) {
		reloaded <- pluginName
	})
	state.delay = 20 * time.Millisecond
	state.register(name, sourcePath, "initial")
	t.Cleanup(func() {
		state.unregister(name)
	})

	if err := os.WriteFile(sourcePath, []byte("changed"), 0644); err != nil {
		t.Fatal(err)
	}
	state.schedule(name)
	state.schedule(name)
	state.schedule(name)
	waitForPluginReload(t, reloaded, name)
	expectNoPluginReload(t, reloaded)

	state.schedule(name)
	expectNoPluginReload(t, reloaded)

	if err := os.Remove(sourcePath); err != nil {
		t.Fatal(err)
	}
	state.schedule(name)
	expectNoPluginReload(t, reloaded)

	if err := os.WriteFile(sourcePath, []byte("recreated"), 0644); err != nil {
		t.Fatal(err)
	}
	state.schedule(name)
	waitForPluginReload(t, reloaded, name)
}

func TestHandlePluginSourceEventSupportsCombinedOperations(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	pluginDir := filepath.Join(pluginsDir, name)
	if err := os.MkdirAll(pluginDir, 0755); err != nil {
		t.Fatal(err)
	}
	sourcePath := filepath.Join(pluginDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("initial"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 1)
	manager := &PluginManager{
		pluginsDir: pluginsDir,
		sourceWatch: newPluginSourceWatchState(func(pluginName string) {
			reloaded <- pluginName
		}),
	}
	manager.sourceWatch.delay = 20 * time.Millisecond
	manager.sourceWatch.register(name, sourcePath, "initial")
	t.Cleanup(func() {
		manager.sourceWatch.unregister(name)
	})

	if err := os.WriteFile(sourcePath, []byte("changed"), 0644); err != nil {
		t.Fatal(err)
	}
	manager.handlePluginSourceEvent(fsnotify.Event{
		Name: sourcePath,
		Op:   fsnotify.Create | fsnotify.Write,
	})
	waitForPluginReload(t, reloaded, name)
}

func TestPluginSourceWatchStateScansChangedContent(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	pluginDir := filepath.Join(pluginsDir, name)
	if err := os.MkdirAll(pluginDir, 0755); err != nil {
		t.Fatal(err)
	}
	sourcePath := filepath.Join(pluginDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("initial"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 2)
	state := newPluginSourceWatchState(func(pluginName string) {
		reloaded <- pluginName
	})
	state.delay = 20 * time.Millisecond
	state.register(name, sourcePath, "initial")
	t.Cleanup(func() {
		state.unregister(name)
	})

	waitForPluginSourceVerification(t, &state, name)
	state.scan()
	state.mu.Lock()
	timer := state.entries[name].timer
	state.mu.Unlock()
	if timer != nil {
		t.Fatal("unchanged source must not schedule a content read")
	}
	expectNoPluginReload(t, reloaded)

	if err := os.WriteFile(sourcePath, []byte("changed-content"), 0644); err != nil {
		t.Fatal(err)
	}
	state.scan()
	if err := os.WriteFile(sourcePath, []byte("final-content"), 0644); err != nil {
		t.Fatal(err)
	}
	waitForPluginReload(t, reloaded, name)

	state.mu.Lock()
	signature := state.entries[name].signature
	state.mu.Unlock()
	if want := sha256.Sum256([]byte("final-content")); signature != want {
		t.Fatalf("polled source signature = %x, want %x", signature, want)
	}

	state.scan()
	expectNoPluginReload(t, reloaded)

	if err := os.Remove(sourcePath); err != nil {
		t.Fatal(err)
	}
	state.scan()
	expectNoPluginReload(t, reloaded)

	if err := os.WriteFile(sourcePath, []byte("recreated"), 0644); err != nil {
		t.Fatal(err)
	}
	state.scan()
	waitForPluginReload(t, reloaded, name)
}

func TestPluginSourceWatchStateVerifiesRegistrationContent(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	sourcePath := filepath.Join(pluginsDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("changed-after-load"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 1)
	state := newPluginSourceWatchState(func(pluginName string) {
		reloaded <- pluginName
	})
	state.delay = 20 * time.Millisecond
	state.register(name, sourcePath, "loaded-source")
	t.Cleanup(func() {
		state.unregister(name)
	})

	waitForPluginReload(t, reloaded, name)
}

func TestPluginSourceWatchStateChecksFileIdentity(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	sourcePath := filepath.Join(pluginsDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("initial"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 1)
	state := newPluginSourceWatchState(func(pluginName string) {
		reloaded <- pluginName
	})
	state.delay = 20 * time.Millisecond
	state.register(name, sourcePath, "initial")
	t.Cleanup(func() {
		state.unregister(name)
	})
	waitForPluginSourceVerification(t, &state, name)

	if err := os.WriteFile(sourcePath, []byte("changed"), 0644); err != nil {
		t.Fatal(err)
	}
	fileState, err := readPluginSourceFileState(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	state.mu.Lock()
	entry := state.entries[name]
	entry.fileState = fileState
	entry.fileState.inode++
	state.mu.Unlock()

	state.scan()
	waitForPluginReload(t, reloaded, name)
}

func TestPluginSourceWatchStateIgnoresStaleRegistration(t *testing.T) {
	pluginsDir := t.TempDir()
	name := "test-plugin"
	sourcePath := filepath.Join(pluginsDir, "kernel.js")
	if err := os.WriteFile(sourcePath, []byte("initial"), 0644); err != nil {
		t.Fatal(err)
	}

	reloaded := make(chan string, 1)
	state := newPluginSourceWatchState(func(pluginName string) {
		reloaded <- pluginName
	})
	state.register(name, sourcePath, "initial")
	state.mu.Lock()
	staleGeneration := state.entries[name].generation
	state.mu.Unlock()

	state.unregister(name)
	state.register(name, sourcePath, "initial")
	t.Cleanup(func() {
		state.unregister(name)
	})

	if err := os.WriteFile(sourcePath, []byte("changed"), 0644); err != nil {
		t.Fatal(err)
	}
	state.reloadIfChanged(name, staleGeneration, nil)
	expectNoPluginReload(t, reloaded)
}

// 目录中不断有变更时反复启动与停止插件，监听器不能出错；停止之后不再重新加载。
func TestPluginSourceWatcherIsClosedOnStop(t *testing.T) {
	const name = "watched"
	readLog := setRuntimeTestWorkspace(t)
	reloaded := make(chan string, 1)
	m := newLifecycleTestManager(t)
	m.sourceWatchMode = pluginSourceWatchEvents
	m.sourceWatch = newPluginSourceWatchState(func(name string) { reloaded <- name })
	m.sourceWatch.delay = 20 * time.Millisecond
	dir := filepath.Join(m.pluginsDir, name)
	write := func(file, content string) error { return os.WriteFile(filepath.Join(dir, file), []byte(content), 0644) }
	if err := errors.Join(os.MkdirAll(dir, 0755), write("kernel.js", "")); err != nil {
		t.Fatal(err)
	}

	before := runtime.NumGoroutine()
	quit, finished := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(finished)
		for i := 0; ; i++ {
			select {
			case <-quit:
				return
			default:
				_ = write(fmt.Sprintf("%d.txt", i%5), "x")
			}
		}
	}()
	runtimeTestWithin(t, 20*time.Second, "start and stop", func() {
		for range 100 {
			m.addPluginSourceWatch(name, "")
			m.removePluginSourceWatch(name)
		}
	})
	close(quit)
	<-finished
	if log := readLog(); strings.Contains(log, "watcher") {
		t.Errorf("the watcher failed:\n%s", log)
	}
	waitRuntimeTest(t, "watchers to end", func() bool { return runtime.NumGoroutine() <= before })

	petal := lifecycleTestPetal(name, "")
	if !m.StartPlugin(petal) {
		t.Fatal("start failed")
	}
	if err := write("kernel.js", "// changed"); err != nil {
		t.Fatal(err)
	}
	waitForPluginReload(t, reloaded, name)
	if !m.StopPlugin(petal) {
		t.Fatal("stop failed")
	}
	if err := write("kernel.js", "// changed again"); err != nil {
		t.Fatal(err)
	}
	expectNoPluginReload(t, reloaded)
}

func TestSelectPluginSourceWatchMode(t *testing.T) {
	tests := []struct {
		name   string
		goos   string
		mobile bool
		want   pluginSourceWatchMode
	}{
		{name: "windows", goos: "windows", want: pluginSourceWatchEvents},
		{name: "linux", goos: "linux", want: pluginSourceWatchEvents},
		{name: "darwin", goos: "darwin", want: pluginSourceWatchPolling},
		{name: "darwin mobile", goos: "darwin", mobile: true, want: pluginSourceWatchDisabled},
		{name: "android", goos: "android", mobile: true, want: pluginSourceWatchDisabled},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := selectPluginSourceWatchMode(test.goos, test.mobile); got != test.want {
				t.Fatalf("selectPluginSourceWatchMode(%q, %t) = %d, want %d", test.goos, test.mobile, got, test.want)
			}
		})
	}
}

func TestStorageWatcherIsCreatedLazilyAndClosedIdempotently(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	storageDir := t.TempDir()
	plugin := &KernelPlugin{
		Petal:      &model.Petal{Name: "test-plugin"},
		storageDir: storageDir,
		context:    ctx,
		cancel:     cancel,
		bus:        EventBus.New(),
	}

	if plugin.watcher != nil {
		t.Fatal("storage watcher must not be initialized before the first add")
	}
	if err := plugin.removeStorageWatch(storageDir); err == nil {
		t.Fatal("removing a path before watcher initialization must fail")
	}
	if plugin.watcher != nil {
		t.Fatal("remove must not initialize the storage watcher")
	}

	if err := plugin.addStorageWatch(storageDir); err != nil {
		t.Fatalf("add storage watch failed: %v", err)
	}
	plugin.watcherMu.Lock()
	watcher := plugin.watcher
	plugin.watcherMu.Unlock()
	if watcher == nil {
		t.Fatal("storage watcher was not initialized by add")
	}

	cancel()
	plugin.closeStorageWatcher()
	plugin.closeStorageWatcher()

	plugin.watcherMu.Lock()
	watcher = plugin.watcher
	plugin.watcherMu.Unlock()
	if watcher != nil {
		t.Fatal("storage watcher was not cleared")
	}
	if err := plugin.addStorageWatch(storageDir); err == nil {
		t.Fatal("adding a path after plugin cancellation must fail")
	}
}

func TestStorageWatcherRemoveStopsNotifications(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.changed = new Set();
		siyuan.event.handler = (event) => {
			if (event.type === "fs-notify") { changed.add(event.detail.path.replaceAll("\\", "/")); }
		};
		siyuan.rpc.bind("run", async (code) => { try { return await eval(code); } catch (error) { return String(error); } });
	`)
	run := func(code string) string {
		t.Helper()
		result, rpcError := p.callRpcMethod(context.Background(), "run", []any{code})
		if rpcError != nil {
			t.Fatalf("%s: %+v", code, rpcError)
		}
		return fmt.Sprint(result)
	}
	put := func(path string) { run(fmt.Sprintf(`siyuan.storage.put(%q, "x")`, path)) }
	changed := func(path string) bool {
		return evalRuntimeTest(t, p, fmt.Sprintf(`String(changed.has(%q))`, path)) == "true"
	}
	waitChanged := func(path string) {
		t.Helper()
		waitRuntimeTest(t, "notification of "+path, func() bool { return changed(path) })
	}

	put("a/0")
	put("b/0")
	run(`Promise.all([siyuan.storage.watcher.add("a"), siyuan.storage.watcher.add("b")])`)
	put("a/1")
	put("b/1")
	waitChanged("a/1")
	waitChanged("b/1")

	if result := run(`siyuan.storage.watcher.remove("a")`); strings.Contains(result, "Error") {
		t.Fatal(result)
	}
	put("a/2")
	put("b/2")
	waitChanged("b/2")
	if changed("a/2") {
		t.Fatal("notified about a path that is no longer watched")
	}
	if result := run(`siyuan.storage.watcher.remove("a")`); !strings.Contains(result, fsnotify.ErrNonExistentWatch.Error()) {
		t.Fatalf("second remove = %s", result)
	}
	if result := run(`siyuan.storage.watcher.add("missing")`); !strings.Contains(result, "Error") {
		t.Fatalf("add of a missing path = %s", result)
	}
	if result := run(`siyuan.storage.watcher.add("a\0b")`); !strings.Contains(result, "Error") {
		t.Fatalf("add of a path with NUL = %s", result)
	}

	run(`siyuan.storage.watcher.add("a")`)
	put("a/3")
	waitChanged("a/3")
}

// 开始与取消监听在调用时生效：之后在同一任务中写入的文件，按是否正在监听产生或不产生事件，与任务随后还要执行多久无关。
func TestStorageWatcherAppliesInCallOrder(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.changed = [];
		siyuan.event.handler = (event) => {
			if (event.type === "fs-notify") { changed.push(event.detail.path.replaceAll("\\", "/")); }
		};
		globalThis.save = async (dir, watch) => {
			const pending = [siyuan.storage.watcher[watch](dir), siyuan.storage.put(dir + "/" + watch, "x")];
			for (const end = Date.now() + 30; Date.now() < end;) {} // 写入在此期间完成
			await Promise.all(pending);
		};
	`)
	if got := evalRuntimeTestAsync(t, p, `(async () => {
		for (const dir of ["a", "b"]) { await siyuan.storage.put(dir + "/0", "x"); }
		await siyuan.storage.watcher.add("b");
		await save("b", "remove");
		await save("a", "add");
	})()`); got != "undefined" {
		t.Fatal(got)
	}
	waitRuntimeTest(t, "notification", func() bool { return evalRuntimeTest(t, p, `String(changed.includes("a/add"))`) == "true" })
	if got := evalRuntimeTest(t, p, `changed.filter((path) => path.startsWith("b/")).join()`); got != "" {
		t.Errorf("notified about %s after the watch was removed", got)
	}
}

// 有尚未处理的变更时取消监听，不能使插件无法停止。
func TestStopAfterStorageWatcherRemove(t *testing.T) {
	setRuntimeTestWorkspace(t)
	for range 100 {
		p := startRuntimeTestPlugin(t, `
			siyuan.plugin.lifecycle.onload = () => siyuan.storage.watcher.add("/");
			siyuan.plugin.lifecycle.onunload = async () => {
				await siyuan.storage.put("state.json", "x");
				await siyuan.storage.watcher.remove("/");
			};
		`)
		runtimeTestWithin(t, 5*time.Second, "plugin stop", func() { p.stop() })
	}
}

func TestStorageWatchOperationsExpandsCombinedOperations(t *testing.T) {
	event := fsnotify.Event{
		Op: fsnotify.Create | fsnotify.Write | fsnotify.Remove,
	}
	got := storageWatchOperations(event)
	want := []string{"CREATE", "WRITE", "REMOVE"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("storageWatchOperations() = %v, want %v", got, want)
	}
}

func TestPluginFileWatchIsDisabledOnMobile(t *testing.T) {
	originalContainer := util.Container
	t.Cleanup(func() {
		util.Container = originalContainer
	})

	for _, container := range []string{util.ContainerAndroid, util.ContainerIOS, util.ContainerHarmony} {
		util.Container = container
		if isPluginFileWatchSupported() {
			t.Fatalf("plugin file watcher must be disabled on mobile container [%s]", container)
		}

		ctx, cancel := context.WithCancel(context.Background())
		storageDir := t.TempDir()
		plugin := &KernelPlugin{
			Petal:      &model.Petal{Name: "test-plugin"},
			storageDir: storageDir,
			context:    ctx,
			cancel:     cancel,
			bus:        EventBus.New(),
		}
		if err := plugin.addStorageWatch(storageDir); !errors.Is(err, errPluginFileWatchUnsupported) {
			t.Fatalf("addStorageWatch() error = %v, want %v", err, errPluginFileWatchUnsupported)
		}
		if err := plugin.removeStorageWatch(storageDir); !errors.Is(err, errPluginFileWatchUnsupported) {
			t.Fatalf("removeStorageWatch() error = %v, want %v", err, errPluginFileWatchUnsupported)
		}
		if plugin.watcher != nil {
			t.Fatalf("storage watcher must not be initialized on mobile container [%s]", container)
		}
		cancel()
	}
}

func waitForPluginReload(t *testing.T, reloaded <-chan string, want string) {
	t.Helper()

	select {
	case got := <-reloaded:
		if got != want {
			t.Fatalf("reloaded plugin = %q, want %q", got, want)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for plugin reload")
	}
}

func expectNoPluginReload(t *testing.T, reloaded <-chan string) {
	t.Helper()

	select {
	case got := <-reloaded:
		t.Fatalf("unexpected plugin reload for %q", got)
	case <-time.After(80 * time.Millisecond):
	}
}

func waitForPluginSourceVerification(t *testing.T, state *pluginSourceWatchState, name string) {
	t.Helper()

	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		state.mu.Lock()
		entry := state.entries[name]
		verified := entry != nil && entry.verified && entry.timer == nil
		state.mu.Unlock()
		if verified {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("timed out waiting for plugin source verification")
}
