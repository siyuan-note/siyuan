// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"encoding/json"
	"os"
	"reflect"
	"strconv"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func rollupCalcTable(operator CalcOperator, rollups ...*ValueRollup) (*Table, *TableColumn) {
	column := &TableColumn{BaseInstanceField: &BaseInstanceField{Type: KeyTypeRollup, Calc: &FieldCalc{Operator: operator}}}
	table := &Table{BaseInstance: &BaseInstance{}, Columns: []*TableColumn{column}}
	for _, rollup := range rollups {
		table.Rows = append(table.Rows, &TableRow{Cells: []*TableCell{{BaseValue: &BaseValue{
			Value: &Value{Type: KeyTypeRollup, Rollup: rollup}, ValueType: KeyTypeRollup,
		}}}})
	}
	return table, column
}

func TestRollupCalculationDistinguishesBlankAndZero(t *testing.T) {
	for _, input := range []struct {
		kind    KeyType
		cleared *Value
	}{
		{KeyTypeNumber, &Value{Type: KeyTypeNumber, Number: &ValueNumber{}}},
		{KeyTypeTemplate, &Value{Type: KeyTypeTemplate, Template: &ValueTemplate{Content: " \n\t"}}},
	} {
		for _, op := range []struct {
			operator  CalcOperator
			mixed     float64
			empty     bool
			emptyWant float64
		}{
			{CalcOperatorAverage, -4, true, 0},
			{CalcOperatorMedian, -4, true, 0},
			{CalcOperatorMin, -8, true, 0},
			{CalcOperatorMax, 0, true, 0},
			{CalcOperatorRange, 8, true, 0},
			{CalcOperatorSum, -8, false, 0},
			{CalcOperatorCountValues, 3, false, 1},
		} {
			t.Run(string(input.kind)+"/"+string(op.operator), func(t *testing.T) {
				key := &Key{ID: "target", Type: input.kind}
				cleared := input.cleared.Clone()
				values := []*Value{cleared, calculationValue(-8, input.kind), calculationValue(0, input.kind)}
				for i, value := range values {
					value.BlockID = strconv.Itoa(i)
				}
				target := &AttributeView{KeyValues: []*KeyValues{{Key: key, Values: values}}}
				build := func(operator CalcOperator, blocks ...string) *ValueRollup {
					rollup := &ValueRollup{}
					rollup.BuildContents(target, key, &Value{Type: KeyTypeRelation, Relation: &ValueRelation{BlockIDs: blocks}},
						&RollupCalc{Operator: operator}, nil)
					return rollup
				}

				cell := build(op.operator, "untouched", "0", "1", "2")
				if len(cell.Contents) != 1 {
					t.Fatalf("mixed cell contains %d results, want 1", len(cell.Contents))
				}
				checkCalculationNumber(t, cell.Contents[0], op.mixed)

				emptyCell := build(op.operator, "untouched", "0")
				if op.empty {
					if len(emptyCell.Contents) != 0 {
						t.Fatalf("blank cell contains %d results", len(emptyCell.Contents))
					}
				} else {
					if len(emptyCell.Contents) != 1 {
						t.Fatalf("blank cell contains %d results, want 1", len(emptyCell.Contents))
					}
					checkCalculationNumber(t, emptyCell.Contents[0], op.emptyWant)
				}

				blank := build(CalcOperatorNone, "untouched", "0")
				negative := build(CalcOperatorNone, "1")
				zero := build(CalcOperatorNone, "2")
				table, column := rollupCalcTable(op.operator, blank, negative, zero)
				Calc(table, target)
				checkCalculationNumber(t, column.Calc.Result, op.mixed)
				table.Rows = table.Rows[:1]
				Calc(table, target)
				if op.empty {
					if column.Calc.Result != nil {
						t.Fatalf("blank column retained a result: %+v", column.Calc.Result)
					}
				} else {
					checkCalculationNumber(t, column.Calc.Result, op.emptyWant)
				}
			})
		}
	}
}

func TestRollupDateRangeWithClearedDate(t *testing.T) {
	data, err := os.ReadFile("../../app/appearance/langs/en.json")
	if err != nil {
		t.Fatal(err)
	}
	var language struct {
		Time map[string]any `json:"_time"`
	}
	if err = json.Unmarshal(data, &language); err != nil {
		t.Fatal(err)
	}
	oldLang, oldTimeLangs := util.Lang, util.TimeLangs
	util.Lang, util.TimeLangs = "en", map[string]map[string]any{"en": language.Time}
	t.Cleanup(func() { util.Lang, util.TimeLangs = oldLang, oldTimeLangs })

	const when = 1767225600000
	key := &Key{ID: "date", Type: KeyTypeDate}
	target := &AttributeView{KeyValues: []*KeyValues{{Key: key, Values: []*Value{
		{BlockID: "cleared", Type: KeyTypeDate, Date: &ValueDate{}},
		{BlockID: "filled", Type: KeyTypeDate, Date: NewFormattedValueDate(when, 0, DateFormatNone, true, false)},
	}}}}
	rollup := &ValueRollup{}
	rollup.BuildContents(target, key, &Value{Type: KeyTypeRelation, Relation: &ValueRelation{BlockIDs: []string{"cleared", "filled"}}},
		&RollupCalc{Operator: CalcOperatorRange}, nil)
	want := NewFormattedValueDate(when, when, DateFormatDuration, true, false)
	if len(rollup.Contents) != 1 || !reflect.DeepEqual(rollup.Contents[0].Date, want) {
		t.Fatalf("date range should keep the duration for one filled date and one cleared date: %+v", rollup.Contents)
	}
}
