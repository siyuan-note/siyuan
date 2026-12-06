// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
)

type agentDeadlineWriter struct {
	*httptest.ResponseRecorder
	deadlines          []time.Time
	flushErr           error
	flushes            int
	blockUntilDeadline bool
}

func (w *agentDeadlineWriter) SetWriteDeadline(deadline time.Time) error {
	w.deadlines = append(w.deadlines, deadline)
	return nil
}

func (w *agentDeadlineWriter) FlushError() error {
	w.flushes++
	if w.blockUntilDeadline {
		if len(w.deadlines) == 0 || w.deadlines[len(w.deadlines)-1].IsZero() {
			return errors.New("blocking flush did not receive a deadline")
		}
		<-time.After(time.Until(w.deadlines[len(w.deadlines)-1]))
		return os.ErrDeadlineExceeded
	}
	return w.flushErr
}

func TestAPIContractAgentSSEDelivery(t *testing.T) {
	bundle, err := apicontract.BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range []agent.AgentEvent{
		{Type: "thinking", Reasoning: "compacting context", RoundID: "same-round"},
		{Type: "interrupted", Error: "consumer stalled"},
		{Type: "error", Error: "snapshot failure", SnapshotFailed: true},
		{Type: "error", Error: "other failure"},
		{Type: "usage", PromptTokens: 10, CompletionTokens: 3},
	} {
		writer := &agentDeadlineWriter{ResponseRecorder: httptest.NewRecorder()}
		c, _ := gin.CreateTestContext(writer)
		if err = writeAgentSSE(c, event); err != nil {
			t.Fatal(err)
		}
		if writer.flushes != 1 || len(writer.deadlines) != 2 || writer.deadlines[0].IsZero() ||
			!writer.deadlines[1].IsZero() {
			t.Fatalf("write deadline leaked into idle time: %+v", writer)
		}
		lines := strings.SplitN(strings.TrimSpace(writer.Body.String()), "\n", 2)
		if len(lines) != 2 {
			t.Fatalf("invalid frame: %s", writer.Body.String())
		}
		if err = bundle.ValidateSSEEvent("POST", "/api/ai/agent/chat", event.Type,
			[]byte(strings.TrimPrefix(lines[1], "data:"))); err != nil {
			t.Fatal(err)
		}
		if event.Type == "thinking" && !strings.Contains(writer.Body.String(), `"roundID":"same-round"`) {
			t.Fatal("compaction lost its round identity")
		}
		if event.Type == "error" && strings.Contains(writer.Body.String(), `"snapshotFailed":true`) != event.SnapshotFailed {
			t.Fatal("incorrect snapshot failure marker in error event")
		}
	}
}

func TestAPIContractAgentBuiltinRoundKeyDelivery(t *testing.T) {
	bundle, err := apicontract.BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	writer := &agentDeadlineWriter{ResponseRecorder: httptest.NewRecorder()}
	c, _ := gin.CreateTestContext(writer)
	if err = flushAgentSSE(c, func() error {
		return writeSSEEvent(c, "builtin_request", apicontract.AISSEBuiltinRequest{
			RequestKey: "paid-agent-round-key", TitleSnapshotID: "title-snapshot",
		})
	}); err != nil {
		t.Fatal(err)
	}
	lines := strings.SplitN(strings.TrimSpace(writer.Body.String()), "\n", 2)
	if writer.flushes != 1 || len(lines) != 2 || lines[0] != "event:builtin_request" ||
		!strings.Contains(lines[1], `"titleSnapshotId":"title-snapshot"`) {
		t.Fatalf("managed round key was not delivered before dispatch: %q", writer.Body.String())
	}
	if err = bundle.ValidateSSEEvent("POST", "/api/ai/agent/chat", "builtin_request",
		[]byte(strings.TrimPrefix(lines[1], "data:"))); err != nil {
		t.Fatal(err)
	}
}

func TestAPIContractAgentBuiltinMemoryMaterial(t *testing.T) {
	aiContractConfiguration(t)
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.AI.Load().Memory.Enabled = true
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/ai/builtin/prepare", nil)
	const original = "Prefer a short answer"
	save := apicontract.AIMemorySaveRequest{
		Revision: "missing", OperationID: "test-recall-original", Content: original,
		Kind: "preference", Subject: "user", Scope: "workspace", State: "active",
	}
	stored, err := model.SaveAIMemory(c.Request.Context(), save)
	if err != nil || !stored.Saved {
		t.Fatalf("save recall fixture: %v", err)
	}
	request := apicontract.AIAgentChatRequest{
		SessionID: "20261010121212-abcdefg", Model: model.BuiltinAIModelID, Message: "answer",
	}
	direct, err := builtinAIAgentHistory(c, request)
	if err != nil || direct.UsePreparedMemory || direct.MemoryContext != "" {
		t.Fatalf("direct chat must retrieve memory in the model loop: %+v (%v)", direct, err)
	}
	first, _, history, err := builtinAIAgentMaterial(c, request, nil)
	if err != nil || !strings.Contains(history.MemoryContext, original) {
		t.Fatalf("recall missing from disclosed material: %v", err)
	}
	stable, _, _, err := builtinAIAgentMaterial(c, request, nil)
	if err != nil || stable != first {
		t.Fatalf("unchanged recall did not match: %v", err)
	}
	save.ID, save.Revision, save.OperationID = stored.ID, stored.Revision, "test-recall-replacement"
	save.Content = "Prefer a detailed answer"
	if _, err := model.SaveAIMemory(c.Request.Context(), save); err != nil {
		t.Fatal(err)
	}
	changed, _, history, err := builtinAIAgentMaterial(c, request, nil)
	if err != nil || changed == first || !strings.Contains(history.MemoryContext, save.Content) ||
		strings.Contains(history.MemoryContext, original) {
		t.Fatalf("changed memory did not invalidate disclosed material: %v", err)
	}
	model.Conf.AI.Load().Memory.Enabled = false
	disabled, _, history, err := builtinAIAgentMaterial(c, request, nil)
	if err != nil || disabled == changed || history.MemoryContext != "" {
		t.Fatalf("disabled recall remained in disclosed material: %v", err)
	}
}

func TestAgentBuiltinStopUsesActiveRoundAndFencesSubsequentRequests(t *testing.T) {
	aiContractConfiguration(t)
	model.Conf.SetUser(&conf.User{UserId: "synthetic-agent-owner", UserToken: "synthetic-session"})
	session, err := model.CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	const root = "paid-agent-root-key"
	const app = "paid-agent-app"
	const sessionID = "paid-agent-session"
	initial := model.BuiltinAIRound{Session: session, RequestKey: root}
	ctx, cancel := context.WithCancelCause(context.Background())
	defer cancel(nil)
	operation := &builtinAgentOperation{initial: initial, cancel: cancel}
	sessionsMu.Lock()
	runningSessions[sessionID] = &runningSession{app: app, builtin: operation}
	sessionsMu.Unlock()
	t.Cleanup(func() {
		sessionsMu.Lock()
		delete(runningSessions, sessionID)
		sessionsMu.Unlock()
	})

	first, err := operation.nextRound()
	if err != nil || first.RequestKey != root {
		t.Fatalf("initial round key: %q (%v)", first.RequestKey, err)
	}
	second, err := operation.nextRound()
	if err != nil || second.RequestKey == root || !model.ValidBuiltinAIRequestKey(second.RequestKey) {
		t.Fatalf("tool continuation round key: %q (%v)", second.RequestKey, err)
	}
	if key, stop := stopBuiltinAgentOperation(session, "other-app", root); key != root || stop != nil {
		t.Fatalf("different app targeted the active round: %q", key)
	}
	if key, stop := stopBuiltinAgentOperation(model.BuiltinAICloudSession{}, app, root); key != root || stop != nil {
		t.Fatalf("different account session targeted the active round: %q", key)
	}
	for range 2 {
		key, stop := stopBuiltinAgentOperation(session, app, root)
		if key != second.RequestKey || stop == nil {
			t.Fatalf("stop should target the active round, got %q", key)
		}
		stop(context.Canceled)
	}
	if !errors.Is(ctx.Err(), context.Canceled) {
		t.Fatal("local operation was still running after stop")
	}
	if err = second.BeforeSend(); !errors.Is(err, context.Canceled) {
		t.Fatalf("stop did not fence the prepared round: %v", err)
	}
	if _, err = operation.nextRound(); !errors.Is(err, context.Canceled) {
		t.Fatalf("stopped operation opened another round: %v", err)
	}
	replay := &builtinAgentOperation{initial: initial}
	_, _ = replay.nextRound()
	round, err := replay.nextRound()
	if err != nil || round.RequestKey != second.RequestKey {
		t.Fatalf("same operation did not derive the same round key: %q (%v)", round.RequestKey, err)
	}
}

func TestAgentSSEPropagatesFlushFailureThroughGin(t *testing.T) {
	failure := errors.New("flush deadline exceeded")
	writer := &agentDeadlineWriter{ResponseRecorder: httptest.NewRecorder(), flushErr: failure}
	c, _ := gin.CreateTestContext(writer)
	if err := writeAgentSSE(c, agent.AgentEvent{Type: "content", Token: "accepted"}); !errors.Is(err, failure) {
		t.Fatalf("Gin swallowed the flush failure: %v", err)
	}
	if !writer.deadlines[len(writer.deadlines)-1].IsZero() {
		t.Fatal("failed flush left a write deadline")
	}
}

func TestAgentSSESupportsRecorderWithoutWriteDeadline(t *testing.T) {
	writer := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(writer)
	if err := writeAgentSSE(c, agent.AgentEvent{Type: "done", TurnID: "turn"}); err != nil {
		t.Fatal(err)
	}
	if writer.Code != http.StatusOK || !writer.Flushed {
		t.Fatalf("unsupported deadline prevented delivery: %#v", writer)
	}
}

func TestAPIContractAgentFlushDeadlineDrainsAndReleasesSession(t *testing.T) {
	aiContractConfiguration(t)
	model.Conf.Variables.Store(conf.NewVariables())
	model.Conf.AI.Load().MCP = nil
	const sessionID = "20261105120000-evt4242"
	if _, _, err := agent.SaveSessionState([]byte(`{"id":"` + sessionID + `","title":"stream","createdAt":1,"updatedAt":1,"entries":[{"id":"user","type":"user","content":"hello"}]}`)); err != nil {
		t.Fatal(err)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"partial\"}}]}\n\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	model.Conf.AI.Load().Providers = []*conf.Provider{{ID: "provider", Enabled: true,
		BaseURL: upstream.URL + "/v1", Protocol: "openai", APIKey: "test",
		Models: []*conf.Model{{ID: "model", Name: "model", Enabled: true}}}}
	engine := gin.New()
	engine.POST("/api/ai/agent/chat", agentChat)
	writer := &agentDeadlineWriter{ResponseRecorder: httptest.NewRecorder(), blockUntilDeadline: true}
	request := httptest.NewRequest("POST", "/api/ai/agent/chat", strings.NewReader(
		`{"sessionID":"`+sessionID+`","userEntryID":"user","contentRevision":1,"model":"model","message":"hello","language":"English"}`))
	engine.ServeHTTP(writer, request)
	if writer.flushes != 1 || !strings.Contains(writer.Body.String(), "event:turn") {
		t.Fatalf("route did not encounter the blocked turn flush: %s", writer.Body.String())
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		sessionsMu.Lock()
		_, running := runningSessions[sessionID]
		sessionsMu.Unlock()
		if !running {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("flush failure did not drain events and release the running session")
		}
		time.Sleep(10 * time.Millisecond)
	}
	session, err := agent.GetSession(sessionID)
	if err != nil {
		t.Fatal(err)
	}
	if session["recoveryTurnID"] == "" || session["recoveryTurnID"] == nil || session["recoveryState"] != "interrupted" {
		t.Fatalf("stream failure lost its recoverable turn: %#v", session)
	}
}
