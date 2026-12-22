// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model_test

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/internal/testutil/tooltest"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBuiltinAINativeToolDeclarations(t *testing.T) {
	definitions, want := tooltest.TransportTools(t)
	var body []byte
	session := model.BuiltinAISessionForTest(t, func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		var err error
		body, err = io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}},
			Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	client := model.NewBuiltinAIProviderClient(func(context.Context, openai.ChatCompletionRequest) (model.BuiltinAIRound, error) {
		return model.BuiltinAIRound{Session: session, RequestKey: "offline"}, nil
	})
	stream, err := util.CreateOpenAICompletionStream(t.Context(), client, util.OpenAIProtocolChatCompletions, openai.ChatCompletionRequest{
		Model: model.BuiltinAIModel, Messages: []openai.ChatCompletionMessage{{Role: "user", Content: "hello"}}, Tools: definitions,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	stream.Close()
	tooltest.CheckModelRequest(t, "builtin", body, want)
}
