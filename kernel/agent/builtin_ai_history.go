// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/sashabaranov/go-openai"
	kernelModel "github.com/siyuan-note/siyuan/kernel/model"
)

type BuiltinAIHistory struct {
	Digest             [32]byte
	BlockIDs           []string
	NotebookIDs        []string
	AllowedNotebookIDs []string
	ResolvedMessage    string
	latestImages       []AgentAttachment
	images             *builtinAIImageScope
}

type builtinAIImageScope struct {
	sync.RWMutex
	digests map[[32]byte]struct{}
}

type builtinAIHistoryContextKey struct{}

func ContextWithBuiltinAIHistory(ctx context.Context, history BuiltinAIHistory) context.Context {
	return context.WithValue(ctx, builtinAIHistoryContextKey{}, history)
}

func readBuiltinAICheckpoint(id string) (*agentCheckpoint, [32]byte, error) {
	if !isValidSessionID(id) {
		return nil, [32]byte{}, errors.New("invalid session id")
	}
	data, err := os.ReadFile(filepath.Join(sessionsDir(), id, "session.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, sha256.Sum256(nil), nil
	}
	if err != nil {
		return nil, [32]byte{}, err
	}
	var checkpoint agentCheckpoint
	if err := json.Unmarshal(data, &checkpoint); err != nil {
		return nil, [32]byte{}, err
	}
	// 置顶、标题和时间不影响后续实际发送的历史内容。
	history, err := json.Marshal(checkpoint.Entries)
	return &checkpoint, sha256.Sum256(history), err
}

func ReadBuiltinAIHistory(id string) (BuiltinAIHistory, error) {
	checkpoint, digest, err := readBuiltinAICheckpoint(id)
	result := BuiltinAIHistory{Digest: digest}
	if err != nil || checkpoint == nil {
		return result, err
	}
	_, result.latestImages = latestAgentMessageAttachments(entriesToAgentMessages(checkpoint.Entries))
	hasEncryptedNotebooks := len(kernelModel.ListAllEncryptedBoxIDs()) != 0
	for _, entry := range checkpoint.Entries {
		if entry.Type != "user" && entry.Type != "assistant" {
			continue
		}
		for _, reference := range entry.References {
			if reference.MessageID == "" {
				result.BlockIDs = append(result.BlockIDs, reference.ID)
			}
		}
		if ctx := entry.EditorContext; ctx != nil {
			if ctx.NotebookID != "" {
				result.NotebookIDs = append(result.NotebookIDs, ctx.NotebookID)
			}
			result.BlockIDs = append(result.BlockIDs, ctx.ActiveDocID, ctx.FocusedBlockID)
			result.BlockIDs = append(result.BlockIDs, ctx.SelectedBlockIDs...)
			result.BlockIDs = append(result.BlockIDs, ctx.VisibleBlockIDs...)
		}
		for _, call := range entry.ToolCalls {
			if call.Result != "" && call.SourceNotebookIDs == nil && hasEncryptedNotebooks &&
				!isLegacySystemTimeResult(call) && !isLegacyQuestionResult(call, entry.RoundID, checkpoint.Entries) {
				return result, errUnverifiedAgentToolHistory
			}
			if call.SourceNotebookIDs != nil {
				result.NotebookIDs = append(result.NotebookIDs, (*call.SourceNotebookIDs)...)
			}
			for _, attachment := range call.Attachments {
				result.BlockIDs = append(result.BlockIDs, attachment.DocumentID)
			}
		}
	}
	return result, nil
}

var errUnverifiedAgentToolHistory = errors.New("agent history contains tool results with unverified notebook sources")

// 旧版提交丢失工具来源时，只接纳格式与内置时间工具完全一致的结果。
func isLegacySystemTimeResult(call AgentToolCall) bool {
	if call.Name != "system" || call.State != "finished" || len(call.Attachments) != 0 ||
		len(call.Arguments) != 1 || call.Arguments["action"] != "current_time" {
		return false
	}
	if call.ArgumentsJSON != "" {
		var args bytes.Buffer
		if err := json.Compact(&args, []byte(call.ArgumentsJSON)); err != nil || args.String() != `{"action":"current_time"}` {
			return false
		}
	}
	stamp := strings.TrimSuffix(strings.TrimPrefix(call.Result, "[tool_output]\n"), "\n[/tool_output]")
	value, err := time.Parse(time.RFC3339, stamp)
	return err == nil && value.Format(time.RFC3339) == stamp && call.Result == wrapToolOutput(stamp)
}

// 旧版会话可能没有提问工具的来源字段。只接纳内核固定的结束状态，或同轮提问记录中原样提交的回答。
func isLegacyQuestionResult(call AgentToolCall, roundID string, entries []SessionEntry) bool {
	if call.Name != "question" || call.State != "finished" || roundID == "" || len(call.Attachments) != 0 ||
		len(call.Arguments) != 1 {
		return false
	}
	questions, ok := call.Arguments["questions"].([]any)
	if !ok || len(questions) == 0 {
		return false
	}
	for _, question := range questions {
		item, _ := question.(map[string]any)
		if prompt, _ := item["question"].(string); strings.TrimSpace(prompt) == "" {
			return false
		}
	}
	if call.ArgumentsJSON != "" {
		args, err := parseToolArgs(call.ArgumentsJSON)
		if err != nil || !reflect.DeepEqual(args, call.Arguments) {
			return false
		}
	}
	switch call.Result {
	case wrapToolOutput(questionCancelled), wrapToolOutput(questionTimedOut), wrapToolOutput(questionUnanswered):
		return true
	}
	args, err := json.Marshal(questions)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.Type != "question" || entry.RoundID != roundID || entry.QuestionID == "" ||
			entry.Status != "submitted" || len(entry.Answers) == 0 ||
			call.Result != wrapToolOutput(strings.Join(entry.Answers, ", ")) {
			continue
		}
		rawQuestions, err := json.Marshal(entry.Questions)
		if err == nil && bytes.Equal(rawQuestions, args) {
			return true
		}
	}
	return false
}

// BindImages 记录本次请求的图片指纹，发送时核对图片有没有被替换。
func (history *BuiltinAIHistory) BindImages() {
	attachments := agentMessageAttachments(AgentMessage{Role: "user", Content: history.ResolvedMessage})
	if len(attachments) == 0 {
		attachments = history.latestImages
	}
	history.latestImages = nil
	history.images = &builtinAIImageScope{digests: map[[32]byte]struct{}{}}
	history.allowToolImages(attachments)
}

func (history BuiltinAIHistory) allowToolImages(attachments []AgentAttachment) {
	if history.images == nil {
		return
	}
	message, _ := buildAttachmentMessage(attachments)
	history.images.Lock()
	defer history.images.Unlock()
	for _, part := range message.MultiContent {
		if part.ImageURL == nil {
			continue
		}
		digest := sha256.Sum256([]byte(part.ImageURL.URL))
		history.images.digests[digest] = struct{}{}
	}
}

// AllowsImages 核对实际发出的图片，拒绝授权后替换的文件或来源不明的图片。
func (history BuiltinAIHistory) AllowsImages(messages []openai.ChatCompletionMessage) bool {
	if history.images != nil {
		history.images.RLock()
		defer history.images.RUnlock()
	}
	for _, message := range messages {
		for _, part := range message.MultiContent {
			if part.ImageURL == nil {
				continue
			}
			if history.images == nil {
				return false
			}
			if _, ok := history.images.digests[sha256.Sum256([]byte(part.ImageURL.URL))]; !ok {
				return false
			}
		}
	}
	return true
}
