// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"os"
	"time"

	"github.com/siyuan-note/logging"
)

var startupTimingEnabled = os.Getenv("SIYUAN_FLASHCARD_STARTUP_TIMING") == "1"

// StartStartupPhase 记录启动诊断耗时，不记录文件路径或卡片内容。
func StartStartupPhase(phase string) func() {
	if !startupTimingEnabled {
		return func() {}
	}
	start := time.Now()
	return func() {
		logStartupPhase(phase, time.Since(start))
	}
}

func logStartupPhase(phase string, elapsed time.Duration) {
	logging.LogInfof("flashcard cold startup [%s] elapsed [%.3fs]", phase, elapsed.Seconds())
}

type journalScanTiming struct {
	read     time.Duration
	decode   time.Duration
	validate time.Duration
}

func (timing *journalScanTiming) log() {
	logStartupPhase("journal_segment_read", timing.read)
	logStartupPhase("journal_segment_decode", timing.decode)
	logStartupPhase("journal_segment_validate", timing.validate)
}
