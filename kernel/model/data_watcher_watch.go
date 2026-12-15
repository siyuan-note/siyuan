// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !darwin

package model

import (
	"errors"

	"github.com/fsnotify/fsnotify"
)

// fsnotifyDataWatchNotifier 使用操作系统的文件事件通知 data 目录变更，避免定时全量扫描。
// Linux 上 inotify 需要为每个被监听的目录占用一个 watch，Windows 上使用 ReadDirectoryChangesW。
type fsnotifyDataWatchNotifier struct {
	watcher *fsnotify.Watcher
}

func newDataWatchNotifier() (dataWatchNotifier, error) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	return &fsnotifyDataWatchNotifier{watcher: watcher}, nil
}

func (n *fsnotifyDataWatchNotifier) add(path string) error {
	return n.watcher.Add(path)
}

func (n *fsnotifyDataWatchNotifier) remove(path string) error {
	err := n.watcher.Remove(path)
	if errors.Is(err, fsnotify.ErrNonExistentWatch) {
		return nil
	}
	return err
}

func (n *fsnotifyDataWatchNotifier) close() error {
	return n.watcher.Close()
}

func (n *fsnotifyDataWatchNotifier) events() <-chan fsnotify.Event {
	return n.watcher.Events
}

func (n *fsnotifyDataWatchNotifier) errors() <-chan error {
	return n.watcher.Errors
}
