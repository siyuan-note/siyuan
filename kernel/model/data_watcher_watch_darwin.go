// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build darwin

package model

import "errors"

// newDataWatchNotifier 在 darwin 上不启用文件事件监听。
// kqueue 需要为每个文件和目录占用一个文件描述符，大型 data 目录会迅速耗尽限制，因此退回周期扫描。
func newDataWatchNotifier() (dataWatchNotifier, error) {
	return nil, errors.New("file event watching is not enabled on darwin")
}
