// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"fmt"
	"slices"
	"time"
)

// TimelineSettings 保存时间线的字段绑定和显示设置；缩放级别、浏览窗口由各编辑器独立维护。
type TimelineSettings struct {
	DateKeyID        string `json:"dateKeyID"`
	EndDateKeyID     string `json:"endDateKeyID,omitempty"`
	ColorKeyID       string `json:"colorKeyID"`
	DisplayFieldName bool   `json:"displayFieldName,omitempty"`
}

type LayoutTimeline struct {
	*LayoutTable
	Settings TimelineSettings `json:"settings"`
}

type Timeline struct {
	*Table
	// 无日期条目只供独立的待安排列表读取，不进入常规时间线响应。
	UndatedRows []*TableRow `json:"-"`
}

func (*Timeline) GetType() LayoutType { return LayoutTypeTimeline }

func (view *View) hasTimeline() bool {
	return view != nil && (view.Timeline != nil || view.LayoutType == LayoutTypeTimeline || slices.ContainsFunc(view.Groups, (*View).hasTimeline))
}

func NewTimelineView() *View {
	view := NewTableView()
	view.Name = GetAttributeViewI18n("timeline")
	view.LayoutType = LayoutTypeTimeline
	view.Timeline = &LayoutTimeline{LayoutTable: view.Table, Settings: TimelineSettings{}}
	view.Table = nil
	return view
}

// maxTimelineRangeDays 覆盖五年度缩放及导航留白，仍限制单次响应可读取的日期范围。
const maxTimelineRangeDays = 3660

// TimelineRange 使用客户端时区的半开日期区间 [start, end)，不写入数据库或共享视图设置。
type TimelineRange struct {
	Start    int64  `json:"start"`
	End      int64  `json:"end"`
	TimeZone string `json:"timeZone"`
}

func (r *TimelineRange) Location() (*time.Location, error) {
	if nil == r {
		return time.Local, nil
	}
	// 年界附近的网格可包含上一年或下一年的日期。
	if r.Start >= r.End || r.Start < time.Date(0, 12, 1, 0, 0, 0, 0, time.UTC).UnixMilli() ||
		r.End > time.Date(10000, 2, 1, 0, 0, 0, 0, time.UTC).UnixMilli() ||
		r.End-r.Start > int64(maxTimelineRangeDays*24*time.Hour/time.Millisecond) || r.TimeZone == "" {
		return nil, fmt.Errorf("invalid timeline range")
	}
	return time.LoadLocation(r.TimeZone)
}

// FilterTimelineRows 在筛选和排序之后按区间交集取条目，不受表格页大小影响。
func FilterTimelineRows(timeline *Timeline, dateRange *TimelineRange, targetItemID string) error {
	location, err := dateRange.Location()
	if nil != err {
		return err
	}
	timeline.TimelineRange = dateRange
	timeline.TimelineTargetDate = nil
	timeline.UndatedRows = nil
	key := timeline.GetColumn(timeline.Timeline.DateKeyID)
	if nil == key || !IsCalendarDateType(key.Type) {
		timeline.Rows = []*TableRow{}
		timeline.RowCount = 0
		return nil
	}
	readStart := calendarColumnReader(key, location)
	var readEnd func(*TableRow) *Value
	if endID := timeline.Timeline.EndDateKeyID; endID != "" && endID != key.ID {
		readEnd = calendarColumnReader(timeline.GetColumn(endID), location)
	}
	rows := make([]*TableRow, 0, len(timeline.Rows))
	canSchedule := key.Type == KeyTypeDate && key.RenderTemplate == ""
	for _, row := range timeline.Rows {
		value := readStart(row)
		var start, end int64
		var ok bool
		if readEnd == nil {
			start, end, ok = CalendarInterval(value, location)
		} else {
			start, end, ok = calendarSplitInterval(value, readEnd(row), location)
		}
		if !ok {
			if canSchedule {
				timeline.UndatedRows = append(timeline.UndatedRows, row)
			}
			continue
		}
		target := targetItemID != "" && row.ID == targetItemID
		if target {
			timeline.TimelineTargetDate = &start
		}
		if nil == dateRange || target || start < dateRange.End &&
			(end > dateRange.Start || start == end && start >= dateRange.Start) {
			rows = append(rows, row)
		}
	}
	timeline.Rows = rows
	timeline.RowCount = len(rows)
	return nil
}

func (attrView *AttributeView) ValidateTimelineLayouts() error {
	return attrView.validateTimelineLayouts(false)
}

func (attrView *AttributeView) validateTimelineLayouts(recovery bool) error {
	var validate func(*View) error
	validate = func(view *View) error {
		if nil == view {
			return nil
		}
		if LayoutTypeTimeline == view.LayoutType && nil == view.Timeline && !recovery {
			return &MissingLayoutError{Type: LayoutTypeTimeline, ViewID: view.ID}
		}
		if layout := view.Timeline; nil != layout {
			if nil == layout.LayoutTable || nil == layout.BaseLayout || layout.Spec != 0 {
				return fmt.Errorf("invalid timeline layout in view [%s]", view.ID)
			}
			for _, column := range layout.Columns {
				if nil == column || nil == column.BaseField {
					return fmt.Errorf("invalid timeline field in view [%s]", view.ID)
				}
			}
		}
		for _, group := range view.Groups {
			if err := validate(group); nil != err {
				return err
			}
		}
		return nil
	}
	for _, view := range attrView.Views {
		if err := validate(view); nil != err {
			return err
		}
	}
	return nil
}
