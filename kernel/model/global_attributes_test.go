// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
	dbsql "database/sql"
	"encoding/json"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestGlobalAttributeBoundCellUsesOneBlockAcrossDatabases(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Weight", Type: "number"}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	tx := &Transaction{trees: map[string]*parse.Tree{f.tree.ID: f.tree}}
	op := &Operation{ID: field.ID, GlobalID: field.ID, AvID: f.attrView.ID, BlockID: f.tree.Root.FirstChild.ID}
	op.ViewID = ast.NewNodeID()
	if err = tx.addGlobalAttributeColumn(op); err != av.ErrViewNotFound {
		t.Fatalf("explicit unknown view: %v", err)
	}
	op.ViewID = f.attrView.Views[0].ID
	if err = tx.addGlobalAttributeColumn(op); err != nil {
		t.Fatal(err)
	}
	view, err := av.ParseAttributeView(f.attrView.ID)
	if err != nil || view.Spec != av.GlobalAttributeSpec {
		t.Fatal(view, err)
	}
	key, err := view.GetKey(field.ID)
	if err != nil {
		t.Fatal(err)
	}
	primary := view.GetBlockKeyValues()
	item := &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: ast.NewNodeID(), Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: f.tree.ID}}
	primary.Values = append(primary.Values, item)
	if err = av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	_, err = updateAttributeViewValue(tx, view, key.ID, item.BlockID, map[string]any{"number": map[string]any{"content": 300, "isNotEmpty": true}}, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = filesys.WriteTree(tx.trees[f.tree.ID]); err != nil {
		t.Fatal(err)
	}
	if raw := f.tree.Root.IALAttr(av.GlobalAttributeName(&field)); !strings.Contains(raw, "300") {
		t.Fatalf("block value %q", raw)
	}
	other := av.NewAttributeView(ast.NewNodeID())
	shared := &av.KeyValues{Key: &av.Key{ID: field.ID, GlobalID: field.ID, Type: av.KeyTypeNumber}}
	other.KeyValues = append(other.KeyValues, shared)
	row := *item
	row.BlockID = ast.NewNodeID()
	other.GetBlockKeyValues().Values = append(other.GetBlockKeyValues().Values, &row)
	if err = av.SaveAttributeView(other); err != nil {
		t.Fatal(err)
	}
	copyID := ast.NewNodeID()
	if err = DuplicateAttributeViewRow(nil, other.ID, row.BlockID, row.BlockID, copyID); err != nil {
		t.Fatal(err)
	}
	copyView, err := av.ParseAttributeView(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	copyValue := copyView.GetValue(field.ID, copyID)
	if copied := copyView.GetBlockValue(copyID); copied == nil || !copied.IsDetached || copyValue == nil || copyValue.Number == nil || copyValue.Number.Content != 300 {
		t.Fatalf("detached copy missing the bound number: %+v", copyValue)
	}
	alsoBound := row
	alsoBound.ID, alsoBound.BlockID = ast.NewNodeID(), ast.NewNodeID()
	other.GetBlockKeyValues().Values = append(other.GetBlockKeyValues().Values, &alsoBound)
	if err = sql.ProjectGlobalAttributes(other, true, ""); err != nil {
		t.Fatal(err)
	}
	if err = sql.ProjectGlobalAttributes(other, true, ""); err != nil || len(shared.Values) != 2 || shared.GetValue(alsoBound.BlockID) == nil {
		t.Fatalf("repeated projection must resolve both rows once: %v, values: %+v", err, shared.Values)
	}
	v := other.GetValue(field.ID, row.BlockID)
	if v == nil || v.Number == nil || v.Number.Content != 300 {
		t.Fatalf("second view: %+v", v)
	}
	if err = av.SaveAttributeView(other); err != nil {
		t.Fatal(err)
	}
	raw, err := av.ReadAttributeViewData(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	var stored av.AttributeView
	if err = json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	if stored.GetValue(field.ID, row.BlockID) != nil {
		t.Fatal("projected value written to database")
	}
}

func TestGlobalAttributeSearchResolvesSubtypesAndRanges(t *testing.T) {
	root, child, weight := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	catalog := apicontract.GlobalAttributeCatalog{Types: []apicontract.GlobalAttributeType{{ID: root}, {ID: child, Parents: []string{root}}},
		Fields: []apicontract.GlobalAttributeField{{ID: weight, Name: "Weight", Type: "number"}}}
	query := `{"type":"` + root + `","subtypes":true,"filters":[{"field":"` + weight + `","operator":"between","value":"0","end":"300"}]}`
	stmt, err := globalAttributeSearchSQL(query, &catalog)
	if err != nil || !strings.Contains(stmt, child) || !strings.Contains(stmt, "cast('300' as real)") {
		t.Fatal(stmt, err)
	}
}

func TestGlobalAttributePortableDefinitionsAssetsAndDOM(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	c, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	asset := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Attachment", Type: "mAsset"}
	unused := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Private", Type: "text"}
	parent := apicontract.GlobalAttributeType{ID: ast.NewNodeID(), Name: "Parent", Parents: []string{}, Fields: []string{asset.ID}}
	child := apicontract.GlobalAttributeType{ID: ast.NewNodeID(), Name: "Child", Parents: []string{parent.ID}, Fields: []string{}}
	c.Fields, c.Types = append(c.Fields, asset, unused), append(c.Types, parent, child)
	c, err = av.SaveGlobalAttributeCatalog("", c)
	if err != nil {
		t.Fatal(err)
	}
	n := f.tree.Root.FirstChild
	name := av.GlobalAttributeName(&asset)
	n.SetIALAttr(name, `[{"type":"file","name":"Example","content":"assets/sample.pdf"}]`)
	n.SetIALAttr(av.GlobalAttributeTypes, child.ID)
	links := getAssetsLinkDests(n, false)
	if !slices.Contains(links, "assets/sample.pdf") {
		t.Fatal(links)
	}
	setAssetsLinkDest(n, "assets/sample.pdf", "assets/renamed.pdf")
	if !strings.Contains(n.IALAttr(name), "renamed.pdf") {
		t.Fatal(n.IALAttr(name))
	}
	restore := hideGlobalAttributeDOM(f.tree.Box, false, n)
	if n.IALAttr(name) != "" || n.IALAttr(av.GlobalAttributeTypes) != "" {
		t.Fatal("hidden fields rendered")
	}
	restore()
	c.Fields[0].ShowInDOM = true
	if _, err = av.SaveGlobalAttributeCatalog("", c); err != nil {
		t.Fatal(err)
	}
	restore = hideGlobalAttributeDOM(f.tree.Box, false, n)
	if n.IALAttr(name) == "" || n.IALAttr(av.GlobalAttributeTypes) != "" {
		t.Fatal("DOM opt-in ignored")
	}
	restore()
	dir := t.TempDir()
	if err = exportGlobalAttributeCatalog(f.tree.Box, dir, map[string]*parse.Tree{f.tree.ID: f.tree}); err != nil {
		t.Fatal(err)
	}
	portable, err := readImportedGlobalAttributes(filepath.Join(dir, "storage"))
	if err != nil || portable == nil || len(portable.Fields) != 1 || len(portable.Types) != 2 {
		t.Fatal(portable, err)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, "storage", portableGlobalAttributes)); strings.Contains(string(data), unused.Name) {
		t.Fatal("exported unrelated field")
	}
	if err = importGlobalAttributeCatalog(portable, f.tree.Box, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
}

func TestGlobalAttributeNumericSearchOnStoredValues(t *testing.T) {
	db, err := dbsql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec("create table blocks(id text primary key, updated text); create table attributes(block_id text, type text, name text, value text); insert into blocks values ('match','1'),('malformed','2'),('empty','3')")
	if err != nil {
		t.Fatal(err)
	}
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Weight", Type: "number"}
	c := &apicontract.GlobalAttributeCatalog{Fields: []apicontract.GlobalAttributeField{field}}
	for id, raw := range map[string]string{"match": `{"content":0,"isNotEmpty":true}`, "malformed": "stale"} {
		if _, err = db.Exec("insert into attributes values (?, 'b', ?, ?)", id, av.GlobalAttributeName(&field), raw); err != nil {
			t.Fatal(err)
		}
	}
	// 遗留的空块 ID 不影响“为空”判断，重复属性也不能增加命中数量。
	if _, err = db.Exec("insert into attributes select block_id, type, name, value from attributes where block_id='match'; insert into attributes select null, type, name, value from attributes where block_id='match'"); err != nil {
		t.Fatal(err)
	}
	for op, want := range map[string]string{"eq": "match", "between": "match", "empty": "empty", "present": "malformed,match"} {
		statement, err := globalAttributeSearchSQL(`{"filters":[{"field":"`+field.ID+`","operator":"`+op+`","value":"0","end":"1"}]}`, c)
		if err != nil {
			t.Fatal(err)
		}
		var ids string
		if err = db.QueryRow("select group_concat(id) from (" + statement + " order by id)").Scan(&ids); err != nil || ids != want {
			t.Fatal(op, ids, err)
		}
	}
}

func TestGlobalAttributeContentEditPreservesLatestAttributes(t *testing.T) {
	id, name := ast.NewNodeID(), av.GlobalAttributePrefix+ast.NewNodeID()
	old := &ast.Node{Type: ast.NodeParagraph, ID: id}
	replacement := &ast.Node{Type: ast.NodeParagraph, ID: id}
	replacement.SetIALAttr(name, "stale")
	replacement.SetIALAttr("custom-other", "edited")
	preserveGlobalAttributes(old, replacement)
	if replacement.IALAttr(name) != "" || replacement.IALAttr("custom-other") != "edited" {
		t.Fatal("content edit restored a removed field or lost an unrelated attribute")
	}
	old.SetIALAttr(name, "latest")
	preserveGlobalAttributes(old, replacement)
	if replacement.IALAttr(name) != "latest" {
		t.Fatal("content edit discarded an existing field")
	}
}

func TestGlobalAttributeImportClonesRelationAndDependentTypes(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	target, copiedTarget, oldRow, newRow := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	rel := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Links", Type: "relation", TargetAVID: target}
	roll := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Sum", Type: "rollup", RelationFieldID: rel.ID, TargetKeyID: ast.NewNodeID(), Calculation: "none"}
	parent := apicontract.GlobalAttributeType{ID: ast.NewNodeID(), Name: "Parent", Fields: []string{roll.ID, rel.ID}}
	child := apicontract.GlobalAttributeType{ID: ast.NewNodeID(), Name: "Child", Parents: []string{parent.ID}}
	catalog.Fields = append(catalog.Fields, rel, roll)
	catalog.Types = append(catalog.Types, parent, child)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	archive, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	n := f.tree.Root
	n.SetIALAttr(av.GlobalAttributeTypes, child.ID)
	name := av.GlobalAttributeName(&rel)
	raw, _ := json.Marshal(&av.ValueRelation{BlockIDs: []string{oldRow}})
	n.SetIALAttr(name, string(raw))
	n.SetIALAttr(av.GlobalAttributePrefix+"pin-"+rel.ID, "1")
	trees := map[string]*parse.Tree{n.ID: f.tree}
	databases := map[string]string{target: copiedTarget}
	mapped, err := prepareImportedGlobalAttributes(&archive, f.tree.Box, databases, nil, trees)
	if err != nil {
		t.Fatal(err)
	}
	if len(mapped) != 4 || n.IALAttr(av.GlobalAttributeTypes) != mapped[child.ID] || n.IALAttr(av.GlobalAttributePrefix+"pin-"+mapped[rel.ID]) != "1" {
		t.Fatal(mapped, n.KramdownIAL)
	}
	if err = importGlobalAttributeCatalog(&archive, f.tree.Box, databases, map[string]map[string]string{target: {oldRow: newRow}}, trees); err != nil {
		t.Fatal(err)
	}
	got, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	if av.GlobalAttributeFieldByID(&got, rel.ID).TargetAVID != target || av.GlobalAttributeFieldByID(&got, mapped[rel.ID]).TargetAVID != copiedTarget || !strings.Contains(n.IALAttr(av.GlobalAttributePrefix+mapped[rel.ID]), newRow) {
		t.Fatal(got, n.KramdownIAL)
	}
}

func TestGlobalAttributeDuplicateUsesSavedValuesEvenWhenEmpty(t *testing.T) {
	field := av.GlobalAttributePrefix + ast.NewNodeID()
	for _, original := range []string{"", "saved"} {
		source, copy := treenode.NewParagraph(""), treenode.NewParagraph("")
		if original != "" {
			source.SetIALAttr(field, original)
		}
		copy.SetIALAttr(field, "stale DOM")
		ids, _ := json.Marshal(map[string]string{source.ID: copy.ID})
		op := &Operation{Context: map[string]any{"globalAttributeCopies": string(ids)}}
		op.restoreInsertedGlobalAttributes(source, copy, "box")
		if copy.IALAttr(field) != original {
			t.Fatal("copy retained a stale DOM value")
		}
		copy.SetIALAttr(field, "edited copy")
		source.SetIALAttr(field, "edited source")
		op.restoreInsertedGlobalAttributes(source, copy, "box")
		if copy.IALAttr(field) != original {
			t.Fatal("editing the copy mutated its replay snapshot")
		}
	}
}

func TestGlobalAttributeArchivePreservesPrivateTemplateColumnsAndLegacyAliases(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	count := av.NewKey(ast.NewNodeID(), "Count", "", av.KeyTypeNumber)
	addAttributeViewKey(f.attrView, f.tableView, count, "")
	template := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Total", Type: "template", Template: ".action{index .id_mod \"" + count.ID + "\"}"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, template)
	catalog, err = av.SaveGlobalAttributeCatalog("", catalog)
	if err != nil {
		t.Fatal(err)
	}
	shared := &av.Key{ID: template.ID, GlobalID: template.ID, Type: av.KeyTypeTemplate}
	addAttributeViewKey(f.attrView, f.tableView, shared, count.ID)
	alias := &av.Key{ID: ast.NewNodeID(), GlobalID: template.ID, Name: "Old alias", Type: av.KeyTypeTemplate}
	addAttributeViewKey(f.attrView, f.tableView, alias, shared.ID)
	if err = av.SaveAttributeView(f.attrView); err != nil {
		t.Fatal(err)
	}
	copyID := ast.NewNodeID()
	if err = duplicateAttributeViewKey(&Operation{AvID: f.attrView.ID, KeyID: template.ID, NextID: copyID}); err != nil {
		t.Fatal(err)
	}
	view, err := av.ParseAttributeView(f.attrView.ID)
	if err != nil {
		t.Fatal(err)
	}
	local, err := view.GetKey(copyID)
	if err != nil || local.GlobalID != "" || local.Name != util.GetDuplicateName(template.Name) || local.Template != template.Template {
		t.Fatalf("independent column: %+v %v", local, err)
	}
	raw, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	peer := av.NewAttributeView(ast.NewNodeID())
	relation := &av.Key{ID: ast.NewNodeID(), Type: av.KeyTypeRelation, Relation: &av.Relation{AvID: view.ID}}
	rollup := &av.Key{ID: ast.NewNodeID(), Type: av.KeyTypeRollup, Rollup: &av.Rollup{
		RelationKeyID: relation.ID, KeyID: template.ID, Calc: &av.RollupCalc{Operator: av.CalcOperatorCountAll},
	}}
	addAttributeViewKey(peer, peer.Views[0], relation, "")
	addAttributeViewKey(peer, peer.Views[0], rollup, relation.ID)
	peerData, err := json.Marshal(peer)
	if err != nil {
		t.Fatal(err)
	}
	dbs := map[string]string{view.ID: ast.NewNodeID(), peer.ID: ast.NewNodeID()}
	copies, mappings, err := remapImportedDatabases(map[string][]byte{view.ID: raw, peer.ID: peerData}, dbs, nil, &catalog, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = importGlobalAttributeCatalog(&catalog, "", dbs, mappings, nil); err != nil {
		t.Fatal(err)
	}
	copied, err := av.ParseAttributeViewData(dbs[view.ID], copies[view.ID])
	if err != nil {
		t.Fatal(err)
	}
	if err = sql.ProjectGlobalAttributes(copied, false, ""); err != nil {
		t.Fatal(err)
	}
	ids := mappings[view.ID]
	copiedPeer, err := av.ParseAttributeViewData(dbs[peer.ID], copies[peer.ID])
	if err != nil {
		t.Fatal(err)
	}
	importedRollup, err := copiedPeer.GetKey(mappings[peer.ID][rollup.ID])
	if err != nil || importedRollup.Rollup.KeyID != ids[template.ID] {
		t.Fatalf("cross-database rollup still points to the original template: %+v %v", importedRollup, err)
	}
	if ids[template.ID] == template.ID || ids[count.ID] == count.ID || ids[template.ID] == ids[alias.ID] {
		t.Fatalf("colliding original or imported columns: %v", ids)
	}
	for _, key := range []*av.Key{shared, alias, local} {
		got, err := copied.GetKey(ids[key.ID])
		if err != nil || !strings.Contains(got.Template, ids[count.ID]) || key.GlobalID != "" && got.GlobalID != ids[template.ID] {
			t.Fatalf("imported column %s: %+v %v", key.ID, got, err)
		}
	}
	if err = sql.ProjectGlobalAttributes(view, false, ""); err != nil {
		t.Fatal(err)
	}
	original, err := view.GetKey(template.ID)
	if err != nil || original.Template != template.Template {
		t.Fatal("import changed the original template", original, err)
	}
}

func TestGlobalAttributeDetachedOptionSurvivesRenameAndNameReuse(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	id := ast.NewNodeID()
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Status", Type: "select", Options: []apicontract.GlobalAttributeOption{{ID: id, Name: "Draft", Color: "1"}}}
	catalog.Fields = append(catalog.Fields, field)
	catalog, err = av.SaveGlobalAttributeCatalog("", catalog)
	if err != nil {
		t.Fatal(err)
	}
	fieldInCatalog := av.GlobalAttributeFieldByID(&catalog, field.ID)
	fieldInCatalog.Options[0].Name = "Ready"
	fieldInCatalog.Options[0].Color = "3"
	fieldInCatalog.Options = append(fieldInCatalog.Options, apicontract.GlobalAttributeOption{ID: ast.NewNodeID(), Name: "Draft"})
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	row := &av.Value{ID: ast.NewNodeID(), KeyID: field.ID, BlockID: ast.NewNodeID(), Type: av.KeyTypeSelect, MSelect: []*av.ValueSelect{{Content: "Draft", Color: "1"}}}
	f.attrView.KeyValues = append(f.attrView.KeyValues, &av.KeyValues{Key: &av.Key{ID: field.ID, GlobalID: field.ID, Type: av.KeyTypeSelect}, Values: []*av.Value{row}})
	legacy := &av.ViewFilter{Column: field.ID, Operator: av.FilterOperatorContains, Value: &av.Value{Type: av.KeyTypeSelect, MSelect: []*av.ValueSelect{{Content: "Draft"}}}}
	newFilter := &av.ViewFilter{Column: field.ID, Operator: av.FilterOperatorContains, Value: legacy.Value.Clone()}
	if err = identifyGlobalFilterOptions(f.attrView, []*av.ViewFilter{newFilter}); err != nil {
		t.Fatal(err)
	}
	group := &av.View{Filters: []*av.ViewFilter{{Combination: av.FilterCombinationAnd, Filters: []*av.ViewFilter{legacy, newFilter}}}}
	f.tableView.Groups = append(f.tableView.Groups, group)
	if err = sql.ProjectGlobalAttributes(f.attrView, true, ""); err != nil {
		t.Fatal(err)
	}
	if opt := row.MSelect[0]; opt.GlobalOptionID != id || opt.Content != "Ready" || opt.Color != "3" {
		t.Fatal(opt)
	}
	if !row.Filter(legacy, f.attrView, row.BlockID, nil, nil) || row.Filter(newFilter, f.attrView, row.BlockID, nil, nil) {
		t.Fatalf("renamed and reused names matched the wrong filters: old %+v, new %+v", legacy.Value.MSelect[0], newFilter.Value.MSelect[0])
	}
	fresh := &av.Value{Type: av.KeyTypeSelect, MSelect: []*av.ValueSelect{{Content: "Draft"}}}
	if err = av.ResolveGlobalOptions(fieldInCatalog, fresh, false); err != nil || fresh.MSelect[0].GlobalOptionID == id {
		t.Fatal(fresh, err)
	}
}

func TestGlobalAttributeRollupAndCSVUseBoundValue(t *testing.T) {
	box, doc, carrier, row := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	setupExportRelatedTest(t, box)
	Conf.Editor.Store(conf.NewEditor())
	Conf.Search.Store(conf.NewSearch())
	oldLang, oldLangs := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"key": "Key", "table": "Table", "select": "Select"}}
	t.Cleanup(func() { util.Lang, util.AttrViewLangs = oldLang, oldLangs })
	target := av.NewAttributeView(ast.NewNodeID())
	target.Name = "Export shared values"
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Weight", Type: "number"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	key := av.NewKey(field.ID, field.Name, "", av.KeyTypeNumber)
	key.GlobalID = field.ID
	target.KeyValues = append(target.KeyValues, &av.KeyValues{Key: key})
	target.GetBlockKeyValues().Values = append(target.GetBlockKeyValues().Values, &av.Value{ID: ast.NewNodeID(), KeyID: target.GetBlockKey().ID, BlockID: row, Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: doc, Content: "Doc"}})
	target.Views[0].Table.Columns = append(target.Views[0].Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: key.ID}})
	target.Views[0].ItemIDs = []string{row}
	if err = av.SaveAttributeView(target); err != nil {
		t.Fatal(err)
	}
	tree := treenode.NewTree(box, "/"+doc+".sy", "/Export", "Export")
	tree.Root.SetIALAttr(av.GlobalAttributeName(&field), `{"content":42,"isNotEmpty":true}`)
	n := &ast.Node{Type: ast.NodeAttributeView, ID: carrier, AttributeViewID: target.ID, AttributeViewType: string(av.LayoutTypeTable)}
	n.SetIALAttr("id", carrier)
	n.SetIALAttr(av.NodeAttrView, target.Views[0].ID)
	tree.Root.AppendChild(n)
	writeExportRelatedTestTree(t, tree)
	src := av.NewAttributeView(ast.NewNodeID())
	srcRow := ast.NewNodeID()
	rel := av.NewKey(ast.NewNodeID(), "Target", "", av.KeyTypeRelation)
	rel.Relation = &av.Relation{AvID: target.ID}
	roll := av.NewKey(ast.NewNodeID(), "Weight", "", av.KeyTypeRollup)
	roll.Rollup = &av.Rollup{RelationKeyID: rel.ID, KeyID: field.ID, Calc: &av.RollupCalc{Operator: av.CalcOperatorNone}}
	src.GetBlockKeyValues().Values = append(src.GetBlockKeyValues().Values, &av.Value{ID: ast.NewNodeID(), BlockID: srcRow, KeyID: src.GetBlockKey().ID, Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "Linked"}})
	src.KeyValues = append(src.KeyValues, &av.KeyValues{Key: rel, Values: []*av.Value{{ID: ast.NewNodeID(), KeyID: rel.ID, BlockID: srcRow, Type: av.KeyTypeRelation, Relation: &av.ValueRelation{BlockIDs: []string{row}}}}}, &av.KeyValues{Key: roll})
	for _, key := range []*av.Key{rel, roll} {
		src.Views[0].Table.Columns = append(src.Views[0].Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: key.ID}})
	}
	src.Views[0].ItemIDs = []string{srcRow}
	view := sql.RenderView(src, src.Views[0], "", false).(av.Collection)
	value := view.GetValue(srcRow, roll.ID)
	if value == nil || value.Rollup == nil || len(value.Rollup.Contents) != 1 || value.Rollup.Contents[0].Number == nil || value.Rollup.Contents[0].Number.Content != 42 {
		t.Fatalf("unexpected rollup %+v", value)
	}
	// 历史与发布预览不得通过关联汇总读取当前块中的值。
	for _, historical := range []bool{true, false} {
		copy, err := cloneAttributeViewForFieldMutation(src)
		if err != nil {
			t.Fatal(err)
		}
		context := sql.NewAttributeViewRenderContext()
		if historical {
			context.HistoricalAttributeViewID = copy.ID
		}
		preview := sql.RenderViewWithContext(copy, copy.Views[0], "", false, context).(av.Collection).GetValue(srcRow, roll.ID)
		if preview != nil && preview.Rollup != nil {
			for _, value := range preview.Rollup.Contents {
				if value != nil && value.Number != nil && value.Number.Content == 42 {
					t.Fatal("preview read live block through rollup")
				}
			}
		}
	}
	zipURL, err := ExportAv2CSV(target.ID, carrier)
	if err != nil {
		t.Fatal(err)
	}
	path, err := url.PathUnescape(strings.TrimPrefix(zipURL, "/"))
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.OpenReader(filepath.Join(util.TempDir, filepath.FromSlash(path)))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	for _, f := range archive.File {
		if !strings.HasSuffix(f.Name, ".csv") {
			continue
		}
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(r)
		r.Close()
		if err != nil || !strings.Contains(string(data), "42") {
			t.Fatalf("CSV %s %v", data, err)
		}
		return
	}
	t.Fatal("missing CSV")
}

func TestGlobalAttributeProjectionAcrossQueryBatches(t *testing.T) {
	f := setupDatabaseBlockTransactionTest(t, true)
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Size", Type: "number"}
	catalog, err := av.ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	catalog.Fields = append(catalog.Fields, field)
	if _, err = av.SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
	key := &av.KeyValues{Key: &av.Key{ID: field.ID, GlobalID: field.ID, Type: av.KeyTypeNumber}}
	view := av.NewAttributeView(ast.NewNodeID())
	view.KeyValues = append(view.KeyValues, key)
	rows := view.GetBlockKeyValues()
	const count = 1001
	for i := range count {
		id, row := ast.NewNodeID(), ast.NewNodeID()
		n := treenode.NewParagraph(id)
		value := av.Value{Type: av.KeyTypeNumber, Number: &av.ValueNumber{Content: float64(i), IsNotEmpty: true}}
		raw, err := av.EncodeGlobalAttribute(&field, &value)
		if err != nil {
			t.Fatal(err)
		}
		n.SetIALAttr(av.GlobalAttributeName(&field), raw)
		f.tree.Root.AppendChild(n)
		rows.Values = append(rows.Values, &av.Value{ID: ast.NewNodeID(), BlockID: row, KeyID: rows.Key.ID, Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: id}})
	}
	if _, err = filesys.WriteTree(f.tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(f.tree)
	if err = sql.ProjectGlobalAttributes(view, true, ""); err != nil {
		t.Fatal(err)
	}
	if len(key.Values) != count {
		t.Fatal(len(key.Values))
	}
	expected := map[string]float64{}
	for i, row := range rows.Values {
		expected[row.BlockID] = float64(i)
	}
	for _, v := range key.Values {
		if v.Number == nil || v.Number.Content != expected[v.BlockID] {
			t.Fatal(v)
		}
	}
}
