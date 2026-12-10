// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestChartPreservesFutureSpec(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })
	db := &AttributeView{ID: "20261201000000-chart18", Spec: CurrentSpec + 1, Views: []*View{{LayoutType: LayoutTypeChart, Chart: NewChartSettings()}}}
	path := GetAttributeViewDataPath(db.ID)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	source := fmt.Sprintf(`{"id":%q,"spec":%d,"views":[{"type":"chart","unknownFutureSetting":true}]}`, db.ID, db.Spec)
	if err := os.WriteFile(path, []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseAttributeViewForIndexInBox(db.ID, ""); !errors.Is(err, ErrSpecTooNew) {
		t.Fatalf("read future chart: %v", err)
	}
	if err := SaveAttributeView(db); err != ErrSpecTooNew {
		t.Fatalf("save future chart: %v", err)
	}
	if after, err := os.ReadFile(path); err != nil || string(after) != source {
		t.Fatalf("modified future chart: %v", err)
	}
	UpgradeSpec(db)
	if db.Spec != CurrentSpec+1 || CheckSpec(db) != ErrSpecTooNew {
		t.Fatalf("future database version %d must be preserved and rejected", db.Spec)
	}
}

func TestChartNumericAggregation(t *testing.T) {
	for _, tc := range []struct {
		aggregate string
		values    []float64
		want      float64
		overflow  bool
	}{
		{"sum", []float64{1e16, 1, -1e16}, 1, false},
		{"average", []float64{1e16, 1, -1e16}, 1.0 / 3, false},
		{"average", []float64{math.MaxFloat64, math.MaxFloat64}, math.MaxFloat64, false},
		{"sum", []float64{math.MaxFloat64, math.MaxFloat64}, 0, true},
	} {
		chart := &Chart{Table: &Table{Columns: []*TableColumn{
			{BaseInstanceField: &BaseInstanceField{ID: "category", Type: KeyTypeText}},
			{BaseInstanceField: &BaseInstanceField{ID: "number", Type: KeyTypeNumber}},
		}}, Settings: ChartSettings{GroupKeyID: "category", NumberKeyID: "number", Aggregate: tc.aggregate}}
		err := chart.aggregate(func(yield func(*Value, *Value) bool) {
			for _, number := range tc.values {
				if !yield(nil, &Value{Number: &ValueNumber{Content: number, IsNotEmpty: true}}) {
					return
				}
			}
		})
		if (err != nil) != tc.overflow || (err == nil && (len(chart.Points) != 1 || chart.Points[0].Value != tc.want)) {
			t.Errorf("%s %v = %v, %v; want %v, overflow %t", tc.aggregate, tc.values, chart.Points, err, tc.want, tc.overflow)
		}
	}
}
