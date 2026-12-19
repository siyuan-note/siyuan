// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
)

// 工作空间选定之前就要读取该设置，不能依赖工作空间内的 conf.json。
type mobileWorkspaceSelection struct {
	Enabled bool   `json:"enabled"`
	Next    string `json:"next,omitempty"`
}

var mobileSelectionLock sync.Mutex

func readMobileSelection(home string) (setting mobileWorkspaceSelection, err error) {
	data, err := os.ReadFile(filepath.Join(home, ".config", "siyuan", "workspace-selection.json"))
	if errors.Is(err, os.ErrNotExist) {
		return setting, nil
	}
	if err != nil {
		return
	}
	err = json.Unmarshal(data, &setting)
	return
}

func saveMobileSelection(home string, setting mobileWorkspaceSelection) error {
	data, err := json.Marshal(setting)
	if err != nil {
		return err
	}
	return filelock.WriteFile(filepath.Join(home, ".config", "siyuan", "workspace-selection.json"), data)
}

func MobileWorkspaceSelectionEnabled() (bool, error) {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	setting, err := readMobileSelection(HomeDir)
	return setting.Enabled, err
}

func SetMobileWorkspaceSelection(enabled bool) error {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	return saveMobileSelection(HomeDir, mobileWorkspaceSelection{Enabled: enabled})
}

// 在应用内明确切换时只跳过下一次选择。仅当目标仍是最近使用的工作空间时生效。
func RememberMobileWorkspaceSwitch(target string) error {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	setting, err := readMobileSelection(HomeDir)
	if err != nil || !setting.Enabled {
		return err
	}
	setting.Next = filepath.Base(target)
	return saveMobileSelection(HomeDir, setting)
}

func clearMobileWorkspaceSwitch() {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	if setting, err := readMobileSelection(HomeDir); err == nil && setting.Next != "" {
		setting.Next = ""
		if err = saveMobileSelection(HomeDir, setting); err != nil {
			logging.LogWarnf("clear mobile workspace switch failed: %s", err)
		}
	}
}

// 只展示已登记的本机工作空间。原生界面只传递目录名，不接受界面提供的任意路径。
func mobileWorkspaceNames(base string, paths []string) []string {
	names := make([]string, 0, len(paths))
	for i := len(paths) - 1; i >= 0; i-- {
		p := paths[i]
		if filepath.Dir(p) != filepath.Clean(base) || filepath.Base(p) == "home" {
			continue
		}
		info, err := os.Lstat(p)
		if err == nil && info.IsDir() {
			names = append(names, filepath.Base(p))
		}
	}
	return names
}

// 只读探测，不初始化全局路径，不在用户做出选择前启动数据库或同步。
func MobileWorkspaceChoices(container, base string) string {
	home := filepath.Join(base, "home")
	setting, err := readMobileSelection(home)
	if err != nil || !setting.Enabled {
		return "[]"
	}
	paths, err := readWorkspacePaths(container, home)
	if err != nil || len(paths) == 0 || setting.Next == filepath.Base(paths[len(paths)-1]) {
		return "[]"
	}
	names := mobileWorkspaceNames(base, paths)
	data, _ := json.Marshal(names)
	return string(data)
}

// 重新检查列表，防止选择期间目录被移走。沿用最近使用的工作空间排在末尾的存储格式。
func ChooseMobileWorkspace(container, base, name string) bool {
	home := filepath.Join(base, "home")
	paths, err := readWorkspacePaths(container, home)
	if err != nil || !slices.Contains(mobileWorkspaceNames(base, paths), name) {
		return false
	}
	target := filepath.Join(base, name)
	return writeWorkspacePaths(home, append(RemoveWorkspacePath(paths, target), target)) == nil
}
