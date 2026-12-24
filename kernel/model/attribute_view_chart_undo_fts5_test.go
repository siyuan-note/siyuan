// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"testing"

	"github.com/siyuan-note/siyuan/kernel/av"
)

func TestAttributeViewChartDocumentUndo(t *testing.T) {
	fixture, db, _, _ := setupAttributeViewItemsTest(t, false)
	view := db.Views[0]
	view.LayoutType = av.LayoutTypeChart
	view.Chart = newAttributeViewChartSettings(db)
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	original := *view.Chart
	after := original
	after.Type = "pie"
	op := func(s av.ChartSettings) *Operation {
		return &Operation{Action: "setAttrViewChart", AvID: db.ID, BlockID: fixture.sourceID, ViewID: view.ID, Data: s}
	}
	GlobalUndoLog.Clear(fixture.sourceID)
	t.Cleanup(func() { GlobalUndoLog.Clear(fixture.sourceID) })
	tx := &Transaction{DoOperations: []*Operation{op(after)}, UndoOperations: []*Operation{op(original)}}
	tx.MarkFromAPI()
	if err := PerformTxSync(tx); err != nil {
		t.Fatal(err)
	}
	check := func(want av.ChartSettings) {
		t.Helper()
		current, err := av.ParseAttributeView(db.ID)
		if err != nil || *current.GetView(view.ID).Chart != want {
			t.Fatalf("expected chart settings %+v: %v", want, err)
		}
	}
	check(after)
	entry := GlobalUndoLog.Undo(fixture.sourceID)
	if entry == nil {
		t.Fatal("chart settings change is missing from the document undo history")
	}
	undo := &Transaction{DoOperations: entry.UndoOperationsForReplay()}
	undo.MarkReplay()
	if err := PerformTxSync(undo); err != nil {
		t.Fatal(err)
	}
	GlobalUndoLog.UndoCommit(entry, fixture.sourceID)
	check(original)
	entry = GlobalUndoLog.Redo(fixture.sourceID)
	if entry == nil {
		t.Fatal("chart settings change cannot be redone")
	}
	redo := &Transaction{DoOperations: entry.DoOperationsForReplay()}
	redo.MarkReplay()
	if err := PerformTxSync(redo); err != nil {
		t.Fatal(err)
	}
	GlobalUndoLog.RedoCommit(entry, fixture.sourceID)
	check(after)
	invalid := original
	invalid.Type = "unknown"
	rejected := &Transaction{DoOperations: []*Operation{op(original), op(invalid)}}
	rejected.MarkFromAPI()
	if err := PerformTxSync(rejected); err == nil {
		t.Fatal("invalid second chart operation committed")
	}
	check(after)
}
