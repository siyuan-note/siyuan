// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMobileWorkspaceSelection(t *testing.T) {
	oldHome, oldWorkspace := HomeDir, WorkspaceDir
	t.Cleanup(func() { HomeDir, WorkspaceDir = oldHome, oldWorkspace })
	for _, container := range []string{ContainerAndroid, ContainerIOS, ContainerHarmony} {
		t.Run(container, func(t *testing.T) {
			base := filepath.Join(t.TempDir(), "Documents")
			HomeDir = filepath.Join(base, "home")
			first, second := filepath.Join(base, "分组", "第一个"), filepath.Join(base, "第一个")
			WorkspaceDir = first
			for _, dir := range []string{filepath.Join(HomeDir, ".config", "siyuan"), first, second} {
				if err := os.MkdirAll(dir, 0755); err != nil {
					t.Fatal(err)
				}
			}
			check := func(want string) {
				t.Helper()
				if got := MobileWorkspaceChoices(container, base); got != want {
					t.Fatalf("got %s want %s", got, want)
				}
			}
			check("[]")
			registered := first
			if container == ContainerIOS {
				registered = "/old/container/Documents/分组/第一个"
			}
			if err := WriteWorkspacePaths([]string{registered, second, HomeDir, base, filepath.Join(base, "missing"), second}); err != nil {
				t.Fatal(err)
			}
			check("[]")
			// 旧版只保存开关和一次性切换目标。没有使用记录时不能把新建目录标记为上次使用。
			if err := os.WriteFile(filepath.Join(HomeDir, ".config", "siyuan", "workspace-selection.json"), []byte(`{"enabled":true}`), 0600); err != nil {
				t.Fatal(err)
			}
			check(`[{"name":"第一个","recent":false},{"name":"分组/第一个","recent":false}]`)
			if err := SetMobileWorkspaceSelection(true); err != nil {
				t.Fatal(err)
			}
			check(`[{"name":"分组/第一个","recent":true},{"name":"第一个","recent":false}]`)
			// 新建未打开的空间后，即使没有正常退出，也仍然标记实际打开的工作空间。
			created := filepath.Join(base, "新建 + 2")
			if err := os.Mkdir(created, 0755); err != nil {
				t.Fatal(err)
			}
			if err := WriteWorkspacePaths([]string{registered, second, created}); err != nil {
				t.Fatal(err)
			}
			check(`[{"name":"分组/第一个","recent":true},{"name":"新建 + 2","recent":false},{"name":"第一个","recent":false}]`)
			for _, name := range []string{"", "home", "..", first, "../第一个", "分组/../第一个", "分组", "missing"} {
				if ChooseMobileWorkspace(container, base, name) {
					t.Fatal(name)
				}
			}
			if !ChooseMobileWorkspace(container, base, "分组/第一个") {
				t.Fatal("choose failed")
			}
			paths, err := readWorkspacePaths(container, HomeDir)
			if err != nil || len(paths) != 3 || paths[2] != first {
				t.Fatalf("wrong workspace %v: %v", paths, err)
			}
			if err := RememberMobileWorkspaceSwitch(second); err != nil {
				t.Fatal(err)
			}
			// 同名但路径不同，不能消费另一个工作空间的一次性切换。
			check(`[{"name":"分组/第一个","recent":true},{"name":"新建 + 2","recent":false},{"name":"第一个","recent":false}]`)
			if err := RememberMobileWorkspaceSwitch(first); err != nil {
				t.Fatal(err)
			}
			check("[]")
			updateMobileWorkspaceUse(false)
			check(`[{"name":"分组/第一个","recent":true},{"name":"新建 + 2","recent":false},{"name":"第一个","recent":false}]`)
			if !ChooseMobileWorkspace(container, base, "第一个") {
				t.Fatal("choose sibling failed")
			}
			WorkspaceDir = second
			if err := RememberMobileWorkspaceSwitch(second); err != nil {
				t.Fatal(err)
			}
			check("[]")
			// 目录选定后初始化中断，切换标记已消费，但上次成功启动的工作空间不变。
			updateMobileWorkspaceUse(false)
			check(`[{"name":"分组/第一个","recent":true},{"name":"第一个","recent":false},{"name":"新建 + 2","recent":false}]`)
			updateMobileWorkspaceUse(true)
			check(`[{"name":"第一个","recent":true},{"name":"分组/第一个","recent":false},{"name":"新建 + 2","recent":false}]`)
			if err := os.Remove(second); err != nil {
				t.Fatal(err)
			}
			if ChooseMobileWorkspace(container, base, "第一个") {
				t.Fatal("accepted removed workspace")
			}
			check(`[{"name":"分组/第一个","recent":false},{"name":"新建 + 2","recent":false}]`)
			if err := SetMobileWorkspaceSelection(false); err != nil {
				t.Fatal(err)
			}
			check("[]")
			if err := os.WriteFile(filepath.Join(HomeDir, ".config", "siyuan", "workspace-selection.json"), []byte("{"), 0600); err != nil {
				t.Fatal(err)
			}
			check("[]")
			if _, err := MobileWorkspaceSelectionEnabled(); err == nil {
				t.Fatal("missing settings error")
			}
		})
	}
}

func TestMobileWorkspaceNameRejectsInvalidAncestors(t *testing.T) {
	root := t.TempDir()
	base := filepath.Join(root, "workspaces")
	for _, path := range []string{filepath.Join(base, "home", "notes"), filepath.Join(root, "other", "notes")} {
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatal(err)
		}
		if mobileWorkspaceName(base, path) != "" {
			t.Fatalf("accepted %q", path)
		}
	}
	link := filepath.Join(base, "linked")
	if err := os.Symlink(filepath.Join(root, "other"), link); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	for _, path := range []string{link, filepath.Join(link, "notes")} {
		if mobileWorkspaceName(base, path) != "" {
			t.Fatalf("accepted %q", path)
		}
	}
}

func TestMobileWorkspaceNesting(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "home")
	parent := filepath.Join(base, "A")
	child := filepath.Join(parent, "B")
	sibling := filepath.Join(base, "AA", "B")
	for _, dir := range []string{filepath.Join(home, ".config", "siyuan"), child, sibling} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	if err := saveMobileSelection(home, mobileWorkspaceSelection{Enabled: true, Next: "A/B"}); err != nil {
		t.Fatal(err)
	}
	check := func(paths []string, want string) {
		t.Helper()
		if err := writeWorkspacePaths(home, paths); err != nil {
			t.Fatal(err)
		}
		if got := MobileWorkspaceChoices(ContainerAndroid, base); got != want {
			t.Fatalf("unexpected choices %s, want %s", got, want)
		}
		if ChooseMobileWorkspace(ContainerAndroid, base, "A/B") {
			t.Fatal("accepted a nested workspace")
		}
		if got := mobileBootWorkspace(base, paths); got != sibling {
			t.Fatalf("automatic boot chose %q", got)
		}
	}
	check([]string{parent, sibling, child}, `[{"name":"AA/B","recent":false}]`)
	if err := os.Mkdir(filepath.Join(parent, "conf"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(parent, "conf", "conf.json"), []byte(`{"kernelVersion":"3.9.0"}`), 0600); err != nil {
		t.Fatal(err)
	}
	check([]string{sibling, child}, `[{"name":"AA/B","recent":false}]`)
	check([]string{parent, sibling, child}, `[{"name":"AA/B","recent":false},{"name":"A","recent":false}]`)
}
