// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBuiltinAIHistoryReadsLegacyClockResultWithEncryptedNotebook(t *testing.T) {
	useTestDataDir(t)
	boxID := "20261122121023-m4vdsaj"
	configDir := filepath.Join(util.DataDir, boxID, ".siyuan")
	if err := os.MkdirAll(configDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "conf.json"), []byte(`{"encrypted":true}`), 0644); err != nil {
		t.Fatal(err)
	}

	clock := AgentToolCall{
		Name: "system", State: "finished", Arguments: map[string]any{"action": "current_time"},
		ArgumentsJSON: `{ "action": "current_time" }`, Result: wrapToolOutput("2026-12-06T20:51:00+08:00"),
	}
	changedResult := clock
	changedResult.Result = wrapToolOutput("2026-12-06T20:51:00+08:00\nunverified text")
	changedArgs := clock
	changedArgs.ArgumentsJSON = `{"action":"current_time","extra":"unverified text"}`
	checked := changedResult
	checked.SourceNotebookIDs = &[]string{boxID}
	for _, sample := range []struct {
		name    string
		call    AgentToolCall
		wantErr error
	}{
		{name: "clock", call: clock},
		{name: "unverified result", call: changedResult, wantErr: errUnverifiedAgentToolHistory},
		{name: "unverified arguments", call: changedArgs, wantErr: errUnverifiedAgentToolHistory},
		{name: "recorded provenance", call: checked},
	} {
		t.Run(sample.name, func(t *testing.T) {
			data := marshalSession(t, map[string]any{
				"id": testSessionID, "title": "History", "createdAt": 1, "updatedAt": 2,
				"entries": []SessionEntry{
					{Type: "user", Content: "What date is it?"},
					{Type: "assistant", ToolCalls: []AgentToolCall{sample.call}},
					{Type: "user", Content: "What about tomorrow?"},
				},
			})
			if _, _, err := SaveSessionState(data); err != nil {
				t.Fatal(err)
			}
			history, err := ReadBuiltinAIHistory(testSessionID)
			if !errors.Is(err, sample.wantErr) {
				t.Fatalf("unexpected history admission error: %v", err)
			}
			if sample.call.SourceNotebookIDs != nil &&
				(len(history.NotebookIDs) != 1 || history.NotebookIDs[0] != boxID) {
				t.Fatalf("lost the recorded encrypted notebook scope: %v", history.NotebookIDs)
			}
		})
	}
}

func TestBuiltinAIImagesMustMatchRequestOrAuthorizedToolResult(t *testing.T) {
	first := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("original")}
	replacement := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("changed")}
	history := BuiltinAIHistory{latestImages: []AgentAttachment{first}}
	history.BindImages()
	original, _ := buildAttachmentMessage([]AgentAttachment{first})
	changed, _ := buildAttachmentMessage([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{original}) {
		t.Fatal("request image was refused")
	}
	if history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("an image replaced during the request was allowed")
	}
	history.allowToolImages([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("authorized tool image did not become available to the common Agent loop")
	}
}
