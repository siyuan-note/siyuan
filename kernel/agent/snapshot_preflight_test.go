// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	kernelModel "github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAgentSnapshotPreflightKeepsReadsAndRejectsWritesBeforeConfirmation(t *testing.T) {
	setupToolRoundLimitAgentTest(t, 0)
	const name = "test_snapshot_preflight"
	const prerequisite = "Initialize the local data repository key first"
	util.Langs["en"][26] = prerequisite
	kernelModel.Conf.Lang = "en"
	var reads, writes, requests atomic.Int32
	tools.SetTool(name, &tools.Tool{
		Name: name, Source: "native",
		InputSchema:   tools.ToolSchema{Type: "object", Properties: map[string]tools.Property{"action": {Type: "string"}}},
		ActionEffects: map[string]tools.ToolEffects{"read": {LocalRead: true}, "write": {LocalWrite: true}},
		Handler: func(arguments map[string]any) (tools.CallToolResult, error) {
			if arguments["action"] == "write" {
				writes.Add(1)
			} else {
				reads.Add(1)
			}
			return tools.CallToolResult{Content: []tools.ContentItem{{Type: "text", Text: "read completed"}}}, nil
		},
	})
	t.Cleanup(func() { tools.RemoveTool(name) })
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempt := requests.Add(1)
		flusher := prepareTestStream(t, w)
		if attempt <= 2 {
			action := "write"
			if attempt == 2 {
				action = "read"
			}
			_, _ = fmt.Fprintf(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call-%d\",\"type\":\"function\",\"function\":{\"name\":%q,\"arguments\":%q}}]},\"finish_reason\":\"tool_calls\"}]}\n\n", attempt, name, `{"action":"`+action+`"}`)
			flusher.Flush()
		} else {
			writeTestStreamChunk(t, w, flusher, "Please initialize the key; reading succeeded")
		}
		writeTestStreamDone(t, w, flusher)
	}))
	defer server.Close()
	prerequisiteSeen, done := false, false
	for event := range AgentChat(context.Background(), util.NewAIClientWithModel("key", server.URL+"/v1", "test-model"), "openai", "test-model", "", 0,
		testSessionID, "user-1", 1, "read and edit", nil, "English", nil, EditorContext{}, nil, false,
		time.Second, 0, "", time.Second, time.Second) {
		if event.Type == "confirm" || event.Type == "snapshot" || event.Type == "error" {
			t.Errorf("unexpected event: %+v", event)
		}
		if event.Type == "tool_result" && strings.Contains(event.Result, prerequisite) {
			prerequisiteSeen = true
		}
		if event.Type == "done" {
			done = true
		}
	}
	if !prerequisiteSeen || !done || writes.Load() != 0 || reads.Load() != 1 || requests.Load() != 3 {
		t.Fatalf("preflight failed: prerequisite=%v done=%v writes=%d reads=%d requests=%d", prerequisiteSeen, done, writes.Load(), reads.Load(), requests.Load())
	}
	registration := &capabilityRegistration{ModelName: name, Tool: tools.GetTool(name)}
	repo := conf.NewRepo()
	repo.Key = []byte("initialized")
	kernelModel.Conf.Repo.Store(repo)
	if err := preflightCapabilitySnapshot(registration, "write"); err != nil {
		t.Fatal(err)
	}
}

func TestAgentSnapshotDryRunKeepsConfirmation(t *testing.T) {
	setupToolRoundLimitAgentTest(t, 0)
	kernelModel.Conf.Repo.Store(conf.NewRepo())
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		flusher := prepareTestStream(t, w)
		if requests.Add(1) == 1 {
			// 空路径由实际处理器拒绝，可区分权限确认后的参数校验和快照前置条件。
			_, _ = fmt.Fprintf(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"preview-call\",\"type\":\"function\",\"function\":{\"name\":\"asset\",\"arguments\":%q}}]},\"finish_reason\":\"tool_calls\"}]}\n\n", `{"action":"clean","path":"","dryRun":true}`)
			flusher.Flush()
		} else {
			writeTestStreamChunk(t, w, flusher, "Empty path rejected")
		}
		writeTestStreamDone(t, w, flusher)
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	confirmed, handled := false, false
	for event := range AgentChat(ctx, util.NewAIClientWithModel("key", server.URL+"/v1", "test-model"), "openai", "test-model", "", 0,
		testSessionID, "user-1", 1, "preview cleanup", nil, "English", nil, EditorContext{}, nil, false,
		time.Second, 0, "", time.Second, time.Second) {
		switch event.Type {
		case "confirm":
			accepted, err := ConfirmSession(event.ConfirmID, true, false)
			if err != nil || !accepted {
				t.Fatal(accepted, err)
			}
			confirmed = true
		case "snapshot", "error":
			t.Errorf("unexpected event: %+v", event)
		case "tool_result":
			handled = confirmed && strings.Contains(event.Result, "path must not be empty")
		}
	}
	if !handled {
		t.Fatalf("preview did not reach handler after confirmation (confirmed=%t)", confirmed)
	}
}

func TestAgentSnapshotFailureAfterConfirmationStopsWorkspaceWrite(t *testing.T) {
	setupToolRoundLimitAgentTest(t, 0)
	const name = "test_snapshot_abort"
	const prerequisite = "Initialize the local data repository key first"
	util.Langs["en"][26] = prerequisite
	kernelModel.Conf.Lang = "en"
	repo := conf.NewRepo()
	repo.Key = []byte("0123456789abcdef0123456789abcdef")
	kernelModel.Conf.Repo.Store(repo)
	var writes atomic.Int32
	tools.SetTool(name, &tools.Tool{
		Name: name, Source: "native",
		InputSchema:   tools.ToolSchema{Type: "object", Properties: map[string]tools.Property{"action": {Type: "string"}}},
		ActionEffects: map[string]tools.ToolEffects{"write": {LocalWrite: true}},
		Handler: func(map[string]any) (tools.CallToolResult, error) {
			writes.Add(1)
			return tools.CallToolResult{}, nil
		},
	})
	t.Cleanup(func() { tools.RemoveTool(name) })
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		flusher := prepareTestStream(t, w)
		_, _ = fmt.Fprintf(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"write-call\",\"type\":\"function\",\"function\":{\"name\":%q,\"arguments\":%q}}]},\"finish_reason\":\"tool_calls\"}]}\n\n", name, `{"action":"write"}`)
		flusher.Flush()
		writeTestStreamDone(t, w, flusher)
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var confirmation string
	var snapshotFailed bool
	for event := range AgentChat(ctx, util.NewAIClientWithModel("key", server.URL+"/v1", "test-model"), "openai", "test-model", "", 0,
		testSessionID, "user-1", 1, "read and edit", nil, "English", nil, EditorContext{}, nil, false,
		time.Second, 0, "", time.Second, time.Second) {
		switch event.Type {
		case "confirm":
			confirmation = event.ConfirmID
			kernelModel.Conf.Repo.Store(conf.NewRepo())
			if accepted, err := ConfirmSession(confirmation, true, false); err != nil || !accepted {
				t.Fatalf("approve tool: %v, %v", accepted, err)
			}
		case "snapshot", "done":
			t.Errorf("unexpected event after snapshot failure: %s", event.Type)
		case "error":
			snapshotFailed = event.SnapshotFailed && strings.Contains(event.Error, prerequisite)
		}
	}
	if confirmation == "" || !snapshotFailed || writes.Load() != 0 {
		t.Fatalf("snapshot abort: confirmed=%v failure=%v writes=%d", confirmation != "", snapshotFailed, writes.Load())
	}
	if accepted, err := ConfirmSession(confirmation, true, false); err != nil || accepted {
		t.Fatalf("expired confirmation was reusable: %v, %v", accepted, err)
	}
}
