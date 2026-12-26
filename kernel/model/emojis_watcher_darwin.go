// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build darwin

package model

import (
	"github.com/radovskyb/watcher"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func watchEmojis(dir string) func() {
	return watchDataDirectory(dir, func(watcher.Event) { util.PushReloadEmojiConf() })
}
