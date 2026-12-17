// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestInstallAppearanceResources(t *testing.T) {
	source, target := t.TempDir(), t.TempDir()
	dir := filepath.Join(source, "fonts")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	original := bytes.Repeat([]byte("font"), 32769)
	name := filepath.Join(dir, "builtin")
	dest := filepath.Join(target, "fonts", "builtin")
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
	install := func(want int) {
		t.Helper()
		copied, err := installAppearanceResources(source, target)
		if err != nil || copied != want {
			t.Fatalf("copied %d, want %d: %v", copied, want, err)
		}
		if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(got, original) {
			t.Fatalf("builtin mismatch: %v", err)
		}
		if got, err := os.ReadFile(custom); err != nil || string(got) != "custom" {
			t.Fatalf("custom changed: %v", err)
		}
	}
	install(2)
	install(0)
	stamp, err := os.Stat(dest)
	if err != nil {
		t.Fatal(err)
	}
	changed := bytes.Clone(original)
	changed[len(changed)-1]++
	write(dest, changed)
	if err := os.Chtimes(dest, stamp.ModTime(), stamp.ModTime()); err != nil {
		t.Fatal(err)
	}
	install(1)
	if err := os.Chmod(dest, 0444); err != nil {
		t.Fatal(err)
	}
	install(1)
	if err := os.Remove(dest); err != nil {
		t.Fatal(err)
	}
	install(1)
	install(0)
}
