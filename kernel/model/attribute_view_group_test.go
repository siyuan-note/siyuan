// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestRenderAttributeViewGroupsReuseRollupDependencies(t *testing.T) {
	setupAttributeViewValidationTest(t)
	target, _ := newDeferredTemplateTestAttributeView()
	target.ID = "20261101120000-target0"
	source, view := newDeferredTemplateTestAttributeView()
	source.ID = "20261101120000-source0"
	view.Group = &av.ViewGroup{Field: "text", Method: av.GroupMethodValue, Order: av.GroupOrderAsc}
	view.Filters = []*av.ViewFilter{{Column: "text", Operator: av.FilterOperatorIsNotEmpty,
		Value: &av.Value{Type: av.KeyTypeText, Text: &av.ValueText{}}}}
	relation := &av.Key{ID: "relation", Name: "Related", Type: av.KeyTypeRelation,
		Relation: &av.Relation{AvID: target.ID}}
	rollup := &av.Key{ID: "rollup", Name: "Rollup", Type: av.KeyTypeRollup,
		Rollup: &av.Rollup{RelationKeyID: relation.ID, KeyID: "template"}}
	rollupFilter := &av.ViewFilter{Column: rollup.ID, Qualifier: av.FilterQuantifierAny,
		Operator: av.FilterOperatorIsNotEmpty, Value: &av.Value{Type: av.KeyTypeRollup, Rollup: &av.ValueRollup{}}}
	view.Filters = append(view.Filters, rollupFilter)
	view.ConditionalColors = []*av.ConditionalColorRule{{ID: "rollup-color", Filter: rollupFilter,
		Target: "item", Color: &av.ValueSelect{Color: "1"}}}
	relations := &av.KeyValues{Key: relation}
	for _, itemID := range view.ItemIDs {
		relations.Values = append(relations.Values, &av.Value{
			ID: itemID + "-relation", KeyID: relation.ID, BlockID: itemID, Type: av.KeyTypeRelation,
			Relation: &av.ValueRelation{BlockIDs: []string{itemID}},
		})
	}
	source.KeyValues = append(source.KeyValues, relations, &av.KeyValues{Key: rollup})
	view.Table.Columns = append(view.Table.Columns,
		&av.ViewTableColumn{BaseField: &av.BaseField{ID: relation.ID}},
		&av.ViewTableColumn{BaseField: &av.BaseField{ID: rollup.ID}})
	data, err := json.Marshal(source)
	if err != nil {
		t.Fatal(err)
	}
	previousPalette := av.LoadWorkspacePalette
	t.Cleanup(func() { av.LoadWorkspacePalette = previousPalette })
	loads := 0
	av.LoadWorkspacePalette = func() ([]*av.AttributeViewCustomColor, []string) {
		loads++
		return nil, nil
	}
	for _, content := range []string{"first", "updated"} {
		for _, value := range target.KeyValues[1].Values {
			value.Text.Content = content
		}
		if err := av.SaveAttributeView(target); err != nil {
			t.Fatal(err)
		}
		database, err := av.ParseAttributeViewData(source.ID, data)
		if err != nil {
			t.Fatal(err)
		}
		loads = 0
		instance, err := renderAttributeView(database, "", view.ID, "", "", 1, 1, nil, false, false, nil, "")
		if err != nil {
			t.Fatal(err)
		}
		// 字段生成、筛选和各分组的条件颜色共用同一次目标数据库读取。
		if loads != 1 {
			t.Fatalf("target database loaded %d times for one grouped render, want 1", loads)
		}
		rows := 0
		for _, group := range av.TableFromViewable(instance).Groups {
			for _, item := range group.(av.Collection).GetItems() {
				rows++
				value := item.GetValue(rollup.ID)
				if value == nil || value.String(true) != content {
					t.Fatalf("group rollup did not use the current target value %q: %+v", content, value)
				}
				colors := item.(*av.TableRow).ConditionalColors
				if colors == nil || colors.Background == nil || colors.Background.Color != "1" {
					t.Fatalf("group rollup conditional color was not applied: %+v", colors)
				}
			}
		}
		if rows != 2 {
			t.Fatalf("groups lost off-page items: got %d rows", rows)
		}
	}
}

func TestSetAttributeViewGroupClearsPersistedGroups(t *testing.T) {
	view := &av.View{
		Group:        &av.ViewGroup{Field: "field"},
		GroupCreated: 123,
		Groups:       []*av.View{{ID: "stale"}},
	}
	setAttributeViewGroup(&av.AttributeView{}, view, &av.ViewGroup{})
	if nil != view.Group || nil != view.Groups || 0 != view.GroupCreated {
		t.Fatalf("group state was not cleared: %+v", view)
	}
}

func TestSetAttributeViewGroupRegeneratesOnlyCurrentView(t *testing.T) {
	oldLang, oldAttrViewLangs := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"table": "Table"}}
	defer func() {
		util.Lang, util.AttrViewLangs = oldLang, oldAttrViewLangs
	}()

	key := &av.Key{ID: "field", Name: "Field", Type: av.KeyTypeText}
	current := newAttributeViewGroupTestView("current", key.ID)
	other := newAttributeViewGroupTestView("other", key.ID)
	other.Group = &av.ViewGroup{Field: key.ID}
	other.Groups = []*av.View{{ID: "preserved"}}
	other.GroupCreated = 456
	attrView := &av.AttributeView{
		ID:                "av",
		KeyValues:         []*av.KeyValues{{Key: key}},
		Views:             []*av.View{current, other},
		RenderedViewables: map[string]av.Viewable{},
	}

	setAttributeViewGroup(attrView, current, &av.ViewGroup{Field: key.ID})
	if 1 != len(other.Groups) || "preserved" != other.Groups[0].ID || 456 != other.GroupCreated {
		t.Fatalf("unrelated view groups changed: %+v", other.Groups)
	}
	if 0 == len(current.Groups) {
		t.Fatal("current view groups were not generated")
	}
}

func TestSetAttributeViewGroupNormalizesRenderedValueSource(t *testing.T) {
	oldLang, oldAttrViewLangs := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"table": "Table"}}
	defer func() {
		util.Lang, util.AttrViewLangs = oldLang, oldAttrViewLangs
	}()

	key := &av.Key{ID: "field", Name: "Field", Type: av.KeyTypeSelect, RenderTemplate: "render"}
	view := newAttributeViewGroupTestView("view", key.ID)
	attrView := &av.AttributeView{
		ID:                "av",
		KeyValues:         []*av.KeyValues{{Key: key}},
		Views:             []*av.View{view},
		RenderedViewables: map[string]av.Viewable{},
	}
	group := &av.ViewGroup{
		Field:       key.ID,
		ValueSource: av.ValueSourceRendered,
		Method:      av.GroupMethodRangeNum,
		Range:       &av.GroupRange{NumStart: 0, NumEnd: 10, NumStep: 1},
		Order:       av.GroupOrderSelectOption,
	}

	setAttributeViewGroup(attrView, view, group)
	if av.GroupMethodValue != view.Group.Method || nil != view.Group.Range || av.GroupOrderAsc != view.Group.Order {
		t.Fatalf("unexpected rendered group configuration: %+v", view.Group)
	}
}

func TestSyncAttrViewGroupHiddenStatesPreservesManualHidden(t *testing.T) {
	view := &av.View{
		Group:  &av.ViewGroup{Field: "field", HideEmpty: false},
		Groups: []*av.View{{GroupHidden: 1}, {GroupHidden: 2}},
	}
	syncAttrViewGroupHiddenStates(&av.AttributeView{}, view)
	if 0 != view.Groups[0].GroupHidden || 2 != view.Groups[1].GroupHidden {
		t.Fatalf("unexpected hidden states: %d, %d", view.Groups[0].GroupHidden, view.Groups[1].GroupHidden)
	}
}

func TestSyncAttrViewGroupHiddenStatesUsesFilteredParentItems(t *testing.T) {
	view := newAttributeViewGroupTestView("view", "field")
	view.Group = &av.ViewGroup{Field: "field", HideEmpty: true}
	view.Groups = []*av.View{
		{ID: "visible", GroupHidden: 1, GroupItemIDs: []string{"a"}},
		{ID: "empty", GroupHidden: 0, GroupItemIDs: []string{"b"}},
		{ID: "manual", GroupHidden: 2, GroupItemIDs: []string{"a"}},
	}
	attrView := &av.AttributeView{
		ID: "av",
		RenderedViewables: map[string]av.Viewable{
			view.ID: &av.Table{
				BaseInstance: av.NewViewBaseInstance(view),
				Rows:         []*av.TableRow{{ID: "a"}},
			},
		},
	}

	syncAttrViewGroupHiddenStates(attrView, view)
	if 0 != view.Groups[0].GroupHidden || 1 != view.Groups[1].GroupHidden || 2 != view.Groups[2].GroupHidden {
		t.Fatalf("unexpected hidden states: %d, %d, %d", view.Groups[0].GroupHidden, view.Groups[1].GroupHidden,
			view.Groups[2].GroupHidden)
	}
}

func TestRenderReusedGroupViewPreservesFilterSortCalcAndPagination(t *testing.T) {
	key := &av.Key{ID: "field", Name: "Field", Type: av.KeyTypeText}
	view := newAttributeViewGroupTestView("view", key.ID)
	view.PageSize = 1
	view.Filters = []*av.ViewFilter{{
		Combination: av.FilterCombinationAnd,
		Filters: []*av.ViewFilter{{
			Column:   key.ID,
			Operator: av.FilterOperatorIsNotEmpty,
			Value:    &av.Value{Type: av.KeyTypeText, Text: &av.ValueText{}},
		}},
	}}
	view.Sorts = []*av.ViewSort{{Column: key.ID, Order: av.SortOrderDesc}}
	view.Table.Columns[0].Calc = &av.FieldCalc{Operator: av.CalcOperatorCountAll}
	group := newAttributeViewGroupTestView("group", key.ID)
	group.GroupItemIDs = []string{"empty", "bravo", "charlie"}
	attrView := &av.AttributeView{
		ID:                "av",
		KeyValues:         []*av.KeyValues{{Key: key}},
		RenderedViewables: map[string]av.Viewable{},
	}
	parent := &av.Table{
		BaseInstance: av.NewViewBaseInstance(view),
		Rows: []*av.TableRow{
			newAttributeViewGroupTestRow("empty", key.ID, ""),
			newAttributeViewGroupTestRow("bravo", key.ID, "bravo"),
			newAttributeViewGroupTestRow("charlie", key.ID, "charlie"),
		},
	}
	source := sql.NewGroupViewRenderSource(parent, "")
	table := sql.RenderGroupViewWithSource(attrView, view, group, "", source, false).(*av.Table)

	if _, _, err := renderViewableInstance(table, view, attrView, 1, 1, false, "",
		sql.NewAttributeViewRenderContext()); nil != err {
		t.Fatal(err)
	}
	if 2 != table.RowCount || 1 != len(table.Rows) || "charlie" != table.Rows[0].ID {
		t.Fatalf("unexpected rendered group rows: count %d, rows %+v", table.RowCount, table.Rows)
	}
	calc := table.Columns[0].Calc
	if nil == calc || nil == calc.Result || nil == calc.Result.Number || 2 != calc.Result.Number.Content {
		t.Fatalf("unexpected group calculation: %+v", calc)
	}
}

func TestHideEmptyGroupViewsUsesUnpaginatedCounts(t *testing.T) {
	view := &av.View{Group: &av.ViewGroup{Field: "field", HideEmpty: true}}
	for _, layoutType := range []av.LayoutType{av.LayoutTypeTable, av.LayoutTypeGallery, av.LayoutTypeKanban} {
		t.Run(string(layoutType), func(t *testing.T) {
			base := &av.BaseInstance{GroupHidden: 0}
			var viewable av.Viewable
			switch layoutType {
			case av.LayoutTypeTable:
				viewable = &av.Table{BaseInstance: base, RowCount: 0}
			case av.LayoutTypeGallery:
				viewable = &av.Gallery{BaseInstance: base, CardCount: 0}
			case av.LayoutTypeKanban:
				viewable = &av.Kanban{BaseInstance: base, CardCount: 0}
			}
			hideEmptyGroupViews(view, viewable)
			if 1 != viewable.GetGroupHidden() {
				t.Fatal("an empty group should be hidden at runtime")
			}

			switch layoutType {
			case av.LayoutTypeTable:
				viewable.(*av.Table).RowCount = 2
			case av.LayoutTypeGallery:
				viewable.(*av.Gallery).CardCount = 2
			case av.LayoutTypeKanban:
				viewable.(*av.Kanban).CardCount = 2
			}
			hideEmptyGroupViews(view, viewable)
			if 0 != viewable.GetGroupHidden() {
				t.Fatal("an unpaginated non-empty group should remain visible when the current page has no items")
			}

			viewable.SetGroupHidden(2)
			hideEmptyGroupViews(view, viewable)
			if 2 != viewable.GetGroupHidden() {
				t.Fatal("manual group hiding should be preserved")
			}
		})
	}
}

func TestRenderedGroupsUseItemsBeforeParentPagination(t *testing.T) {
	oldLang, oldAttrViewLangs := util.Lang, util.AttrViewLangs
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"table": "Table"}}
	defer func() {
		util.Lang, util.AttrViewLangs = oldLang, oldAttrViewLangs
	}()

	key := &av.Key{ID: "field", Name: "Field", Type: av.KeyTypeText, RenderTemplate: "render"}
	view := newAttributeViewGroupTestView("view", key.ID)
	view.Group = &av.ViewGroup{
		Field: key.ID, ValueSource: av.ValueSourceRendered, Method: av.GroupMethodValue, Order: av.GroupOrderAsc,
	}
	attrView := &av.AttributeView{
		ID:                "av",
		KeyValues:         []*av.KeyValues{{Key: key}},
		Views:             []*av.View{view},
		RenderedViewables: map[string]av.Viewable{},
	}
	first := newAttributeViewGroupTestRow("first", key.ID, "stored")
	first.Cells[0].Value.RenderedContent = "A"
	second := newAttributeViewGroupTestRow("second", key.ID, "stored")
	second.Cells[0].Value.RenderedContent = "B"
	parent := &av.Table{
		BaseInstance: av.NewViewBaseInstance(view),
		Columns: []*av.TableColumn{{BaseInstanceField: &av.BaseInstanceField{
			ID: key.ID, Type: key.Type, RenderTemplate: key.RenderTemplate,
		}}},
		Rows: []*av.TableRow{first, second},
	}
	source := sql.NewGroupViewRenderSource(parent, "")
	parent.Rows = parent.Rows[:1]

	genAttrViewGroupsFromRenderSource(view, attrView, source, "")
	firstGroup := view.GetGroupByGroupValue("A")
	secondGroup := view.GetGroupByGroupValue("B")
	if nil == firstGroup || nil == secondGroup || 1 != len(firstGroup.GroupItemIDs) ||
		1 != len(secondGroup.GroupItemIDs) || "second" != secondGroup.GroupItemIDs[0] {
		t.Fatalf("rendered groups lost items outside the parent page: %+v", view.Groups)
	}
}

func newAttributeViewGroupTestView(id, keyID string) *av.View {
	return &av.View{
		ID:         id,
		LayoutType: av.LayoutTypeTable,
		Table: &av.LayoutTable{
			BaseLayout: &av.BaseLayout{},
			Columns:    []*av.ViewTableColumn{{BaseField: &av.BaseField{ID: keyID}}},
		},
	}
}

func newAttributeViewGroupTestRow(id, keyID, content string) *av.TableRow {
	value := &av.Value{
		ID:      id + "-value",
		KeyID:   keyID,
		BlockID: id,
		Type:    av.KeyTypeText,
		Text:    &av.ValueText{Content: content},
	}
	return &av.TableRow{
		ID: id,
		Cells: []*av.TableCell{{
			BaseValue: &av.BaseValue{ID: value.ID, Value: value, ValueType: value.Type},
		}},
	}
}
