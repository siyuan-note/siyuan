// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type builtinAICompletion struct {
	*BuiltinAIStream
	finish          string
	generationState string
	lastReason      string
	toolBytes       int
	toolDeltas      []openai.ChatCompletionStreamChoice
	pending         []openai.ChatCompletionStreamChoice
}

func NewBuiltinAIProviderClient(authorize func(context.Context, openai.ChatCompletionRequest) (BuiltinAIRound, error)) *util.AIClient {
	return util.NewManagedAIClient(func(ctx context.Context, request openai.ChatCompletionRequest) (util.OpenAICompletionReceiver, error) {
		if request.Model != BuiltinAIModel {
			return nil, &BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
		}
		round, err := authorize(ctx, request)
		if err != nil {
			return nil, err
		}
		desired := max(request.MaxCompletionTokens, request.MaxTokens)
		if desired > 0 {
			round.MaxOutputTokens = min(round.MaxOutputTokens, desired)
			round.explicitMaxOutputTokens = true
		}
		var toolChoice json.RawMessage
		if request.ToolChoice != nil {
			toolChoice, err = json.Marshal(request.ToolChoice)
			if err != nil {
				return nil, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
			}
		}
		stream, err := round.Open(ctx, request.Messages, request.Tools, toolChoice)
		if err != nil {
			return nil, err
		}
		return &builtinAICompletion{BuiltinAIStream: stream}, nil
	})
}

func (completion *builtinAICompletion) Recv() (openai.ChatCompletionStreamResponse, error) {
	if len(completion.pending) > 0 {
		if !completion.round.Session.Current() {
			return openai.ChatCompletionStreamResponse{}, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
		}
		choice := completion.pending[0]
		completion.pending = completion.pending[1:]
		return openai.ChatCompletionStreamResponse{
			Model: BuiltinAIModel, ID: completion.RequestID(), Choices: []openai.ChatCompletionStreamChoice{choice},
		}, nil
	}
	for {
		event, err := completion.BuiltinAIStream.Recv()
		if err != nil {
			return openai.ChatCompletionStreamResponse{}, err
		}
		result := openai.ChatCompletionStreamResponse{Model: BuiltinAIModel, ID: completion.RequestID()}
		choice := openai.ChatCompletionStreamChoice{}
		switch event.Name {
		case "accepted":
			continue
		case "content", "reasoning":
			var delta apicontract.AIBuiltinDelta
			if err := json.Unmarshal(event.Data, &delta); err != nil {
				return result, err
			}
			if event.Name == "content" {
				choice.Delta.Content = delta.Text
			} else {
				choice.Delta.ReasoningContent = delta.Text
			}
		case "tool_call_delta":
			var delta apicontract.AIBuiltinToolDelta
			if err := json.Unmarshal(event.Data, &delta); err != nil {
				return result, err
			}
			choice.Delta.ToolCalls = []openai.ToolCall{{
				Index: &delta.Index, ID: delta.ID, Type: openai.ToolTypeFunction,
				Function: openai.FunctionCall{Name: delta.Name, Arguments: delta.Arguments},
			}}
			// 终态确认之前只缓存工具增量，避免上层在免单或缺失末帧时执行未验证的工具。
			completion.toolBytes += len(event.Data)
			if completion.toolBytes > 1<<20 || len(completion.toolDeltas) >= 4096 {
				return result, &BuiltinAICloudError{Reason: "INVALID_STREAM"}
			}
			completion.toolDeltas = append(completion.toolDeltas, choice)
			continue
		case "output_done":
			var output apicontract.AIBuiltinOutputDone
			if err := json.Unmarshal(event.Data, &output); err != nil {
				return result, err
			}
			completion.finish, completion.generationState = output.FinishReason, output.GenerationState
			continue
		case "error":
			var failure apicontract.AIBuiltinStreamError
			if err := json.Unmarshal(event.Data, &failure); err != nil {
				return result, err
			}
			completion.lastReason = failure.Reason
			continue
		case "billing":
			var billing apicontract.AIBuiltinBilling
			if err := json.Unmarshal(event.Data, &billing); err != nil {
				return result, err
			}
			if completion.lastReason != "" {
				return result, &BuiltinAICloudError{Reason: completion.lastReason}
			}
			settlementReason := ""
			if billing.SettlementReason != nil {
				settlementReason = *billing.SettlementReason
			}
			if billing.GenerationState == "STOPPED" || settlementReason == "USER_STOPPED" {
				return result, &BuiltinAICloudError{Reason: "USER_STOPPED"}
			}
			if billing.GenerationState == "FAILED" || completion.generationState == "FAILED" {
				return result, &BuiltinAICloudError{Reason: "UPSTREAM_FAILED"}
			}
			if completion.finish == "" {
				return result, &BuiltinAICloudError{Reason: "INVALID_STREAM"}
			}
			if completion.finish == "tool_calls" &&
				(billing.BillingState != "SETTLED" || completion.generationState != "TOOL_READY") {
				return result, &BuiltinAICloudError{Reason: "INVALID_TOOL_RESULT"}
			}
			if billing.TotalTokens != nil {
				result.Usage = &openai.Usage{TotalTokens: int(*billing.TotalTokens)}
				if billing.PromptTokens != nil {
					result.Usage.PromptTokens = *billing.PromptTokens
				}
				if billing.CompletionTokens != nil {
					result.Usage.CompletionTokens = *billing.CompletionTokens
				}
				if billing.CachedTokens != nil {
					result.Usage.PromptTokensDetails = &openai.PromptTokensDetails{CachedTokens: *billing.CachedTokens}
				}
			}
			choice.FinishReason = openai.FinishReason(completion.finish)
			if completion.finish == "tool_calls" && len(completion.toolDeltas) > 0 {
				completion.pending = append(completion.toolDeltas, choice)
				completion.toolDeltas = nil
				result.Choices = completion.pending[:1]
				completion.pending = completion.pending[1:]
				return result, nil
			}
		}
		result.Choices = []openai.ChatCompletionStreamChoice{choice}
		return result, nil
	}
}
