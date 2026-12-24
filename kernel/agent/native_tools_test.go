// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/internal/testutil/tooltest"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestNativeToolInputCompatibility(t *testing.T) {
	previous := model.Conf
	t.Cleanup(func() { model.Conf = previous })
	model.Conf = model.NewAppConf()
	ai := conf.NewAI()
	ai.Agent.CapabilityPolicy = &conf.CapabilityPolicy{Default: "allow"}
	ai.Memory.Enabled = true
	ai.Decision.Enabled = true
	ai.Decision.Profiles[ai.Decision.Provider].APIKey = "offline"
	model.Conf.AI.Store(ai)

	want := tooltest.KernelInputs(false)
	var frontend []FrontendCapability
	for id, input := range tooltest.FrontendInputs(t) {
		frontend = append(frontend, FrontendCapability{ID: id, Source: "native", Description: id, InputSchema: input})
		want[frontendCapabilityModelName(id)] = input
	}
	t.Logf("registered %d kernel and %d frontend tools", len(want)-len(frontend), len(frontend))
	set, err := newMCPToolState(capabilityAccessContext{}).build(frontend)
	if err != nil {
		t.Fatal(err)
	}
	request := openai.ChatCompletionRequest{
		Model: "test", Messages: []openai.ChatCompletionMessage{{Role: "user", Content: "hello"}},
		Tools: set.definitions,
	}
	for _, tc := range []struct{ protocol, response string }{
		{util.OpenAIProtocolChatCompletions, `{"id":"chat","choices":[{"message":{"role":"assistant","content":"ok"}}]}`},
		{util.OpenAIProtocolResponses, `{"id":"resp","status":"completed","output":[]}`},
		{util.AnthropicProtocolMessages, `{"id":"msg","model":"test","content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`},
		{util.GeminiProtocolInteractions, `{"id":"i1","status":"completed","steps":[{"type":"model_output","content":[{"type":"text","text":"ok"}]}]}`},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			for _, mode := range []string{"stream", "completion"} {
				t.Run(mode, func(t *testing.T) {
					body := captureNativeRequest(t, request, tc.protocol, tc.response, mode == "stream")
					tooltest.CheckModelRequest(t, tc.protocol, body, want)
				})
			}
		})
	}

	t.Run("chatgpt", func(t *testing.T) {
		// 订阅通道在标准 Responses 请求外增加命名空间，使用真实序列化结果核对全部声明。
		raw := captureNativeRequest(t, request, util.OpenAIProtocolResponses, "", true)
		body, err := util.ChatGPTRequestBody(raw)
		if err != nil {
			t.Fatal(err)
		}
		var original struct {
			Tools json.RawMessage `json:"tools"`
		}
		var payload struct {
			Tools []json.RawMessage `json:"tools"`
		}
		if err = json.Unmarshal(raw, &original); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(body, &payload); err != nil {
			t.Fatal(err)
		}
		if len(payload.Tools) != 1 {
			t.Fatalf("expected one ChatGPT namespace, got %d", len(payload.Tools))
		}
		var namespace struct {
			Type  string          `json:"type"`
			Name  string          `json:"name"`
			Tools json.RawMessage `json:"tools"`
		}
		if err = json.Unmarshal(payload.Tools[0], &namespace); err != nil {
			t.Fatal(err)
		}
		if namespace.Type != "namespace" || namespace.Name != "siyuan" || !bytes.Equal(namespace.Tools, original.Tools) {
			t.Error("ChatGPT namespace changed the Responses tool declarations")
		}
		tooltest.CheckModelRequest(t, "chatgpt", payload.Tools[0], want)
	})

	t.Run("builtin", func(t *testing.T) {
		// 在授权前截获内置模型请求，避免访问云端或产生计费。
		stop := errors.New("captured builtin request")
		client := model.NewBuiltinAIProviderClient(func(_ context.Context, req openai.ChatCompletionRequest) (model.BuiltinAIRound, error) {
			body, err := json.Marshal(req)
			if err != nil {
				t.Fatal(err)
			}
			tooltest.CheckModelRequest(t, "builtin", body, want)
			return model.BuiltinAIRound{}, stop
		})
		request.Model = model.BuiltinAIModel
		if _, err := util.CreateOpenAICompletionStream(t.Context(), client, util.OpenAIProtocolChatCompletions, request, nil); !errors.Is(err, stop) {
			t.Fatalf("expected builtin request capture, got %v", err)
		}
	})
}

func captureNativeRequest(t *testing.T, request openai.ChatCompletionRequest, protocol, response string, streaming bool) []byte {
	t.Helper()
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var readErr error
		body, readErr = io.ReadAll(r.Body)
		if readErr != nil {
			t.Error(readErr)
		}
		if streaming {
			w.Header().Set("Content-Type", "text/event-stream")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, response)
	}))
	client := util.NewAIClientWithModel("offline", server.URL+"/v1", "test")
	var err error
	if streaming {
		var stream *util.OpenAICompletionStream
		stream, err = util.CreateOpenAICompletionStream(t.Context(), client, protocol, request, nil)
		if err == nil {
			stream.Close()
		}
	} else {
		_, err = util.CreateOpenAICompletion(t.Context(), client, protocol, request, nil)
	}
	server.Close()
	if err != nil {
		t.Fatal(err)
	}
	return body
}
