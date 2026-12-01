// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 || sqlite_fts5

package sql

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/render"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestMigrateAttributeViewSearchContent(t *testing.T) {
	const (
		boxID      = "20261201001000-box0001"
		docID      = "20261201001000-docs001"
		carrierID  = "20261201001000-assetbl"
		databaseID = "20261201001000-assetav"
		fieldID    = "20261201001000-coverky"
		activeID   = "20261201001000-item001"
		orphanID   = "20261201001000-orphan1"
		docPath    = "/" + docID + ".sy"
	)
	previousDB, previousDir := db, util.DataDir
	db, util.DataDir = newDeletePathTestDB(t, false), t.TempDir()
	t.Cleanup(func() { db, util.DataDir = previousDB, previousDir })

	primary := &av.KeyValues{Key: &av.Key{ID: ast.NewNodeID(), Type: av.KeyTypeBlock, Name: "Title"}}
	view := &av.AttributeView{ID: databaseID, Name: "Database", Spec: av.PlainTextSpec, KeyValues: []*av.KeyValues{primary}}
	primary.Values = []*av.Value{{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: activeID,
		Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "activecover"}}}
	view.KeyValues = append(view.KeyValues, &av.KeyValues{Key: &av.Key{ID: fieldID, Type: av.KeyTypeText, Name: "Cover"},
		Values: []*av.Value{{ID: ast.NewNodeID(), KeyID: fieldID, BlockID: orphanID,
			Type: av.KeyTypeText, Text: &av.ValueText{Content: "ghostcover"}}}})
	viewPath := av.GetAttributeViewDataPath(databaseID)
	data, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(filepath.Dir(viewPath), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(viewPath, data, 0644); err != nil {
		t.Fatal(err)
	}
	tree := treenode.NewTree(boxID, docPath, "/Database source", "Database source")
	tree.Root.AppendChild(&ast.Node{Type: ast.NodeAttributeView, ID: carrierID, AttributeViewID: databaseID})
	if err = os.MkdirAll(filepath.Join(util.DataDir, boxID), 0755); err != nil {
		t.Fatal(err)
	}
	engine := util.NewLute()
	document := render.NewJSONRenderer(tree, engine.RenderOptions, engine.ParseOptions).Render()
	if err = os.WriteFile(filepath.Join(util.DataDir, boxID, docPath), document, 0644); err != nil {
		t.Fatal(err)
	}
	execDeletePathTestSQL(t, db, "INSERT INTO blocks(id, box, path, content, type, length) VALUES (?, ?, ?, ?, 'av', 21)",
		carrierID, boxID, docPath, "activecover ghostcover")
	execDeletePathTestSQL(t, db, "INSERT INTO blocks(id, box, path, content, type, length) VALUES (?, ?, ?, ?, 'p', 12)",
		"paragraph", boxID, docPath, "ordinarytext")
	execDeletePathTestSQL(t, db, "INSERT INTO blocks_fts(rowid, content) SELECT rowid, content FROM blocks")
	execDeletePathTestSQL(t, db, "INSERT INTO block_embeddings(id, content_len) VALUES ('paragraph', 12)")
	match := func(keyword string, want int) {
		t.Helper()
		var count int
		if err := db.QueryRow("SELECT count(*) FROM blocks_fts WHERE blocks_fts MATCH ?", "content:"+keyword).Scan(&count); err != nil || count != want {
			t.Fatalf("match %q: got %d, want %d, %v", keyword, count, want, err)
		}
	}
	match("ghostcover", 1)
	if err = migrateAttributeViewSearchContent(); err != nil {
		t.Fatal(err)
	}
	match("ghostcover", 0)
	match("activecover", 1)
	match("ordinarytext", 1)
	var content string
	if err = db.QueryRow("SELECT content FROM blocks WHERE id = ?", carrierID).Scan(&content); err != nil ||
		!strings.Contains(content, "activecover") || strings.Contains(content, "ghostcover") {
		t.Fatalf("migrated block content: %q, %v", content, err)
	}
	execDeletePathTestSQL(t, db, "INSERT INTO blocks_fts(blocks_fts, rank) VALUES('integrity-check', 1)")
	var length int
	if err = db.QueryRow("SELECT content_len FROM block_embeddings WHERE id = 'paragraph'").Scan(&length); err != nil || length != 12 {
		t.Fatalf("embedding changed: %d, %v", length, err)
	}
	if err = os.WriteFile(viewPath, []byte("invalid JSON"), 0644); err != nil {
		t.Fatal(err)
	}
	if err = migrateAttributeViewSearchContent(); err != nil {
		t.Fatalf("completed migration tried to read its sources again: %v", err)
	}
	match("activecover", 1)
}
