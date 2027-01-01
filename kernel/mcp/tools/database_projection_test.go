// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
)

func TestDatabaseRenderProjection(t *testing.T) {
	db := databaseItemsTestView(t)
	primary := db.KeyValues[0].Key.ID
	table := db.Views[0].Table
	for _, kv := range db.KeyValues {
		table.Columns = append(table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: kv.Key.ID}})
	}
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	items := []any{}
	for _, name := range []string{"First", "Second", "Third"} {
		text := "match-only-in-text"
		if name == "Third" {
			text = "excluded"
		}
		items = append(items, map[string]any{"detached": true, "content": name, "values": []any{
			map[string]any{"keyID": "text", "value": map[string]any{"text": map[string]any{"content": text}}},
		}})
	}
	added, err := databaseHandler(map[string]any{"action": "items_add", "id": db.ID, "items": items})
	if err != nil || added.IsError {
		t.Fatalf("add: %+v %v", added, err)
	}
	validator, err := CompileToolValidator(DatabaseTool)
	if err != nil {
		t.Fatal(err)
	}
	type output struct {
		Data struct {
			Page, PageSize int
			View           struct {
				RowCount int
				Rows     []databaseProjectedRow
				Columns  []struct{ ID string }
			}
		}
	}
	render := func(args map[string]any) (output, string) {
		t.Helper()
		args["action"], args["id"], args["viewID"] = "render", db.ID, db.Views[0].ID
		args["query"], args["page"], args["pageSize"] = "match-only-in-text", float64(2), float64(1)
		if err := validator.ValidateInput(args); err != nil {
			t.Fatal(err)
		}
		result, err := databaseHandler(args)
		if err != nil || result.IsError {
			t.Fatalf("render: %+v %v", result, err)
		}
		if err = validator.ValidateOutput(result); err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(result.StructuredContent)
		if err != nil || !result.StructuredContentSet || string(raw) != result.Content[0].Text {
			t.Fatalf("inconsistent output: %s, %v", raw, err)
		}
		var out output
		if err = json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		if out.Data.Page != 2 || out.Data.PageSize != 1 || out.Data.View.RowCount != 2 || len(out.Data.View.Rows) != 1 {
			t.Fatalf("unexpected page: %s", raw)
		}
		return out, string(raw)
	}
	full, original := render(map[string]any{})
	compact, raw := render(map[string]any{"keyIDs": []any{primary}, "includeColumns": false})
	t.Logf("full %d bytes, compact %d bytes", len(original), len(raw))
	row := compact.Data.View.Rows[0]
	if len(full.Data.View.Columns) != 4 || len(full.Data.View.Rows[0].Cells) != 4 || !strings.Contains(original, "customColors") ||
		row.ID == "" || row.ID != full.Data.View.Rows[0].ID || len(row.Cells) != 1 || strings.Contains(raw, "columns") || strings.Contains(raw, "customColors") ||
		strings.Contains(raw, "match-only-in-text") || len(raw) >= len(original) {
		t.Fatalf("projection: %s, original: %s", raw, original)
	}
	value := row.Cells[0].Value
	if value.KeyID != primary || !value.IsDetached || value.Block == nil || value.Block.Content == "" || value.Block.ID != "" {
		t.Fatalf("primary: %s", raw)
	}
	selected, raw := render(map[string]any{"keyIDs": []any{"text"}})
	if len(selected.Data.View.Columns) != 1 || selected.Data.View.Columns[0].ID != "text" ||
		len(selected.Data.View.Rows[0].Cells) != 1 || selected.Data.View.Rows[0].Cells[0].Value.KeyID != "text" {
		t.Fatalf("selection: %s", raw)
	}
	all, raw := render(map[string]any{"includeColumns": false})
	if len(all.Data.View.Rows[0].Cells) != 4 || strings.Contains(raw, "columns") {
		t.Fatalf("all: %s", raw)
	}
	for _, args := range []map[string]any{
		{"keyIDs": []any{}}, {"keyIDs": []any{primary, primary}}, {"keyIDs": []any{primary, 12}},
		{"keyIDs": []any{"missing"}}, {"keyIDs": []any{" "}}, {"includeColumns": "false"},
	} {
		args["id"] = db.ID
		if result, err := databaseRender(args); err != nil || !result.IsError {
			t.Fatalf("invalid projection accepted: %+v, %v", args, err)
		}
	}
}

func TestDatabaseProjectGroupedCards(t *testing.T) {
	key := &av.BaseInstanceField{ID: "primary", Name: "Name", Type: av.KeyTypeBlock}
	other := &av.BaseInstanceField{ID: "other", Name: "Name", Type: av.KeyTypeText}
	fields := []*av.KanbanField{{BaseInstanceField: key}, {BaseInstanceField: other}}
	value := &av.Value{KeyID: key.ID, BlockID: "row", Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: "bound", Content: "Title"}}
	group := &av.Kanban{BaseInstance: &av.BaseInstance{ID: "group"}, Fields: fields, CardCount: 5, Cards: []*av.KanbanCard{
		{ID: "row", Values: []*av.KanbanFieldValue{{BaseValue: &av.BaseValue{Value: value}}, {BaseValue: &av.BaseValue{Value: &av.Value{KeyID: other.ID}}}}},
	}}
	view := &av.Kanban{BaseInstance: &av.BaseInstance{ID: "kanban", Groups: []av.Viewable{group}}, Fields: fields}
	projection := databaseProjection{keys: map[string]bool{key.ID: true}}
	result, err := projection.project(view)
	if err != nil || len(result.Groups) != 1 {
		t.Fatalf("project: %+v, %v", result, err)
	}
	g := result.Groups[0]
	if g.ID != "group" || g.RowCount != 5 || len(g.Columns) != 0 || len(g.Rows) != 1 || g.Rows[0].ID != "row" || len(g.Rows[0].Cells) != 1 ||
		g.Rows[0].Cells[0].Value.Block.ID != "bound" || g.Rows[0].Cells[0].Value.IsDetached || len(group.Cards[0].Values) != 2 {
		t.Fatalf("invalid group: %+v", g)
	}
}

func TestDatabaseProjectionPreservesNestedPage(t *testing.T) {
	table := &av.Table{
		BaseInstance: &av.BaseInstance{ID: "list"},
		Nested:       &av.NestedResult{Page: 2, RootCount: 7},
		Rows:         []*av.TableRow{{ID: "child", Hierarchy: &av.ItemHierarchy{ParentID: "parent", Depth: 1}}},
	}
	projection, err := parseDatabaseProjection(map[string]any{"includeColumns": false})
	if err != nil {
		t.Fatal(err)
	}
	view, err := projection.project(&av.List{Table: table})
	if err != nil || view.Nested != table.Nested || len(view.Rows) != 1 || view.Rows[0].Hierarchy != table.Rows[0].Hierarchy {
		t.Fatalf("missing nested row context: %+v, %v", view, err)
	}
}

func TestDatabaseRowsByItemID(t *testing.T) {
	db := databaseItemsTestView(t)
	view := db.Views[0]
	for _, kv := range db.KeyValues {
		view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: kv.Key.ID}})
	}
	primary := db.GetBlockKeyValues()
	a, b, missing := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	for id, status := range map[string]string{a: "excluded", b: "done"} {
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: id, Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "same title"}})
		db.KeyValues[2].Values = append(db.KeyValues[2].Values, &av.Value{ID: ast.NewNodeID(), KeyID: "text", BlockID: id, Type: av.KeyTypeText, Text: &av.ValueText{Content: status}})
	}
	view.ItemIDs = []string{a, b}
	view.Filters = []*av.ViewFilter{{Column: "text", Operator: av.FilterOperatorIsEmpty}}
	view.PageSize = 1
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	path := av.GetAttributeViewDataPath(db.ID)
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	validator, err := CompileToolValidator(DatabaseTool)
	if err != nil {
		t.Fatal(err)
	}
	if effect, ok := DatabaseTool.EffectsFor("rows"); !ok || effect != (ToolEffects{LocalRead: true}) {
		t.Fatal(effect)
	}
	type output struct {
		Data struct {
			ViewID string
			View   struct {
				Rows     []databaseProjectedRow
				RowCount int
				Columns  []struct{ ID string }
			}
			UnresolvedItemIDs []string
		}
	}
	read := func(args map[string]any) (output, string) {
		t.Helper()
		args["action"], args["id"] = "rows", db.ID
		if err := validator.ValidateInput(args); err != nil {
			t.Fatal(err)
		}
		result, err := databaseHandler(args)
		if err != nil || result.IsError {
			t.Fatalf("%+v %v", result, err)
		}
		if err := validator.ValidateOutput(result); err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(result.StructuredContent)
		var out output
		if err != nil || string(raw) != result.Content[0].Text || json.Unmarshal(raw, &out) != nil || out.Data.ViewID != view.ID || out.Data.View.Rows == nil || len(out.Data.View.Rows) != out.Data.View.RowCount || out.Data.UnresolvedItemIDs == nil {
			t.Fatalf("rows: %s", raw)
		}
		return out, string(raw)
	}
	selected, raw := read(map[string]any{"viewID": view.ID, "itemIDs": []any{missing, b}, "keyIDs": []any{"text"}, "includeColumns": false})
	if !slices.Equal(selected.Data.UnresolvedItemIDs, []string{missing}) || selected.Data.View.RowCount != 1 || strings.Contains(raw, "same title") || strings.Contains(raw, "excluded") || strings.Contains(raw, a) || strings.Contains(raw, "columns") {
		t.Fatal(raw)
	}
	row := selected.Data.View.Rows[0]
	if row.ID != b || len(row.Cells) != 1 || row.Cells[0].Value.KeyID != "text" || row.Cells[0].Value.Type != av.KeyTypeText || row.Cells[0].Value.Text.Content != "done" {
		t.Fatal(raw)
	}
	all, raw := read(map[string]any{"itemIDs": []any{b, a, b}})
	rows := all.Data.View.Rows
	if len(rows) != 3 || rows[0].ID != b || rows[1].ID != a || rows[2].ID != b || len(rows[0].Cells) != 4 || len(all.Data.View.Columns) != 4 || len(all.Data.UnresolvedItemIDs) != 0 {
		t.Fatal(raw)
	}
	empty, raw := read(map[string]any{"itemIDs": []any{missing}, "keyIDs": []any{"text"}})
	if empty.Data.View.RowCount != 0 || len(empty.Data.View.Columns) != 1 || !slices.Equal(empty.Data.UnresolvedItemIDs, []string{missing}) {
		t.Fatal(raw)
	}
	for _, args := range []map[string]any{
		{}, {"itemIDs": []any{}}, {"blockIDs": []any{a}}, {"itemIDs": []any{a}, "viewID": missing}, {"itemIDs": []any{b}, "keyIDs": []any{"unknown"}}, {"itemIDs": []any{a}, "includeColumns": "false"},
	} {
		args["action"], args["id"] = "rows", db.ID
		if result, err := databaseHandler(args); err != nil || !result.IsError {
			t.Fatalf("accepted %+v", args)
		}
	}
	after, err := os.ReadFile(path)
	if err != nil || string(before) != string(after) {
		t.Fatal("rows changed database storage", err)
	}
}
