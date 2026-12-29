// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"fmt"
	"testing"
	"time"
)

// leaf 构造一个叶子过滤节点。
func leaf(column string) *ViewFilter {
	return &ViewFilter{Column: column, Operator: FilterOperatorIsEmpty, Value: &Value{Type: KeyTypeText}}
}

// group 构造一个分组节点。
func group(combination FilterCombination, filters ...*ViewFilter) *ViewFilter {
	return &ViewFilter{Combination: combination, Filters: filters}
}

func TestViewFilter_IsGroup(t *testing.T) {
	if (&ViewFilter{}).IsGroup() {
		t.Fatalf("empty filter should not be group")
	}
	if !group(FilterCombinationAnd).IsGroup() {
		t.Fatalf("filter with combination should be group")
	}
	// 只有子节点、无 combination 也算分组（容错）
	if !(&ViewFilter{Filters: []*ViewFilter{leaf("c1")}}).IsGroup() {
		t.Fatalf("filter with children should be group")
	}
	if leaf("c1").IsGroup() {
		t.Fatalf("leaf should not be group")
	}
}

func TestNormalizeFiltersAsRoot(t *testing.T) {
	// 空数组返回 nil
	if nil != normalizeFiltersAsRoot(nil) {
		t.Fatalf("nil filters should return nil root")
	}
	if nil != normalizeFiltersAsRoot([]*ViewFilter{}) {
		t.Fatalf("empty filters should return nil root")
	}

	// 已是根组：直接返回
	root := group(FilterCombinationOr, leaf("c1"))
	got := normalizeFiltersAsRoot([]*ViewFilter{root})
	if got != root {
		t.Fatalf("existing root group should be returned as-is")
	}

	// 扁平叶子数组：包成 AND 根组
	flat := []*ViewFilter{leaf("c1"), leaf("c2")}
	got = normalizeFiltersAsRoot(flat)
	if !got.IsGroup() || FilterCombinationAnd != got.Combination {
		t.Fatalf("flat filters should be wrapped as AND root")
	}
	if len(got.Filters) != 2 {
		t.Fatalf("wrapped root should keep all original leaves, got %d", len(got.Filters))
	}
}

func TestCollectLeafColumnIndexes(t *testing.T) {
	fields := []Field{
		&BaseInstanceField{ID: "c1"}, &BaseInstanceField{ID: "c2"}, &BaseInstanceField{ID: "c3"},
	}
	root := group(FilterCombinationAnd,
		leaf("c1"),
		group(FilterCombinationOr, leaf("c2"), leaf("c3")),
	)
	m := map[string]int{}
	collectLeafColumnIndexes([]*ViewFilter{root}, fields, m)
	if m["c1"] != 0 || m["c2"] != 1 || m["c3"] != 2 {
		t.Fatalf("column indexes not collected correctly: %v", m)
	}
}

func TestEvalNode_GroupSemantics(t *testing.T) {
	// 这些用例构造空 value 叶子或缺失列叶子，绕开 Value.Filter，专注分组组合语义。
	colIndex := map[string]int{"c1": 0}

	// 空分组：AND 恒真（不阻断），OR 空集恒假
	if !evalNode(group(FilterCombinationAnd), nil, colIndex, nil, "", nil, nil) {
		t.Fatalf("empty AND group should pass")
	}
	if evalNode(group(FilterCombinationOr), nil, colIndex, nil, "", nil, nil) {
		t.Fatalf("empty OR group should not pass")
	}

	// 空叶子（filter 未配置 Value/RelativeDate）：保留扁平时代 value.Filter 的原语义返回 true（视为通过）。
	// 需要单元格 values[index] 非 nil 才能走到 value.Filter 的早期返回分支。
	emptyLeaf := &ViewFilter{Column: "c1", Operator: FilterOperatorIsEqual}
	values := []*Value{{Type: KeyTypeText}}
	root := group(FilterCombinationAnd, emptyLeaf)
	if !evalNode(root, values, colIndex, nil, "", nil, nil) {
		t.Fatalf("AND group with unconfigured leaf should pass (preserve original value.Filter semantics)")
	}
	root = group(FilterCombinationOr, emptyLeaf)
	if !evalNode(root, values, colIndex, nil, "", nil, nil) {
		t.Fatalf("OR group with unconfigured leaf should pass")
	}

	// 缺失列叶子：列不存在返回 false
	missingCol := &ViewFilter{Column: "cx", Operator: FilterOperatorIsEqual, Value: &Value{Type: KeyTypeText}}
	root = group(FilterCombinationAnd, missingCol)
	if evalNode(root, values, colIndex, nil, "", nil, nil) {
		t.Fatalf("leaf referencing missing column should not pass")
	}
}

func TestIsRollupFilterValueEmpty(t *testing.T) {
	filter := &ViewFilter{
		Value: &Value{Type: KeyTypeRollup, Rollup: &ValueRollup{Contents: []*Value{{Type: KeyTypeDate}}}},
	}
	if !isRollupFilterValueEmpty(filter) {
		t.Fatalf("rollup filter without an absolute value should be empty")
	}

	filter.RelativeDate = &RelativeDate{Unit: RelativeDateUnitDay, Direction: RelativeDateDirectionThis}
	if isRollupFilterValueEmpty(filter) {
		t.Fatalf("rollup filter with a relative date should not be empty")
	}

	filter.RelativeDate = nil
	filter.Value.Rollup.Contents[0].Date = &ValueDate{Content: 1, IsNotEmpty: true}
	if isRollupFilterValueEmpty(filter) {
		t.Fatalf("rollup filter with an absolute date should not be empty")
	}

	filter.RelativeDate = &RelativeDate{Unit: RelativeDateUnitDay, Direction: RelativeDateDirectionThis}
	filter.Value.Rollup.Contents[0] = &Value{Type: KeyTypeNumber}
	if !isRollupFilterValueEmpty(filter) {
		t.Fatalf("relative date should not configure a non-date rollup filter")
	}
}

func TestRollupRelativeDateFilter(t *testing.T) {
	relationKey := NewKey("relation", "关联", "", KeyTypeRelation)
	relationKey.Relation = &Relation{AvID: "target"}
	rollupKey := NewKey("rollup", "汇总", "", KeyTypeRollup)
	rollupKey.Rollup = &Rollup{RelationKeyID: relationKey.ID, KeyID: "date"}
	attrView := &AttributeView{KeyValues: []*KeyValues{
		{Key: relationKey, Values: []*Value{{
			KeyID: relationKey.ID, BlockID: "source-item", Type: KeyTypeRelation,
			Relation: &ValueRelation{BlockIDs: []string{"target-item"}},
		}}},
		{Key: rollupKey},
	}}

	now := time.Now()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	targetDate := &Value{
		KeyID: "date", BlockID: "target-item", Type: KeyTypeDate,
		Date: &ValueDate{Content: today.AddDate(0, 0, -1).UnixMilli(), IsNotEmpty: true},
	}
	targetView := &AttributeView{KeyValues: []*KeyValues{{Key: NewKey("date", "日期", "", KeyTypeDate), Values: []*Value{targetDate}}}}
	value := &Value{KeyID: rollupKey.ID, BlockID: "source-item", Type: KeyTypeRollup, Rollup: &ValueRollup{}}
	filter := &ViewFilter{
		Qualifier:    FilterQuantifierAny,
		Operator:     FilterOperatorIsLess,
		Value:        &Value{Type: KeyTypeRollup, Rollup: &ValueRollup{Contents: []*Value{{Type: KeyTypeDate}}}},
		RelativeDate: &RelativeDate{Count: 1, Unit: RelativeDateUnitDay, Direction: RelativeDateDirectionThis},
	}

	if !value.Filter(filter, attrView, "source-item", map[string]*RollupRenderContext{}, map[string]*AttributeView{"target": targetView}) {
		t.Fatalf("rollup date before today should pass the relative date filter")
	}
	targetDate.Date.Content = today.AddDate(0, 0, 1).UnixMilli()
	if value.Filter(filter, attrView, "source-item", map[string]*RollupRenderContext{}, map[string]*AttributeView{"target": targetView}) {
		t.Fatalf("future rollup date should not pass the before-today filter")
	}
}

func TestRollupFilterUsesEligibleRelationCount(t *testing.T) {
	relationKey := NewKey("relation", "关联", "", KeyTypeRelation)
	relationKey.Relation = &Relation{AvID: "target"}
	rollupKey := NewKey("rollup", "汇总", "", KeyTypeRollup)
	rollupKey.Rollup = &Rollup{RelationKeyID: relationKey.ID, KeyID: "text"}
	attrView := &AttributeView{KeyValues: []*KeyValues{
		{Key: relationKey, Values: []*Value{{
			KeyID: relationKey.ID, BlockID: "source-item", Type: KeyTypeRelation,
			Relation: &ValueRelation{
				BlockIDs: []string{"target-a", "target-b"},
				Contents: []*Value{
					{BlockID: "target-a", Type: KeyTypeBlock, Block: &ValueBlock{Content: "A"}},
					{BlockID: "target-b", Type: KeyTypeBlock, Block: &ValueBlock{Content: "B"}},
				},
			},
		}}},
		{Key: rollupKey},
	}}
	targetView := &AttributeView{KeyValues: []*KeyValues{{
		Key: NewKey("text", "文本", "", KeyTypeText),
		Values: []*Value{{
			KeyID: "text", BlockID: "target-a", Type: KeyTypeText, Text: &ValueText{Content: "value"},
		}},
	}}}
	value := &Value{KeyID: rollupKey.ID, BlockID: "source-item", Type: KeyTypeRollup, Rollup: &ValueRollup{}}
	filter := &ViewFilter{
		Qualifier: FilterQuantifierAll,
		Operator:  FilterOperatorIsNotEmpty,
		Value:     &Value{Type: KeyTypeRollup, Rollup: &ValueRollup{}},
	}
	contexts := map[string]*RollupRenderContext{
		rollupKey.ID: {EligibleItemIDs: map[string]bool{"target-a": true}},
	}

	if !value.Filter(filter, attrView, "source-item", contexts, map[string]*AttributeView{"target": targetView}) {
		t.Fatal("excluded relation items should not be treated as empty rollup values")
	}
}

func TestDateEndpointFilter(t *testing.T) {
	start := time.Date(2025, time.August, 10, 12, 0, 0, 0, time.Local)
	end := time.Date(2025, time.August, 12, 12, 0, 0, 0, time.Local)
	value := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{
			Content:     start.UnixMilli(),
			IsNotEmpty:  true,
			Content2:    end.UnixMilli(),
			IsNotEmpty2: true,
			HasEndDate:  true,
		},
	}
	startFilterValue := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{Content: start.UnixMilli(), IsNotEmpty: true},
	}
	endFilterValue := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{Content: end.UnixMilli(), IsNotEmpty: true},
	}

	if !value.filter(startFilterValue, nil, nil, FilterOperatorIsEqual, DateEndpointStart) {
		t.Fatalf("start endpoint should match the start date")
	}
	if value.filter(startFilterValue, nil, nil, FilterOperatorIsEqual, DateEndpointEnd) {
		t.Fatalf("end endpoint should not match the start date")
	}
	if !value.filter(endFilterValue, nil, nil, FilterOperatorIsEqual, DateEndpointEnd) {
		t.Fatalf("end endpoint should match the end date")
	}
	if !value.filter(startFilterValue, nil, nil, FilterOperatorIsEqual, DateEndpoint("")) {
		t.Fatalf("missing endpoint should default to the start date")
	}

	value.Date.HasEndDate = false
	if !value.filter(startFilterValue, nil, nil, FilterOperatorIsEqual, DateEndpointEnd) {
		t.Fatalf("end endpoint should fall back to the start date when the end date is disabled")
	}

	value.Date.HasEndDate = true
	value.Date.IsNotEmpty2 = false
	value.Date.Content2 = 0
	if value.filter(startFilterValue, nil, nil, FilterOperatorIsNotEqual, DateEndpointEnd) {
		t.Fatalf("an enabled but empty end date should not participate in ordinary comparisons")
	}
}

func TestDateEndpointRelativeAndBetweenFilter(t *testing.T) {
	now := time.Now()
	today := time.Date(now.Year(), now.Month(), now.Day(), 12, 0, 0, 0, now.Location())
	yesterday := today.AddDate(0, 0, -1)
	value := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{
			Content:     yesterday.UnixMilli(),
			IsNotEmpty:  true,
			Content2:    today.UnixMilli(),
			IsNotEmpty2: true,
			HasEndDate:  true,
		},
	}
	relativeDate := &RelativeDate{Count: 1, Unit: RelativeDateUnitDay, Direction: RelativeDateDirectionThis}
	if value.filter(&Value{Type: KeyTypeDate}, relativeDate, nil, FilterOperatorIsEqual, DateEndpointStart) {
		t.Fatalf("yesterday's start date should not match today")
	}
	if !value.filter(&Value{Type: KeyTypeDate}, relativeDate, nil, FilterOperatorIsEqual, DateEndpointEnd) {
		t.Fatalf("today's end date should match the relative today filter")
	}

	betweenValue := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{
			Content:     today.AddDate(0, 0, -2).UnixMilli(),
			IsNotEmpty:  true,
			Content2:    today.AddDate(0, 0, 2).UnixMilli(),
			IsNotEmpty2: true,
			HasEndDate:  true,
		},
	}
	betweenFilterValue := &Value{
		Type: KeyTypeDate,
		Date: &ValueDate{
			Content:     today.AddDate(0, 0, 1).UnixMilli(),
			IsNotEmpty:  true,
			Content2:    today.AddDate(0, 0, 3).UnixMilli(),
			IsNotEmpty2: true,
			HasEndDate:  true,
		},
	}
	if betweenValue.filter(betweenFilterValue, nil, nil, FilterOperatorIsBetween, DateEndpointStart) {
		t.Fatalf("start endpoint should be outside the comparison boundaries")
	}
	if !betweenValue.filter(betweenFilterValue, nil, nil, FilterOperatorIsBetween, DateEndpointEnd) {
		t.Fatalf("end endpoint should be inside the comparison boundaries")
	}
}

func TestRollupDateEndpointFilter(t *testing.T) {
	relationKey := NewKey("relation", "关联", "", KeyTypeRelation)
	relationKey.Relation = &Relation{AvID: "target"}
	rollupKey := NewKey("rollup", "汇总", "", KeyTypeRollup)
	rollupKey.Rollup = &Rollup{RelationKeyID: relationKey.ID, KeyID: "date"}
	attrView := &AttributeView{KeyValues: []*KeyValues{
		{Key: relationKey, Values: []*Value{{
			KeyID: relationKey.ID, BlockID: "source-item", Type: KeyTypeRelation,
			Relation: &ValueRelation{BlockIDs: []string{"target-item"}},
		}}},
		{Key: rollupKey},
	}}

	start := time.Date(2025, time.August, 10, 12, 0, 0, 0, time.Local)
	end := time.Date(2025, time.August, 12, 12, 0, 0, 0, time.Local)
	targetDate := &Value{
		KeyID: "date", BlockID: "target-item", Type: KeyTypeDate,
		Date: &ValueDate{
			Content:     start.UnixMilli(),
			IsNotEmpty:  true,
			Content2:    end.UnixMilli(),
			IsNotEmpty2: true,
			HasEndDate:  true,
		},
	}
	targetView := &AttributeView{KeyValues: []*KeyValues{{Key: NewKey("date", "日期", "", KeyTypeDate), Values: []*Value{targetDate}}}}

	for _, test := range []struct {
		qualifier FilterQuantifier
		expected  bool
	}{
		{qualifier: FilterQuantifierAny, expected: true},
		{qualifier: FilterQuantifierAll, expected: true},
		{qualifier: FilterQuantifierNone, expected: false},
	} {
		value := &Value{KeyID: rollupKey.ID, BlockID: "source-item", Type: KeyTypeRollup, Rollup: &ValueRollup{}}
		filter := &ViewFilter{
			Qualifier:    test.qualifier,
			Operator:     FilterOperatorIsEqual,
			DateEndpoint: DateEndpointEnd,
			Value: &Value{Type: KeyTypeRollup, Rollup: &ValueRollup{Contents: []*Value{{
				Type: KeyTypeDate,
				Date: &ValueDate{Content: end.UnixMilli(), IsNotEmpty: true},
			}}}},
		}
		actual := value.Filter(filter, attrView, "source-item", map[string]*RollupRenderContext{}, map[string]*AttributeView{"target": targetView})
		if actual != test.expected {
			t.Fatalf("unexpected %s rollup endpoint result: expected %t, got %t", test.qualifier, test.expected, actual)
		}
	}
}

func TestRollupEmptyFiltersWithQuantifiers(t *testing.T) {
	amount := func(itemID string, content float64, isNotEmpty bool) *Value {
		return &Value{KeyID: "amount", BlockID: itemID, Type: KeyTypeNumber,
			Number: &ValueNumber{Content: content, IsNotEmpty: isNotEmpty}}
	}
	// untouched 从未填写，没有保存值；cleared 填写后又被清空，保存的是空值
	target := &AttributeView{ID: "target", KeyValues: []*KeyValues{{
		Key:    NewKey("amount", "Amount", "", KeyTypeNumber),
		Values: []*Value{amount("filled", 10, true), amount("same", 10, true), amount("cleared", 0, false)},
	}}}
	original := []CalcOperator{CalcOperatorNone, CalcOperatorUniqueValues}
	calculated := []CalcOperator{CalcOperatorSum, CalcOperatorCountAll, CalcOperatorAverage}

	for _, test := range []struct {
		calcs       []CalcOperator
		items       []string
		hasEmpty    bool
		hasNotEmpty bool
	}{
		{original, []string{"filled", "same"}, false, true},
		{original, []string{"filled", "untouched"}, true, true},
		{original, []string{"filled", "cleared"}, true, true},
		{original, []string{"cleared"}, true, false},
		{original, nil, true, false},
		{calculated, []string{"filled", "same"}, false, true},
		{calculated, []string{"filled", "untouched", "cleared"}, false, true},
	} {
		for _, calc := range test.calcs {
			for _, filter := range []struct {
				qualifier FilterQuantifier
				operator  FilterOperator
				expected  bool
			}{
				{FilterQuantifierAny, FilterOperatorIsEmpty, test.hasEmpty},
				{FilterQuantifierAny, FilterOperatorIsNotEmpty, test.hasNotEmpty},
				{FilterQuantifierAll, FilterOperatorIsEmpty, !test.hasNotEmpty},
				{FilterQuantifierAll, FilterOperatorIsNotEmpty, !test.hasEmpty},
				{FilterQuantifierNone, FilterOperatorIsEmpty, !test.hasEmpty},
				{FilterQuantifierNone, FilterOperatorIsNotEmpty, !test.hasNotEmpty},
			} {
				name := fmt.Sprintf("%s/%v/%s %s", calc, test.items, filter.qualifier, filter.operator)
				t.Run(name, func(t *testing.T) {
					relation := &ValueRelation{BlockIDs: test.items}
					for _, itemID := range test.items {
						relation.Contents = append(relation.Contents,
							&Value{BlockID: itemID, Type: KeyTypeBlock, Block: &ValueBlock{Content: itemID}})
					}
					attrView := &AttributeView{KeyValues: []*KeyValues{
						{Key: &Key{ID: "relation", Type: KeyTypeRelation, Relation: &Relation{AvID: target.ID}},
							Values: []*Value{{KeyID: "relation", BlockID: "row", Type: KeyTypeRelation, Relation: relation}}},
						{Key: &Key{ID: "rollup", Type: KeyTypeRollup, Rollup: &Rollup{
							RelationKeyID: "relation", KeyID: "amount", Calc: &RollupCalc{Operator: calc}}}},
					}}
					value := &Value{KeyID: "rollup", BlockID: "row", Type: KeyTypeRollup, Rollup: &ValueRollup{}}
					viewFilter := &ViewFilter{Column: "rollup", Qualifier: filter.qualifier, Operator: filter.operator,
						Value: &Value{Type: KeyTypeRollup, Rollup: &ValueRollup{}}}
					actual := value.Filter(viewFilter, attrView, "row", map[string]*RollupRenderContext{},
						map[string]*AttributeView{target.ID: target})
					if actual != filter.expected {
						t.Fatalf("expected %t, got %t", filter.expected, actual)
					}
					if 0 == len(test.items) {
						// 从未编辑过的关联字段没有保存值，筛选结果应与清空关联后一致。
						attrView.KeyValues[0].Values = nil
						actual = value.Filter(viewFilter, attrView, "row", nil, map[string]*AttributeView{target.ID: target})
						if actual != filter.expected {
							t.Fatalf("missing relation: expected %t, got %t", filter.expected, actual)
						}
					}
				})
			}
		}
	}
}

func TestRemoveFiltersByColumn(t *testing.T) {
	// 树结构：root(AND) → [leaf(c1), group(OR) → [leaf(c2), leaf(c1)]]
	root := group(FilterCombinationAnd, leaf("c1"), group(FilterCombinationOr, leaf("c2"), leaf("c1")))
	got := RemoveFiltersByColumn([]*ViewFilter{root}, "c1")
	if len(got) != 1 {
		t.Fatalf("root should survive, got %d", len(got))
	}
	root = got[0]
	// 顶层 c1 叶子被删，root 只剩 OR 组（其内 c1 也被删，只剩 c2）
	if len(root.Filters) != 1 {
		t.Fatalf("root should have 1 child after prune, got %d", len(root.Filters))
	}
	if !root.Filters[0].IsGroup() {
		t.Fatalf("remaining child should still be group")
	}
	if len(root.Filters[0].Filters) != 1 || root.Filters[0].Filters[0].Column != "c2" {
		t.Fatalf("OR group should retain only c2 leaf")
	}

	// 删除导致分组变空 → 分组被裁剪
	root2 := group(FilterCombinationAnd, leaf("c1"), group(FilterCombinationOr, leaf("c1")))
	got = RemoveFiltersByColumn([]*ViewFilter{root2}, "c1")
	if len(got) != 0 {
		t.Fatalf("root whose all children pruned should be dropped, got %d", len(got))
	}
}

func TestRemoveSelectOptionFromFilters(t *testing.T) {
	sel := &ViewFilter{Column: "c1", Operator: FilterOperatorContains, Value: &Value{
		Type:    KeyTypeSelect,
		MSelect: []*ValueSelect{{Content: "A", Color: "1"}, {Content: "B", Color: "2"}},
	}}
	root := group(FilterCombinationAnd, sel)
	got := RemoveSelectOptionFromFilters([]*ViewFilter{root}, "c1", "A")
	if len(got) != 1 || len(got[0].Filters) != 1 {
		t.Fatalf("filter should survive after removing one option")
	}
	remaining := got[0].Filters[0].Value.MSelect
	if len(remaining) != 1 || remaining[0].Content != "B" {
		t.Fatalf("option A should be removed, got %v", remaining)
	}

	// 删除最后一个选项 → 叶子被移除
	got = RemoveSelectOptionFromFilters([]*ViewFilter{root}, "c1", "A")
	got = RemoveSelectOptionFromFilters(got, "c1", "B")
	if len(got) != 0 {
		t.Fatalf("filter with no options left should be removed, got %d", len(got))
	}
}

func TestSelectFilterWithMultipleOptions(t *testing.T) {
	filter := &ViewFilter{
		Value: &Value{
			Type:    KeyTypeSelect,
			MSelect: []*ValueSelect{{Content: "A"}, {Content: "B"}},
		},
	}
	tests := []struct {
		name     string
		operator FilterOperator
		content  string
		expected bool
	}{
		{name: "contains first option", operator: FilterOperatorContains, content: "A", expected: true},
		{name: "contains second option", operator: FilterOperatorContains, content: "B", expected: true},
		{name: "contains no option", operator: FilterOperatorContains, content: "C", expected: false},
		{name: "does not contain first option", operator: FilterOperatorDoesNotContain, content: "A", expected: false},
		{name: "does not contain second option", operator: FilterOperatorDoesNotContain, content: "B", expected: false},
		{name: "does not contain any option", operator: FilterOperatorDoesNotContain, content: "C", expected: true},
		{name: "legacy equal operator", operator: FilterOperatorIsEqual, content: "B", expected: true},
		{name: "legacy not equal operator", operator: FilterOperatorIsNotEqual, content: "C", expected: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			filter.Operator = test.operator
			value := &Value{
				Type:    KeyTypeSelect,
				MSelect: []*ValueSelect{{Content: test.content}},
			}
			if actual := value.Filter(filter, nil, "", nil, nil); test.expected != actual {
				t.Fatalf("unexpected filter result: got %t, want %t", actual, test.expected)
			}
		})
	}
}

func TestExactRelationFilter(t *testing.T) {
	value := &Value{
		Type: KeyTypeRelation,
		Relation: &ValueRelation{
			BlockIDs: []string{"row-a", "row-b"},
			Contents: []*Value{{Type: KeyTypeBlock, Block: &ValueBlock{Content: "同名主键"}}},
		},
	}
	filter := &ViewFilter{
		Operator: FilterOperatorContainsAnyItem,
		Value: &Value{
			Type:     KeyTypeRelation,
			Relation: &ValueRelation{BlockIDs: []string{"row-b", "row-c"}},
		},
	}
	if !value.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("relation containing a selected row ID should pass")
	}

	filter.Operator = FilterOperatorDoesNotContainAnyItem
	if value.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("relation containing a selected row ID should fail the negative operator")
	}

	filter.Value.Relation.BlockIDs = []string{"row-c"}
	if !value.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("relation without selected row IDs should pass the negative operator")
	}

	filter.Operator = FilterOperatorContainsAnyItem
	if value.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("relation without selected row IDs should fail the positive operator")
	}

	filter.Value.Relation.BlockIDs = nil
	if !value.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("an unconfigured exact relation filter should be ignored")
	}

	filter.Value.Relation.BlockIDs = []string{"row-c"}
	filter.Operator = FilterOperatorDoesNotContainAnyItem
	emptyValue := &Value{Type: KeyTypeRelation}
	if !emptyValue.Filter(filter, nil, "", nil, nil) {
		t.Fatalf("an empty relation should pass the negative exact operator")
	}
}

func TestExactRelationFilterWithMissingCell(t *testing.T) {
	filter := &ViewFilter{
		Column:   "relation",
		Operator: FilterOperatorDoesNotContainAnyItem,
		Value: &Value{
			Type:     KeyTypeRelation,
			Relation: &ValueRelation{BlockIDs: []string{"row-a"}},
		},
	}
	columnIndexes := map[string]int{"relation": 0}
	if !evalNode(filter, []*Value{nil}, columnIndexes, nil, "", nil, nil) {
		t.Fatalf("a missing relation cell should pass the negative exact operator")
	}
	if !evalNode(filter, nil, columnIndexes, nil, "", nil, nil) {
		t.Fatalf("an absent relation value should pass the negative exact operator")
	}

	filter.Operator = FilterOperatorContainsAnyItem
	if evalNode(filter, []*Value{nil}, columnIndexes, nil, "", nil, nil) {
		t.Fatalf("a missing relation cell should fail the positive exact operator")
	}

	filter.Value.Relation.BlockIDs = nil
	if !evalNode(filter, []*Value{nil}, columnIndexes, nil, "", nil, nil) {
		t.Fatalf("an unconfigured exact filter should be ignored for a missing relation cell")
	}
}

func TestViewFilterGetAffectValueRelation(t *testing.T) {
	key := &Key{ID: "relation", Type: KeyTypeRelation}
	filter := &ViewFilter{
		Operator: FilterOperatorContainsAnyItem,
		Value: &Value{
			Type:     KeyTypeRelation,
			Relation: &ValueRelation{BlockIDs: []string{"row-a", "row-b"}},
		},
	}

	value, allowNearItem := filter.GetAffectValue(key, "new-row")
	if allowNearItem || nil == value || nil == value.Relation ||
		1 != len(value.Relation.BlockIDs) || "row-a" != value.Relation.BlockIDs[0] {
		t.Fatalf("exact relation filter should fill the first selected item, got %#v", value)
	}

	filter.Operator = FilterOperatorDoesNotContainAnyItem
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || allowNearItem {
		t.Fatalf("negative exact relation filter should not fill or use a near item")
	}

	filter.Operator = FilterOperatorContains
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || !allowNearItem {
		t.Fatalf("keyword relation filter should use a near item")
	}

	filter.Operator = FilterOperatorDoesNotContain
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || allowNearItem {
		t.Fatalf("negative keyword relation filter should not fill or use a near item")
	}

	filter.Operator = FilterOperatorIsEmpty
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || allowNearItem {
		t.Fatalf("empty relation filter should leave the relation unset")
	}

	filter.Operator = FilterOperatorIsNotEmpty
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || !allowNearItem {
		t.Fatalf("non-empty relation filter should use a near item")
	}
}

func TestViewFilterGetAffectValueDate(t *testing.T) {
	location, err := time.LoadLocation("America/New_York")
	if nil != err {
		t.Skipf("load time zone failed: %s", err)
	}
	originalLocal := time.Local
	time.Local = location
	defer func() {
		time.Local = originalLocal
	}()

	start := time.Date(2026, time.March, 8, 0, 0, 0, 0, location)
	key := &Key{ID: "date", Type: KeyTypeDate, Date: &Date{FillSpecificTime: false}}
	filter := &ViewFilter{
		Operator: FilterOperatorIsGreater,
		Value: &Value{
			Type: KeyTypeDate,
			Date: &ValueDate{Content: start.UnixMilli(), IsNotEmpty: true},
		},
	}

	value, allowNearItem := filter.GetAffectValue(key, "new-row")
	expected := start.AddDate(0, 0, 1)
	if allowNearItem || nil == value || nil == value.Date || expected.UnixMilli() != value.Date.Content {
		t.Fatalf("greater date filter should fill the next calendar day, got %#v", value)
	}
	if !value.Date.IsNotTime {
		t.Fatalf("date default should follow the field-specific time setting")
	}

	key.Date.FillSpecificTime = true
	value, _ = filter.GetAffectValue(key, "new-row")
	if value.Date.IsNotTime {
		t.Fatalf("date default should include time when configured")
	}

	filter.Operator = FilterOperatorIsNotEqual
	value, allowNearItem = filter.GetAffectValue(key, "new-row")
	if nil != value || allowNearItem {
		t.Fatalf("not-equal date filter should not fill or use a near item")
	}
}

func TestRemoveRelationItemsFromFilters(t *testing.T) {
	exact := func(column string, operator FilterOperator, blockIDs ...string) *ViewFilter {
		return &ViewFilter{
			Column:   column,
			Operator: operator,
			Value: &Value{
				Type:     KeyTypeRelation,
				Relation: &ValueRelation{BlockIDs: blockIDs},
			},
		}
	}
	keyword := exact("relation", FilterOperatorContains, "同名主键")
	root := group(FilterCombinationAnd,
		exact("relation", FilterOperatorContainsAnyItem, "row-a", "row-b"),
		group(FilterCombinationOr, exact("relation", FilterOperatorDoesNotContainAnyItem, "row-a")),
		keyword,
	)

	got, changed := RemoveRelationItemsFromFilters([]*ViewFilter{root}, "relation", []string{"row-a"})
	if !changed || 1 != len(got) || 2 != len(got[0].Filters) {
		t.Fatalf("expected the deleted row ID and emptied nested group to be pruned")
	}
	remaining := got[0].Filters[0].Value.Relation.BlockIDs
	if 1 != len(remaining) || "row-b" != remaining[0] {
		t.Fatalf("unexpected remaining exact relation IDs: %v", remaining)
	}
	if got[0].Filters[1] != keyword {
		t.Fatalf("keyword relation filter should remain unchanged")
	}
}

func TestRemoveExactRelationFiltersByColumn(t *testing.T) {
	exact := &ViewFilter{
		Column:   "relation",
		Operator: FilterOperatorContainsAnyItem,
		Value:    &Value{Type: KeyTypeRelation, Relation: &ValueRelation{BlockIDs: []string{"row-a"}}},
	}
	keyword := &ViewFilter{
		Column:   "relation",
		Operator: FilterOperatorContains,
		Value:    &Value{Type: KeyTypeRelation, Relation: &ValueRelation{BlockIDs: []string{"主键"}}},
	}
	got, changed := RemoveExactRelationFiltersByColumn(
		[]*ViewFilter{group(FilterCombinationAnd, exact, keyword)}, "relation")
	if !changed || 1 != len(got) || 1 != len(got[0].Filters) || got[0].Filters[0] != keyword {
		t.Fatalf("only exact filters for the retargeted relation column should be removed")
	}

}

func TestAttributeViewRemoveRelationFilterItems(t *testing.T) {
	exact := func(column string, blockIDs ...string) *ViewFilter {
		return &ViewFilter{
			Column:   column,
			Operator: FilterOperatorContainsAnyItem,
			Value: &Value{
				Type:     KeyTypeRelation,
				Relation: &ValueRelation{BlockIDs: blockIDs},
			},
		}
	}
	attrView := &AttributeView{
		KeyValues: []*KeyValues{
			{Key: &Key{ID: "target-relation", Type: KeyTypeRelation, Relation: &Relation{AvID: "target"}}},
			{Key: &Key{ID: "other-relation", Type: KeyTypeRelation, Relation: &Relation{AvID: "other"}}},
		},
		Views: []*View{
			{Filters: []*ViewFilter{group(FilterCombinationAnd,
				exact("target-relation", "row-a"),
				exact("other-relation", "row-a"),
			)}},
		},
	}
	if !attrView.RemoveRelationFilterItems("target", []string{"row-a"}) {
		t.Fatalf("removing a selected target row should report a filter change")
	}
	filters := attrView.Views[0].Filters
	if 1 != len(filters) || 1 != len(filters[0].Filters) ||
		"other-relation" != filters[0].Filters[0].Column {
		t.Fatalf("only filters for relation columns pointing to the target database should change")
	}

	if !attrView.RemoveRelationFilterItems("other", []string{"row-a"}) {
		t.Fatalf("removing the final selected row should report a filter change")
	}
	if 1 != len(attrView.Views[0].Filters) || !attrView.Views[0].Filters[0].IsGroup() ||
		0 != len(attrView.Views[0].Filters[0].Filters) {
		t.Fatalf("an emptied filter tree should retain an empty AND root group")
	}
}

func TestRenameSelectOptionInFilters(t *testing.T) {
	sel := &ViewFilter{Column: "c1", Operator: FilterOperatorContains, Value: &Value{
		Type:    KeyTypeMSelect,
		MSelect: []*ValueSelect{{Content: "old", Color: "1"}},
	}}
	nestedSel := &ViewFilter{Column: "c1", Value: &Value{Type: KeyTypeSelect, MSelect: []*ValueSelect{{Content: "old", Color: "1"}}}}
	root := group(FilterCombinationAnd, sel, group(FilterCombinationOr, nestedSel))
	RenameSelectOptionInFilters([]*ViewFilter{root}, "c1", "old", "new", "3")
	if root.Filters[0].Value.MSelect[0].Content != "new" || root.Filters[0].Value.MSelect[0].Color != "3" {
		t.Fatalf("top-level leaf option not renamed")
	}
	nested := root.Filters[1].Filters[0].Value.MSelect[0]
	if nested.Content != "new" || nested.Color != "3" {
		t.Fatalf("nested leaf option not renamed")
	}
}

func TestCloneFilters(t *testing.T) {
	endpointLeaf := leaf("c1")
	endpointLeaf.DateEndpoint = DateEndpointEnd
	endpointLeaf.ValueSource = ValueSourceRendered
	endpointLeaf.Value.Text = &ValueText{Content: "original"}
	endpointLeaf.RelativeDate = &RelativeDate{Count: 1, Unit: RelativeDateUnitDay}
	original := []*ViewFilter{group(FilterCombinationAnd, endpointLeaf, group(FilterCombinationOr, leaf("c2")))}
	cloned := CloneFilters(original)
	if len(cloned) != len(original) {
		t.Fatalf("clone length mismatch")
	}
	// 修改克隆不应影响原对象
	cloned[0].Filters[0].Column = "mutated"
	if original[0].Filters[0].Column == "mutated" {
		t.Fatalf("clone should be deep: original leaf column should not change")
	}
	// 嵌套分组也应深拷贝
	if len(cloned[0].Filters[1].Filters) != 1 {
		t.Fatalf("nested group children not cloned")
	}
	if DateEndpointEnd != cloned[0].Filters[0].DateEndpoint {
		t.Fatalf("date endpoint not cloned")
	}
	if ValueSourceRendered != cloned[0].Filters[0].ValueSource {
		t.Fatalf("value source not cloned")
	}
	cloned[0].Filters[0].Value.Text.Content = "changed"
	cloned[0].Filters[0].RelativeDate.Count = 2
	if "original" != original[0].Filters[0].Value.Text.Content || 1 != original[0].Filters[0].RelativeDate.Count {
		t.Fatal("filter values and relative dates should be deeply cloned")
	}
}

func TestFilterByRenderedValue(t *testing.T) {
	value := &Value{
		Type:            KeyTypeNumber,
		Number:          &ValueNumber{Content: 10, IsNotEmpty: true},
		RenderedContent: "high",
	}
	filter := &ViewFilter{
		ValueSource: ValueSourceRendered,
		Operator:    FilterOperatorContains,
		Value:       &Value{Type: KeyTypeTemplate, Template: &ValueTemplate{Content: "igh"}},
	}
	if !evalLeaf(filter, []*Value{value}, 0, nil, "item", nil, nil) {
		t.Fatal("rendered value should satisfy the template filter")
	}

	filter.Value = &Value{Type: KeyTypeText, Text: &ValueText{Content: "igh"}}
	if !evalLeaf(filter, []*Value{value}, 0, nil, "item", nil, nil) {
		t.Fatal("rendered value should normalize legacy non-template filter inputs")
	}

	value.RenderedContent = "10"
	filter.Operator = FilterOperatorIsEqual
	filter.Value = &Value{Type: KeyTypeNumber, Number: &ValueNumber{Content: 10, IsNotEmpty: true}}
	if !evalLeaf(filter, []*Value{value}, 0, nil, "item", nil, nil) {
		t.Fatal("rendered value should normalize legacy numeric inputs like the template data model")
	}
}

func TestPruneInvalidColumnFilters(t *testing.T) {
	valid := map[string]bool{"c1": true, "c2": true}
	root := group(FilterCombinationAnd,
		leaf("c1"),
		leaf("cx"), // 失效列
		group(FilterCombinationOr, leaf("c2"), leaf("cy")), // cy 失效
	)
	got, changed := PruneInvalidColumnFilters([]*ViewFilter{root}, valid)
	if !changed {
		t.Fatalf("should report changed")
	}
	if len(got) != 1 {
		t.Fatalf("root should survive")
	}
	root = got[0]
	if len(root.Filters) != 2 {
		t.Fatalf("invalid leaf should be pruned, got %d children", len(root.Filters))
	}
	// OR 组只剩 c2
	if len(root.Filters[1].Filters) != 1 || root.Filters[1].Filters[0].Column != "c2" {
		t.Fatalf("OR group should retain only valid c2")
	}

	// 整组失效 → 被裁剪
	root2 := group(FilterCombinationAnd, leaf("cx"), group(FilterCombinationOr, leaf("cy")))
	got, changed = PruneInvalidColumnFilters([]*ViewFilter{root2}, valid)
	if len(got) != 0 || !changed {
		t.Fatalf("fully-invalid root should be dropped")
	}

	// 原本就是空的根组（无筛选条件视图的合法状态）不应报告 changed，否则会误触发保存
	emptyRoot := group(FilterCombinationAnd) // Filters 为 nil
	got, changed = PruneInvalidColumnFilters([]*ViewFilter{emptyRoot}, valid)
	if changed {
		t.Fatalf("originally empty group should not report changed")
	}
	if len(got) != 0 {
		t.Fatalf("empty group should be pruned, got %d", len(got))
	}
}

func TestRemapFilterColumns(t *testing.T) {
	keyIDMap := map[string]string{"c1": "n1", "c2": "n2"}
	root := group(FilterCombinationAnd, leaf("c1"), group(FilterCombinationOr, leaf("c2")))
	remapFilterColumns([]*ViewFilter{root}, keyIDMap)
	if root.Filters[0].Column != "n1" {
		t.Fatalf("top-level leaf column not remapped")
	}
	if root.Filters[1].Filters[0].Column != "n2" {
		t.Fatalf("nested leaf column not remapped")
	}
}

func TestUpgradeSpec5(t *testing.T) {
	// spec 4 + 扁平叶子 → 包装成根组
	av4 := &AttributeView{Spec: 4, Views: []*View{{Filters: []*ViewFilter{leaf("c1"), leaf("c2")}}}}
	UpgradeSpec(av4)
	if av4.Spec != PlainTextSpec {
		t.Fatalf("spec should be upgraded to %d, got %d", PlainTextSpec, av4.Spec)
	}
	filters := av4.Views[0].Filters
	if len(filters) != 1 || !filters[0].IsGroup() || FilterCombinationAnd != filters[0].Combination {
		t.Fatalf("flat filters should be wrapped as AND root")
	}
	if len(filters[0].Filters) != 2 {
		t.Fatalf("original leaves should be preserved, got %d", len(filters[0].Filters))
	}

	// 已是 spec 5 + 根组 → 不再处理
	existingRoot := group(FilterCombinationOr, leaf("c1"))
	av5 := &AttributeView{Spec: 5, Views: []*View{{Filters: []*ViewFilter{existingRoot}}}}
	UpgradeSpec(av5)
	if av5.Views[0].Filters[0] != existingRoot {
		t.Fatalf("already-rooted spec5 should not be re-wrapped")
	}

	// 空 filters → 包装成空 AND 根组
	avEmpty := &AttributeView{Spec: 4, Views: []*View{{Filters: []*ViewFilter{}}}}
	UpgradeSpec(avEmpty)
	filters = avEmpty.Views[0].Filters
	if len(filters) != 1 || !filters[0].IsGroup() {
		t.Fatalf("empty filters should become empty AND root group")
	}
}

func TestNumberFilterEmptyAndZero(t *testing.T) {
	empty := &Value{Type: KeyTypeNumber, Number: &ValueNumber{}}
	zero := &Value{Type: KeyTypeNumber, Number: &ValueNumber{IsNotEmpty: true}}
	for op, threshold := range map[FilterOperator]float64{
		FilterOperatorIsGreater: -10, FilterOperatorIsGreaterOrEqual: 0,
		FilterOperatorIsLess: 10, FilterOperatorIsLessOrEqual: 0,
	} {
		other := &Value{Type: KeyTypeNumber, Number: &ValueNumber{Content: threshold, IsNotEmpty: true}}
		if empty.filter(other, nil, nil, op, "") || !zero.filter(other, nil, nil, op, "") {
			t.Errorf("%s %v should match zero but exclude empty cells", op, threshold)
		}
		if !empty.filter(empty, nil, nil, op, "") {
			t.Errorf("unset threshold should not filter for %s", op)
		}
	}
	if !empty.filter(zero, nil, nil, FilterOperatorIsNotEqual, "") || !empty.filter(nil, nil, nil, FilterOperatorIsEmpty, "") {
		t.Fatal("an empty cell should remain empty and unequal to zero")
	}
}

func TestTemplateFilterComparison(t *testing.T) {
	for _, tc := range []struct {
		left, right string
		op          FilterOperator
		want        bool
	}{
		{"9", "10", FilterOperatorIsGreater, false},
		{"120", "10", FilterOperatorIsGreater, true},
		{"12345.5", "5", FilterOperatorIsLess, false},
		{"-10", "-2", FilterOperatorIsLess, true},
		{"10", "10.0", FilterOperatorIsGreaterOrEqual, true},
		{"10.0", "10", FilterOperatorIsLessOrEqual, true},
		{"10.0", "10", FilterOperatorIsEqual, false},
		{"v9", "v10", FilterOperatorIsGreater, true},
		{" 1e2 ", "99", FilterOperatorIsGreater, true},
		{"apple", "banana", FilterOperatorIsLess, true},
		{"9", " ", FilterOperatorIsLess, true},
	} {
		value := &Value{Type: KeyTypeTemplate, Template: &ValueTemplate{Content: tc.left}}
		filter := &ViewFilter{Operator: tc.op, Value: &Value{Type: KeyTypeTemplate, Template: &ValueTemplate{Content: tc.right}}}
		if got := value.Filter(filter, nil, "", nil, nil); got != tc.want {
			t.Errorf("%q %s %q = %t, want %t", tc.left, tc.op, tc.right, got, tc.want)
		}
		filter.ValueSource = ValueSourceRendered
		rendered := &Value{Type: KeyTypeText, Text: &ValueText{Content: "original"}, RenderedContent: tc.left}
		if got := evalLeaf(filter, []*Value{rendered}, 0, nil, "item", nil, nil); got != tc.want {
			t.Errorf("rendered %q %s %q = %t, want %t", tc.left, tc.op, tc.right, got, tc.want)
		}
	}
}
