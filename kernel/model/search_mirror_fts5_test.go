// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestAttributeViewSearchRefreshesAfterPrimaryItemRemoval(t *testing.T) {
	setupAttributeViewValidationTest(t)
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	Conf.Search.Store(conf.NewSearch())
	view := av.NewAttributeView(ast.NewNodeID())
	primary := view.GetBlockKeyValues()
	for _, title := range []string{"activecover", "removedentry"} {
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID,
			BlockID: ast.NewNodeID(), Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: title}})
	}
	coverFieldID := ast.NewNodeID()
	cover := &av.Value{ID: ast.NewNodeID(), KeyID: coverFieldID, BlockID: primary.Values[1].BlockID,
		Type: av.KeyTypeMAsset, MAsset: []*av.ValueAsset{{Type: av.AssetTypeImage, Content: "assets/ghostcover.png"}}}
	view.KeyValues = append(view.KeyValues, &av.KeyValues{
		Key: &av.Key{ID: coverFieldID, Name: "Cover", Type: av.KeyTypeMAsset}, Values: []*av.Value{cover},
	})
	if err := av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	tree, err := LoadTreeByBlockID(fixture.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	carrier := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: view.ID}
	carrier.SetIALAttr("id", carrier.ID)
	tree.Root.AppendChild(carrier)
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	av.BatchUpsertBlockRel([]*ast.Node{carrier})
	sql.IndexTreeQueue(tree)
	sql.FlushQueue()

	match := func(keyword string, want int) {
		t.Helper()
		blocks, count, _, _, _ := FullTextSearchBlock(BlockSearchOptions{Query: keyword, Page: 1, PageSize: 10,
			Types: map[string]bool{"databaseBlock": true}})
		if len(blocks) != want || count != want || want == 1 && blocks[0].ID != carrier.ID {
			t.Fatalf("search %q: got %d blocks and count %d, want %d", keyword, len(blocks), count, want)
		}
	}
	match("ghostcover", 1)
	primary.Values = primary.Values[:1]
	if err = av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()
	match("ghostcover", 0)
	match("activecover", 1)
	reloaded, err := av.ParseAttributeView(view.ID)
	if err != nil {
		t.Fatal(err)
	}
	if field, err := reloaded.GetKeyValues(coverFieldID); err != nil || len(field.Values) != 1 || field.Values[0].BlockID != cover.BlockID {
		t.Fatalf("missing persisted field for recovery: %+v, %v", field, err)
	}
}

func TestKeywordSearchCollapsesDatabaseMirrorsBeforePaging(t *testing.T) {
	setupAttributeViewValidationTest(t)
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	Conf.Search.Store(conf.NewSearch())
	const keyword = "giffgaff"
	database := av.NewAttributeView(ast.NewNodeID())
	database.Name = "Phone cards"
	otherDatabase := av.NewAttributeView(ast.NewNodeID())
	otherDatabase.Name = database.Name
	for _, item := range []*av.AttributeView{database, otherDatabase} {
		primary := item.GetBlockKeyValues()
		primary.Values = []*av.Value{{
			ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: ast.NewNodeID(), Type: av.KeyTypeBlock,
			IsDetached: true, Block: &av.ValueBlock{Content: keyword},
		}}
		if err := av.SaveAttributeView(item); err != nil {
			t.Fatal(err)
		}
	}
	var mirrors []*ast.Node
	var normalIDs []string
	for _, rootID := range []string{fixture.sourceID, fixture.targetID} {
		tree, err := LoadTreeByBlockID(rootID)
		if err != nil {
			t.Fatal(err)
		}
		for range 10 {
			node := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: database.ID}
			node.SetIALAttr("id", node.ID)
			tree.Root.AppendChild(node)
			mirrors = append(mirrors, node)
		}
		if rootID == fixture.sourceID {
			node := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: otherDatabase.ID}
			node.SetIALAttr("id", node.ID)
			tree.Root.AppendChild(node)
			normalIDs = append(normalIDs, node.ID)
		}
		paragraph := treenode.NewParagraph("")
		paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(keyword)})
		tree.Root.AppendChild(paragraph)
		normalIDs = append(normalIDs, paragraph.ID)
		if _, err = filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		sql.IndexTreeQueue(tree)
	}
	av.BatchUpsertBlockRel(mirrors)
	sql.FlushQueue()

	mirrorIDs := make([]string, 0, len(mirrors))
	for _, mirror := range mirrors {
		mirrorIDs = append(mirrorIDs, mirror.ID)
	}
	slices.Sort(mirrorIDs)
	options := BlockSearchOptions{
		Query: keyword, Page: 1, PageSize: 2, OrderBy: 1, MergeDatabaseMirrors: true,
		Types: map[string]bool{"databaseBlock": true, "paragraph": true, "document": true},
	}
	for _, withPath := range []bool{false, true} {
		options.SearchHPath = &withPath
		results, count, roots, pages, docMode := FullTextSearchBlock(options)
		if len(results) != 2 || count != 4 || roots != 2 || pages != 2 || docMode {
			t.Fatalf("withPath=%t: results=%d count=%d roots=%d pages=%d docMode=%t", withPath, len(results), count, roots, pages, docMode)
		}
		next := options
		next.Page = 2
		second, secondCount, _, secondPages, _ := FullTextSearchBlock(next)
		if len(second) != 2 || secondCount != count || secondPages != pages {
			t.Fatalf("second page has %d results, count=%d, pages=%d", len(second), secondCount, secondPages)
		}
		ids := make([]string, 0, count)
		for _, result := range append(results, second...) {
			ids = append(ids, result.ID)
			if !strings.Contains(result.Content, "<mark>") {
				t.Fatalf("missing highlight in %s", result.Content)
			}
			if result.ID == mirrorIDs[0] {
				var others []string
				for _, mirror := range result.DatabaseMirrors {
					if mirror.Box != fixture.box.ID || mirror.HPath == "" || mirror.RootID == "" {
						t.Fatalf("incomplete mirror location: %+v", mirror)
					}
					others = append(others, mirror.ID)
				}
				if !reflect.DeepEqual(others, mirrorIDs[1:]) {
					t.Fatalf("unexpected mirrors: %v", others)
				}
			}
		}
		want := append([]string{mirrorIDs[0]}, normalIDs...)
		slices.Sort(want)
		if !reflect.DeepEqual(ids, want) {
			t.Fatalf("ordered results = %v, want %v", ids, want)
		}
		next.Page = 3
		empty, emptyCount, _, emptyPages, _ := FullTextSearchBlock(next)
		if len(empty) != 0 || emptyCount != count || emptyPages != pages {
			t.Fatalf("out-of-range page has %d results, count=%d, pages=%d", len(empty), emptyCount, emptyPages)
		}
	}

	scoped := options
	scoped.Paths = []string{fixture.targetPath}
	scoped.ExcludeDocIDs = []string{fixture.sourceID}
	scopedResults, count, roots, pages, _ := FullTextSearchBlock(scoped)
	if len(scopedResults) != 2 || count != 2 || roots != 1 || pages != 1 {
		t.Fatalf("scoped results=%d count=%d roots=%d pages=%d", len(scopedResults), count, roots, pages)
	}
	for _, result := range scopedResults {
		if result.Type != "NodeAttributeView" {
			continue
		}
		if len(result.DatabaseMirrors) != 9 {
			t.Fatalf("scoped database shows %d other mirrors", len(result.DatabaseMirrors))
		}
		for _, mirror := range result.DatabaseMirrors {
			if mirror.RootID != fixture.targetID {
				t.Fatalf("out-of-scope mirror: %+v", mirror)
			}
		}
	}

	for _, grouped := range []bool{false, true} {
		legacy := options
		legacy.MergeDatabaseMirrors = grouped
		if grouped {
			legacy.GroupBy = 1
		}
		_, count, roots, pages, _ = FullTextSearchBlock(legacy)
		if count != 23 || roots != 2 || pages != 12 {
			t.Fatalf("legacy or document grouping changed: grouped=%t count=%d roots=%d pages=%d", grouped, count, roots, pages)
		}
	}
}
