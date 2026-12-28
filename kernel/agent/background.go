// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

// BackgroundRun 只持有内核运行所需的回调，不保留发起请求或前端连接。
type BackgroundRun struct {
	SessionID        string
	App              string
	OperationID      string
	BrowserConnected func() bool
	Authorized       func() bool
}

type backgroundKey struct{}
type backgroundTurnKey struct{}

func ContextWithBackgroundRun(ctx context.Context, run BackgroundRun) context.Context {
	return context.WithValue(ctx, backgroundKey{}, &run)
}

func backgroundRun(ctx context.Context) *BackgroundRun {
	run, _ := ctx.Value(backgroundKey{}).(*BackgroundRun)
	return run
}

func runAuthorized(ctx context.Context) bool {
	if ctx.Err() != nil {
		return false
	}
	run := backgroundRun(ctx)
	return run == nil || run.Authorized()
}

func finishInteraction(ctx context.Context, ch chan<- AgentEvent, entry SessionEntry) {
	turn, _ := ctx.Value(backgroundTurnKey{}).(*agentRuntimeTurn)
	if turn == nil {
		return
	}
	turn.Interactions = append(turn.Interactions, entry)
	id := entry.ConfirmID
	if id == "" {
		id = entry.QuestionID
	}
	sendEvent(ctx, ch, AgentEvent{Type: "interaction_closed", CallID: id, Result: entry.Status})
}

// CommitBackgroundTurn 在同一会话锁内读取基线和提交已终止的检查点。保留置顶等独立元数据，
// 内容修订冲突或写入失败时保留运行时，沿用未提交轮次的恢复路径。
func CommitBackgroundTurn(id, operationID, turnID, failure string) error {
	if !isValidSessionID(id) || operationID == "" || turnID == "" {
		return ErrSessionConflict
	}
	lock := sessionLock(id)
	lock.Lock()
	defer lock.Unlock()

	data, err := os.ReadFile(filepath.Join(sessionsDir(), id, "session.json"))
	if err != nil {
		return err
	}
	var meta sessionMeta
	if err = json.Unmarshal(data, &meta); err != nil {
		return err
	}
	if meta.ID != id {
		return ErrSessionConflict
	}
	if meta.LastCommittedTurnID == turnID {
		return nil
	}
	runtime, err := loadRuntimeLocked(id)
	if err != nil {
		return err
	}
	turn := runtime.ActiveTurn
	if turn == nil || turn.TurnID != turnID || turn.OperationID != operationID || meta.Revision != turn.BaseRevision {
		return ErrSessionConflict
	}
	if !isRuntimeTurnTerminal(turn) {
		return ErrRuntimeNotFinalized
	}
	var session map[string]json.RawMessage
	if err = json.Unmarshal(data, &session); err != nil {
		return err
	}
	session["updatedAt"], err = json.Marshal(time.Now().UnixMilli())
	if err != nil {
		return err
	}
	data, err = json.Marshal(session)
	if err != nil {
		return err
	}
	meta.CommitTurnID = turnID
	meta.backgroundFailure = failure
	meta.ExpectedRevision = &turn.BaseRevision
	_, _, err = saveSessionStateLocked(meta, data)
	return err
}
