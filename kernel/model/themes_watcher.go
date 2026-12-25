// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !darwin

package model

import (
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var (
	themesWatcher       *fsnotify.Watcher
	themesWatcherMu     sync.Mutex
	themesWatchThemeDir string
	themesWatchInfo     os.FileInfo
)

func WatchThemes() {
	if util.IsMobileContainer() {
		return
	}

	themesWatcherMu.Lock()
	defer themesWatcherMu.Unlock()
	if !util.IsPathRegularDirOrSymlinkDir(util.ThemesPath) {
		os.MkdirAll(util.ThemesPath, 0755)
	}
	updateThemesWatchThemeDir()
}

// Windows 上 os.Stat 可能直到 SameFile 时才按路径查询文件标识，需在监听时就记录目录对象。
func themeDirInfo(path string) os.FileInfo {
	dir, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil || !info.IsDir() {
		return nil
	}
	return info
}

func updateThemesWatchThemeDir() {
	path := currentThemeDir()
	info := themeDirInfo(path)
	if themesWatcher != nil && path == themesWatchThemeDir &&
		(info == nil && themesWatchInfo == nil || info != nil && themesWatchInfo != nil && os.SameFile(info, themesWatchInfo)) {
		return
	}

	// 目录移走后按原路径 Remove 可能命中新目录，直接替换监听器以释放旧目录句柄。
	w, err := fsnotify.NewWatcher()
	if err != nil {
		logging.LogErrorf("create themes watcher failed: %s", err)
		return
	}
	if err = w.Add(util.ThemesPath); err != nil {
		logging.LogErrorf("add themes root watcher for folder [%s] failed: %s", util.ThemesPath, err)
		w.Close()
		return
	}
	if info != nil {
		if err = w.Add(path); err != nil {
			logging.LogWarnf("add themes watcher for folder [%s] failed: %s", path, err)
			info = nil
		}
	}
	replaced := themesWatcher != nil && path == themesWatchThemeDir && info != nil
	if themesWatcher != nil {
		themesWatcher.Close()
	}
	themesWatcher, themesWatchThemeDir, themesWatchInfo = w, path, info
	go watchThemeChanges(w, path, replaced)
}

func watchThemeChanges(w *fsnotify.Watcher, dir string, replaced bool) {
	defer logging.Recover()
	// 内置主题和目录联接的外部目标重建时，第三方主题根目录不会收到创建事件。
	check := time.NewTicker(500 * time.Millisecond)
	defer check.Stop()
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	defer timer.Stop()
	css := filepath.Join(dir, "theme.css")
	if replaced {
		// 恢复监听前构建工具可能已写完样式。
		if info, err := os.Stat(css); err == nil && !info.IsDir() {
			timer.Reset(100 * time.Millisecond)
		}
	}
	for {
		select {
		case event, ok := <-w.Events:
			if !ok {
				return
			}
			if event.Name == dir && event.Has(fsnotify.Create|fsnotify.Remove|fsnotify.Rename) {
				refreshThemesWatcher(w)
			}
			if event.Name == css && event.Has(fsnotify.Write|fsnotify.Create) {
				timer.Reset(100 * time.Millisecond)
			}
		case err, ok := <-w.Errors:
			if !ok {
				return
			}
			logging.LogErrorf("watch themes failed: %s", err)
		case <-check.C:
			refreshThemesWatcher(w)
		case <-timer.C:
			themesWatcherMu.Lock()
			if themesWatcher == w {
				broadcastRefreshThemeIfCurrent(css)
			}
			themesWatcherMu.Unlock()
		}
	}
}

func refreshThemesWatcher(w *fsnotify.Watcher) {
	themesWatcherMu.Lock()
	defer themesWatcherMu.Unlock()
	if themesWatcher == w {
		updateThemesWatchThemeDir()
	}
}

func CloseWatchThemes() {
	themesWatcherMu.Lock()
	w := themesWatcher
	themesWatcher, themesWatchThemeDir, themesWatchInfo = nil, "", nil
	themesWatcherMu.Unlock()

	if nil != w {
		w.Close()
	}
}
