// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"fmt"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBlockContentChangesRefreshUpdated(t *testing.T) {
	const (
		headingID = "20260101000000-heading"
		quoteID   = "20260101000001-quote01"
		oldUpdate = "20261101000000"
	)
	for _, action := range []string{"markdown", "dom", "dom with stale updated", "delete", "bulk delete"} {
		t.Run(action, func(t *testing.T) {
			fixture := setupStructureTransactionTest(t)
			setupFoldTransactionDatabase(t, fixture)
			tree, err := LoadTreeByBlockID(fixture.sourceID)
			if err != nil {
				t.Fatal(err)
			}
			heading := &ast.Node{Type: ast.NodeHeading, ID: headingID, HeadingLevel: 1}
			heading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Heading")})
			tree.Root.AppendChild(heading)
			parent := tree.Root
			wantIDs := []string{tree.ID, headingID}
			deleting := action == "delete" || action == "bulk delete"
			if !deleting {
				quote := &ast.Node{Type: ast.NodeBlockquote, ID: quoteID}
				tree.Root.AppendChild(quote)
				parent = quote
				wantIDs = append(wantIDs, quoteID)
			}
			for _, node := range []*ast.Node{tree.Root, heading, parent} {
				node.SetIALAttr("id", node.ID)
				node.SetIALAttr("updated", oldUpdate)
			}
			count := 1
			if action == "bulk delete" {
				count = 32
			}
			var deletes []*Operation
			for i := range count {
				id := fmt.Sprintf("20260102000000-%07d", i)
				p := treenode.NewParagraph(id)
				p.SetIALAttr("updated", oldUpdate)
				p.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Original")})
				parent.AppendChild(p)
				deletes = append(deletes, &Operation{Action: "delete", ID: id})
			}
			if !deleting {
				sibling := treenode.NewParagraph(ast.NewNodeID())
				sibling.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Retained")})
				parent.AppendChild(sibling)
			}
			if err = indexWriteTreeUpsertQueue(tree); err != nil {
				t.Fatal(err)
			}
			sql.FlushQueue()

			id := deletes[0].ID
			started := util.CurrentTimeSecondsStr()
			switch action {
			case "delete":
				_, err = PerformBlockOperation(deletes[0])
			case "bulk delete":
				err = PerformTxSync(&Transaction{DoOperations: deletes})
			default:
				input := BlockUpdateInput{ID: id, DataType: "markdown", Data: "Edited"}
				if action != "markdown" {
					input.DataType = "dom"
					attrs := ""
					if action == "dom with stale updated" {
						attrs = ` updated="20260102000000"`
					}
					input.Data = `<div data-node-id="` + id + `" data-type="NodeParagraph"` + attrs + `><div contenteditable="true">Edited</div></div>`
				}
				_, _, err = PerformBlockUpdates([]BlockUpdateInput{input})
				wantIDs = append(wantIDs, id)
			}
			if err != nil {
				t.Fatal(err)
			}
			finished := util.CurrentTimeSecondsStr()
			actual, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
			if err != nil {
				t.Fatal(err)
			}
			if deleting {
				for _, op := range deletes {
					if treenode.GetNodeInTree(actual, op.ID) != nil {
						t.Errorf("deleted block %s is still in the document", op.ID)
					}
				}
			}
			sql.FlushQueue()
			for _, id := range wantIDs {
				node := treenode.GetNodeInTree(actual, id)
				if node == nil {
					t.Fatalf("missing block %s", id)
				}
				updated := node.IALAttr("updated")
				if updated < started || updated > finished {
					t.Errorf("block %s updated=%q, want between %q and %q", id, updated, started, finished)
				}
				blocks := sql.SelectBlocksRawStmtArgsInBox("SELECT * FROM blocks WHERE id = ?", []any{id}, 1, tree.Box)
				if len(blocks) != 1 || blocks[0].Updated != updated {
					t.Errorf("block %s updated=%q did not reach the SQL index", id, updated)
				}
			}
		})
	}
}

func TestContainerDOMReorderKeepsPersistedContentIdentity(t *testing.T) {
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	tree, err := LoadTreeByBlockID(fixture.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	quote := &ast.Node{Type: ast.NodeBlockquote, ID: ast.NewNodeID()}
	quote.SetIALAttr("id", quote.ID)
	want := map[string]string{}
	for _, text := range []string{"A", "B"} {
		p := treenode.NewParagraph(ast.NewNodeID())
		p.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(text)})
		quote.AppendChild(p)
		want[p.ID] = text
	}
	tree.Root.AppendChild(quote)
	if err := indexWriteTreeUpsertQueue(tree); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	engine := util.NewLute()
	domTree := engine.BlockDOM2Tree(GetBlockDOM(quote.ID))
	updated := firstContentBlock(domTree.Root)
	children := blockChildrenOf(updated)
	children[1].Unlink()
	updated.PrependChild(children[1])
	dom := engine.Tree2BlockDOM(domTree, engine.RenderOptions, engine.ParseOptions)
	if _, _, err = PerformBlockUpdates([]BlockUpdateInput{{ID: quote.ID, DataType: "dom", Data: dom}}); err != nil {
		t.Fatal(err)
	}
	actual, err := filesys.LoadTree(tree.Box, tree.Path, engine)
	if err != nil {
		t.Fatal(err)
	}
	for id, text := range want {
		p := treenode.GetNodeInTree(actual, id)
		if p == nil || p.FirstChild == nil || string(p.FirstChild.Tokens) != text {
			t.Fatalf("persisted identity %s no longer contains %s", id, text)
		}
	}
}
