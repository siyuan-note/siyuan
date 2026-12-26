// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build darwin

package model

import (
	"sync"
	"time"

	"github.com/radovskyb/watcher"
	"github.com/siyuan-note/logging"
)

func watchDataDirectory(dir string, handle func(watcher.Event)) func() {
	w := watcher.New()
	if err := w.Add(dir); err != nil {
		logging.LogErrorf("watch folder [%s] failed: %s", dir, err)
		return nil
	}

	var mu sync.Mutex
	dispatch := func(event watcher.Event) {
		mu.Lock()
		defer mu.Unlock()
		if handle != nil {
			defer logging.Recover()
			handle(event)
		}
	}
	go func() {
		defer logging.Recover()
		for {
			select {
			case event, ok := <-w.Event:
				if !ok {
					return
				}
				dispatch(event)
			case err, ok := <-w.Error:
				if !ok {
					return
				}
				logging.LogErrorf("watch folder [%s] failed: %s", dir, err)
			case <-w.Closed:
				return
			}
		}
	}()
	go func() {
		if err := w.Start(10 * time.Second); err != nil {
			logging.LogErrorf("start watcher for folder [%s] failed: %s", dir, err)
		}
	}()
	w.Wait()
	return func() {
		// 轮询库可能要等到下个周期才接收关闭信号。先等当前回调结束并停用后续回调，避免恢复被阻塞十秒。
		mu.Lock()
		handle = nil
		mu.Unlock()
		go w.Close()
	}
}

func watchAssets(dir string) func() {
	return watchDataDirectory(dir, func(event watcher.Event) {
		batch := assetWatchBatch{}
		batch.addDarwinEvent(event)
		batch.flush()
	})
}

func (batch assetWatchBatch) addDarwinEvent(event watcher.Event) {
	switch event.Op {
	case watcher.Create, watcher.Write, watcher.Remove:
		batch.add(event.Path, true)
	case watcher.Rename, watcher.Move:
		batch.add(event.OldPath, true)
		batch.add(event.Path, true)
	case watcher.Chmod:
		batch.add(event.Path, false)
	}
}
