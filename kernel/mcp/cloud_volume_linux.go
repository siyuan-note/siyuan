// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"strconv"
	"syscall"

	"github.com/siyuan-note/siyuan/kernel/util"
)

// Docker 的设备 ID 随工作空间保存。绑定配置目录的 inode 可区分同一路径下复制出的独立数据卷，
// 不绑定容器 ID 或动态挂载设备号，保留原卷重建容器后的授权。
func init() {
	cloudVolumeID = func() string {
		var st syscall.Stat_t
		if syscall.Stat(util.ConfDir, &st) != nil {
			return ""
		}
		return strconv.FormatUint(uint64(st.Ino), 10)
	}
}
