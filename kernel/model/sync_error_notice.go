// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type SyncErrorNotice struct {
	ID, Message        string
	Code, CloseTimeout int
}

type notifiedSyncError struct {
	error
	notice SyncErrorNotice
}

func (err notifiedSyncError) Unwrap() error { return err.error }

func pushSyncNotice(msg string, code, closeTimeout int) SyncErrorNotice {
	return broadcastSyncNotice(msg, code, closeTimeout, "")
}

func broadcastSyncNotice(msg string, code, closeTimeout int, repoNotice string) SyncErrorNotice {
	notice := SyncErrorNotice{
		ID: "sync-notice-" + util.RandString(16), Message: msg, Code: code, CloseTimeout: closeTimeout,
	}
	data := map[string]any{"id": notice.ID, "closeTimeout": closeTimeout}
	if repoNotice != "" {
		data["repoNotice"] = repoNotice
	}
	util.BroadcastByType("main", "msg", code, msg, data)
	return notice
}

func pushBootSyncError(msg string, err error) {
	if !errors.Is(err, dejavu.ErrRepoFatal) {
		util.PushErrMsg(msg, 0)
		return
	}
	if _, pushed := SyncErrorNoticeFor(err); !pushed {
		pushSyncError(msg, err)
	}
}

func isSyncCanceled(err error) bool {
	return allSyncErrorCauses(err, func(cause error) bool { return cause == context.Canceled })
}

func pushSyncError(msg string, err error) error {
	// 取消提示由同步任务在收尾时统一发送。
	if msg == "" || IsSyncCloudPending(err) || isSyncCanceled(err) {
		return err
	}
	_, repoNotice := RepoFailureNotice(err, false)
	return notifiedSyncError{err, broadcastSyncNotice(msg, -1, 0, repoNotice)}
}

// IsSyncCloudPending 仅在所有错误原因均为等待云端确认时返回 true，避免隐藏同时发生的实际失败。
func IsSyncCloudPending(err error) bool {
	return allSyncErrorCauses(err, func(cause error) bool { return cause == dejavu.ErrSiYuanSyncPublishPending })
}

// SyncErrorNoticeFor 只有一条通知覆盖整个错误时，HTTP 和 WebSocket 才共用该通知。
func SyncErrorNoticeFor(err error) (notice SyncErrorNotice, pushed bool) {
	sameID := true
	pushed = allSyncErrorCauses(err, func(cause error) bool {
		notified, ok := cause.(notifiedSyncError)
		if !ok {
			return false
		}
		if notice.ID == "" {
			notice = notified.notice
		} else if notice.ID != notified.notice.ID {
			sameID = false
		}
		return true
	})
	if !pushed || !sameID {
		notice = SyncErrorNotice{}
	}
	return
}

func allSyncErrorCauses(err error, match func(error) bool) bool {
	if match(err) {
		return true
	}
	switch value := err.(type) {
	case interface{ Unwrap() []error }:
		causes := value.Unwrap()
		for _, cause := range causes {
			if !allSyncErrorCauses(cause, match) {
				return false
			}
		}
		return len(causes) > 0
	case interface{ Unwrap() error }:
		return allSyncErrorCauses(value.Unwrap(), match)
	}
	return false
}
