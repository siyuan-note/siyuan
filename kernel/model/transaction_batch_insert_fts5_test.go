// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestParagraphInsertBatchIdentity(t *testing.T) {
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	tree, err := LoadTreeByBlockID(fixture.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	other := treenode.NewTree(ast.NewNodeID(), "/"+ast.NewNodeID()+".sy", "/Other", "Other")
	encrypted := treenode.NewTree(ast.NewNodeID(), "/"+ast.NewNodeID()+".sy", "/Encrypted", "Encrypted")
	markRuntimeEncryptedBox(encrypted.Box)
	t.Cleanup(func() { forgetRuntimeEncryptedBox(encrypted.Box) })
	engine := util.NewLute()
	tx := &Transaction{
		fromAPI: true, luteEngine: engine, nodes: map[string]*ast.Node{},
		trees: map[string]*parse.Tree{tree.ID: tree, other.ID: other, encrypted.ID: encrypted},
	}
	var batch paragraphInsertBatch
	insert := func(ids ...string) *TxErr {
		var dom string
		for _, id := range ids {
			dom += engine.RenderNodeBlockDOM(treenode.NewParagraph(id))
		}
		return tx.doInsertWithBatch(&Operation{Action: "insert", PreviousID: fixture.childID, ID: ids[0], Data: dom}, tree, &batch)
	}
	firstID := ast.NewNodeID()
	if txErr := insert(firstID); txErr != nil {
		t.Fatal(txErr)
	}
	if batch.anchor != tree.Root.FirstChild || !batch.existing[firstID] || !batch.existing[fixture.childID] ||
		!batch.existing[other.Root.FirstChild.ID] || batch.existing[encrypted.Root.FirstChild.ID] {
		t.Fatal("unexpected identities in paragraph batch")
	}
	if txErr := insert(encrypted.Root.FirstChild.ID); txErr != nil {
		t.Fatal(txErr)
	}
	for _, id := range []string{firstID, fixture.childID, other.Root.FirstChild.ID, fixture.targetID} {
		if txErr := insert(id); txErr == nil || !strings.Contains(txErr.msg, "block ID already exists") {
			t.Fatalf("expected conflict for %s, got %v", id, txErr)
		}
	}
	lastID := ast.NewNodeID()
	if txErr := insert(ast.NewNodeID(), lastID); txErr != nil {
		t.Fatal(txErr)
	}
	if batch.anchor != nil || batch.existing != nil {
		t.Fatal("multi-block insert retained the paragraph batch")
	}
	if txErr := insert(lastID); txErr == nil || !strings.Contains(txErr.msg, "block ID already exists") {
		t.Fatalf("missed conflict after multi-block insert: %v", txErr)
	}
}

func TestLargeParagraphInsert(t *testing.T) {
	for _, mode := range []string{"paste", "reuseDeleted", "duplicate"} {
		t.Run(mode, func(t *testing.T) {
			fixture := setupStructureTransactionTest(t)
			setupFoldTransactionDatabase(t, fixture)
			engine := util.NewLute()
			tx := &Transaction{fromAPI: true}
			var ids []string
			for i := 0; i < 32; i++ {
				ids = append(ids, ast.NewNodeID())
			}
			if mode == "reuseDeleted" {
				tree, err := LoadTreeByBlockID(fixture.sourceID)
				if err != nil {
					t.Fatal(err)
				}
				tree.Root.AppendChild(treenode.NewParagraph(ids[0]))
				if _, err := filesys.WriteTree(tree); err != nil {
					t.Fatal(err)
				}
				treenode.UpsertBlockTree(tree)
				tx.DoOperations = append(tx.DoOperations, &Operation{Action: "delete", ID: ids[0]})
			} else if mode == "duplicate" {
				ids[0] = ids[len(ids)-1]
			}
			for _, id := range slices.Backward(ids) {
				tx.DoOperations = append(tx.DoOperations, &Operation{
					Action: "insert", ID: id, PreviousID: fixture.childID, Data: engine.RenderNodeBlockDOM(treenode.NewParagraph(id)),
				})
			}
			tx.DoOperations = append(tx.DoOperations, &Operation{Action: "delete", ID: fixture.childID})
			err := PerformTxSync(tx)
			if mode == "duplicate" {
				if err == nil || !strings.Contains(err.Error(), "block ID already exists") {
					t.Fatalf("duplicate batch should fail: %v", err)
				}
				ids = []string{fixture.childID}
			} else if err != nil {
				t.Fatal(err)
			}
			cache.RemoveTreeData(fixture.sourceID)
			tree, err := LoadTreeByBlockID(fixture.sourceID)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for n := tree.Root.FirstChild; n != nil; n = n.Next {
				if n.IsBlock() {
					got = append(got, n.ID)
				}
			}
			if !slices.Equal(got, ids) {
				t.Fatalf("saved block IDs %v, want %v", got, ids)
			}
		})
	}
}
