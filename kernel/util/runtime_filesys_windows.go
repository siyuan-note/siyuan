// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"errors"
	"os"
	"time"

	"golang.org/x/sys/windows"
)

func renameFileSysProbe(oldPath, newPath string) error {
	// 其他进程可能短暂打开探测文件，只对共享冲突重试，保留最后一次重命名的错误和路径。
	err := os.Rename(oldPath, newPath)
	for _, delay := range [...]time.Duration{25 * time.Millisecond, 75 * time.Millisecond, 150 * time.Millisecond} {
		if !errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
			return err
		}
		time.Sleep(delay)
		err = os.Rename(oldPath, newPath)
	}
	return err
}
