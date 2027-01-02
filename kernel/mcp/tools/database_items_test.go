// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func databaseItemsTestView(t *testing.T) *av.AttributeView {
	t.Helper()
	databaseKeyTestWorkspace(t)
	view := &av.AttributeView{ID: ast.NewNodeID(), Spec: av.PlainTextSpec,
		KeyValues: []*av.KeyValues{{Key: &av.Key{ID: ast.NewNodeID(), Name: "Name", Type: av.KeyTypeBlock}}},
		Views:     []*av.View{{ID: ast.NewNodeID(), Name: "Table", LayoutType: av.LayoutTypeTable, Table: av.NewLayoutTable()}},
	}
	view.KeyValues = append(view.KeyValues,
		&av.KeyValues{Key: &av.Key{ID: "number", Name: "Number", Type: av.KeyTypeNumber}},
		&av.KeyValues{Key: &av.Key{ID: "text", Name: "Text", Type: av.KeyTypeText}},
		&av.KeyValues{Key: &av.Key{ID: "check", Name: "Check", Type: av.KeyTypeCheckbox}})
	if err := av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	return view
}

func TestDatabaseCellValueRejectsSilentNoops(t *testing.T) {
	view := databaseItemsTestView(t)
	for _, raw := range []string{
		`{"content":12}`, `{"number":{"content":12}}`, `{"text":{"content":"wrong type"}}`,
		`{"number":{"content":12,"isNotEmpty":true,"typo":1}}`, `{"number":null}`,
	} {
		var value map[string]any
		_ = json.Unmarshal([]byte(raw), &value)
		if err := validateDatabaseCellValue(view, "number", value); err == nil {
			t.Fatalf("invalid number payload accepted: %s", raw)
		}
	}
	for _, raw := range []string{`{"number":{"content":0,"isNotEmpty":true}}`, `{"number":{"isNotEmpty":false}}`} {
		var value map[string]any
		_ = json.Unmarshal([]byte(raw), &value)
		if err := validateDatabaseCellValue(view, "number", value); err != nil {
			t.Fatal(err)
		}
	}
	view.KeyValues = append(view.KeyValues, &av.KeyValues{Key: &av.Key{ID: "select", Type: av.KeyTypeMSelect}})
	for _, raw := range []string{`{"mSelect":[null]}`, `{"mSelect":[{"content":"Todo"}],"text":{"content":"unrelated"}}`} {
		var value map[string]any
		_ = json.Unmarshal([]byte(raw), &value)
		if err := validateDatabaseCellValue(view, "select", value); err == nil {
			t.Fatalf("invalid select payload accepted: %s", raw)
		}
	}
}

func TestDatabaseItemsWriteAndReadback(t *testing.T) {
	view := databaseItemsTestView(t)
	var args map[string]any
	if err := json.Unmarshal([]byte(`{"action":"items_add","items":[{"detached":true,"content":"One","values":[{"keyID":"number","value":{"number":{"content":0,"isNotEmpty":true}}}]},{"detached":true,"content":"Two","values":[{"keyID":"check","value":{"checkbox":{"checked":false}}}]}]}`), &args); err != nil {
		t.Fatal(err)
	}
	args["id"] = view.ID
	validator, err := CompileToolValidator(DatabaseTool)
	if err != nil {
		t.Fatal(err)
	}
	if err = validator.ValidateInput(args); err != nil {
		t.Fatal(err)
	}
	result, err := databaseHandler(args)
	if err != nil || result.IsError {
		t.Fatalf("batch add: %+v %v", result, err)
	}
	var output struct {
		Data struct {
			ItemIDs []string `json:"itemIDs"`
		} `json:"data"`
	}
	if err = json.Unmarshal([]byte(result.Content[0].Text), &output); err != nil || len(output.Data.ItemIDs) != 2 {
		t.Fatalf("missing row identities: %+v %v", result, err)
	}
	stored, err := av.ParseAttributeView(view.ID)
	if err != nil {
		t.Fatal(err)
	}
	value := stored.GetValue("number", output.Data.ItemIDs[0])
	if value == nil || value.Number == nil || !value.Number.IsNotEmpty || value.Number.Content != 0 {
		t.Fatalf("zero was lost: %+v", value)
	}
	updates := []any{
		map[string]any{"itemID": output.Data.ItemIDs[0], "keyID": "text", "value": map[string]any{"text": map[string]any{"content": "Updated"}}},
		map[string]any{"itemID": output.Data.ItemIDs[1], "keyID": "check", "value": map[string]any{"checkbox": map[string]any{"checked": true}}},
	}
	result, err = databaseHandler(map[string]any{"action": "items_update", "id": view.ID, "updates": updates})
	if err != nil || result.IsError {
		t.Fatalf("batch update: %+v %v", result, err)
	}
	stored, _ = av.ParseAttributeView(view.ID)
	if stored.GetValue("text", output.Data.ItemIDs[0]).Text.Content != "Updated" || !stored.GetValue("check", output.Data.ItemIDs[1]).Checkbox.Checked {
		t.Fatal("batch cells were not persisted")
	}
	path := filepath.Join(util.DataDir, "storage", "av", view.ID+".json")
	before, _ := os.ReadFile(path)
	updates[0].(map[string]any)["value"] = map[string]any{"text": map[string]any{"content": "Must not be saved"}}
	updates = append(updates, map[string]any{"itemID": output.Data.ItemIDs[1], "keyID": "number", "value": map[string]any{"content": 12}})
	result, err = databaseHandler(map[string]any{"action": "items_update", "id": view.ID, "updates": updates})
	if err != nil || !result.IsError {
		t.Fatalf("invalid batch accepted: %+v %v", result, err)
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Fatal("rejected batch changed persisted data")
	}
}

func TestDatabaseBatchLimitsAndDuplicates(t *testing.T) {
	view := databaseItemsTestView(t)
	for _, args := range []map[string]any{
		{"action": "items_add", "items": []any{}},
		{"action": "items_add", "items": make([]any, 101)},
		{"action": "items_update", "updates": make([]any, 1001)},
		{"action": "items_add", "items": []any{map[string]any{"detached": true, "values": []any{
			map[string]any{"keyID": "text", "value": map[string]any{"text": map[string]any{"content": "one"}}},
			map[string]any{"keyID": "text", "value": map[string]any{"text": map[string]any{"content": "two"}}},
		}}}},
	} {
		if _, _, err := databaseItemsOperations(view, args); err == nil {
			t.Fatalf("invalid batch accepted: %+v", args)
		}
	}
}

func TestDatabaseSubItemsLifecycle(t *testing.T) {
	view := databaseItemsTestView(t)
	viewID := view.Views[0].ID
	call := func(action string, args map[string]any, wantError bool) any {
		t.Helper()
		args["action"], args["id"] = action, view.ID
		result, err := databaseHandler(args)
		if err != nil || result.IsError != wantError {
			t.Fatalf("%s: result=%+v, err=%v", action, result, err)
		}
		return result.StructuredContent
	}
	call("sub_items_set", map[string]any{"subItemsEnabled": true, "viewID": viewID}, false)
	add := func(parentID string) string {
		t.Helper()
		call("item_add", map[string]any{"detached": true, "parentItemID": parentID}, false)
		stored, err := av.ParseAttributeView(view.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, cell := range stored.KeyValues[0].Values {
			if cell.BlockID != parentID {
				return cell.BlockID
			}
		}
		t.Fatal("missing database item")
		return ""
	}
	parent := add("")
	child := add(parent)
	checkParent := func(want string) {
		t.Helper()
		stored, err := av.ParseAttributeView(view.ID)
		if err != nil {
			t.Fatal(err)
		}
		hierarchy, err := stored.BuildSubItemsIndex()
		if err != nil || hierarchy.Parents[child] != want {
			t.Fatalf("hierarchy = %+v, err = %v, want parent %q", hierarchy, err, want)
		}
	}
	checkParent(parent)
	missing := ast.NewNodeID()
	for _, args := range []map[string]any{
		{"action": "items_reparent", "itemIDs": []any{missing}, "parentItemID": parent},
		{"action": "items_reparent", "itemIDs": []any{child}, "parentItemID": missing},
		{"action": "item_add", "detached": true, "parentItemID": missing},
	} {
		args["id"] = view.ID
		result, err := databaseHandler(args)
		if err != nil || !result.IsError || !strings.Contains(result.Content[0].Text, missing) {
			t.Fatalf("missing row in %v: %+v, %v", args, result, err)
		}
		checkParent(parent)
	}
	result, err := databaseRender(map[string]any{"id": view.ID, "viewID": viewID, "nested": map[string]any{"expandedIDs": []string{parent}}})
	if err != nil || result.IsError {
		t.Fatalf("nested render: %+v, %v", result, err)
	}
	raw, err := json.Marshal(result.StructuredContent)
	if err != nil {
		t.Fatal(err)
	}
	var rendered struct {
		Data struct {
			View struct {
				Rows []struct {
					ID        string
					Hierarchy *av.ItemHierarchy
				}
			}
		}
	}
	if err = json.Unmarshal(raw, &rendered); err != nil {
		t.Fatal(err)
	}
	rows := rendered.Data.View.Rows
	if len(rows) != 2 || rows[1].ID != child || rows[1].Hierarchy == nil || rows[1].Hierarchy.ParentID != parent {
		t.Fatalf("unexpected nested rows: %s", raw)
	}
	call("items_reparent", map[string]any{"itemIDs": []any{parent}, "parentItemID": child}, true)
	checkParent(parent)
	call("items_reparent", map[string]any{"itemIDs": []any{child}, "parentItemID": ""}, false)
	checkParent("")
}

func TestDatabaseItemRemoveCountsExistingRows(t *testing.T) {
	previousHistoryDir := util.HistoryDir
	t.Cleanup(func() { util.HistoryDir = previousHistoryDir })
	view := databaseItemsTestView(t)
	missing, other := ast.NewNodeID(), ast.NewNodeID()
	rows := []string{ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()}
	for _, id := range rows {
		view.KeyValues[0].Values = append(view.KeyValues[0].Values, &av.Value{ID: ast.NewNodeID(), KeyID: view.KeyValues[0].Key.ID, BlockID: id,
			Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "Row"}})
	}
	if err := av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		itemIDs, unresolved, left []string
		removed                   int
	}{
		{[]string{missing, missing}, []string{missing}, rows, 0},
		{[]string{rows[0], missing, rows[0], other, missing}, []string{missing, other}, rows[1:], 1},
		{[]string{rows[0]}, []string{rows[0]}, rows[1:], 0},
		{rows[1:], []string{}, []string{}, 2},
	} {
		util.HistoryDir = t.TempDir()
		result, err := databaseHandler(map[string]any{"action": "item_remove", "id": view.ID, "itemIDs": test.itemIDs})
		if err != nil || result.IsError {
			t.Fatalf("remove %v: %+v, %v", test.itemIDs, result, err)
		}
		var output struct {
			Data struct {
				ItemIDs           []string `json:"itemIDs"`
				RemovedCount      int      `json:"removedCount"`
				UnresolvedItemIDs []string `json:"unresolvedItemIDs"`
			} `json:"data"`
		}
		if err = json.Unmarshal([]byte(result.Content[0].Text), &output); err != nil {
			t.Fatal(err)
		}
		if output.Data.RemovedCount != test.removed || !slices.Equal(output.Data.ItemIDs, test.itemIDs) ||
			output.Data.UnresolvedItemIDs == nil || !slices.Equal(output.Data.UnresolvedItemIDs, test.unresolved) {
			t.Errorf("remove %v returned %s", test.itemIDs, result.Content[0].Text)
		}
		stored, err := av.ParseAttributeView(view.ID)
		if err != nil {
			t.Fatal(err)
		}
		if test.removed == 0 {
			if entries, readErr := os.ReadDir(util.HistoryDir); readErr != nil || len(entries) != 0 {
				t.Fatalf("unexpected history for missing rows: %v, %v", entries, readErr)
			}
		}
		left := []string{}
		for _, value := range stored.KeyValues[0].Values {
			left = append(left, value.BlockID)
		}
		if !slices.Equal(left, test.left) {
			t.Errorf("rows left after removing %v: %v, want %v", test.itemIDs, left, test.left)
		}
	}
}
