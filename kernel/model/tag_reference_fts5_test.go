// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestTagReferenceLifecycle(t *testing.T) {
	f := setupPreRef(t)
	oldLog := GlobalUndoLog
	GlobalUndoLog = newUndoLog(64)
	t.Cleanup(func() { GlobalUndoLog = oldLog })
	Conf.Search.Store(conf.NewSearch())
	box := f.box.ID
	tree := readPreRefTree(t, box, f.sourcePath)
	node := treenode.GetNodeInTree(tree, f.childID)
	key, _ := treenode.NewPreRefKey(box, "document", "Study/Go")
	tag := preRefMark(key, "")
	tag.TextMarkType = "tag pre-block-ref"
	node.AppendChild(tag)
	dom := util.NewLute().RenderNodeBlockDOM(node)
	if err := PerformTxSync(&Transaction{DoOperations: []*Operation{{Action: "update", ID: node.ID, Data: dom}}}); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 1)
	check := func(id string, filter *BacklinkSourceFilter, want int) {
		t.Helper()
		_, links, _, n, _ := GetBacklink2InBoxWithOptions(id, "", "", 0, 0, false, "", filter, false, true)
		if n != want {
			t.Fatalf("%s filter=%+v got %d want %d: %+v", id, filter, n, want, links)
		}
		for _, link := range links {
			items, _ := GetBacklinkDocWithSort(id, link.ID, "", false, false, 0, nil, filter)
			if len(items) == 0 {
				t.Fatalf("no context for %s %s", id, link.ID)
			}
		}
	}
	check("tag:Study%2FGo", nil, 1)
	check("tag:Study", &BacklinkSourceFilter{IncludeSubtags: new(true)}, 1)
	check("tag:Study", &BacklinkSourceFilter{IncludeSubtags: new(false)}, 0)
	legacy := readPreRefTree(t, box, f.targetPath)
	legacy.Root.SetIALAttr("tags", key.Target)
	if err := writeTreeUpsertQueue(legacy); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	check("tag:Study%2FGo", nil, 2)
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	if refs := sql.QueryRefsByDefID(target.ID, false); len(refs) != 1 {
		t.Fatalf("actual refs %v", refs)
	}
	check(target.ID, nil, 2)
	check(target.ID, &BacklinkSourceFilter{ReferenceKind: "tag"}, 2)
	check(target.ID, &BacklinkSourceFilter{ReferenceKind: "block"}, 0)
	check("tag:Study%2FGo", nil, 2)
	info, err := GetTagReference("Study")
	if err != nil || info.Documents != 1 || info.Direct {
		t.Fatalf("preview %+v %v", info, err)
	}
	if _, err = RenameTagWithTransaction("Study", "Work", new(2)); err == nil {
		t.Fatal("accepted stale preview")
	}
	if _, err = RenameTagWithTransaction("Study", "Work", new(1)); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	if got := treenode.ReadDocumentTitle(readPreRefTree(t, box, target.Path).Root).Text; got != "Work/Go" {
		t.Fatalf("renamed %q", got)
	}
	check("tag:Work%2FGo", nil, 2)
	entry := GlobalUndoLog.Undo(target.ID)
	if entry == nil {
		t.Fatal("missing undo for linked target")
	}
	if err = PerformTxSync(&Transaction{isReplay: true, DoOperations: entry.UndoOperationsForReplay()}); err != nil {
		t.Fatal(err)
	}
	GlobalUndoLog.UndoCommit(entry, target.ID)
	sql.FlushQueue()
	if got := treenode.ReadDocumentTitle(readPreRefTree(t, box, target.Path).Root).Text; got != key.Target {
		t.Fatalf("undo %q", got)
	}
	check("tag:Study%2FGo", nil, 2)
	if GlobalUndoLog.Redo(target.ID) != entry {
		t.Fatal("missing redo")
	}
	if err = PerformTxSync(&Transaction{isReplay: true, DoOperations: entry.DoOperationsForReplay()}); err != nil {
		t.Fatal(err)
	}
	GlobalUndoLog.RedoCommit(entry, target.ID)
	sql.FlushQueue()
	check("tag:Work%2FGo", nil, 2)
	if err = RemoveDoc(box, target.Path); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	key.Target = "Work/Go"
	checkPreRefCount(t, key, 1)
	next := addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	if err := writeTreeUpsertQueue(next); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	check(next.ID, nil, 2)
}

func TestTagReferenceMixedBlock(t *testing.T) {
	f := setupPreRef(t)
	Conf.Search.Store(conf.NewSearch())
	box := f.box.ID
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Exact", false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	key, _ := treenode.NewPreRefKey(box, "document", "Exact")
	src := readPreRefTree(t, box, f.sourcePath)
	n := treenode.GetNodeInTree(src, f.childID)
	tag := preRefMark(key, "")
	tag.TextMarkType = "tag pre-block-ref"
	n.AppendChild(tag)
	plain := preRefMark(key, "")
	replacePreRef(plain, target.ID, "Exact")
	n.AppendChild(plain)
	op := &Operation{Action: "update", ID: n.ID, Data: util.NewLute().RenderNodeBlockDOM(n)}
	if err := PerformTxSync(&Transaction{DoOperations: []*Operation{op}}); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	candidates, err := GetBacklinkRefDefs("tag:Exact", "", false, "", nil)
	if err != nil || len(candidates) != 1 || candidates[0].ID != target.ID {
		t.Fatalf("tag reference filter: %+v %v", candidates, err)
	}
	if _, err = GetBacklinkDatabases("tag:Exact", "", "", false, nil); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{target.ID, "tag:Exact"} {
		for _, kind := range []string{"", "block", "tag"} {
			_, _, _, count, _ := GetBacklink2InBoxWithOptions(id, "", "", 0, 0, false, "", &BacklinkSourceFilter{ReferenceKind: kind}, false, true)
			if count != 1 {
				t.Errorf("mixed block %s %q: %d", id, kind, count)
			}
		}
	}
}

func TestTagReferenceGraph(t *testing.T) {
	var nodes []*GraphNode
	var links []*GraphLink
	spans := []*sql.Span{{Content: "A", Type: "textmark tag block-ref", BlockID: "b1", RootID: "r"}, {Content: "A", Type: "textmark tag pre-block-ref", BlockID: "b2", RootID: "r"}}
	linkTagSpans([]*Block{{ID: "b1", RootID: "r"}, {ID: "b2", RootID: "r"}}, &nodes, &links, spans, true, 12)
	if len(nodes) != 1 || len(links) != 1 {
		t.Fatalf("nodes %d links %d", len(nodes), len(links))
	}
}
