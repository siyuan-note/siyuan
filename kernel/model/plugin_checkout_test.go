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
	petals, err := json.Marshal([]*Petal{{Name: "example", Enabled: true, UserDisabledInPublish: true}})
	if err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"storage/petal/petals.json":       string(petals),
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
			if _, _, err := local.SyncDownload(nil); !errors.Is(err, interrupted) {
				t.Fatalf("the download was not interrupted: %v", err)
			}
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
