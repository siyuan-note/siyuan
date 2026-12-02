// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestGlobalAttributeResolveBindingAndUndo(t *testing.T) {
	f, view, tx := setupAttributeViewBindingUndoTest(t, false)
	op := tx.DoOperations[0]
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Type: "text", Name: "Status"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	row := &av.Value{ID: ast.NewNodeID(), KeyID: field.ID, BlockID: op.PreviousID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "Row"}}
	view.KeyValues = append(view.KeyValues, &av.KeyValues{Key: &av.Key{ID: field.ID, GlobalID: field.ID, Type: av.KeyTypeText}, Values: []*av.Value{row}})
	if err = av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	tree, err := LoadTreeByBlockID(f.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	name := av.GlobalAttributeName(&field)
	tree.Root.SetIALAttr(name, `{"content":"Block"}`)
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	req := apicontract.GlobalAttributeBindingRequest{AvID: view.ID, ItemID: op.PreviousID, BlockID: op.BlockID, NextID: f.sourceID}
	conflicts, err := GlobalAttributeBindingConflicts(req, "")
	if err != nil || len(conflicts) != 1 || conflicts[0].BlockValue != "Block" || conflicts[0].RowValue != "Row" {
		t.Fatal(conflicts, err)
	}
	op.Context = map[string]any{conflicts[0].Token: "row"}
	if err = PerformTxSync(tx); err != nil {
		t.Fatal(err)
	}
	assertBlock := func(want string) {
		t.Helper()
		got, err := LoadTreeByBlockID(f.sourceID)
		if err != nil || got.Root.IALAttr(name) != want {
			t.Fatalf("block %v %v", got.Root.IALAttr(name), err)
		}
	}
	assertBlock(`{"content":"Row"}`)
	entry := GlobalUndoLog.Peek(f.sourceID)
	if entry == nil {
		t.Fatal("missing undo entry")
	}
	if err = PerformTxSync(&Transaction{DoOperations: entry.UndoOperationsForReplay(), isReplay: true}); err != nil {
		t.Fatal(err)
	}
	assertBlock(`{"content":"Block"}`)
	restored := readAttributeViewItemsTest(t, view.ID)
	if value := restored.GetValue(field.ID, row.BlockID); value == nil || value.Text.Content != "Row" || !restored.GetBlockValue(row.BlockID).IsDetached {
		t.Fatal("detached value not restored")
	}
	if err = PerformTxSync(&Transaction{DoOperations: entry.DoOperationsForReplay(), isReplay: true}); err != nil {
		t.Fatal(err)
	}
	assertBlock(`{"content":"Row"}`)
}

func TestGlobalAttributeHiddenDeleteUndoAndHeading(t *testing.T) {
	f, _, _ := setupAttributeViewBindingUndoTest(t, false)
	tree, err := LoadTreeByBlockID(f.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	anchor := tree.Root.FirstChild
	node := treenode.NewParagraph(ast.NewNodeID())
	node.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("sample")})
	anchor.InsertAfter(node)
	field := ast.NewNodeID()
	attrs := map[string]string{av.GlobalAttributePrefix + field: "42", av.GlobalAttributePrefix + "pin-" + field: "1", av.GlobalAttributeTypes: ast.NewNodeID()}
	for name, value := range attrs {
		node.SetIALAttr(name, value)
	}
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	dom := renderCleanBlockDOM(node, util.NewLute(), false, nil)
	if strings.Contains(dom, av.GlobalAttributePrefix) {
		t.Fatal(dom)
	}
	tx := &Transaction{DoOperations: []*Operation{{Action: "delete", ID: node.ID}}, UndoOperations: []*Operation{{Action: "insert", PreviousID: anchor.ID, ParentID: tree.ID, ID: node.ID, Data: dom}}}
	tx.MarkFromAPI()
	if err = PerformTxSync(tx); err != nil {
		t.Fatal(err)
	}
	entry := GlobalUndoLog.Peek(tree.ID)
	if entry == nil {
		t.Fatal("missing undo entry")
	}
	for i := 0; i < 2; i++ {
		undo := entry.UndoOperationsForReplay()
		data, _ := json.Marshal(undo)
		if strings.Contains(string(data), av.GlobalAttributePrefix) {
			t.Fatal("private attributes in undo payload")
		}
		if err = PerformTxSync(&Transaction{DoOperations: undo, isReplay: true}); err != nil {
			t.Fatal(err)
		}
		restored, err := LoadTreeByBlockID(node.ID)
		if err != nil {
			t.Fatal(err)
		}
		n := treenode.GetNodeInTree(restored, node.ID)
		for name, value := range attrs {
			if n.IALAttr(name) != value {
				t.Fatalf("undo lost %s", name)
			}
		}
		n.Type, n.HeadingLevel = ast.NodeHeading, 2
		levels := buildHeadingLevelTransaction([]*ast.Node{n}, nil, 1)
		for _, op := range append(levels.UndoOperations, levels.DoOperations...) {
			if html, ok := op.Data.(string); ok && strings.Contains(html, av.GlobalAttributePrefix) {
				t.Fatal("hidden field in heading operation")
			}
		}
		if err = PerformTxSync(&Transaction{DoOperations: entry.DoOperationsForReplay(), isReplay: true}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestGlobalAttributeDuplicateBlockRestoresNestedValuesOnRedo(t *testing.T) {
	f, _, _ := setupAttributeViewBindingUndoTest(t, false)
	tree, err := LoadTreeByBlockID(f.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	sourceQuoteID, sourceParagraphID := ast.NewNodeID(), ast.NewNodeID()
	sourceDOM := fmt.Sprintf(`<div data-node-id="%s" data-type="NodeBlockquote" class="bq"><div data-node-id="%s" data-type="NodeParagraph" class="p"><div contenteditable="true">nested</div></div></div>`, sourceQuoteID, sourceParagraphID)
	fragment := util.NewLute().BlockDOM2Tree(sourceDOM)
	quote := fragment.Root.FirstChild
	paragraph := treenode.GetNodeInTree(fragment, sourceParagraphID)
	if paragraph == nil {
		t.Fatal("missing nested paragraph")
	}
	tree.Root.FirstChild.InsertAfter(quote)
	fieldID := ast.NewNodeID()
	field := av.GlobalAttributePrefix + fieldID
	pin := av.GlobalAttributePrefix + "pin-" + fieldID
	typ := ast.NewNodeID()
	quote.SetIALAttr(av.GlobalAttributeTypes, typ)
	paragraph.SetIALAttr(field, "42")
	paragraph.SetIALAttr(pin, "1")
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	quoteID, paragraphID := ast.NewNodeID(), ast.NewNodeID()
	dom := strings.NewReplacer(quote.ID, quoteID, paragraph.ID, paragraphID).Replace(renderCleanBlockDOM(quote, util.NewLute(), false, nil))
	if strings.Contains(dom, av.GlobalAttributePrefix) {
		t.Fatal("copy input exposed hidden attributes")
	}
	ids, _ := json.Marshal(map[string]string{quote.ID: quoteID, paragraph.ID: paragraphID})
	tx := &Transaction{
		DoOperations:   []*Operation{{Action: "insert", ID: quoteID, PreviousID: quote.ID, Data: dom, Context: map[string]any{"globalAttributeCopies": string(ids)}}},
		UndoOperations: []*Operation{{Action: "delete", ID: quoteID}},
	}
	tx.MarkFromAPI()
	if err = PerformTxSync(tx); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		saved, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
		if err != nil {
			t.Fatal(err)
		}
		parent, child := treenode.GetNodeInTree(saved, quoteID), treenode.GetNodeInTree(saved, paragraphID)
		if parent == nil || child == nil || parent.IALAttr(av.GlobalAttributeTypes) != typ || child.IALAttr(field) != "42" || child.IALAttr(pin) != "1" {
			t.Fatal("nested copy lost hidden attributes")
		}
	}
	check()
	entry := GlobalUndoLog.Peek(tree.ID)
	if entry == nil {
		t.Fatal("missing copy history")
	}
	if err = PerformTxSync(&Transaction{DoOperations: entry.UndoOperationsForReplay(), isReplay: true}); err != nil {
		t.Fatal(err)
	}
	changed, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
	if err != nil {
		t.Fatal(err)
	}
	treenode.GetNodeInTree(changed, paragraph.ID).SetIALAttr(field, "99")
	if _, err = filesys.WriteTree(changed); err != nil {
		t.Fatal(err)
	}
	if err = PerformTxSync(&Transaction{DoOperations: entry.DoOperationsForReplay(), isReplay: true}); err != nil {
		t.Fatal(err)
	}
	check()
}

func TestGlobalAttributeSubtreeCopiesBoundAndDetachedValues(t *testing.T) {
	fixture, view, _, _ := setupSubItemsTest(t, true)
	items := view.Views[0].ItemIDs
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Status", Type: "text", Attribute: "custom-status"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	tree, err := LoadTreeByBlockID(fixture.targetID)
	if err != nil {
		t.Fatal(err)
	}
	tree.Root.SetIALAttr(field.Attribute, "block value")
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	key := &av.Key{ID: field.ID, GlobalID: field.ID, Type: av.KeyTypeText}
	childValue := &av.Value{ID: ast.NewNodeID(), KeyID: field.ID, BlockID: items[2], Type: av.KeyTypeText, Text: &av.ValueText{Content: "row value"}}
	view.KeyValues = append(view.KeyValues, &av.KeyValues{Key: key, Values: []*av.Value{childValue}})
	if err = av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	op := &Operation{Action: "duplicateAttrViewSubtree", AvID: view.ID, BlockID: fixture.sourceID, ViewID: view.Views[0].ID, SrcIDs: []string{items[1]}}
	runSubItemsOperation(t, op)
	copied := op.RetData.(*insertAttrViewBlockResult).InsertedItemIDs
	result := readAttributeViewItemsTest(t, view.ID)
	if len(copied) != 3 {
		t.Fatalf("expected three copied entries, got %v", copied)
	}
	for i, want := range []string{"block value", "row value"} {
		value := result.GetValue(field.ID, copied[i])
		if !result.GetBlockValue(copied[i]).IsDetached || value == nil || value.Text == nil || value.Text.Content != want {
			t.Fatalf("copied entry %d: %+v", i, value)
		}
	}
	if result.GetValue(field.ID, copied[2]) != nil {
		t.Fatal("empty descendant acquired a value")
	}
}

func TestGlobalAttributeRelationDeltasAndCreateUndo(t *testing.T) {
	f, ids, ctx := setupRelationDetailMutation(t)
	field := apicontract.GlobalAttributeField{ID: f.keyID, Name: "Related", Type: "relation", TargetAVID: f.target.ID}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	key, _ := f.source.GetKey(f.keyID)
	key.GlobalID = field.ID
	key.Relation.IsTwoWay = false
	row := f.source.GetBlockValue(ctx.SourceItemID)
	row.IsDetached, row.Block.ID = false, f.files.sourceID
	if err = av.SaveAttributeView(f.source); err != nil {
		t.Fatal(err)
	}
	tree, err := LoadTreeByBlockID(f.files.sourceID)
	if err != nil {
		t.Fatal(err)
	}
	name := av.GlobalAttributeName(&field)
	raw, _ := json.Marshal(&av.ValueRelation{BlockIDs: ids[:1]})
	tree.Root.SetIALAttr(name, string(raw))
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	check := func(want []string) {
		t.Helper()
		value, err := globalRelationCell(nil, f.source, f.keyID, ctx.SourceItemID)
		if err != nil || value.Relation == nil || !slices.Equal(value.Relation.BlockIDs, want) {
			t.Fatalf("want %v, got %+v, %v", want, value, err)
		}
	}
	if err = PerformTxSync(&Transaction{DoOperations: []*Operation{detailChange(f, ctx, ids[1:2], nil), detailChange(f, ctx, ids[2:], nil)}}); err != nil {
		t.Fatal(err)
	}
	check(ids)
	preview := PreviewAttributeViewRelationItem(f.source.ID, f.sourceBlockID, f.keyID, "New")
	if preview == nil {
		t.Fatal("missing preview")
	}
	result, err := CreateAttributeViewRelationItem(f.source.ID, f.sourceBlockID, f.keyID, "New", []*AttributeViewRelationItemCell{{ItemID: ctx.SourceItemID, RelatedItemIDs: ids[:1]}}, preview, false)
	if err != nil {
		t.Fatal(err)
	}
	check(append(slices.Clone(ids), result.ItemID))
	entry := GlobalUndoLog.Peek(f.files.sourceID)
	if entry == nil {
		t.Fatal("missing creation undo")
	}
	if err = PerformTxSync(&Transaction{DoOperations: entry.UndoOperationsForReplay(), isReplay: true}); err != nil {
		t.Fatal(err)
	}
	check(ids)
}

func TestGlobalAttributeSearchSeesPendingEdit(t *testing.T) {
	f, _, _ := setupAttributeViewBindingUndoTest(t, false)
	Conf.Search.Store(conf.NewSearch())
	Conf.FileTree.Store(conf.NewFileTree())
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Phone", Type: "phone"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	if err = SetBlockAttrs(f.sourceID, map[string]string{av.GlobalAttributeName(&field): `{"content":"+1 555 0192"}`}); err != nil {
		t.Fatal(err)
	}
	query := fmt.Sprintf(`global-attributes {"filters":[{"field":"%s","operator":"eq","value":"+1 555 0192"}]}`, field.ID)
	rows, count, _, _, _ := FullTextSearchBlock(BlockSearchOptions{Query: query, Method: 2, Page: 1, PageSize: 10})
	if count != 1 || len(rows) != 1 || rows[0].ID != f.sourceID {
		t.Fatalf("search immediately after saving: got %d matches, want %s", count, f.sourceID)
	}
}

func TestGlobalAttributeSearchScopeAndPagination(t *testing.T) {
	setupAttributeViewBindingUndoTest(t, false)
	Conf.Search.Store(conf.NewSearch())
	Conf.FileTree.Store(conf.NewFileTree())
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Weight", Type: "number"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	boxA, boxB, folder := ast.NewNodeID(), ast.NewNodeID(), "/"+ast.NewNodeID()
	var ids []string
	for _, loc := range [][2]string{{boxA, folder}, {boxB, folder}, {boxA, "/other"}, {boxA, folder}} {
		id := ast.NewNodeID()
		ids = append(ids, id)
		if err = sql.Exec(fmt.Sprintf("insert into blocks values ('%s','','%s','','%s','%s/%s.sy','/Document','','','','','ABC','','ABC',3,'p','','',0,'20261201000000','20261201000000')", id, id, loc[0], loc[1], id)); err != nil {
			t.Fatal(err)
		}
		if err = sql.Exec(fmt.Sprintf("insert into attributes (id,name,value,type,block_id,root_id,box,path) values ('%s','%s','{}','b','%s','%s','%s','')", ast.NewNodeID(), av.GlobalAttributeName(&field), id, id, loc[0])); err != nil {
			t.Fatal(err)
		}
	}
	options := BlockSearchOptions{Query: fmt.Sprintf(`global-attributes {"filters":[{"field":"%s","operator":"present"}]}`, field.ID), Boxes: []string{boxA}, Paths: []string{folder}, Method: 2, Page: 1, PageSize: 1}
	var found []string
	for page := 1; page <= 2; page++ {
		options.Page = page
		rows, count, docs, pages, _ := FullTextSearchBlock(options)
		if len(rows) != 1 || count != 2 || docs != 2 || pages != 2 {
			t.Fatalf("page %d: %d rows, %d matches, %d docs, %d pages", page, len(rows), count, docs, pages)
		}
		found = append(found, rows[0].ID)
	}
	if !slices.Contains(found, ids[0]) || !slices.Contains(found, ids[3]) {
		t.Fatal(found)
	}
}

func TestGlobalAttributeArchiveReimportInOriginalNotebook(t *testing.T) {
	box, doc := ast.NewNodeID(), ast.NewNodeID()
	setupExportRelatedTest(t, box)
	setupNotebookDocumentImportDatabase(t)
	Conf.Lang = "en"
	oldLang, oldLabels := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"key": "Key", "table": "Table", "select": "Select"}}
	t.Cleanup(func() { util.Lang, util.AttrViewLangs = oldLang, oldLabels })
	source, target := av.NewAttributeView(ast.NewNodeID()), av.NewAttributeView(ast.NewNodeID())
	source.Name, target.Name = "Source", "Target"
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Type: "relation", Name: "Links", TargetAVID: target.ID}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	addRow := func(view *av.AttributeView, text string) string {
		id := ast.NewNodeID()
		kv := view.GetBlockKeyValues()
		kv.Values = append(kv.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: kv.Key.ID, Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: text}})
		view.Views[0].ItemIDs = append(view.Views[0].ItemIDs, id)
		return id
	}
	row, targetRow := addRow(source, "From"), addRow(target, "To")
	key := av.NewKey(field.ID, "Links", "", av.KeyTypeRelation)
	key.GlobalID = field.ID
	av.ApplyGlobalAttributeDefinition(key, &field)
	source.KeyValues = append(source.KeyValues, &av.KeyValues{Key: key, Values: []*av.Value{{ID: ast.NewNodeID(), KeyID: key.ID, BlockID: row, Type: av.KeyTypeRelation, Relation: &av.ValueRelation{BlockIDs: []string{targetRow}}}}})
	source.Views[0].Table.Columns = append(source.Views[0].Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: key.ID}})
	tree := treenode.NewTree(box, "/"+doc+".sy", "/Relations", "Relations")
	raw, _ := json.Marshal(&av.ValueRelation{BlockIDs: []string{targetRow}})
	tree.Root.SetIALAttr(av.GlobalAttributeName(&field), string(raw))
	for _, view := range []*av.AttributeView{source, target} {
		if err = av.SaveAttributeView(view); err != nil {
			t.Fatal(err)
		}
		carrier := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: view.ID, AttributeViewType: "table"}
		carrier.SetIALAttr("id", carrier.ID)
		carrier.SetIALAttr(av.NodeAttrView, view.Views[0].ID)
		tree.Root.AppendChild(carrier)
	}
	writeExportRelatedTestTree(t, tree)
	uri := ExportSYs([]string{doc})
	if uri == "" {
		t.Fatal("empty export")
	}
	if err = ImportSY(filepath.Join(util.TempDir, filepath.FromSlash(strings.TrimPrefix(uri, "/"))), box, "/"); err != nil {
		t.Fatal(err)
	}
	importedCatalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	if len(importedCatalog.Fields) != 2 {
		t.Fatal(importedCatalog)
	}
	var copyField *apicontract.GlobalAttributeField
	for i := range importedCatalog.Fields {
		if importedCatalog.Fields[i].ID != field.ID {
			copyField = &importedCatalog.Fields[i]
		}
	}
	if copyField == nil || copyField.TargetAVID == target.ID {
		t.Fatal(importedCatalog)
	}
	copyTarget, err := av.ParseAttributeViewWithStorageContext(copyField.TargetAVID, "")
	if err != nil {
		t.Fatal(err)
	}
	expected := copyTarget.GetBlockKeyValues().Values[0].BlockID
	if expected == targetRow {
		t.Fatal("target row reused")
	}
	paths, err := filepath.Glob(filepath.Join(util.DataDir, box, "*.sy"))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		if filepath.Base(path) == doc+".sy" {
			continue
		}
		imported, err := filesys.LoadTree(box, "/"+filepath.Base(path), util.NewLute())
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(imported.Root.IALAttr(av.GlobalAttributeName(copyField)), expected) {
			continue
		}
		for n := imported.Root.FirstChild; n != nil; n = n.Next {
			if n.Type != ast.NodeAttributeView || n.AttributeViewID == copyField.TargetAVID {
				continue
			}
			copied, err := av.ParseAttributeViewWithStorageContext(n.AttributeViewID, "")
			if err != nil {
				t.Fatal(err)
			}
			key, err := copied.GetKey(copyField.ID)
			if err != nil || key.GlobalID != copyField.ID || key.Relation.AvID != copyField.TargetAVID {
				t.Fatal(key, err)
			}
			cell := copied.GetValue(key.ID, copied.GetBlockKeyValues().Values[0].BlockID)
			if cell == nil || cell.Relation == nil || !slices.Equal(cell.Relation.BlockIDs, []string{expected}) {
				t.Fatalf("imported detached cell: %+v", cell)
			}
			return
		}
	}
	t.Fatal("imported document or relation source was not found")
}
