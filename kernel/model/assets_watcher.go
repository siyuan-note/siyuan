// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !darwin

package model

import (
	"errors"
	"os"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/logging"
)

func watchDataDirectory(dir string, handle func(*fsnotify.Watcher)) func() {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		logging.LogErrorf("create watcher for folder [%s] failed: %s", dir, err)
		return nil
	}
	if err = w.Add(dir); err != nil {
		w.Close()
		logging.LogErrorf("watch folder [%s] failed: %s", dir, err)
		return nil
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer logging.Recover()
		handle(w)
	}()
	return func() { w.Close(); <-done }
}

func watchAssets(dir string) func() {
	return watchDataDirectory(dir, func(w *fsnotify.Watcher) {
		recovery := newAssetWatchRecovery(w, dir)
		processAssetWatchEventsWithRecovery(w.Events, w.Errors, func(batch assetWatchBatch) {
			recovery.remember(batch)
			batch.flush()
		}, recovery.recover)
	})
}

func (batch assetWatchBatch) addFSNotifyEvent(event fsnotify.Event) {
	const changes = fsnotify.Create | fsnotify.Write | fsnotify.Remove | fsnotify.Rename
	if event.Op&(changes|fsnotify.Chmod) != 0 {
		batch.add(event.Name, event.Op&changes != 0)
	}
}

func processAssetWatchEvents(events <-chan fsnotify.Event, errors <-chan error, flush func(assetWatchBatch)) {
	processAssetWatchEventsWithRecovery(events, errors, flush, nil)
}

func processAssetWatchEventsWithRecovery(events <-chan fsnotify.Event, watchErrors <-chan error, flush func(assetWatchBatch), recoverWatch func(bool) (assetWatchBatch, error)) {
	timer := time.NewTimer(100 * time.Millisecond)
	timer.Stop()
	defer timer.Stop()
	deadline := time.NewTimer(time.Second)
	deadline.Stop()
	defer deadline.Stop()
	batch := assetWatchBatch{}
	var recoveryTicks <-chan time.Time
	if recoverWatch != nil {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		recoveryTicks = ticker.C
	}
	flushBatch := func() {
		timer.Stop()
		deadline.Stop()
		flush(batch)
		batch = assetWatchBatch{}
	}
	recoverBatch := func(overflow bool) {
		recovered, err := recoverWatch(overflow)
		if err != nil {
			if !os.IsNotExist(err) {
				logging.LogErrorf("recover assets watcher failed: %s", err)
			}
			return
		}
		if recovered == nil {
			return
		}
		for name, changed := range recovered {
			batch.add(name, changed)
		}
		flushBatch()
	}
	for {
		select {
		case event, ok := <-events:
			if !ok {
				return
			}
			empty := len(batch) == 0
			batch.addFSNotifyEvent(event)
			if len(batch) > 0 {
				if empty {
					// Bound batch latency even when another path never becomes idle.
					deadline.Reset(time.Second)
				}
				timer.Reset(100 * time.Millisecond)
			}
		case err, ok := <-watchErrors:
			if !ok {
				return
			}
			logging.LogErrorf("watch assets failed: %s", err)
			if recoverWatch != nil && errors.Is(err, fsnotify.ErrEventOverflow) {
				recoverBatch(true)
			}
		case <-recoveryTicks:
			recoverBatch(false)
		case <-timer.C:
			flushBatch()
		case <-deadline.C:
			flushBatch()
		}
	}
}
