// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func setupTimelineTest(t *testing.T) (*av.AttributeView, *av.View) {
	setupAttributeViewValidationTest(t)
	setAttributeViewListTestLangs()
	util.AttrViewLangs["en"]["timeline"] = "Timeline"
	util.AttrViewLangs["en"]["chart"] = "Chart"
	util.AttrViewLangs["en"]["calendar"] = "Calendar"
	attrView := newAttributeViewWithLayout(ast.NewNodeID(), av.LayoutTypeTimeline)
	return attrView, attrView.Views[0]
}

func TestAttributeViewTimelineSettingsAndFields(t *testing.T) {
	attrView, view := setupTimelineTest(t)
	if view.LayoutType != av.LayoutTypeTimeline || view.Timeline == nil || view.Timeline.Settings.DateKeyID != "" || len(attrView.KeyValues) != 2 {
		t.Fatal("opening a timeline must not create a date field")
	}
	date := av.NewKey(ast.NewNodeID(), "Date", "", av.KeyTypeDate)
	addAttributeViewKey(attrView, view, date, "")
	view.Timeline.Settings.DateKeyID = date.ID
	deadline := av.NewKey(ast.NewNodeID(), "Deadline", "", av.KeyTypeDate)
	addAttributeViewKey(attrView, view, deadline, "")
	view.Timeline.Settings.EndDateKeyID = deadline.ID
	view.Timeline.Settings.ColorKeyID = attrView.KeyValues[1].Key.ID
	view.Timeline.Settings.DisplayFieldName = true
	if getAttributeViewField(view, date.ID) == nil {
		t.Fatal("new date field is missing from timeline")
	}
	view.Group = &av.ViewGroup{Field: attrView.KeyValues[1].Key.ID}
	if view.IsGroupView() {
		t.Fatal("timeline must not group items")
	}
	timeline := view.Timeline
	for _, layout := range []av.LayoutType{av.LayoutTypeTable, av.LayoutTypeList, av.LayoutTypeGallery, av.LayoutTypeKanban, av.LayoutTypeCalendar, av.LayoutTypeChart} {
		if err := changeAttrViewLayout(attrView, view, layout); nil != err {
			t.Fatal(err)
		}
		if !view.IsGroupView() && layout != av.LayoutTypeCalendar && layout != av.LayoutTypeChart {
			t.Fatal("switching away must restore grouping")
		}
		if err := changeAttrViewLayout(attrView, view, av.LayoutTypeTimeline); nil != err {
			t.Fatal(err)
		}
		if view.Timeline != timeline || view.Timeline.Settings.DateKeyID != date.ID || view.Timeline.Settings.EndDateKeyID != deadline.ID ||
			view.Timeline.Settings.ColorKeyID != view.Timeline.Settings.ColorKeyID || !view.Timeline.Settings.DisplayFieldName {
			t.Fatal("timeline settings were lost")
		}
	}
	cloned := av.NewTimelineView()
	if err := cloneAttributeViewLayouts(cloned, view); nil != err {
		t.Fatal(err)
	}
	cloned.Timeline.Columns[0].Hidden = true
	if view.Timeline.Columns[0].Hidden || view.Timeline.ID == cloned.Timeline.ID {
		t.Fatal("timeline clone must be independent")
	}
	copy := attrView.Clone()
	if copy == nil {
		t.Fatal("database clone failed")
	}
	copySettings := copy.Views[0].Timeline.Settings
	copyDate, dateErr := copy.GetKey(copySettings.DateKeyID)
	copyDeadline, deadlineErr := copy.GetKey(copySettings.EndDateKeyID)
	copyColor, colorErr := copy.GetKey(copySettings.ColorKeyID)
	if dateErr != nil || deadlineErr != nil || colorErr != nil || copyDate.Type != av.KeyTypeDate ||
		copyDeadline.Type != av.KeyTypeDate || copyDeadline.Name != deadline.Name || copyColor.Type != av.KeyTypeSelect ||
		copySettings.DateKeyID == date.ID || copySettings.EndDateKeyID == deadline.ID ||
		copySettings.ColorKeyID == view.Timeline.Settings.ColorKeyID {
		t.Fatal("database clone must bind its own start, end and color fields")
	}
	if err := av.SaveAttributeView(attrView); nil != err {
		t.Fatal(err)
	}
	cache.ClearAVCache()
	stored, err := av.ParseAttributeView(attrView.ID)
	if nil != err || !reflect.DeepEqual(stored.Views[0].Timeline, view.Timeline) {
		t.Fatalf("timeline roundtrip: %v", err)
	}
	removeAttributeViewFieldDefinition(attrView, date.ID)
	if view.Timeline.Settings.DateKeyID != date.ID || getAttributeViewField(view, date.ID) != nil {
		t.Fatal("deleted source must retain the invalid binding without retaining its field")
	}
	if err = setAttributeViewFieldsHidden(attrView, attrView.GetBlockKeyValues().Key.ID, []string{view.ID}, true); nil == err {
		t.Fatal("timeline primary field must remain visible")
	}
}

func TestAttributeViewTimelineRenderFilterSortAndExport(t *testing.T) {
	attrView, view := setupTimelineTest(t)
	date := av.NewKey(ast.NewNodeID(), "Date", "", av.KeyTypeDate)
	addAttributeViewKey(attrView, view, date, "")
	view.Timeline.Settings.DateKeyID = date.ID
	view.PageSize = 1
	dateValues, _ := attrView.GetKeyValues(date.ID)
	primary := attrView.GetBlockKeyValues()
	start := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	for i := range 120 {
		id := ast.NewNodeID()
		view.ItemIDs = append(view.ItemIDs, id)
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: id,
			Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: id}})
		dateValues.Values = append(dateValues.Values, &av.Value{ID: ast.NewNodeID(), KeyID: date.ID, BlockID: id,
			Type: av.KeyTypeDate, Date: &av.ValueDate{Content: start + int64(i)*86400000, IsNotEmpty: true, IsNotTime: true}})
	}
	view.Sorts = []*av.ViewSort{{Column: date.ID, Order: av.SortOrderDesc}}
	view.Filters = []*av.ViewFilter{{Column: date.ID, Operator: av.FilterOperatorIsNotEmpty}}
	timeline := sql.RenderView(attrView, view, "", false).(*av.Timeline)
	timeline.TimelineRange = &av.TimelineRange{Start: start, End: start + 42*86400000, TimeZone: "UTC"}
	if _, _, err := renderViewableInstance(timeline, view, attrView, 1, 1, false, "", sql.NewAttributeViewRenderContext()); nil != err {
		t.Fatal(err)
	}
	if len(timeline.Rows) != 42 || timeline.RowCount != 42 || timeline.Rows[0].ID != view.ItemIDs[41] {
		t.Fatalf("range must apply after filtering and sorting without row pagination: %d rows", len(timeline.Rows))
	}
	before, _ := json.Marshal(view.Timeline)
	exported := getAttrViewTable(attrView, view, "")
	after, _ := json.Marshal(view.Timeline)
	if len(exported.Rows) != 120 || !bytes.Equal(before, after) {
		t.Fatalf("export rows=%d, layout before=%s after=%s", len(exported.Rows), before, after)
	}
}

func TestAttributeViewTimelineNewDateAndReadOnlySources(t *testing.T) {
	attrView, view := setupTimelineTest(t)
	for _, keyType := range []av.KeyType{av.KeyTypeDate, av.KeyTypeCreated, av.KeyTypeUpdated} {
		key := av.NewKey(ast.NewNodeID(), string(keyType), "", keyType)
		addAttributeViewKey(attrView, view, key, "")
		view.Timeline.Settings.DateKeyID = key.ID
		values := map[string]*av.Value{"other": {Type: av.KeyTypeText, Text: &av.ValueText{Content: "template"}}}
		err := setNewTimelineItemDate(attrView, "", view.ID, 1756684800000, values)
		if keyType == av.KeyTypeDate {
			if err != nil || !values[key.ID].Date.IsNotTime || values[key.ID].Date.Content != 1756684800000 || values["other"].Text.Content != "template" {
				t.Fatalf("timeline creation did not merge with template: %v", err)
			}
			key.RenderTemplate = "2026-09-30"
			if err = setNewTimelineItemDate(attrView, "", view.ID, 0, values); err == nil || values[key.ID].Date.Content != 1756684800000 {
				t.Fatal("computed date source must reject rescheduling and preserve values")
			}
		} else if err == nil || len(values) != 1 {
			t.Fatal("system date source must reject rescheduling")
		}
	}
}

func TestAttributeViewTimelineRangeDate(t *testing.T) {
	attrView, view := setupTimelineTest(t)
	date := av.NewKey(ast.NewNodeID(), "Date", "", av.KeyTypeDate)
	addAttributeViewKey(attrView, view, date, "")
	view.Timeline.Settings.DateKeyID = date.ID
	end := av.NewKey(ast.NewNodeID(), "End", "", av.KeyTypeDate)
	addAttributeViewKey(attrView, view, end, "")
	startValue, endValue := int64(1756684800000), int64(1756944000000)
	values := map[string]*av.Value{}
	if err := setNewTimelineItemDateRange(attrView, "", view.ID, startValue, &endValue, values); nil != err {
		t.Fatal(err)
	}
	if got := values[date.ID].Date; got == nil || got.Content != startValue || got.Content2 != endValue || !got.HasEndDate || !got.IsNotEmpty2 || !got.IsNotTime {
		t.Fatalf("single field range: %+v", got)
	}
	if err := setNewTimelineItemDateRange(attrView, "", view.ID, startValue, new(int64), values); nil == err {
		t.Fatal("end date before start date accepted")
	}
	view.Timeline.Settings.EndDateKeyID = end.ID
	values = map[string]*av.Value{}
	if err := setNewTimelineItemDateRange(attrView, "", view.ID, startValue, &endValue, values); nil != err {
		t.Fatal(err)
	}
	if got := values[date.ID].Date; got == nil || got.Content != startValue || got.HasEndDate {
		t.Fatalf("split start date: %+v", got)
	}
	if got := values[end.ID].Date; got == nil || got.Content != endValue || !got.IsNotTime {
		t.Fatalf("split end date: %+v", got)
	}
}

func TestAttributeViewTimelineCorruptionPreservesSource(t *testing.T) {
	attrView, view := setupTimelineTest(t)
	if err := av.SaveAttributeView(attrView); nil != err {
		t.Fatal(err)
	}
	file := av.GetAttributeViewDataPath(attrView.ID)
	before, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	view.Timeline = nil
	if err = av.SaveAttributeView(attrView); err == nil {
		t.Fatal("missing timeline must fail")
	}
	after, err := os.ReadFile(file)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("failed save changed the source")
	}
	var corrupted av.AttributeView
	if err = json.Unmarshal(before, &corrupted); err != nil {
		t.Fatal(err)
	}
	corrupted.Views[0].Timeline = nil
	corrupted.ID = ast.NewNodeID()
	if err = av.SaveAttributeView(&corrupted); err == nil {
		t.Fatal("missing timeline layout must not be silently saved")
	}
}
