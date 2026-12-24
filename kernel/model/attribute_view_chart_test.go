// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestChartHistoryUsesArchivedValues(t *testing.T) {
	setupAttributeViewValidationTest(t)
	setAttributeViewListTestLangs()
	util.AttrViewLangs["en"]["chart"] = "Chart"
	db := newAttributeViewWithLayout(ast.NewNodeID(), av.LayoutTypeChart)
	view := db.Views[0]
	key := av.NewKey(ast.NewNodeID(), "Status", "", av.KeyTypeText)
	addAttributeViewKey(db, view, key, "")
	view.Chart.GroupKeyID = key.ID
	id := ast.NewNodeID()
	primary := db.GetBlockKeyValues()
	primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: primary.Key.ID, Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "item"}})
	group, _ := db.GetKeyValues(key.ID)
	group.Values = append(group.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: key.ID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "archived"}})
	view.ItemIDs = []string{id}
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	oldHistory := util.HistoryDir
	util.HistoryDir = t.TempDir()
	t.Cleanup(func() { util.HistoryDir = oldHistory })
	created := time.Date(2026, 10, 28, 10, 20, 30, 0, time.Local)
	dir := filepath.Join(util.HistoryDir, created.Format("2006-01-02-150405")+"-update", "storage", "av")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	archive, err := json.Marshal(db)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, db.ID+".json")
	if err := os.WriteFile(path, archive, 0600); err != nil {
		t.Fatal(err)
	}
	group.Values[0].Text.Content = "current"
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	instance, _, err := RenderHistoryAttributeView(db.ID, view.ID, "", "", 1, 1, nil, strconv.FormatInt(created.Unix(), 10))
	if err != nil {
		t.Fatal(err)
	}
	chart := instance.(*av.Chart)
	if !reflect.DeepEqual(chart.Points, []av.ChartPoint{{Name: "archived", Value: 1}}) || len(chart.Rows) != 0 {
		t.Fatalf("history chart used live rows: %+v", chart)
	}
	if after, err := os.ReadFile(path); err != nil || !bytes.Equal(archive, after) {
		t.Fatalf("history chart changed the archive: %v", err)
	}
}

func TestAttributeViewChartRender(t *testing.T) {
	setupAttributeViewValidationTest(t)
	setAttributeViewListTestLangs()
	util.AttrViewLangs["en"]["chart"] = "Chart"
	db := newAttributeViewWithLayout(ast.NewNodeID(), av.LayoutTypeChart)
	view := db.Views[0]
	date := av.NewKey(ast.NewNodeID(), "Completed", "", av.KeyTypeDate)
	amount := av.NewKey(ast.NewNodeID(), "Hours", "", av.KeyTypeNumber)
	tags := av.NewKey(ast.NewNodeID(), "Status", "", av.KeyTypeMSelect)
	for _, key := range []*av.Key{date, amount, tags} {
		addAttributeViewKey(db, view, key, "")
	}
	primary := db.GetBlockKeyValues()
	dates, _ := db.GetKeyValues(date.ID)
	numbers, _ := db.GetKeyValues(amount.ID)
	options, _ := db.GetKeyValues(tags.ID)
	for i := range 5 {
		id := ast.NewNodeID()
		view.ItemIDs = append(view.ItemIDs, id)
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: id,
			Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: id}})
		if i < 4 {
			start := time.Date(2026, time.December, i+1, 0, 0, 0, 0, time.Local).UnixMilli()
			dates.Values = append(dates.Values, &av.Value{ID: ast.NewNodeID(), KeyID: date.ID, BlockID: id,
				Type: av.KeyTypeDate, Date: &av.ValueDate{Content: start, IsNotEmpty: true}})
		}
		if i != 2 {
			numbers.Values = append(numbers.Values, &av.Value{ID: ast.NewNodeID(), KeyID: amount.ID, BlockID: id,
				Type: av.KeyTypeNumber, Number: &av.ValueNumber{Content: float64(i) * 2, IsNotEmpty: true}})
		}
		options.Values = append(options.Values, &av.Value{ID: ast.NewNodeID(), KeyID: tags.ID, BlockID: id,
			Type: av.KeyTypeMSelect, MSelect: []*av.ValueSelect{{Content: "A"}, {Content: "B"}}})
	}
	view.PageSize = 1
	view.Chart.GroupKeyID, view.Chart.NumberKeyID = date.ID, amount.ID
	view.Filters = []*av.ViewFilter{{Column: date.ID, Operator: av.FilterOperatorIsNotEmpty, Value: &av.Value{Type: av.KeyTypeDate, Date: &av.ValueDate{}}}}
	hiddenID := view.ItemIDs[3]
	scope := func(instance av.Viewable) av.Viewable {
		table := av.TableFromViewable(instance)
		var rows []*av.TableRow
		for _, row := range table.Rows {
			if row.ID != hiddenID {
				rows = append(rows, row)
			}
		}
		table.Rows = rows
		return instance
	}
	check := func(count int, points ...av.ChartPoint) {
		t.Helper()
		instance, err := renderAttributeViewWithOptions(db, "", view.ID, "", "", 2, 1, nil, false, false, nil, "",
			AttributeViewRenderOptions{ScopeFilter: scope})
		if err != nil {
			t.Fatal(err)
		}
		chart := instance.(*av.Chart)
		if chart.RowCount != count || len(chart.Rows) != 0 || !reflect.DeepEqual(chart.Points, points) {
			t.Fatalf("chart: count=%d rows=%d points=%v, want %d / %v", chart.RowCount, len(chart.Rows), chart.Points, count, points)
		}
	}
	check(3, av.ChartPoint{Name: "2026-12", Value: 3})
	view.Chart.Aggregate = "sum"
	check(3, av.ChartPoint{Name: "2026-12", Value: 2})
	view.Chart.Aggregate = "average"
	check(3, av.ChartPoint{Name: "2026-12", Value: 1, Samples: 2})
	numbers.Values[1].Number.Content = 8
	check(3, av.ChartPoint{Name: "2026-12", Value: 4, Samples: 2})
	view.Chart.GroupKeyID = tags.ID
	check(3, av.ChartPoint{Name: "A", Value: 4, Samples: 2}, av.ChartPoint{Name: "B", Value: 4, Samples: 2})
	view.Chart.GroupKeyID = ast.NewNodeID()
	check(3)
	view.Chart.GroupKeyID = date.ID
	view.Filters = []*av.ViewFilter{{Column: amount.ID, Operator: av.FilterOperatorIsGreater, Value: &av.Value{Type: av.KeyTypeNumber, Number: &av.ValueNumber{Content: 100, IsNotEmpty: true}}}}
	check(0)
	view.Filters = nil
	for _, groupID := range []string{tags.ID, date.ID, ast.NewNodeID()} {
		for _, aggregate := range []string{"count", "sum", "average"} {
			view.Chart.GroupKeyID, view.Chart.Aggregate = groupID, aggregate
			var expected *av.Chart
			for _, options := range []AttributeViewRenderOptions{{ScopeFilter: func(v av.Viewable) av.Viewable { return v }}, {}} {
				instance, err := renderAttributeViewWithOptions(db, "", view.ID, "", "", 2, 1, nil, false, false, nil, "", options)
				if err != nil {
					t.Fatal(err)
				}
				chart := instance.(*av.Chart)
				if expected != nil && (chart.RowCount != expected.RowCount || !reflect.DeepEqual(chart.Points, expected.Points)) {
					t.Fatalf("detached aggregation differs from full render: %s, %s: %v vs %v", groupID, aggregate, chart.Points, expected.Points)
				}
				expected = chart
			}
		}
	}
}

func TestAttributeViewChartSettingsAndCopies(t *testing.T) {
	setupAttributeViewValidationTest(t)
	setAttributeViewListTestLangs()
	util.AttrViewLangs["en"]["chart"] = "Chart"
	db := newAttributeViewWithLayout(ast.NewNodeID(), av.LayoutTypeTable)
	view := db.Views[0]
	if err := changeAttrViewLayout(db, view, av.LayoutTypeChart); err != nil {
		t.Fatal(err)
	}
	original := *view.Chart
	if err := av.SaveAttributeView(db); err != nil || db.Spec != av.ChartSpec {
		t.Fatalf("save chart spec %d: %v", db.Spec, err)
	}
	next := original
	next.Type = "pie"
	for _, settings := range []av.ChartSettings{next, original} {
		op := &Operation{Action: "setAttrViewChart", AvID: db.ID, ViewID: view.ID, Data: settings}
		if err := (&Transaction{}).doSetAttrViewChart(op); err != nil {
			t.Fatal(err)
		}
		stored, err := av.ParseAttributeView(db.ID)
		if err != nil || *stored.Views[0].Chart != settings {
			t.Fatalf("chart settings roundtrip: %v", err)
		}
	}
	clone := db.Clone()
	if clone == nil || original.GroupKeyID == "" || clone.Views[0].Chart.GroupKeyID == original.GroupKeyID {
		t.Fatal("copied database must bind its own field")
	}
	sourceKey, _ := db.GetKey(original.GroupKeyID)
	copyKey, err := clone.GetKey(clone.Views[0].Chart.GroupKeyID)
	if err != nil || copyKey.Type != sourceKey.Type || copyKey.Name != sourceKey.Name {
		t.Fatalf("copied chart field does not resolve to its counterpart: %v", err)
	}
	clonedView := av.NewChartView()
	if err := cloneAttributeViewLayouts(clonedView, view); err != nil {
		t.Fatal(err)
	}
	clonedView.Chart.Type = "line"
	if *view.Chart != original {
		t.Fatal("duplicated view shares its chart settings")
	}
	for _, layout := range []av.LayoutType{av.LayoutTypeList, av.LayoutTypeChart} {
		if err := changeAttrViewLayout(db, view, layout); err != nil {
			t.Fatal(err)
		}
	}
	if *view.Chart != original {
		t.Fatal("switching layouts lost the chart settings")
	}
}
