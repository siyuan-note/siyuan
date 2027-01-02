// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestDatabaseBindings(t *testing.T) {
	db := databaseItemsTestView(t)
	previous := util.BlockTreeDBPath
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.BlockTreeDBPath = previous
		if previous != "" {
			treenode.InitBlockTree(false)
		}
	})
	block, item, detached, missing, stale := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	tree := treenode.NewTree(ast.NewNodeID(), "/"+block+".sy", "/title", "title")
	treenode.UpsertBlockTree(tree)
	primary := db.GetBlockKeyValues()
	for row, id := range map[string]string{item: block, detached: "", stale: missing} {
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: row, Type: av.KeyTypeBlock, IsDetached: id == "", Block: &av.ValueBlock{ID: id, Content: "private title"}})
	}
	db.Views[0].ItemIDs = []string{detached}
	db.Views[0].Filters = []*av.ViewFilter{{Column: primary.Key.ID, Operator: av.FilterOperatorIsEmpty}}
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	validator, err := CompileToolValidator(DatabaseTool)
	if err != nil {
		t.Fatal(err)
	}
	if effects, ok := DatabaseTool.EffectsFor("bindings"); !ok || effects != (ToolEffects{LocalRead: true}) {
		t.Fatal(effects)
	}
	check := func(key string, ids []any, want []databaseBinding) {
		t.Helper()
		args := map[string]any{"action": "bindings", "id": db.ID, key: ids}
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
		var out struct {
			Data struct{ Bindings []databaseBinding }
		}
		if err != nil || string(raw) != result.Content[0].Text || strings.Contains(string(raw), "private title") || json.Unmarshal(raw, &out) != nil || !slices.Equal(out.Data.Bindings, want) {
			t.Fatalf("bindings: %s, want %+v", raw, want)
		}
	}
	bound := databaseBinding{InputID: item, Status: "bound", ItemID: item, BlockID: block}
	check("itemIDs", []any{detached, item, missing, stale, item}, []databaseBinding{
		{InputID: detached, Status: "detached", ItemID: detached}, bound, {InputID: missing, Status: "unresolved"}, {InputID: stale, Status: "unresolved"}, bound,
	})
	bound.InputID = block
	check("blockIDs", []any{block, missing, detached}, []databaseBinding{bound, {InputID: missing, Status: "unresolved"}, {InputID: detached, Status: "unresolved"}})
	for _, args := range []map[string]any{
		{}, {"itemIDs": []any{}}, {"itemIDs": []any{item, 1}}, {"itemIDs": []any{item}, "blockIDs": []any{block}}, {"blockIDs": []any{"bad"}}, {"blockIDs": make([]string, 101)},
	} {
		args["action"], args["id"] = "bindings", db.ID
		if result, err := databaseHandler(args); err != nil || !result.IsError {
			t.Fatalf("invalid batch accepted: %+v", args)
		}
	}
}

func TestDatabaseItemAddRejectsMissingGroup(t *testing.T) {
	view := databaseItemsTestView(t)
	missing := ast.NewNodeID()
	for _, ignoreDefaultFill := range []bool{false, true} {
		result, err := databaseHandler(map[string]any{"action": "item_add", "id": view.ID, "detached": true, "content": "Row",
			"groupID": missing, "ignoreDefaultFill": ignoreDefaultFill})
		if err != nil || !result.IsError || !strings.Contains(result.Content[0].Text, "attribute view group ["+missing+"] not found") {
			t.Errorf("ignoreDefaultFill=%v: %+v, %v", ignoreDefaultFill, result, err)
		}
	}
	stored, err := av.ParseAttributeView(view.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.KeyValues[0].Values) != 0 {
		t.Fatalf("rejected row was stored: %+v", stored.KeyValues[0].Values)
	}
}
