// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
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
	alsoBound := row
	alsoBound.ID, alsoBound.BlockID = ast.NewNodeID(), ast.NewNodeID()
	other.GetBlockKeyValues().Values = append(other.GetBlockKeyValues().Values, &alsoBound)
	if err = projectGlobalAttributes(other, true, ""); err != nil {
		t.Fatal(err)
	}
	if err = projectGlobalAttributes(other, true, ""); err != nil || len(shared.Values) != 2 || shared.GetValue(alsoBound.BlockID) == nil {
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
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec("create table blocks(id text, updated text); create table attributes(block_id text, type text, name text, value text); insert into blocks values ('match','1'),('malformed','2'),('empty','3')")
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
	for op, want := range map[string]string{"eq": "match", "between": "match", "empty": "empty"} {
		statement, err := globalAttributeSearchSQL(`{"filters":[{"field":"`+field.ID+`","operator":"`+op+`","value":"0","end":"1"}]}`, c)
		if err != nil {
			t.Fatal(err)
		}
		var id, updated string
		if err = db.QueryRow(statement).Scan(&id, &updated); err != nil || id != want {
			t.Fatal(op, id, err)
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
