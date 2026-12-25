// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/internal/testutil"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestWatchThemesJunctionTargetRebuilt(t *testing.T) {
	prepareAppearanceSetting(t)
	target := t.TempDir()
	testutil.Junction(t, filepath.Join(util.ThemesPath, "linked"), target)
	model.Conf.Appearance.Load().ThemeLight = "linked"
	check := testThemeChanges(t, "linked")
	writeThemeFile(t, target, "theme.css")
	check(true)
	if err := os.RemoveAll(target); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(target, 0755); err != nil {
		t.Fatal(err)
	}
	writeThemeFile(t, target, "theme.css")
	check(true)
	writeThemeFile(t, target, "theme.css")
	check(true)
}
