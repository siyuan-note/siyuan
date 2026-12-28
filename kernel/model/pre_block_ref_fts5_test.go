// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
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

func TestPreBlockRefDock(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	second := readPreRefTree(t, box, f.targetPath).Root.FirstChild.ID
	title := "Economics"
	insertPreRef(t, box, f.childID, title, "A & B", "pre-block-ref")
	insertPreRef(t, box, f.childID, title, "", "pre-block-ref")
	groups, err := ListPreBlockRefs()
	if err != nil || len(groups) != 1 || groups[0] != (apicontract.PreBlockRefGroup{Notebook: box, Kind: "document", Value: title, Count: 2}) {
		t.Fatalf("unexpected groups: %+v, %v", groups, err)
	}
	req := apicontract.ResolvePreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: title}, ID: second, BlockIDs: []string{f.childID}}
	if _, err = ResolvePreBlockRef(req); err == nil {
		t.Fatal("non-candidate accepted without explicit selection")
	}
	req.ExistingBlock = true
	req.ID = f.childID
	if _, err = ResolvePreBlockRef(req); err == nil {
		t.Fatal("self reference allowed")
	}
	req.ID = second
	result, err := ResolvePreBlockRef(req)
	if err != nil || result.Converted != 2 {
		t.Fatalf("existing block: %+v %v", result, err)
	}
	sql.FlushQueue()
	if groups, err = ListPreBlockRefs(); err != nil || groups == nil || len(groups) != 0 {
		t.Fatalf("resolved groups: %+v %v", groups, err)
	}
}

func TestPreBlockRefHintGroupsAndSourceContext(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	insertPreRef(t, box, f.childID, "机会成本", "别名", "pre-block-ref")
	insertPreRef(t, box, f.childID, "机会成本", "", "pre-block-ref")
	title := apicontract.PreBlockRefTarget{Title: "机会成本"}
	request := apicontract.GetPreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: "机会"}, Hints: &apicontract.PreBlockRefHints{Related: true}}
	info, err := GetPreBlockRef(request)
	if err != nil || len(info.Sources) != 0 || len(info.Candidates) != 0 || len(info.Hints) != 2 ||
		info.Hints[0].Value != "机会" || info.Hints[0].Count != 0 || info.Hints[1].Value != title.Title || info.Hints[1].Count != 2 {
		t.Fatalf("suggestions: %+v %v", info, err)
	}
	request.Hints.Additional = []apicontract.PreBlockRefTarget{title, title, {Title: "Source"}}
	info, err = GetPreBlockRef(request)
	if err != nil || len(info.Hints) != 3 || info.Hints[2].Matches != 1 || info.Hints[2].UniqueID != f.sourceID {
		t.Fatalf("deduplicated batch: %+v %v", info, err)
	}
	info, err = GetPreBlockRef(apicontract.GetPreBlockRefRequest{Notebook: box, Target: title})
	if err != nil || len(info.Sources) != 2 || !strings.Contains(info.Sources[0].Context, "别名") || len(info.Hints) != 0 {
		t.Fatalf("source context: %+v %v", info, err)
	}
	excerpt := preRefContext(strings.Repeat("一", 130)+"别名"+strings.Repeat("二", 100), "别名")
	if !strings.Contains(excerpt, "别名") || len([]rune(excerpt)) != 102 {
		t.Fatalf("unexpected excerpt %s", excerpt)
	}
}

func TestPreBlockRefExplicitCrossNotebook(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	other := &Box{ID: ast.NewNodeID()}
	cfg := conf.NewBoxConf()
	cfg.Name = "Destination"
	cfg.Closed = false
	if err := other.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	if err := treenode.SetDocumentMetadataState(other.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	key, _ := treenode.NewPreRefKey(box, "document", "Budget")
	insertPreRef(t, box, f.childID, key.Target, "Original", "pre-block-ref")
	insertPreRef(t, box, f.childID, key.Target, "", "pre-block-ref")
	dest := addFileOperationTestDoc(t, &fileOperationTestFixture{box: other}, ast.NewNodeID(), key.Target, false)
	request := apicontract.ResolvePreBlockRefRequest{Notebook: box, Destination: other.ID, Target: apicontract.PreBlockRefTarget{Title: key.Target}, ID: dest.ID, BlockIDs: []string{f.childID}}
	if _, err := ResolvePreBlockRef(request); err == nil {
		t.Fatal("implicit redirect")
	}
	request.BlockIDs = nil
	request.All = true
	request.ID = f.sourceID
	if _, err := ResolvePreBlockRef(request); err == nil {
		t.Fatal("foreign document ID accepted")
	}
	checkPreRefCount(t, key, 2)
	request.ID = dest.ID
	r, err := ResolvePreBlockRef(request)
	if err != nil || r.Converted != 2 || r.Failed != 0 {
		t.Fatalf("redirect: %+v %v", r, err)
	}
	// 通知出现时即可打开反链，无需额外刷新索引。
	checkPreRefCount(t, key, 0)
	last := readPreRefTree(t, box, f.sourcePath).Root.FirstChild.LastChild
	if last.TextMarkBlockRefID != dest.ID || last.Previous.TextMarkTextContent != "Original" {
		t.Fatal("target or anchor changed")
	}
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
