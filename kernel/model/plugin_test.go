// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/bazaar"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSetPetalPublishEnabled(t *testing.T) {
	originalConf := Conf
	originalDataDir := util.DataDir
	Conf = NewAppConf()
	Conf.Sync.Store(conf.NewSync())
	Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		Conf = originalConf
		util.DataDir = originalDataDir
	})

	pluginDir := filepath.Join(util.DataDir, "plugins", "example")
	if err := os.MkdirAll(pluginDir, 0755); err != nil {
		t.Fatal(err)
	}
	manifest := []byte(`{"name":"example","version":"1.0.0","minAppVersion":"0.0.1","disabledInPublish":false,"kernels":["all"]}`)
	if err := os.WriteFile(filepath.Join(pluginDir, "plugin.json"), manifest, 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "index.js"), []byte("export default class {}"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "kernel.js"), []byte("export const onload = () => {}"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "README.md"), []byte("example"), 0644); err != nil {
		t.Fatal(err)
	}

	if _, err := SetPetalEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	if petal := GetPetalByName("example"); petal == nil || petal.UserDisabledInPublish {
		t.Fatal("plugin should be enabled in publish by default")
	}

	if _, err := SetPetalPublishEnabled("example", false); err != nil {
		t.Fatal(err)
	}
	if petal := GetPetalByName("example"); petal == nil || !petal.UserDisabledInPublish {
		t.Fatal("plugin publish preference was not persisted")
	}
	packages := GetInstalledPackages("plugins", "", "")
	if len(packages) != 1 || packages[0].UserDisabledInPublish == nil || !*packages[0].UserDisabledInPublish {
		t.Fatal("installed plugin data should include the user publish preference")
	}
	if petals := LoadPetals("", false, nil); len(petals) != 1 || petals[0].Name != "example" {
		t.Fatal("user publish preference should not disable the plugin outside publish")
	}
	if petals := LoadPetals("", true, nil); len(petals) != 0 {
		t.Fatal("user-disabled plugin should not load in publish")
	}
	if petals := LoadKernelPetals(); len(petals) != 1 || petals[0].Name != "example" {
		t.Fatal("user publish preference should not disable the kernel plugin")
	}

	if _, err := SetPetalEnabled("example", false); err != nil {
		t.Fatal(err)
	}
	if petal := GetPetalByName("example"); petal == nil || !petal.UserDisabledInPublish {
		t.Fatal("normal plugin state changes should preserve the publish preference")
	}
	if _, err := SetPetalPublishEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	if petal := GetPetalByName("example"); petal == nil || petal.UserDisabledInPublish {
		t.Fatal("plugin publish preference was not enabled")
	}
}

func TestIsPetalsEnabled(t *testing.T) {
	originalConf := Conf
	originalContainer := util.Container
	t.Cleanup(func() {
		Conf = originalConf
		util.Container = originalContainer
	})

	Conf = NewAppConf()
	Conf.Bazaar.Store(conf.NewBazaar())
	Conf.Bazaar.Load().PetalDisabled = false
	Conf.Bazaar.Load().Trust = false

	for _, container := range []string{util.ContainerAndroid, util.ContainerIOS, util.ContainerHarmony} {
		util.Container = container
		if !IsPetalsEnabled() {
			t.Fatalf("petals should be enabled on mobile container [%s] without bazaar trust", container)
		}
	}

	for _, container := range []string{util.ContainerStd, util.ContainerDocker} {
		util.Container = container
		if IsPetalsEnabled() {
			t.Fatalf("petals should be disabled on container [%s] without bazaar trust", container)
		}
	}

	Conf.Bazaar.Load().Trust = true
	if !IsPetalsEnabled() {
		t.Fatal("petals should be enabled after bazaar trust")
	}

	Conf.Bazaar.Load().PetalDisabled = true
	if IsPetalsEnabled() {
		t.Fatal("petals should be disabled explicitly")
	}
}

// 每个插件的启用状态只由一个协程修改，保存成功后立即读回的状态必须一致，否则就是被卸载其他插件时的写入覆盖。
func TestUninstallPackagePreservesConcurrentPetalChanges(t *testing.T) {
	const toggled, uninstalled = 4, 20
	install := setupPetalFilterTest(t)
	originalConfDir := util.ConfDir
	util.ConfDir = t.TempDir()
	t.Cleanup(func() { util.ConfDir = originalConfDir })
	for i := range toggled {
		install(fmt.Sprintf("toggled-%d", i), false, nil)
	}
	for i := range uninstalled {
		install(fmt.Sprintf("uninstalled-%d", i), true, nil)
	}

	done := make(chan struct{})
	var workers sync.WaitGroup
	for i := range toggled {
		name := fmt.Sprintf("toggled-%d", i)
		workers.Go(func() {
			for enabled := true; ; enabled = !enabled {
				select {
				case <-done:
					return
				default:
				}
				if _, err := SetPetalEnabled(name, enabled); err != nil {
					t.Errorf("set [%s] enabled=%v: %v", name, enabled, err)
					return
				}
				if petal := GetPetalByName(name); petal == nil || petal.Enabled != enabled {
					t.Errorf("[%s] enabled=%v was undone: %+v", name, enabled, petal)
					return
				}
			}
		})
	}
	for i := range uninstalled {
		if err := UninstallPackage("plugins", fmt.Sprintf("uninstalled-%d", i)); err != nil {
			t.Errorf("uninstall: %v", err)
		}
	}
	close(done)
	workers.Wait()

	if petals := getPetals(); len(petals) != toggled {
		t.Fatalf("unexpected petals after uninstalling: %v", petalFilterNames(petals))
	}
}

func readStoredPetals(t *testing.T) (ret map[string]Petal) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(util.DataDir, "storage", "petal", "petals.json"))
	if err != nil {
		t.Fatal(err)
	}
	var petals []Petal
	if err = json.Unmarshal(data, &petals); err != nil {
		t.Fatal(err)
	}
	ret = map[string]Petal{}
	for _, petal := range petals {
		ret[petal.Name] = petal
	}
	return
}

// 更新插件时，旧目录移走之后、新目录就位之前没有清单。此时读取插件列表或修改其他插件的状态，都不能丢失正在更新的插件的状态。
func TestUpdatePluginPreservesPetalState(t *testing.T) {
	for name, during := range map[string]func(t *testing.T){
		"load petals": func(t *testing.T) {
			requireFilteredPetals(t, LoadPetals("desktop", false, nil))
		},
		"check publish access": func(t *testing.T) {
			if CheckPluginAccessableInPublish("example") {
				t.Error("a plugin without a manifest is accessible in publish")
			}
		},
		"change another plugin": func(t *testing.T) {
			if _, err := SetPetalEnabled("other", true); err != nil {
				t.Error(err)
			}
		},
		"remove another plugin": func(*testing.T) { removePetal("other") },
	} {
		t.Run(name, func(t *testing.T) {
			install := setupPetalFilterTest(t)
			originalConfDir := util.ConfDir
			util.ConfDir = t.TempDir()
			t.Cleanup(func() { util.ConfDir = originalConfDir })
			install("example", true, nil)
			install("other", false, nil)
			if _, err := SetPetalPublishEnabled("example", false); err != nil {
				t.Fatal(err)
			}

			installPath := filepath.Join(util.DataDir, "plugins", "example")
			sourcePath := filepath.Join(t.TempDir(), "example")
			if err := os.CopyFS(sourcePath, os.DirFS(installPath)); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(sourcePath, "kernel.js"), []byte("updated"), 0644); err != nil {
				t.Fatal(err)
			}

			// 使用与实际安装相同的锁，回调在两次目录改名之间执行。
			var options bazaar.PackageInstallOptions
			setPluginPublishInstallOptions("example", &options)
			prepare, called := options.PrepareReplacement, false
			options.PrepareReplacement = func(previousPath, stagingPath string) error {
				called = true
				if _, err := os.Stat(installPath); !os.IsNotExist(err) {
					t.Errorf("the plugin folder still exists during the replacement: %v", err)
				}
				during(t)
				return prepare(previousPath, stagingPath)
			}
			if _, err := bazaar.InstallLocalPackageWithOptions(sourcePath, installPath, "plugins", "example", true, options); err != nil {
				t.Fatal(err)
			}
			if !called {
				t.Fatal("the plugin folder was not replaced")
			}

			if petal, ok := readStoredPetals(t)["example"]; !ok || !petal.Enabled || !petal.UserDisabledInPublish {
				t.Errorf("stored state after the update = %+v, exists = %v", petal, ok)
			}
			var started []string
			OnKernelPluginStart = func(petal *Petal) { started = append(started, petal.Name+" "+petal.Kernel.JS) }
			finishInstall("plugins", []batchInstallItem{{name: "example", meta: installMeta{update: true}}}, nil, false)
			if want := []string{"example updated"}; !slices.Equal(started, want) {
				t.Errorf("reloaded plugins = %q, want %q", started, want)
			}
		})
	}
}

// 插件目录被手动删除或被同步删除时没有卸载流程，由读取插件列表时清理状态，否则重新安装后插件会直接启用。
func TestGetPetalsRemovesStateOfDeletedPlugin(t *testing.T) {
	install := setupPetalFilterTest(t)
	install("deleted", true, nil)
	install("kept", true, nil)
	if err := os.RemoveAll(filepath.Join(util.DataDir, "plugins", "deleted")); err != nil {
		t.Fatal(err)
	}
	requireFilteredPetals(t, getPetals(), "kept")
	if stored := readStoredPetals(t); len(stored) != 1 || !stored["kept"].Enabled {
		t.Fatalf("stored petals = %+v", stored)
	}
}
