// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var builtinAIRequestKey = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,96}$`)

func ValidBuiltinAIRequestKey(value string) bool { return builtinAIRequestKey.MatchString(value) }

func BuiltinAIReasoningEffort(effort string) (string, bool) {
	switch effort {
	case "", "medium", "high", "xhigh":
		return "high", true
	case "none", "disabled":
		return "disabled", true
	case "low", "max":
		return effort, true
	default:
		return "", false
	}
}

type BuiltinAIRound struct {
	Session                 BuiltinAICloudSession
	StatusVersion           uint64
	RequestKey              string
	ReasoningEffort         string
	MaxOutputTokens         int
	explicitMaxOutputTokens bool
	Limits                  apicontract.AIBuiltinLimits
	BeforeSend              func() error
}

type builtinAIGeneration struct {
	ContractVersion         int                            `json:"contractVersion"`
	RequestKey              string                         `json:"requestKey"`
	StatusVersion           uint64                         `json:"statusVersion"`
	ProviderKey             string                         `json:"providerKey"`
	ModelKey                string                         `json:"modelKey"`
	ReasoningEffort         string                         `json:"reasoningEffort"`
	Messages                []openai.ChatCompletionMessage `json:"messages"`
	MaxOutputTokens         int                            `json:"maxOutputTokens"`
	ExplicitMaxOutputTokens bool                           `json:"explicitMaxOutputTokens,omitempty"`
	DisclosureVersion       string                         `json:"disclosureVersion"`
	Tools                   []openai.Tool                  `json:"tools,omitempty"`
	ToolChoice              json.RawMessage                `json:"tool_choice,omitempty"`
}

func (round BuiltinAIRound) streamTimeoutSeconds() int {
	// 上游生成结束后，给云端结算及返回末帧预留一分钟。
	const maxGenerationSeconds = 600
	seconds := round.Limits.MaxStreamSeconds
	if seconds <= 0 {
		seconds = maxGenerationSeconds
	}
	return min(seconds, maxGenerationSeconds) + 60
}

func (round BuiltinAIRound) Open(ctx context.Context, messages []openai.ChatCompletionMessage, tools []openai.Tool, toolChoice json.RawMessage) (*BuiltinAIStream, error) {
	if !ValidBuiltinAIRequestKey(round.RequestKey) || len(messages) == 0 {
		return nil, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	messages, err := builtinAIImageMessages(messages, round.Limits.MaxImageBytes)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(builtinAIGeneration{
		ContractVersion: 1, RequestKey: round.RequestKey, StatusVersion: round.StatusVersion,
		ProviderKey: BuiltinAIProvider, ModelKey: BuiltinAIModel, ReasoningEffort: round.ReasoningEffort,
		Messages: messages, MaxOutputTokens: round.MaxOutputTokens, ExplicitMaxOutputTokens: round.explicitMaxOutputTokens,
		DisclosureVersion: BuiltinAIDisclosure,
		Tools:             tools, ToolChoice: toolChoice,
	})
	if err != nil || (round.Limits.MaxRequestBytes > 0 && len(body) > round.Limits.MaxRequestBytes) {
		return nil, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	if round.BeforeSend != nil {
		if err = round.BeforeSend(); err != nil {
			return nil, err
		}
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(round.streamTimeoutSeconds())*time.Second)
	bodyStream, err := round.Session.OpenStream(ctx, body)
	if err != nil {
		cancel()
		return nil, err
	}
	return newBuiltinAIStream(bodyStream, round, cancel), nil
}

func builtinAIImageMessages(messages []openai.ChatCompletionMessage, maxBytes int) ([]openai.ChatCompletionMessage, error) {
	const webpPrefix = "data:image/webp;base64,"
	const maxPixels = 16_000_000
	if maxBytes <= 0 {
		maxBytes = 4 << 20
	}
	result := slices.Clone(messages)
	for index, message := range messages {
		var parts []openai.ChatMessagePart
		for partIndex, part := range message.MultiContent {
			if part.Type != openai.ChatMessagePartTypeImageURL || part.ImageURL == nil {
				continue
			}
			encoded, webp := strings.CutPrefix(part.ImageURL.URL, webpPrefix)
			if !webp {
				continue
			}
			if len(encoded) > base64.StdEncoding.EncodedLen(maxBytes) {
				return nil, &BuiltinAICloudError{Reason: "IMAGE_LIMIT"}
			}
			raw, err := base64.StdEncoding.DecodeString(encoded)
			if err != nil {
				return nil, &BuiltinAICloudError{Reason: "INVALID_IMAGE"}
			}
			image, err := util.PrepareModelImageWithoutWebP(raw, maxBytes, maxPixels)
			if err != nil {
				return nil, &BuiltinAICloudError{Reason: "INVALID_IMAGE"}
			}
			if parts == nil {
				parts = slices.Clone(message.MultiContent)
			}
			imageURL := *part.ImageURL
			imageURL.URL = "data:" + image.MIMEType + ";base64," + base64.StdEncoding.EncodeToString(image.Data)
			parts[partIndex].ImageURL = &imageURL
		}
		if parts != nil {
			result[index].MultiContent = parts
		}
	}
	return result, nil
}

type BuiltinAIEvent struct {
	Name string
	Data json.RawMessage
}

type BuiltinAIStream struct {
	body       io.ReadCloser
	scanner    *bufio.Scanner
	round      BuiltinAIRound
	cancel     context.CancelFunc
	requestID  string
	outputDone bool
	settled    bool
}

func newBuiltinAIStream(body io.ReadCloser, round BuiltinAIRound, cancel context.CancelFunc) *BuiltinAIStream {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 4096), 1<<20)
	return &BuiltinAIStream{body: body, scanner: scanner, round: round, cancel: cancel}
}

func (stream *BuiltinAIStream) Close() {
	stream.cancel()
	stream.body.Close()
}

func (stream *BuiltinAIStream) Recv() (BuiltinAIEvent, error) {
	if stream.settled {
		return BuiltinAIEvent{}, io.EOF
	}
	var name string
	var payload bytes.Buffer
	for stream.scanner.Scan() {
		line := stream.scanner.Text()
		if line == "" {
			if payload.Len() == 0 {
				name = ""
				continue
			}
			event := BuiltinAIEvent{Name: name, Data: bytes.TrimSuffix(payload.Bytes(), []byte("\n"))}
			if !stream.round.Session.Current() {
				return BuiltinAIEvent{}, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
			}
			if !stream.valid(event) {
				return BuiltinAIEvent{}, &BuiltinAICloudError{Reason: "INVALID_STREAM"}
			}
			return event, nil
		}
		field, content, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		content = strings.TrimPrefix(content, " ")
		switch field {
		case "event":
			name = content
		case "data":
			if payload.Len()+len(content) >= 1<<20 {
				return BuiltinAIEvent{}, &BuiltinAICloudError{Reason: "INVALID_STREAM"}
			}
			payload.WriteString(content)
			payload.WriteByte('\n')
		}
	}
	if err := stream.scanner.Err(); err != nil {
		return BuiltinAIEvent{}, &BuiltinAICloudError{Reason: "STREAM_INTERRUPTED"}
	}
	return BuiltinAIEvent{}, &BuiltinAICloudError{Reason: "SETTLEMENT_PENDING"}
}

func (stream *BuiltinAIStream) valid(event BuiltinAIEvent) bool {
	switch event.Name {
	case "accepted":
		var accepted apicontract.AIBuiltinAccepted
		if stream.requestID != "" || json.Unmarshal(event.Data, &accepted) != nil ||
			accepted.RequestID == "" || accepted.RequestKey != stream.round.RequestKey || accepted.PriceVersion == "" {
			return false
		}
		stream.requestID = accepted.RequestID
	case "content", "reasoning":
		var delta apicontract.AIBuiltinDelta
		return stream.requestID != "" && !stream.outputDone && json.Unmarshal(event.Data, &delta) == nil
	case "tool_call_delta":
		var delta apicontract.AIBuiltinToolDelta
		return stream.requestID != "" && !stream.outputDone && json.Unmarshal(event.Data, &delta) == nil && delta.Index >= 0
	case "output_done":
		var output apicontract.AIBuiltinOutputDone
		if stream.requestID == "" || stream.outputDone || json.Unmarshal(event.Data, &output) != nil {
			return false
		}
		stream.outputDone = true
	case "billing":
		var billing apicontract.AIBuiltinBilling
		if stream.requestID == "" || json.Unmarshal(event.Data, &billing) != nil ||
			billing.RequestID != stream.requestID || billing.RequestKey != stream.round.RequestKey ||
			!billing.Terminal || (billing.BillingState != "SETTLED" && billing.BillingState != "WAIVED") {
			return false
		}
		stream.settled = true
	case "error":
		var failure apicontract.AIBuiltinStreamError
		return stream.requestID != "" && json.Unmarshal(event.Data, &failure) == nil && failure.Reason != "" &&
			(failure.RequestID == "" || failure.RequestID == stream.requestID)
	default:
		return false
	}
	return true
}

func (stream *BuiltinAIStream) RequestID() string { return stream.requestID }

func BuiltinAIErrorReason(err error) string {
	var failure *BuiltinAICloudError
	if errors.As(err, &failure) {
		return failure.Reason
	}
	return "SERVICE_UNAVAILABLE"
}
