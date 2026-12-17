// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"bytes"
	"errors"
	"fmt"
	"os"

	"github.com/88250/gulu"
	"github.com/siyuan-note/filelock"
)

// ErrFileChanged 表示扫描后的源文件已变化，调用方必须保留当前文件并重新读取。
var ErrFileChanged = errors.New("source changed during operation")

// WriteFileIfUnchanged 在同一文件锁内比对扫描源并原子写入；original 为 nil 时要求目标不存在。
func WriteFileIfUnchanged(path string, original, data []byte) error {
	return WriteFileIfUnchangedWithPreflight(path, original, data, nil)
}

// WriteFileIfUnchangedWithPreflight 在文件锁内确认源匹配后、替换文件前调用 beforeWrite。
func WriteFileIfUnchangedWithPreflight(path string, original, data []byte, beforeWrite func()) error {
	filelock.Lock(path)
	defer filelock.Unlock(path)
	current, err := os.ReadFile(path)
	if original == nil {
		if err == nil {
			return fmt.Errorf("%w: %s", ErrFileChanged, path)
		}
		if !os.IsNotExist(err) {
			return err
		}
	} else if err != nil {
		return err
	} else if !bytes.Equal(current, original) {
		return fmt.Errorf("%w: %s", ErrFileChanged, path)
	}
	if beforeWrite != nil {
		beforeWrite()
	}
	return gulu.File.WriteFileSafer(path, data, 0644)
}
