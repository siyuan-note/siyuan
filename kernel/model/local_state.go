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

// 旧版状态只位于 data/storage 直属目录。损坏备份保留原有的标识部分。
func legacyLocalStateName(name string) string {
	lower := strings.ToLower(name)
	switch lower {
	case "local.json", "recent-doc.json", "ref-used.json", "view-state.json":
		return lower
	}
	const prefix, suffix = "view-state-corrupted-", ".json"
	if strings.HasPrefix(lower, prefix) && strings.HasSuffix(lower, suffix) {
		return prefix + name[len(prefix):len(name)-len(suffix)] + suffix
	}
	return ""
}

// 大小写不同的路径必须指向同一个文件，避免迁移或排除区分大小写的卷上的独立用户文件。
func matchesLegacyLocalState(root, dir, name string) (bool, error) {
	if !strings.EqualFold(dir, "storage") {
		return false, nil
	}
	canonical := legacyLocalStateName(name)
	if canonical == "" {
		return false, nil
	}
	if dir == "storage" && name == canonical {
		return true, nil
	}
	expected, err := os.Lstat(filepath.Join(root, "storage", canonical))
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	actual, err := os.Lstat(filepath.Join(root, dir, name))
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return os.SameFile(expected, actual), nil
}

var errLocalStateOccupied = errors.New("local state path occupied")

// 只接受普通文件。单独标识同名文件或目录占位，不能将链接、访问失败误判为文件缺失。
func validateLocalStateFile(path string) error {
	dir := filepath.Dir(path)
	parent, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if parent.Mode().IsRegular() {
		return &os.PathError{Op: "open", Path: dir, Err: errLocalStateOccupied}
	}
	if !parent.IsDir() {
		return fmt.Errorf("invalid local state directory: %s", dir)
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if info.IsDir() {
		return &os.PathError{Op: "open", Path: path, Err: errLocalStateOccupied}
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("invalid local state target: %s", path)
	}
	return nil
}

func checkLocalStateTarget(path string) error {
	err := validateLocalStateFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// 只读或迁移受阻时可读旧文件。新文件已存在但读取失败时仍返回原错误，避免使用过期状态。
func readLocalStateFile(name string) (data []byte, path string, err error) {
	path = filepath.Join(util.LocalDir, name)
	if err = validateLocalStateFile(path); err != nil {
		if !os.IsNotExist(err) && !errors.Is(err, errLocalStateOccupied) {
			return
		}
		legacy := filepath.Join(util.DataDir, "storage", name)
		if legacyErr := validateLocalStateFile(legacy); os.IsNotExist(legacyErr) {
			return
		} else if legacyErr != nil {
			return nil, legacy, legacyErr
		}
		path = legacy
	}
	data, err = filelock.ReadFile(path)
	return
}

func writeLocalStateFile(name string, data []byte) error {
	path := filepath.Join(util.LocalDir, name)
	if err := checkLocalStateTarget(path); err != nil {
		return err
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
		if entry.IsDir() {
			continue
		}
		match, err := matchesLegacyLocalState(root, "storage", entry.Name())
		if err != nil {
			return nil, err
		}
		if !match {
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

func localStateBackupRoot() (string, error) {
	dir := filepath.Join(util.LocalDir, "backup")
	if util.IsSymlinkPath(util.LocalDir) || util.IsSymlinkPath(dir) {
		return "", fmt.Errorf("unexpected local backup link: %s", dir)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	return dir, nil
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
	name := legacyLocalStateName(filepath.Base(source))
	target := filepath.Join(util.LocalDir, name)
	original, err := dataImportFingerprint(source)
	if err != nil {
		return err
	}
	statErr := validateLocalStateFile(target)
	if statErr == nil {
		current, err := dataImportFingerprint(target)
		if err != nil {
			return err
		}
		if current == original {
			return os.Remove(source)
		}
		backup, err := localStateBackupRoot()
		if err != nil {
			return err
		}
		// 归档成功后删除原件仍可能失败。重试时按内容定位副本，复核两端后再删除原件。
		target = filepath.Join(backup, original.SHA256, name)
		statErr = validateLocalStateFile(target)
		logging.LogWarnf("local state conflict, keeping current file and archiving [%s] to [%s]", source, target)
	}
	if os.IsNotExist(statErr) {
		// data 可能单独挂载。先在目标目录刷盘并原子安装，不覆盖已有备份。
		if err = copyDataImportFile(source, target); err != nil {
			return err
		}
	} else if statErr != nil {
		return statErr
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
	dir, err := localStateBackupRoot()
	if err != nil {
		return "", err
	}
	// 导入的每批归档独立保存，保留原文件名和字节，包括无法解析的损坏备份。
	backup, err := os.MkdirTemp(dir, util.CurrentTimeSecondsStr()+"-")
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
