// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"bytes"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/spf13/cobra"
)

func TestWriteRenderedDatabaseView(t *testing.T) {
	stateKey := &av.Key{ID: "20260806000000-state01", Name: "State", Type: av.KeyTypeSelect}
	hiddenKey := &av.Key{ID: "20260806000000-hidden1", Name: "Hidden", Type: av.KeyTypeText}
	attrView := &av.AttributeView{
		KeyValues: []*av.KeyValues{{Key: stateKey}, {Key: hiddenKey}},
	}
	table := &av.Table{
		BaseInstance: &av.BaseInstance{ID: "20260806000000-view001", Name: "Table"},
		Columns: []*av.TableColumn{
			{BaseInstanceField: &av.BaseInstanceField{ID: stateKey.ID, Name: stateKey.Name, Type: stateKey.Type}},
			{BaseInstanceField: &av.BaseInstanceField{ID: hiddenKey.ID, Name: hiddenKey.Name, Type: hiddenKey.Type, Hidden: true}},
		},
		Rows: []*av.TableRow{{
			ID: "20260806000000-item001",
			Cells: []*av.TableCell{
				{BaseValue: &av.BaseValue{ValueType: av.KeyTypeSelect, Value: &av.Value{
					KeyID: stateKey.ID, BlockID: "20260806000000-item001", Type: av.KeyTypeSelect,
					MSelect: []*av.ValueSelect{{Content: "Todo", Color: "1"}},
				}}},
				{BaseValue: &av.BaseValue{ValueType: av.KeyTypeText, Value: &av.Value{
					KeyID: hiddenKey.ID, BlockID: "20260806000000-item001", Type: av.KeyTypeText,
					Text: &av.ValueText{Content: "secret"},
				}}},
			},
		}},
	}

	var output bytes.Buffer
	if count := writeRenderedView(&output, attrView, table, false); count != 1 {
		t.Fatalf("unexpected rendered item count: %d", count)
	}
	result := output.String()
	if !strings.Contains(result, "ITEM_ID") || !strings.Contains(result, stateKey.Name) ||
		!strings.Contains(result, "20260806000000-item001") || !strings.Contains(result, "Todo") {
		t.Fatalf("unexpected rendered database output: %q", result)
	}
	if strings.Contains(result, hiddenKey.Name) || strings.Contains(result, "secret") {
		t.Fatalf("hidden field leaked into rendered database output: %q", result)
	}
}

func TestWriteGroupedDatabaseView(t *testing.T) {
	key := &av.Key{ID: "20260806000000-key0001", Name: "Name", Type: av.KeyTypeText}
	attrView := &av.AttributeView{KeyValues: []*av.KeyValues{{Key: key}}}
	group := &av.Table{
		BaseInstance: &av.BaseInstance{ID: "20260806000000-group01", Name: "Todo"},
		Columns:      []*av.TableColumn{{BaseInstanceField: &av.BaseInstanceField{ID: key.ID, Name: key.Name, Type: key.Type}}},
		Rows: []*av.TableRow{{
			ID: "20260806000000-item001",
			Cells: []*av.TableCell{{BaseValue: &av.BaseValue{ValueType: av.KeyTypeText, Value: &av.Value{
				KeyID: key.ID, BlockID: "20260806000000-item001", Type: av.KeyTypeText, Text: &av.ValueText{Content: "Task"},
			}}}},
		}},
	}
	root := &av.Table{BaseInstance: &av.BaseInstance{
		ID: "20260806000000-view001", Name: "Table", Groups: []av.Viewable{group},
	}}

	list := &av.List{Table: &av.Table{BaseInstance: &av.BaseInstance{
		ID: "20260806000000-view002", Name: "List", Groups: []av.Viewable{&av.List{Table: group}},
	}}}
	for _, view := range []av.Viewable{root, list} {
		var output bytes.Buffer
		if count := writeRenderedView(&output, attrView, view, false); count != 1 {
			t.Fatalf("unexpected grouped item count for %s: %d", view.GetType(), count)
		}
		if result := output.String(); !strings.Contains(result, "[Todo]") || !strings.Contains(result, "Task") {
			t.Fatalf("unexpected grouped database output for %s: %q", view.GetType(), result)
		}
	}
}

func TestDatabaseItemAddRejectsInvalidBlockID(t *testing.T) {
	previousDryRun := dryRun
	dryRun = true
	t.Cleanup(func() { dryRun = previousDryRun })
	for _, test := range []struct {
		blockID string
		invalid bool
	}{{"garbage", true}, {"20260806000000-item001", false}} {
		command := &cobra.Command{}
		command.Flags().String("av", "20260806000000-view001", "")
		command.Flags().String("block", test.blockID, "")
		err := databaseItemAddCmd.RunE(command, nil)
		if !test.invalid && err != nil || test.invalid && (err == nil || err.Error() != "invalid bound block ID ["+test.blockID+"]") {
			t.Errorf("block ID %s: %v", test.blockID, err)
		}
	}
}
