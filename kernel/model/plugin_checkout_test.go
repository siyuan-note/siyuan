// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/eventbus"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// preparePetalCheckoutTest 返回另一台设备的仓库及其数据目录，两台设备已同步空的插件列表。下载全部资源时按固定顺序写入文件。
func preparePetalCheckoutTest(t *testing.T, onDemand bool) (remote, local *dejavu.Repo, remoteData string) {
	t.Helper()
	originalContainer := util.Container
	t.Cleanup(func() { util.Container = originalContainer })
	util.Container = util.ContainerStd
	remote, local, remoteData = prepareAssetDownloadRepoTest(t)
	if !onDemand {
		if err := local.EnsureAllAssets(nil); err != nil {
			t.Fatal(err)
		}
		Conf.Sync.Load().AssetDownloadMode = 0
		var err error
		if local, err = newRepository(); err != nil {
			t.Fatal(err)
		}
	}
	Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	Conf.Lang = "en"
	Conf.Sync.Load().Perception = false
	getPetals()
	syncPetalCheckoutRepo(t, local)
	syncPetalCheckoutRepo(t, remote)
	return
}

func syncPetalCheckoutRepo(t *testing.T, repo *dejavu.Repo) {
	t.Helper()
	if _, err := repo.Index("plugin list", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := repo.Sync(nil); err != nil {
		t.Fatal(err)
	}
}

// writeCheckoutPlugin 写入一个已启用、已在发布服务中停用的插件。插件数据的路径比 petals.json 深，因此迁出时在 petals.json 之后、
// 插件目录之前写入。
func writeCheckoutPlugin(t *testing.T, dataDir string) {
	t.Helper()
	writeCheckoutPetals(t, dataDir, &Petal{Name: "example", Enabled: true, UserDisabledInPublish: true})
	for name, content := range map[string]string{
		"storage/petal/example/data.json": "{}",
		"plugins/example/plugin.json":     `{"name":"example","version":"1.0.0","minAppVersion":"0.0.1","frontends":["desktop"],"kernels":["all"]}`,
		"plugins/example/index.js":        "frontend",
		"plugins/example/kernel.js":       "kernel",
	} {
		p := filepath.Join(dataDir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
}

func writeCheckoutPetals(t *testing.T, dataDir string, petals ...*Petal) {
	t.Helper()
	data, err := json.Marshal(petals)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(dataDir, "storage", "petal")
	if err = os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "petals.json"), data, 0644); err != nil {
		t.Fatal(err)
	}
}

// petalCheckoutReader 在 petals.json 已写入、插件清单尚未写入时读取一次插件列表。
type petalCheckoutReader struct {
	t             *testing.T
	arrived, done atomic.Bool
}

func (reader *petalCheckoutReader) read() {
	if reader.done.Load() {
		return
	}
	if _, err := os.Stat(filepath.Join(util.DataDir, "plugins", "example", "plugin.json")); !os.IsNotExist(err) {
		return
	}
	if _, ok := readStoredPetals(reader.t)["example"]; !ok {
		return
	}
	reader.done.Store(true)
	requireFilteredPetals(reader.t, LoadPetals("desktop", false, nil))
	if CheckPluginAccessableInPublish("example") {
		reader.t.Error("a plugin without a manifest is accessible in publish")
	}
}

// watch 在每个文件写入后尝试读取。写入 petals.json 的事件发布时仍持有它的文件锁，因此从下一个文件开始。
func (reader *petalCheckoutReader) watch() {
	reader.t.Helper()
	reader.t.Cleanup(func() { reader.done.Store(true) })
	if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
		if reader.done.Load() {
			return
		}
		if reader.arrived.Load() {
			reader.read()
		} else if _, ok := readStoredPetals(reader.t)["example"]; ok {
			reader.arrived.Store(true)
		}
	}); err != nil {
		reader.t.Fatal(err)
	}
}

// 迁出先写入 petals.json，再写入插件目录。此时读取插件列表不能丢失刚到达的插件的状态，迁出结束后仍须清理不存在的插件。
func TestCheckoutPreservesStateOfArrivingPlugin(t *testing.T) {
	// 每个用例完成准备并返回迁出操作。
	afterRemoteInstall := func(checkout func() error) func(*testing.T, *petalCheckoutReader) func() error {
		return func(t *testing.T, reader *petalCheckoutReader) func() error {
			remote, _, remoteData := preparePetalCheckoutTest(t, false)
			writeCheckoutPlugin(t, remoteData)
			syncPetalCheckoutRepo(t, remote)
			reader.watch()
			return func() error {
				lockSync()
				defer unlockSync()
				return checkout()
			}
		}
	}
	for name, prepare := range map[string]func(*testing.T, *petalCheckoutReader) func() error{
		"sync":      afterRemoteInstall(func() error { return syncDataLockedContext(context.Background(), false, true) }),
		"exit sync": afterRemoteInstall(func() error { return syncDataLockedContext(context.Background(), true, true) }),
		"download":  afterRemoteInstall(syncRepoDownload),
		"snapshot": func(t *testing.T, reader *petalCheckoutReader) func() error {
			_, repo, _ := preparePetalCheckoutTest(t, false)
			writeCheckoutPlugin(t, util.DataDir)
			id, _, err := CreateRepoSnapshotWithFullCheck("with plugin", true)
			if err != nil {
				t.Fatal(err)
			}
			for _, root := range []string{"plugins/example", "storage/petal/example"} {
				if err = os.RemoveAll(filepath.Join(util.DataDir, filepath.FromSlash(root))); err != nil {
					t.Fatal(err)
				}
			}
			requireFilteredPetals(t, getPetals())
			reader.watch()
			return func() error { return checkoutRepoSnapshot(repo, id, func(error) {}) }
		},
		// 按需下载资源时，中断的下载由之后的仓库操作继续写入。
		"interrupted download": func(t *testing.T, reader *petalCheckoutReader) func() error {
			remote, local, remoteData := preparePetalCheckoutTest(t, true)
			writeCheckoutPlugin(t, remoteData)
			syncPetalCheckoutRepo(t, remote)
			interrupted := errors.New("interrupted")
			local.SetCheckoutHooks(dejavu.CheckoutHooks{Before: func([]*entity.File) error { return interrupted }})
			// 新版仓库恢复会按路径写入插件清单，再写入 petals.json；仍需兼容旧版先写入列表后中断的状态。
			// 保留真实下载的待恢复记录，将列表按远端原样写入，模拟旧版已经落盘的那一步。
			t.Cleanup(func() { petalsCheckoutInterrupted = false })
			keepPetalsDuringCheckout(func() bool {
				if _, _, err := local.SyncDownload(nil); !errors.Is(err, interrupted) {
					t.Fatalf("the download was not interrupted: %v", err)
				}
				content, err := os.ReadFile(filepath.Join(remoteData, "storage", "petal", "petals.json"))
				if err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"), content, 0644); err != nil {
					t.Fatal(err)
				}
				return false
			})
			local.SetCheckoutHooks(dejavu.CheckoutHooks{Before: func([]*entity.File) error { reader.read(); return nil }})
			return func() error { return processAssetDownloadRecovery(local, true) }
		},
	} {
		t.Run(name, func(t *testing.T) {
			reader := &petalCheckoutReader{t: t}
			// 按需下载资源时写入顺序不固定，重复到先写入 petals.json 为止。
			for attempt := 0; attempt < 30 && !reader.done.Load(); attempt++ {
				if err := prepare(t, reader)(); err != nil {
					t.Fatal(err)
				}
			}
			if !reader.done.Load() {
				t.Fatal("the plugin list was not read during the checkout")
			}
			if petal, ok := readStoredPetals(t)["example"]; !ok || !petal.Enabled || !petal.UserDisabledInPublish {
				t.Fatalf("stored state after the checkout = %+v, exists = %v", petal, ok)
			}
			requireFilteredPetals(t, LoadPetals("desktop", false, nil), "example")

			if err := os.RemoveAll(filepath.Join(util.DataDir, "plugins", "example")); err != nil {
				t.Fatal(err)
			}
			requireFilteredPetals(t, getPetals())
			if stored := readStoredPetals(t); len(stored) != 0 {
				t.Fatalf("stored petals after deleting the plugin = %+v", stored)
			}
		})
	}
}

// 迁出在写入 petals.json 之后、写入插件清单之前中断时，内核随即读取插件列表来通知界面。此时不能删除尚未到达的插件的状态，否则另一个
// 插件的变更会使本机的 petals.json 在下次同步时胜出，其他设备也会丢失该状态。
func TestInterruptedCheckoutPreservesStateOfArrivingPlugin(t *testing.T) {
	for name, checkout := range map[string]func(context.Context) error{
		"sync":      func(context.Context) error { return syncDataLockedContext(context.Background(), false, true) },
		"exit sync": func(ctx context.Context) error { return syncDataLockedContext(ctx, true, true) },
		"download":  func(context.Context) error { return syncRepoDownload() },
	} {
		t.Run(name, func(t *testing.T) {
			t.Cleanup(func() { petalsCheckoutInterrupted = false })
			run := func(ctx context.Context) error {
				lockSync()
				defer unlockSync()
				return checkout(ctx)
			}
			remote, local, remoteData := preparePetalCheckoutTest(t, false)
			writeCheckoutPetals(t, remoteData, &Petal{Name: "other", Enabled: true})
			other := filepath.Join(remoteData, "plugins", "other")
			if err := os.MkdirAll(other, 0755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(other, "plugin.json"), []byte(`{"name":"other","version":"1.0.0"}`), 0644); err != nil {
				t.Fatal(err)
			}
			syncPetalCheckoutRepo(t, remote)
			syncPetalCheckoutRepo(t, local)
			writeCheckoutPlugin(t, remoteData)
			writeCheckoutPetals(t, remoteData, &Petal{Name: "other"},
				&Petal{Name: "example", Enabled: true, UserDisabledInPublish: true})
			syncPetalCheckoutRepo(t, remote)
			requireStates := func(when string) {
				t.Helper()
				stored := readStoredPetals(t)
				if petal, ok := stored["example"]; !ok || !petal.Enabled || !petal.UserDisabledInPublish {
					t.Fatalf("stored state %s = %+v, exists = %v", when, petal, ok)
				}
				if petal, ok := stored["other"]; !ok || petal.Enabled {
					t.Fatalf("stored state of the other plugin %s = %+v, exists = %v", when, petal, ok)
				}
			}

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var interrupted atomic.Bool
			t.Cleanup(func() { interrupted.Store(true) })
			if err := eventbus.Subscribe(eventbus.EvtCheckoutUpsertFile, func(map[string]any, int, int) {
				if interrupted.Load() {
					return
				}
				if _, ok := readStoredPetals(t)["example"]; !ok {
					return
				}
				interrupted.Store(true)
				cancel()
				activeSyncCheckout.Lock()
				defer activeSyncCheckout.Unlock()
				if task := activeSyncCheckout.task; task != nil {
					task.cancel()
				}
			}); err != nil {
				t.Fatal(err)
			}
			if err := run(ctx); err == nil || !interrupted.Load() {
				t.Fatalf("the checkout was not interrupted: interrupted = %v, err = %v", interrupted.Load(), err)
			}
			manifest := filepath.Join(util.DataDir, "plugins", "example", "plugin.json")
			if _, err := os.Stat(manifest); !os.IsNotExist(err) {
				t.Fatalf("the manifest was written before the interruption: %v", err)
			}
			requireStates("after the interruption")

			if err := run(context.Background()); err != nil {
				t.Fatal(err)
			}
			requireStates("after the next checkout")
			requireFilteredPetals(t, LoadPetals("desktop", false, nil), "example")
			syncPetalCheckoutRepo(t, local)
			syncPetalCheckoutRepo(t, remote)
			if data, err := os.ReadFile(filepath.Join(remoteData, "storage", "petal", "petals.json")); err != nil {
				t.Fatal(err)
			} else if petals := []*Petal{}; json.Unmarshal(data, &petals) != nil || getPetalByName("example", petals) == nil {
				t.Fatalf("the other device lost the plugin: %s", data)
			}

			// 后续操作成功之后恢复清理。
			if err := os.RemoveAll(filepath.Dir(manifest)); err != nil {
				t.Fatal(err)
			}
			getPetals()
			if _, ok := readStoredPetals(t)["example"]; ok {
				t.Fatal("the state of a deleted plugin was kept after a completed checkout")
			}
		})
	}
}

// 只有写入了 petals.json 却未完成的仓库操作才推迟清理，没有写入任何文件的操作不改变是否推迟。
func TestPetalCleanupAfterCheckout(t *testing.T) {
	setupPetalFilterTest(t)
	t.Cleanup(func() { petalsCheckoutInterrupted = false })
	write := func() { writeCheckoutPetals(t, util.DataDir, &Petal{Name: "missing", Enabled: true}) }
	requireStored := func(when string, want bool) {
		t.Helper()
		getPetals()
		if _, ok := readStoredPetals(t)["missing"]; ok != want {
			t.Fatalf("the state of a missing plugin exists %s = %v, want %v", when, ok, want)
		}
	}

	getPetals()
	keepPetalsDuringCheckout(func() bool { return false })
	write()
	requireStored("after a checkout that failed without changes", false)
	keepPetalsDuringCheckout(func() bool { write(); return false })
	requireStored("after an interrupted checkout", true)
	keepPetalsDuringCheckout(func() bool { return false })
	requireStored("after a later checkout that changed nothing", true)
	keepPetalsDuringCheckout(func() bool { return true })
	requireStored("after a completed checkout", false)
}

// 另一台设备手动删除插件目录后，同步过来的 petals.json 仍有它的记录，同步结束后必须清理。
func TestSyncRemovesStateOfDeletedPlugin(t *testing.T) {
	for name, exit := range map[string]bool{"sync": false, "exit sync": true} {
		t.Run(name, func(t *testing.T) {
			remote, local, remoteData := preparePetalCheckoutTest(t, false)
			writeCheckoutPlugin(t, remoteData)
			syncPetalCheckoutRepo(t, remote)
			syncPetalCheckoutRepo(t, local)
			requireFilteredPetals(t, getPetals(), "example")

			if err := os.RemoveAll(filepath.Join(remoteData, "plugins", "example")); err != nil {
				t.Fatal(err)
			}
			syncPetalCheckoutRepo(t, remote)
			lockSync()
			err := syncDataLockedContext(context.Background(), exit, true)
			unlockSync()
			if err != nil {
				t.Fatal(err)
			}
			if stored := readStoredPetals(t); len(stored) != 0 {
				t.Fatalf("stored petals after the sync = %+v", stored)
			}
		})
	}
}
