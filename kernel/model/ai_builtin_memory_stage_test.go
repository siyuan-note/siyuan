// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type builtinMemoryStageTestServer struct {
	mu            sync.Mutex
	states        map[string]string
	retries       map[string]int
	sends         []string
	lookups       []string
	checkpointDir string
}

func startBuiltinMemoryStageFixture(t *testing.T) (BuiltinAIRound, *builtinMemoryStageTestServer) {
	t.Helper()
	setBuiltinAICloudTestUser(t, "memory-test-user", "local-test-session")
	workspace, temp, readOnly := util.WorkspaceDir, util.TempDir, util.ReadOnly
	t.Cleanup(func() {
		util.WorkspaceDir, util.TempDir, util.ReadOnly = workspace, temp, readOnly
	})
	util.WorkspaceDir, util.TempDir, util.ReadOnly = t.TempDir(), t.TempDir(), false
	Conf.CookieKey = "memory-test-workspace-secret"
	fixture := &builtinMemoryStageTestServer{
		states: map[string]string{}, retries: map[string]int{}, checkpointDir: filepath.Join(util.TempDir, "ai-memory-stages"),
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fixture.mu.Lock()
		defer fixture.mu.Unlock()
		decoder := json.NewDecoder(r.Body)
		encoder := json.NewEncoder(w)
		switch r.URL.Path {
		case "/apis/siyuan/ai/getAccount":
			_ = encoder.Encode(map[string]any{"code": 0, "data": apicontract.AIBuiltinAccount{
				ContractVersion: 1, AccountStatus: 1, StatusVersion: 1, Limits: &apicontract.AIBuiltinLimits{MaxOutputTokens: 256},
			}})
		case "/apis/siyuan/ai/getRequest":
			var request struct {
				RequestKey string `json:"requestKey"`
			}
			if err := decoder.Decode(&request); err != nil {
				t.Error(err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			fixture.lookups = append(fixture.lookups, request.RequestKey)
			w.Header().Set("Content-Type", "application/json")
			state := fixture.states[request.RequestKey]
			if state == "" {
				w.WriteHeader(http.StatusNotFound)
				_ = encoder.Encode(map[string]any{"code": -1, "data": map[string]any{"reason": "REQUEST_NOT_FOUND"}})
				return
			}
			_ = encoder.Encode(map[string]any{"code": 0, "data": map[string]any{
				"requestId": "test-receipt", "requestKey": request.RequestKey, "terminal": state != "PENDING", "billingState": state,
			}})
		case "/apis/siyuan/ai/stream":
			var request builtinAIGeneration
			if err := decoder.Decode(&request); err != nil || len(request.Messages) != 2 {
				t.Error("could not read test generation request")
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if !strings.HasPrefix(request.RequestKey, "memory:") || !ValidBuiltinAIRequestKey(request.RequestKey) {
				t.Error("invalid memory request key")
			}
			fixture.sends = append(fixture.sends, request.RequestKey)
			prompt := request.Messages[1].Content
			response := "protected memory result"
			switch {
			case strings.HasPrefix(prompt, "Return only JSON {"):
				response = `{"intent":"remember","terms":[]}`
			case strings.Contains(prompt, "Return ONLY JSON {\"actions\":"):
				response = `{"actions":[]}`
			}
			filename := strings.TrimPrefix(request.RequestKey, "memory:") + ".checkpoint"
			data, err := os.ReadFile(filepath.Join(fixture.checkpointDir, filename))
			if err != nil || len(data) == 0 || bytes.Contains(data, []byte(prompt)) {
				t.Error("protected request marker missing or contains plaintext when sending")
			}
			if (prompt == "fail before admission" || response == `{"actions":[]}`) && fixture.retries[request.RequestKey] == 0 {
				fixture.retries[request.RequestKey]++
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusServiceUnavailable)
				_ = encoder.Encode(map[string]any{"code": -1, "data": map[string]any{"reason": "SERVICE_UNAVAILABLE"}})
				return
			}
			w.Header().Set("Content-Type", "text/event-stream")
			send := func(name string, data map[string]any) {
				_, _ = fmt.Fprintf(w, "event: %s\ndata: ", name)
				_ = encoder.Encode(data)
				_, _ = fmt.Fprintln(w)
			}
			send("accepted", map[string]any{"requestId": "test-receipt", "requestKey": request.RequestKey, "priceVersion": "test-price"})
			send("content", map[string]any{"text": response})
			if prompt == "still pending upstream" {
				fixture.states[request.RequestKey] = "PENDING"
				return
			}
			send("output_done", map[string]any{"finishReason": "stop", "generationState": "OUTPUT_DONE"})
			fixture.states[request.RequestKey] = "SETTLED"
			if prompt != "lost committed response" {
				send("billing", map[string]any{
					"requestId": "test-receipt", "requestKey": request.RequestKey, "terminal": true, "billingState": "SETTLED",
				})
			}
		default:
			t.Error("unexpected request")
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	t.Cleanup(server.Close)
	endpoint, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	builtinAICloudHTTP = newBuiltinAIHTTPClient(builtinAILoopbackTransport{endpoint: endpoint})
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	return BuiltinAIRound{Session: session, StatusVersion: 1, ReasoningEffort: "disabled", MaxOutputTokens: 256}, fixture
}

func (fixture *builtinMemoryStageTestServer) keys() (sends, lookups []string) {
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	return slices.Clone(fixture.sends), slices.Clone(fixture.lookups)
}

func TestBuiltinAIMemoryUsesSharedMaintenanceAndResumesUnacceptedStage(t *testing.T) {
	cfg := setupAIMemoryTest(t)
	round, fixture := startBuiltinMemoryStageFixture(t)
	Conf.Sync.Store(conf.NewSync())
	Conf.System.Store(&conf.System{ID: "test-device"})
	cfg.Memory.ModelID = BuiltinAIModelID
	cfg.Memory.ReasoningEffort = "none"
	cfg.Memory.BuiltinDefault = &conf.BuiltinAIDefault{
		ModelID: BuiltinAIModelID, UserID: round.Session.userID, WorkspaceDir: util.WorkspaceDir,
		DeviceID: "test-device", StatusVersion: round.StatusVersion,
	}
	Conf.AI.Store(cfg)
	ctx := context.Background()
	req := apicontract.AIMemoryMaintainRequest{Text: "I always use local synthetic notes", OperationID: "workflow-resume"}
	digest, preview, _, err := PreviewBuiltinMemoryMaintain(ctx, req)
	if err != nil || preview != req.Text {
		t.Fatalf("prepare: %q, %v", preview, err)
	}
	if _, err = StartAIMemory(ctx, req, false); BuiltinAIErrorReason(err) != "FORBIDDEN" {
		t.Fatalf("maintenance without explicit consent: %v", err)
	}
	authorized := ContextWithBuiltinMemoryConsent(ctx, round, digest)
	changed := req
	changed.Text += ". Different material."
	if _, err = StartAIMemory(authorized, changed, false); BuiltinAIErrorReason(err) != "FORBIDDEN" {
		t.Fatalf("maintenance with mismatched consent: %v", err)
	}
	if sends, _ := fixture.keys(); len(sends) != 0 {
		t.Fatalf("unauthorized generation: %v", sends)
	}
	wait := func() apicontract.AIMemoryTaskData {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			task, lookupErr := GetAIMemoryTask(req.OperationID)
			if lookupErr != nil {
				t.Fatal(lookupErr)
			}
			if task.State != "queued" && task.State != "running" {
				return task
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("maintenance did not complete")
		return apicontract.AIMemoryTaskData{}
	}
	if _, err = StartAIMemory(authorized, req, false); err != nil {
		t.Fatal(err)
	}
	if state := wait(); state.State != "failed" || state.Error != "SERVICE_UNAVAILABLE" {
		t.Fatalf("expected staged failure: %#v", state)
	}
	if _, err = StartAIMemory(authorized, req, false); err != nil {
		t.Fatal(err)
	}
	if state := wait(); state.State != "completed" {
		t.Fatalf("expected staged retry to complete: %#v", state)
	}
	sends, _ := fixture.keys()
	if len(sends) != 3 || sends[0] == sends[1] || sends[1] != sends[2] {
		t.Fatalf("keywords must settle once, proposal reuses the unaccepted key: %v", sends)
	}
	Conf.SetUser(&conf.User{UserId: "other-memory-test-user", UserToken: "other-local-test-session"})
	otherSession, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	round.Session = otherSession
	authorized = ContextWithBuiltinMemoryConsent(ctx, round, digest)
	if _, err = StartAIMemory(authorized, req, false); BuiltinAIErrorReason(err) != "STATUS_CHANGED" {
		t.Fatalf("account switch reused a selected model: %v", err)
	}
	if _, err = GetAIMemoryTask(req.OperationID); err == nil {
		t.Fatal("the prior account's task was visible after switch")
	}
	if sends, _ = fixture.keys(); len(sends) != 3 {
		t.Fatalf("generation after switch: %v", sends)
	}
}

func TestBuiltinMemoryStageCheckpointsAreAccountBoundAndSurviveSessionRestart(t *testing.T) {
	round, fixture := startBuiltinMemoryStageFixture(t)
	ctx := context.Background()
	const operation = "manual:stage-recovery"
	const prompt = "private user source marker"
	text, err := completeBuiltinMemoryStage(ctx, round, operation, "keywords", prompt)
	if err != nil || text != "protected memory result" {
		t.Fatalf("first stage completion = %q, %v", text, err)
	}
	sends, lookups := fixture.keys()
	if len(sends) != 1 || !slices.Equal(sends, lookups) {
		t.Fatalf("first stage keys = %v, lookups = %v", sends, lookups)
	}
	filename := strings.TrimPrefix(sends[0], "memory:") + ".checkpoint"
	path := filepath.Join(fixture.checkpointDir, filename)
	data, err := os.ReadFile(path)
	if err != nil || bytes.Contains(data, []byte(prompt)) || bytes.Contains(data, []byte(text)) {
		t.Fatal("finished checkpoint is not protected")
	}
	secret := Conf.CookieKey
	Conf.SetUser(&conf.User{UserId: "another-memory-user", UserToken: "other-test-session"})
	if _, err = completeBuiltinMemoryStage(ctx, round, operation, "keywords", prompt); BuiltinAIErrorReason(err) != "STATUS_CHANGED" {
		t.Fatal("stale account could reuse the checkpoint")
	}
	Conf = NewAppConf()
	Conf.CookieKey = secret
	Conf.SetUser(&conf.User{UserId: "memory-test-user", UserToken: "new-local-test-session"})
	round.Session, err = CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	text, err = completeBuiltinMemoryStage(ctx, round, operation, "keywords", prompt)
	if err != nil || text != "protected memory result" {
		t.Fatalf("stage unavailable after session restart: %v", err)
	}
	if _, err = completeBuiltinMemoryStage(ctx, round, operation, "keywords", "changed material"); err == nil {
		t.Fatal("same operation accepted different material")
	}
	sends, lookups = fixture.keys()
	if len(sends) != 1 || len(lookups) != 1 {
		t.Fatalf("cached or unauthorized request reached cloud: %v %v", sends, lookups)
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err = completeBuiltinMemoryStage(ctx, round, operation, "keywords", prompt); err == nil {
		t.Fatal("missing checkpoint should leave the committed stage unavailable")
	}
	sends, lookups = fixture.keys()
	if len(sends) != 1 || len(lookups) != 2 || lookups[0] != lookups[1] {
		t.Fatalf("discarded checkpoint changed the original billing key: %v %v", sends, lookups)
	}
}

func TestBuiltinMemoryStageInterruptedRetryOnlySendsUnacceptedOriginalKey(t *testing.T) {
	round, fixture := startBuiltinMemoryStageFixture(t)
	ctx := context.Background()
	const operation = "conversation:stage-retry"
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "keywords", "fail before admission"); BuiltinAIErrorReason(err) != "SERVICE_UNAVAILABLE" {
		t.Fatalf("unexpected error before admission: %v", err)
	}
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "keywords", "fail before admission"); err != nil {
		t.Fatal(err)
	}
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "proposal", "lost committed response"); err != errBuiltinMemoryStageOutputUnavailable {
		t.Fatalf("unexpected lost-response error: %v", err)
	}
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "proposal", "lost committed response"); err == nil ||
		!strings.Contains(err.Error(), "local response is unavailable") {
		t.Fatalf("the committed stage could be resent: %v", err)
	}
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "overview", "still pending upstream"); BuiltinAIErrorReason(err) != "SETTLEMENT_PENDING" {
		t.Fatalf("unexpected interrupted-pending error: %v", err)
	}
	if _, err := completeBuiltinMemoryStage(ctx, round, operation, "overview", "still pending upstream"); BuiltinAIErrorReason(err) != "SETTLEMENT_PENDING" {
		t.Fatalf("pending stage was not blocked by lookup: %v", err)
	}
	sends, lookups := fixture.keys()
	if len(sends) != 4 || len(lookups) != 8 || sends[0] != sends[1] || sends[1] == sends[2] || sends[2] == sends[3] ||
		lookups[2] != lookups[3] || lookups[3] != lookups[4] || lookups[5] != lookups[6] || lookups[6] != lookups[7] {
		t.Fatalf("retries were not tied to their original stage: sends=%v lookups=%v", sends, lookups)
	}
}

func TestBuiltinMemoryStageCanceledAndReadOnlyNeverReachCloud(t *testing.T) {
	round, fixture := startBuiltinMemoryStageFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := completeBuiltinMemoryStage(ctx, round, "manual:safe-guard", "keywords", "source"); err != context.Canceled {
		t.Fatalf("cancelled input error = %v", err)
	}
	util.ReadOnly = true
	if _, err := completeBuiltinMemoryStage(context.Background(), round, "manual:safe-guard", "keywords", "source"); BuiltinAIErrorReason(err) != "FORBIDDEN" {
		t.Fatalf("read-only input error = %v", err)
	}
	sends, lookups := fixture.keys()
	if len(sends) != 0 || len(lookups) != 0 {
		t.Fatal("unauthorized request reached the cloud")
	}
}
