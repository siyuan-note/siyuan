// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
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
