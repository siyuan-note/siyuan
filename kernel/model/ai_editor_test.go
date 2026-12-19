// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAIEditorBuiltinProviderUsesAuthorizedMaterialsAndSharedDefaults(t *testing.T) {
	setBuiltinAICloudTestUser(t, "editor-test-user", "editor-test-session")
	cfg := conf.NewAI()
	cfg.Editing.MaxCompletionTokens = 12
	cfg.Editing.MaxHistoryMessages = 2
	Conf.AI.Store(cfg)
	requests := make(chan builtinAIGeneration, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request builtinAIGeneration
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		requests <- request
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprintf(w, "event: accepted\ndata: {\"requestId\":\"editor-test\",\"requestKey\":%q,\"priceVersion\":\"test\"}\n\n", request.RequestKey)
		fmt.Fprint(w, "event: content\ndata: {\"text\":\"  ok  \"}\n\nevent: output_done\ndata: {\"finishReason\":\"stop\",\"generationState\":\"OUTPUT_DONE\"}\n\n")
		fmt.Fprintf(w, "event: billing\ndata: {\"requestId\":\"editor-test\",\"requestKey\":%q,\"billingState\":\"SETTLED\",\"terminal\":true}\n\n", request.RequestKey)
	}))
	defer server.Close()
	endpoint, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	builtinAICloudHTTP = newBuiltinAIHTTPClient(builtinAILoopbackTransport{endpoint: endpoint})
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err = NewAIEditorChatStream(ctx, nil, "unchecked", "", nil, AIEditorChatOptions{ModelID: BuiltinAIModelID}); BuiltinAIErrorReason(err) != "FORBIDDEN" || len(requests) != 0 {
		t.Fatal("built-in editor sent without prepared materials")
	}

	round := BuiltinAIRound{Session: session, StatusVersion: 3, RequestKey: "editor-original", ReasoningEffort: "disabled", MaxOutputTokens: 96}
	stream, err := NewAIEditorChatStream(ctx, nil, "unchecked", "another action", []AIEditorMessage{
		{Role: "user", Content: "old"},
		{Role: "assistant", Content: "  reply  "},
		{Role: "system", Content: "disallowed"},
	}, AIEditorChatOptions{
		ModelID: BuiltinAIModelID, Builtin: &AIEditorBuiltinMaterial{Prompt: "approved prompt", Round: round},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	chunk, err := stream.Recv()
	if err != nil || len(chunk.Choices) != 1 || chunk.Choices[0].Delta.Content != "  ok  " {
		t.Fatalf("unexpected editor stream output: %+v, %v", chunk, err)
	}
	request := <-requests
	if request.ModelKey != BuiltinAIModel || request.RequestKey != round.RequestKey || request.StatusVersion != 3 ||
		request.ReasoningEffort != "disabled" || request.MaxOutputTokens != 12 || len(request.Messages) != 3 ||
		request.Messages[0].Content != aiEditorSystemPrompt || request.Messages[1].Content != "reply" ||
		request.Messages[2].Content != "approved prompt" {
		t.Fatalf("editor request did not preserve authorized materials and defaults: %+v", request)
	}

	legacyAIChat.clear()
	t.Cleanup(legacyAIChat.clear)
	scope := newLegacyAIChatScope()
	_, generation, _ := legacyAIChat.begin(scope)
	legacyAIChat.remember(scope, generation, "private legacy history", "private legacy response")
	round.RequestKey = "legacy-original"
	result, err := ChatGPTWithBuiltinRound(ctx, "approved legacy prompt", round, true)
	if err != nil || result != "ok" {
		t.Fatalf("legacy completion = %q, %v", result, err)
	}
	request = <-requests
	history, _, _ := legacyAIChat.begin(scope)
	if request.RequestKey != round.RequestKey || request.MaxOutputTokens != 12 || len(request.Messages) != 1 ||
		request.Messages[0].Content != "approved legacy prompt" || len(history) != 2 {
		t.Fatalf("legacy completion mixed with cached history or lost editor defaults: %+v", request)
	}
}

func TestLegacyAIChatHistoryFencesStaleReplies(t *testing.T) {
	setBuiltinAICloudTestUser(t, "first-user", "test-session")
	workspace := util.WorkspaceDir
	util.WorkspaceDir = t.TempDir()
	t.Cleanup(func() { util.WorkspaceDir = workspace })
	var history legacyAIChatHistory
	first := newLegacyAIChatScope()
	first.recipient = [32]byte{1}
	messages, pending, current := history.begin(first)
	if !current || len(messages) != 0 {
		t.Fatalf("first recipient contains old context: %v", messages)
	}
	history.remember(first, pending, "first prompt", "first reply")
	messages, _, current = history.begin(first)
	if !current || !slices.Equal(messages, []string{"first prompt", "first reply"}) {
		t.Fatalf("same recipient lost history: %v", messages)
	}
	second := first
	second.recipient = [32]byte{2}
	messages, next, current := history.begin(second)
	history.remember(first, pending, "late prompt", "late reply")
	if !current || len(messages) != 0 {
		t.Fatalf("recipient switch leaked old context: %v", messages)
	}
	history.remember(second, next, "second prompt", "second reply")
	Conf.SetUser(&conf.User{UserId: "second-user", UserToken: "other-test-session"})
	afterSwitch := newLegacyAIChatScope()
	afterSwitch.recipient = second.recipient
	messages, pending, current = history.begin(afterSwitch)
	history.remember(second, next, "stale account prompt", "stale account reply")
	if !current || len(messages) != 0 {
		t.Fatalf("account switch leaked recipient history: %v", messages)
	}
	history.clear()
	history.remember(afterSwitch, pending, "cleared prompt", "cleared reply")
	messages, _, current = history.begin(afterSwitch)
	if !current || len(messages) != 0 {
		t.Fatalf("late response repopulated cleared history: %v", messages)
	}
	Conf.AI.Store(conf.NewAI())
	if _, _, current = history.begin(afterSwitch); current {
		t.Fatal("an outdated configuration could read conversation history")
	}
}

func TestAIEditorZeroTemperature(t *testing.T) {
	cfg := setupAIMemoryTest(t)
	cfg.Memory.Enabled = false
	cfg.Editing.ModelID = cfg.Providers[0].Models[0].ID
	cfg.Editing.Temperature = 0
	cfg.Providers[0].Protocol = util.OpenAIProtocolChatCompletions
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if payload["temperature"] != float64(0) {
			t.Errorf("editing zero temperature lost: %#v", payload)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n")
	}))
	defer server.Close()
	cfg.Providers[0].BaseURL = server.URL + "/v1"
	stream, err := NewAIEditorChatStream(context.Background(), nil, "hello", "", nil, AIEditorChatOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	for {
		_, err = stream.Recv()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestAIEditorActionsCRUD(t *testing.T) {
	useTestLocalDir(t, t.TempDir())
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = oldDataDir
	})

	actions, err := GetAIEditorActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 0 {
		t.Fatalf("unexpected initial actions: %#v", actions)
	}

	actionText := "First line\n\"quoted\" & <tag>\nLast line"
	saved, err := SaveAIEditorAction(&AIEditorAction{Name: "Format", Action: actionText})
	if err != nil {
		t.Fatal(err)
	}
	if !ast.IsNodeIDPattern(saved.ID) {
		t.Fatalf("invalid generated action ID: %q", saved.ID)
	}

	actions, err = GetAIEditorActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 1 || actions[0].ID != saved.ID || actions[0].Action != actionText {
		t.Fatalf("saved action changed: %#v", actions)
	}

	updatedText := "Updated\n\nAction"
	updated, err := SaveAIEditorAction(&AIEditorAction{ID: saved.ID, Name: "Updated", Action: updatedText})
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != saved.ID || updated.Action != updatedText {
		t.Fatalf("unexpected updated action: %#v", updated)
	}

	nameOnly, err := SaveAIEditorAction(&AIEditorAction{Name: "Name only"})
	if err != nil {
		t.Fatal(err)
	}
	actions, err = GetAIEditorActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 2 || actions[0].ID != saved.ID || actions[1].ID != nameOnly.ID {
		t.Fatalf("action order changed: %#v", actions)
	}

	if err = RemoveAIEditorAction(saved.ID); err != nil {
		t.Fatal(err)
	}
	if err = RemoveAIEditorAction(saved.ID); err != nil {
		t.Fatal(err)
	}
	actions, err = GetAIEditorActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 1 || actions[0].ID != nameOnly.ID {
		t.Fatalf("unexpected actions after removal: %#v", actions)
	}
}

func TestMigrateLegacyAIEditorActions(t *testing.T) {
	tests := []struct {
		name       string
		legacyData any
	}{
		{
			name: "array",
			legacyData: []any{
				map[string]any{"name": "Existing", "memo": "Existing action"},
				map[string]any{"name": "Migrated", "memo": "Line 1\nLine 2"},
			},
		},
		{
			name:       "JSON string",
			legacyData: `[{"name":"Migrated","memo":"Line 1\nLine 2"}]`,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useTestLocalDir(t, t.TempDir())
			oldDataDir := util.DataDir
			util.DataDir = t.TempDir()
			defer func() {
				util.DataDir = oldDataDir
			}()

			if test.name == "array" {
				if _, err := SaveAIEditorAction(&AIEditorAction{Name: "Existing", Action: "Existing action"}); err != nil {
					t.Fatal(err)
				}
			}
			if err := SetLocalStorage(map[string]any{legacyAIEditorActionsStorageKey: test.legacyData}); err != nil {
				t.Fatal(err)
			}

			actions, err := GetAIEditorActions()
			if err != nil {
				t.Fatal(err)
			}
			wantCount := 1
			if test.name == "array" {
				wantCount = 2
			}
			if len(actions) != wantCount {
				t.Fatalf("unexpected migrated actions: %#v", actions)
			}
			migrated := actions[len(actions)-1]
			if migrated.Name != "Migrated" || migrated.Action != "Line 1\nLine 2" {
				t.Fatalf("legacy action changed during migration: %#v", migrated)
			}
			if _, ok := GetLocalStorage()[legacyAIEditorActionsStorageKey]; ok {
				t.Fatal("legacy AI editor actions were not removed")
			}
		})
	}
}

func TestAIEditorActionsInvalidDataIsNotOverwritten(t *testing.T) {
	tests := []struct {
		name string
		data []byte
	}{
		{name: "invalid JSON", data: []byte(`{"version":`)},
		{name: "future version", data: []byte(`{"version":2,"actions":[]}`)},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useTestLocalDir(t, t.TempDir())
			oldDataDir := util.DataDir
			util.DataDir = t.TempDir()
			defer func() {
				util.DataDir = oldDataDir
			}()

			dataPath := aiEditorActionsPath()
			if err := os.MkdirAll(filepath.Dir(dataPath), 0755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(dataPath, test.data, 0644); err != nil {
				t.Fatal(err)
			}

			if _, err := GetAIEditorActions(); err == nil {
				t.Fatal("expected invalid data error")
			}
			if _, err := SaveAIEditorAction(&AIEditorAction{Name: "Must not be saved"}); err == nil {
				t.Fatal("expected save to reject invalid data")
			}
			current, err := os.ReadFile(dataPath)
			if err != nil {
				t.Fatal(err)
			}
			if string(current) != string(test.data) {
				t.Fatalf("invalid data was overwritten: %s", current)
			}
		})
	}
}

func TestAIEditorActionsInvalidLegacyDataIsRetained(t *testing.T) {
	useTestLocalDir(t, t.TempDir())
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = oldDataDir
	})

	if err := SetLocalStorage(map[string]any{legacyAIEditorActionsStorageKey: "{"}); err != nil {
		t.Fatal(err)
	}
	if _, err := GetAIEditorActions(); err == nil {
		t.Fatal("expected invalid legacy data error")
	}
	if _, ok := GetLocalStorage()[legacyAIEditorActionsStorageKey]; !ok {
		t.Fatal("invalid legacy AI editor actions were removed")
	}
}

func TestAIEditorActionsReadOnlyMigration(t *testing.T) {
	useTestLocalDir(t, t.TempDir())
	oldDataDir, oldReadOnly := util.DataDir, util.ReadOnly
	util.DataDir, util.ReadOnly = t.TempDir(), true
	t.Cleanup(func() {
		util.DataDir, util.ReadOnly = oldDataDir, oldReadOnly
	})

	if err := SetLocalStorage(map[string]any{
		legacyAIEditorActionsStorageKey: []any{
			map[string]any{"name": "Read only", "memo": "Legacy action"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	actions, err := GetAIEditorActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 1 || actions[0].Name != "Read only" {
		t.Fatalf("legacy action is unavailable in read-only mode: %#v", actions)
	}
	if _, err = os.Stat(aiEditorActionsPath()); !os.IsNotExist(err) {
		t.Fatalf("read-only migration wrote the synchronized file: %v", err)
	}
	if _, ok := GetLocalStorage()[legacyAIEditorActionsStorageKey]; !ok {
		t.Fatal("read-only migration removed legacy AI editor actions")
	}
}
