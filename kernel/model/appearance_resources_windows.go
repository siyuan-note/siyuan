// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// NTFS 的 ChangeTime 独立于可由复制程序还原的 LastWriteTime。两端都要核对卷、文件身份和变更时间，
// 任意一端被替换、重写或无法取得可靠信息时，都重新比较内容。
func appearancePairVersion(source, target *os.File) string {
	// 只复用体积较大的内置封面和字体，脚本、样式和配置等每次都读取并核对。
	switch filepath.Ext(source.Name()) {
	case ".webp", ".ttf", ".woff2":
	default:
		return ""
	}
	a := appearanceFileVersion(source)
	if a == "" {
		return ""
	}
	b := appearanceFileVersion(target)
	if b == "" {
		return ""
	}
	return a + "/" + b
}

func appearanceFileVersion(file *os.File) string {
	h := windows.Handle(file.Fd())
	var fs [16]uint16
	if err := windows.GetVolumeInformationByHandle(h, nil, 0, nil, nil, nil, &fs[0], uint32(len(fs))); err != nil || windows.UTF16ToString(fs[:]) != "NTFS" {
		return ""
	}
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil {
		return ""
	}
	// FILE_BASIC_INFO 需要 8 字节对齐，不能直接使用字节数组。
	var basic struct {
		creation, access, write, change int64
		attributes, padding             uint32
	}
	if err := windows.GetFileInformationByHandleEx(h, windows.FileBasicInfo, (*byte)(unsafe.Pointer(&basic)), uint32(unsafe.Sizeof(basic))); err != nil {
		return ""
	}
	if basic.change == 0 {
		return ""
	}
	return fmt.Sprintf("%x:%x:%x:%x:%x:%x", info.VolumeSerialNumber, info.FileIndexHigh, info.FileIndexLow,
		basic.creation, basic.write, basic.change)
}
