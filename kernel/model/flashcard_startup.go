// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"sync/atomic"

	"github.com/siyuan-note/logging"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var flashcardStartup atomic.Pointer[chan struct{}]

// StartFlashcardLoading 在普通工作空间就绪后后台加载闪卡，同步与快照恢复不会并发替换权威文件。
func StartFlashcardLoading() {
	done := make(chan struct{})
	if !flashcardStartup.CompareAndSwap(nil, &done) {
		return
	}
	go func() {
		defer func() {
			flashcardStartup.Store(nil)
			close(done)
		}()
		defer logging.Recover()

		syncLock.Lock()
		defer syncLock.Unlock()
		if util.IsExiting.Load() {
			return
		}
		defer flashcardv2.StartStartupPhase("load_flashcards")()
		loadFlashcards(false)
	}()
}

func waitForFlashcardStartup(ctx context.Context) error {
	if loading := flashcardStartup.Load(); loading != nil {
		select {
		case <-*loading:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}
