// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/eventbus"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// syncTestDevice 是与本机使用同一个云端目录的另一台设备。
type syncTestDevice struct {
	t    *testing.T
	data string
	repo *dejavu.Repo
}

// newSyncTestDevice 配置本机通过本地目录同步，并返回另一台设备。
func newSyncTestDevice(t *testing.T) *syncTestDevice {
	t.Helper()
	workspace, repoDir, historyDir, tempDir, confDir := util.WorkspaceDir, util.RepoDir, util.HistoryDir, util.TempDir, util.ConfDir
	container, statusBar := util.Container, util.StatusBarCfg.Load()
	t.Cleanup(func() {
		util.WorkspaceDir, util.RepoDir, util.HistoryDir, util.TempDir, util.ConfDir = workspace, repoDir, historyDir, tempDir, confDir
		util.Container = container
		util.StatusBarCfg.Store(statusBar)
	})
	base, key := t.TempDir(), []byte("0123456789abcdef0123456789abcdef")
	// 同步成功后在后台检查索引与清理仓库，它们使用上面的目录与配置。
	t.Cleanup(func() {
		waitRuntimeTest(t, "background work of the sync", func() bool {
			return !runtimeTestCalls("model.checkIndex(") && !runtimeTestCalls("model.autoPurgeRepo(")
		})
	})
	util.Container = util.ContainerStd
	util.StatusBarCfg.Store(&util.StatusBar{MsgDataSyncDisabled: true})
	util.WorkspaceDir = filepath.Join(base, "local")
	util.DataDir, util.RepoDir = filepath.Join(util.WorkspaceDir, "data"), filepath.Join(util.WorkspaceDir, "repo")
	util.HistoryDir, util.TempDir = filepath.Join(util.WorkspaceDir, "history"), filepath.Join(util.WorkspaceDir, "temp")
	util.ConfDir = filepath.Join(util.WorkspaceDir, "conf")
	for _, dir := range []string{util.DataDir, util.ConfDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}

	syncConf, repoConf := conf.NewSync(), conf.NewRepo()
	syncConf.Provider, syncConf.CloudName, syncConf.Enabled, syncConf.Perception = conf.ProviderLocal, "main", true, false
	syncConf.Local, syncConf.AssetDownloadMode = &conf.Local{Endpoint: filepath.Join(base, "cloud")}, 0
	repoConf.Key = key
	model.Conf.Sync.Store(syncConf)
	model.Conf.Repo.Store(repoConf)
	model.Conf.System.Store(conf.NewSystem())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.Lang = "en"
	model.Conf.SetUser(&conf.User{UserId: "plugin-sync-test", UserSiYuanOneTimePayStatus: 1})

	remote := filepath.Join(base, "remote")
	device := &syncTestDevice{t: t, data: filepath.Join(remote, "data")}
	var err error
	device.repo, err = dejavu.NewRepo(device.data, filepath.Join(remote, "repo"), filepath.Join(remote, "history"),
		filepath.Join(remote, "temp"), "remote", "remote", "windows", key, nil,
		cloud.NewLocal(&cloud.BaseCloud{Conf: &cloud.Conf{Dir: "main", RepoPath: filepath.Join(remote, "repo"),
			AvailableSize: 1 << 30, Local: &cloud.ConfLocal{Endpoint: syncConf.Local.Endpoint}}}))
	if err != nil {
		t.Fatal(err)
	}
	return device
}

// write 写入另一台设备的数据文件。
func (device *syncTestDevice) write(files map[string]string) {
	device.t.Helper()
	for name, content := range files {
		p := filepath.Join(device.data, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			device.t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			device.t.Fatal(err)
		}
	}
}

// install 在另一台设备上安装插件 example，它的 version 方法返回版本号，每次启动写入一条日志。
func (device *syncTestDevice) install(version string, enabled bool) {
	device.t.Helper()
	device.setEnabled(enabled)
	device.write(map[string]string{
		"storage/petal/example/data.json": "{}",
		"plugins/example/plugin.json": fmt.Sprintf(
			`{"name": "example", "version": %q, "minAppVersion": "0.0.1", "kernels": ["all"]}`, version),
		"plugins/example/index.js": "",
		"plugins/example/kernel.js": fmt.Sprintf(
			`require("./lib/a.js"); siyuan.logger.info("example started"); siyuan.rpc.bind("version", () => %q);`, version),
		"plugins/example/lib/a.js": "",
	})
}

func (device *syncTestDevice) setEnabled(enabled bool) {
	device.t.Helper()
	petals, err := json.Marshal([]*model.Petal{{Name: "example", Enabled: enabled}})
	if err != nil {
		device.t.Fatal(err)
	}
	device.write(map[string]string{"storage/petal/petals.json": string(petals)})
}

// upload 将另一台设备的变更上传到云端。
func (device *syncTestDevice) upload() {
	device.t.Helper()
	if _, err := device.repo.Index("remote", true, nil); err != nil {
		device.t.Fatal(err)
	}
	if _, _, err := device.repo.Sync(nil); err != nil {
		device.t.Fatal(err)
	}
}

// newSyncTestManager 返回按正式流程响应同步与源码变更的插件管理器，测试结束时停止其中的插件。
func newSyncTestManager(t *testing.T) *PluginManager {
	t.Helper()
	model.Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	m := newPluginManager()
	m.sourceWatchMode = pluginSourceWatchEvents // 与平台无关，轮询需要另外启动
	m.sourceWatch.delay = 50 * time.Millisecond
	stopTestPluginsOnCleanup(t, m)
	prepare := model.PrepareKernelPluginReload
	start, stop, reload := model.OnKernelPluginStart, model.OnKernelPluginStop, model.OnKernelPluginReload
	startAll, stopAll := model.OnKernelPluginsStart, model.OnKernelPluginsStop
	t.Cleanup(func() {
		model.PrepareKernelPluginReload = prepare
		model.OnKernelPluginStart, model.OnKernelPluginStop, model.OnKernelPluginReload = start, stop, reload
		model.OnKernelPluginsStart, model.OnKernelPluginsStop = startAll, stopAll
	})
	m.setModelHooks()
	return m
}

// runningVersion 返回运行中的插件 example 的版本，没有运行时返回空字符串。
func runningVersion(m *PluginManager) string {
	if p := m.GetPlugin("example"); p != nil && p.State() == PluginStateRunning {
		if version, rpcError := p.callRpcMethod(context.Background(), "version", nil); rpcError == nil {
			return version.(string)
		}
	}
	return ""
}

// 同步或下载完成后，内核插件的运行状态与代码跟随到达的变更，每次变更只重新启动一次。
func TestKernelPluginsFollowSync(t *testing.T) {
	for _, test := range []struct {
		name    string
		change  func(device *syncTestDevice)
		want    string // 最终运行的版本，空字符串表示没有运行
		started int    // 同步之后启动的次数
	}{
		{"enabled", func(device *syncTestDevice) { device.setEnabled(true) }, "1.0.0", 1},
		{"disabled", func(device *syncTestDevice) { device.setEnabled(false) }, "", 0},
		{"removed", func(device *syncTestDevice) {
			if err := os.RemoveAll(filepath.Join(device.data, "plugins", "example")); err != nil {
				device.t.Fatal(err)
			}
			device.write(map[string]string{"storage/petal/petals.json": "[]"})
		}, "", 0},
		{"updated", func(device *syncTestDevice) { device.install("2.0.0", true) }, "2.0.0", 1},
		{"updated without a new kernel.js", func(device *syncTestDevice) {
			device.write(map[string]string{
				"plugins/example/plugin.json":  `{"name": "example", "version": "1.0.1", "minAppVersion": "0.0.1", "kernels": ["all"]}`,
				"plugins/example/i18n/en.json": `{"label": "new"}`,
			})
		}, "1.0.0", 1},
		{"updated module", func(device *syncTestDevice) {
			device.write(map[string]string{"plugins/example/lib/a.js": "module.exports = 1;"})
		}, "1.0.0", 1},
		{"unrelated change", func(device *syncTestDevice) {
			device.write(map[string]string{"plugins/example/README.md": "new", "plugins/other/plugin.json": "{}"})
		}, "1.0.0", 0},
	} {
		for direction, synchronize := range map[string]func() error{
			"sync":     func() error { return model.SyncData(true) },
			"download": func() error { return model.SyncDataDownload() },
		} {
			t.Run(test.name+" by "+direction, func(t *testing.T) {
				readLog := setRuntimeTestWorkspace(t)
				device := newSyncTestDevice(t)
				m := newSyncTestManager(t)
				device.install("1.0.0", test.name != "enabled")
				device.upload()
				// 首次同步时本机新建的 petals.json 会胜出，因此总是以下载的方式取得初始状态。
				if err := model.SyncDataDownload(); err != nil {
					t.Fatal(err)
				}
				<-m.startAll()
				logged := func() int { return strings.Count(readLog(), "example started") }
				before := 0
				if test.name != "enabled" {
					before = 1
					waitRuntimeTest(t, "start before the change", func() bool { return logged() == before && runningVersion(m) == "1.0.0" })
				} else if m.GetPlugin("example") != nil {
					t.Fatal("a disabled plugin is running")
				}

				test.change(device)
				device.upload()
				if err := synchronize(); err != nil {
					t.Fatal(err)
				}
				starts := func() int { return logged() - before }
				for deadline := time.Now().Add(5 * time.Second); runningVersion(m) != test.want || starts() < test.started; time.Sleep(5 * time.Millisecond) {
					if time.Now().After(deadline) {
						break
					}
				}
				time.Sleep(10 * m.sourceWatch.delay) // 源码监听可能再次重新加载
				if version := runningVersion(m); version != test.want || starts() != test.started {
					t.Fatalf("running version = %q after %d start(s), want %q after %d", version, starts(), test.want, test.started)
				}
			})
		}
	}
}

// 同步写入文件期间的报告（例如来自源码监听）等到写入结束后才处理，不会使插件从新旧混合的文件启动。
func TestReloadPluginWaitsForSync(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	m := newSyncTestManager(t)
	// 报告一个文件时仍持有它的文件锁，因此加入不会读取的文件。i18n 的路径较深，最后写入。
	install := func(version string) {
		device.install(version, true)
		device.write(map[string]string{
			"plugins/example/a.js": version, "plugins/example/z.js": version,
			"plugins/example/i18n/en.json": fmt.Sprintf(`{"label": %q}`, version),
		})
		device.upload()
	}
	install("1.0.0")
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	<-m.startAll()
	waitRuntimeTest(t, "first start", func() bool { return strings.Contains(readLog(), "example started") })

	// 每写入一个文件都报告一次，并留出时间使提前的重新加载生效。
	var reports sync.WaitGroup
	var reported atomic.Int32
	var finished atomic.Bool
	t.Cleanup(func() { finished.Store(true) })
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
		if !finished.Load() {
			reported.Add(1)
			reports.Go(func() { m.ReloadPlugin("example") })
			time.Sleep(100 * time.Millisecond)
		}
	}); err != nil {
		t.Fatal(err)
	}
	install("2.0.0")
	if err := model.SyncData(true); err != nil {
		t.Fatal(err)
	}
	finished.Store(true)
	reports.Wait()
	if reported.Load() < 2 {
		t.Fatalf("%d file(s) were reported during the sync", reported.Load())
	}
	waitRuntimeTest(t, "updated plugin", func() bool {
		return runningVersion(m) == "2.0.0" && strings.Count(readLog(), "example started") > 1
	})
	time.Sleep(4 * m.sourceWatch.delay)
	if started := strings.Count(readLog(), "example started"); started != 2 {
		t.Fatalf("the plugin was started %d times, want 2: %s", started, readLog())
	}
}

// 等待插件的锁时，如果下一次同步开始写入，则等到写入结束后才处理，不会在写入期间停止插件或从新旧混合的文件启动。
func TestReloadPluginWaitsForLaterSync(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	m := newSyncTestManager(t)
	device.install("1.0.0", true)
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	<-m.startAll()
	waitRuntimeTest(t, "first start", func() bool { return runningVersion(m) == "1.0.0" })
	first := m.GetPlugin("example")

	pluginMu := m.getPluginMu("example")
	pluginMu.Lock()
	unlock := sync.OnceFunc(pluginMu.Unlock)
	reloaded := make(chan struct{})
	go func() { m.ReloadPlugin("example"); close(reloaded) }()
	t.Cleanup(func() { unlock(); <-reloaded })
	waitRuntimeTest(t, "waiting reload", func() bool { return pluginMu.reload.Load() != nil })

	// 新的 plugin.json 与 kernel.js 已经写入，而 lib/a.js 尚未写入时释放锁，并留出时间使提前的重新加载生效。
	device.install("2.0.0", true)
	device.write(map[string]string{"plugins/example/z.js": "2.0.0", "plugins/example/lib/a.js": "module.exports = 2;"})
	device.upload()
	var state atomic.Value
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
		if _, err := os.Stat(filepath.Join(util.DataDir, "plugins", "example", "z.js")); err != nil || state.Load() != nil {
			return
		}
		unlock()
		time.Sleep(300 * time.Millisecond)
		state.Store(fmt.Sprintf("%s, applying: %v", first.State(), model.IsSyncCheckoutApplying()))
	}); err != nil {
		t.Fatal(err)
	}
	if err := model.SyncData(true); err != nil {
		t.Fatal(err)
	}
	if got := state.Load(); got != "running, applying: true" {
		t.Errorf("the plugin during the sync = %v", got)
	}
	waitRuntimeTest(t, "updated plugin", func() bool { return runningVersion(m) == "2.0.0" })
	time.Sleep(4 * m.sourceWatch.delay)
	if started := strings.Count(readLog(), "example started"); started != 2 {
		t.Fatalf("the plugin was started %d times, want 2: %s", started, readLog())
	}
}

// raiseTestLimit 延长时限，使测试在较慢的电脑上也按预定的顺序进行。在创建插件管理器之前调用，使插件停止后才恢复。
func raiseTestLimit(t *testing.T, limit *time.Duration) {
	t.Helper()
	previous := *limit
	*limit = time.Minute
	t.Cleanup(func() { *limit = previous })
}

// 已经为新的内容放弃了正在进行的启动，但获得锁时下一次同步正在写入，写入结束后又无法读取插件时，按放弃启动时的内容启动。
func TestReloadPluginAfterLaterSyncWithUnreadableFile(t *testing.T) {
	for _, test := range []struct {
		name       string
		moduleOnly bool
	}{{"kernel changed", false}, {"module changed", true}} {
		t.Run(test.name, func(t *testing.T) { testReloadPluginAfterLaterSyncWithUnreadableFile(t, test.moduleOnly) })
	}
}

func testReloadPluginAfterLaterSyncWithUnreadableFile(t *testing.T, moduleOnly bool) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	raiseTestLimit(t, &pluginInterruptTimeout)
	device.install("1.0.0", true)
	if moduleOnly {
		device.write(map[string]string{"plugins/example/kernel.js": `
			const version = require("./lib/a.js");
			siyuan.rpc.bind("version", () => version);
			if (version === "1.0.0") {
				siyuan.logger.info("stuck started");
				siyuan.plugin.lifecycle.onload = () => new Promise(() => {});
			} else {
				siyuan.logger.info("example started");
			}`, "plugins/example/lib/a.js": `module.exports = "1.0.0";`})
	} else {
		device.write(map[string]string{"plugins/example/kernel.js": `
			siyuan.logger.info("stuck started");
			siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`})
	}
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	m := newSyncTestManager(t)
	m.startAll()
	waitRuntimeTest(t, "stuck start", func() bool { return strings.Contains(readLog(), "stuck started") })
	// 占用事件循环，使启动过程在下一次同步写入期间才能结束并释放锁。
	entered, leave := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(leave) })
	defer release()
	first := m.GetPlugin("example")
	first.worker.Run(func(*goja.Runtime) (any, error) { close(entered); <-leave; return nil, nil }, nil)
	<-entered

	// 模拟较早的重复通知，使它在新版本的通知之前读取旧版本并等候插件锁。
	oldReloaded := make(chan struct{})
	go func() { m.ReloadPlugin("example"); close(oldReloaded) }()
	pluginMu := m.getPluginMu("example")
	var oldRequested *model.Petal
	waitRuntimeTest(t, "waiting old reload", func() bool {
		oldRequested = pluginMu.reload.Load()
		return oldRequested != nil && oldRequested.Version == "1.0.0"
	})

	wantVersion := "2.0.0"
	if moduleOnly {
		wantVersion = "1.0.0"
		device.write(map[string]string{"plugins/example/lib/a.js": `module.exports = "2.0.0";`})
	} else {
		device.install("2.0.0", true)
	}
	device.upload()
	if err := model.SyncData(true); err != nil {
		t.Fatal(err)
	}
	waitRuntimeTest(t, "waiting updated reload", func() bool {
		p := pluginMu.reload.Load()
		if p == nil || p == oldRequested || p.Version != wantVersion {
			return false
		}
		select {
		case <-first.stopRequested:
			return true
		default:
			return false
		}
	})

	device.write(map[string]string{"storage/other.json": "{}"})
	device.upload()
	removed := make(chan error, 1)
	remove := sync.OnceFunc(func() {
		release()
		for deadline := time.Now().Add(20 * time.Second); pluginMu.reload.Load() != nil || first.State() != PluginStateStopped || !runtimeTestCalls("model.WaitWorkspaceWritable("); time.Sleep(5 * time.Millisecond) {
			if time.Now().After(deadline) {
				removed <- errors.New("the reload did not wait for the sync")
				return
			}
		}
		removed <- os.Remove(filepath.Join(util.DataDir, "plugins", "example", "index.js"))
	})
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) { remove() }); err != nil {
		t.Fatal(err)
	}
	if err := model.SyncData(true); err != nil {
		t.Fatal(err)
	}
	if err := <-removed; err != nil {
		t.Fatal(err)
	}
	waitRuntimeTest(t, "updated plugin", func() bool { return runningVersion(m) == "2.0.0" })
	runtimeTestWithin(t, 5*time.Second, "old reload", func() { <-oldReloaded })
	if started := strings.Count(readLog(), "stuck started"); started != 1 {
		t.Fatalf("the old plugin was started %d times, want 1", started)
	}
}

// 一次同步先恢复中断的下载再写入自己的变更时，不能因为它重新启动的插件尚未停止而失败。
func TestSyncWaitsForPluginsItRestarts(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	m := newSyncTestManager(t)
	model.Conf.Sync.Load().AssetDownloadMode = 1
	install := func(version string) {
		device.install(version, true)
		device.write(map[string]string{"plugins/example/kernel.js": fmt.Sprintf(`
			siyuan.rpc.bind("version", () => %q);
			siyuan.plugin.lifecycle.onunload = async () => {
				await new Promise((resolve) => setTimeout(resolve, 2000));
				siyuan.logger.info("unloaded %s");
			};`, version, version)})
	}
	install("1.0.0")
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	<-m.startAll()
	waitRuntimeTest(t, "first start", func() bool { return runningVersion(m) == "1.0.0" })

	install("2.0.0")
	device.write(map[string]string{"a.json": "2"}) // 先于插件写入
	device.upload()
	cancel := sync.OnceFunc(func() { model.CancelSyncCheckout(model.GetSyncCheckout("", "").Task.TaskID) })
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) { cancel() }); err != nil {
		t.Fatal(err)
	}
	if err := model.SyncData(true); err == nil {
		t.Fatal("the sync was not interrupted")
	}
	if version := runningVersion(m); version != "1.0.0" {
		t.Fatalf("running version after the interrupted sync = %q", version)
	}

	old := m.GetPlugin("example")
	var overlapped atomic.Bool
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
		if old.State() == PluginStateStopping {
			overlapped.Store(true)
		}
	}); err != nil {
		t.Fatal(err)
	}
	device.write(map[string]string{"storage/other.json": "{}"})
	device.upload()
	if err := model.SyncData(true); err != nil {
		t.Fatalf("the next sync failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(util.DataDir, "storage", "other.json")); err != nil {
		t.Error(err)
	}
	waitRuntimeTest(t, "updated plugin", func() bool { return runningVersion(m) == "2.0.0" })
	if overlapped.Load() || !strings.Contains(readLog(), "unloaded 1.0.0") {
		t.Errorf("the sync wrote files while onunload was running: %s", readLog())
	}
}

// 插件的 onload 与 onunload 不能使同步一直等待。
func TestSyncDoesNotWaitForKernelPlugins(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	raiseTestLimit(t, &pluginUnloadTimeout)
	m := newSyncTestManager(t)
	hooks := func(version, onload, onunload string) map[string]string {
		return map[string]string{"plugins/example/kernel.js": fmt.Sprintf(`
			siyuan.logger.info("example started " + siyuan.plugin.version + " with %s");
			siyuan.rpc.bind("version", () => %q);
			siyuan.plugin.lifecycle.onload = () => %s;
			siyuan.plugin.lifecycle.onunload = () => %s;`, version, version, onload, onunload)}
	}
	const never = `new Promise(() => {})`
	const untilReleased = `(async () => { while (!released()) { await new Promise((resolve) => setTimeout(resolve, 1)); } })()`
	device.install("1.0.0", true)
	device.write(hooks("1.0.0", "null", untilReleased))
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	<-m.startAll()
	waitRuntimeTest(t, "first start", func() bool { return strings.Contains(readLog(), "example started") })
	old := m.GetPlugin("example")
	var released atomic.Bool
	if _, err := old.worker.RunSync(func(rt *goja.Runtime) (any, error) { return nil, rt.Set("released", released.Load) }); err != nil {
		t.Fatal(err)
	}

	device.install("2.0.0", true)
	device.write(hooks("2.0.0", never, "null"))
	device.upload()
	if err := model.SyncData(true); err != nil {
		t.Fatal(err)
	}
	if state := old.State(); state == PluginStateStopped {
		t.Fatal("the sync waited for onunload")
	}
	// 写保护期间不能保存数据，因此 onunload 执行期间到达的同步等到它结束后才写入。
	waitRuntimeTest(t, "onunload", func() bool { return old.State() == PluginStateStopping })
	device.write(map[string]string{"storage/other.json": "{}"})
	device.upload()
	synced := make(chan error, 1)
	go func() { synced <- model.SyncData(true) }()
	waitRuntimeTest(t, "waiting sync", func() bool { return len(synced) > 0 || runtimeTestCalls("model.lockAssetRelink(") })
	other := filepath.Join(util.DataDir, "storage", "other.json")
	if _, err := os.Stat(other); !os.IsNotExist(err) {
		t.Errorf("the next sync wrote files while onunload was running: %v", err)
	}
	released.Store(true)
	if err := <-synced; err != nil {
		t.Errorf("the next sync failed: %v", err)
	}
	if _, err := os.Stat(other); err != nil {
		t.Errorf("the next sync did not write files: %v", err)
	}
	waitRuntimeTest(t, "updated plugin", func() bool { return strings.Contains(readLog(), "example started 2.0.0 with 2.0.0") })
	if strings.Contains(readLog(), "did not finish within") {
		t.Errorf("onunload was interrupted: %s", readLog())
	}

	// 停用后，尚未完成的 onload 不再继续。
	device.setEnabled(false)
	device.upload()
	runtimeTestWithin(t, 20*time.Second, "sync", func() {
		if err := model.SyncData(true); err != nil {
			t.Error(err)
		}
	})
	waitRuntimeTest(t, "disabled plugin", func() bool { return m.GetPlugin("example") == nil })
	if started := strings.Count(readLog(), "example started"); started != 2 {
		t.Fatalf("the plugin was started %d times, want 2: %s", started, readLog())
	}
}

// reloadTestWorkspace 安装插件 target，返回修改它的 kernel.js 与查询启动次数的函数。脚本的 version 方法返回写入的版本。
func reloadTestWorkspace(t *testing.T) (m *PluginManager, write func(version, script string), started func(version string) int) {
	t.Helper()
	readLog := setRuntimeTestWorkspace(t)
	setLifecycleTestLimits(t)
	m = newLifecycleTestManager(t)
	write = func(version, script string) {
		loadLifecycleTestPetals(t, map[string]string{"target": fmt.Sprintf(
			`siyuan.logger.info("target %s started"); siyuan.rpc.bind("version", () => %q);`, version, version) + script})
	}
	started = func(version string) int { return strings.Count(readLog(), "target "+version+" started") }
	return
}

// 内容相同的多个报告只启动一次，也不会使正在执行的 onload 重新开始；内容变化后立即放弃原来的启动。
func TestReloadPluginStartsEachContentOnce(t *testing.T) {
	m, write, started := reloadTestWorkspace(t)
	write("slow", `siyuan.plugin.lifecycle.onload = () => new Promise((resolve) => setTimeout(resolve, 200));`)
	m.state = PluginManagerStateRunning
	var reports sync.WaitGroup
	report := func(count int) {
		for range count {
			reports.Go(func() { m.ReloadPlugin("target") })
		}
	}
	report(5)
	waitRuntimeTest(t, "first start", func() bool { return started("slow") > 0 })
	first := m.GetPlugin("target")
	report(5)
	runtimeTestWithin(t, 10*time.Second, "reports of the same content", reports.Wait)
	if m.GetPlugin("target") != first || first.State() != PluginStateRunning || started("slow") != 1 {
		t.Fatalf("started %d times, state = %s", started("slow"), first.State())
	}

	write("stuck", `siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`)
	report(3)
	waitRuntimeTest(t, "stuck start", func() bool { return started("stuck") > 0 })
	stuck := m.GetPlugin("target")
	time.Sleep(50 * time.Millisecond)
	if state := stuck.State(); state != PluginStateLoading {
		t.Fatalf("state of the starting plugin = %s, want loading", state)
	}
	write("new", ``)
	report(3)
	runtimeTestWithin(t, 10*time.Second, "reports of new content", reports.Wait)
	waitRuntimeTest(t, "log", func() bool { return started("new") > 0 })
	if stuck.State() != PluginStateStopped || started("stuck") != 1 || started("new") != 1 ||
		m.GetPlugin("target").State() != PluginStateRunning {
		t.Fatalf("stuck: %s, started %d times; new: started %d times", stuck.State(), started("stuck"), started("new"))
	}
}

// 无法完成启动的插件在停用或删除后停止；不完整的插件保持现状。
func TestReloadPluginFollowsDisk(t *testing.T) {
	pluginFile := func(name string) string { return filepath.Join(util.DataDir, "plugins", "target", name) }
	remove := func(names ...string) func() error {
		return func() (err error) {
			for _, name := range names {
				err = errors.Join(err, os.RemoveAll(pluginFile(name)))
			}
			return
		}
	}
	writeFile := func(name, content string) func() error {
		return func() error { return os.WriteFile(pluginFile(name), []byte(content), 0644) }
	}
	for name, test := range map[string]struct {
		change func() error
		keep   bool
	}{
		"disabled": {func() error {
			return os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"), []byte(`[{"name": "target"}]`), 0644)
		}, false},
		"removed":           {remove(""), false},
		"kernel.js removed": {remove("kernel.js"), false},
		"kernel not supported": {writeFile("plugin.json",
			`{"name": "target", "version": "1.0.0", "kernels": []}`), false},
		"newer SiYuan required": {writeFile("plugin.json",
			`{"name": "target", "version": "1.0.0", "minAppVersion": "999.0.0", "kernels": ["all"]}`), false},
		"index.js missing": {remove("index.js"), true},
		"broken manifest":  {writeFile("plugin.json", `{"name": "target",`), true},
		"other file":       {writeFile("README.md", "new"), true},
	} {
		for hook, script := range map[string]string{
			"running": ``, "starting": `siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`,
		} {
			t.Run(name+" while "+hook, func(t *testing.T) {
				m, write, started := reloadTestWorkspace(t)
				write("1", script)
				m.state = PluginManagerStateRunning
				go m.ReloadPlugin("target")
				waitRuntimeTest(t, "start", func() bool {
					return started("1") > 0 && (hook == "starting" || m.GetPlugin("target").State() == PluginStateRunning)
				})
				p := m.GetPlugin("target")
				state := p.State()
				if err := test.change(); err != nil {
					t.Fatal(err)
				}
				if name == "other file" && hook == "starting" {
					// 等待正在进行的启动，结束时先停止全部插件，使它不再启动插件并在恢复数据目录之前返回。
					reloaded := make(chan struct{})
					go func() { m.ReloadPlugin("target"); close(reloaded) }()
					defer func() { m.Stop(); <-reloaded }()
					waitRuntimeTest(t, "reload", func() bool { return m.getPluginMu("target").reload.Load() != nil })
				} else {
					runtimeTestWithin(t, 10*time.Second, "reload", func() { m.ReloadPlugin("target") })
				}
				if test.keep && (m.GetPlugin("target") != p || p.State() != state) {
					t.Errorf("the plugin was not kept: %s -> %s", state, p.State())
				}
				if !test.keep && (m.GetPlugin("target") != nil || p.State() != PluginStateStopped) {
					t.Errorf("the plugin was not stopped: %s", p.State())
				}
			})
		}
	}
}

// 没有启动全部插件时不处理变更，例如退出同步期间与全局停用插件之后；放弃退出并再次启动全部插件时只启动一次。
func TestReloadPluginWhileStopped(t *testing.T) {
	m, write, started := reloadTestWorkspace(t)
	write("1", ``)
	reload := func() {
		runtimeTestWithin(t, 10*time.Second, "reload", func() { m.ReloadPlugin("target") })
	}
	requireStopped := func(when string) {
		t.Helper()
		if m.GetPlugin("target") != nil {
			t.Fatalf("the plugin was started %s", when)
		}
	}
	reload()
	requireStopped("before all plugins are started")
	<-m.startAll()
	model.Conf.Bazaar.Store(&conf.Bazaar{Trust: true, PetalDisabled: true})
	m.Stop()
	// write 会检查插件能否加载，全局停用时不能使用。
	if err := os.WriteFile(filepath.Join(util.DataDir, "plugins", "target", "kernel.js"),
		[]byte(`siyuan.logger.info("target 2 started");`), 0644); err != nil {
		t.Fatal(err)
	}
	reload()
	requireStopped("while plugins are disabled globally")

	model.Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	var reports sync.WaitGroup
	for range 5 {
		reports.Go(func() { m.ReloadPlugin("target") })
	}
	startedAll := m.startAll()
	for range 5 {
		reports.Go(func() { m.ReloadPlugin("target") })
	}
	runtimeTestWithin(t, 10*time.Second, "start of all plugins", func() { <-startedAll; reports.Wait() })
	waitRuntimeTest(t, "log", func() bool { return started("2") > 0 })
	if p := m.GetPlugin("target"); p == nil || p.State() != PluginStateRunning || started("2") != 1 {
		t.Fatalf("the updated plugin was started %d times", started("2"))
	}
}

// 启动全部插件时读取列表之后到达的变更以重新加载时的内容为准，此后才获得锁的按列表启动不再生效。
func TestReloadPluginDuringStartOfAllPlugins(t *testing.T) {
	for name, disable := range map[string]bool{"updated": false, "disabled": true} {
		t.Run(name, func(t *testing.T) {
			m, write, started := reloadTestWorkspace(t)
			write("old", ``)
			listed := model.LoadKernelPetals()
			pluginMu := m.getPluginMu("target")
			pluginMu.Lock()
			startedAll := m.startAll()
			waitRuntimeTest(t, "start from the list", func() bool { return runtimeTestCalls("(*PluginManager).startPlugin(") })
			if disable {
				if err := os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"), []byte(`[{"name": "target"}]`), 0644); err != nil {
					t.Fatal(err)
				}
			} else {
				write("new", ``)
			}
			reloaded := make(chan struct{})
			go func() { m.ReloadPlugin("target"); close(reloaded) }()
			waitRuntimeTest(t, "reload", func() bool { return pluginMu.waiting.Load() > 0 || pluginMu.reload.Load() != nil })
			pluginMu.Unlock()
			runtimeTestWithin(t, 10*time.Second, "start of all plugins", func() { <-startedAll; <-reloaded })
			if m.startPlugin(listed[0], pluginMu.handled.Load) {
				t.Error("the plugin was started from the list after it was reloaded")
			}
			p := m.GetPlugin("target")
			if disable {
				if p != nil {
					t.Fatal("the disabled plugin is running")
				}
				return
			}
			waitRuntimeTest(t, "log", func() bool { return started("new") > 0 })
			if started("new") != 1 || p == nil || p.State() != PluginStateRunning {
				t.Fatalf("the new version was started %d times", started("new"))
			}
		})
	}
}

// 只有一项内容变化时同样重新启动，并使用新的内容，包括 require 读取过的文件和当时不存在的文件。
func TestReloadPluginComparesContent(t *testing.T) {
	manifest := func(version, displayName string) string {
		return fmt.Sprintf(`{"name": "target", "version": %q, "displayName": {"default": %q}, "kernels": ["all"]}`, version, displayName)
	}
	for name, test := range map[string]struct {
		file, content string
		want          string // 重新启动后的内容，空字符串表示不重新启动
	}{
		"version":      {"plugin.json", manifest("2.0.0", "target"), "2.0.0 target old old undefined"},
		"display name": {"plugin.json", manifest("1.0.0", "new"), "1.0.0 new old old undefined"},
		"texts":        {"i18n/en.json", `{"label": "new"}`, "1.0.0 target new old undefined"},
		"module":       {"lib/a.js", `module.exports = "new";`, "1.0.0 target old new undefined"},
		"new module":   {"lib/b.js", `module.exports = "new";`, "1.0.0 target old old new"},
		"other file":   {"lib/c.js", `module.exports = "new";`, ""},
	} {
		t.Run(name, func(t *testing.T) {
			m, write, _ := reloadTestWorkspace(t)
			change := func(name, content string) {
				file := filepath.Join(util.DataDir, "plugins", "target", filepath.FromSlash(name))
				if err := errors.Join(os.MkdirAll(filepath.Dir(file), 0755), os.WriteFile(file, []byte(content), 0644)); err != nil {
					t.Fatal(err)
				}
			}
			write("1", `
				let added;
				try { added = require("./lib/b"); } catch (e) {}
				globalThis.content = [siyuan.plugin.version, siyuan.plugin.displayName, siyuan.plugin.i18n.label, require("./lib/a"), String(added)].join(" ");`)
			change("plugin.json", manifest("1.0.0", "target"))
			change("i18n/en.json", `{"label": "old"}`)
			change("lib/a.js", `module.exports = "old";`)
			m.state = PluginManagerStateRunning
			m.ReloadPlugin("target")
			first := m.GetPlugin("target")
			m.ReloadPlugin("target")
			if m.GetPlugin("target") != first {
				t.Fatal("the plugin was restarted without a change")
			}

			change(test.file, test.content)
			m.ReloadPlugin("target")
			p := m.GetPlugin("target")
			if test.want == "" {
				if p != first {
					t.Fatal("the plugin was restarted by an unrelated file")
				}
			} else if got := evalRuntimeTest(t, p, "content"); got != test.want {
				t.Fatalf("content after the change = %q, want %q", got, test.want)
			}
		})
	}
}

// 启动失败的插件在缺少的文件到达后再次启动，例如同步在写入较深的目录之前中断。
func TestReloadPluginAfterMissingModuleArrives(t *testing.T) {
	m, write, started := reloadTestWorkspace(t)
	write("1", `require("./lib/a.js");`)
	m.state = PluginManagerStateRunning
	m.ReloadPlugin("target")
	failed := m.GetPlugin("target")
	if state := failed.State(); state != PluginStateError {
		t.Fatalf("state without the module = %s", state)
	}
	m.ReloadPlugin("target")
	if m.GetPlugin("target") != failed {
		t.Fatal("the failed plugin was started again without a change")
	}
	lib := filepath.Join(util.DataDir, "plugins", "target", "lib")
	if err := errors.Join(os.Mkdir(lib, 0755), os.WriteFile(filepath.Join(lib, "a.js"), nil, 0644)); err != nil {
		t.Fatal(err)
	}
	m.ReloadPlugin("target")
	if state := m.GetPlugin("target").State(); state != PluginStateRunning {
		t.Fatalf("state with the module = %s", state)
	}
	waitRuntimeTest(t, "log", func() bool { return started("1") > 1 })
	if started("1") != 2 {
		t.Fatalf("the plugin was started %d times, want 2", started("1"))
	}
}

// 开发插件时只修改 kernel.js 也会重新加载。构建工具删除 kernel.js 之后、重新写入之前收到其他报告时，插件停止，写入后再次启动。
func TestReloadPluginFollowsSourceWatch(t *testing.T) {
	for reports := range 3 {
		t.Run(fmt.Sprintf("%d reports without kernel.js", reports), func(t *testing.T) {
			_, write, started := reloadTestWorkspace(t)
			m := newSyncTestManager(t)
			write("1", ``)
			<-m.startAll()
			waitRuntimeTest(t, "start", func() bool { return started("1") == 1 })
			if reports > 0 {
				// 源码监听可能正在读取该文件，此时在 Windows 上不能删除。
				waitRuntimeTest(t, "removal of kernel.js", func() bool {
					return os.Remove(filepath.Join(util.DataDir, "plugins", "target", "kernel.js")) == nil
				})
				for range reports {
					m.ReloadPlugin("target")
				}
				if m.GetPlugin("target") != nil {
					t.Fatal("the plugin is running without kernel.js")
				}
			}
			write("2", ``)
			waitRuntimeTest(t, "restart", func() bool { return started("2") > 0 })
			model.OnKernelPluginStop(&model.Petal{Name: "target"})
			if m.sourceWatch.registered("target") {
				t.Error("the source is watched after the plugin was stopped")
			}
		})
	}

	// 不再支持的插件不能因为仍在监听而反复处理。
	_, write, started := reloadTestWorkspace(t)
	m := newSyncTestManager(t)
	write("1", ``)
	<-m.startAll()
	waitRuntimeTest(t, "start", func() bool { return started("1") == 1 })
	if err := os.WriteFile(filepath.Join(util.DataDir, "plugins", "target", "plugin.json"),
		[]byte(`{"name": "target", "version": "1.0.0", "kernels": []}`), 0644); err != nil {
		t.Fatal(err)
	}
	m.ReloadPlugin("target")
	if m.GetPlugin("target") != nil || m.sourceWatch.registered("target") {
		t.Error("the unsupported plugin was not stopped")
	}
}

// 等待插件的锁期间，重新加载的登记只影响此前的启动，并以获得锁时的状态与内容为准。
func TestReloadPluginWhileLocked(t *testing.T) {
	const never = `siyuan.plugin.lifecycle.onload = () => new Promise(() => {});`
	// queue 持有插件的锁，等待重新加载登记之后执行 change，再释放锁并等待重新加载结束。
	queue := func(t *testing.T, m *PluginManager, change func()) {
		t.Helper()
		pluginMu := m.getPluginMu("target")
		pluginMu.Lock()
		reloaded := make(chan struct{})
		go func() { m.ReloadPlugin("target"); close(reloaded) }()
		waitRuntimeTest(t, "waiting reload", func() bool { return pluginMu.reload.Load() != nil })
		change()
		pluginMu.Unlock()
		runtimeTestWithin(t, 10*time.Second, "reload", func() { <-reloaded })
	}
	running := func(t *testing.T, m *PluginManager, version string) {
		t.Helper()
		p := m.GetPlugin("target")
		if p == nil {
			t.Fatalf("version %s is not loaded", version)
		}
		if p.State() != PluginStateRunning || !strings.Contains(p.Kernel.JS, "target "+version+" started") {
			t.Fatalf("version %s is not running, state = %s, kernel.js = %s", version, p.State(), p.Kernel.JS)
		}
	}

	t.Run("start after the reload", func(t *testing.T) {
		m, write, _ := reloadTestWorkspace(t)
		m.state = PluginManagerStateRunning
		write("1", ``)
		m.ReloadPlugin("target")
		write("2", ``)
		m.StartPlugin(model.LoadKernelPetals()[0])
		running(t, m, "2")
	})
	t.Run("start from the list before the reload", func(t *testing.T) {
		m, write, _ := reloadTestWorkspace(t)
		write("old", never)
		m.state = PluginManagerStateRunning
		old := model.LoadKernelPetals()[0]
		pluginMu := m.getPluginMu("target")
		pluginMu.Lock()
		unlock := sync.OnceFunc(pluginMu.Unlock)
		listed := make(chan struct{})
		go func() { m.startPlugin(old, func() bool { return false }); close(listed) }()
		defer func() { unlock(); m.Stop(); <-listed }()
		waitRuntimeTest(t, "start from the list", func() bool {
			stacks := make([]byte, 1<<20)
			for stack := range strings.SplitSeq(string(stacks[:runtime.Stack(stacks, true)]), "\n\n") {
				if strings.Contains(stack, "[sync.Mutex.Lock") && strings.Contains(stack, "(*PluginManager).startPlugin(") {
					return true
				}
			}
			return false
		})
		write("new", ``)
		reloaded := make(chan struct{})
		go func() { m.ReloadPlugin("target"); close(reloaded) }()
		waitRuntimeTest(t, "waiting reload", func() bool { return pluginMu.reload.Load() != nil })
		unlock()
		runtimeTestWithin(t, 10*time.Second, "reload", func() { <-reloaded })
		running(t, m, "new")
	})
	t.Run("changed again", func(t *testing.T) {
		m, write, started := reloadTestWorkspace(t)
		m.state = PluginManagerStateRunning
		write("1", ``)
		queue(t, m, func() { write("2", ``) })
		running(t, m, "2")
		waitRuntimeTest(t, "log", func() bool { return started("2") == 1 })
		if started("1") != 0 {
			t.Fatal("the outdated version was started")
		}
	})
	t.Run("all plugins stopped", func(t *testing.T) {
		m, write, _ := reloadTestWorkspace(t)
		m.state = PluginManagerStateRunning
		write("1", ``)
		queue(t, m, func() { m.stopped.Store(true) })
		if m.GetPlugin("target") != nil {
			t.Fatal("the plugin was started after all plugins were stopped")
		}
	})
	t.Run("changed again while incomplete", func(t *testing.T) {
		// 已经为新的内容放弃了无法完成的启动，此后又缺少文件时按新的内容启动，不能使插件一直停止。
		m, write, started := reloadTestWorkspace(t)
		m.state = PluginManagerStateRunning
		write("stuck", never)
		stuck := make(chan struct{})
		go func() { m.ReloadPlugin("target"); close(stuck) }()
		waitRuntimeTest(t, "stuck start", func() bool { return started("stuck") > 0 })
		// 占用事件循环，使启动过程稍后才能结束并释放锁。
		entered, leave := make(chan struct{}), make(chan struct{})
		m.GetPlugin("target").worker.Run(func(*goja.Runtime) (any, error) { close(entered); <-leave; return nil, nil }, nil)
		<-entered
		write("new", ``)
		reloaded := make(chan struct{})
		go func() { m.ReloadPlugin("target"); close(reloaded) }()
		waitRuntimeTest(t, "waiting reload", func() bool { return m.getPluginMu("target").reload.Load() != nil })
		if err := os.Remove(filepath.Join(util.DataDir, "plugins", "target", "index.js")); err != nil {
			t.Fatal(err)
		}
		close(leave)
		runtimeTestWithin(t, 10*time.Second, "reload", func() { <-stuck; <-reloaded })
		running(t, m, "new")
	})
}

// 同步一并停用插件并更新存储时，旧实例仍可保存其他文件，但不能用内存中的旧数据覆盖本次下载。
func TestSyncDisablePreservesIncomingStorage(t *testing.T) {
	setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
	m := newSyncTestManager(t)
	device.install("1.0.0", true)
	device.write(map[string]string{
		"storage/petal/example/data.json":    `{"n":1}`,
		"storage/petal/example/removed.json": "old",
		"plugins/example/kernel.js": `
			siyuan.plugin.lifecycle.onload = async () => {
				const cached = await (await siyuan.storage.get("data.json")).text();
				siyuan.rpc.bind("version", () => cached);
				siyuan.plugin.lifecycle.onunload = async () => {
					const disk = await (await siyuan.storage.get("data.json")).text();
					let rejected = 0;
					for (const change of [
						() => siyuan.storage.put("./data.json", cached),
						() => siyuan.storage.put("removed.json", cached),
						() => siyuan.storage.remove("inbox/new.json"),
						() => siyuan.storage.remove("inbox"),
					]) {
						try {
							await change();
						} catch (err) {
							if (String(err).includes("during unload")) rejected++;
						}
					}
					await siyuan.storage.put("inbox/local.json", disk + ":" + rejected);
				};
			};`,
	})
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	<-m.startAll()
	waitRuntimeTest(t, "initial state", func() bool { return runningVersion(m) == `{"n":1}` })
	old := m.GetPlugin("example")
	device.setEnabled(false)
	device.write(map[string]string{
		"storage/petal/example/data.json":      `{"n":222}`,
		"storage/petal/example/inbox/new.json": "new",
	})
	if err := os.Remove(filepath.Join(device.data, "storage", "petal", "example", "removed.json")); err != nil {
		t.Fatal(err)
	}
	device.upload()
	if err := model.SyncDataDownload(); err != nil {
		t.Fatal(err)
	}
	waitRuntimeTest(t, "plugin stopped", func() bool { return old.State() == PluginStateStopped })
	for path, want := range map[string]string{"data.json": `{"n":222}`, "inbox/new.json": "new", "inbox/local.json": `{"n":222}:4`} {
		data, err := os.ReadFile(filepath.Join(old.storageDir, path))
		if err != nil || string(data) != want {
			t.Errorf("%s after unload = %q, %v, want %q", path, data, err, want)
		}
	}
	if _, err := os.Stat(filepath.Join(old.storageDir, "removed.json")); !os.IsNotExist(err) {
		t.Errorf("removed file was recreated: %v", err)
	}
}

func TestStorageReloadOnlyProtectsOldInstance(t *testing.T) {
	m, write, _ := reloadTestWorkspace(t)
	write("old", `siyuan.plugin.lifecycle.onunload = async () => {
		await siyuan.storage.put("state.json", "stale").catch(() => {});
		await siyuan.storage.remove("dir").catch(() => {});
	};`)
	<-m.startAll()
	old := m.GetPlugin("target")
	if old == nil || old.State() != PluginStateRunning {
		t.Fatal("plugin not running")
	}
	path := filepath.Join(old.storageDir, "state.json")
	nested := filepath.Join(old.storageDir, "dir", "file")
	for _, file := range []string{path, nested} {
		if err := writeStorageFile(file, []byte("incoming")); err != nil {
			t.Fatal(err)
		}
	}
	check := func(file, want string) {
		t.Helper()
		data, err := os.ReadFile(file)
		if err != nil || string(data) != want {
			t.Fatalf("%s = %q, %v, want %q", file, data, err, want)
		}
	}
	first := m.prepareStorageReload("target", []string{"state.json"}, true)
	second := m.prepareStorageReload("target", nil, true)
	first()
	if m.prepareStorageReload("target", []string{"dir/file"}, false) != nil {
		t.Fatal("storage-only change scheduled another reload")
	}
	write("new", `siyuan.plugin.lifecycle.onload = async () => {
		const state = await (await siyuan.storage.get("state.json")).text();
		await siyuan.storage.put("state.json", state + "-new");
	};
	siyuan.plugin.lifecycle.onunload = () => siyuan.storage.put("state.json", "manual");`)
	m.reloadChangedSource("target")
	second()
	check(path, "incoming-new")
	check(nested, "incoming")
	current := m.GetPlugin("target")
	if current == nil || current == old {
		t.Fatal("plugin not replaced")
	}
	// 同一内容不重载，之后的手动停用仍可正常保存。
	finish := m.prepareStorageReload("target", []string{"state.json"}, true)
	m.ReloadPlugin("target")
	finish()
	if !m.StopPlugin(current.Petal) {
		t.Fatal("manual stop failed")
	}
	check(path, "manual")
}
