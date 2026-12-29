// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/bazaar"
	"github.com/siyuan-note/siyuan/kernel/internal/testutil"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 加载插件列表时，正在被删除的插件文件会读取失败，只影响该插件或该文件，不能结束内核进程。
func TestLoadPetalsToleratesUnreadableFiles(t *testing.T) {
	install := setupPetalFilterTest(t)
	install("alpha", true, nil)
	install("beta", true, nil)
	pluginDir := filepath.Join(util.DataDir, "plugins", "alpha")

	for _, item := range []struct {
		file        string
		names       []string // 前端加载到的插件
		kernelNames []string // 内核加载到的插件
		missing     func(petal *Petal) bool
	}{
		{"plugin.json", []string{"beta"}, []string{"beta"}, nil},
		// 内核只检查 index.js 是否存在，不读取它。
		{"index.js", []string{"alpha", "beta"}, []string{"alpha", "beta"}, func(petal *Petal) bool { return petal.JS == "" }},
		{"kernel.js", []string{"alpha", "beta"}, []string{"beta"}, func(petal *Petal) bool {
			return petal.JS != "" && petal.Kernel.JS == "" && !petal.Kernel.Existed
		}},
		{"index.css", []string{"alpha", "beta"}, []string{"alpha", "beta"}, func(petal *Petal) bool {
			return petal.JS != "" && petal.CSS == ""
		}},
		{"i18n/en.json", []string{"alpha", "beta"}, []string{"alpha", "beta"}, func(petal *Petal) bool {
			return petal.JS != "" && len(petal.I18n) == 0
		}},
	} {
		t.Run(item.file, func(t *testing.T) {
			release := testutil.DenyFileSharing(t, filepath.Join(pluginDir, filepath.FromSlash(item.file)))
			petals := LoadPetals("desktop", false, nil)
			requireFilteredPetals(t, petals, item.names...)
			if item.missing != nil && !item.missing(getPetalByName("alpha", petals)) {
				t.Fatalf("unexpected content: %+v", getPetalByName("alpha", petals))
			}
			requireFilteredPetals(t, LoadKernelPetals(), item.kernelNames...)
			// 重新加载内核插件时，它需要的文件无法读取则保持现状。
			if petal, err := LoadKernelPetal("alpha"); (err != nil) != (item.file != "index.js" && item.file != "index.css") {
				t.Fatalf("kernel plugin = %+v, err = %v", petal, err)
			}
			release()

			petals = LoadPetals("desktop", false, nil)
			requireFilteredPetals(t, petals, "alpha", "beta")
			if alpha := getPetalByName("alpha", petals); alpha.JS == "" || alpha.Kernel.JS == "" || alpha.CSS == "" || len(alpha.I18n) == 0 {
				t.Fatalf("plugin was not loaded completely after release: %+v", alpha)
			}
		})
	}
}

// 集市的已安装列表将清单无法读取的插件显示为无效，不能结束内核进程。
func TestGetInstalledPackagesToleratesUnreadableManifest(t *testing.T) {
	install := setupPetalFilterTest(t)
	install("alpha", true, nil)
	install("beta", true, nil)

	bazaar.InvalidateInstalledPackageCaches("plugins", "alpha")
	testutil.DenyFileSharing(t, filepath.Join(util.DataDir, "plugins", "alpha", "plugin.json"))
	reasons := map[string]string{}
	for _, pkg := range GetInstalledPackages("plugins", "desktop", "") {
		reasons[pkg.Name] = pkg.InvalidReason
	}
	if len(reasons) != 2 || reasons["alpha"] != bazaar.PackageInvalidReasonInvalidManifest || reasons["beta"] != "" {
		t.Fatalf("unexpected installed packages: %v", reasons)
	}
}

// 扫描启动页外观时跳过清单无法读取的外观，不能结束内核进程。
func TestGetBootAppearancesToleratesUnreadableManifest(t *testing.T) {
	setupBootAppearanceTestDirs(t)
	for _, provider := range []string{"provider-one", "provider-two"} {
		writeBootAppearanceTestPlugin(t, provider, "sunrise", `{
			"schemaVersion": 1,
			"id": "sunrise",
			"displayName": {"default": "Sunrise"},
			"layers": [{"id": "background", "type": "image", "src": "assets/background.png"}]
		}`)
	}
	release := testutil.DenyFileSharing(t, filepath.Join(util.DataDir, "plugins", "provider-one", bootAppearanceDirName, "sunrise",
		bootAppearanceManifestName))
	if appearances := GetBootAppearances(); len(appearances) != 1 || appearances[0].Provider != "provider-two" {
		t.Fatalf("unexpected boot appearances: %+v", appearances)
	}
	release()
	if appearances := GetBootAppearances(); len(appearances) != 2 {
		t.Fatalf("unexpected boot appearances after release: %+v", appearances)
	}
}
