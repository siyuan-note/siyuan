// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/eventbus"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// kernelReloads 代替插件管理器，记录每个插件最后一次重新加载时读取的 kernel.js，不应运行时为空字符串。
type kernelReloads struct {
	sync.Mutex
	sources map[string]string
	pending atomic.Int32
}

func recordKernelReloads(t *testing.T) *kernelReloads {
	t.Helper()
	reloads := &kernelReloads{sources: map[string]string{}}
	previous := OnKernelPluginReload
	t.Cleanup(func() { OnKernelPluginReload = previous })
	OnKernelPluginReload = func(name string) {
		reloads.pending.Add(1)
		defer reloads.pending.Add(-1)
		WaitWorkspaceWritable()
		reloads.Lock()
		defer reloads.Unlock()
		if petal, err := LoadKernelPetal(name); err != nil {
			reloads.sources[name] = "error"
		} else if petal == nil {
			reloads.sources[name] = ""
		} else {
			reloads.sources[name] = petal.Kernel.JS
		}
	}
	return reloads
}

// require 等待后台的重新加载结束，检查此前记录的结果并清空。
func (reloads *kernelReloads) require(t *testing.T, when string, want map[string]string) {
	t.Helper()
	var got map[string]string
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		reloads.Lock()
		got = maps.Clone(reloads.sources)
		reloads.Unlock()
		if len(want) > 0 && maps.Equal(got, want) && reloads.pending.Load() == 0 {
			break
		}
		if len(want) == 0 && time.Until(deadline) < 4700*time.Millisecond { // 留出时间发现多余的重新加载
			break
		}
	}
	if !maps.Equal(got, want) || reloads.pending.Load() != 0 {
		t.Fatalf("kernel plugins reloaded %s = %v, want %v", when, got, want)
	}
	reloads.Lock()
	clear(reloads.sources)
	reloads.Unlock()
}

// 恢复数据快照后，内核插件跟随快照中的启用状态与文件；只修改了启用状态、没有修改插件目录时同样如此。
func TestCheckoutRepoSnapshotReloadsKernelPlugins(t *testing.T) {
	_, repo, _ := preparePetalCheckoutTest(t, false)
	t.Cleanup(func() { petalsCheckoutInterrupted = false })
	reloads := recordKernelReloads(t)
	snapshot := func(memo string) string {
		t.Helper()
		id, _, err := CreateRepoSnapshotWithFullCheck(memo, true)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	without := snapshot("without the plugin")
	writeCheckoutPlugin(t, util.DataDir)
	enabled := snapshot("enabled")
	writeCheckoutPetals(t, util.DataDir)
	unlisted := snapshot("not in the list")
	reloads.require(t, "by creating snapshots", map[string]string{})

	for _, step := range []struct {
		name, id string
		want     map[string]string
	}{
		{"by enabling", enabled, map[string]string{"example": "kernel"}},
		{"without changes", enabled, map[string]string{}},
		{"by removing it from the list", unlisted, map[string]string{"example": ""}},
		{"by enabling again", enabled, map[string]string{"example": "kernel"}},
		{"by removing", without, map[string]string{"example": ""}},
	} {
		if err := checkoutRepoSnapshot(repo, step.id, func(error) {}); err != nil {
			t.Fatal(err)
		}
		reloads.require(t, step.name, step.want)
	}

	// 恢复失败时可能已写入一部分文件，同样按磁盘上的内容处理。
	failed := errors.New("failed")
	files := 0
	repo.SetCheckoutHooks(dejavu.CheckoutHooks{Before: func([]*entity.File) error {
		if files++; files > 1 {
			return failed
		}
		return nil
	}})
	if err := checkoutRepoSnapshot(repo, enabled, func(error) {}); !errors.Is(err, failed) {
		t.Fatalf("the checkout did not fail: %v", err)
	}
	reloads.require(t, "after a failed checkout", map[string]string{"example": ""})
}

// 退出同步成功时内核插件已经停止，不再重新加载。
func TestExitSyncDoesNotReloadKernelPlugins(t *testing.T) {
	for name, exit := range map[string]bool{"sync": false, "exit sync": true} {
		t.Run(name, func(t *testing.T) {
			remote, _, remoteData := preparePetalCheckoutTest(t, false)
			reloads := recordKernelReloads(t)
			writeCheckoutPlugin(t, remoteData)
			syncPetalCheckoutRepo(t, remote)
			lockSync()
			err := syncDataLockedContext(context.Background(), exit, true)
			unlockSync()
			if err != nil {
				t.Fatal(err)
			}
			want := map[string]string{"example": "kernel"}
			if exit {
				want = map[string]string{}
			}
			reloads.require(t, "by the "+name, want)
		})
	}
}

// 同步取消后已写入的变更立即生效：petals.json 停用的插件停止运行；尚未完整到达的插件保持现状，由之后完成的同步重新加载。
func TestInterruptedSyncReloadsKernelPlugins(t *testing.T) {
	remote, local, remoteData := preparePetalCheckoutTest(t, false)
	writeCheckoutPlugin(t, remoteData)
	syncPetalCheckoutRepo(t, remote)
	syncPetalCheckoutRepo(t, local)
	reloads := recordKernelReloads(t)
	run := func() error {
		lockSync()
		defer unlockSync()
		return syncDataLockedContext(context.Background(), false, true)
	}

	writeCheckoutPetals(t, remoteData, &Petal{Name: "example"}, &Petal{Name: "other", Enabled: true})
	other := filepath.Join(remoteData, "plugins", "other")
	if err := os.MkdirAll(other, 0755); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"plugin.json": `{"name":"other","version":"1.0.0","minAppVersion":"0.0.1","kernels":["all"]}`, "index.js": "", "kernel.js": "other",
	} {
		if err := os.WriteFile(filepath.Join(other, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	syncPetalCheckoutRepo(t, remote)
	t.Cleanup(func() { petalsCheckoutInterrupted = false })
	var interrupted atomic.Bool
	t.Cleanup(func() { interrupted.Store(true) })
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
		if interrupted.Load() {
			return
		}
		if _, ok := readStoredPetals(t)["other"]; !ok {
			return
		}
		interrupted.Store(true)
		activeSyncCheckout.Lock()
		defer activeSyncCheckout.Unlock()
		activeSyncCheckout.task.cancel()
	}); err != nil {
		t.Fatal(err)
	}
	if err := run(); err == nil || !interrupted.Load() {
		t.Fatalf("the sync was not interrupted: interrupted = %v, err = %v", interrupted.Load(), err)
	}
	if _, err := os.Stat(filepath.Join(util.DataDir, "plugins", "other", "kernel.js")); !os.IsNotExist(err) {
		t.Fatalf("the plugin arrived before the interruption: %v", err)
	}
	reloads.require(t, "after the interruption", map[string]string{"example": "", "other": ""})

	if err := run(); err != nil {
		t.Fatal(err)
	}
	reloads.require(t, "by the next sync", map[string]string{"other": "other"})
}

// interruptPetalDownload 使下载在写入任何文件之前中断，留下需要恢复的下载。
func interruptPetalDownload(t *testing.T, local *dejavu.Repo) {
	t.Helper()
	interrupted := errors.New("interrupted")
	local.SetCheckoutHooks(dejavu.CheckoutHooks{Before: func([]*entity.File) error { return interrupted }})
	if _, _, err := local.SyncDownload(nil); !errors.Is(err, interrupted) {
		t.Fatalf("the download was not interrupted: %v", err)
	}
	local.SetCheckoutHooks(dejavu.CheckoutHooks{})
}

// 创建快照前恢复中断的下载时没有同步任务，同样要使内核插件跟随其中的变更，包括只修改了启用状态的插件，不包括没有变化的插件。
func TestAssetDownloadRecoveryReloadsKernelPlugins(t *testing.T) {
	remote, local, remoteData := preparePetalCheckoutTest(t, true)
	t.Cleanup(func() { petalsCheckoutInterrupted = false })
	writeCheckoutPlugin(t, remoteData)
	if err := os.CopyFS(filepath.Join(remoteData, "plugins", "other"), os.DirFS(filepath.Join(remoteData, "plugins", "example"))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(remoteData, "plugins", "other", "plugin.json"),
		[]byte(`{"name":"other","version":"1.0.0","minAppVersion":"0.0.1","kernels":["all"]}`), 0644); err != nil {
		t.Fatal(err)
	}
	writeCheckoutPetals(t, remoteData, &Petal{Name: "example", Enabled: true}, &Petal{Name: "other", Enabled: true})
	syncPetalCheckoutRepo(t, remote)
	if _, _, err := local.SyncDownload(nil); err != nil {
		t.Fatal(err)
	}
	if err := processAssetDownloadRecovery(local, true); err != nil {
		t.Fatal(err)
	}
	requireFilteredPetals(t, LoadKernelPetals(), "example", "other")

	writeCheckoutPetals(t, remoteData, &Petal{Name: "example"}, &Petal{Name: "other", Enabled: true})
	syncPetalCheckoutRepo(t, remote)
	interruptPetalDownload(t, local)
	reloads := recordKernelReloads(t)
	if err := processAssetDownloadRecovery(local, true); err != nil {
		t.Fatal(err)
	}
	reloads.require(t, "by the recovery", map[string]string{"example": ""})
}

// 没有需要恢复的下载时不能新建 petals.json，否则新设备首次同步时本机的空列表可能胜出。
func TestAssetDownloadRecoveryDoesNotCreatePetals(t *testing.T) {
	_, local, _ := preparePetalCheckoutTest(t, true)
	petals := filepath.Join(util.DataDir, "storage", "petal", "petals.json")
	if err := os.Remove(petals); err != nil {
		t.Fatal(err)
	}
	if err := processAssetDownloadRecovery(local, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(petals); !os.IsNotExist(err) {
		t.Fatalf("petals.json was created: %v", err)
	}
}

// 一次同步先恢复中断的下载，再写入相反的启用状态时，两次变更都要处理，最后一次以磁盘上的状态为准。
func TestSyncReloadsKernelPluginsAfterEachApply(t *testing.T) {
	for name, enabled := range map[string]bool{"enabled again": true, "disabled again": false} {
		t.Run(name, func(t *testing.T) {
			remote, local, remoteData := preparePetalCheckoutTest(t, true)
			t.Cleanup(func() { petalsCheckoutInterrupted = false })
			upload := func(enabled bool) {
				writeCheckoutPetals(t, remoteData, &Petal{Name: "example", Enabled: enabled})
				syncPetalCheckoutRepo(t, remote)
			}
			writeCheckoutPlugin(t, remoteData)
			upload(enabled)
			if _, _, err := local.SyncDownload(nil); err != nil {
				t.Fatal(err)
			}
			if err := processAssetDownloadRecovery(local, true); err != nil {
				t.Fatal(err)
			}
			upload(!enabled)
			interruptPetalDownload(t, local)
			if petal := readStoredPetals(t)["example"]; petal.Enabled != enabled {
				t.Fatalf("the interrupted download changed the state: %+v", petal)
			}
			upload(enabled)

			var states []bool
			var mutex sync.Mutex
			previous := OnKernelPluginReload
			t.Cleanup(func() { OnKernelPluginReload = previous })
			OnKernelPluginReload = func(name string) {
				WaitWorkspaceWritable()
				mutex.Lock()
				defer mutex.Unlock()
				petal, err := LoadKernelPetal(name)
				states = append(states, err == nil && petal != nil)
			}
			lockSync()
			err := syncDataLockedContext(context.Background(), false, true)
			unlockSync()
			if err != nil {
				t.Fatal(err)
			}
			for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
				mutex.Lock()
				got := append([]bool{}, states...)
				mutex.Unlock()
				if len(got) == 2 && got[1] == enabled {
					break
				}
				if len(got) > 2 || time.Now().After(deadline) {
					t.Fatalf("reloads = %v, want two and the last one %v", got, enabled)
				}
			}
		})
	}
}

// 读取内核插件时区分不应运行与无法读取，后者由调用方保持现状。
func TestLoadKernelPetal(t *testing.T) {
	for name, test := range map[string]struct {
		fields  map[string]any
		enabled bool
		change  func(dir string) error
		loaded  bool
		failed  bool
	}{
		"enabled":      {nil, true, nil, true, false},
		"disabled":     {nil, false, nil, false, false},
		"other kernel": {map[string]any{"kernels": []string{}}, true, nil, false, false},
		"newer SiYuan": {nil, true, func(dir string) error {
			return os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(`{"name":"example","version":"1.0.0","minAppVersion":"999.0.0","kernels":["all"]}`), 0644)
		}, false, false},
		"invalid list": {nil, true, func(string) error {
			return os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"), []byte(`[{"name": "exa`), 0644)
		}, false, true},
		"deleted":          {nil, true, os.RemoveAll, false, false},
		"without index.js": {nil, true, func(dir string) error { return os.Remove(filepath.Join(dir, "index.js")) }, false, true},
		"invalid manifest": {nil, true, func(dir string) error { return os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(`{`), 0644) }, false, true},
		"unreadable kernel.js": {nil, true, func(dir string) error {
			return errors.Join(os.Remove(filepath.Join(dir, "kernel.js")), os.Mkdir(filepath.Join(dir, "kernel.js"), 0755))
		}, false, true},
	} {
		t.Run(name, func(t *testing.T) {
			addPlugin := setupPetalFilterTest(t)
			addPlugin("example", test.enabled, test.fields)
			if test.change != nil {
				if err := test.change(filepath.Join(util.DataDir, "plugins", "example")); err != nil {
					t.Fatal(err)
				}
			}
			petal, err := LoadKernelPetal("example")
			if (petal != nil) != test.loaded || (err != nil) != test.failed {
				t.Fatalf("petal = %+v, err = %v, want loaded = %v, failed = %v", petal, err, test.loaded, test.failed)
			}
			if petal != nil && (petal.Version != "1.0.0" || petal.Kernel.JS != "private:example" || petal.I18n["label"] != "example" || petal.JS != "") {
				t.Fatalf("petal = %+v", petal)
			}
		})
	}
	addPlugin := setupPetalFilterTest(t)
	if petal, err := LoadKernelPetal("unknown"); petal != nil || err != nil {
		t.Fatalf("unknown plugin = %+v, %v", petal, err)
	}
	addPlugin("example", true, nil)
	if err := os.Remove(filepath.Join(util.DataDir, "plugins", "example", "kernel.js")); err != nil {
		t.Fatal(err)
	}
	if petal, err := LoadKernelPetal("example"); err != nil || petal == nil || petal.Kernel.Existed || petal.Kernel.JS != "" {
		t.Fatalf("enabled plugin without kernel.js = %+v, %v", petal, err)
	}
	if err := os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"), []byte(`[null, {"name": "example", "enabled": true}]`), 0644); err != nil {
		t.Fatal(err)
	}
	if petal, err := LoadKernelPetal("example"); err != nil || petal == nil {
		t.Fatalf("plugin listed after an empty record = %+v, %v", petal, err)
	}
}

// 写保护结束之前不读取插件，也不启动或停止它们。
func TestWaitWorkspaceWritable(t *testing.T) {
	dataImportAccess.Lock()
	if TryKeepWorkspaceWritable() != nil {
		t.Fatal("the protected workspace is reported as writable")
	}
	writable := make(chan struct{})
	go func() { WaitWorkspaceWritable(); close(writable) }()
	select {
	case <-writable:
		t.Error("the workspace is still protected")
	case <-time.After(50 * time.Millisecond):
	}
	dataImportAccess.Unlock()
	<-writable
	release := TryKeepWorkspaceWritable()
	if release == nil || dataImportAccess.TryLock() {
		t.Fatal("the workspace is not kept writable")
	}
	// 数据导入等待期间，插件的保存请求仍然可以取得读租约。
	setupPetalFilterTest(t)
	imported := make(chan struct{})
	go func() { CommitDataImport("unknown", "skip", ""); close(imported) }()
	select {
	case <-imported:
		t.Error("the import did not wait")
	case <-time.After(50 * time.Millisecond):
	}
	if !dataImportAccess.TryRLock() {
		t.Error("the waiting import blocks other requests")
	} else {
		dataImportAccess.RUnlock()
	}
	release()
	<-imported
	// 准备写入时，尚未取得写锁也不能开始停止插件。
	workspaceKeepAccess.Lock()
	if TryKeepWorkspaceWritable() != nil {
		t.Fatal("the workspace is reported as writable while a sync prepares to write")
	}
	workspaceKeepAccess.Unlock()
	if !dataImportAccess.TryLock() {
		t.Fatal("the workspace lock is still held")
	}
	dataImportAccess.Unlock()
}

// 快照恢复在启动后台重载前登记旧实例应保留的存储文件，同时覆盖快照中存在的文件和本机多出的文件。
func TestCheckoutRepoSnapshotProtectsPluginStorage(t *testing.T) {
	_, repo, _ := preparePetalCheckoutTest(t, false)
	t.Cleanup(func() { petalsCheckoutInterrupted = false })
	writeCheckoutPlugin(t, util.DataDir)
	id, _, err := CreateRepoSnapshotWithFullCheck("original", true)
	if err != nil {
		t.Fatal(err)
	}
	writeCheckoutPetals(t, util.DataDir)
	for _, name := range []string{"data.json", "local.json"} {
		if err := os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "example", name), []byte("local"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	previous := PrepareKernelPluginReload
	t.Cleanup(func() { PrepareKernelPluginReload = previous })
	var paths []string
	PrepareKernelPluginReload = func(name string, changed []string, reload bool) func() {
		if name != "example" || !reload {
			t.Errorf("unexpected plugin %q, reload = %v", name, reload)
		}
		paths = changed
		return nil
	}
	reloads := recordKernelReloads(t)
	if err := checkoutRepoSnapshot(repo, id, func(error) {}); err != nil {
		t.Fatal(err)
	}
	if len(paths) != 2 || !slices.Contains(paths, "data.json") || !slices.Contains(paths, "local.json") {
		t.Errorf("protected paths = %v", paths)
	}
	reloads.require(t, "after restoring plugin storage", map[string]string{"example": "kernel"})
}
