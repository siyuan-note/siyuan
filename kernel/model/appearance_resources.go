// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"runtime"

	"github.com/siyuan-note/filelock"
)

type appearanceInstallStats struct {
	copied, compared, reused, chmod int
}

func installAppearanceResources(source, target, cachePath string) (appearanceInstallStats, error) {
	var stats appearanceInstallStats
	previous := readAppearanceVersions(cachePath)
	verified := make(map[string]string, len(previous))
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
		if existing, statErr := os.Lstat(dest); statErr == nil && existing.Mode().IsRegular() && info.Size() == existing.Size() {
			// 升级时安装程序可能只更改时间戳。内容相同则保留工作空间中的文件。
			same, version := sameAppearanceContent(path, dest, previous[rel], buf)
			if version != "" && version == previous[rel] {
				stats.reused++
			} else {
				stats.compared++
			}
			if same {
				// Android 外部存储等位置可能映射权限位。按 CopyWritable 的规则修正权限即可，无需重写内容。
				if want := info.Mode().Perm() | 0200; existing.Mode().Perm() != want {
					stats.chmod++
					return os.Chmod(dest, want)
				}
				if version != "" {
					verified[rel] = version
				}
				return nil
			}
		}
		if err = filelock.CopyWritable(path, dest); err != nil {
			return err
		}
		stats.copied++
		return nil
	})
	if err == nil && cachePath != "" && !maps.Equal(previous, verified) {
		saveAppearanceVersions(cachePath, verified)
	}
	return stats, err
}

// 只缓存逐字节核对过的文件对，始终以安装目录枚举出的相对路径为准。
// 缓存不可用时回退到内容比较，不能影响启动和资源修复。
func readAppearanceVersions(path string) map[string]string {
	if runtime.GOOS != "windows" || path == "" {
		return nil
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return nil
	}
	var versions map[string]string
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &versions) != nil {
		return nil
	}
	return versions
}

func saveAppearanceVersions(path string, versions map[string]string) {
	f, err := os.CreateTemp(filepath.Dir(path), "appearance-*.tmp")
	if err != nil {
		return
	}
	err = json.NewEncoder(f).Encode(versions)
	if f.Close() != nil || err != nil || os.Rename(f.Name(), path) != nil {
		_ = os.Remove(f.Name())
	}
}

func sameAppearanceContent(source, target, previous string, buf []byte) (bool, string) {
	a, err := os.Open(source)
	if err != nil {
		return false, ""
	}
	defer a.Close()
	b, err := os.Open(target)
	if err != nil {
		return false, ""
	}
	defer b.Close()
	version := appearancePairVersion(a, b)
	if version != "" && version == previous {
		return true, version
	}
	left, right := buf[:len(buf)/2], buf[len(buf)/2:]
	for {
		n, readErr := io.ReadFull(a, left)
		m, otherErr := io.ReadFull(b, right)
		if n != m || readErr != otherErr || !bytes.Equal(left[:n], right[:m]) {
			return false, ""
		}
		if readErr != nil {
			return readErr == io.EOF || readErr == io.ErrUnexpectedEOF, version
		}
	}
}
