// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestAppearanceReuseOnNTFS(t *testing.T) {
	root := t.TempDir()
	drive, err := windows.UTF16PtrFromString(filepath.VolumeName(root) + "\\")
	if err != nil {
		t.Fatal(err)
	}
	var fs [16]uint16
	if windows.GetVolumeInformation(drive, nil, 0, nil, nil, nil, &fs[0], uint32(len(fs))) != nil || windows.UTF16ToString(fs[:]) != "NTFS" {
		t.Skip("requires NTFS")
	}
	source, target := filepath.Join(root, "source"), filepath.Join(root, "target")
	if err := os.Mkdir(source, 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"cover.webp", "font.ttf", "font.woff2", "icon.js", "theme.css", "en.json"} {
		if err := os.WriteFile(filepath.Join(source, name), []byte(name), 0644); err != nil {
			t.Fatal(err)
		}
	}
	for _, want := range []appearanceInstallStats{{copied: 6}, {compared: 6}, {compared: 3, reused: 3}} {
		got, err := installAppearanceResources(source, target, filepath.Join(root, "verified.json"))
		if err != nil || got != want {
			t.Fatalf("got %+v, want %+v: %v", got, want, err)
		}
	}
}
