// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 || sqlite_fts5

package sql

import (
	"fmt"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestInlineMemoSearchIndex(t *testing.T) {
	for _, encrypted := range []bool{false, true} {
		t.Run(fmt.Sprintf("encrypted=%t", encrypted), func(t *testing.T) {
			database := newDeletePathTestDB(t, encrypted)
			id := ast.NewNodeID()
			tree := treenode.NewTree(ast.NewNodeID(), "/example.sy", "/Example", "Example")
			paragraph := treenode.NewParagraph(id)
			memo := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "inline-memo",
				TextMarkTextContent: "annotatedtext", TextMarkInlineMemoContent: "localannotation"}
			paragraph.AppendChild(memo)
			tree.Root.AppendChild(paragraph)
			block := BuildBlockFromNode(paragraph, tree)
			if block.Content != "annotatedtext" || block.inlineMemo != "localannotation" ||
				!strings.Contains(block.Markdown, "localannotation") {
				t.Fatalf("unexpected index projection: %+v", block)
			}
			if memo.TextMarkInlineMemoContent != "localannotation" {
				t.Fatal("building the index changed the source memo")
			}
			tx, err := database.Begin()
			if err != nil {
				t.Fatal(err)
			}
			if err = insertBlocks0(tx, []*Block{block}, nil); err != nil {
				tx.Rollback()
				t.Fatal(err)
			}
			if err = tx.Commit(); err != nil {
				t.Fatal(err)
			}
			checkMatch := func(query string, want int) {
				t.Helper()
				var count int
				if err := database.QueryRow("SELECT count(*) FROM blocks_fts WHERE blocks_fts MATCH ?", query).Scan(&count); err != nil || count != want {
					t.Fatalf("index query %q: got %d, want %d, %v", query, count, want, err)
				}
			}
			execDeletePathTestSQL(t, database, "INSERT INTO blocks_fts(blocks_fts) VALUES ('rebuild')")
			checkMatch("content:annotatedtext", 1)
			checkMatch("content:localannotation", 0)
			checkMatch("inline_memo:localannotation", 1)
			execDeletePathTestSQL(t, database, "DELETE FROM blocks_fts WHERE rowid IN (SELECT rowid FROM blocks WHERE id = ?)", id)
			execDeletePathTestSQL(t, database, "DELETE FROM blocks WHERE id = ?", id)
			checkMatch("inline_memo:localannotation", 0)
			var remaining int
			if err = database.QueryRow("SELECT count(*) FROM block_inline_memos").Scan(&remaining); err != nil || remaining != 0 {
				t.Fatalf("removing a block left %d memo rows: %v", remaining, err)
			}
		})
	}
}
