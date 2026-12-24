// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func setBuiltinAICloudTestUser(t *testing.T, id, token string) {
	t.Helper()
	previousConf, previousRegion, previousClient := Conf, util.CurrentCloudRegion, builtinAICloudHTTP
	t.Cleanup(func() {
		Conf, util.CurrentCloudRegion, builtinAICloudHTTP = previousConf, previousRegion, previousClient
	})
	Conf = NewAppConf()
	util.CurrentCloudRegion = 0
	Conf.SetUser(&conf.User{UserId: id, UserToken: token})
}

// BuiltinAISessionForTest 供依赖内置工具注册表的外部测试包拦截请求，不连接云端。
func BuiltinAISessionForTest(t *testing.T, transport cloudAuthTestTransport) BuiltinAICloudSession {
	t.Helper()
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	builtinAICloudHTTP = newBuiltinAIHTTPClient(transport)
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func TestBuiltinAICompletionLimits(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	const limit = 384 * 1024
	for _, tc := range []struct {
		desired, maximum, seconds, wantTokens, wantTimeout int
	}{
		{0, limit, 600, limit, 660},
		{limit, limit, 600, limit, 660},
		{limit + 1, limit, 900, limit, 660},
		{256, limit, 0, 256, 660},
		{0, 8192, 150, 8192, 210},
		{65536, 8192, 150, 8192, 210},
	} {
		round := BuiltinAIRound{Session: session, RequestKey: "k1", ReasoningEffort: "high", MaxOutputTokens: tc.maximum,
			Limits: apicontract.AIBuiltinLimits{MaxOutputTokens: tc.maximum, MaxStreamSeconds: tc.seconds}}
		client := NewBuiltinAIProviderClient(func(context.Context, openai.ChatCompletionRequest) (BuiltinAIRound, error) {
			return round, nil
		})
		start := time.Now()
		builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(req *http.Request) (*http.Response, error) {
			defer req.Body.Close()
			var body builtinAIGeneration
			if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
				t.Fatal(err)
			}
			if body.MaxOutputTokens != tc.wantTokens || body.ExplicitMaxOutputTokens != (tc.desired > 0) {
				t.Fatalf("%+v: output limit %d, explicit %t", tc, body.MaxOutputTokens, body.ExplicitMaxOutputTokens)
			}
			deadline, ok := req.Context().Deadline()
			timeout := time.Duration(tc.wantTimeout) * time.Second
			if !ok || deadline.Before(start.Add(timeout)) || deadline.After(time.Now().Add(timeout)) {
				t.Fatalf("%+v: unexpected stream timeout %v", tc, time.Until(deadline))
			}
			return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}},
				Body: io.NopCloser(strings.NewReader(""))}, nil
		}))
		stream, err := util.CreateOpenAICompletionStream(context.Background(), client, "openai", openai.ChatCompletionRequest{
			Model: BuiltinAIModel, MaxCompletionTokens: tc.desired,
			Messages: []openai.ChatCompletionMessage{{Role: "user", Content: "test"}},
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		stream.Close()
	}
}

func TestBuiltinAIStreamKeepsOutputBeforeBilling(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	const frames = "event: accepted\r\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"priceVersion\":\"test-v1\"}\r\n\r\n" +
		"event: content\ndata: {\"text\":\n" +
		"data: \"第一段\"}\n\n" +
		"event: output_done\ndata: {\"finishReason\":\"stop\",\"generationState\":\"SUCCEEDED\"}\n\n" +
		"event: billing\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"generationState\":\"SUCCEEDED\",\"billingState\":\"SETTLED\",\"terminal\":true,\"chargedUnits\":\"9007199254740993\",\"availableUnits\":\"-1\",\"totalTokens\":3250}\n\n"
	stream := newBuiltinAIStream(io.NopCloser(strings.NewReader(frames)), BuiltinAIRound{Session: session, RequestKey: "k1"}, func() {})
	defer stream.Close()
	completion := &builtinAICompletion{BuiltinAIStream: stream}
	content, err := completion.Recv()
	if err != nil || len(content.Choices) != 1 || content.Choices[0].Delta.Content != "第一段" || content.Choices[0].FinishReason != "" {
		t.Fatalf("unexpected first delta: %#v, %v", content, err)
	}
	terminal, err := completion.Recv()
	if err != nil || len(terminal.Choices) != 1 || terminal.Choices[0].FinishReason != openai.FinishReasonStop ||
		terminal.Usage == nil || terminal.Usage.TotalTokens != 3250 || terminal.Usage.PromptTokens != 0 ||
		terminal.Usage.CompletionTokens != 0 || terminal.Usage.PromptTokensDetails != nil {
		t.Fatalf("unexpected terminal: %#v, %v", terminal, err)
	}
	if _, err = completion.Recv(); !errors.Is(err, io.EOF) {
		t.Fatalf("terminal stream read: %v", err)
	}
}

func TestBuiltinAISettledToolRoundReportsContextUsage(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	for _, cached := range []int{0, 250} {
		t.Run(fmt.Sprint(cached), func(t *testing.T) {
			const response = "event: accepted\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"priceVersion\":\"v1\"}\n\n" +
				"event: tool_call_delta\ndata: {\"index\":0,\"id\":\"tool-1\",\"name\":\"lookup\",\"arguments\":\"{}\"}\n\n" +
				"event: output_done\ndata: {\"finishReason\":\"tool_calls\",\"generationState\":\"TOOL_READY\"}\n\n"
			const billing = `{"requestId":"r1","requestKey":"k1","generationState":"TOOL_READY","billingState":"SETTLED","terminal":true,"totalTokens":3250,"promptTokens":1250,"completionTokens":2000,"cachedTokens":%d}`
			frames := response + fmt.Sprintf("event: billing\ndata: "+billing+"\n\n", cached)
			stream := newBuiltinAIStream(io.NopCloser(strings.NewReader(frames)), BuiltinAIRound{Session: session, RequestKey: "k1"}, func() {})
			defer stream.Close()
			completion := &builtinAICompletion{BuiltinAIStream: stream}
			chunk, err := completion.Recv()
			if err != nil || len(chunk.Choices) != 1 || len(chunk.Choices[0].Delta.ToolCalls) != 1 {
				t.Fatalf("unexpected tool delta: %#v, %v", chunk, err)
			}
			usage := chunk.Usage
			if usage == nil || usage.TotalTokens != 3250 || usage.PromptTokens != 1250 || usage.CompletionTokens != 2000 ||
				usage.PromptTokensDetails == nil || usage.PromptTokensDetails.CachedTokens != cached {
				t.Fatalf("unexpected usage: %+v, expected %d cached tokens", usage, cached)
			}
			terminal, err := completion.Recv()
			if err != nil || len(terminal.Choices) != 1 || terminal.Choices[0].FinishReason != openai.FinishReasonToolCalls || terminal.Usage != nil {
				t.Fatalf("unexpected terminal: %#v, %v", terminal, err)
			}
		})
	}
}

func TestBuiltinAIWaivedToolNeverReachesExecutor(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	const frames = "event: accepted\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"priceVersion\":\"v1\"}\n\n" +
		"event: tool_call_delta\ndata: {\"index\":0,\"id\":\"tool-1\",\"name\":\"lookup\",\"arguments\":\"{}\"}\n\n" +
		"event: output_done\ndata: {\"finishReason\":\"tool_calls\",\"generationState\":\"TOOL_READY\"}\n\n" +
		"event: billing\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"billingState\":\"WAIVED\",\"terminal\":true}\n\n"
	stream := newBuiltinAIStream(io.NopCloser(strings.NewReader(frames)), BuiltinAIRound{Session: session, RequestKey: "k1"}, func() {})
	defer stream.Close()
	completion := &builtinAICompletion{BuiltinAIStream: stream}
	chunk, err := completion.Recv()
	if BuiltinAIErrorReason(err) != "INVALID_TOOL_RESULT" || len(chunk.Choices) != 0 {
		t.Fatalf("unsettled tool call reached the completion stream: %#v, %v", chunk, err)
	}
}

func TestBuiltinAIInterruptedBillingKeepsPartialOutput(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct{ generation, billing, reason, want string }{
		{"STOPPED", "SETTLED", "USER_STOPPED", "USER_STOPPED"},
		{"NOT_STARTED", "WAIVED", "USER_STOPPED", "USER_STOPPED"},
		{"FAILED", "WAIVED", "PLATFORM_FAILURE", "UPSTREAM_FAILED"},
		{"OUTPUT_DONE", "WAIVED", "USAGE_MISSING", "INVALID_STREAM"},
	} {
		t.Run(sample.generation, func(t *testing.T) {
			frames := "event: accepted\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"priceVersion\":\"v1\"}\n\n" +
				"event: content\ndata: {\"text\":\"partial\"}\n\n" +
				fmt.Sprintf("event: billing\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"generationState\":%q,\"billingState\":%q,\"settlementReason\":%q,\"terminal\":true}\n\n",
					sample.generation, sample.billing, sample.reason)
			stream := newBuiltinAIStream(io.NopCloser(strings.NewReader(frames)), BuiltinAIRound{Session: session, RequestKey: "k1"}, func() {})
			defer stream.Close()
			completion := &builtinAICompletion{BuiltinAIStream: stream}
			chunk, err := completion.Recv()
			if err != nil || len(chunk.Choices) != 1 || chunk.Choices[0].Delta.Content != "partial" {
				t.Fatalf("partial output was lost: %#v (%v)", chunk, err)
			}
			chunk, err = completion.Recv()
			if BuiltinAIErrorReason(err) != sample.want || len(chunk.Choices) != 0 {
				t.Fatalf("uncompleted output was projected as done: %#v (%v)", chunk, err)
			}
		})
	}
}

func TestBuiltinAIFailedSettlementKeepsProviderError(t *testing.T) {
	setBuiltinAICloudTestUser(t, "test-user", "test-session")
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	const frames = "event: accepted\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"priceVersion\":\"v1\"}\n\n" +
		"event: error\ndata: {\"requestId\":\"r1\",\"reason\":\"STATUS_CHANGED\"}\n\n" +
		"event: billing\ndata: {\"requestId\":\"r1\",\"requestKey\":\"k1\",\"billingState\":\"WAIVED\",\"terminal\":true}\n\n"
	round := BuiltinAIRound{Session: session, RequestKey: "k1"}
	stream := newBuiltinAIStream(io.NopCloser(strings.NewReader(frames)), round, func() {})
	defer stream.Close()
	completion := &builtinAICompletion{BuiltinAIStream: stream}
	chunk, err := completion.Recv()
	if BuiltinAIErrorReason(err) != "STATUS_CHANGED" || len(chunk.Choices) != 0 {
		t.Fatalf("terminal provider failure became successful output: %#v (%v)", chunk, err)
	}
	if _, err = completion.Recv(); !errors.Is(err, io.EOF) {
		t.Fatalf("terminal stream read: %v", err)
	}
}

func TestBuiltinAIWebPIsConvertedWithoutMutatingOriginal(t *testing.T) {
	const original = "data:image/webp;base64,UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAUAmJaACdLoB+AAF9AAA/vFNr/zNExzH7V//hV8bkLCgAA=="
	messages := []openai.ChatCompletionMessage{{Role: "user", MultiContent: []openai.ChatMessagePart{{
		Type: openai.ChatMessagePartTypeImageURL, ImageURL: &openai.ChatMessageImageURL{URL: original},
	}}}}
	supported, err := builtinAIImageMessages(messages, 4<<20)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(supported[0].MultiContent[0].ImageURL.URL, "data:image/png;base64,") ||
		messages[0].MultiContent[0].ImageURL.URL != original {
		t.Fatal("WebP conversion changed original input or failed to produce PNG")
	}
}

func TestBuiltinAICloudIsolationAndSwitch(t *testing.T) {
	setBuiltinAICloudTestUser(t, "first", "first-token")
	initial, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	util.CurrentCloudRegion = 1
	if _, err = CurrentBuiltinAICloudSession(); BuiltinAIErrorReason(err) != "AI_NOT_ENABLED" {
		t.Fatalf("cross-region request allowed: %v", err)
	}
	util.CurrentCloudRegion = 0
	Conf.SetUser(&conf.User{UserId: "second", UserToken: "second-token"})
	Conf.SetUser(&conf.User{UserId: "first", UserToken: "first-token"})
	if initial.Current() {
		t.Fatal("snapshot survived an account switch and return")
	}
	current, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	finish := beginBuiltinAICloudAuthChange()
	busy := current.Current()
	finish()
	if busy || current.Current() {
		t.Fatal("snapshot survived a login transition")
	}
}

func TestBuiltinAIAutomaticOCRScope(t *testing.T) {
	setBuiltinAICloudTestUser(t, "first", "first-token")
	previousWorkspace, previousData := util.WorkspaceDir, util.DataDir
	t.Cleanup(func() { util.WorkspaceDir, util.DataDir = previousWorkspace, previousData })
	util.WorkspaceDir, util.DataDir = t.TempDir(), t.TempDir()
	Conf.CookieKey = "isolated-test-key"
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	if HasBuiltinAutomaticOCRScope("high") {
		t.Fatal("automatic OCR was authorized by default")
	}
	if err := SaveBuiltinAutomaticOCRScope(BuiltinAIRound{Session: session, StatusVersion: 4, ReasoningEffort: "high"}); err != nil {
		t.Fatal(err)
	}
	if !HasBuiltinAutomaticOCRScope("high") || HasBuiltinAutomaticOCRScope("low") {
		t.Fatal("automatic OCR scope did not bind reasoning effort")
	}
	workspace := util.WorkspaceDir
	util.WorkspaceDir = t.TempDir()
	if HasBuiltinAutomaticOCRScope("high") {
		t.Fatal("automatic OCR scope survived a workspace switch")
	}
	util.WorkspaceDir = workspace
	Conf.SetUser(&conf.User{UserId: "second", UserToken: "second-token"})
	if HasBuiltinAutomaticOCRScope("high") {
		t.Fatal("automatic OCR scope survived an account switch")
	}
	Conf.SetUser(&conf.User{UserId: "first", UserToken: "first-token"})
	if err := RevokeBuiltinAutomaticOCRScope(); err != nil {
		t.Fatal(err)
	}
	if HasBuiltinAutomaticOCRScope("high") {
		t.Fatal("automatic OCR scope survived explicit revocation")
	}
}

func TestBuiltinAIAutomaticOCRChecksScopeAtDispatch(t *testing.T) {
	setBuiltinAICloudTestUser(t, "ocr-owner", "test-session")
	workspace, data, readOnly := util.WorkspaceDir, util.DataDir, util.ReadOnly
	t.Cleanup(func() { util.WorkspaceDir, util.DataDir, util.ReadOnly = workspace, data, readOnly })
	util.WorkspaceDir = t.TempDir()
	util.DataDir = filepath.Join(util.WorkspaceDir, "data")
	util.ReadOnly = false
	Conf.CookieKey = "isolated-ocr-test-key"
	ocr := conf.OCR{Provider: "ai", AIModelID: BuiltinAIModelID, ReasoningEffort: "high", Auto: true}
	Conf.OCR.Store(&ocr)
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	approval := BuiltinAIRound{Session: session, StatusVersion: 4, ReasoningEffort: "high"}
	if err = SaveBuiltinAutomaticOCRScope(approval); err != nil {
		t.Fatal(err)
	}
	builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/apis/siyuan/ai/getAccount" {
			t.Errorf("unexpected model dispatch: %s", request.URL.Path)
		}
		body := `{"code":0,"data":{"contractVersion":1,"accountStatus":1,"statusVersion":4,"limits":{"maxOutputTokens":32}}}`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	}))
	round, err := builtinAutomaticOCRRound(context.Background(), ocr, "", util.PreparedImage{MIMEType: "image/png"})
	if err != nil {
		t.Fatal(err)
	}
	if round.BeforeSend == nil {
		t.Fatal("automatic OCR round has no dispatch check")
	}
	if err = round.BeforeSend(); err != nil {
		t.Fatal(err)
	}
	disabled := ocr
	disabled.Auto = false
	Conf.OCR.Store(&disabled)
	if err = round.BeforeSend(); BuiltinAIErrorReason(err) != "FORBIDDEN" {
		t.Fatalf("automatic OCR disable did not fence the prepared round: %v", err)
	}
	Conf.OCR.Store(&ocr)
	if err = RevokeBuiltinAutomaticOCRScope(); err != nil {
		t.Fatal(err)
	}
	if err = round.BeforeSend(); BuiltinAIErrorReason(err) != "FORBIDDEN" {
		t.Fatalf("scope revocation did not fence the prepared round: %v", err)
	}
	approval.StatusVersion++
	if err = SaveBuiltinAutomaticOCRScope(approval); err != nil {
		t.Fatal(err)
	}
	if err = round.BeforeSend(); BuiltinAIErrorReason(err) != "STATUS_CHANGED" {
		t.Fatalf("a newer status authorization admitted an older round: %v", err)
	}
	Conf.SetUser(&conf.User{UserId: "another-ocr-owner", UserToken: "other-test-session"})
	if err = round.BeforeSend(); BuiltinAIErrorReason(err) != "STATUS_CHANGED" {
		t.Fatalf("account switch did not fence the prepared round: %v", err)
	}
}

type builtinAILoopbackTransport struct{ endpoint *url.URL }

func (transport builtinAILoopbackTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.URL.Scheme != "https" || request.URL.Host != "ld246.com" {
		return nil, errors.New("unexpected cloud request destination")
	}
	request = request.Clone(request.Context())
	request.URL.Scheme, request.URL.Host = transport.endpoint.Scheme, transport.endpoint.Host
	request.Host = "localhost:" + request.URL.Port()
	return http.DefaultTransport.RoundTrip(request)
}

// TestBuiltinAIRealSymphonye 仅使用显式指定的隔离服务与测试账号，凭据由本机文件提供。
func TestBuiltinAIRealSymphonye(t *testing.T) {
	endpoint := os.Getenv("SIYUAN_AI_TEST_LOOPBACK")
	accountName := os.Getenv("SIYUAN_AI_TEST_USERNAME")
	passwordPath := os.Getenv("SIYUAN_AI_TEST_PASSWORD_FILE")
	if endpoint == "" || accountName == "" || passwordPath == "" {
		t.Skip("isolated Symphonye fixture is not configured")
	}
	base, err := url.Parse(endpoint)
	if err != nil || base.Scheme != "http" || base.Hostname() != "127.0.0.1" || base.Port() == "" ||
		base.User != nil || base.Path != "" || base.RawQuery != "" || base.Fragment != "" {
		t.Fatal("expected explicit loopback HTTP test endpoint")
	}
	password, err := os.ReadFile(passwordPath)
	if err != nil {
		t.Fatal("failed to read the isolated login fixture")
	}
	body, err := json.Marshal(map[string]string{"userName": accountName, "userPassword": strings.TrimSpace(string(password))})
	if err != nil {
		t.Fatal("failed to encode the isolated login fixture")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	login, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/api/v2/login", bytes.NewReader(body))
	if err != nil {
		t.Fatal("failed to build login request")
	}
	login.Host = "localhost:" + base.Port()
	login.Header.Set("Content-Type", "application/json")
	login.Header.Set("User-Agent", "Mozilla/5.0")
	response, err := (&http.Client{CheckRedirect: builtinAICloudHTTP.CheckRedirect}).Do(login)
	if err != nil {
		t.Fatal("isolated login request failed")
	}
	var loginResult struct {
		Code  *int   `json:"code"`
		Token string `json:"token"`
	}
	decodeErr := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&loginResult)
	response.Body.Close()
	if response.StatusCode != http.StatusOK || decodeErr != nil || loginResult.Code == nil || *loginResult.Code != 0 || loginResult.Token == "" {
		t.Fatalf("isolated login returned no session (HTTP %d)", response.StatusCode)
	}

	setBuiltinAICloudTestUser(t, accountName, loginResult.Token)
	builtinAICloudHTTP = newBuiltinAIHTTPClient(builtinAILoopbackTransport{endpoint: base})
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	state, err := session.Account(ctx)
	if err != nil || state.AccountStatus != 1 || state.AvailableUnits != "1100000000" || state.Limits == nil {
		t.Fatalf("unexpected starting wallet status=%d balance=%s, err=%v", state.AccountStatus, state.AvailableUnits, err)
	}
	key := "go-cross-language-" + time.Now().UTC().Format("20060102150405000000")
	round := BuiltinAIRound{Session: session, RequestKey: key, StatusVersion: state.StatusVersion, ReasoningEffort: "disabled",
		MaxOutputTokens: min(128, state.Limits.MaxOutputTokens), Limits: *state.Limits}
	stream, err := round.Open(ctx, []openai.ChatCompletionMessage{{Role: "user", Content: "Reply with OK."}}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	var accepted, output bool
	for {
		event, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		switch event.Name {
		case "accepted":
			accepted = true
		case "content":
			output = accepted
		case "billing":
			var result apicontract.AIBuiltinBilling
			if err := json.Unmarshal(event.Data, &result); err != nil || result.AvailableUnits != "175000000" ||
				result.TotalTokens == nil || *result.TotalTokens != 3250 || result.ChargedUnits == nil || *result.ChargedUnits != "925000000" {
				t.Fatalf("unexpected billing receipt (balance=%s)", result.AvailableUnits)
			}
		}
	}
	if !accepted || !output {
		t.Fatal("isolated stream did not deliver accepted and content events")
	}
	committed, err := session.Lookup(ctx, key)
	if err != nil || !committed.Terminal || committed.BillingState != "SETTLED" {
		t.Fatalf("settlement cannot be recovered using the original key: %v", err)
	}
}
