// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/siyuan-note/filelock"
)

// 内置资源可能在升级、开发构建或手动编辑后保持原来的长度和时间，跳过写入前还需逐字节核对。
func installAppearanceResources(source, target string) (int, error) {
	copied := 0
	buf := make([]byte, 128*1024)
	err := filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		dest := filepath.Join(target, rel)
		if entry.IsDir() {
			return os.MkdirAll(dest, 0755)
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if existing, statErr := os.Lstat(dest); statErr == nil && existing.Mode().IsRegular() &&
			info.Size() == existing.Size() && info.ModTime().Equal(existing.ModTime()) &&
			existing.Mode().Perm() == info.Mode().Perm()|0200 && sameAppearanceContent(path, dest, buf) {
			return nil
		}
		if err = filelock.CopyWritable(path, dest); err != nil {
			return err
		}
		copied++
		return nil
	})
	return copied, err
}

func sameAppearanceContent(source, target string, buf []byte) bool {
	a, err := os.Open(source)
	if err != nil {
		return false
	}
	defer a.Close()
	b, err := os.Open(target)
	if err != nil {
		return false
	}
	defer b.Close()
	left, right := buf[:len(buf)/2], buf[len(buf)/2:]
	for {
		n, readErr := io.ReadFull(a, left)
		m, otherErr := io.ReadFull(b, right)
		if n != m || readErr != otherErr || !bytes.Equal(left[:n], right[:m]) {
			return false
		}
		if readErr != nil {
			return readErr == io.EOF || readErr == io.ErrUnexpectedEOF
		}
	}
}
