// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"errors"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/88250/gulu"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const testSessionID = "20260715120000-abcdefg"

func useTestDataDir(t *testing.T) {
	t.Helper()
	original := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = original
		sessionLocks.Delete(testSessionID)
		sessionPermissionControllers.Delete(testSessionID)
	})
}

func marshalSession(t *testing.T, value any) []byte {
	t.Helper()
	data, err := gulu.JSON.MarshalJSON(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestSessionPinPersistenceAndOrdering(t *testing.T) {
	useTestDataDir(t)
	ids := []string{"20261020120000-aaaaaaa", "20261020120000-bbbbbbb", "20261020120000-ccccccc"}
	for i, id := range ids {
		_, _, err := SaveSessionState(marshalSession(t, map[string]any{
			"id": id, "title": "Session " + id, "createdAt": i + 1, "updatedAt": i + 10,
			"future": map[string]any{"keep": true}, "entries": []any{map[string]any{"type": "user", "content": "keep"}},
		}))
		if err != nil {
			t.Fatal(err)
		}
	}
	checkOrder := func(want []string) {
		t.Helper()
		got := []string{}
		for page := 1; page <= len(want); page++ {
			result := ListSessions(page, 1, "Session")
			if result.Total != len(want) || len(result.Sessions) != 1 {
				t.Fatalf("pagination: %+v", result)
			}
			got = append(got, result.Sessions[0].ID)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("order: %v != %v", got, want)
		}
	}
	checkOrder([]string{ids[2], ids[1], ids[0]})
	first, err := SetSessionPinned(ids[0], true)
	if err != nil || first <= 0 {
		t.Fatalf("pin: %d %v", first, err)
	}
	again, err := SetSessionPinned(ids[0], true)
	if err != nil || again != first {
		t.Fatalf("repeated pin changed timestamp: %d %v", again, err)
	}
	// Both timestamps may be equal; the stable ID tie-breaker gives the same expected order.
	if _, err = SetSessionPinned(ids[1], true); err != nil {
		t.Fatal(err)
	}
	checkOrder([]string{ids[1], ids[0], ids[2]})
	if err = os.Remove(sessionsIndexPath()); err != nil {
		t.Fatal(err)
	}
	checkOrder([]string{ids[1], ids[0], ids[2]})
	before, err := GetSession(ids[0])
	if err != nil {
		t.Fatal(err)
	}
	if numberToInt64(before["revision"]) != 1 || numberToInt64(before["updatedAt"]) != 10 || before["future"] == nil {
		t.Fatalf("pin changed conversation metadata: %#v", before)
	}
	// A client loaded before pinning must not clear it, even when it supplies a stale value explicitly.
	before["pinnedAt"] = int64(0)
	before["expectedRevision"] = int64(1)
	revision, saved, err := SaveSessionState(marshalSession(t, before))
	if err != nil || revision != 2 || numberToInt64(saved["pinnedAt"]) != first {
		t.Fatalf("stale save overwrote pin: %#v %v", saved, err)
	}
	if unpinned, err := SetSessionPinned(ids[0], false); err != nil || unpinned != 0 {
		t.Fatalf("unpin: %d %v", unpinned, err)
	}
	saved["expectedRevision"] = revision
	saved["pinnedAt"] = first
	_, saved, err = SaveSessionState(marshalSession(t, saved))
	if err != nil || numberToInt64(saved["pinnedAt"]) != 0 {
		t.Fatalf("stale save restored pin: %#v %v", saved, err)
	}
	checkOrder([]string{ids[1], ids[2], ids[0]})
	if err = DeleteSession(ids[1]); err != nil {
		t.Fatal(err)
	}
	checkOrder([]string{ids[2], ids[0]})
}

func TestSessionPinRejectsInvalidDataAndSurvivesConcurrentIndexReads(t *testing.T) {
	useTestDataDir(t)
	for _, id := range []string{"", "../outside", testSessionID} {
		if _, err := SetSessionPinned(id, true); err == nil {
			t.Fatalf("invalid or missing session accepted: %q", id)
		}
	}
	sessionPath := filepath.Join(sessionsDir(), testSessionID, "session.json")
	if err := os.MkdirAll(filepath.Dir(sessionPath), 0755); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"{", "null", `{"id":"different"}`} {
		if err := os.WriteFile(sessionPath, []byte(value), 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := SetSessionPinned(testSessionID, true); err == nil {
			t.Fatal("corrupt session accepted")
		}
		data, _ := os.ReadFile(sessionPath)
		if string(data) != value {
			t.Fatal("corrupt source overwritten")
		}
	}
	if err := os.Remove(sessionPath); err != nil {
		t.Fatal(err)
	}
	_, _, err := SaveSessionState(marshalSession(t, map[string]any{"id": testSessionID, "createdAt": 1}))
	if err != nil {
		t.Fatal(err)
	}
	var jobs sync.WaitGroup
	for i := 0; i < 12; i++ {
		jobs.Go(func() { ListSessions(1, 30, "") })
		jobs.Go(func() {
			if _, pinErr := SetSessionPinned(testSessionID, true); pinErr != nil {
				t.Error(pinErr)
			}
		})
	}
	jobs.Wait()
	result := ListSessions(1, 30, "")
	if len(result.Sessions) != 1 || result.Sessions[0].PinnedAt <= 0 {
		t.Fatalf("index lost pin: %+v", result)
	}
}

func TestSaveSessionRevisionConflictAndUnknownFields(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
		"future":    map[string]any{"enabled": true},
	}
	revision, _, err := SaveSessionState(marshalSession(t, base))
	if err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}
	path := filepath.Join(sessionsDir(), testSessionID, "session.json")
	legacyData, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var legacy map[string]any
	if err := gulu.JSON.UnmarshalJSON(legacyData, &legacy); err != nil {
		t.Fatal(err)
	}
	legacy["expectedRevision"] = int64(1)
	legacy["commitTurnID"] = "legacy-turn"
	legacy["recoveryTurnID"] = "legacy-turn"
	legacy["recoveryState"] = "interrupted"
	legacy["recoveryRevision"] = int64(99)
	legacy["agentRunning"] = true
	if err := os.WriteFile(path, marshalSession(t, legacy), 0644); err != nil {
		t.Fatal(err)
	}

	stale := map[string]any{
		"id":               testSessionID,
		"title":            "stale",
		"createdAt":        int64(1),
		"updatedAt":        int64(2),
		"entries":          base["entries"],
		"expectedRevision": int64(0),
	}
	revision, _, err = SaveSessionState(marshalSession(t, stale))
	if !errors.Is(err, ErrSessionConflict) || revision != 1 {
		t.Fatalf("expected revision conflict: revision=%d, err=%v", revision, err)
	}

	update := map[string]any{
		"id":                  testSessionID,
		"title":               "updated",
		"createdAt":           int64(1),
		"updatedAt":           int64(3),
		"entries":             base["entries"],
		"expectedRevision":    int64(1),
		"lastCommittedTurnID": "forged-turn",
	}
	revision, _, err = SaveSessionState(marshalSession(t, update))
	if err != nil || revision != 2 {
		t.Fatalf("save updated session failed: revision=%d, err=%v", revision, err)
	}
	session, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if session["title"] != "updated" || session["future"] == nil {
		t.Fatalf("session data was overwritten unexpectedly: %#v", session)
	}
	for _, key := range []string{"expectedRevision", "commitTurnID", "recoveryTurnID", "recoveryState", "recoveryRevision", "agentRunning"} {
		if _, ok := session[key]; ok {
			t.Fatalf("transient field %q was restored from legacy data: %#v", key, session)
		}
	}
	if _, ok := session["lastCommittedTurnID"]; ok {
		t.Fatalf("server-controlled commit marker was accepted from client data: %#v", session)
	}
}

func TestSessionPermissionCanBeRevoked(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":          testSessionID,
		"title":       "base",
		"createdAt":   int64(1),
		"updatedAt":   int64(1),
		"alwaysAllow": true,
		"entries":     []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}
	session, err := GetSession(testSessionID)
	if err != nil || session["permissionMode"] != AgentPermissionAllowSession {
		t.Fatalf("legacy session permission was not restored: session=%#v, err=%v", session, err)
	}
	controller, err := registerSessionPermissionController(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	defer unregisterSessionPermissionController(testSessionID, controller)
	if !controller.allowSession.Load() {
		t.Fatal("legacy session permission was not registered")
	}
	if err = SetSessionPermissionMode(testSessionID, AgentPermissionConfirm); err != nil {
		t.Fatal(err)
	}
	if controller.allowSession.Load() {
		t.Fatal("active session permission was not revoked")
	}
	turn := &agentRuntimeTurn{
		TurnID:       "20260715120001-permiss",
		Mode:         "append",
		UserEntryID:  "user-1",
		BaseRevision: 1,
		State:        "running",
	}
	if err = beginRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	if err = saveRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	session, err = GetSession(testSessionID)
	if err != nil || session["permissionMode"] != AgentPermissionConfirm {
		t.Fatalf("runtime checkpoint restored revoked permission: session=%#v, err=%v", session, err)
	}
	if err = SetSessionPermissionMode(testSessionID, AgentPermissionAllowSession); err != nil {
		t.Fatal(err)
	}
	if !controller.allowSession.Load() {
		t.Fatal("active session permission was not enabled")
	}
	if err = SetSessionPermissionMode(testSessionID, "invalid"); err == nil {
		t.Fatal("invalid session permission mode was accepted")
	}
}

func TestConfirmSessionPersistsAlwaysAllowBeforeAccepting(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}
	controller, err := registerSessionPermissionController(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	defer unregisterSessionPermissionController(testSessionID, controller)
	const confirmID = "test-permission-confirm"
	ch := make(chan confirmResult, 1)
	confirmChannelsMu.Lock()
	confirmChannels[confirmID] = &confirmWaiter{sessionID: testSessionID, ch: ch}
	confirmChannelsMu.Unlock()
	t.Cleanup(func() {
		confirmChannelsMu.Lock()
		delete(confirmChannels, confirmID)
		confirmChannelsMu.Unlock()
	})
	accepted, err := ConfirmSession(confirmID, true, true)
	if err != nil || !accepted {
		t.Fatalf("session confirmation was not accepted: accepted=%v, err=%v", accepted, err)
	}
	if !controller.allowSession.Load() {
		t.Fatal("session permission was not enabled before confirmation returned")
	}
	session, err := GetSession(testSessionID)
	if err != nil || session["permissionMode"] != AgentPermissionAllowSession {
		t.Fatalf("session permission was not persisted: session=%#v, err=%v", session, err)
	}
	result := <-ch
	if !result.approved || !result.always {
		t.Fatalf("unexpected confirmation result: %#v", result)
	}
}

func TestRuntimeRecoveryCommitDoesNotDuplicateHistory(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}

	turn := &agentRuntimeTurn{
		TurnID:           "20260715120001-abcdefg",
		Mode:             "append",
		UserEntryID:      "user-1",
		BaseRevision:     1,
		State:            "running",
		PromptTokens:     21,
		CompletionTokens: 8,
		LastPromptTokens: 13,
		CachedTokens:     5,
		ContextLimit:     128,
		TokenBreakdown:   map[string]int{"user": 3, "system": 10},
		Delta: []AgentMessage{{
			Role:             "assistant",
			Content:          "server authoritative content",
			ReasoningContent: "server authoritative reasoning",
			ToolCalls: []AgentToolCall{{
				ID:                "call-1",
				Name:              "external_write",
				Arguments:         map[string]any{"action": "write"},
				ArgumentsJSON:     "{\n  \"action\": \"write\"\n}",
				State:             "executing",
				SourceNotebookIDs: &[]string{},
			}},
		}},
	}
	if err := beginRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	if err := saveRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	uncommitted, err := HasUncommittedTurn(testSessionID)
	if err != nil || !uncommitted {
		t.Fatalf("active runtime turn was not detected: uncommitted=%v, err=%v", uncommitted, err)
	}
	canonical, err := GetSessionState(testSessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if entries := canonical["entries"].([]any); len(entries) != 1 {
		t.Fatalf("live runtime leaked into canonical session view: %#v", canonical)
	}

	raw, err := os.ReadFile(filepath.Join(sessionsDir(), testSessionID, "session.json"))
	if err != nil {
		t.Fatal(err)
	}
	var persisted map[string]any
	if err := gulu.JSON.UnmarshalJSON(raw, &persisted); err != nil {
		t.Fatal(err)
	}
	if entries := persisted["entries"].([]any); len(entries) != 1 {
		t.Fatalf("runtime changed canonical history: %#v", entries)
	}

	recovered, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	entries := recovered["entries"].([]any)
	if len(entries) != 2 || recovered["recoveryTurnID"] != turn.TurnID {
		t.Fatalf("runtime recovery was not overlaid correctly: %#v", recovered)
	}
	assistant := entries[1].(map[string]any)
	toolCalls := assistant["toolCalls"].([]map[string]any)
	toolCall := toolCalls[0]
	if toolCall["result"] != toolUnknownResult {
		t.Fatalf("executing external write must be restored with an explicit unknown result: %#v", toolCall)
	}
	if assistant["reasoningContent"] != "server authoritative reasoning" || toolCall["id"] != "call-1" ||
		toolCall["argumentsJSON"] != "{\n  \"action\": \"write\"\n}" {
		t.Fatalf("runtime did not preserve the complete assistant context: %#v", assistant)
	}
	if numberToInt64(recovered["promptTokens"]) != 21 || numberToInt64(recovered["completionTokens"]) != 8 ||
		numberToInt64(recovered["contextTokens"]) != 13 || numberToInt64(recovered["contextCachedTokens"]) != 5 ||
		numberToInt64(recovered["contextLimit"]) != 128 {
		t.Fatalf("runtime token metadata was not restored: %#v", recovered)
	}
	wrongCommit := map[string]any{}
	maps.Copy(wrongCommit, recovered)
	wrongCommit["expectedRevision"] = int64(1)
	wrongCommit["commitTurnID"] = "20260715120009-abcdefg"
	if revision, _, err := SaveSessionState(marshalSession(t, wrongCommit)); !errors.Is(err, ErrSessionConflict) || revision != 1 {
		t.Fatalf("mismatched runtime commit was accepted: revision=%d, err=%v", revision, err)
	}

	recovered["expectedRevision"] = int64(1)
	if revision, _, err := SaveSessionState(marshalSession(t, recovered)); !errors.Is(err, ErrRuntimeNotFinalized) || revision != 1 {
		t.Fatalf("running runtime turn was committed: revision=%d, err=%v", revision, err)
	}
	turn.State = "interrupted"
	if err := saveRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	recovered, err = GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	entries = recovered["entries"].([]any)
	entries[1].(map[string]any)["content"] = "client truncated content"
	recovered["expectedRevision"] = int64(1)
	revision, canonicalState, err := SaveSessionState(marshalSession(t, recovered))
	if err != nil || revision != 2 {
		t.Fatalf("commit recovered session failed: revision=%d, err=%v", revision, err)
	}
	if entries := canonicalState["entries"].([]any); entries[1].(map[string]any)["content"] != "server authoritative content" {
		t.Fatalf("save response did not return authoritative content: %#v", canonicalState)
	}
	committed, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := committed["recoveryTurnID"]; ok {
		t.Fatalf("transient recovery metadata was persisted: %#v", committed)
	}
	if entries := committed["entries"].([]any); len(entries) != 2 {
		t.Fatalf("recovered history was duplicated: %#v", entries)
	} else if entries[1].(map[string]any)["content"] != "server authoritative content" {
		t.Fatalf("client snapshot overwrote authoritative runtime content: %#v", entries[1])
	} else {
		assistant := entries[1].(map[string]any)
		toolCalls := assistant["toolCalls"].([]any)
		toolCall := toolCalls[0].(map[string]any)
		if assistant["reasoningContent"] != "server authoritative reasoning" || toolCall["id"] != "call-1" ||
			toolCall["argumentsJSON"] != "{\n  \"action\": \"write\"\n}" {
			t.Fatalf("committed session lost the complete assistant context: %#v", assistant)
		}
		if sources, ok := toolCall["sourceNotebookIds"].([]any); !ok || len(sources) != 0 {
			t.Fatalf("committed session lost the checked empty notebook scope: %#v", toolCall)
		}
	}
	repeatedCommit := map[string]any{}
	maps.Copy(repeatedCommit, committed)
	repeatedCommit["entries"].([]any)[1].(map[string]any)["content"] = "tampered repeated commit"
	// 模拟提交已落盘但响应丢失：客户端会携带旧修订号原样重试。
	repeatedCommit["expectedRevision"] = int64(1)
	repeatedCommit["commitTurnID"] = turn.TurnID
	if revision, canonicalState, err := SaveSessionState(marshalSession(t, repeatedCommit)); err != nil || revision != 2 {
		t.Fatalf("repeated commit was not idempotent: revision=%d, err=%v", revision, err)
	} else if entries := canonicalState["entries"].([]any); entries[1].(map[string]any)["content"] != "server authoritative content" {
		t.Fatalf("repeated commit did not return authoritative content: %#v", canonicalState)
	}
	committed, err = GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if entries := committed["entries"].([]any); entries[1].(map[string]any)["content"] != "server authoritative content" {
		t.Fatalf("repeated commit overwrote authoritative content: %#v", entries[1])
	}
	if uncommitted, err := HasUncommittedTurn(testSessionID); err != nil || uncommitted {
		t.Fatalf("committed runtime turn remained active: uncommitted=%v, err=%v", uncommitted, err)
	}
	if err := saveRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatalf("late runtime save should be ignored after commit: %v", err)
	}
	committed, err = GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := committed["recoveryTurnID"]; ok {
		t.Fatalf("late runtime save recreated a committed turn: %#v", committed)
	}

	if err := DeleteSession(testSessionID); err != nil {
		t.Fatal(err)
	}
	if err := saveRuntimeTurn(testSessionID, turn); err == nil {
		t.Fatal("late runtime save recreated a deleted session")
	}
	if _, err := os.Stat(filepath.Join(sessionsDir(), testSessionID)); !os.IsNotExist(err) {
		t.Fatalf("deleted session directory was recreated: %v", err)
	}
}

func TestRegenerateRuntimeRecoveryKeepsEditedUserContent(t *testing.T) {
	useTestDataDir(t)
	const editedBlockHTML = `<div data-node-id="edited">edited prompt</div>`
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries": []any{
			map[string]any{
				"id": "user-1", "type": "user", "content": "original prompt",
				"references":    []any{map[string]any{"id": "block-1", "title": "First block"}},
				"editorContext": map[string]any{"activeDocID": "old-doc"},
				"blockHTML":     `<div data-node-id="original">original prompt</div>`,
				"timestamp":     int64(1),
			},
			map[string]any{"id": "assistant-1", "type": "assistant", "content": "old answer"},
			map[string]any{"id": "user-2", "type": "user", "content": "later prompt"},
			map[string]any{"id": "assistant-2", "type": "assistant", "content": "later answer"},
		},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}

	turn := &agentRuntimeTurn{
		TurnID:       "20260715120008-abcdefg",
		Mode:         "regenerate",
		UserEntryID:  "user-1",
		UserContent:  "edited prompt",
		BaseRevision: 1,
		State:        "running",
		UpdatedAt:    2,
		Delta: []AgentMessage{{
			Role:    "assistant",
			Content: "new answer",
		}},
	}
	emptyReferences := []Reference{}
	turn.UserBlockHTML = new(editedBlockHTML)
	turn.UserReferences = &emptyReferences
	turn.UserEditorContext = &EditorContext{ActiveDocID: "new-doc"}
	startedAt := time.Now().UnixMilli()
	if err := beginRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	if turn.UserTimestamp < startedAt || turn.UserTimestamp > time.Now().UnixMilli() {
		t.Fatalf("edited user timestamp was not initialized at turn start: %d", turn.UserTimestamp)
	}
	userTimestamp := turn.UserTimestamp
	turn.State = "interrupted"
	if err := saveRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}

	recovered, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	entries := recovered["entries"].([]any)
	if timestamp := numberToInt64(entries[0].(map[string]any)["timestamp"]); timestamp != userTimestamp {
		t.Fatalf("recovered edit lost its send time: %d, want %d", timestamp, userTimestamp)
	}
	if len(entries) != 2 || entries[0].(map[string]any)["content"] != "edited prompt" ||
		entries[1].(map[string]any)["content"] != "new answer" {
		t.Fatalf("regenerated runtime was not recovered consistently: %#v", entries)
	}
	if _, ok := entries[0].(map[string]any)["references"]; ok {
		t.Fatalf("references removed by the edit were restored: %#v", entries[0])
	}
	if blockHTML := entries[0].(map[string]any)["blockHTML"]; blockHTML != editedBlockHTML {
		t.Fatalf("regenerated runtime lost edited block HTML: %#v", entries[0])
	}
	editorContext := entries[0].(map[string]any)["editorContext"].(*EditorContext)
	if editorContext.ActiveDocID != "new-doc" {
		t.Fatalf("regenerated editor context was not restored: %#v", entries[0])
	}
	recovered["expectedRevision"] = int64(1)
	revision, canonical, err := SaveSessionState(marshalSession(t, recovered))
	if err != nil || revision != 2 {
		t.Fatalf("commit recovered regenerate turn failed: revision=%d, err=%v", revision, err)
	}
	committedEntries := canonical["entries"].([]any)
	if timestamp := numberToInt64(committedEntries[0].(map[string]any)["timestamp"]); timestamp != userTimestamp {
		t.Fatalf("committed edit lost its send time: %d, want %d", timestamp, userTimestamp)
	}
	if len(committedEntries) != 2 || committedEntries[0].(map[string]any)["content"] != "edited prompt" {
		t.Fatalf("committed regenerate turn lost edited content: %#v", committedEntries)
	}
	if blockHTML := committedEntries[0].(map[string]any)["blockHTML"]; blockHTML != editedBlockHTML {
		t.Fatalf("committed regenerate turn lost edited block HTML: %#v", committedEntries[0])
	}
	committedEditorContext := committedEntries[0].(map[string]any)["editorContext"].(*EditorContext)
	if committedEditorContext.ActiveDocID != "new-doc" {
		t.Fatalf("committed regenerate turn lost editor context: %#v", committedEntries[0])
	}
	persisted, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	persistedEntries := persisted["entries"].([]any)
	if timestamp := numberToInt64(persistedEntries[0].(map[string]any)["timestamp"]); timestamp != userTimestamp {
		t.Fatalf("persisted edit lost its send time: %d, want %d", timestamp, userTimestamp)
	}
	if blockHTML := persistedEntries[0].(map[string]any)["blockHTML"]; blockHTML != editedBlockHTML {
		t.Fatalf("persisted regenerate turn lost edited block HTML: %#v", persistedEntries[0])
	}
	persistedEditorContext := persistedEntries[0].(map[string]any)["editorContext"].(map[string]any)
	if persistedEditorContext["activeDocID"] != "new-doc" {
		t.Fatalf("persisted regenerate turn lost editor context: %#v", persistedEntries[0])
	}
}

func TestRejectedNewSessionDoesNotCreateDirectory(t *testing.T) {
	useTestDataDir(t)
	const sessionID = "20260715120009-abcdefg"
	t.Cleanup(func() { sessionLocks.Delete(sessionID) })
	expectedRevision := int64(1)
	session := map[string]any{
		"id":               sessionID,
		"title":            "stale",
		"createdAt":        int64(1),
		"updatedAt":        int64(1),
		"entries":          []any{},
		"expectedRevision": expectedRevision,
	}
	if _, _, err := SaveSessionState(marshalSession(t, session)); !errors.Is(err, ErrSessionConflict) {
		t.Fatalf("expected revision conflict, got %v", err)
	}
	if _, err := os.Stat(filepath.Join(sessionsDir(), sessionID)); !os.IsNotExist(err) {
		t.Fatalf("rejected save created a session directory: %v", err)
	}
}

func TestSaveSessionRejectsCorruptExistingData(t *testing.T) {
	useTestDataDir(t)
	dir := filepath.Join(sessionsDir(), testSessionID)
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "session.json")
	if err := os.WriteFile(path, []byte("{"), 0644); err != nil {
		t.Fatal(err)
	}
	data := map[string]any{
		"id":        testSessionID,
		"title":     "replacement",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{},
	}
	if _, _, err := SaveSessionState(marshalSession(t, data)); err == nil {
		t.Fatal("corrupt existing session was overwritten")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != "{" {
		t.Fatalf("corrupt session changed unexpectedly: %q", raw)
	}
}

func TestBeginRuntimeTurnRejectsStaleRevision(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}
	turn := &agentRuntimeTurn{
		TurnID:       "20260715120002-abcdefg",
		Mode:         "append",
		UserEntryID:  "user-1",
		BaseRevision: 0,
		State:        "running",
	}
	if err := beginRuntimeTurn(testSessionID, turn); !errors.Is(err, ErrSessionConflict) {
		t.Fatalf("expected stale runtime revision to be rejected: %v", err)
	}
	if _, err := os.Stat(runtimePath(testSessionID)); !os.IsNotExist(err) {
		t.Fatalf("stale runtime turn was persisted: %v", err)
	}
}

func TestFinalizeOrphanedTurnMakesRuntimeRecoverable(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if revision, _, err := SaveSessionState(marshalSession(t, base)); err != nil || revision != 1 {
		t.Fatalf("save initial session failed: revision=%d, err=%v", revision, err)
	}
	turn := &agentRuntimeTurn{
		TurnID:       "20260715120003-abcdefg",
		Mode:         "append",
		UserEntryID:  "user-1",
		BaseRevision: 1,
		State:        "running",
		DraftContent: "partial response",
	}
	if err := beginRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
	runtimeBefore, err := loadRuntimeState(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if err := FinalizeOrphanedTurn(testSessionID); err != nil {
		t.Fatal(err)
	}
	runtimeAfter, err := loadRuntimeState(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if runtimeAfter.ActiveTurn == nil || runtimeAfter.ActiveTurn.State != "interrupted" {
		t.Fatalf("orphaned runtime was not finalized: %#v", runtimeAfter.ActiveTurn)
	}
	if runtimeAfter.Revision <= runtimeBefore.Revision {
		t.Fatalf("runtime revision did not advance: before=%d, after=%d", runtimeBefore.Revision, runtimeAfter.Revision)
	}
	if turnID, err := RecoverableTurnID(testSessionID); err != nil || turnID != turn.TurnID {
		t.Fatalf("finalized runtime was not reported as recoverable: turnID=%q, err=%v", turnID, err)
	}
	recovered, err := GetSession(testSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if recovered["recoveryState"] != "interrupted" || numberToInt64(recovered["recoveryRevision"]) != runtimeAfter.Revision {
		t.Fatalf("orphaned runtime recovery metadata is incomplete: %#v", recovered)
	}
	recovered["expectedRevision"] = int64(1)
	if revision, _, err := SaveSessionState(marshalSession(t, recovered)); err != nil || revision != 2 {
		t.Fatalf("commit finalized orphan failed: revision=%d, err=%v", revision, err)
	}
	if turnID, err := RecoverableTurnID(testSessionID); err != nil || turnID != "" {
		t.Fatalf("committed runtime remained recoverable: turnID=%q, err=%v", turnID, err)
	}
}

func TestRuntimeRejectsInvalidSessionID(t *testing.T) {
	useTestDataDir(t)
	turn := &agentRuntimeTurn{TurnID: "20260715120004-abcdefg", State: "running"}
	if err := beginRuntimeTurn("..", turn); err == nil {
		t.Fatal("invalid runtime session id was accepted")
	}
	if err := saveRuntimeTurn("..", turn); err == nil {
		t.Fatal("invalid runtime checkpoint session id was accepted")
	}
}

func TestGetSessionRejectsRuntimeWithoutUserAnchor(t *testing.T) {
	useTestDataDir(t)
	session := map[string]any{
		"id":        testSessionID,
		"title":     "base",
		"createdAt": int64(1),
		"updatedAt": int64(1),
		"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	if _, _, err := SaveSessionState(marshalSession(t, session)); err != nil {
		t.Fatal(err)
	}
	turn := &agentRuntimeTurn{
		TurnID:       "20260715120007-abcdefg",
		UserEntryID:  "missing-user",
		BaseRevision: 1,
		State:        "running",
	}
	if err := beginRuntimeTurn(testSessionID, turn); err == nil {
		t.Fatal("runtime without a user anchor was started")
	}
	turn.State = "interrupted"
	runtime := &agentRuntime{
		SchemaVersion: 1,
		Revision:      1,
		SessionID:     testSessionID,
		ActiveTurn:    turn,
	}
	if err := os.WriteFile(runtimePath(testSessionID), marshalSession(t, runtime), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := GetSession(testSessionID); err == nil {
		t.Fatal("runtime without a user anchor was silently ignored")
	}
}

func TestGetSessionRejectsIncompatibleRuntimeMetadata(t *testing.T) {
	tests := []struct {
		name    string
		runtime map[string]any
	}{
		{
			name: "future schema",
			runtime: map[string]any{
				"schemaVersion": 2,
				"sessionID":     testSessionID,
			},
		},
		{
			name: "different session",
			runtime: map[string]any{
				"schemaVersion": 1,
				"sessionID":     "20260715120008-abcdefg",
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useTestDataDir(t)
			session := map[string]any{
				"id":        testSessionID,
				"title":     "base",
				"createdAt": int64(1),
				"updatedAt": int64(1),
				"entries":   []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
			}
			if _, _, err := SaveSessionState(marshalSession(t, session)); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(runtimePath(testSessionID), marshalSession(t, test.runtime), 0644); err != nil {
				t.Fatal(err)
			}
			if _, err := GetSession(testSessionID); err == nil {
				t.Fatal("incompatible runtime metadata was accepted")
			}
		})
	}
}

func TestApplyRuntimePreservesUIOrderAndAppendsAuthoritativeAssistants(t *testing.T) {
	session := map[string]any{
		"entries": []any{
			map[string]any{"id": "user-1", "type": "user", "content": "hello"},
			map[string]any{"id": "thinking-1", "type": "thinking"},
			map[string]any{"id": "client-assistant-1", "type": "assistant", "content": "client one"},
			map[string]any{"id": "confirm-1", "type": "confirm"},
			map[string]any{"id": "client-assistant-2", "type": "assistant", "content": "client two"},
			map[string]any{"id": "rollback-1", "type": "rollback"},
		},
	}
	turn := &agentRuntimeTurn{
		TurnID:      "20260715120005-abcdefg",
		UserEntryID: "user-1",
		UpdatedAt:   1,
		Delta: []AgentMessage{
			{Role: "assistant", Content: "server one"},
			{Role: "assistant", Content: "server two"},
		},
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entries := session["entries"].([]any)
	wantTypes := []string{"user", "thinking", "confirm", "rollback", "assistant", "assistant"}
	if len(entries) != len(wantTypes) {
		t.Fatalf("unexpected merged entry count: %#v", entries)
	}
	for i, wantType := range wantTypes {
		entry := entries[i].(map[string]any)
		if entry["type"] != wantType {
			t.Fatalf("entry %d type: got=%v, want=%s", i, entry["type"], wantType)
		}
	}
	if entries[4].(map[string]any)["content"] != "server one" ||
		entries[5].(map[string]any)["content"] != "server two" {
		t.Fatalf("client assistant content was not replaced: %#v", entries)
	}
}

func TestApplyRuntimeDoesNotDependOnAssistantPlaceholderCount(t *testing.T) {
	session := map[string]any{
		"entries": []any{
			map[string]any{"id": "user-1", "type": "user", "content": "hello"},
			map[string]any{"id": "snapshot-1", "type": "snapshot"},
			map[string]any{"id": "thinking-1", "type": "thinking"},
			map[string]any{"id": "client-assistant-1", "type": "assistant"},
			map[string]any{"id": "thinking-2", "type": "thinking"},
			map[string]any{"id": "client-assistant-2", "type": "assistant", "content": "client final"},
		},
	}
	turn := &agentRuntimeTurn{
		TurnID:      "20260806190742-abcdefg",
		UserEntryID: "user-1",
		UpdatedAt:   1,
		Delta: []AgentMessage{
			{Role: "assistant", RoundID: "round-0", ToolCalls: []AgentToolCall{{Name: "block"}}},
			{Role: "assistant", RoundID: "round-1", Content: "first", ToolCalls: []AgentToolCall{{Name: "block"}}},
			{Role: "assistant", RoundID: "round-2", Content: "retry", ToolCalls: []AgentToolCall{{Name: "block"}}},
			{Role: "assistant", RoundID: "round-3", Content: "done"},
		},
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entries := session["entries"].([]any)
	wantTypes := []string{"user", "snapshot", "thinking", "thinking", "assistant", "assistant", "assistant", "assistant"}
	if len(entries) != len(wantTypes) {
		t.Fatalf("unexpected merged entry count: %#v", entries)
	}
	for i, wantType := range wantTypes {
		entry := entries[i].(map[string]any)
		if entry["type"] != wantType {
			t.Fatalf("entry %d type: got=%v, want=%s", i, entry["type"], wantType)
		}
	}
	for i, roundID := range []string{"round-0", "round-1", "round-2", "round-3"} {
		entry := entries[i+4].(map[string]any)
		if entry["roundID"] != roundID {
			t.Fatalf("authoritative assistant %d round: got=%v, want=%s", i, entry["roundID"], roundID)
		}
		if entry["id"] == "client-assistant-1" || entry["id"] == "client-assistant-2" {
			t.Fatalf("client assistant placeholder was retained: %#v", entry)
		}
	}
}

func TestApplyRegenerateRuntimeReplacesUserContent(t *testing.T) {
	const editedBlockHTML = `<div data-node-id="edited">edited prompt</div>`
	session := map[string]any{
		"entries": []any{
			map[string]any{
				"id": "user-1", "type": "user", "content": "original prompt",
				"blockHTML": `<div data-node-id="original">original prompt</div>`,
				"timestamp": int64(42),
			},
			map[string]any{"id": "assistant-1", "type": "assistant", "content": "old answer"},
			map[string]any{"id": "user-2", "type": "user", "content": "later prompt"},
			map[string]any{"id": "assistant-2", "type": "assistant", "content": "later answer"},
		},
	}
	turn := &agentRuntimeTurn{
		TurnID:        "20260715120007-abcdefg",
		Mode:          "regenerate",
		UserEntryID:   "user-1",
		UserContent:   "edited prompt",
		UserBlockHTML: new(editedBlockHTML),
		UpdatedAt:     1,
		Delta: []AgentMessage{{
			Role:    "assistant",
			Content: "new answer",
		}},
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entries := session["entries"].([]any)
	if len(entries) != 2 {
		t.Fatalf("regenerated history was not truncated: %#v", entries)
	}
	if timestamp := numberToInt64(entries[0].(map[string]any)["timestamp"]); timestamp != 42 {
		t.Fatalf("legacy runtime without a send time changed user timestamp: %d", timestamp)
	}
	if content := entries[0].(map[string]any)["content"]; content != "edited prompt" {
		t.Fatalf("edited user content was not restored: %v", content)
	}
	if blockHTML := entries[0].(map[string]any)["blockHTML"]; blockHTML != editedBlockHTML {
		t.Fatalf("edited user block HTML was not restored: %v", blockHTML)
	}
	if content := entries[1].(map[string]any)["content"]; content != "new answer" {
		t.Fatalf("regenerated assistant content was not restored: %v", content)
	}
}

func TestApplyRegenerateRuntimePreservesUneditedUserBlockHTML(t *testing.T) {
	const originalBlockHTML = `<div data-node-id="original">original prompt</div>`
	session := map[string]any{
		"entries": []any{
			map[string]any{
				"id": "user-1", "type": "user", "content": "original prompt",
				"blockHTML": originalBlockHTML,
				"timestamp": int64(42),
			},
		},
	}
	turn := &agentRuntimeTurn{
		TurnID:      "20260715120010-abcdefg",
		Mode:        "regenerate",
		UserEntryID: "user-1",
		UserContent: "original prompt",
		UpdatedAt:   1,
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entry := session["entries"].([]any)[0].(map[string]any)
	if timestamp := numberToInt64(entry["timestamp"]); timestamp != 42 {
		t.Fatalf("regenerate without an edit changed user send time: %d", timestamp)
	}
	if blockHTML := entry["blockHTML"]; blockHTML != originalBlockHTML {
		t.Fatalf("regenerate without an edit changed user block HTML: %#v", entry)
	}
}

func TestApplyRegenerateRuntimeClearsEditedUserBlockHTML(t *testing.T) {
	session := map[string]any{
		"entries": []any{
			map[string]any{
				"id": "user-1", "type": "user", "content": "original prompt",
				"blockHTML": `<div data-node-id="original">original prompt</div>`,
			},
		},
	}
	turn := &agentRuntimeTurn{
		TurnID:        "20260715120011-abcdefg",
		Mode:          "regenerate",
		UserEntryID:   "user-1",
		UserContent:   "edited prompt",
		UserBlockHTML: new(""),
		UpdatedAt:     1,
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entry := session["entries"].([]any)[0].(map[string]any)
	if _, ok := entry["blockHTML"]; ok {
		t.Fatalf("empty edited block HTML was not cleared: %#v", entry)
	}
}

func TestApplyRuntimeDistinguishesPendingAndExecutingTools(t *testing.T) {
	session := map[string]any{
		"entries": []any{map[string]any{"id": "user-1", "type": "user", "content": "hello"}},
	}
	turn := &agentRuntimeTurn{
		TurnID:      "20260715120006-abcdefg",
		UserEntryID: "user-1",
		Delta: []AgentMessage{{
			Role: "assistant",
			ToolCalls: []AgentToolCall{
				{
					Name: "not_started", State: "pending",
					Attachments: []AgentAttachment{{
						Type: "image", Path: "assets/image.png", DocumentID: "20260730120000-abcdefg",
					}},
				},
				{Name: "possibly_started", State: "executing"},
			},
		}},
	}
	if err := applyRuntimeTurnToSessionLocked(session, turn); err != nil {
		t.Fatal(err)
	}
	entries := session["entries"].([]any)
	calls := entries[1].(map[string]any)["toolCalls"].([]map[string]any)
	if calls[0]["result"] != toolNotExecutedResult {
		t.Fatalf("pending tool result is ambiguous: %#v", calls[0])
	}
	if calls[1]["result"] != toolUnknownResult {
		t.Fatalf("executing tool result was not protected against automatic retry: %#v", calls[1])
	}
	attachments, ok := calls[0]["attachments"].([]AgentAttachment)
	if !ok || len(attachments) != 1 || attachments[0].Path != "assets/image.png" {
		t.Fatalf("runtime attachment descriptor was not preserved: %#v", calls[0])
	}
}

func TestBackgroundAppendRequiresLastUser(t *testing.T) {
	useTestDataDir(t)
	base := map[string]any{"id": testSessionID, "entries": []any{
		map[string]any{"id": "first", "type": "user", "content": "first"},
		map[string]any{"type": "assistant", "content": "first answer"},
		map[string]any{"id": "second", "type": "user", "content": "second"},
		map[string]any{"type": "assistant", "content": "keep"},
	}}
	if _, _, err := SaveSessionState(marshalSession(t, base)); err != nil {
		t.Fatal(err)
	}
	turn := &agentRuntimeTurn{TurnID: "turn", OperationID: "op", Mode: "append", BaseRevision: 1, State: "running"}
	for _, id := range []string{"first", "second", "missing"} {
		turn.UserEntryID = id
		if err := beginRuntimeTurn(testSessionID, turn); !errors.Is(err, ErrSessionConflict) {
			t.Fatal(id, err)
		}
	}
	turn.UserEntryID = "first"
	if err := applyRuntimeTurnToSessionLocked(base, turn); !errors.Is(err, ErrSessionConflict) {
		t.Fatal("stale checkpoint truncated existing history", err)
	}
	turn.Mode = "regenerate"
	if err := beginRuntimeTurn(testSessionID, turn); err != nil {
		t.Fatal(err)
	}
}

func TestBackgroundRecoveryProtectsNewerSession(t *testing.T) {
	useTestDataDir(t)
	id := testSessionID
	base := map[string]any{"id": id, "entries": []any{map[string]any{"id": "user", "type": "user", "content": "question"}}}
	if _, _, err := SaveSessionState(marshalSession(t, base)); err != nil {
		t.Fatal(err)
	}
	turn := &agentRuntimeTurn{TurnID: "turn", OperationID: "op", Mode: "append", UserEntryID: "user", BaseRevision: 1, State: "running"}
	if err := beginRuntimeTurn(id, turn); err != nil {
		t.Fatal(err)
	}
	turn.State = "finished"
	turn.Delta = []AgentMessage{{Role: "assistant", Content: "background answer"}}
	if err := saveRuntimeTurn(id, turn); err != nil {
		t.Fatal(err)
	}
	base["entries"] = append(base["entries"].([]any), map[string]any{"id": "next", "type": "user", "content": "new question"})
	base["revision"] = 2
	if err := os.WriteFile(filepath.Join(sessionsDir(), id, "session.json"), marshalSession(t, base), 0644); err != nil {
		t.Fatal(err)
	}
	if err := CommitBackgroundTurn(id, "op", "turn", ""); !errors.Is(err, ErrSessionConflict) {
		t.Fatal(err)
	}
	view, err := GetSessionState(id, true)
	if err != nil || view["recoveryTurnID"] != nil || !reflect.DeepEqual(view["entries"], base["entries"]) {
		t.Fatal(view, err)
	}
	view["expectedRevision"] = 2
	view["commitTurnID"] = "turn"
	if _, _, err := SaveSessionState(marshalSession(t, view)); !errors.Is(err, ErrSessionConflict) {
		t.Fatal(err)
	}
	if err := FinalizeOrphanedTurn(id); err != nil {
		t.Fatal(err)
	}
	state, err := loadRuntimeState(id)
	if err != nil || state.ActiveTurn != nil || len(state.ConflictingTurns) != 1 || state.ConflictingTurns[0].Delta[0].Content != "background answer" {
		t.Fatal(state, err)
	}
	if _, _, err := SaveSessionState(marshalSession(t, view)); !errors.Is(err, ErrSessionConflict) {
		t.Fatal(err)
	}
	stored, err := GetSessionState(id, false)
	if err != nil || !reflect.DeepEqual(stored["entries"], base["entries"]) {
		t.Fatal(stored, err)
	}
	if err := beginRuntimeTurn(id, &agentRuntimeTurn{TurnID: "new", OperationID: "op2", Mode: "append", UserEntryID: "next", BaseRevision: 2, State: "running"}); err != nil {
		t.Fatal(err)
	}
}

func TestBackgroundInteractionOrderAndRecovery(t *testing.T) {
	useTestDataDir(t)
	id := testSessionID
	base := map[string]any{"id": id, "entries": []any{map[string]any{"id": "user", "type": "user", "content": "question"}}}
	if _, _, err := SaveSessionState(marshalSession(t, base)); err != nil {
		t.Fatal(err)
	}
	turn := &agentRuntimeTurn{TurnID: "turn", OperationID: "op", Mode: "append", UserEntryID: "user", BaseRevision: 1, State: "running"}
	if err := beginRuntimeTurn(id, turn); err != nil {
		t.Fatal(err)
	}
	turn.State = "finished"
	turn.Delta = []AgentMessage{{Role: "assistant", Content: "read", RoundID: "r1"}, {Role: "assistant", Content: "write", RoundID: "r2"}}
	turn.Interactions = []SessionEntry{{Type: "confirm", RoundID: "r2"}, {Type: "snapshot", RoundID: "r2", SnapshotID: "snap"}}
	if err := saveRuntimeTurn(id, turn); err != nil {
		t.Fatal(err)
	}
	view, err := GetSessionState(id, true)
	if err != nil {
		t.Fatal(err)
	}
	view["entries"] = nil
	view["commitTurnID"] = "turn"
	if _, _, err := SaveSessionState(marshalSession(t, view)); err != nil {
		t.Fatal(err)
	}
	stored, err := GetSessionState(id, false)
	if err != nil || stored["lastAgentOperationID"] != "op" {
		t.Fatal(stored, err)
	}
	entries := stored["entries"].([]any)
	if len(entries) != 5 {
		t.Fatal(entries)
	}
	for i, typ := range []string{"user", "assistant", "confirm", "snapshot", "assistant"} {
		entry := entries[i].(map[string]any)
		if entry["type"] != typ || (i >= 2 && entry["roundID"] != "r2") {
			t.Fatal(entries)
		}
	}
	stored["lastAgentOperationID"] = "forged"
	if _, snapshot, err := SaveSessionState(marshalSession(t, stored)); err != nil || snapshot["lastAgentOperationID"] != "op" {
		t.Fatal(snapshot, err)
	}
}
