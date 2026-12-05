// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/httpclient"
)

type anthropicProviderRoundTrip func(*http.Request) (*http.Response, error)

func (f anthropicProviderRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestAnthropicPromptCaching(t *testing.T) {
	for _, test := range []struct {
		name, endpoint string
		tools, cached  bool
	}{
		{"official", "https://api.anthropic.com/v1", true, true},
		{"without tools", "https://api.anthropic.com/v1", false, false},
		{"custom gateway", "https://example.com/v1", true, false},
		{"alternate port", "https://api.anthropic.com:8080/v1", true, false},
		{"OpenRouter", "https://openrouter.ai/api/v1", true, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := context.Background()
			request := openai.ChatCompletionRequest{
				Model: "claude-test",
				Messages: []openai.ChatCompletionMessage{
					{Role: "system", Content: "First instruction"},
					{Role: "system", Content: "Second instruction"},
					{Role: "user", Content: "Hello"},
				},
			}
			if test.tools {
				for _, name := range []string{"first", "second"} {
					request.Tools = append(request.Tools, openai.Tool{Type: openai.ToolTypeFunction,
						Function: &openai.FunctionDefinition{Name: name, Parameters: map[string]string{"type": "object"}}})
				}
			}
			var payloads []anthropicRequest
			client := &AIClient{baseURL: test.endpoint, anthropicHTTP: &http.Client{
				Transport: anthropicProviderRoundTrip(func(r *http.Request) (*http.Response, error) {
					data, err := io.ReadAll(r.Body)
					if err != nil {
						t.Fatal(err)
					}
					var payload anthropicRequest
					if err = json.Unmarshal(data, &payload); err != nil {
						t.Fatal(err)
					}
					expectedMarkers := 0
					if test.cached {
						expectedMarkers = 3
					}
					if markers := strings.Count(string(data), `"cache_control":`); markers != expectedMarkers {
						t.Errorf("sent %d cache breakpoints, want %d: %s", markers, expectedMarkers, data)
					}
					payloads = append(payloads, payload)
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(
						`{"id":"msg","content":[{"type":"text","text":"Hello"}],"stop_reason":"end_turn","usage":{"input_tokens":5,"cache_read_input_tokens":100}}`))}, nil
				}),
			}}
			completion, err := createAnthropicCompletion(ctx, client, request)
			if err != nil {
				t.Fatal(err)
			}
			if got := completion.Usage.PromptTokensDetails.CachedTokens; got != 100 {
				t.Fatalf("cached tokens = %d, want 100", got)
			}
			stream, err := createAnthropicStream(ctx, client, request)
			if err != nil {
				t.Fatal(err)
			}
			stream.Close()
			if len(payloads) != 2 || payloads[0].Stream || !payloads[1].Stream {
				t.Fatalf("expected both completion and stream requests, got %#v", payloads)
			}
			checkCache := func(field string, cache *anthropicCache, expected bool) {
				t.Helper()
				if (cache != nil) != expected || cache != nil && cache.Type != "ephemeral" {
					t.Errorf("%s cache = %#v, want ephemeral cache: %t", field, cache, expected)
				}
			}
			for _, payload := range payloads {
				if payload.MaxTokens != 4096 {
					t.Errorf("default output token limit = %d, want 4096", payload.MaxTokens)
				}
				checkCache("request", payload.CacheControl, test.cached)
				checkCache("first instruction", payload.System[0].CacheControl, false)
				checkCache("last instruction", payload.System[1].CacheControl, test.cached)
				if test.tools {
					checkCache("first tool", payload.Tools[0].CacheControl, false)
					checkCache("last tool", payload.Tools[1].CacheControl, test.cached)
				}
			}
		})
	}
}

func TestAnthropicProviderAuthentication(t *testing.T) {
	for _, test := range []struct {
		baseURL string
		headers map[string]string
		auth    string
		key     string
	}{
		{"https://openrouter.ai/api/v1", nil, "Bearer key", ""},
		{"https://openrouter.ai/api", map[string]string{"authorization": "Bearer custom"}, "Bearer custom", ""},
		{"https://api.anthropic.com/v1", nil, "", "key"},
		{"https://openrouter.ai.example.com/api/v1", nil, "", "key"},
	} {
		t.Run(test.baseURL+test.auth, func(t *testing.T) {
			client := newAnthropicHTTPClient("key", test.baseURL, test.headers)
			transport := client.Transport.(*httpclient.UserAgentTransport).Base.(*aiProviderHeaderTransport)
			calls := 0
			transport.base = anthropicProviderRoundTrip(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls == 1 {
					if r.Header.Get("Authorization") != test.auth || r.Header.Get("x-api-key") != test.key {
						t.Error("unexpected provider credentials")
					}
					return &http.Response{StatusCode: http.StatusTemporaryRedirect,
						Header: http.Header{"Location": {"https://other.example.com/messages"}},
						Body:   io.NopCloser(strings.NewReader("")), Request: r}, nil
				}
				if r.Header.Get("Authorization") != "" || r.Header.Get("x-api-key") != "" {
					t.Error("credentials sent to redirect destination")
				}
				return &http.Response{StatusCode: http.StatusOK, Header: http.Header{},
					Body: io.NopCloser(strings.NewReader("{}")), Request: r}, nil
			})
			response, err := client.Get(test.baseURL + "/messages")
			if err != nil {
				t.Fatal(err)
			}
			response.Body.Close()
			if calls != 2 {
				t.Fatalf("expected request and redirect, got %d", calls)
			}
		})
	}
}

func TestAnthropicProviderModelsEndpoint(t *testing.T) {
	for _, host := range []string{"dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com"} {
		for _, suffix := range []string{"", "/", "/v1", "/v1/"} {
			input := "https://" + host + "/apps/anthropic" + suffix
			want := "https://" + host + "/compatible-mode/v1"
			if got := anthropicModelsBaseURL(input); got != want {
				t.Errorf("models endpoint for %s: got %s, want %s", input, got, want)
			}
		}
	}
	for _, input := range []string{
		"https://api.anthropic.com/v1", "https://gateway.example.com/apps/anthropic",
		"https://dashscope.aliyuncs.com.example.com/apps/anthropic",
		"https://dashscope.aliyuncs.com/apps/anthropic?route=custom",
		"https://dashscope.aliyuncs.com/custom/apps/anthropic",
		"https://coding.dashscope.aliyuncs.com/apps/anthropic",
		"https://dashscope.aliyuncs.com:8443/apps/anthropic",
	} {
		if got := anthropicModelsBaseURL(input); got != "" {
			t.Errorf("custom endpoint must be preserved: %s became %s", input, got)
		}
	}
}
