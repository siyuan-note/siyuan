// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
)

// 工作空间选定之前就要读取该设置，不能依赖工作空间内的 conf.json。
type mobileWorkspaceSelection struct {
	Enabled bool   `json:"enabled"`
	Next    string `json:"next,omitempty"`
	Last    string `json:"last,omitempty"`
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
	setting := mobileWorkspaceSelection{Enabled: enabled}
	if enabled {
		setting.Last = mobileWorkspaceName(filepath.Dir(HomeDir), WorkspaceDir)
	}
	return saveMobileSelection(HomeDir, setting)
}

// 在应用内明确切换时只跳过下一次选择。仅当目标仍是最近使用的工作空间时生效。
func RememberMobileWorkspaceSwitch(target string) error {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	setting, err := readMobileSelection(HomeDir)
	if err != nil || !setting.Enabled {
		return err
	}
	setting.Next = mobileWorkspaceName(filepath.Dir(HomeDir), target)
	return saveMobileSelection(HomeDir, setting)
}

// 手动切换只跳过一次选择，即使初始化失败也要清掉。仅在内核就绪后才更新上次使用记录。
func updateMobileWorkspaceUse(booted bool) {
	mobileSelectionLock.Lock()
	defer mobileSelectionLock.Unlock()
	setting, err := readMobileSelection(HomeDir)
	if err != nil || !setting.Enabled {
		return
	}
	previous := setting
	if booted {
		setting.Last = mobileWorkspaceName(filepath.Dir(HomeDir), WorkspaceDir)
	} else {
		setting.Next = ""
	}
	if setting == previous {
		return
	}
	if err = saveMobileSelection(HomeDir, setting); err != nil {
		logging.LogWarnf("record mobile workspace use failed: %s", err)
	}
}

type mobileWorkspaceChoice struct {
	Name   string `json:"name"`
	Recent bool   `json:"recent"`
}

// 使用相对路径区分不同分组下的同名工作空间。逐层检查，排除保留目录和经过符号链接的路径。
func mobileWorkspaceName(base, path string) string {
	rel, err := filepath.Rel(base, path)
	if err != nil || rel == "." || !filepath.IsLocal(rel) {
		return ""
	}
	name := filepath.ToSlash(rel)
	root, _, _ := strings.Cut(name, "/")
	if strings.EqualFold(root, "home") {
		return ""
	}
	for _, part := range strings.Split(name, "/") {
		base = filepath.Join(base, part)
		info, err := os.Lstat(base)
		if err != nil || !info.IsDir() {
			return ""
		}
	}
	return name
}

// 普通分组允许多级路径，已登记但尚未初始化的工作空间同样不能用作分组。
func selectableMobileWorkspace(base, path string, paths []string) string {
	name := mobileWorkspaceName(base, path)
	if name == "" || WorkspaceAncestor(path, paths, base) != "" {
		return ""
	}
	if ContainsWorkspace(path, paths) && !IsWorkspaceDir(path) {
		return ""
	}
	return name
}

// 只读探测，不初始化全局路径，不在用户做出选择前启动数据库或同步。
func MobileWorkspaceChoices(container, base string) string {
	home := filepath.Join(base, "home")
	setting, err := readMobileSelection(home)
	if err != nil || !setting.Enabled {
		return "[]"
	}
	paths, err := readWorkspacePaths(container, home)
	if err != nil {
		return "[]"
	}
	choices := make([]mobileWorkspaceChoice, 0, len(paths))
	for i := len(paths) - 1; i >= 0; i-- {
		name := selectableMobileWorkspace(base, paths[i], paths)
		if name == "" {
			continue
		}
		if i == len(paths)-1 && setting.Next == name {
			return "[]"
		}
		choice := mobileWorkspaceChoice{Name: name, Recent: name == setting.Last}
		choices = append(choices, choice)
		if choice.Recent {
			copy(choices[1:], choices[:len(choices)-1])
			choices[0] = choice
		}
	}
	data, _ := json.Marshal(choices)
	return string(data)
}

// 仅使用重新校验过的登记路径，避免按界面传来的字符串拼接路径。
func ChooseMobileWorkspace(container, base, name string) bool {
	if name == "" {
		return false
	}
	home := filepath.Join(base, "home")
	paths, err := readWorkspacePaths(container, home)
	if err != nil {
		return false
	}
	for _, target := range paths {
		if selectableMobileWorkspace(base, target, paths) == name {
			return writeWorkspacePaths(home, append(RemoveWorkspacePath(paths, target), target)) == nil
		}
	}
	return false
}

// ChooseDefaultMobileWorkspace 仅用于用户在选择失败后主动打开默认工作空间。
// 重新读取登记列表，避免等待期间恢复的其他工作空间被覆盖或代替默认工作空间启动。
func ChooseDefaultMobileWorkspace(container, base string) bool {
	if base == "" {
		return false
	}
	home := filepath.Join(base, "home")
	confDir := filepath.Join(home, ".config", "siyuan")
	var paths []string
	if _, err := os.Stat(filepath.Join(confDir, "workspace.json")); err == nil {
		paths, err = readWorkspacePaths(container, home)
		if err != nil {
			return false
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return false
	}

	target := filepath.Join(base, "siyuan")
	if err := os.Mkdir(target, 0755); err != nil && !errors.Is(err, os.ErrExist) {
		return false
	}
	if selectableMobileWorkspace(base, target, paths) == "" {
		return false
	}
	if err := os.MkdirAll(confDir, 0755); err != nil {
		return false
	}
	return writeWorkspacePaths(home, append(RemoveWorkspacePath(paths, target), target)) == nil
}
