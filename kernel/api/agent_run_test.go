// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
)

// 通过两条独立的 HTTP 连接验证，不能用读完全部数据后才返回的 Recorder 模拟断线重连。
func TestAPIContractAgentBackgroundRun(t *testing.T) {
	for n, mode := range []string{"offline", "watch", "stop", "shutdown", "early", "question", "confirm", "timeout", "regenerate", "old-user", "browser", "browser-stop"} {
		t.Run(mode, func(t *testing.T) {
			aiContractConfiguration(t)
			model.Conf.Variables.Store(conf.NewVariables())
			model.Conf.Repo.Store(conf.NewRepo())
			interactive := mode == "question" || mode == "confirm"
			model.Conf.AI.Load().MCP = nil
			id := fmt.Sprintf("20261105120000-bg%05d", n)
			defer func() {
				sessionsMu.Lock()
				delete(pendingAgentStops, apicontract.AIAgentRunRequest{SessionID: id, OperationID: "original"})
				sessionsMu.Unlock()
			}()
			op := `{"sessionID":"` + id + `","operationID":"original"}`
			launch := `{"sessionID":"` + id + `","operationID":"original","userEntryID":"user","contentRevision":1,"model":"model","message":"hello","language":"English"}`
			browser := mode == "browser" || mode == "browser-stop"
			if browser {
				launch = strings.TrimSuffix(launch, "}") + `,"frontendCapabilities":[{"id":"native/frontend/read_test","description":"Read test value","source":"native","inputSchema":{"type":"object"},"effects":{},"generation":1}]}`
			}
			previous := ""
			if mode == "old-user" {
				previous = `,{"type":"assistant","content":"answered"},{"type":"user","id":"later","content":"keep"},{"type":"assistant","content":"later answer"}`
			}
			if mode == "regenerate" {
				previous = `,{"type":"assistant","content":"old answer"}`
				launch = strings.Replace(launch, `"message":"hello"`, `"regenerate":true,"message":"new request"`, 1)
			}
			if mode == "timeout" {
				model.Conf.AI.Load().Agent.SessionTimeout = 2
			}
			if _, _, err := agent.SaveSessionState([]byte(`{"id":"` + id + `","title":"test","entries":[{"id":"user","type":"user","content":"hello"}` + previous + `]}`)); err != nil {
				t.Fatal(err)
			}
			var calls atomic.Int32
			finish := make(chan struct{}, 1)
			cancelled := make(chan struct{}, 1)
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				round := calls.Add(1)
				w.Header().Set("Content-Type", "text/event-stream")
				if (interactive || browser) && round == 1 {
					name, args := "question", `{"questions":[{"header":"Choice","question":"Which?","options":[]}]}`
					if browser {
						var request struct {
							Tools []struct{ Function struct{ Name string } }
						}
						if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
							t.Error(err)
							return
						}
						name, args = "", "{}"
						for _, tool := range request.Tools {
							if strings.HasPrefix(tool.Function.Name, "frontend__native_frontend_read_test") {
								name = tool.Function.Name
							}
						}
						if name == "" {
							t.Error("missing browser tool")
							return
						}
					}
					if mode == "confirm" {
						name, args = "asset", `{"action":"clean","path":"","dryRun":true}`
					}
					fmt.Fprintf(w, `data: {"choices":[{"index":0,"delta":{"content":"first","tool_calls":[{"index":0,"id":"choice","type":"function","function":{"name":%q,"arguments":%q}}]},"finish_reason":"tool_calls"}]}`+"\n\ndata: [DONE]\n\n", name, args)
					return
				}
				fmt.Fprint(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"first\"}}]}\n\n")
				w.(http.Flusher).Flush()
				select {
				case <-finish:
					fmt.Fprint(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\" second\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
				case <-r.Context().Done():
					cancelled <- struct{}{}
				case <-time.After(10 * time.Second):
					t.Error("upstream leaked")
				}
			}))
			defer provider.Close()
			model.Conf.AI.Load().Providers = []*conf.Provider{{ID: "provider", Enabled: true, BaseURL: provider.URL + "/v1", Protocol: "openai", APIKey: "test", Models: []*conf.Model{{ID: "model", Name: "model", Enabled: true}}}}
			engine := gin.New()
			engine.POST("/chat", agentChat)
			engine.POST("/watch", agentWatchRun)
			engine.POST("/question", agentChatQuestion)
			engine.POST("/confirm", agentChatConfirm)
			engine.POST("/stop", agentStopRun)
			engine.POST("/claim", agentClaimBrowserCapability)
			engine.POST("/result", agentChatBrowserCapabilityResult)
			engine.POST("/get", getSession)
			engine.POST("/save", saveSession)
			server := httptest.NewServer(engine)
			defer server.Close()
			defer func() {
				sessionsMu.Lock()
				current := runningSessions[id]
				sessionsMu.Unlock()
				if current != nil && current.run != nil {
					current.stop(context.Canceled)
					<-current.run.finished
				}
			}()
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			post := func(path, body string, code int) *http.Response {
				t.Helper()
				req, err := http.NewRequestWithContext(ctx, "POST", server.URL+path, strings.NewReader(body))
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("Content-Type", "application/json")
				app := path
				if path == "/claim" || path == "/result" {
					app = "/chat"
				}
				req.Header.Set("X-SiYuan-App-ID", app)
				resp, err := server.Client().Do(req)
				if err != nil {
					t.Fatal(err)
				}
				if resp.StatusCode != code {
					resp.Body.Close()
					t.Fatalf("%s status %d", path, resp.StatusCode)
				}
				return resp
			}
			read := func(resp *http.Response) string {
				t.Helper()
				defer resp.Body.Close()
				data, err := io.ReadAll(resp.Body)
				if err != nil {
					t.Fatal(err)
				}
				return string(data)
			}
			first := func(r *bufio.Reader) {
				t.Helper()
				for {
					line, err := r.ReadString('\n')
					if err != nil {
						t.Fatal("missing first chunk:", err)
					}
					if strings.Contains(line, "first") {
						return
					}
					if strings.HasPrefix(line, "event:error") {
						msg, _ := r.ReadString('\n')
						t.Fatal(msg)
					}
				}
			}
			if mode == "old-user" {
				finish <- struct{}{}
				if data := read(post("/chat", launch, 200)); !strings.Contains(data, "event:error") || calls.Load() != 0 {
					t.Fatal("old user reached provider", data)
				}
				session, err := agent.GetSessionState(id, false)
				if err != nil || session["revision"] != float64(1) || !strings.Contains(fmt.Sprint(session["entries"]), "later answer") {
					t.Fatal(session, err)
				}
				return
			}
			if mode == "early" {
				read(post("/stop", op, 200))
				if data := read(post("/chat", launch, 200)); !strings.Contains(data, `"code":-1`) || calls.Load() != 0 {
					t.Fatalf("stop before launch: %s", data)
				}
				return
			}
			original := post("/chat", launch, 200)
			defer original.Body.Close()
			if browser {
				reader := bufio.NewReader(original.Body)
				callID := readBackgroundBrowserCall(t, reader, func(confirmID string) {
					read(post("/confirm", `{"confirmID":"`+confirmID+`","approved":true}`, 200))
				})
				claim := strings.TrimSuffix(op, "}") + `,"callID":"` + callID + `"}`
				if mode == "browser-stop" {
					read(post("/stop", op, 200))
					read(post("/claim", claim, 409))
					if _, err := io.ReadAll(reader); err != nil || calls.Load() != 1 {
						t.Fatal("unexpected continuation after stop", err)
					}
					return
				}
				read(post("/claim", claim, 200))
				read(post("/claim", claim, 409))
				read(post("/result", `{"callID":"`+callID+`","result":"ready"}`, 200))
				finish <- struct{}{}
				data, err := io.ReadAll(reader)
				if err != nil || !strings.Contains(string(data), "event:done") || calls.Load() != 2 {
					t.Fatal(string(data), err)
				}
				return
			}
			first(bufio.NewReader(original.Body))
			original.Body.Close()
			sessionsMu.Lock()
			running := runningSessions[id]
			sessionsMu.Unlock()
			if running == nil || running.run == nil {
				t.Fatal("disconnect lost the run")
			}
			if data := read(post("/get", `{"id":"`+id+`"}`, 200)); !strings.Contains(data, `"agentOperationID":"original"`) {
				t.Fatal(data)
			} else if mode == "regenerate" && (!strings.Contains(data, "new request") || strings.Contains(data, "old answer")) {
				t.Fatal(data)
			}
			read(post("/chat", launch, 409))
			read(post("/save", `{"id":"`+id+`","entries":[]}`, 409))
			read(post("/stop", strings.Replace(op, "original", "stale", 1), 409))
			var observer *http.Response
			var reader *bufio.Reader
			if mode != "offline" {
				observer = post("/watch", op, 200)
				defer observer.Body.Close()
				reader = bufio.NewReader(observer.Body)
				first(reader)
			}
			switch mode {
			case "question", "confirm":
				var card struct {
					QuestionID string `json:"questionID"`
					ConfirmID  string `json:"confirmID"`
				}
				for card.QuestionID == "" && card.ConfirmID == "" {
					line, err := reader.ReadString('\n')
					if err != nil {
						t.Fatal("missing interaction", err)
					}
					if strings.HasPrefix(line, "event:tool_result") {
						msg, _ := reader.ReadString('\n')
						t.Fatalf("tool bypassed interaction: %s", msg)
					}
					if strings.HasPrefix(line, "data:") {
						_ = json.Unmarshal([]byte(line[5:]), &card)
					}
				}
				answer := `{"questionID":"` + card.QuestionID + `","answers":["second option"]}`
				if mode == "confirm" {
					answer = `{"confirmID":"` + card.ConfirmID + `","approved":false}`
				}
				read(post("/"+mode, answer, 200))
				read(post("/"+mode, answer, 409))
				finish <- struct{}{}
			case "timeout":
				// 内核总超时应独立于任一订阅连接。
			case "stop":
				read(post("/stop", op, 200))
				read(post("/stop", op, 200))
			case "shutdown":
				resume, err := model.OnAgentShutdown(ctx)
				defer resume()
				if err != nil {
					t.Fatal(err)
				}
			default:
				finish <- struct{}{}
			}
			select {
			case <-running.run.finished:
			case <-ctx.Done():
				t.Fatal("operation did not finish")
			}
			if reader != nil {
				data, err := io.ReadAll(reader)
				if err != nil {
					t.Fatal(err)
				}
				if mode == "watch" || interactive || mode == "regenerate" {
					if interactive && !strings.Contains(string(data), "event:interaction_closed") {
						t.Fatal(string(data))
					}
					if !strings.Contains(string(data), " second") || !strings.Contains(string(data), "event:done") {
						t.Fatal(string(data))
					}
				} else {
					select {
					case <-cancelled:
					case <-ctx.Done():
						t.Fatal("stop did not close upstream")
					}
				}
			}
			read(post("/watch", op, 409))
			if data := read(post("/get", `{"id":"`+id+`"}`, 200)); !strings.Contains(data, `"lastAgentOperationID":"original"`) {
				t.Fatal("missing committed operation", data)
			}
			session, err := agent.GetSessionState(id, false)
			if err != nil || session["lastCommittedTurnID"] != running.turnID || session["lastAgentOperationID"] != "original" || session["revision"] != float64(2) {
				t.Fatalf("commit: %#v %v", session, err)
			}
			if (mode == "offline" || mode == "watch") && !strings.Contains(fmt.Sprint(session["entries"]), "first second") {
				t.Fatalf("missing offline reply: %#v", session)
			}
			failure, _ := session["lastAgentFailure"].(map[string]any)
			if mode == "timeout" && failure["reason"] != "timeout" {
				t.Fatalf("missing timeout: %v", failure)
			}
			if (mode == "stop" || mode == "shutdown") && failure["userEntryID"] != "user" {
				t.Fatalf("missing interruption: %v", failure)
			}
			if mode == "offline" && failure != nil {
				t.Fatal(failure)
			}
			expected := int32(1)
			if interactive {
				expected = 2
				status := "submitted"
				if mode == "confirm" {
					status = "rejected"
				}
				if !strings.Contains(fmt.Sprint(session["entries"]), status) || (mode == "question" && !strings.Contains(fmt.Sprint(session["entries"]), "second option")) {
					t.Fatal(session["entries"])
				}
			}
			if calls.Load() != expected {
				t.Fatalf("duplicate generation: %d", calls.Load())
			}
		})
	}
}

func TestAgentRunReplay(t *testing.T) {
	aiContractConfiguration(t)
	ctx, cancel := context.WithCancelCause(context.Background())
	defer cancel(nil)
	run := newAgentRun("task", cancel, func() bool { return true })
	emit := func(event agent.AgentEvent) {
		t.Helper()
		if err := run.emit(event, event.Type == "done"); err != nil {
			t.Fatal(err)
		}
	}
	emit(agent.AgentEvent{Type: "turn", TurnID: "origin"})
	// 慢订阅者可以丢掉旧片段，但仍要收到本轮标识和最终结果。
	for range maxAgentReplayFrames + 1 {
		run.publish("content", agentFrame{data: []byte(": replay\n\n")}, false)
	}
	if len(run.frames) > maxAgentReplayFrames || run.first == 0 {
		t.Fatal("replay window is unbounded")
	}
	// 单帧超过上限时不得挤掉待处理的问题，也不能截断审批参数后继续执行。
	emit(agent.AgentEvent{Type: "question", QuestionID: "pending"})
	large := agentFrame{data: make([]byte, maxAgentReplayBytes+1)}
	if err := run.publish("content", large, false); err != nil {
		t.Fatal(err)
	}
	if run.size+len(run.turn.data) > maxAgentReplayBytes || run.pending < run.first {
		t.Fatal("oversized event lost the pending interaction or exceeded the budget")
	}
	emit(agent.AgentEvent{Type: "interaction_closed", CallID: "pending", Result: "submitted"})
	if err := run.publish("confirm", large, false); err == nil {
		t.Fatal("oversized confirmation silently accepted")
	}
	short := newAgentRun("error", cancel, func() bool { return true })
	if err := short.publish("error", large, true); err != nil || !short.closed || short.size > maxAgentReplayBytes || len(short.frames) != 1 || !strings.Contains(string(short.frames[0].data), "event:error") {
		t.Fatal("missing bounded terminal event", err)
	}
	run.publish("content", agentFrame{data: make([]byte, maxAgentReplayBytes-len(run.turn.data))}, false)
	emit(agent.AgentEvent{Type: "question", QuestionID: "stale-question"})
	emit(agent.AgentEvent{Type: "interaction_closed", CallID: "stale-question", Result: "submitted"})
	emit(agent.AgentEvent{Type: "browser_capability_call", CallID: "owner-only", CapabilityID: "private-capability"})
	if err := run.notifyBuiltin(apicontract.AISSEBuiltinRequest{RequestKey: "billing-key"}); err != nil {
		t.Fatal(err)
	}
	emit(agent.AgentEvent{Type: "content", Token: "final"})
	emit(agent.AgentEvent{Type: "done", TurnID: "origin"})
	if run.size > maxAgentReplayBytes {
		t.Fatal("replay byte limit exceeded")
	}
	for _, owner := range []bool{false, true} {
		writer := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(writer)
		c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
		run.subscribe(c, owner).Stream()(writer, c.Request)
		body := writer.Body.String()
		if strings.Contains(body, "event:question") || !strings.Contains(body, "event:turn") || !strings.Contains(body, "final") || !strings.Contains(body, "event:done") ||
			strings.Contains(body, "owner-only") != owner || strings.Contains(body, "billing-key") != owner {
			t.Fatalf("owner=%v: %q", owner, body[:min(500, len(body))])
		}
	}
	if ctx.Err() != nil {
		t.Fatal("closing a subscription cancelled its task")
	}
}

func TestAgentRunStopFencesBuiltinRounds(t *testing.T) {
	aiContractConfiguration(t)
	ctx, cancel := context.WithCancelCause(context.Background())
	defer cancel(nil)
	run := newAgentRun("task", cancel, func() bool { return true })
	operation := &builtinAgentOperation{initial: model.BuiltinAIRound{RequestKey: "test-round"}}
	running := &runningSession{run: run, builtin: operation}
	round, err := operation.nextRound()
	if err != nil {
		t.Fatal(err)
	}
	running.stop(context.Canceled)
	if ctx.Err() != context.Canceled || operation.checkRound(round.RequestKey) != context.Canceled {
		t.Fatal("active request survived stop")
	}
	if _, err = operation.nextRound(); err != context.Canceled {
		t.Fatal("new paid round after stop", err)
	}
}

func readBackgroundBrowserCall(t *testing.T, reader *bufio.Reader, approve func(string)) string {
	t.Helper()
	var kind string
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal("missing browser capability call", err)
		}
		if strings.HasPrefix(line, "event:") {
			kind = strings.TrimSpace(line[6:])
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		switch kind {
		case "confirm":
			var confirm apicontract.AISSEConfirm
			if err := json.Unmarshal([]byte(line[5:]), &confirm); err != nil {
				t.Fatal(err)
			}
			approve(confirm.ConfirmID)
		case "browser_capability_call":
			var call apicontract.AISSEBrowserCapabilityCall
			if err := json.Unmarshal([]byte(line[5:]), &call); err != nil || call.CallID == "" {
				t.Fatal(line, err)
			}
			return call.CallID
		case "error", "tool_result":
			t.Fatal("unexpected event before browser call", line)
		}
	}
}
