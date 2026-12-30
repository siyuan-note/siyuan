// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"errors"
	"fmt"
	"maps"

	"github.com/siyuan-note/siyuan/kernel/av"
)

type databaseProjection struct {
	keys           map[string]bool
	includeColumns bool
}

func parseDatabaseProjection(args map[string]any) (*databaseProjection, error) {
	projection := &databaseProjection{includeColumns: true}
	if raw, exists := args["includeColumns"]; exists {
		include, ok := raw.(bool)
		if !ok {
			return nil, errors.New("includeColumns must be a boolean")
		}
		projection.includeColumns = include
	}
	raw, exists := args["keyIDs"]
	if !exists {
		if projection.includeColumns {
			return nil, nil
		}
		return projection, nil
	}
	ids := databaseStringArray(raw)
	var count int
	switch values := raw.(type) {
	case []any:
		count = len(values)
	case []string:
		count = len(values)
	}
	if count == 0 || len(ids) != count {
		return nil, errors.New("keyIDs must be a non-empty array of field IDs")
	}
	projection.keys = make(map[string]bool, len(ids))
	for _, id := range ids {
		if projection.keys[id] {
			return nil, errors.New("keyIDs must contain unique non-empty field IDs")
		}
		projection.keys[id] = true
	}
	return projection, nil
}

type databaseProjectedView struct {
	ID       string                   `json:"id"`
	Columns  []av.Field               `json:"columns,omitempty"`
	Rows     []databaseProjectedRow   `json:"rows"`
	RowCount int                      `json:"rowCount"`
	Nested   *av.NestedResult         `json:"nested,omitempty"`
	Groups   []*databaseProjectedView `json:"groups,omitempty"`
}

type databaseProjectedRow struct {
	ID        string                  `json:"id"`
	Hierarchy *av.ItemHierarchy       `json:"hierarchy,omitempty"`
	Cells     []databaseProjectedCell `json:"cells"`
}

type databaseProjectedCell struct {
	Value *av.Value `json:"value"`
}

// 仅投影已经完成查询、排序和分页的视图。分组也使用各自的渲染结果，不修改原视图或从数据库补读值。
func (p *databaseProjection) project(view av.Viewable) (*databaseProjectedView, error) {
	result := &databaseProjectedView{ID: view.GetID()}
	var collection av.Collection
	var groups []av.Viewable
	switch v := view.(type) {
	case *av.Gallery:
		collection, groups, result.RowCount = v, v.Groups, v.CardCount
	case *av.Kanban:
		collection, groups, result.RowCount = v, v.Groups, v.CardCount
	default:
		table := av.TableFromViewable(view)
		if table == nil {
			return nil, fmt.Errorf("unsupported render layout %q", view.GetType())
		}
		collection, groups, result.RowCount, result.Nested = table, table.Groups, table.RowCount, table.Nested
	}
	missing := maps.Clone(p.keys)
	for _, field := range collection.GetFields() {
		if p.keys != nil && !p.keys[field.GetID()] {
			continue
		}
		delete(missing, field.GetID())
		if p.includeColumns {
			result.Columns = append(result.Columns, field)
		}
	}
	for id := range missing {
		return nil, fmt.Errorf("field %q not found in rendered view", id)
	}
	result.Rows = make([]databaseProjectedRow, 0, collection.CountItems())
	for _, item := range collection.GetItems() {
		row := databaseProjectedRow{ID: item.GetID(), Cells: []databaseProjectedCell{}}
		if source, ok := item.(*av.TableRow); ok {
			row.Hierarchy = source.Hierarchy
		}
		for _, value := range item.GetValues() {
			if value != nil && (p.keys == nil || p.keys[value.KeyID]) {
				row.Cells = append(row.Cells, databaseProjectedCell{Value: value})
			}
		}
		result.Rows = append(result.Rows, row)
	}
	for _, group := range groups {
		projected, err := p.project(group)
		if err != nil {
			return nil, err
		}
		result.Groups = append(result.Groups, projected)
	}
	return result, nil
}
