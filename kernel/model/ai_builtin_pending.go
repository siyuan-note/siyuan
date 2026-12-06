// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	builtinAgentPendingStorageKey = "local-builtin-ai-agent-requests"
	builtinAgentPendingMaxAccount = 512
	builtinAgentPendingMaxTotal   = 4096
	builtinAgentPendingMissingAge = 10 * time.Minute
)

type builtinAgentPendingUpdate int

const (
	builtinAgentPendingTrack builtinAgentPendingUpdate = iota
	builtinAgentPendingTerminal
	builtinAgentPendingNotFound
)

// TrackBuiltinAIRequest 在发送模型请求前保存原键，客户端退出后可查询其结算结果。
func (session BuiltinAICloudSession) TrackBuiltinAIRequest(key string) error {
	return session.updateAgentRound(key, builtinAgentPendingTrack, time.Time{})
}

func (session BuiltinAICloudSession) updateAgentRound(key string, update builtinAgentPendingUpdate, now time.Time) error {
	if !ValidBuiltinAIRequestKey(key) {
		return &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	if !session.Current() {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if util.ReadOnly {
		return &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}

	localStorageLock.Lock()
	defer localStorageLock.Unlock()
	if session.workspace == "" || session.workspace != util.WorkspaceDir ||
		filepath.Join(session.workspace, "data") != util.DataDir {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	local, err := readLocalStorage()
	if err != nil {
		return err
	}
	pending := map[string]map[string]int64{}
	if value, exists := local[builtinAgentPendingStorageKey]; exists {
		raw, marshalErr := json.Marshal(value)
		if marshalErr != nil || json.Unmarshal(raw, &pending) != nil || pending == nil {
			return errors.New("invalid built-in AI Agent pending requests")
		}
	}
	owner := "0:" + session.userID
	keys := pending[owner]
	trackedAt, tracked := keys[key]
	switch update {
	case builtinAgentPendingTrack:
		if !tracked {
			total := 0
			for _, accountKeys := range pending {
				total += len(accountKeys)
			}
			if len(keys) >= builtinAgentPendingMaxAccount || total >= builtinAgentPendingMaxTotal {
				return errors.New("built-in AI Agent pending requests are full")
			}
		}
		if keys == nil {
			keys = map[string]int64{}
			pending[owner] = keys
		}
		if now.IsZero() {
			now = time.Now()
		}
		keys[key] = now.UnixMilli()
	case builtinAgentPendingTerminal, builtinAgentPendingNotFound:
		// 未受理状态可能先于请求抵达；只有发送窗口过后查询原键，才可移除该记录。
		if !tracked || (update == builtinAgentPendingNotFound && trackedAt > now.Add(-builtinAgentPendingMissingAge).UnixMilli()) {
			return nil
		}
		delete(keys, key)
		if len(keys) == 0 {
			delete(pending, owner)
		}
	}
	if len(pending) == 0 {
		delete(local, builtinAgentPendingStorageKey)
	} else {
		local[builtinAgentPendingStorageKey] = pending
	}
	return setLocalStorage(local)
}
