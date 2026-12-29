// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !darwin

package model

import (
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func watchEmojis(dir string) func() {
	return watchDataDirectory(dir, func(w *fsnotify.Watcher) {
		timer := time.NewTimer(100 * time.Millisecond)
		timer.Stop()
		defer timer.Stop()

		for {
			select {
			case _, ok := <-w.Events:
				if !ok {
					return
				}

				timer.Reset(time.Millisecond * 100)
			case err, ok := <-w.Errors:
				if !ok {
					return
				}
				logging.LogErrorf("watch emojis failed: %s", err)
			case <-timer.C:
				util.PushReloadEmojiConf()
			}
		}
	})
}
