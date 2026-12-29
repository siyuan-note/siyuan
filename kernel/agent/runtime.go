// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/88250/gulu"
	"github.com/siyuan-note/filelock"
)

const (
	toolNotExecutedResult       = "Tool was not executed because the turn was interrupted."
	toolUnknownResult           = "Tool execution was interrupted; the result is unknown. Do not retry automatically."
	AgentPermissionConfirm      = "confirm"
	AgentPermissionAllowSession = "allowSession"
	AgentEventPermission        = "permission"
)

type agentRuntime struct {
	SchemaVersion  int               `json:"schemaVersion"`
	Revision       int64             `json:"revision"`
	SessionID      string            `json:"sessionID"`
	PermissionMode string            `json:"permissionMode,omitempty"`
	AlwaysAllow    bool              `json:"alwaysAllow,omitempty"`
	ActiveTurn     *agentRuntimeTurn `json:"activeTurn,omitempty"`
	// 同步等操作改变基线后保留冲突检查点，不让它参与后续轮次的自动恢复。
	ConflictingTurns []*agentRuntimeTurn  `json:"conflictingTurns,omitempty"`
	Compaction       *runtimeCompaction   `json:"compaction,omitempty"`
	PluginWorkflow   *pluginWorkflowState `json:"pluginWorkflow,omitempty"`
}

type sessionPermissionController struct {
	allowSession atomic.Bool
}

var sessionPermissionControllers sync.Map

func validAgentPermissionMode(mode string) bool {
	return mode == AgentPermissionConfirm || mode == AgentPermissionAllowSession
}

func resolveSessionPermissionModeLocked(sessionID string, session map[string]any) (string, error) {
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return "", err
	}
	if runtime.PermissionMode != "" {
		if !validAgentPermissionMode(runtime.PermissionMode) {
			return "", fmt.Errorf("invalid agent permission mode")
		}
		return runtime.PermissionMode, nil
	}
	if runtime.AlwaysAllow {
		return AgentPermissionAllowSession, nil
	}
	if session == nil {
		data, readErr := os.ReadFile(filepath.Join(sessionsDir(), sessionID, "session.json"))
		if readErr != nil {
			return "", readErr
		}
		session = map[string]any{}
		if unmarshalErr := gulu.JSON.UnmarshalJSON(data, &session); unmarshalErr != nil {
			return "", unmarshalErr
		}
	}
	if permissionMode, _ := session["permissionMode"].(string); permissionMode != "" {
		if !validAgentPermissionMode(permissionMode) {
			return "", fmt.Errorf("invalid agent permission mode")
		}
		return permissionMode, nil
	}
	if alwaysAllow, _ := session["alwaysAllow"].(bool); alwaysAllow {
		return AgentPermissionAllowSession, nil
	}
	return AgentPermissionConfirm, nil
}

func registerSessionPermissionController(sessionID string) (*sessionPermissionController, error) {
	controller := &sessionPermissionController{}
	if sessionID == "" {
		return controller, nil
	}
	if !isValidSessionID(sessionID) {
		return nil, fmt.Errorf("invalid session id")
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	mode, err := resolveSessionPermissionModeLocked(sessionID, nil)
	if err != nil {
		return nil, err
	}
	controller.allowSession.Store(mode == AgentPermissionAllowSession)
	sessionPermissionControllers.Store(sessionID, controller)
	return controller, nil
}

func unregisterSessionPermissionController(sessionID string, controller *sessionPermissionController) {
	if sessionID == "" || controller == nil {
		return
	}
	sessionPermissionControllers.CompareAndDelete(sessionID, controller)
}

func SetSessionPermissionMode(sessionID, mode string) error {
	if sessionID == "" || !isValidSessionID(sessionID) {
		return fmt.Errorf("invalid session id")
	}
	if !validAgentPermissionMode(mode) {
		return fmt.Errorf("invalid agent permission mode")
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	if _, err := os.Stat(filepath.Join(sessionsDir(), sessionID, "session.json")); err != nil {
		return err
	}
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	runtime.PermissionMode = mode
	runtime.AlwaysAllow = false
	if err = writeRuntimeLocked(sessionID, runtime); err != nil {
		return err
	}
	if value, ok := sessionPermissionControllers.Load(sessionID); ok {
		value.(*sessionPermissionController).allowSession.Store(mode == AgentPermissionAllowSession)
	}
	return nil
}

type agentRuntimeTurn struct {
	OperationID         string         `json:"operationID,omitempty"`
	Interactions        []SessionEntry `json:"interactions,omitempty"`
	TurnID              string         `json:"turnID"`
	Mode                string         `json:"mode"`
	UserEntryID         string         `json:"userEntryID"`
	TargetUserEntryID   string         `json:"targetUserEntryID,omitempty"`
	UserContent         string         `json:"userContent,omitempty"`
	UserTimestamp       int64          `json:"userTimestamp,omitempty"`
	UserBlockHTML       *string        `json:"userBlockHTML,omitempty"`
	UserReferences      *[]Reference   `json:"userReferences,omitempty"`
	UserEditorContext   *EditorContext `json:"userEditorContext,omitempty"`
	BaseRevision        int64          `json:"baseRevision"`
	State               string         `json:"state"`
	Delta               []AgentMessage `json:"delta,omitempty"`
	DraftContent        string         `json:"draftContent,omitempty"`
	DraftRoundID        string         `json:"draftRoundID,omitempty"`
	SnapshotIDs         []string       `json:"snapshotIDs,omitempty"`
	PromptTokens        int            `json:"promptTokens,omitempty"`
	CompletionTokens    int            `json:"completionTokens,omitempty"`
	LastPromptTokens    int            `json:"lastPromptTokens,omitempty"`
	CachedTokens        int            `json:"cachedTokens,omitempty"`
	ContextLimit        int            `json:"contextLimit,omitempty"`
	CompactionThreshold int            `json:"compactionThreshold,omitempty"`
	TokenBreakdown      map[string]int `json:"tokenBreakdown,omitempty"`
	UpdatedAt           int64          `json:"updatedAt"`
}

type runtimeCompaction struct {
	Version              int               `json:"version"`
	Protocol             string            `json:"protocol,omitempty"`
	Model                string            `json:"model,omitempty"`
	ScopeKey             string            `json:"scopeKey,omitempty"`
	CoveredMessageCount  int               `json:"coveredMessageCount,omitempty"`
	CoveredRoundID       string            `json:"coveredRoundID,omitempty"`
	Summary              string            `json:"summary"`
	ResponseOutput       []json.RawMessage `json:"responseOutput,omitempty"`
	ResponseOutputTokens int               `json:"responseOutputTokens,omitempty"`
	CoveredEntryCount    int               `json:"coveredEntryCount"`
	NextEntryID          string            `json:"nextEntryID"`
	CoveredDigest        string            `json:"coveredDigest"`
	UpdatedAt            int64             `json:"updatedAt"`
}

func runtimePath(sessionID string) string {
	return filepath.Join(sessionsDir(), sessionID, "runtime.json")
}

func loadRuntimeLocked(sessionID string) (*agentRuntime, error) {
	data, err := os.ReadFile(runtimePath(sessionID))
	if err != nil {
		if os.IsNotExist(err) {
			return &agentRuntime{SchemaVersion: 1, SessionID: sessionID}, nil
		}
		return nil, err
	}
	var runtime agentRuntime
	if err := gulu.JSON.UnmarshalJSON(data, &runtime); err != nil {
		return nil, err
	}
	if runtime.SchemaVersion > 1 {
		return nil, fmt.Errorf("unsupported agent runtime schema version: %d", runtime.SchemaVersion)
	}
	if runtime.SessionID != "" && runtime.SessionID != sessionID {
		return nil, fmt.Errorf("agent runtime session id mismatch")
	}
	if runtime.Revision < 0 {
		return nil, fmt.Errorf("invalid agent runtime revision")
	}
	if runtime.ActiveTurn != nil {
		if runtime.ActiveTurn.TurnID == "" {
			return nil, fmt.Errorf("invalid agent runtime turn id")
		}
		switch runtime.ActiveTurn.State {
		case "running", "finished", "interrupted":
		default:
			return nil, fmt.Errorf("invalid agent runtime turn state")
		}
	}
	if runtime.SchemaVersion == 0 {
		runtime.SchemaVersion = 1
	}
	if runtime.SessionID == "" {
		runtime.SessionID = sessionID
	}
	return &runtime, nil
}

func writeRuntimeLocked(sessionID string, runtime *agentRuntime) error {
	if runtime == nil {
		return nil
	}
	// runtime 只能附着在已经存在的会话上，避免迟到的 checkpoint 复活已删除会话。
	if _, err := os.Stat(filepath.Join(sessionsDir(), sessionID, "session.json")); err != nil {
		return err
	}
	runtime.SchemaVersion = 1
	runtime.SessionID = sessionID
	runtime.Revision++
	data, err := gulu.JSON.MarshalIndentJSON(runtime, "", "\t")
	if err != nil {
		return err
	}
	return filelock.WriteFile(runtimePath(sessionID), data)
}

func beginRuntimeTurn(sessionID string, turn *agentRuntimeTurn) error {
	if sessionID == "" || turn == nil {
		return nil
	}
	if !isValidSessionID(sessionID) {
		return fmt.Errorf("invalid session id")
	}
	if turn.TurnID == "" || turn.State != "running" {
		return fmt.Errorf("invalid agent runtime turn")
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	if runtime.ActiveTurn != nil && runtime.ActiveTurn.TurnID != turn.TurnID {
		committed, err := isTurnCommittedLocked(sessionID, runtime.ActiveTurn.TurnID)
		if err != nil {
			return err
		}
		if !committed {
			return fmt.Errorf("agent session has an uncommitted turn")
		}
		runtime.ActiveTurn = nil
	}
	data, err := os.ReadFile(filepath.Join(sessionsDir(), sessionID, "session.json"))
	if err != nil {
		return err
	}
	var session map[string]any
	if err := gulu.JSON.UnmarshalJSON(data, &session); err != nil {
		return err
	}
	if turn.BaseRevision >= 0 && numberToInt64(session["revision"]) != turn.BaseRevision {
		return ErrSessionConflict
	}
	if _, err := runtimeUserAnchor(session, turn); err != nil {
		return err
	}
	// 编辑重发的消息时间固定为本轮开始时间，不随后续检查点和恢复操作改变。
	if turn.Mode == "regenerate" && turn.UserBlockHTML != nil && turn.UserTimestamp == 0 {
		turn.UserTimestamp = time.Now().UnixMilli()
	}
	runtime.ActiveTurn = turn
	return writeRuntimeLocked(sessionID, runtime)
}

func isTurnCommittedLocked(sessionID, turnID string) (bool, error) {
	data, err := os.ReadFile(filepath.Join(sessionsDir(), sessionID, "session.json"))
	if err != nil {
		return false, err
	}
	var meta sessionMeta
	if err := gulu.JSON.UnmarshalJSON(data, &meta); err != nil {
		return false, err
	}
	return meta.LastCommittedTurnID == turnID, nil
}

func saveRuntimeTurn(sessionID string, turn *agentRuntimeTurn) error {
	if sessionID == "" || turn == nil {
		return nil
	}
	if !isValidSessionID(sessionID) {
		return fmt.Errorf("invalid session id")
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	committed, err := isTurnCommittedLocked(sessionID, turn.TurnID)
	if err != nil {
		return err
	}
	if committed {
		return nil
	}
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	if runtime.ActiveTurn != nil && runtime.ActiveTurn.TurnID != turn.TurnID {
		return fmt.Errorf("agent runtime turn changed")
	}
	turn.UpdatedAt = time.Now().UnixMilli()
	runtime.ActiveTurn = turn
	return writeRuntimeLocked(sessionID, runtime)
}

func saveRuntimeCompaction(sessionID, turnID string, compaction *runtimeCompaction) error {
	if sessionID == "" || compaction == nil {
		return errContextCannotBeCompacted
	}
	if !isValidSessionID(sessionID) {
		return fmt.Errorf("invalid session id")
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	if runtime.ActiveTurn == nil || runtime.ActiveTurn.TurnID != turnID {
		return fmt.Errorf("agent runtime turn changed during compaction")
	}
	runtime.Compaction = cloneRuntimeCompaction(compaction)
	return writeRuntimeLocked(sessionID, runtime)
}

func loadRuntimeState(sessionID string) (*agentRuntime, error) {
	if sessionID == "" || !isValidSessionID(sessionID) {
		return nil, nil
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	return loadRuntimeLocked(sessionID)
}

func FinalizeOrphanedTurn(sessionID string) error {
	if sessionID == "" || !isValidSessionID(sessionID) {
		return nil
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil || runtime.ActiveTurn == nil {
		return err
	}
	turn := runtime.ActiveTurn
	changed := turn.State == "running"
	if changed {
		turn.State = "interrupted"
		turn.UpdatedAt = time.Now().UnixMilli()
	}
	if turn.OperationID != "" {
		data, err := os.ReadFile(filepath.Join(sessionsDir(), sessionID, "session.json"))
		if err != nil {
			return err
		}
		var session map[string]any
		if err = gulu.JSON.UnmarshalJSON(data, &session); err != nil {
			return err
		}
		if session["id"] != sessionID {
			return ErrSessionConflict
		}
		if session["lastCommittedTurnID"] != turn.TurnID && !backgroundBaseMatches(session, turn) {
			runtime.ConflictingTurns = append(runtime.ConflictingTurns, turn)
			runtime.ActiveTurn = nil
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return writeRuntimeLocked(sessionID, runtime)
}

func HasUncommittedTurn(sessionID string) (bool, error) {
	if sessionID == "" || !isValidSessionID(sessionID) {
		return false, nil
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil || runtime.ActiveTurn == nil {
		return false, err
	}
	committed, err := isTurnCommittedLocked(sessionID, runtime.ActiveTurn.TurnID)
	if err != nil {
		return false, err
	}
	return !committed, nil
}

func RecoverableTurnID(sessionID string) (string, error) {
	if sessionID == "" || !isValidSessionID(sessionID) {
		return "", nil
	}
	lock := sessionLock(sessionID)
	lock.Lock()
	defer lock.Unlock()
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil || runtime.ActiveTurn == nil || !isRuntimeTurnTerminal(runtime.ActiveTurn) {
		return "", err
	}
	committed, err := isTurnCommittedLocked(sessionID, runtime.ActiveTurn.TurnID)
	if err != nil || committed {
		return "", err
	}
	return runtime.ActiveTurn.TurnID, nil
}

func markRuntimeCommittedLocked(sessionID, turnID string) error {
	if turnID == "" {
		return nil
	}
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	if runtime.ActiveTurn == nil || runtime.ActiveTurn.TurnID != turnID {
		return nil
	}
	runtime.ActiveTurn = nil
	return writeRuntimeLocked(sessionID, runtime)
}

func isRuntimeTurnTerminal(turn *agentRuntimeTurn) bool {
	return turn != nil && (turn.State == "finished" || turn.State == "interrupted")
}

func findRuntimeUserAnchor(session map[string]any, userEntryID string) int {
	entries, _ := session["entries"].([]any)
	for i, entrie := range slices.Backward(entries) {
		entry, _ := entrie.(map[string]any)
		if entry["type"] != "user" {
			continue
		}
		id, _ := entry["id"].(string)
		if userEntryID == "" || id == userEntryID {
			return i
		}
	}
	return -1
}

// 启动和合并检查点时都检查追加位置，避免旧检查点或同修订号的不同内容截断已回答的对话。
func runtimeUserAnchor(session map[string]any, turn *agentRuntimeTurn) (int, error) {
	anchor := findRuntimeUserAnchor(session, turn.UserEntryID)
	if turn.OperationID != "" && turn.Mode != "regenerate" {
		entries, _ := session["entries"].([]any)
		if anchor < 0 || anchor != len(entries)-1 {
			return -1, ErrSessionConflict
		}
	}
	if anchor < 0 {
		return -1, fmt.Errorf("agent runtime user entry not found")
	}
	return anchor, nil
}

// applyRuntimeUserEdit 供会话提交和重连时的回放基线共用。回放时不提前合并正在流式输出的回答。
func applyRuntimeUserEdit(entries []any, anchor int, turn *agentRuntimeTurn) {
	if turn.Mode == "regenerate" && turn.UserContent != "" {
		entry, _ := entries[anchor].(map[string]any)
		entry["content"] = turn.UserContent
		if turn.UserTimestamp > 0 {
			entry["timestamp"] = turn.UserTimestamp
		}
		if turn.UserBlockHTML != nil {
			if *turn.UserBlockHTML != "" {
				entry["blockHTML"] = *turn.UserBlockHTML
			} else {
				delete(entry, "blockHTML")
			}
		}
		if turn.UserReferences != nil {
			if len(*turn.UserReferences) > 0 {
				entry["references"] = *turn.UserReferences
			} else {
				delete(entry, "references")
			}
		}
		if turn.UserEditorContext != nil {
			entry["editorContext"] = turn.UserEditorContext
		} else {
			delete(entry, "editorContext")
		}
	}
}

func applyRuntimeTurnToSessionLocked(session map[string]any, turn *agentRuntimeTurn) error {
	if turn == nil {
		return nil
	}
	entries, _ := session["entries"].([]any)
	anchor, err := runtimeUserAnchor(session, turn)
	if err != nil {
		return err
	}
	applyRuntimeUserEdit(entries, anchor, turn)

	// 当前 turn 的 assistant 内容以 runtime 为权威；前端只补充 thinking/confirm/question 等 UI 条目。
	authoritative := make([]any, 0, len(turn.Delta)+1)
	for i, message := range turn.Delta {
		if message.Role != "assistant" {
			continue
		}
		entry := map[string]any{
			"id":        fmt.Sprintf("runtime_%s_%d", turn.TurnID, i),
			"type":      "assistant",
			"timestamp": turn.UpdatedAt,
		}
		if message.Content != "" {
			entry["content"] = message.Content
		}
		if message.ReasoningContent != "" {
			entry["reasoningContent"] = message.ReasoningContent
		}
		if message.NativeContent != nil {
			entry["nativeContent"] = message.NativeContent
		}
		if len(message.ResponseOutput) > 0 {
			entry["responseOutput"] = message.ResponseOutput
		}
		if message.ResponseOutputTokens > 0 {
			entry["responseOutputTokens"] = message.ResponseOutputTokens
		}
		if message.RoundID != "" {
			entry["roundID"] = message.RoundID
		}
		if len(message.ToolCalls) > 0 {
			calls := make([]map[string]any, 0, len(message.ToolCalls))
			for _, call := range message.ToolCalls {
				result := call.Result
				if result == "" {
					if call.State == "pending" {
						result = toolNotExecutedResult
					} else {
						result = toolUnknownResult
					}
				}
				persistedCall := map[string]any{
					"name":      call.Name,
					"arguments": call.Arguments,
					"result":    result,
					"state":     call.State,
				}
				if call.ID != "" {
					persistedCall["id"] = call.ID
				}
				if call.ArgumentsJSON != "" {
					persistedCall["argumentsJSON"] = call.ArgumentsJSON
				}
				if len(call.Attachments) > 0 {
					persistedCall["attachments"] = call.Attachments
				}
				if call.ProviderData != nil {
					persistedCall["providerData"] = call.ProviderData
				}
				if call.SourceNotebookIDs != nil {
					persistedCall["sourceNotebookIds"] = call.SourceNotebookIDs
				}
				calls = append(calls, persistedCall)
			}
			entry["toolCalls"] = calls
		}
		authoritative = append(authoritative, entry)
	}
	if turn.DraftContent != "" {
		draft := map[string]any{
			"id":        fmt.Sprintf("runtime_draft_%s", turn.TurnID),
			"type":      "assistant",
			"content":   turn.DraftContent,
			"timestamp": turn.UpdatedAt,
		}
		if turn.DraftRoundID != "" {
			draft["roundID"] = turn.DraftRoundID
		}
		authoritative = append(authoritative, draft)
	}

	// 托管任务由内核保存交互记录，重新生成时不能把旧回答中的卡片带入新一轮。
	merged := append([]any(nil), entries[:anchor+1]...)
	if turn.OperationID != "" {
		// 交互和快照在工具执行时依次记录，按模型轮次插回，避免后续轮次的确认卡片跑到第一轮之前。
		byRound := make(map[string][]SessionEntry)
		for _, interaction := range turn.Interactions {
			byRound[interaction.RoundID] = append(byRound[interaction.RoundID], interaction)
		}
		for _, raw := range authoritative {
			entry, _ := raw.(map[string]any)
			round, _ := entry["roundID"].(string)
			for _, interaction := range byRound[round] {
				merged = append(merged, interaction)
			}
			delete(byRound, round)
			merged = append(merged, raw)
		}
		// 异常中止时可能没有对应的 assistant。
		for _, interaction := range turn.Interactions {
			if _, ok := byRound[interaction.RoundID]; ok {
				merged = append(merged, interaction)
			}
		}
	} else {
		// 旧客户端提交的 UI 占位与模型协议消息并非一一对应，保留 UI 条目后按运行时顺序追加回答。
		for _, raw := range entries[anchor+1:] {
			entry, _ := raw.(map[string]any)
			switch entry["type"] {
			case "thinking", "confirm", "question", "snapshot", "rollback":
				merged = append(merged, raw)
			}
		}
		merged = append(merged, authoritative...)
	}

	existingSnapshots := map[string]bool{}
	for _, raw := range merged {
		entry, _ := raw.(map[string]any)
		if snapshotID, _ := entry["snapshotID"].(string); snapshotID != "" {
			existingSnapshots[snapshotID] = true
		}
	}
	for i, snapshotID := range turn.SnapshotIDs {
		if existingSnapshots[snapshotID] {
			continue
		}
		merged = append(merged, map[string]any{
			"id":         fmt.Sprintf("runtime_snapshot_%s_%d", turn.TurnID, i),
			"type":       "snapshot",
			"snapshotID": snapshotID,
		})
	}
	session["entries"] = merged
	if turn.PromptTokens > 0 || turn.CompletionTokens > 0 || turn.LastPromptTokens > 0 {
		session["promptTokens"] = turn.PromptTokens
		session["completionTokens"] = turn.CompletionTokens
		session["contextTokens"] = turn.LastPromptTokens
		session["contextCachedTokens"] = turn.CachedTokens
		session["contextLimit"] = turn.ContextLimit
		if turn.CompactionThreshold > 0 {
			session["compactionThreshold"] = turn.CompactionThreshold
		} else {
			delete(session, "compactionThreshold")
		}
		if len(turn.TokenBreakdown) > 0 {
			session["contextTokenBreakdown"] = turn.TokenBreakdown
		}
	}
	return nil
}

func backgroundBaseMatches(session map[string]any, turn *agentRuntimeTurn) bool {
	if numberToInt64(session["revision"]) != turn.BaseRevision {
		return false
	}
	_, err := runtimeUserAnchor(session, turn)
	return err == nil
}

// mergeRuntimeIntoSessionLocked 仅在 API 返回值中叠加未提交 turn，不直接改写 session.json。
func mergeRuntimeIntoSessionLocked(sessionID string, session map[string]any) error {
	runtime, err := loadRuntimeLocked(sessionID)
	if err != nil {
		return err
	}
	if runtime.ActiveTurn == nil {
		return nil
	}
	turn := runtime.ActiveTurn
	if committed, _ := session["lastCommittedTurnID"].(string); committed == turn.TurnID {
		return nil
	}

	if turn.OperationID != "" && !backgroundBaseMatches(session, turn) {
		return nil
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		return err
	}
	session["recoveryTurnID"] = turn.TurnID
	session["recoveryState"] = turn.State
	session["recoveryRevision"] = runtime.Revision
	return nil
}
