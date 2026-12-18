// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestInstallAppearanceResources(t *testing.T) {
	source, target := t.TempDir(), t.TempDir()
	cachePath := filepath.Join(t.TempDir(), "verified.json")
	dir := filepath.Join(source, "fonts")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	original := bytes.Repeat([]byte("font"), 32769)
	name := filepath.Join(dir, "builtin.ttf")
	dest := filepath.Join(target, "fonts", "builtin.ttf")
	write := func(path string, content []byte) {
		t.Helper()
		if err := os.WriteFile(path, content, 0644); err != nil {
			t.Fatal(err)
		}
	}
	custom := filepath.Join(target, "custom")
	write(custom, []byte("custom"))
	write(name, original)
	write(filepath.Join(source, "empty"), nil)
	install := func(want int) appearanceInstallStats {
		t.Helper()
		stats, err := installAppearanceResources(source, target, cachePath)
		if err != nil || stats.copied != want {
			t.Fatalf("copied %d, want %d: %v", stats.copied, want, err)
		}
		if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(got, original) {
			t.Fatalf("builtin mismatch: %v", err)
		}
		if got, err := os.ReadFile(custom); err != nil || string(got) != "custom" {
			t.Fatalf("custom changed: %v", err)
		}
		return stats
	}
	install(2)
	install(0)
	// 安装包只改变时间戳时，无需重写相同的文件。
	old := time.Unix(1000000000, 0)
	if err := os.Chtimes(dest, old, old); err != nil {
		t.Fatal(err)
	}
	if stats := install(0); stats.compared != 2 {
		t.Fatalf("retimed file was not checked: %+v", stats)
	}
	stamp, err := os.Stat(dest)
	if err != nil {
		t.Fatal(err)
	}
	if !stamp.ModTime().Equal(old) {
		t.Fatal("unchanged target was rewritten")
	}
	// 恢复修改时间和保持长度都不能掩盖任意一端的内容变化。
	install(0)
	changed := bytes.Clone(original)
	changed[len(changed)-1]++
	write(dest, changed)
	if err := os.Chtimes(dest, stamp.ModTime(), stamp.ModTime()); err != nil {
		t.Fatal(err)
	}
	install(1)
	install(0)
	stamp, err = os.Stat(name)
	if err != nil {
		t.Fatal(err)
	}
	original = changed
	write(name, original)
	if err := os.Chtimes(name, stamp.ModTime(), stamp.ModTime()); err != nil {
		t.Fatal(err)
	}
	install(1)
	install(0)
	write(cachePath, []byte(`{"fonts":`))
	if stats := install(0); stats.compared != 2 {
		t.Fatalf("invalid cache was used: %+v", stats)
	}
	if err := os.Chmod(dest, 0444); err != nil {
		t.Fatal(err)
	}
	if stats := install(0); stats.chmod != 1 {
		t.Fatalf("permissions were not repaired: %+v", stats)
	}
	if info, err := os.Stat(dest); err != nil || info.Mode().Perm()&0200 == 0 {
		t.Fatalf("repaired target is not writable: %v", err)
	}
	if err := os.Remove(dest); err != nil {
		t.Fatal(err)
	}
	install(1)
	install(0)
	cachePath = t.TempDir()
	install(0)
}
