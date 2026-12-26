// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"sync"

	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 快照恢复前先停用旧监听，恢复后再绑定实际目录。初始化可能扫描大量资源，在后台完成，但不能越过下一次关闭。
type dataDirectoryWatcher struct {
	mu      sync.Mutex
	opening sync.WaitGroup
	stop    func()
}

var assetsWatcher, emojisWatcher dataDirectoryWatcher

func WatchAssets()      { assetsWatcher.start("assets", watchAssets) }
func CloseWatchAssets() { assetsWatcher.close() }

func WatchEmojis()      { emojisWatcher.start("emojis", watchEmojis) }
func CloseWatchEmojis() { emojisWatcher.close() }

func (w *dataDirectoryWatcher) start(name string, open func(string) func()) {
	if util.IsMobileContainer() {
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.closeLocked()
	dir := filepath.Join(util.DataDir, name)
	w.opening.Go(func() {
		if err := os.MkdirAll(dir, 0755); err != nil {
			logging.LogErrorf("create watched directory [%s] failed: %s", dir, err)
			return
		}
		w.stop = open(dir)
	})
}

func (w *dataDirectoryWatcher) close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.closeLocked()
}

func (w *dataDirectoryWatcher) closeLocked() {
	w.opening.Wait()
	if w.stop != nil {
		w.stop()
		w.stop = nil
	}
}
