// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	flashcardMCPStorageKey = "flashcardMCP"
	flashcardMCPSourceHash = "custom-sy-flashcard-mcp-source"
)

var flashcardMCPWriteLock sync.Mutex

type FlashcardMCPCardText struct {
	Front string `json:"front"`
	Back  string `json:"back"`
}

type FlashcardMCPAddRequest struct {
	OperationID string                 `json:"operationID"`
	ReviewSetID string                 `json:"reviewSetID"`
	Cards       []FlashcardMCPCardText `json:"cards"`
}

type FlashcardMCPAddResult struct {
	BatchID     string                `json:"batchID"`
	ActiveCards int                   `json:"activeCards"`
	Items       []FlashcardMCPAddItem `json:"items"`
}

type FlashcardMCPAddItem struct {
	Index      int    `json:"index"`
	DocumentID string `json:"documentID,omitempty"`
	SourceID   string `json:"sourceID,omitempty"`
	CardID     string `json:"cardID,omitempty"`
	Active     bool   `json:"active"`
	Error      string `json:"error,omitempty"`
}

type flashcardMCPJournal struct {
	NotebookID string                        `json:"notebookID"`
	Batches    map[string]string             `json:"batches"`
	Sources    map[string]flashcardMCPSource `json:"sources"`
}

type flashcardMCPSource struct {
	DocumentID string `json:"documentID"`
	FrontID    string `json:"frontID"`
	BackID     string `json:"backID"`
	CreatedAt  int64  `json:"createdAt"`
}

// AddFlashcardMCPCards 先保存批次摘要和身份，再逐卡落盘。重试复用同一文档、块和卡源。
func AddFlashcardMCPCards(ctx context.Context, request FlashcardMCPAddRequest) (result FlashcardMCPAddResult, err error) {
	if util.ReadOnly {
		return result, errors.New("the workspace is read-only")
	}
	request.OperationID = strings.TrimSpace(request.OperationID)
	request.ReviewSetID = strings.TrimSpace(request.ReviewSetID)
	if request.OperationID == "" || len(request.OperationID) > 128 || request.ReviewSetID == "" ||
		len(request.Cards) < 1 || len(request.Cards) > 30 {
		return result, errors.New("operationID, reviewSetID and 1 to 30 cards are required")
	}
	flashcardMCPWriteLock.Lock()
	defer flashcardMCPWriteLock.Unlock()

	store, err := requireFlashcardV2Store(ctx, true)
	if err != nil {
		return result, err
	}
	_, err = store.Projection().ReviewSetCardPage(ctx, request.ReviewSetID, flashcard.CardSearchOptions{Limit: 1, Now: time.Now().UnixMilli()})
	if err != nil {
		return result, err
	}
	journal, err := loadFlashcardMCPJournal()
	if err != nil {
		return result, err
	}
	result.BatchID = flashcard.DeterministicID("mcp-flashcard-batch", journal.NotebookID, request.OperationID)
	digest := flashcardMCPDigest(request)
	if previous := journal.Batches[result.BatchID]; previous != "" && previous != digest {
		return result, flashcard.ErrOperationConflict
	}
	journal.Batches[result.BatchID] = digest
	result.Items = make([]FlashcardMCPAddItem, len(request.Cards))
	sourceKeys := make([]string, len(request.Cards))
	hasValidCard := false
	for index, card := range request.Cards {
		result.Items[index].Index = index
		if strings.TrimSpace(card.Front) == "" || strings.TrimSpace(card.Back) == "" ||
			len(card.Front) > 16000 || len(card.Back) > 16000 {
			result.Items[index].Error = "front and back must each contain 1 to 16000 bytes of plain text"
			continue
		}
		key := flashcardMCPDigest([]string{request.ReviewSetID, card.Front, card.Back})
		sourceKeys[index] = key
		hasValidCard = true
		if _, found := journal.Sources[key]; !found {
			journal.Sources[key] = flashcardMCPSource{DocumentID: ast.NewNodeID(), FrontID: ast.NewNodeID(),
				BackID: ast.NewNodeID(), CreatedAt: time.Now().UnixMilli()}
		}
	}
	if _, err = SetLocalStorageVals(map[string]any{flashcardMCPStorageKey: journal}); err != nil {
		return result, err
	}
	if !hasValidCard {
		return result, nil
	}
	if err = ctx.Err(); err != nil {
		return result, err
	}
	if err = openFlashcardMCPNotebook(journal.NotebookID); err != nil {
		return result, err
	}
	active := map[string]bool{}
	for index, key := range sourceKeys {
		if key == "" {
			continue
		}
		item := &result.Items[index]
		if cardErr := addFlashcardMCPCard(ctx, store, journal.NotebookID, request.ReviewSetID, key,
			journal.Sources[key], request.Cards[index], item); cardErr != nil {
			item.Error = cardErr.Error()
		}
		if item.Active && !active[item.CardID] {
			active[item.CardID] = true
			result.ActiveCards++
		}
	}
	return result, nil
}

func flashcardMCPDigest(value any) string {
	// 此处仅编码字符串、字符串列表与由它们组成的请求。
	data, _ := json.Marshal(value)
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}

func loadFlashcardMCPJournal() (journal flashcardMCPJournal, err error) {
	local, err := getLocalStorageWithError()
	if err != nil {
		return journal, err
	}
	if value, exists := local[flashcardMCPStorageKey]; exists {
		raw, encodeErr := json.Marshal(value)
		if encodeErr != nil {
			return journal, encodeErr
		}
		if err = json.Unmarshal(raw, &journal); err != nil {
			return journal, err
		}
		if !ast.IsNodeIDPattern(journal.NotebookID) || journal.Batches == nil || journal.Sources == nil {
			return journal, errors.New("the flashcard MCP write journal is invalid")
		}
		return journal, nil
	}
	return flashcardMCPJournal{NotebookID: ast.NewNodeID(), Batches: map[string]string{},
		Sources: map[string]flashcardMCPSource{}}, nil
}

func openFlashcardMCPNotebook(id string) error {
	if IsEncryptedBox(id) {
		return errors.New("the flashcard MCP notebook must be an ordinary notebook")
	}
	if Conf.Box(id) != nil {
		return nil
	}
	created := false
	if _, err := os.Stat(filepath.Join(util.DataDir, id)); os.IsNotExist(err) {
		if _, err = createBoxWithID("AI Flashcards", true, id); err != nil {
			return err
		}
		created = true
	} else if err != nil {
		return err
	}
	existed, err := mountBoxWithIndex(id, !created)
	if err != nil {
		return err
	}
	event := "mount"
	if created {
		event = "createnotebook"
	}
	evt := util.NewCmdResult(event, 0, util.PushModeBroadcast)
	evt.Data = map[string]any{"box": Conf.Box(id), "existed": existed}
	util.PushEvent(evt)
	return nil
}

func addFlashcardMCPCard(ctx context.Context, store *flashcard.Store, notebookID, reviewSetID, key string,
	source flashcardMCPSource, card FlashcardMCPCardText, item *FlashcardMCPAddItem) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ast.IsNodeIDPattern(source.DocumentID) || !ast.IsNodeIDPattern(source.FrontID) ||
		!ast.IsNodeIDPattern(source.BackID) || source.CreatedAt <= 0 {
		return errors.New("the flashcard MCP source journal entry is invalid")
	}
	sourceID := flashcard.DeterministicID("mcp-flashcard-source", notebookID, key)
	cardID := flashcard.BasicForwardCardID(sourceID)
	revision, found, err := store.Projection().CurrentEntity(ctx, flashcard.EntityCard, cardID)
	if err != nil {
		return err
	}
	if !found {
		if err = ensureFlashcardMCPDocument(notebookID, key, source, card); err != nil {
			return err
		}
		if _, err = CreateFlashcardV2BasicSource(ctx, flashcard.BasicSourceRequest{
			OperationID: flashcard.DeterministicID("mcp-flashcard-create", sourceID), SourceID: sourceID,
			BlockIDs: []string{source.FrontID, source.BackID}, Direction: flashcard.BasicDirectionForward,
			ReviewSetIDs: []string{reviewSetID}, CreatedAt: source.CreatedAt,
		}); err != nil {
			return err
		}
		item.Active = true
	} else if !revision.Deleted {
		var current flashcard.Card
		if err = json.Unmarshal(revision.Payload, &current); err != nil {
			return err
		}
		item.Active = current.GenerationStatus == flashcard.GenerationActive
	}
	item.DocumentID, item.SourceID, item.CardID = source.DocumentID, sourceID, cardID
	return nil
}

func ensureFlashcardMCPDocument(notebookID, key string, source flashcardMCPSource, card FlashcardMCPCardText) error {
	tree, err := LoadTreeByBlockIDInExactBox(source.DocumentID, notebookID)
	if errors.Is(err, ErrTreeNotFound) {
		dom := AgentBlockDOM(flashcardMCPParagraph(source.FrontID, card.Front) + flashcardMCPParagraph(source.BackID, card.Back))
		title := truncateFlashcardV2Title(strings.Join(strings.Fields(card.Front), " "), 100)
		_, err = CreateDocByParent(DocumentCreateRequest{Notebook: notebookID, ID: source.DocumentID,
			TitleFormat: "plain", Title: title, DOM: &dom, Attributes: map[string]string{flashcardMCPSourceHash: key}})
		if err != nil {
			return err
		}
		tree, err = LoadTreeByBlockIDInExactBox(source.DocumentID, notebookID)
	}
	if err != nil {
		return err
	}
	if tree.Root.IALAttr(flashcardMCPSourceHash) != key ||
		treenode.GetNodeInTree(tree, source.FrontID) == nil || treenode.GetNodeInTree(tree, source.BackID) == nil {
		return errors.New("the existing flashcard source document does not match the write journal")
	}
	return nil
}

func flashcardMCPParagraph(id, text string) string {
	escaped := html.EscapeString(strings.ReplaceAll(text, "\r\n", "\n"))
	return fmt.Sprintf(`<div data-type="NodeParagraph" data-node-id="%s"><div contenteditable="true">%s</div></div>`,
		id, strings.ReplaceAll(escaped, "\n", "<br />"))
}
