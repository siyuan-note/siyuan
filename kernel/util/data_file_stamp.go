// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"os"
	"path/filepath"
	"sync"
)

// DataFileStamp 是文档源文件的轻量元数据，用于判断文件是否在两次扫描之间发生变化。
// 不读取文件内容，只记录大小和修改时间，避免后台扫描产生额外磁盘 IO。
type DataFileStamp struct {
	Size    int64 `json:"size"`
	ModTime int64 `json:"modTime"`
}

// dataFileWriteStamps 记录内核最近写入的文档源，供外部变更监听器区分自身写入和外部修改。
var dataFileWriteStamps = struct {
	sync.Mutex
	stamps map[string]DataFileStamp
}{stamps: map[string]DataFileStamp{}}

const dataFileWriteStampLimit = 16384

func DataFileStampOf(info os.FileInfo) DataFileStamp {
	return DataFileStamp{Size: info.Size(), ModTime: info.ModTime().UnixNano()}
}

// RememberDataFileWrite 在内核完成文档源写入后记录文件状态。
func RememberDataFileWrite(absPath string) {
	dataFileWriteStamps.Lock()
	defer dataFileWriteStamps.Unlock()

	absPath = filepath.Clean(absPath)
	info, err := os.Stat(absPath)
	if err != nil {
		delete(dataFileWriteStamps.stamps, absPath)
		return
	}
	if dataFileWriteStampLimit < len(dataFileWriteStamps.stamps) {
		// 只用于抑制自身写入触发的重复索引，清空后最多多索引少量文档。
		dataFileWriteStamps.stamps = map[string]DataFileStamp{}
	}
	dataFileWriteStamps.stamps[absPath] = DataFileStampOf(info)
}

// DataFileWriteStamp 返回内核最近一次写入该路径后记录的文件状态。
func DataFileWriteStamp(absPath string) (stamp DataFileStamp, ok bool) {
	dataFileWriteStamps.Lock()
	defer dataFileWriteStamps.Unlock()

	stamp, ok = dataFileWriteStamps.stamps[filepath.Clean(absPath)]
	return
}

// ForgetDataFileWrite 在监听器确认文件状态后移除记录，避免记录长期增长。
func ForgetDataFileWrite(absPath string) {
	dataFileWriteStamps.Lock()
	defer dataFileWriteStamps.Unlock()

	delete(dataFileWriteStamps.stamps, filepath.Clean(absPath))
}
