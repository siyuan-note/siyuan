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
			`siyuan.logger.info("example started"); siyuan.rpc.bind("version", () => %q);`, version),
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
	m := newLifecycleTestManager(t)
	m.sourceWatchMode = pluginSourceWatchEvents
	m.sourceWatch = newPluginSourceWatchState(m.reloadChangedSource)
	m.sourceWatch.delay = 50 * time.Millisecond
	start, stop, reload := model.OnKernelPluginStart, model.OnKernelPluginStop, model.OnKernelPluginReload
	t.Cleanup(func() {
		model.OnKernelPluginStart, model.OnKernelPluginStop, model.OnKernelPluginReload = start, stop, reload
	})
	model.OnKernelPluginStart = func(petal *model.Petal) { m.StartPlugin(petal) }
	model.OnKernelPluginStop = func(petal *model.Petal) { m.StopPlugin(petal) }
	model.OnKernelPluginReload = m.ReloadPlugin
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

// 插件的 onload 与 onunload 不能使同步一直等待。
func TestSyncDoesNotWaitForKernelPlugins(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	device := newSyncTestDevice(t)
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
	released.Store(true)
	waitRuntimeTest(t, "updated plugin", func() bool { return strings.Contains(readLog(), "example started 2.0.0 with 2.0.0") })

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
				if test.keep && hook == "starting" {
					go m.ReloadPlugin("target") // 等待正在进行的启动
					time.Sleep(50 * time.Millisecond)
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
