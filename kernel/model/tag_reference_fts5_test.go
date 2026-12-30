// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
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

func TestBacklinkDocumentRefCountSort(t *testing.T) {
	f := setupPreRef(t)
	Conf.Search.Store(conf.NewSearch())
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Topic", false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	key, _ := treenode.NewPreRefKey(f.box.ID, "document", "Topic")
	for _, doc := range []struct {
		name string
		refs []string
	}{
		{"Alpha", []string{"block", "tag"}},
		{"Beta", []string{"block", "block", "tag"}},
		{"Gamma", []string{"both", "tag", "tag"}},
	} {
		tree := addFileOperationTestDoc(t, f, ast.NewNodeID(), doc.name, false)
		for _, kind := range doc.refs {
			p := treenode.NewParagraph(ast.NewNodeID())
			p.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("See ")})
			if kind != "tag" {
				mark := preRefMark(key, "")
				replacePreRef(mark, target.ID, "Topic")
				p.AppendChild(mark)
			}
			if kind != "block" {
				mark := preRefMark(key, "")
				mark.TextMarkType = "tag pre-block-ref"
				replacePreRef(mark, target.ID, "Topic")
				p.AppendChild(mark)
			}
			tree.Root.AppendChild(p)
		}
		if err := writeTreeUpsertQueue(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
	}
	sql.FlushQueue()

	// Gamma 的首段同时包含两种引用，在全部来源下仍只计一个条目。
	for _, id := range []string{target.ID, "tag:Topic"} {
		for _, tc := range []struct {
			kind   string
			mode   int
			names  string
			counts [3]int
		}{
			{"", util.SortModeRefCountASC, "Alpha,Beta,Gamma", [3]int{2, 3, 3}},
			{"", util.SortModeRefCountDESC, "Beta,Gamma,Alpha", [3]int{3, 3, 2}},
			{"block", util.SortModeRefCountASC, "Alpha,Gamma,Beta", [3]int{1, 1, 2}},
			{"block", util.SortModeRefCountDESC, "Beta,Alpha,Gamma", [3]int{2, 1, 1}},
			{"tag", util.SortModeRefCountASC, "Alpha,Beta,Gamma", [3]int{1, 1, 3}},
			{"tag", util.SortModeRefCountDESC, "Gamma,Alpha,Beta", [3]int{3, 1, 1}},
		} {
			filter := &BacklinkSourceFilter{ReferenceKind: tc.kind}
			_, paths, _, _, _ := GetBacklink2InBoxWithOptions(id, "", "", tc.mode, 0, false, "", filter, false, true)
			if len(paths) != 3 {
				t.Fatalf("%s %q sort %d: got %d documents", id, tc.kind, tc.mode, len(paths))
			}
			names := strings.Join([]string{paths[0].Name, paths[1].Name, paths[2].Name}, ",")
			counts := [3]int{paths[0].Count, paths[1].Count, paths[2].Count}
			if names != tc.names || counts != tc.counts {
				t.Fatalf("%s %q sort %d: got %s %v, want %s %v", id, tc.kind, tc.mode, names, counts, tc.names, tc.counts)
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

func appendReviewTag(t *testing.T, tree *parse.Tree, block, box, label, def string) {
	t.Helper()
	key, _ := treenode.NewPreRefKey(box, "document", label)
	mark := preRefMark(key, "")
	mark.TextMarkType = "tag pre-block-ref"
	if def != "" {
		replacePreRef(mark, def, label)
	}
	treenode.GetNodeInTree(tree, block).AppendChild(mark)
	if err := writeTreeUpsertQueue(tree); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
}

func TestTagReferenceScopedResolution(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	key, _ := treenode.NewPreRefKey(box, "document", "Shared")
	a := readPreRefTree(t, box, f.sourcePath)
	treenode.GetNodeInTree(a, f.childID).AppendChild(preRefMark(key, "ordinary"))
	appendReviewTag(t, a, f.childID, box, key.Target, "")
	b := readPreRefTree(t, box, f.targetPath)
	appendReviewTag(t, b, b.Root.FirstChild.ID, box, key.Target, "")
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	addFileOperationTestDoc(t, f, ast.NewNodeID(), key.Target, false)
	req := apicontract.ResolvePreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: key.Target}, ID: target.ID, ReferenceKind: "tag", BlockIDs: []string{f.childID}}
	if _, err := ResolvePreBlockRef(req); err == nil {
		t.Fatal("partial tag group accepted")
	}
	info, err := preRefInfo(key)
	if err != nil || len(info.Sources) != 3 {
		t.Fatalf("%+v %v", info, err)
	}
	tagged := 0
	for _, s := range info.Sources {
		if s.Tag {
			tagged++
		}
	}
	if tagged != 2 {
		t.Fatalf("tagged %d", tagged)
	}
	req.BlockIDs = nil
	req.All = true
	result, err := ResolvePreBlockRef(req)
	if err != nil || result.Converted != 2 {
		t.Fatalf("%+v %v", result, err)
	}
	sql.FlushQueue()
	checkPreRefCount(t, key, 1)
	remaining, _ := sql.PreRefSources(key)
	if remaining[0].Tag || remaining[0].Content != "ordinary" {
		t.Fatalf("wrong remaining source %+v", remaining)
	}
}

func TestTagReferenceRenameScopeAndRichTitle(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Rich", false)
	appendReviewTag(t, readPreRefTree(t, box, f.sourcePath), f.childID, box, "Rich", target.ID)
	preview, err := GetTagReference("Rich")
	if err != nil || len(preview.TargetIDs) != 1 || preview.TargetIDs[0] != target.ID {
		t.Fatalf("preview %+v %v", preview, err)
	}
	if _, err = RenameTagWithPreview("Rich", "Changed", new(1), []string{ast.NewNodeID()}); err != ErrTagPreviewChanged {
		t.Fatalf("same count stale preview %v", err)
	}
	paragraph := &ast.Node{Type: ast.NodeParagraph}
	paragraph.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "strong", TextMarkTextContent: "Rich"})
	if err = treenode.SetDocumentTitleParagraph(target.Root, paragraph); err != nil {
		t.Fatal(err)
	}
	saveDocumentTitleFeatureTree(t, target)
	preview, err = GetTagReference("Rich")
	if err != nil || len(preview.Blocked) != 1 || preview.Blocked[0] != "Rich" {
		t.Fatalf("blocked %+v %v", preview, err)
	}
	if _, err = RenameTagWithPreview("Rich", "Changed", new(1), preview.TargetIDs); err == nil {
		t.Fatal("overwrote rich title")
	}
	if got := savedTag(t, f).TextMarkTextContent; got != "Rich" {
		t.Fatal(got)
	}
}

func savedTag(t *testing.T, f *fileOperationTestFixture) *ast.Node {
	t.Helper()
	tree := readPreRefTree(t, f.box.ID, f.sourcePath)
	var tag *ast.Node
	ast.Walk(treenode.GetNodeInTree(tree, f.childID), func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.IsTextMarkType("tag") {
			tag = n
			return ast.WalkStop
		}
		return ast.WalkContinue
	})
	if tag == nil {
		t.Fatal("tag missing from stored source")
	}
	return tag
}

func TestTagReferenceClosedTargetAndSync(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	other := &Box{ID: ast.NewNodeID()}
	cfg := conf.NewBoxConf()
	cfg.Name = "Other"
	cfg.Closed = false
	if err := other.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	if err := treenode.SetDocumentMetadataState(other.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	foreign := addFileOperationTestDoc(t, &fileOperationTestFixture{box: other}, ast.NewNodeID(), "Shared", false)
	if err := writeTreeUpsertQueue(foreign); err != nil {
		t.Fatal(err)
	}
	appendReviewTag(t, readPreRefTree(t, box, f.sourcePath), f.childID, other.ID, "Shared", foreign.ID)
	local := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Shared", false)
	if err := writeTreeUpsertQueue(local); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	suspendTagReferences(other.ID)
	cfg.Closed = true
	if err := other.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	unindex(other.ID)
	sql.FlushQueue()
	// 重新加载本地记录，覆盖关闭状态下重启的情形。
	tagRecovery.Lock()
	tagRecovery.state = nil
	tagRecovery.Unlock()
	preview, err := GetTagReference("Shared")
	if err != nil || len(preview.Blocked) != 1 || preview.Blocked[0] != "Shared" {
		t.Fatalf("closed preview %+v %v", preview, err)
	}
	b := readPreRefTree(t, box, f.targetPath)
	key, _ := treenode.NewPreRefKey(box, "document", "Shared")
	mark := preRefMark(key, "")
	mark.TextMarkType = "tag pre-block-ref"
	b.Root.FirstChild.AppendChild(mark)
	resolveInlineTags(b.Root, b)
	if mark.TextMarkBlockRefID != "" || mark.TextMarkPreBlockRefBox != other.ID {
		t.Fatalf("wrong fallback %q %q", mark.TextMarkBlockRefID, mark.TextMarkPreBlockRefBox)
	}
	if err := writeTreeUpsertQueue(b); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	flushPreRefScope("")
	if rows := sql.QueryRefsByDefID(local.ID, false); len(rows) != 0 {
		t.Fatal("background matched local document")
	}
	path := other.ID + foreign.Path
	queueSyncedTagDeletes([]string{path}, []string{box + foreign.Path})
	tagRecovery.Lock()
	pending := tagRecoveryLocked().Deleted[foreign.ID]
	tagRecovery.Unlock()
	if pending != "" {
		t.Fatal("move classified as deletion")
	}
	if err := other.Remove(foreign.Path); err != nil {
		t.Fatal(err)
	}
	queueSyncedTagDeletes([]string{path}, nil)
	tagRecovery.Lock()
	queued := tagRecoveryLocked().Deleted[foreign.ID]
	tagRecovery.Unlock()
	if queued != other.ID {
		t.Fatalf("missing sync deletion %q, path %s", queued, path)
	}
	cfg.Closed = false
	if err := other.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	if err := treenode.SetDocumentMetadataState(other.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	if treenode.GetBlockTree(foreign.ID) != nil || Conf.Box(other.ID) == nil || treenode.DocumentMetadataState(other.ID) != "ready" {
		t.Fatalf("target visible %v box %v state %s", treenode.GetBlockTree(foreign.ID), Conf.Box(other.ID), treenode.DocumentMetadataState(other.ID))
	}
	retryDeletedTagRefs()
	sql.FlushQueue()
	if got := savedTag(t, f); !treenode.IsPreBlockRef(got) || got.TextMarkPreBlockRefBox != other.ID {
		t.Fatalf("deleted target not restored %v %q %q %q", got.TextMarkType, got.TextMarkTextContent, got.TextMarkPreBlockRefBox, got.TextMarkBlockRefID)
	}
}

func TestTagReferenceAnchorAndTransfer(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Topic", false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	src := readPreRefTree(t, box, f.sourcePath)
	appendReviewTag(t, src, f.childID, box, "Topic", target.ID)
	refs := backlinkReferences("tag:Topic", false, "", false)
	if len(refs) == 0 || refs[0].DefBlockID != target.ID {
		t.Fatal("lost real sort key")
	}
	key := strings.Repeat("长", 150)
	target.Root.SetIALAttr("title", key)
	target.Root.SetIALAttr("name", "alias")
	n := treenode.GetNodeInTree(src, f.childID)
	plain := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "block-ref", TextMarkBlockRefID: target.ID, TextMarkBlockRefSubtype: "d", TextMarkTextContent: "Topic"}
	n.LastChild.InsertBefore(plain)
	_, updates := updateRefText(n, map[string]*ast.Node{target.ID: target.Root})
	if len(updates) != 2 || updates[0].tag || !updates[1].tag || plain.TextMarkTextContent != "alias" {
		t.Fatalf("mixed update: %v %v", updates, plain.TextMarkTextContent)
	}
	if n.LastChild.TextMarkTextContent != key {
		t.Fatalf("tag truncated or aliased %q", n.LastChild.TextMarkTextContent)
	}
	leaf := readPreRefTree(t, box, f.targetPath).Root.FirstChild.ID
	if err := TransferBlockRef(target.ID, leaf, nil); err != nil {
		t.Fatal(err)
	}
	transferred := savedTag(t, f)
	if !transferred.IsTextMarkType("tag") || transferred.TextMarkBlockRefID != leaf || transferred.TextMarkTextContent != "Topic" || transferred.TextMarkBlockRefSubtype != "s" {
		t.Fatalf("bad transfer %+v", transferred)
	}
	if _, id, _ := tagDestination("Topic", box); id != "" {
		t.Fatal("used non-document for title matching")
	}
}

func TestTagReferencePreRefCollection(t *testing.T) {
	f, view, _ := setupBlockCollectionTest(t)
	if err := treenode.SetDocumentMetadataState(f.box.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	view.Automations.Spec = 8
	view.Automations.Rules[0].BlockSource = &av.AutomationBlockSource{DocumentIDs: []string{f.sourceID}, ReferenceID: f.targetID}
	if err := av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	target := readPreRefTree(t, f.box.ID, f.targetPath)
	label := treenode.ReadDocumentTitle(target.Root).Text
	appendReviewTag(t, readPreRefTree(t, f.box.ID, f.sourcePath), f.childID, f.box.ID, label, "")
	flushPreRefScope("")
	sql.FlushQueue()
	view = readAttributeViewItemsTest(t, view.ID)
	if view.GetBlockValueByBoundID(f.childID) == nil {
		t.Fatalf("converted tag not collected for %q", label)
	}
}

func TestTagReferenceUndoCreationAndRetry(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Undo", false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	src := readPreRefTree(t, box, f.sourcePath)
	appendReviewTag(t, src, f.childID, box, "Undo", target.ID)
	replay := func(action string) error {
		return WithTransactionHistory(func(execute func(*Transaction) error) error {
			return execute(&Transaction{isReplay: true, DoOperations: []*Operation{{Action: action, ID: target.ID, Tree: target}}})
		})
	}
	if err := replay("removeCreatedDoc"); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	treenode.RemoveBlockTreesByRootID(box, src.ID)
	retryDeletedTagRefs()
	tagRecovery.Lock()
	waiting := tagRecoveryLocked().Deleted[target.ID]
	tagRecovery.state = nil
	tagRecovery.Unlock()
	if waiting != box {
		t.Fatal("unavailable source did not retain pending deletion")
	}
	treenode.UpsertBlockTree(src)
	retryDeletedTagRefs()
	sql.FlushQueue()
	key, _ := treenode.NewPreRefKey(box, "document", "Undo")
	checkPreRefCount(t, key, 1)
	if err := replay("restoreCreatedDoc"); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	flushPreRefScope("")
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	if got := savedTag(t, f); got.TextMarkBlockRefID != target.ID {
		t.Fatalf("redo: got %q want %q", got.TextMarkBlockRefID, target.ID)
	}
}

func TestTagReferenceConflictAndScopedAnchors(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	src := readPreRefTree(t, box, f.sourcePath)
	other := readPreRefTree(t, box, f.targetPath)
	first := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Same", false)
	second := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Same", false)
	for _, target := range []*parse.Tree{first, second} {
		if err := writeTreeUpsertQueue(target); err != nil {
			t.Fatal(err)
		}
	}
	appendReviewTag(t, src, f.childID, box, "Same", first.ID)
	appendReviewTag(t, other, other.Root.FirstChild.ID, box, "Same", second.ID)
	if _, id, ready := tagDestination("Same", box); ready || id != "" {
		t.Fatal("conflicting targets resolved automatically")
	}
	for _, query := range []struct{ id, root string }{{first.ID, src.ID}, {second.ID, other.ID}} {
		refs := backlinkReferences(query.id, false, "", false, &BacklinkSourceFilter{ReferenceKind: "tag"})
		if len(refs) != 1 || refs[0].RootID != query.root {
			t.Fatalf("crossed targets: %s %+v", query.id, refs)
		}
	}
	for _, children := range []bool{false, true} {
		refs := backlinkReferencesInRoot("tag:Same", children, "", false, src.ID, &BacklinkSourceFilter{ReferenceKind: "block"})
		if len(refs) > 0 {
			t.Fatalf("unexpected ordinary refs %+v", refs)
		}
	}
	filter := &BacklinkSourceFilter{ReferenceKind: "tag"}
	if refs := backlinkReferences("tag:Same", false, "", false, filter); len(refs) != 2 {
		t.Fatalf("missing virtual tag sources: %+v", refs)
	}
	refs := backlinkReferencesInRoot("tag:Same", false, "", false, src.ID, filter)
	if len(refs) != 1 || refs[0].BlockID != f.childID {
		t.Fatalf("unfiltered root %+v", refs)
	}
	n := treenode.GetNodeInTree(src, f.childID)
	n.LastChild.InsertBefore(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "block-ref", TextMarkBlockRefID: first.ID, TextMarkBlockRefSubtype: "s", TextMarkTextContent: "alias"})
	if got := globalBacklinkAnchor(n, map[string]bool{backlinkAnchorTarget(refs[0]): true}); got != "Same" {
		t.Fatalf("global tag anchor %q", got)
	}
	keys := backlinkAnchorSortKeys([]*Block{{ID: n.ID}}, src, refs, nil, 1)
	if keys[n.ID] != "Same" {
		t.Fatalf("grouped tag anchor %+v", keys)
	}
	if got := globalBacklinkAnchor(n, map[string]bool{first.ID: true}); got != "alias" {
		t.Fatalf("ordinary anchor %q", got)
	}
}

func TestTagReferenceHistoricalAndActualCounts(t *testing.T) {
	f := setupPreRef(t)
	Conf.Search.Store(conf.NewSearch())
	box := f.box.ID
	target := addFileOperationTestDoc(t, f, ast.NewNodeID(), "Topic", false)
	if err := writeTreeUpsertQueue(target); err != nil {
		t.Fatal(err)
	}
	source := readPreRefTree(t, box, f.sourcePath)
	key, _ := treenode.NewPreRefKey(box, "document", "Topic")
	for i := range 35 {
		p := treenode.NewParagraph(ast.NewNodeID())
		mark := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "tag", TextMarkTextContent: "Topic"}
		if i >= 20 {
			mark = preRefMark(key, "")
			if i < 30 {
				mark.TextMarkType = "tag pre-block-ref"
			}
			replacePreRef(mark, target.ID, "Topic")
		}
		p.AppendChild(mark)
		source.Root.AppendChild(p)
	}
	if err := writeTreeUpsertQueue(source); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(source)
	sql.FlushQueue()
	for _, id := range []string{"tag:Topic", target.ID} {
		for kind, want := range map[string]int{"": 35, "tag": 30, "block": 5} {
			filter := &BacklinkSourceFilter{ReferenceKind: kind}
			_, _, _, count, _ := GetBacklink2InBoxWithOptions(id, "", "", 0, 0, false, "", filter, false, true)
			if count != want {
				t.Fatalf("id=%s kind=%q got %d, want %d", id, kind, count, want)
			}
			items, err := collectGlobalBacklinks(GlobalBacklinkQuery{ID: id, SourceFilter: filter}, func(string) bool { return true })
			if err != nil || len(items) != want {
				t.Fatalf("global id=%s kind=%q got %d, want %d, err=%v", id, kind, len(items), want, err)
			}
		}
	}
	if actual := len(sql.QueryRefsByDefID(target.ID, false)); actual != 15 {
		t.Fatalf("real references: got %d, want 15", actual)
	}
}
