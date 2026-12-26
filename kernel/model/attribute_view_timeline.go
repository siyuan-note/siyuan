// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
)

func newAttributeViewTimelineLayout(attrView *av.AttributeView, fieldIDs []string) *av.LayoutTimeline {
	ret := &av.LayoutTimeline{
		LayoutTable: newAttributeViewListLayout(attrView, fieldIDs),
	}
	for _, keyType := range av.DateKeyTypes() {
		for _, keyValues := range attrView.KeyValues {
			if keyValues.Key.Type == keyType {
				ret.Settings.DateKeyID = keyValues.Key.ID
				return ret
			}
		}
	}
	return ret
}

func (tx *Transaction) doSetAttrViewTimeline(operation *Operation) *TxErr {
	if err := setAttrViewTimeline(operation); nil != err {
		return &TxErr{code: TxErrHandleAttributeView, id: operation.AvID, msg: err.Error()}
	}
	return nil
}

func setAttrViewTimeline(operation *Operation) error {
	if nil == operation.Data {
		return fmt.Errorf("timeline settings are required")
	}
	data, err := json.Marshal(operation.Data)
	if nil != err {
		return err
	}
	var settings av.TimelineSettings
	if err = json.Unmarshal(data, &settings); nil != err {
		return err
	}
	attrView, err := av.ParseAttributeView(operation.AvID)
	if nil != err {
		return err
	}
	view, err := getAttrViewOperationView(attrView, operation)
	if nil != err {
		return err
	}
	if av.LayoutTypeTimeline != view.LayoutType || nil == view.Timeline {
		return av.ErrWrongLayoutType
	}
	// 字段绑定独立保存，缺失或类型变化由渲染器显示设置提示，撤销可以恢复此前的绑定。
	for _, id := range []string{settings.DateKeyID, settings.EndDateKeyID, settings.ColorKeyID} {
		if id == "" {
			continue
		}
		if !ast.IsNodeIDPattern(id) {
			return fmt.Errorf("invalid timeline field [%s]", id)
		}
	}
	view.Timeline.Settings = settings
	return av.SaveAttributeView(attrView)
}

// setNewTimelineItemDate 将选中的日期合入模板字段，与创建条目共用一个事务。
func setNewTimelineItemDate(attrView *av.AttributeView, blockID, viewID string, date int64, values map[string]*av.Value) error {
	return setNewTimelineItemDateRange(attrView, blockID, viewID, date, nil, values)
}

// setNewTimelineItemDateRange 写入时间线日期，结束日期存在时包含当天；绑定独立结束字段时同步写入。
func setNewTimelineItemDateRange(attrView *av.AttributeView, blockID, viewID string, date int64, endDate *int64, values map[string]*av.Value) error {
	view, err := getAttrViewOperationView(attrView, &Operation{BlockID: blockID, ViewID: viewID})
	if nil != err {
		return err
	}
	const minDate, maxDate = -62135596800000 - 14*3600000, 253402300799999 + 14*3600000
	if view.LayoutType != av.LayoutTypeTimeline || nil == view.Timeline || date < minDate || date > maxDate {
		return fmt.Errorf("invalid timeline item date")
	}
	if nil != endDate && (*endDate < date || *endDate < minDate || *endDate > maxDate) {
		return fmt.Errorf("invalid timeline item end date")
	}
	key, err := attrView.GetKey(view.Timeline.Settings.DateKeyID)
	if nil != err || key.Type != av.KeyTypeDate || strings.TrimSpace(key.RenderTemplate) != "" {
		return fmt.Errorf("timeline date field is not editable")
	}
	endKeyID := view.Timeline.Settings.EndDateKeyID
	var endKey *av.Key
	if endKeyID != "" && endKeyID != key.ID {
		if endKeyValues, endErr := attrView.GetKeyValues(endKeyID); endErr == nil && endKeyValues != nil &&
			endKeyValues.Key.Type == av.KeyTypeDate && strings.TrimSpace(endKeyValues.Key.RenderTemplate) == "" {
			endKey = endKeyValues.Key
		}
	}
	valueDate := &av.ValueDate{Content: date, IsNotEmpty: true, IsNotTime: true}
	if nil != endDate {
		if nil != endKey {
			values[endKey.ID] = &av.Value{Type: av.KeyTypeDate, KeyID: endKey.ID,
				Date: &av.ValueDate{Content: *endDate, IsNotEmpty: true, IsNotTime: true}}
		} else if *endDate > date {
			valueDate.Content2, valueDate.HasEndDate, valueDate.IsNotEmpty2 = *endDate, true, true
		}
	}
	values[key.ID] = &av.Value{Type: av.KeyTypeDate, KeyID: key.ID, Date: valueDate}
	return nil
}
