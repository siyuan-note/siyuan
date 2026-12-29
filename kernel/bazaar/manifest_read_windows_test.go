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

// 卸载正在删除清单时读取会得到共享冲突，两个读取入口都必须返回错误，不能结束内核进程。
func TestReadManifestReturnsSharingViolation(t *testing.T) {
	for _, item := range []struct {
		name string
		read func(dir, manifestPath string) (*Package, error)
	}{
		{"parse", func(_, manifestPath string) (*Package, error) { return ParsePackageJSON(manifestPath) }},
		{"installed", func(dir, manifestPath string) (*Package, error) {
			return LoadInstalledPackageManifest("plugins", dir, manifestPath)
		}},
	} {
		t.Run(item.name, func(t *testing.T) {
			resetInstalledManifestCache(t)
			dir := filepath.Join(t.TempDir(), "sample")
			manifestPath := writeTestManifest(t, dir, `{"name":"sample","version":"1.0.0"}`)
			release := testutil.DenyFileSharing(t, manifestPath)
			if pkg, err := item.read(dir, manifestPath); pkg != nil || !errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
				t.Fatalf("read during deletion: %#v, %v", pkg, err)
			}
			release()
			if pkg, err := item.read(dir, manifestPath); err != nil || pkg.Name != "sample" {
				t.Fatalf("read after release: %#v, %v", pkg, err)
			}
		})
	}
}
