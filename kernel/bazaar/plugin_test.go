// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package bazaar

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestParseInstalledPluginRejectsNameMismatch(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })

	pluginDir := filepath.Join(util.DataDir, "plugins", "plugin-sample")
	if err := os.MkdirAll(pluginDir, 0755); err != nil {
		t.Fatal(err)
	}
	manifestPath := filepath.Join(pluginDir, "plugin.json")
	if err := os.WriteFile(manifestPath, []byte(`{"name":"other","version":"1.0.0"}`), 0644); err != nil {
		t.Fatal(err)
	}
	if found, _, _, _, _, _, _ := ParseInstalledPlugin("plugin-sample", ""); found {
		t.Fatal("expected a plugin with a mismatched name to be rejected")
	}

	if err := os.WriteFile(manifestPath, []byte(`{"name":"plugin-sample","version":"1.0.0"}`), 0644); err != nil {
		t.Fatal(err)
	}
	if found, version, _, _, _, _, _ := ParseInstalledPlugin("plugin-sample", ""); !found || version != "1.0.0" {
		t.Fatalf("expected matching plugin to be found, found=%v version=%q", found, version)
	}
}

func TestParseInstalledPluginInUsesListedDirs(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })
	if dirs := ListInstalledPluginDirs(); len(dirs) != 0 {
		t.Fatalf("dirs without a plugins folder = %v", dirs)
	}

	pluginsDir := filepath.Join(util.DataDir, "plugins")
	for dir, name := range map[string]string{"alpha": "alpha", "beta": "beta", "gamma": "Gamma"} {
		if err := os.MkdirAll(filepath.Join(pluginsDir, dir), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pluginsDir, dir, "plugin.json"), []byte(`{"name":"`+name+`","version":"1.0.0"}`), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(pluginsDir, "file"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	dirs := ListInstalledPluginDirs()
	if len(dirs) != 3 {
		t.Fatalf("dirs = %v", dirs)
	}
	// 只接受与目录名完全相同的名称，包括不区分大小写的文件系统。
	for name, want := range map[string]bool{"alpha": true, "beta": true, "Alpha": false, "gamma": false, "Gamma": false, "file": false, "": false, "../plugins/alpha": false} {
		if found, _, _, _, _, _, _ := ParseInstalledPluginIn(dirs, name, ""); found != want {
			t.Errorf("found %q = %t, want %t", name, found, want)
		}
	}
}
