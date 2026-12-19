// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func setupPreRef(t *testing.T) *fileOperationTestFixture {
	t.Helper()
	f := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, f)
	if err := treenode.SetDocumentMetadataState(f.box.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	return f
}

func readPreRefTree(t *testing.T, box, path string) *parse.Tree {
	t.Helper()
	tree, _, err := filesys.LoadTreeSnapshot(box, path, util.NewLute())
	if err != nil {
		t.Fatal(err)
	}
	return tree
}

func insertPreRef(t *testing.T, box, block, title, anchor, want string) {
	t.Helper()
	res, err := InsertPreBlockRef(apicontract.InsertPreBlockRefRequest{Notebook: box, ID: block, Target: apicontract.PreBlockRefTarget{Title: title}, Anchor: anchor})
	if err != nil || res.Type != want {
		t.Fatalf("insert: %+v, %v", res, err)
	}
	sql.FlushQueue()
}

func checkPreRefCount(t *testing.T, key treenode.PreRefKey, expected int) {
	t.Helper()
	sources, err := sql.PreRefSources(key)
	if err != nil || len(sources) != expected {
		t.Fatalf("expected %d sources: %+v %v", expected, sources, err)
	}
}

func TestPreBlockRefLifecycle(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	second := readPreRefTree(t, box, f.targetPath).Root.FirstChild.ID
	key, _ := treenode.NewPreRefKey(box, "document", "Economics")
	insertPreRef(t, box, f.childID, " Economics ", "", "pre-block-ref")
	insertPreRef(t, box, f.childID, key.Target, "A & B", "pre-block-ref")
	insertPreRef(t, box, second, key.Target, "", "pre-block-ref")
	checkPreRefCount(t, key, 3)
	tree := readPreRefTree(t, box, f.sourcePath)
	if tree.Root.Spec != "8" || tree.Root.FirstChild.LastChild.TextMarkPreBlockRefBox != box {
		t.Fatalf("lost marker in spec %s", tree.Root.Spec)
	}
	sql.IndexTreeQueue(tree)
	sql.FlushQueue()
	checkPreRefCount(t, key, 3)
	addFileOperationTestDoc(t, f, ast.NewNodeID(), "economics", false)
	flushPreRefScope("")
	checkPreRefCount(t, key, 3)
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	if err := treenode.SetDocumentMetadataState(box, "building"); err != nil {
		t.Fatal(err)
	}
	flushPreRefScope("")
	checkPreRefCount(t, key, 3)
	if err := treenode.SetDocumentMetadataState(box, "ready"); err != nil {
		t.Fatal(err)
	}
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	p := readPreRefTree(t, box, f.sourcePath).Root.FirstChild
	if p.LastChild.TextMarkBlockRefID != target.ID || p.LastChild.TextMarkTextContent != "A &amp; B" || p.LastChild.Previous.TextMarkBlockRefID != target.ID || p.LastChild.Previous.TextMarkTextContent != key.Target {
		t.Fatalf("wrong final reference: %+v", p.LastChild)
	}
	defs, err := sql.QueryBacklinkRefDefsInBox([]string{f.childID, second}, box)
	if err != nil || len(defs) != 2 {
		t.Fatalf("backlink sources: %v, %v", defs, err)
	}
	insertPreRef(t, box, second, key.Target, "", "block-ref")
}

func TestPreBlockRefDailyNote(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	date := time.Date(2031, 8, 9, 0, 0, 0, 0, time.Local)
	key, _ := treenode.NewPreRefKey(box, "dailyNote", date.Format(time.DateOnly))
	addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	request := apicontract.InsertPreBlockRefRequest{Notebook: box, ID: f.childID, Target: apicontract.PreBlockRefTarget{Kind: key.Kind, Date: key.Target}, Anchor: "Tomorrow"}
	result, err := InsertPreBlockRef(request)
	if err != nil || result.Type != "pre-block-ref" {
		t.Fatalf("ordinary title matched as a diary: %+v %v", result, err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 1)
	path, existed, err := CreateDailyNoteAt(box, date)
	if err != nil || existed {
		t.Fatal("create daily note", existed, err)
	}
	sql.FlushQueue()
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	n := readPreRefTree(t, box, f.sourcePath).Root.FirstChild.LastChild
	if n.TextMarkBlockRefID != util.GetTreeID(path) || n.TextMarkTextContent != "Tomorrow" {
		t.Fatal("lost diary identity or static anchor")
	}
	request.Target.Date = "2031-02-29"
	if _, err = InsertPreBlockRef(request); err == nil {
		t.Fatal("invalid day accepted")
	}
}

func TestPreBlockRefSelfAndAmbiguity(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	other := readPreRefTree(t, box, f.targetPath).Root.FirstChild.ID
	key, _ := treenode.NewPreRefKey(box, "", "Source")
	insertPreRef(t, box, f.childID, key.Target, "", "pre-block-ref")
	insertPreRef(t, box, other, key.Target, "", "block-ref")
	checkPreRefCount(t, key, 1)
	dup := addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	insertPreRef(t, box, other, key.Target, "", "pre-block-ref")
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 2)
	request := apicontract.ResolvePreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: key.Target}, ID: dup.ID, BlockIDs: []string{other}}
	result, err := ResolvePreBlockRef(request)
	if err != nil || result.Converted != 1 || len(result.Info.Candidates) != 2 {
		t.Fatalf("selection: %+v %v", result, err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 1)
	request.BlockIDs = nil
	request.All = true
	result, err = ResolvePreBlockRef(request)
	if err != nil || result.Converted != 1 {
		t.Fatalf("all: %+v %v", result, err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
}
