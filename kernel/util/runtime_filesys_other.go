// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !windows

package util

import "os"

func renameFileSysProbe(oldPath, newPath string) error {
	return os.Rename(oldPath, newPath)
}
