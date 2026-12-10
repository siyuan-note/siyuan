// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"slices"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestFlashcardMarkReviewWritesOnlyMissingMarkIDs(t *testing.T) {
	f := setupFileOperationTest(t)
	setupFoldTransactionDatabase(t, f)
	tree, _, err := filesys.ReadTreeSnapshot(f.box.ID, f.sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	p := tree.Root.FirstChild
	a := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "mark", TextMarkTextContent: "one"}
	b := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "mark strong", TextMarkTextContent: "two", TextMarkFlashcardOcclusionID: "existing"}
	p.AppendChild(a)
	p.AppendChild(b)
	ids, pending, err := flashcardReviewMarks(p)
	if err != nil || len(ids) != 2 || ids[1] != "existing" || len(pending) != 1 || a.TextMarkFlashcardOcclusionID != "" {
		t.Fatal(ids, pending, err)
	}
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	apply := func(expected []string) error {
		return PerformTransactionSync(&Transaction{DoOperations: []*Operation{{Action: "update", ID: p.ID, reviewMarkIDs: expected}}})
	}
	if err = apply(ids); err != nil {
		t.Fatal(err)
	}
	if err = apply(ids); err != nil {
		t.Fatal("existing marks could not be reused", err)
	}
	refreshed, _, err := filesys.ReadTreeSnapshot(f.box.ID, f.sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	fresh := treenode.GetNodeInTree(refreshed, p.ID)
	actual, missing, err := flashcardReviewMarks(fresh)
	if err != nil || !slices.Equal(actual, ids) || len(missing) != 0 || fresh.LastChild.TextMarkTextContent != "two" {
		t.Fatal(actual, missing, err)
	}
	if err = apply([]string{"stale"}); err == nil {
		t.Fatal("stale mark snapshot accepted")
	}
}
