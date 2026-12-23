// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
)

func TestConvertSchemaZodOptionalFields(t *testing.T) {
	schema := tools.ToolSchema{
		Type: "object",
		Properties: map[string]tools.Property{
			"title": {Type: "string", Description: "task title"},
			"content": {
				AnyOf: []tools.Property{
					{Type: "string"},
					{Type: "null"},
				},
				Description: "optional content",
			},
		},
		Required: []string{"title"},
	}

	out := convertSchema(schema).(map[string]any)
	if out["type"] != "object" {
		t.Fatalf("expected root type object, got %#v", out["type"])
	}

	props := out["properties"].(map[string]any)
	content := props["content"].(map[string]any)
	if content["type"] != "string" {
		t.Fatalf("expected simplified content type string, got %#v", content)
	}
	if _, ok := content["type"]; ok {
		if content["type"] == "" {
			t.Fatal("content type must not be empty string")
		}
	}
	if _, ok := content["anyOf"]; ok {
		t.Fatalf("expected anyOf to be simplified away, got %#v", content)
	}

	raw, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) == "" {
		t.Fatal("expected non-empty json")
	}
}

func TestConvertSchemaRootAnyOf(t *testing.T) {
	schema := tools.ToolSchema{
		AnyOf: []tools.ToolSchema{
			{
				Type: "object",
				Properties: map[string]tools.Property{
					"title": {Type: "string"},
				},
				Required: []string{"title"},
			},
		},
	}

	out := convertSchema(schema).(map[string]any)
	if out["type"] != "object" {
		t.Fatalf("expected root type object, got %#v", out["type"])
	}
	props := out["properties"].(map[string]any)
	if len(props) != 1 {
		t.Fatalf("expected 1 property, got %d", len(props))
	}
}

func TestConvertSchemaPreservesRawJSONSchema(t *testing.T) {
	raw := map[string]any{
		"type":                  "object",
		"unevaluatedProperties": false,
	}
	out := convertSchema(tools.ToolSchema{Raw: raw}).(map[string]any)
	if out["unevaluatedProperties"] != false {
		t.Fatalf("raw schema was not preserved: %#v", out)
	}
}

func TestParseToolArgsPreservesNestedValues(t *testing.T) {
	args, err := parseToolArgs(
		`{"todos":[{"content":"Task","status":"in_progress"}],"enabled":true,"count":2}`,
	)
	if err != nil {
		t.Fatal(err)
	}
	todos, ok := args["todos"].([]any)
	if !ok || len(todos) != 1 {
		t.Fatalf("unexpected todos: %#v", args["todos"])
	}
	todo, ok := todos[0].(map[string]any)
	if !ok || todo["content"] != "Task" || todo["status"] != "in_progress" {
		t.Fatalf("unexpected todo: %#v", todos[0])
	}
	if args["enabled"] != true || args["count"] != float64(2) {
		t.Fatalf("unexpected primitive values: %#v", args)
	}
}

func TestParseToolArgsDoesNotRewriteValidStrings(t *testing.T) {
	args, err := parseToolArgs(`{"arguments":"{\"value\":1}","enabled":"true"}`)
	if err != nil {
		t.Fatal(err)
	}
	if args["arguments"] != `{"value":1}` || args["enabled"] != "true" {
		t.Fatalf("string values were rewritten: %#v", args)
	}

	empty, err := parseToolArgs(" ")
	if err != nil || len(empty) != 0 {
		t.Fatalf("empty arguments were not accepted: %#v, %v", empty, err)
	}
}

func TestParseToolArgsRejectsInvalidJSON(t *testing.T) {
	if _, err := parseToolArgs(`{"questions":[`); err == nil {
		t.Fatal("invalid JSON was accepted")
	}
	if _, err := parseToolArgs(`null`); err == nil {
		t.Fatal("null arguments were accepted")
	}
	if _, err := parseToolArgs(`[]`); err == nil {
		t.Fatal("array arguments were accepted")
	}
}

func TestDoomLoopTracksFailedQuestionCalls(t *testing.T) {
	var tracker doomLoopTracker
	for range doomLoopStopThreshold {
		tracker.record(nil, "question", "", map[string]any{}, "failed", true)
	}
	if tracker.count != doomLoopStopThreshold {
		t.Fatalf("failed question calls were not tracked: %#v", tracker)
	}

	tracker.record(nil, "question", "", map[string]any{}, "answered", false)
	if tracker.count != 0 || len(tracker.observations) != 0 {
		t.Fatalf("successful question call did not reset tracker: %#v", tracker)
	}
}

func TestDoomLoopTracksDocumentParents(t *testing.T) {
	var tracker doomLoopTracker
	args := map[string]any{"notebook": "box", "parentID": "parent-a", "path": ""}
	for range doomLoopWarnThreshold {
		tracker.record(nil, "document", "create", args, "failed", true)
	}
	if tracker.count != doomLoopWarnThreshold {
		t.Fatalf("repeated document failure was not tracked: %#v", tracker)
	}
	args["parentID"] = "parent-b"
	tracker.record(nil, "document", "create", args, "failed", true)
	if tracker.count != 1 {
		t.Fatalf("different parent was treated as a repeated failure: %#v", tracker)
	}
	args["parentID"] = ""
	tracker.record(nil, "document", "create", args, "failed", true)
	if tracker.count != 1 {
		t.Fatalf("notebook root was treated as the previous parent: %#v", tracker)
	}
	tracker.record(nil, "document", "create", args, "created", false)
	if tracker.count != 0 {
		t.Fatalf("successful document call did not reset tracker: %#v", tracker)
	}
}

func TestResultToStringUsesStructuredContent(t *testing.T) {
	result := resultToString(tools.CallToolResult{
		StructuredContent: map[string]any{"status": "ok"},
	})
	if result != `{"status":"ok"}` {
		t.Fatalf("unexpected structured result: %q", result)
	}
}

func TestResultToStringUsesExplicitNullStructuredContent(t *testing.T) {
	result := resultToString(tools.CallToolResult{StructuredContentSet: true})
	if result != "null" {
		t.Fatalf("unexpected explicit null result: %q", result)
	}
}

func TestResultToStringUsesStructuredContentForEmptyText(t *testing.T) {
	result := resultToString(tools.CallToolResult{
		Content:           []tools.ContentItem{{Type: "text"}},
		StructuredContent: map[string]any{"status": "ok"},
	})
	if result != `{"status":"ok"}` {
		t.Fatalf("unexpected structured result: %q", result)
	}
}

func TestResultToStringTranslatesNonTextContent(t *testing.T) {
	var image tools.ContentItem
	if err := json.Unmarshal([]byte(`{"type":"image","data":"aW1hZ2U=","mimeType":"image/png"}`), &image); err != nil {
		t.Fatal(err)
	}
	result := resultToString(tools.CallToolResult{Content: []tools.ContentItem{image}})
	if !strings.Contains(result, `"type":"image"`) || !strings.Contains(result, `"mimeType":"image/png"`) {
		t.Fatalf("unexpected image result: %q", result)
	}
}

func TestExecuteToolPreservesModelAttachments(t *testing.T) {
	const toolName = "test_model_attachment"
	tools.SetTool(toolName, &tools.Tool{
		Name:        toolName,
		InputSchema: tools.ToolSchema{Type: "object"},
		Handler: func(args map[string]any) (tools.CallToolResult, error) {
			return tools.CallToolResult{
				Content: []tools.ContentItem{{Type: "text", Text: "attached"}},
				ModelAttachments: []tools.ModelAttachment{{
					Type: "image", Data: []byte("image"), MIMEType: "image/png", Path: "assets/image.png",
				}},
			}, nil
		},
	})
	t.Cleanup(func() { tools.RemoveTool(toolName) })

	result := executeCapability(context.Background(), openai.ToolCall{
		Function: openai.FunctionCall{Name: toolName, Arguments: `{}`},
	}, "", toolCapabilityForTest(t, toolName))
	if result.Text != "attached" || result.IsError || len(result.ModelAttachments) != 1 ||
		string(result.ModelAttachments[0].Data) != "image" {
		t.Fatalf("model attachment was not preserved: %#v", result)
	}
}

func toolCapabilityForTest(t *testing.T, name string) *capabilityRegistration {
	t.Helper()
	tool, validator := tools.LookupToolWithValidator(name)
	if tool == nil || validator == nil {
		t.Fatalf("missing test capability: %s", name)
	}
	return &capabilityRegistration{
		ID: tools.CapabilityIDForTool(tool), ModelName: tool.Name,
		Source: tool.Source, Runtime: tool.Runtime, Tool: tool, Validator: validator,
	}
}

func TestValidateCapabilityCallRejectsMissingActionBeforeConfirmation(t *testing.T) {
	args := map[string]any{"id": "20260707184942-prjqwqo"}
	registration := toolCapabilityForTest(t, "outline")
	if err := validateCapabilityCall(t.Context(), registration, args); err == nil {
		t.Fatal("outline without its required action must fail validation before confirmation")
	}
	args["action"] = "get"
	if err := validateCapabilityCall(t.Context(), registration, args); err != nil {
		t.Fatalf("valid outline arguments were rejected: %s", err)
	}
}

func TestNeedsConfirmScopesReadOnlyActionsByToolSource(t *testing.T) {
	const externalWrite = "test_external_write"
	const externalRead = "test_external_read"
	const nativeWrite = "test_native_write"
	const nativeExternalWrite = "test_native_external_write"
	tools.SetTool(externalWrite, &tools.Tool{
		Name: externalWrite, Source: "mcp", InputSchema: tools.ToolSchema{Type: "object"},
	})
	tools.SetTool(externalRead, &tools.Tool{
		Name: externalRead, Source: "mcp", ReadOnlyHint: true, InputSchema: tools.ToolSchema{Type: "object"},
	})
	tools.SetTool(nativeWrite, &tools.Tool{
		Name: nativeWrite, Source: "native", InputSchema: tools.ToolSchema{Type: "object"},
	})
	tools.SetTool(nativeExternalWrite, &tools.Tool{
		Name: nativeExternalWrite, Source: "native", EffectScope: tools.EffectScopeExternal,
		InputSchema: tools.ToolSchema{Type: "object"},
	})
	t.Cleanup(func() {
		tools.RemoveTool(externalWrite)
		tools.RemoveTool(externalRead)
		tools.RemoveTool(nativeWrite)
		tools.RemoveTool(nativeExternalWrite)
	})

	if !needsConfirm(externalWrite, "", nil) {
		t.Fatal("external tool with unknown mutability must require confirmation")
	}
	if !needsConfirm(externalWrite, "close", nil) {
		t.Fatal("native safe action name must not bypass external tool confirmation")
	}
	if needsConfirm(externalRead, "query", nil) {
		t.Fatal("external tool explicitly declared read-only should not require confirmation")
	}
	if needsLocalSnapshot(externalWrite, "write") {
		t.Fatal("external write cannot be rolled back by a local repository snapshot")
	}
	if !needsLocalSnapshot(nativeWrite, "write") {
		t.Fatal("native write should create a local repository snapshot")
	}
	if needsLocalSnapshot(nativeExternalWrite, "write") {
		t.Fatal("native tool writing an external service cannot be rolled back by a local repository snapshot")
	}
	if !needsConfirm("import", "md", nil) || !needsLocalSnapshot("import", "md") {
		t.Fatal("markdown import must require confirmation and a snapshot despite export using the same safe action name")
	}
	if !needsConfirm("unzip", "", nil) || !needsLocalSnapshot("unzip", "") {
		t.Fatal("actionless write tool must require confirmation and create a local snapshot")
	}
	if !needsConfirm("web_fetch", "", nil) || !needsLocalSnapshot("web_fetch", "") {
		t.Fatal("direct web fetch must confirm external requests and snapshot possible downloads")
	}
	if needsConfirm("todo_write", "", nil) || needsLocalSnapshot("todo_write", "") {
		t.Fatal("agent session todo updates must not require confirmation or create a repository snapshot")
	}
	if !needsConfirm("http_request", "", nil) || !needsLocalSnapshot("http_request", "") {
		t.Fatal("default HTTP GET must confirm egress and snapshot possible downloads")
	}
}

func TestImageToolActionEffects(t *testing.T) {
	setupLocalToolEffectsTest(t)
	if needsConfirm("image", "list", nil) || needsLocalSnapshot("image", "list") {
		t.Fatal("listing document images must be a confirmation-free local read")
	}
	if !needsConfirm("image", "analyze", nil) || needsLocalSnapshot("image", "analyze") {
		t.Fatal("image analysis must confirm data egress without creating a local snapshot")
	}
	if !needsConfirm("image", "generate", nil) || !needsLocalSnapshot("image", "generate") {
		t.Fatal("image generation must confirm external cost and snapshot the local write")
	}
	if needsConfirm("image", "analyze", map[string]bool{"image::analyze": true}) {
		t.Fatal("an explicitly allowed image action should not ask again")
	}
}

func TestSkillToolActionEffects(t *testing.T) {
	for _, action := range []string{"", "load", "list"} {
		if needsConfirm("skill", action, nil) || needsLocalSnapshot("skill", action) {
			t.Errorf("read-only skill action %q must not require confirmation or create a snapshot", action)
		}
	}
	for _, action := range []string{"save", "install", "remove", "rename"} {
		if !needsConfirm("skill", action, nil) || !needsLocalSnapshot("skill", action) {
			t.Errorf("write skill action %q must require confirmation and create a snapshot", action)
		}
	}
}

func TestBazaarToolActionEffects(t *testing.T) {
	for _, action := range []string{"list", "installed", "updates", "readme"} {
		if needsConfirm("bazaar", action, nil) != (action != "installed") || needsLocalSnapshot("bazaar", action) {
			t.Errorf("Bazaar query %q must confirm network requests only, without a local snapshot", action)
		}
	}
	for _, action := range []string{"install", "uninstall", "update", "update_all", "install_local", "enable", "disable"} {
		if !needsConfirm("bazaar", action, nil) || !needsLocalSnapshot("bazaar", action) {
			t.Errorf("Bazaar write %q must confirm and snapshot", action)
		}
	}
	if buildDoomSignature("bazaar", "readme", map[string]any{"packageName": "one"}) ==
		buildDoomSignature("bazaar", "readme", map[string]any{"packageName": "two"}) {
		t.Fatal("different package requests must not be treated as a repeated call")
	}
	if buildDoomSignature("bazaar", "installed", map[string]any{"offset": 0, "enabled": true}) ==
		buildDoomSignature("bazaar", "installed", map[string]any{"offset": 20, "enabled": true}) {
		t.Fatal("different pages must not be treated as a repeated call")
	}
	if buildDoomSignature("bazaar", "installed", map[string]any{"enabled": true}) ==
		buildDoomSignature("bazaar", "installed", map[string]any{"enabled": false}) {
		t.Fatal("different enable filters must not be treated as a repeated call")
	}
}

func TestQueryToolActionEffects(t *testing.T) {
	tests := []struct {
		toolName     string
		action       string
		needsConfirm bool
	}{
		{toolName: "sql", action: "query"},
		{toolName: "sql", action: "schema"},
		{toolName: "sql", action: ""},
		{toolName: "sql", action: "select"},
		{toolName: "search", action: "fulltext"},
		{toolName: "search", action: "semantic", needsConfirm: true},
		{toolName: "search", action: "asset"},
		{toolName: "search", action: "getasset"},
		{toolName: "search", action: "unknown"},
	}
	for _, test := range tests {
		if actual := needsConfirm(test.toolName, test.action, nil); actual != test.needsConfirm {
			t.Errorf("unexpected confirmation decision for %s::%s: got %t, want %t",
				test.toolName, test.action, actual, test.needsConfirm)
		}
		if needsLocalSnapshot(test.toolName, test.action) {
			t.Errorf("read-only action %s::%s must not create a local snapshot", test.toolName, test.action)
		}
	}
}

func TestBrowserCapabilityEffects(t *testing.T) {
	setupLocalToolEffectsTest(t)
	renderedFetch := &capabilityRegistration{ID: "native/frontend/web_page_fetch", ModelName: "frontend__web_page_fetch",
		Source: "native", Runtime: "browser", Effects: tools.ToolEffects{DataEgress: true}, EffectsDeclared: true}
	if required, _ := capabilityConfirmRequirement(renderedFetch, "", nil, false, nil); !required || needsCapabilitySnapshot(renderedFetch, "") {
		t.Fatal("rendered page fetch must require confirmation without creating a local snapshot")
	}
	if required, _ := capabilityConfirmRequirement(renderedFetch, "", nil, true, nil); required {
		t.Fatal("rendered page fetch must honor session approval")
	}
	native := &capabilityRegistration{ID: "native/frontend/open_search", ModelName: "frontend__open_search", Source: "native", Runtime: "browser"}
	if required, _ := capabilityConfirmRequirement(native, "", nil, false, nil); required || needsCapabilitySnapshot(native, "") {
		t.Fatal("built-in browser capability must not require confirmation or create a snapshot")
	}
	pluginUnknown := &capabilityRegistration{ID: "plugin/frontend/example/run", ModelName: "frontend__plugin_run", Source: "plugin", Runtime: "browser"}
	if required, _ := capabilityConfirmRequirement(pluginUnknown, "", nil, false, nil); !required {
		t.Fatal("plugin browser capability with unknown effects must require confirmation")
	}
	pluginRead := &capabilityRegistration{ID: "plugin/frontend/example/read", ModelName: "frontend__plugin_read", Source: "plugin", Runtime: "browser", Effects: tools.ToolEffects{LocalRead: true}, EffectsDeclared: true}
	if required, _ := capabilityConfirmRequirement(pluginRead, "", nil, false, nil); required {
		t.Fatal("plugin browser capability declared local-read-only must not require confirmation")
	}
	pluginActions := &capabilityRegistration{
		ID: "plugin/frontend/example/actions", ModelName: "frontend__plugin_actions", Source: "plugin", Runtime: "browser",
		ActionEffects: map[string]tools.ToolEffects{
			"read":  {LocalRead: true},
			"write": {LocalWrite: true},
		},
	}
	if required, _ := capabilityConfirmRequirement(pluginActions, "read", nil, false, nil); required {
		t.Fatal("plugin browser action with explicit read effects must not require confirmation")
	}
	for _, action := range []string{"write", "unknown"} {
		if required, _ := capabilityConfirmRequirement(pluginActions, action, nil, false, nil); !required {
			t.Fatal("plugin browser write or undeclared action must require confirmation")
		}
	}
	for _, action := range []string{"html", "preview"} {
		if needsConfirm("export", action, nil) || needsLocalSnapshot("export", action) {
			t.Errorf("read-only export action %q must not require confirmation or create a snapshot", action)
		}
	}
	if !needsConfirm("export", "docx", nil) || !needsLocalSnapshot("export", "docx") {
		t.Fatal("file-producing export actions must retain confirmation and snapshot protection")
	}
}

func TestConfirmSessionAcceptsResponseOnce(t *testing.T) {
	const confirmID = "test-confirm"
	ch := make(chan confirmResult, 1)
	confirmChannelsMu.Lock()
	confirmChannels[confirmID] = &confirmWaiter{sessionID: testSessionID, ch: ch}
	confirmChannelsMu.Unlock()
	t.Cleanup(func() {
		confirmChannelsMu.Lock()
		delete(confirmChannels, confirmID)
		confirmChannelsMu.Unlock()
	})

	accepted, err := ConfirmSession(confirmID, true, false)
	if err != nil || !accepted {
		t.Fatal("registered confirmation was rejected")
	}
	if accepted, err = ConfirmSession(confirmID, false, false); err != nil || accepted {
		t.Fatal("duplicate confirmation was accepted")
	}
	result, accepted := finishConfirmWait(confirmID, ch)
	if !accepted || !result.approved || result.always {
		t.Fatalf("unexpected confirmation result: %#v, accepted=%v", result, accepted)
	}
}

func TestAgentConfirmationDeadlineZeroHasNoLimit(t *testing.T) {
	if deadline := optionalAgentDeadline(0); deadline != nil {
		t.Fatal("zero confirmation timeout created a deadline")
	}
	if deadline := optionalAgentDeadline(time.Second); deadline == nil {
		t.Fatal("positive confirmation timeout did not create a deadline")
	}
	if timeout := resolveBrowserCapabilityTimeout(0); timeout != time.Duration(conf.DefaultAgentConfirmTimeout)*time.Second {
		t.Fatalf("zero confirmation timeout disabled the browser capability timeout: %v", timeout)
	}
}

func TestQuestionTimeoutReusesConfirmTimeout(t *testing.T) {
	if timeout := resolveQuestionTimeout(0); timeout != 0 {
		t.Fatalf("zero confirmation timeout created a question timeout: %v", timeout)
	}
	if timeout := resolveQuestionTimeout(-time.Second); timeout != fallbackQuestionTimeout {
		t.Fatalf("negative confirmation timeout did not use the fallback question timeout: %v", timeout)
	}
	if timeout := resolveQuestionTimeout(90 * time.Second); timeout != 90*time.Second {
		t.Fatalf("positive confirmation timeout was not reused by question: %v", timeout)
	}
}

func TestQuestionWithoutDeadlineWaitsForAnswer(t *testing.T) {
	events := make(chan AgentEvent, 1)
	resultCh := make(chan string, 1)
	go func() {
		resultCh <- handleQuestion(context.Background(), map[string]any{"questions": []any{}}, "test-round", events, resolveQuestionTimeout(0))
	}()

	event := <-events
	if event.Type != "question" || event.QuestionID == "" {
		t.Fatalf("unexpected question event: %#v", event)
	}
	if !AnswerQuestion(event.QuestionID, []string{"no deadline answer"}) {
		t.Fatal("question answer was rejected")
	}
	select {
	case result := <-resultCh:
		if result != "no deadline answer" {
			t.Fatalf("unexpected question result: %q", result)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("question without a deadline did not wait for the answer")
	}
}

func TestQuestionTimeoutReportsTimeout(t *testing.T) {
	events := make(chan AgentEvent, 1)
	resultCh := make(chan string, 1)
	go func() {
		resultCh <- handleQuestion(context.Background(), map[string]any{"questions": []any{}}, "test-round", events, 50*time.Millisecond)
	}()

	event := <-events
	if event.Type != "question" || event.QuestionID == "" {
		t.Fatalf("unexpected question event: %#v", event)
	}
	if result := <-resultCh; result != "No answer received (timed out)." {
		t.Fatalf("unexpected question result: %q", result)
	}
	if AnswerQuestion(event.QuestionID, []string{"late answer"}) {
		t.Fatal("answer was accepted after the question timed out")
	}
}

func TestQuestionAndBrowserCapabilityResultsAreAcceptedOnce(t *testing.T) {
	const questionID = "test-question"
	questionCh := make(chan QuestionAnswer, 1)
	questionChannelsMu.Lock()
	questionChannels[questionID] = questionCh
	questionChannelsMu.Unlock()
	if !AnswerQuestion(questionID, []string{"answer"}) || AnswerQuestion(questionID, []string{"duplicate"}) {
		t.Fatal("question answer was not accepted exactly once")
	}
	if answer := <-questionCh; len(answer.Answers) != 1 || answer.Answers[0] != "answer" {
		t.Fatalf("unexpected question answer: %#v", answer)
	}

	const callID = "test-browser-capability-call"
	capabilityCh := make(chan browserCapabilityResult, 1)
	browserCapabilityChannelsMu.Lock()
	browserCapabilityChannels[callID] = pendingBrowserCapability{result: capabilityCh}
	browserCapabilityChannelsMu.Unlock()
	if !BrowserCapabilityResult(callID, "result", nil, false, false) ||
		BrowserCapabilityResult(callID, "duplicate", nil, false, false) {
		t.Fatal("browser capability result was not accepted exactly once")
	}
	if result := <-capabilityCh; result.result != "result" || result.isError {
		t.Fatalf("unexpected browser capability result: %#v", result)
	}
}

func TestQuestionEventIncludesRoundID(t *testing.T) {
	const roundID = "test-round"
	events := make(chan AgentEvent, 1)
	resultCh := make(chan string, 1)
	go func() {
		resultCh <- handleQuestion(context.Background(), map[string]any{"questions": []any{}}, roundID, events, time.Second)
	}()

	event := <-events
	if event.Type != "question" || event.RoundID != roundID || event.QuestionID == "" {
		t.Fatalf("unexpected question event: %#v", event)
	}
	if !AnswerQuestion(event.QuestionID, []string{"answer"}) {
		t.Fatal("question answer was rejected")
	}
	if result := <-resultCh; result != "answer" {
		t.Fatalf("unexpected question result: %q", result)
	}
}

func TestWaitCompletionKeepsConcurrentlyAcceptedResults(t *testing.T) {
	const questionID = "test-question-timeout-race"
	questionCh := make(chan QuestionAnswer, 1)
	questionChannelsMu.Lock()
	questionChannels[questionID] = questionCh
	questionChannelsMu.Unlock()
	if !AnswerQuestion(questionID, []string{"accepted"}) {
		t.Fatal("question answer was rejected")
	}
	answer, accepted := finishQuestionWait(questionID, questionCh)
	if !accepted || len(answer.Answers) != 1 || answer.Answers[0] != "accepted" {
		t.Fatalf("accepted question answer was lost: %#v, accepted=%v", answer, accepted)
	}

	const callID = "test-browser-capability-timeout-race"
	capabilityCh := make(chan browserCapabilityResult, 1)
	browserCapabilityChannelsMu.Lock()
	browserCapabilityChannels[callID] = pendingBrowserCapability{result: capabilityCh}
	browserCapabilityChannelsMu.Unlock()
	if !BrowserCapabilityResult(callID, "accepted", nil, false, false) {
		t.Fatal("browser capability result was rejected")
	}
	result, accepted := finishBrowserCapabilityWait(callID, capabilityCh)
	if !accepted || result.result != "accepted" || result.isError {
		t.Fatalf("accepted browser capability result was lost: %#v, accepted=%v", result, accepted)
	}
}

func TestBrowserCapabilityValidatesStructuredOutput(t *testing.T) {
	validationTool := &tools.Tool{
		Name:        "test_browser_capability_output",
		Description: "Test browser capability output",
		InputSchema: tools.ToolSchema{Type: "object"},
		OutputSchema: &tools.ToolSchema{
			Type: "object",
			Properties: map[string]tools.Property{
				"value": {Type: "string"},
			},
			Required: []string{"value"},
		},
	}
	validator, err := tools.CompileToolValidator(validationTool)
	if err != nil {
		t.Fatal(err)
	}
	registration := &capabilityRegistration{
		ID:        "native/frontend/test_output",
		ModelName: validationTool.Name,
		Runtime:   "browser",
		Validator: validator,
	}
	events := make(chan AgentEvent, 1)
	resultCh := make(chan executedToolResult, 1)
	go func() {
		resultCh <- handleBrowserCapability(context.Background(), openai.ToolCall{
			Function: openai.FunctionCall{Name: validationTool.Name, Arguments: `{}`},
		}, registration, map[string]any{}, events, time.Second)
	}()
	event := <-events
	if event.Type != "browser_capability_call" {
		t.Fatalf("unexpected event: %#v", event)
	}
	if !BrowserCapabilityResult(event.CallID, "", map[string]any{"value": 1}, true, false) {
		t.Fatal("browser capability result was rejected")
	}
	result := <-resultCh
	if !result.IsError || !result.ExecutionUnknown {
		t.Fatalf("invalid structured output was accepted: %#v", result)
	}
}

func TestExecuteToolPropagatesUnknownExecution(t *testing.T) {
	const toolName = "test_unknown_execution"
	tools.SetTool(toolName, &tools.Tool{
		Name:        toolName,
		Source:      "mcp",
		InputSchema: tools.ToolSchema{Type: "object"},
		Handler: func(args map[string]any) (tools.CallToolResult, error) {
			return tools.CallToolResult{
				Content:          []tools.ContentItem{{Type: "text", Text: "result unknown"}},
				IsError:          true,
				ExecutionUnknown: true,
			}, nil
		},
	})
	t.Cleanup(func() { tools.RemoveTool(toolName) })

	result := executeCapability(context.Background(), openai.ToolCall{
		Function: openai.FunctionCall{Name: toolName, Arguments: `{}`},
	}, "", toolCapabilityForTest(t, toolName))
	if result.Text != "result unknown" || !result.IsError || !result.ExecutionUnknown {
		t.Fatalf("unexpected tool result: %#v", result)
	}
}

func TestExecuteToolRejectsInvalidStructuredOutput(t *testing.T) {
	const toolName = "test_invalid_structured_output"
	if err := tools.SetTool(toolName, &tools.Tool{
		Name:         toolName,
		Source:       "mcp",
		InputSchema:  tools.ToolSchema{Type: "object"},
		OutputSchema: &tools.ToolSchema{Raw: map[string]any{"type": "array"}},
		Handler: func(args map[string]any) (tools.CallToolResult, error) {
			return tools.CallToolResult{
				StructuredContent:    map[string]any{"wrong": true},
				StructuredContentSet: true,
			}, nil
		},
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tools.RemoveTool(toolName) })

	result := executeCapability(context.Background(), openai.ToolCall{
		Function: openai.FunctionCall{Name: toolName, Arguments: `{}`},
	}, "", toolCapabilityForTest(t, toolName))
	if !result.IsError || !result.ExecutionUnknown || !strings.Contains(result.Text, "must not be retried automatically") {
		t.Fatalf("unexpected tool result: %#v", result)
	}
}

func TestExecuteToolCancellationMarksExecutionUnknown(t *testing.T) {
	const toolName = "test_cancelled_execution"
	started := make(chan struct{})
	release := make(chan struct{})
	tools.SetTool(toolName, &tools.Tool{
		Name:        toolName,
		InputSchema: tools.ToolSchema{Type: "object"},
		Handler: func(args map[string]any) (tools.CallToolResult, error) {
			close(started)
			<-release
			return tools.CallToolResult{Content: []tools.ContentItem{{Type: "text", Text: "late result"}}}, nil
		},
	})
	t.Cleanup(func() {
		close(release)
		tools.RemoveTool(toolName)
	})

	ctx, cancel := context.WithCancel(context.Background())
	resultCh := make(chan executedToolResult, 1)
	go func() {
		resultCh <- executeCapability(ctx, openai.ToolCall{
			Function: openai.FunctionCall{Name: toolName, Arguments: `{}`},
		}, "", toolCapabilityForTest(t, toolName))
	}()
	<-started
	cancel()
	result := <-resultCh
	if !result.IsError || !result.ExecutionUnknown || result.Text == "" {
		t.Fatalf("cancelled tool result was not marked unknown: %#v", result)
	}
}

func TestExecuteToolDoesNotStartAfterCancellation(t *testing.T) {
	const toolName = "test_pre_cancelled_execution"
	invoked := false
	tools.SetTool(toolName, &tools.Tool{
		Name:        toolName,
		InputSchema: tools.ToolSchema{Type: "object"},
		Handler: func(args map[string]any) (tools.CallToolResult, error) {
			invoked = true
			return tools.CallToolResult{}, nil
		},
	})
	t.Cleanup(func() { tools.RemoveTool(toolName) })

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	result := executeCapability(ctx, openai.ToolCall{
		Function: openai.FunctionCall{Name: toolName, Arguments: `{}`},
	}, "", toolCapabilityForTest(t, toolName))
	if invoked || result.Text == "" || !result.IsError || result.ExecutionUnknown {
		t.Fatalf("pre-cancelled tool was handled incorrectly: invoked=%v, result=%#v", invoked, result)
	}
}

func TestBrowserCapabilityClaim(t *testing.T) {
	connected, active := true, true
	ch := make(chan browserCapabilityResult, 1)
	const id = "pending-call"
	owner := &BackgroundRun{SessionID: "s", OperationID: "op", App: "app", BrowserConnected: func() bool { return connected }, Authorized: func() bool { return active }}
	browserCapabilityChannelsMu.Lock()
	browserCapabilityChannels[id] = pendingBrowserCapability{result: ch, owner: owner}
	browserCapabilityChannelsMu.Unlock()
	defer finishBrowserCapabilityWait(id, ch)
	claim := func() bool { return ClaimBrowserCapability("s", "op", id, "app") }
	if ClaimBrowserCapability("s", "op", id, "other") || ClaimBrowserCapability("s", "stale", id, "app") || ClaimBrowserCapability("other", "op", id, "app") {
		t.Fatal("mismatched owner")
	}
	connected = false
	if claim() {
		t.Fatal("disconnected owner")
	}
	connected, active = true, false
	if claim() {
		t.Fatal("stopped task")
	}
	active = true
	if !claim() || claim() {
		t.Fatal("claim must succeed exactly once")
	}
	if !BrowserCapabilityResult(id, "ok", nil, false, false) || claim() {
		t.Fatal("closed browser call")
	}
}
