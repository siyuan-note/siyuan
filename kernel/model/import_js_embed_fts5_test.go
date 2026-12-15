// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestImportSYQueryEmbeds(t *testing.T) {
	boxID, docID := ast.NewNodeID(), ast.NewNodeID()
	setupExportRelatedTest(t, boxID)
	setupNotebookDocumentImportDatabase(t)
	tree := treenode.NewTree(boxID, "/"+docID+".sy", "/Notes", "Notes")
	for _, stmt := range []string{"//!js\n// Notes", "  /" + editor.Caret + "/!js" + editor.IALValEscNewLine + "// A &amp; B", "select 1"} {
		embed := &ast.Node{Type: ast.NodeBlockQueryEmbed, ID: ast.NewNodeID()}
		embed.SetIALAttr("id", embed.ID)
		embed.SetIALAttr("name", "Notes")
		embed.AppendChild(&ast.Node{Type: ast.NodeBlockQueryEmbedScript, Tokens: []byte(stmt)})
		tree.Root.AppendChild(embed)
	}
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, docID+".sy"), treeToSYJSON(tree), 0600); err != nil {
		t.Fatal(err)
	}
	if err := ImportSY(dataImportTestZip(t, root), boxID, "/"); err != nil {
		t.Fatal(err)
	}
	paths, err := filepath.Glob(filepath.Join(util.DataDir, boxID, "*.sy"))
	if err != nil || len(paths) != 1 {
		t.Fatalf("imported documents %v, error %v", paths, err)
	}
	imported, err := filesys.LoadTree(boxID, "/"+filepath.Base(paths[0]), util.NewLute())
	if err != nil {
		t.Fatal(err)
	}
	queries := imported.Root.ChildrenByType(ast.NodeBlockQueryEmbedScript)
	if len(queries) != 1 || queries[0].TokensStr() != "select 1" {
		t.Fatal("expected only the SQL query to remain active")
	}
	blocks := imported.Root.ChildrenByType(ast.NodeCodeBlock)
	if len(blocks) != 2 {
		t.Fatalf("got %d code blocks", len(blocks))
	}
	for i, expected := range []string{"//!js\n// Notes", "  //!js\n// A & B"} {
		block := blocks[i]
		if block.ID == "" || block.IALAttr("id") != block.ID || block.IALAttr("name") != "Notes" {
			t.Fatalf("missing code block metadata: %v", block.KramdownIAL)
		}
		if info := block.ChildByType(ast.NodeCodeBlockFenceInfoMarker); info == nil || string(info.CodeBlockInfo) != "js" {
			t.Fatal("missing JavaScript language")
		}
		if code := block.ChildByType(ast.NodeCodeBlockCode); code == nil || code.TokensStr() != expected {
			t.Fatalf("expected code %q, got %v", expected, code)
		}
	}
}
