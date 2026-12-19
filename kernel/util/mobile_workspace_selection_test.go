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
	oldHome := HomeDir
	t.Cleanup(func() { HomeDir = oldHome })
	for _, container := range []string{ContainerAndroid, ContainerIOS, ContainerHarmony} {
		t.Run(container, func(t *testing.T) {
			base := filepath.Join(t.TempDir(), "Documents")
			HomeDir = filepath.Join(base, "home")
			first, second := filepath.Join(base, "第一个"), filepath.Join(base, "A + 2")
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
				registered = "/old/container/Documents/第一个"
			}
			if err := WriteWorkspacePaths([]string{registered, second, HomeDir, base, filepath.Join(base, "missing"), second}); err != nil {
				t.Fatal(err)
			}
			check("[]")
			if err := SetMobileWorkspaceSelection(true); err != nil {
				t.Fatal(err)
			}
			check(`["A + 2","第一个"]`)
			for _, name := range []string{"", "home", "..", first, "../A + 2", "missing"} {
				if ChooseMobileWorkspace(container, base, name) {
					t.Fatal(name)
				}
			}
			if !ChooseMobileWorkspace(container, base, "第一个") {
				t.Fatal("choose failed")
			}
			check(`["第一个","A + 2"]`)
			if err := RememberMobileWorkspaceSwitch(first); err != nil {
				t.Fatal(err)
			}
			check("[]")
			clearMobileWorkspaceSwitch()
			check(`["第一个","A + 2"]`)
			if err := os.Remove(second); err != nil {
				t.Fatal(err)
			}
			if ChooseMobileWorkspace(container, base, "A + 2") {
				t.Fatal("accepted removed workspace")
			}
			check(`["第一个"]`)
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
