// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/gofrs/flock"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 只匹配旧版 data/storage 直属的本机文件，插件和笔记本中的同名文件仍是用户数据。
func isLegacyLocalState(name string) bool {
	switch name {
	case "local.json", "recent-doc.json", "ref-used.json", "view-state.json":
		return true
	}
	return strings.HasPrefix(name, "view-state-corrupted-") && strings.HasSuffix(name, ".json")
}

// 只读打开旧工作空间或上次迁移失败时，仍可读取未迁移的原件。写入始终使用新路径。
func readLocalStateFile(name string) (data []byte, path string, err error) {
	path = filepath.Join(util.LocalDir, name)
	if util.IsSymlinkPath(util.LocalDir) || util.IsSymlinkPath(path) {
		return nil, path, fmt.Errorf("unexpected local state link: %s", path)
	}
	data, err = filelock.ReadFile(path)
	if !os.IsNotExist(err) {
		return
	}
	legacy := filepath.Join(util.DataDir, "storage", name)
	if info, statErr := os.Lstat(legacy); statErr == nil && info.Mode().IsRegular() && !util.IsSymlinkPath(filepath.Dir(legacy)) {
		data, err = filelock.ReadFile(legacy)
		path = legacy
	}
	return
}

func writeLocalStateFile(name string, data []byte) error {
	path := filepath.Join(util.LocalDir, name)
	if util.IsSymlinkPath(util.LocalDir) || util.IsSymlinkPath(path) {
		return fmt.Errorf("unexpected local state link: %s", path)
	}
	if err := os.MkdirAll(util.LocalDir, 0700); err != nil {
		return err
	}
	return filelock.WriteFile(path, data)
}

func legacyLocalStateFiles(root string) ([]string, error) {
	dir := filepath.Join(root, "storage")
	if util.IsSymlinkPath(dir) {
		return nil, fmt.Errorf("unexpected storage link: %s", dir)
	}
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var files []string
	for _, entry := range entries {
		if entry.IsDir() || !isLegacyLocalState(entry.Name()) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		info, err := os.Lstat(path)
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() {
			return nil, fmt.Errorf("expected regular local state file: %s", path)
		}
		files = append(files, path)
	}
	return files, nil
}

// 每批归档独立保存，保留原文件名和字节，包括无法解析的损坏备份。
func newLocalStateBackup() (string, error) {
	dir := filepath.Join(util.LocalDir, "backup")
	if util.IsSymlinkPath(util.LocalDir) || util.IsSymlinkPath(dir) {
		return "", fmt.Errorf("unexpected local backup link: %s", dir)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	return os.MkdirTemp(dir, util.CurrentTimeSecondsStr()+"-")
}

// 每次启动检查旧路径，兼容降级后重新生成的文件。
func migrateLocalState() error {
	if util.ReadOnly {
		return nil
	}
	// 离线 CLI 等入口没有长期持有工作空间锁，迁移期间与其他内核互斥。
	if util.WorkspaceLock == nil && util.WorkspaceDir != "" {
		lock := flock.New(filepath.Join(util.WorkspaceDir, ".lock"))
		locked, err := lock.TryLock()
		if err != nil {
			return err
		}
		if !locked {
			return errors.New("workspace in use")
		}
		defer lock.Unlock()
	}
	files, err := legacyLocalStateFiles(util.DataDir)
	if err != nil {
		return err
	}
	var failures error
	for _, source := range files {
		if err := moveLocalStateFile(source); err != nil {
			failures = errors.Join(failures, err)
		}
	}
	return failures
}

func moveLocalStateFile(source string) error {
	name := filepath.Base(source)
	target := filepath.Join(util.LocalDir, name)
	if util.IsSymlinkPath(util.LocalDir) {
		return fmt.Errorf("unexpected local state link: %s", util.LocalDir)
	}
	original, err := dataImportFingerprint(source)
	if err != nil {
		return err
	}
	if info, statErr := os.Lstat(target); statErr == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("invalid local state target: %s", target)
		}
		current, err := dataImportFingerprint(target)
		if err != nil {
			return err
		}
		if current == original {
			return os.Remove(source)
		}
		backup, err := newLocalStateBackup()
		if err != nil {
			return err
		}
		target = filepath.Join(backup, name)
		logging.LogWarnf("local state conflict, keeping current file and archiving [%s] to [%s]", source, target)
	} else if !os.IsNotExist(statErr) {
		return statErr
	}
	// data 可能单独挂载。先在目标目录刷盘并原子安装，核对副本后才删除旧文件。
	if err = copyDataImportFile(source, target); err != nil {
		return err
	}
	copied, err := dataImportFingerprint(target)
	if err != nil {
		return err
	}
	current, err := dataImportFingerprint(source)
	if err != nil {
		return err
	}
	if copied != original || current != original {
		return fmt.Errorf("local state contents changed during migration: %s", source)
	}
	return os.Remove(source)
}

// 仅在解压或安装副本中移除旧状态，保留原压缩包和当前工作空间的本机状态。
func archiveImportedLocalState(root string) (string, error) {
	files, err := legacyLocalStateFiles(root)
	if err != nil || len(files) == 0 {
		return "", err
	}
	backup, err := newLocalStateBackup()
	if err != nil {
		return "", err
	}
	for _, file := range files {
		if err = copyDataImportFile(file, filepath.Join(backup, filepath.Base(file))); err == nil {
			err = os.Remove(file)
		}
		if err != nil {
			return "", errors.Join(err, os.RemoveAll(backup))
		}
	}
	return backup, nil
}
