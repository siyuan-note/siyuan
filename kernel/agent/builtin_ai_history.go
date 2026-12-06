// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"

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
			if call.Result != "" && call.SourceNotebookIDs == nil && hasEncryptedNotebooks {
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
