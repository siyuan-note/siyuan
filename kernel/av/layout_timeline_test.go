// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"slices"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func timelineTestDate(year int, month time.Month, day int) int64 {
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC).UnixMilli()
}

func timelineTestValue(keyID string, date *ValueDate) *Value {
	return &Value{Type: KeyTypeDate, KeyID: keyID, Date: date}
}

func timelineTestRow(id string, cells ...*TableCell) *TableRow {
	return &TableRow{ID: id, Cells: cells}
}

func timelineTestCell(keyID string, value *Value) *TableCell {
	return &TableCell{BaseValue: &BaseValue{Value: value, ValueType: KeyTypeDate}, Color: keyID}
}

func newTimelineTestView(dateKeyID, endDateKeyID string) *Timeline {
	return &Timeline{Table: &Table{
		Timeline: &TimelineSettings{DateKeyID: dateKeyID, EndDateKeyID: endDateKeyID},
		Columns: []*TableColumn{
			{BaseInstanceField: &BaseInstanceField{ID: dateKeyID, Type: KeyTypeDate}},
			{BaseInstanceField: &BaseInstanceField{ID: endDateKeyID, Type: KeyTypeDate}},
		},
	}}
}

func timelineRowIDs(rows []*TableRow) []string {
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	return ids
}

func TestTimelineRangeValidation(t *testing.T) {
	zone := "UTC"
	if _, err := (*TimelineRange)(nil).Location(); err != nil {
		t.Fatalf("missing range should use local timezone: %v", err)
	}
	day := int64(24 * time.Hour / time.Millisecond)
	start := timelineTestDate(2026, 12, 1)
	valid := &TimelineRange{Start: start, End: start + 3653*day, TimeZone: zone}
	if _, err := valid.Location(); err != nil {
		t.Fatalf("valid ten-year range rejected: %v", err)
	}
	if _, err := (&TimelineRange{Start: start, End: start + 3660*day + 1, TimeZone: zone}).Location(); err == nil {
		t.Fatal("range beyond the ten-year cap accepted")
	}
	if _, err := (&TimelineRange{Start: start, End: start, TimeZone: zone}).Location(); err == nil {
		t.Fatal("empty range accepted")
	}
	if _, err := (&TimelineRange{Start: start, End: start + day, TimeZone: "Invalid/Zone"}).Location(); err == nil {
		t.Fatal("invalid timezone accepted")
	}
	if _, err := (&TimelineRange{Start: start, End: start + day, TimeZone: ""}).Location(); err == nil {
		t.Fatal("empty timezone accepted")
	}
	yearZero := time.Date(0, 12, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	if _, err := (&TimelineRange{Start: yearZero - 1, End: start, TimeZone: zone}).Location(); err == nil {
		t.Fatal("range before year zero accepted")
	}
	yearTenThousand := time.Date(10000, 2, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	if _, err := (&TimelineRange{Start: start, End: yearTenThousand + 1, TimeZone: zone}).Location(); err == nil {
		t.Fatal("range after year 10000 accepted")
	}
}

func TestFilterTimelineRowsIntersectsRangeAndKeepsUndated(t *testing.T) {
	rangeStart := timelineTestDate(2026, 12, 10)
	rangeEnd := timelineTestDate(2026, 12, 20)
	view := newTimelineTestView("date", "")
	view.Rows = []*TableRow{
		timelineTestRow("undated", timelineTestCell("date", timelineTestValue("date", &ValueDate{IsNotEmpty: false}))),
		timelineTestRow("in", timelineTestCell("date", timelineTestValue("date", &ValueDate{Content: timelineTestDate(2026, 12, 15), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("cross-start", timelineTestCell("date", &Value{Type: KeyTypeDate, KeyID: "date", Date: &ValueDate{Content: timelineTestDate(2026, 12, 1), Content2: timelineTestDate(2026, 12, 12), IsNotEmpty: true, IsNotEmpty2: true, HasEndDate: true, IsNotTime: true}})),
		timelineTestRow("before", timelineTestCell("date", timelineTestValue("date", &ValueDate{Content: timelineTestDate(2026, 12, 1), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("after", timelineTestCell("date", timelineTestValue("date", &ValueDate{Content: timelineTestDate(2026, 12, 20), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("target", timelineTestCell("date", timelineTestValue("date", &ValueDate{Content: timelineTestDate(2027, 2, 1), IsNotEmpty: true, IsNotTime: true}))),
	}
	dateRange := &TimelineRange{Start: rangeStart, End: rangeEnd, TimeZone: "UTC"}
	if err := FilterTimelineRows(view, dateRange, "target"); err != nil {
		t.Fatal(err)
	}
	if got, want := timelineRowIDs(view.Rows), []string{"in", "cross-start", "target"}; !slices.Equal(got, want) {
		t.Fatalf("filtered rows: %v, want %v", got, want)
	}
	if got := timelineRowIDs(view.UndatedRows); !slices.Equal(got, []string{"undated"}) {
		t.Fatalf("undated rows: %v", got)
	}
	if view.RowCount != 3 || view.TimelineRange != dateRange || view.TimelineTargetDate == nil || *view.TimelineTargetDate != timelineTestDate(2027, 2, 1) {
		t.Fatalf("unexpected timeline metadata: count=%d target=%v", view.RowCount, view.TimelineTargetDate)
	}
	// 同一批行在下一次无目标渲染时不能残留上一次的定位日期。
	if err := FilterTimelineRows(view, dateRange, ""); err != nil {
		t.Fatal(err)
	}
	if view.TimelineTargetDate != nil {
		t.Fatal("target date leaked into the next render")
	}
	if got := timelineRowIDs(view.Rows); !slices.Equal(got, []string{"in", "cross-start"}) {
		t.Fatalf("target outside range leaked: %v", got)
	}
}

func TestFilterTimelineRowsSeparateDateColumnsAndMissingBinding(t *testing.T) {
	view := newTimelineTestView("start", "end")
	view.Rows = []*TableRow{
		timelineTestRow("range", timelineTestCell("start", timelineTestValue("start", &ValueDate{Content: timelineTestDate(2026, 12, 1), IsNotEmpty: true, IsNotTime: true})),
			timelineTestCell("end", timelineTestValue("end", &ValueDate{Content: timelineTestDate(2026, 12, 5), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("end-only", timelineTestCell("start", timelineTestValue("start", &ValueDate{IsNotEmpty: false})),
			timelineTestCell("end", timelineTestValue("end", &ValueDate{Content: timelineTestDate(2026, 12, 12), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("none", timelineTestCell("start", timelineTestValue("start", &ValueDate{IsNotEmpty: false})),
			timelineTestCell("end", timelineTestValue("end", &ValueDate{IsNotEmpty: false}))),
	}
	dateRange := &TimelineRange{Start: timelineTestDate(2026, 12, 3), End: timelineTestDate(2026, 12, 15), TimeZone: "UTC"}
	if err := FilterTimelineRows(view, dateRange, ""); err != nil {
		t.Fatal(err)
	}
	if got, want := timelineRowIDs(view.Rows), []string{"range", "end-only"}; !slices.Equal(got, want) {
		t.Fatalf("split-field rows: %v, want %v", got, want)
	}
	if got := timelineRowIDs(view.UndatedRows); !slices.Equal(got, []string{"none"}) {
		t.Fatalf("split-field undated rows: %v", got)
	}

	missing := newTimelineTestView("missing", "")
	missing.Rows = []*TableRow{timelineTestRow("row", timelineTestCell("date", timelineTestValue("date", &ValueDate{Content: timelineTestDate(2026, 12, 15), IsNotEmpty: true})))}
	if err := FilterTimelineRows(missing, dateRange, ""); err != nil {
		t.Fatal(err)
	}
	if len(missing.Rows) != 0 || missing.RowCount != 0 {
		t.Fatal("missing date column must clear rows")
	}
	// 空范围沿用渲染和导出的完整结果，但仍提取待安排条目供独立接口使用。
	full := newTimelineTestView("start", "end")
	full.Rows = []*TableRow{
		timelineTestRow("range", timelineTestCell("start", timelineTestValue("start", &ValueDate{Content: timelineTestDate(2026, 12, 1), IsNotEmpty: true, IsNotTime: true})),
			timelineTestCell("end", timelineTestValue("end", &ValueDate{Content: timelineTestDate(2026, 12, 5), IsNotEmpty: true, IsNotTime: true}))),
		timelineTestRow("none", timelineTestCell("start", timelineTestValue("start", &ValueDate{IsNotEmpty: false})),
			timelineTestCell("end", timelineTestValue("end", &ValueDate{IsNotEmpty: false}))),
	}
	if err := FilterTimelineRows(full, nil, ""); err != nil {
		t.Fatal(err)
	}
	if len(full.Rows) != 1 || len(full.UndatedRows) != 1 {
		t.Fatalf("nil range should keep dated rows: rows=%d undated=%d", len(full.Rows), len(full.UndatedRows))
	}
}

func TestTimelineViewAndSpec(t *testing.T) {
	oldLang, oldLangs := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"table": "Table", "timeline": "Timeline", "key": "Key", "select": "Select"}}
	t.Cleanup(func() { util.Lang, util.AttrViewLangs = oldLang, oldLangs })

	view := NewTimelineView()
	if view.LayoutType != LayoutTypeTimeline || view.Timeline == nil || view.Timeline.LayoutTable == nil || view.Name != "Timeline" || view.Table != nil {
		t.Fatalf("unexpected timeline view: %+v", view)
	}
	if (&Timeline{}).GetType() != LayoutTypeTimeline {
		t.Fatalf("timeline instance type: %s", (&Timeline{}).GetType())
	}
	attrView := NewAttributeView("20261226120000-timeline")
	attrView.Spec = TimelineSpec - 1
	attrView.Views = []*View{view}
	if err := CheckSpec(attrView); err == nil {
		t.Fatal("timeline layout with older spec accepted")
	}
	UpgradeSpec(attrView)
	if attrView.Spec != TimelineSpec {
		t.Fatalf("timeline spec after upgrade: %d", attrView.Spec)
	}
	if err := CheckSpec(attrView); err != nil {
		t.Fatalf("upgrade spec rejected: %v", err)
	}
	if err := attrView.ValidateLayouts(); err != nil {
		t.Fatalf("valid timeline layout rejected: %v", err)
	}
	view.Timeline = nil
	view.LayoutType = LayoutTypeTimeline
	if err := attrView.ValidateTimelineLayouts(); err == nil {
		t.Fatal("missing timeline layout accepted")
	}
}
