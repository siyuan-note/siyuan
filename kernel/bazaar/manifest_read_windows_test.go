// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package bazaar

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/internal/testutil"
	"golang.org/x/sys/windows"
)

// 清单因 Windows 文件共享冲突或字节范围锁无法读取，两个读取入口都必须返回错误，不能结束内核进程。
func TestReadManifestReturnsWindowsReadError(t *testing.T) {
	for _, item := range []struct {
		name string
		read func(dir, manifestPath string) (*Package, error)
	}{
		{"parse", func(_, manifestPath string) (*Package, error) { return ParsePackageJSON(manifestPath) }},
		{"installed", func(dir, manifestPath string) (*Package, error) {
			return LoadInstalledPackageManifest("plugins", dir, manifestPath)
		}},
	} {
		for _, lock := range []struct {
			name string
			deny func(testing.TB, string) (func(), error)
		}{
			{"exclusive handle", testutil.DenyFileRead},
			{"byte range", func(t testing.TB, path string) (func(), error) {
				return testutil.LockUserFile(t, path), windows.ERROR_LOCK_VIOLATION
			}},
		} {
			t.Run(item.name+"/"+lock.name, func(t *testing.T) {
				resetInstalledManifestCache(t)
				dir := filepath.Join(t.TempDir(), "sample")
				manifestPath := writeTestManifest(t, dir, `{"name":"sample","version":"1.0.0"}`)
				release, readErr := lock.deny(t, manifestPath)
				if pkg, err := item.read(dir, manifestPath); pkg != nil || !errors.Is(err, readErr) {
					t.Fatalf("read while locked: %#v, %v", pkg, err)
				}
				release()
				if pkg, err := item.read(dir, manifestPath); err != nil || pkg.Name != "sample" {
					t.Fatalf("read after release: %#v, %v", pkg, err)
				}
			})
		}
	}
}
