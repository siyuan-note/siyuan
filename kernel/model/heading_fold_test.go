// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/open-spaced-repetition/go-fsrs/v3"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestUnfoldedHeadingSourceMarkersAreRenderedOnCopies(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	store, err := flashcardv2.OpenStore(ctx, filepath.Join(root, "journal"), filepath.Join(root, "projection.db"), "fold-test", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	flashcardV2StoreMu.Lock()
	before := flashcardV2Store
	flashcardV2Store = store
	flashcardV2StoreMu.Unlock()
	defer func() {
		flashcardV2StoreMu.Lock()
		flashcardV2Store = before
		flashcardV2StoreMu.Unlock()
	}()

	legacy := t.TempDir()
	weights := fsrs.DefaultWeights()
	plan, err := flashcardv2.PrepareLegacyMigration(ctx, legacy, flashcardv2.LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: weights[:], NewLimit: 20, ReviewLimit: 200,
		LeechThreshold: 8, LeechAction: "tag", PresetName: "Default", EmptyDeckID: "fold-deck", EmptyDeckName: "Fold deck",
		ResolveBlock: func(context.Context, string) (flashcardv2.LegacyBlockInfo, error) {
			return flashcardv2.LegacyBlockInfo{Exists: true}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.ActivateLegacyMigration(ctx, legacy, plan); err != nil {
		t.Fatal(err)
	}
	source := treenode.NewParagraph(ast.NewNodeID())
	plain := treenode.NewParagraph(ast.NewNodeID())
	if _, err = store.CreateQuickSources(ctx, flashcardv2.QuickSourceRequest{
		OperationID: "create-fold-source", BlockIDs: []string{source.ID}, CreatedAt: 1,
	}); err != nil {
		t.Fatal(err)
	}
	children := cleanRenderNodes([]*ast.Node{source, plain}, true)
	fillFlashcardSourceMarkers(children, "")
	dom := renderBlockDOMByNodes(children, util.NewLute())
	if strings.Count(dom, `data-flashcard-source="true"`) != 1 ||
		children[0].IALAttr(nodeAttrFlashcardSource) != "true" || children[1].IALAttr(nodeAttrFlashcardSource) != "" ||
		source.IALAttr(nodeAttrFlashcardSource) != "" {
		t.Fatalf("unfolded DOM did not mark only the rendered card source: %s", dom)
	}
}

func TestBuildHeadingFoldTransactionPreservesMixedState(t *testing.T) {
	expanded := &ast.Node{Type: ast.NodeHeading, ID: "expanded"}
	folded := &ast.Node{Type: ast.NodeHeading, ID: "folded"}
	treenode.SetSelfFolded(folded, true)

	transaction := buildHeadingFoldTransaction([]*ast.Node{expanded, folded})
	assertFoldOperations(t, transaction.DoOperations, "foldHeading:expanded")
	assertFoldOperations(t, transaction.UndoOperations, "unfoldHeading:expanded")
}

func TestBuildHeadingFoldTransactionUnfoldsAll(t *testing.T) {
	first := &ast.Node{Type: ast.NodeHeading, ID: "first"}
	second := &ast.Node{Type: ast.NodeHeading, ID: "second"}
	treenode.SetSelfFolded(first, true)
	treenode.SetSelfFolded(second, true)

	transaction := buildHeadingFoldTransaction([]*ast.Node{first, second})
	assertFoldOperations(t, transaction.DoOperations, "unfoldHeading:second", "unfoldHeading:first")
	assertFoldOperations(t, transaction.UndoOperations, "foldHeading:second", "foldHeading:first")
}

func assertFoldOperations(t *testing.T, operations []*Operation, expected ...string) {
	t.Helper()
	if len(operations) != len(expected) {
		t.Fatalf("expected %d operations, got %d", len(expected), len(operations))
	}
	for i, operation := range operations {
		actual := operation.Action + ":" + operation.ID
		if actual != expected[i] {
			t.Fatalf("expected operation [%s] at index %d, got [%s]", expected[i], i, actual)
		}
	}
}
