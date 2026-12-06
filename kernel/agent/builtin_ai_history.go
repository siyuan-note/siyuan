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
	"strings"
	"sync"

	"github.com/sashabaranov/go-openai"
	kernelModel "github.com/siyuan-note/siyuan/kernel/model"
)

type BuiltinAIHistory struct {
	Digest              [32]byte
	BlockIDs            []string
	NotebookIDs         []string
	Preview             string
	IncludesHistory     bool
	IncludesAttachments bool
	AllowedNotebookIDs  []string
	ResolvedMessage     string
	MemoryContext       string
	UsePreparedMemory   bool
	ImageDigest         [32]byte
	latestImages        []AgentAttachment
	images              *builtinAIImageScope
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
	var preview strings.Builder
	hasEncryptedNotebooks := len(kernelModel.ListAllEncryptedBoxIDs()) != 0
	for _, entry := range checkpoint.Entries {
		if entry.Type != "user" && entry.Type != "assistant" {
			continue
		}
		result.IncludesHistory = true
		if entry.BlockHTML != "" {
			result.IncludesAttachments = true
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
			if len(call.Attachments) != 0 {
				result.IncludesAttachments = true
			}
			for _, attachment := range call.Attachments {
				result.BlockIDs = append(result.BlockIDs, attachment.DocumentID)
			}
		}
		if preview.Len() < 8192 && entry.Content != "" {
			preview.WriteString(entry.Content)
			preview.WriteString("\n\n")
		}
	}
	result.Preview = strings.ToValidUTF8(preview.String()[:min(preview.Len(), 8192)], "")
	return result, nil
}

var errUnverifiedAgentToolHistory = errors.New("agent history contains tool results with unverified notebook sources")

// BindImages 记录当前发送会用到的图片指纹，确认之后仅允许发出相同图片。
func (history *BuiltinAIHistory) BindImages() {
	attachments := agentMessageAttachments(AgentMessage{Role: "user", Content: history.ResolvedMessage})
	if len(attachments) == 0 {
		attachments = history.latestImages
	}
	history.latestImages = nil
	history.IncludesAttachments = history.IncludesAttachments || len(attachments) != 0
	history.images = &builtinAIImageScope{digests: map[[32]byte]struct{}{}}
	hash := sha256.New()
	for _, digest := range history.allowToolImages(attachments) {
		_, _ = hash.Write(digest[:])
	}
	copy(history.ImageDigest[:], hash.Sum(nil))
}

func (history BuiltinAIHistory) allowToolImages(attachments []AgentAttachment) (digests [][32]byte) {
	if history.images == nil {
		return nil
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
		digests = append(digests, digest)
	}
	return digests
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
