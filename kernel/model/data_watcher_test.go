// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncCheckoutRestartsDataWatchers(t *testing.T) {
	old := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		CloseWatchAssets()
		CloseWatchEmojis()
		util.DataDir = old
	})
	var group sync.WaitGroup
	for range 3 {
		group.Go(func() {
			WatchAssets()
			WatchEmojis()
			CloseWatchAssets()
			CloseWatchEmojis()
		})
	}
	group.Wait()
	if assetsWatcher.stop != nil || emojisWatcher.stop != nil {
		t.Fatal("a closed watcher is still active")
	}
	for _, name := range []string{"assets", "emojis"} {
		if info, err := os.Stat(filepath.Join(util.DataDir, name)); err != nil || !info.IsDir() {
			t.Errorf("watcher setup incomplete after close for %s: %v", name, err)
		}
	}
}
