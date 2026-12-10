// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/internal/testutil"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestJunctionWorkspaceTemplatesAndAppearanceExport(t *testing.T) {
	for _, atWorkspace := range []bool{false, true} {
		t.Run(map[bool]string{false: "ancestor", true: "workspace"}[atWorkspace], func(t *testing.T) {
			alias, _ := testutil.JunctionWorkspace(t, t.TempDir(), atWorkspace)
			previousData, previousAppearance, previousThemes, previousIcons, previousMode :=
				util.DataDir, util.AppearancePath, util.ThemesPath, util.IconsPath, util.Mode
			previousConf := util.ConfDir
			util.DataDir, util.AppearancePath = filepath.Join(alias, "data"), filepath.Join(alias, "conf", "appearance")
			util.ConfDir = filepath.Join(alias, "conf")
			util.ThemesPath, util.IconsPath, util.Mode = filepath.Join(util.DataDir, "themes"), filepath.Join(util.DataDir, "icons"), "prod"
			t.Cleanup(func() {
				util.DataDir, util.AppearancePath, util.ThemesPath, util.IconsPath, util.Mode =
					previousData, previousAppearance, previousThemes, previousIcons, previousMode
				util.ConfDir = previousConf
			})
			root := filepath.Join(util.DataDir, "templates", "package", "root.md")
			writeAppearanceTestFile(t, root, "root template")
			writeAppearanceTestFile(t, filepath.Join(filepath.Dir(root), "children", "child.md"), "child template")
			resolvedRoot, err := resolveDocContentTemplatePath("package/root.md")
			if err != nil {
				t.Fatalf("content template below junction: %v", err)
			}
			resolvedChild, err := resolveTemplatePackageFile(root, "children/child.md")
			if err != nil {
				t.Fatalf("child template below junction: %v", err)
			}
			_, aliasSource, err := ReadTemplateHTTPFile(root)
			if err != nil {
				t.Fatalf("read content template by workspace path: %v", err)
			}
			data, source, err := ReadTemplateHTTPFile(resolvedRoot)
			if err != nil || string(data) != "root template" || source.ID != aliasSource.ID || source.Version != aliasSource.Version {
				t.Errorf("read content template by resolved path: %q, %v, %v", data, source, err)
			}
			if data, _, err = ReadTemplateHTTPFile(resolvedChild); err != nil || string(data) != "child template" {
				t.Errorf("read child template by resolved path: %q, %v", data, err)
			}
			outside := t.TempDir()
			writeAppearanceTestFile(t, filepath.Join(outside, "child.md"), "outside")
			testutil.Junction(t, filepath.Join(filepath.Dir(root), "escape"), outside)
			if _, err := resolveDocContentTemplatePath("package/escape/child.md"); err == nil {
				t.Error("content template escaped templates root")
			}
			if _, err := resolveTemplatePackageFile(root, "escape/child.md"); err == nil {
				t.Error("child template escaped package root")
			}
			for _, relative := range []string{"themes/daylight/theme.css", "themes/midnight/theme.css", "icons/litheness/icon.js",
				"fonts/Noto-COLRv1-2.051/Noto-COLRv1.woff2", "fonts/Noto-COLRv1-2.051/LICENSE"} {
				writeAppearanceTestFile(t, filepath.Join(util.AppearancePath, filepath.FromSlash(relative)), "built-in resource")
			}
			writeAppearanceTestFile(t, filepath.Join(util.ThemesPath, "custom", "theme.css"), "custom theme")
			writeAppearanceTestFile(t, filepath.Join(util.IconsPath, "custom", "icon.js"), "custom icons")
			export := t.TempDir()
			if err := copyExportAppearance(export, "custom", "custom"); err != nil {
				t.Errorf("export appearance below junction: %v", err)
			} else if data, err := os.ReadFile(filepath.Join(export, "appearance", "themes", "custom", "theme.css")); err != nil || string(data) != "custom theme" {
				t.Errorf("exported custom theme: %q, %v", data, err)
			}
		})
	}
}
