// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"fmt"
	"iter"
	"math"
	"math/big"
	"slices"
	"sort"
	"time"

	"github.com/88250/lute/ast"
)

// ChartSettings 仅持久化字段绑定和统计方式，引用已删除的字段时保留 ID，以支持撤销。
type ChartSettings struct {
	Type        string `json:"type"`
	GroupKeyID  string `json:"groupKeyID"`
	DateUnit    string `json:"dateUnit"`
	Aggregate   string `json:"aggregate"`
	NumberKeyID string `json:"numberKeyID"`
}

type ChartPoint struct {
	Name    string  `json:"name"`
	Value   float64 `json:"value"`
	Samples int64   `json:"samples,omitempty"`
}

type Chart struct {
	*Table
	Settings ChartSettings `json:"chart"`
	Points   []ChartPoint  `json:"chartPoints,omitempty"`
}

func (*Chart) GetType() LayoutType { return LayoutTypeChart }

func NewChartView() *View {
	view := NewTableView()
	view.Name = GetAttributeViewI18n("chart")
	view.LayoutType = LayoutTypeChart
	view.Chart = NewChartSettings()
	return view
}

func NewChartSettings() *ChartSettings {
	return &ChartSettings{Type: "bar", Aggregate: "count", DateUnit: "month"}
}

func (s *ChartSettings) Valid() bool {
	return s != nil && (s.Type == "bar" || s.Type == "line" || s.Type == "pie") &&
		(s.Aggregate == "count" || s.Aggregate == "sum" || s.Aggregate == "average") &&
		(s.DateUnit == "day" || s.DateUnit == "month" || s.DateUnit == "year") &&
		(s.GroupKeyID == "" || ast.IsNodeIDPattern(s.GroupKeyID)) &&
		(s.NumberKeyID == "" || ast.IsNodeIDPattern(s.NumberKeyID))
}

func IsChartGroupType(typ KeyType) bool {
	return typ == KeyTypeSelect || typ == KeyTypeMSelect || typ == KeyTypeText || IsCalendarDateType(typ)
}

func chartGroups(value *Value, typ KeyType, dateUnit string) []string {
	if IsCalendarDateType(typ) {
		start, _, ok := CalendarInterval(value, time.Local)
		if !ok {
			return nil
		}
		layout := "2006-01"
		switch dateUnit {
		case "day":
			layout = "2006-01-02"
		case "year":
			layout = "2006"
		}
		return []string{time.UnixMilli(start).Format(layout)}
	}
	if value != nil {
		if typ == KeyTypeText {
			return []string{value.String(false)}
		}
		var names []string
		for _, option := range value.MSelect {
			if option != nil && option.Content != "" && !slices.Contains(names, option.Content) {
				names = append(names, option.Content)
			}
		}
		if len(names) > 0 {
			return names
		}
	}
	return []string{""}
}

// AggregateRows 在访问限制和视图筛选之后处理完整行集；响应只携带汇总值。
func (chart *Chart) AggregateRows() error {
	rows := chart.Rows
	chart.Rows = []*TableRow{}
	chart.RowCount = len(rows)
	return chart.aggregate(func(yield func(*Value, *Value) bool) {
		for _, row := range rows {
			var number *Value
			if chart.Settings.Aggregate != "count" {
				number = row.GetValue(chart.Settings.NumberKeyID)
			}
			if !yield(row.GetValue(chart.Settings.GroupKeyID), number) {
				return
			}
		}
	})
}

// AggregateDetachedValues 为无筛选的独立条目直接读取绑定的原始字段，避免构造每行的所有单元格。
// 绑定块和自动日期仍需查询索引，交由完整渲染流程处理。
func (chart *Chart) AggregateDetachedValues(database *AttributeView) (bool, error) {
	group := chart.GetColumn(chart.Settings.GroupKeyID)
	if group != nil && (group.Type == KeyTypeCreated || group.Type == KeyTypeUpdated) {
		return false, nil
	}
	primary := database.GetBlockKeyValues()
	if primary == nil {
		return false, nil
	}
	seen := make(map[string]bool, len(primary.Values))
	for _, row := range primary.Values {
		if row == nil || !row.IsDetached || row.Block == nil || seen[row.BlockID] {
			return false, nil
		}
		seen[row.BlockID] = true
	}
	chart.RowCount = len(primary.Values)
	values := func(keyID string) map[string]*Value {
		kv, _ := database.GetKeyValues(keyID)
		if kv == nil {
			return nil
		}
		ret := make(map[string]*Value, len(kv.Values))
		for _, value := range kv.Values {
			if value != nil && ret[value.BlockID] == nil {
				ret[value.BlockID] = value
			}
		}
		return ret
	}
	return true, chart.aggregate(func(yield func(*Value, *Value) bool) {
		groupValues := values(chart.Settings.GroupKeyID)
		var numbers map[string]*Value
		if chart.Settings.Aggregate != "count" {
			numbers = values(chart.Settings.NumberKeyID)
		}
		for _, row := range primary.Values {
			if !yield(groupValues[row.BlockID], numbers[row.BlockID]) {
				return
			}
		}
	})
}

func (chart *Chart) aggregate(values iter.Seq2[*Value, *Value]) error {
	chart.Points = nil
	s := chart.Settings
	group := chart.GetColumn(s.GroupKeyID)
	if group == nil || !IsChartGroupType(group.Type) {
		return nil
	}
	if s.Aggregate != "count" {
		number := chart.GetColumn(s.NumberKeyID)
		if number == nil || number.Type != KeyTypeNumber {
			return nil
		}
	}
	type bucket struct {
		sum   big.Rat
		count int64
	}
	buckets := map[string]*bucket{}
	var amount big.Rat
	for groupValue, number := range values {
		if s.Aggregate != "count" {
			if number == nil || number.Number == nil || !number.Number.IsNotEmpty {
				continue
			}
			if amount.SetFloat64(number.Number.Content) == nil {
				return fmt.Errorf("non-finite chart value")
			}
		}
		for _, name := range chartGroups(groupValue, group.Type, s.DateUnit) {
			b := buckets[name]
			if b == nil {
				b = &bucket{}
				buckets[name] = b
			}
			b.count++
			if s.Aggregate != "count" {
				b.sum.Add(&b.sum, &amount)
			}
		}
	}
	for name, b := range buckets {
		result := float64(b.count)
		if s.Aggregate != "count" {
			// 最后舍入，避免中间和溢出或相消时丢失较小的数值。
			if s.Aggregate == "average" {
				b.sum.Quo(&b.sum, amount.SetInt64(b.count))
			}
			result, _ = b.sum.Float64()
		}
		if math.IsInf(result, 0) || math.IsNaN(result) {
			return fmt.Errorf("chart aggregate exceeds numeric range")
		}
		point := ChartPoint{Name: name, Value: result}
		if s.Aggregate == "average" {
			point.Samples = b.count
		}
		chart.Points = append(chart.Points, point)
	}
	sort.Slice(chart.Points, func(i, j int) bool { return chart.Points[i].Name < chart.Points[j].Name })
	return nil
}

func (view *View) validateChartLayout() error {
	if view == nil {
		return nil
	}
	if view.LayoutType == LayoutTypeChart {
		if view.Table == nil || view.Table.BaseLayout == nil || view.Chart == nil {
			return &MissingLayoutError{Type: LayoutTypeChart, ViewID: view.ID}
		}
		for _, column := range view.Table.Columns {
			if column == nil || column.BaseField == nil {
				return fmt.Errorf("invalid chart field in view [%s]", view.ID)
			}
		}
	}
	if view.Chart != nil && !view.Chart.Valid() {
		return fmt.Errorf("invalid chart settings in view [%s]", view.ID)
	}
	for _, group := range view.Groups {
		if err := group.validateChartLayout(); err != nil {
			return err
		}
	}
	return nil
}

func (view *View) hasChart() bool {
	return view != nil && (view.Chart != nil || view.LayoutType == LayoutTypeChart || slices.ContainsFunc(view.Groups, (*View).hasChart))
}
