// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import "testing"

func TestRollupDestIndexMatchesLinearLookup(t *testing.T) {
	first, duplicate, other := &Value{BlockID: "a", KeyID: "k"}, &Value{BlockID: "a", KeyID: "k"}, &Value{BlockID: "b", KeyID: "k"}
	attrView := &AttributeView{KeyValues: []*KeyValues{
		{Key: &Key{ID: "x"}, Values: []*Value{{BlockID: "a", KeyID: "x"}}},
		{Key: &Key{ID: "k"}, Values: []*Value{first, duplicate, other}},
	}}
	destKey := &Key{ID: "k"}
	context := &RollupRenderContext{}
	for _, id := range []string{"a", "b", "missing"} {
		if got, want := context.destValue(attrView, destKey, id, false), GetValue(attrView.KeyValues, "k", id); got != want {
			t.Errorf("attribute view %q: got %p, want %p", id, got, want)
		}
	}

	rowValue, rowDuplicate := &Value{KeyID: "k"}, &Value{KeyID: "k"}
	table := &Table{Rows: []*TableRow{
		{ID: "a", Cells: []*TableCell{{BaseValue: &BaseValue{Value: &Value{KeyID: "x"}}}, {BaseValue: &BaseValue{Value: rowValue}}}},
		{ID: "a", Cells: []*TableCell{{BaseValue: &BaseValue{Value: rowDuplicate}}}},
		{ID: "b", Cells: []*TableCell{{BaseValue: &BaseValue{}}}},
	}}
	context = &RollupRenderContext{FurtherCollection: table}
	for _, id := range []string{"a", "b", "missing"} {
		if got, want := context.destValue(attrView, destKey, id, true), table.GetValue(id, "k"); got != want {
			t.Errorf("collection %q: got %p, want %p", id, got, want)
		}
	}
}
