// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"testing"

	"github.com/88250/lute/ast"
)

func TestFlashcardStartupDoesNotHoldDocumentReadsOrWrites(t *testing.T) {
	done := make(chan struct{})
	previous := flashcardStartup.Swap(&done)
	t.Cleanup(func() { flashcardStartup.Store(previous) })

	block := &ast.Node{Type: ast.NodeParagraph, ID: ast.NewNodeID()}
	if marker := fillFlashcardSourceMarkers([]*ast.Node{block}, block.ID); marker != flashcardSourcePending ||
		block.IALAttr(nodeAttrFlashcardSource) != flashcardSourcePending {
		t.Fatalf("document did not defer its flashcard markers: %q", marker)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	transactions := []*Transaction{{DoOperations: []*Operation{{Action: "update", ID: block.ID}}}}
	if err := ValidateFlashcardTransactions(ctx, transactions); err != nil {
		t.Fatalf("regular editing waited for flashcards: %v", err)
	}
	transactions[0].DoOperations[0].Action = "addFlashcards"
	if err := ValidateFlashcardTransactions(ctx, transactions); !errors.Is(err, context.Canceled) {
		t.Fatalf("flashcard transaction did not wait: %v", err)
	}
	if _, err := GetFlashcardV2MigrationStatus(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("migration status did not wait: %v", err)
	}
	if _, err := ResolveFlashcardSourceBlockIDs(ctx, []string{block.ID}); !errors.Is(err, context.Canceled) {
		t.Fatalf("source marker request did not wait: %v", err)
	}
}
