// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !darwin

package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func testThemeChanges(t *testing.T, name string) func(bool) {
	t.Helper()
	connection, push := appearanceSettingTestConnection(t)
	model.WatchThemes()
	t.Cleanup(model.CloseWatchThemes)
	return func(want bool) {
		t.Helper()
		if err := connection.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
			t.Fatal(err)
		}
		barrier := func() {
			if err := push.Broadcast([]byte(`{"cmd":"theme-barrier"}`)); err != nil {
				t.Fatal(err)
			}
		}
		if !want {
			time.Sleep(250 * time.Millisecond)
			barrier()
		}
		count := 0
		for {
			var event struct {
				Cmd  string
				Data struct{ Theme string }
			}
			if err := connection.ReadJSON(&event); err != nil {
				t.Fatal(err)
			}
			switch event.Cmd {
			case "refreshtheme":
				if !want || !strings.HasPrefix(event.Data.Theme, "/appearance/themes/"+name+"/theme.css?") {
					t.Fatalf("unexpected theme refresh %q", event.Data.Theme)
				}
				count++
				if count == 1 {
					time.Sleep(200 * time.Millisecond)
					barrier()
				}
			case "theme-barrier":
				if want && count != 1 {
					t.Fatalf("expected one refresh, got %d", count)
				}
				return
			}
		}
	}
}

func writeThemeFile(t *testing.T, dir, name string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte("/* update */"), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestWatchThemesCSSBurst(t *testing.T) {
	prepareAppearanceSetting(t)
	util.Mode = "dev"
	dir := util.AppearancePackagePath("themes", "daylight")
	nested := filepath.Join(dir, "nested")
	if err := os.MkdirAll(nested, 0755); err != nil {
		t.Fatal(err)
	}
	check := testThemeChanges(t, "daylight")
	writeThemeFile(t, dir, "theme.css")
	writeThemeFile(t, dir, "theme.css")
	writeThemeFile(t, dir, "theme.json")
	check(true)
	writeThemeFile(t, dir, "theme.json")
	writeThemeFile(t, dir, "theme.css")
	check(true)
	writeThemeFile(t, dir, "theme.json")
	writeThemeFile(t, dir, "other-theme.css")
	writeThemeFile(t, nested, "theme.css")
	writeThemeFile(t, util.AppearancePackagePath("themes", "midnight"), "theme.css")
	check(false)
	appearance := *model.Conf.LoadAppearance()
	appearance.Mode = 1
	model.Conf.Appearance.Store(&appearance)
	model.WatchThemes()
	writeThemeFile(t, dir, "theme.css")
	check(false)
}

func TestWatchThemesDirectoryReplacement(t *testing.T) {
	prepareAppearanceSetting(t)
	util.Mode = "dev"
	dir := util.AppearancePackagePath("themes", "daylight")
	check := testThemeChanges(t, "daylight")
	old := dir + ".old"
	if err := os.Rename(dir, old); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	writeThemeFile(t, dir, "theme.css")
	check(true)
	writeThemeFile(t, dir, "theme.css")
	check(true)
	writeThemeFile(t, old, "theme.css")
	check(false)
}
