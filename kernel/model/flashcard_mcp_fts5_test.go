// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"errors"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/flashcard"
)

func TestFlashcardMCPAddRetryDedupAndSoftRemoval(t *testing.T) {
	fixture := setupFileOperationTest(t)
	setupFoldTransactionDatabase(t, fixture)
	normalizeAppConf(Conf)
	Conf.System.Load().ID = "mcp-flashcard-test"
	Conf.Flashcard.Store(conf.NewFlashcard())
	t.Cleanup(closeFlashcardV2Store)

	ctx := t.Context()
	preview, err := PreviewLegacyFlashcardMigration(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = ActivateLegacyFlashcardMigration(ctx, preview.MigrationID, preview.RecordDigest); err != nil {
		t.Fatal(err)
	}
	set, err := CreateLegacyFlashcardV2ReviewSet(ctx, "", "MCP test")
	if err != nil {
		t.Fatal(err)
	}
	pair := FlashcardMCPCardText{Front: "<Question>", Back: "Answer\nsecond line"}
	first := FlashcardMCPAddRequest{OperationID: "first", ReviewSetID: set.ReviewSetID,
		Cards: []FlashcardMCPCardText{pair, {Front: "incomplete"}, pair}}
	result, err := AddFlashcardMCPCards(ctx, first)
	if err != nil || result.ActiveCards != 1 || len(result.Items) != 3 ||
		result.Items[0].CardID == "" || result.Items[1].Error == "" || result.Items[2].CardID != result.Items[0].CardID {
		t.Fatalf("unexpected add result: %+v, %v", result, err)
	}
	original := result.Items[0]
	closeFlashcardV2Store()
	retry, err := AddFlashcardMCPCards(ctx, first)
	if err != nil || result.BatchID != retry.BatchID || retry.Items[0] != original {
		t.Fatalf("retry did not reuse the saved source: %+v, %v", retry, err)
	}
	changed := first
	changed.Cards = []FlashcardMCPCardText{{Front: "new", Back: "pair"}}
	if _, err = AddFlashcardMCPCards(ctx, changed); !errors.Is(err, flashcard.ErrOperationConflict) {
		t.Fatalf("changed input with the same operation ID: %v", err)
	}
	first.OperationID = "duplicate"
	duplicate, err := AddFlashcardMCPCards(ctx, first)
	if err != nil || duplicate.Items[0] != original {
		t.Fatalf("new batch duplicated the card: %+v, %v", duplicate, err)
	}
	journal, err := loadFlashcardMCPJournal()
	if err != nil {
		t.Fatal(err)
	}
	page, err := PreviewFlashcardV2ReviewSet(ctx, set.ReviewSetID, nil, flashcard.CardSearchOptions{Now: time.Now().UnixMilli()})
	if err != nil || len(page.CardIDs) != 1 || page.CardIDs[0] != original.CardID {
		t.Fatalf("expected only the forward card in the review set: %+v, %v", page, err)
	}
	if _, err = ManageFlashcardV2Cards(ctx, flashcard.CardManagementRequest{OperationID: "remove",
		CardIDs: []string{original.CardID}, Action: flashcard.CardActionRemove, ChangedAt: time.Now().UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	removed, err := AddFlashcardMCPCards(ctx, first)
	if err != nil || removed.ActiveCards != 0 || removed.Items[0].CardID != original.CardID {
		t.Fatalf("retry restored a soft-deleted card: %+v, %v", removed, err)
	}
	if _, err = LoadTreeByBlockIDInExactBox(original.DocumentID, journal.NotebookID); err != nil {
		t.Fatalf("soft removal lost the source document: %v", err)
	}

	partial := FlashcardMCPCardText{Front: "Already written", Back: "Card not created yet"}
	key := flashcardMCPDigest([]string{set.ReviewSetID, partial.Front, partial.Back})
	source := flashcardMCPSource{DocumentID: ast.NewNodeID(), FrontID: ast.NewNodeID(),
		BackID: ast.NewNodeID(), CreatedAt: time.Now().UnixMilli()}
	journal.Sources[key] = source
	if _, err = SetLocalStorageVals(map[string]any{flashcardMCPStorageKey: journal}); err != nil {
		t.Fatal(err)
	}
	if err = ensureFlashcardMCPDocument(journal.NotebookID, key, source, partial); err != nil {
		t.Fatal(err)
	}
	completed, err := AddFlashcardMCPCards(ctx, FlashcardMCPAddRequest{
		OperationID: "partial", ReviewSetID: set.ReviewSetID, Cards: []FlashcardMCPCardText{partial},
	})
	if err != nil || completed.ActiveCards != 1 || completed.Items[0].DocumentID != source.DocumentID {
		t.Fatalf("retry after writing only the source did not reuse it: %+v, %v", completed, err)
	}
}
