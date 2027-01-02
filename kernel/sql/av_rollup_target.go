// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"maps"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
)

type preparedViewRollups struct {
	source  av.Collection
	targets map[string]*av.AttributeView
	rollups map[string]*av.RollupRenderContext
}

// ViewRollups 只在同一次渲染中将完整的跨库汇总交给原集合的筛选、分组和条件颜色使用。
func (context *AttributeViewRenderContext) ViewRollups(database *av.AttributeView, source av.Collection,
	targets map[string]*av.AttributeView) map[string]*av.RollupRenderContext {
	if context != nil && context.preparedRollups != nil && context.preparedRollups.source == source {
		prepared := context.preparedRollups
		for _, values := range database.KeyValues {
			if values.Key.Type == av.KeyTypeRollup && values.Key.Rollup != nil && prepared.rollups[values.Key.ID] == nil {
				// 部分字段未参与条目构建时，仍需补齐筛选依赖。
				return GetFurtherCollectionsWithContext(database, targets, context)
			}
		}
		maps.Copy(targets, prepared.targets)
		return prepared.rollups
	}
	return GetFurtherCollectionsWithContext(database, targets, context)
}

type rollupTargetID struct {
	avID  string
	keyID string
}

// renderRollupTarget 按目标字段计算完整条目集合，不受目标视图的布局、分组和分页影响。
func renderRollupTarget(target *av.AttributeView, key *av.Key, depth *int,
	cachedAttrViews map[string]*av.AttributeView, context *AttributeViewRenderContext) av.Collection {
	return renderRollupTargetForItems(target, key, depth, cachedAttrViews, context, nil)
}

func renderRollupTargetForItems(target *av.AttributeView, key *av.Key, depth *int,
	cachedAttrViews map[string]*av.AttributeView, context *AttributeViewRenderContext, itemIDs []string) av.Collection {
	// 循环依赖或深度受限时返回空集合，禁止读取持久化的过期汇总内容。
	empty := &av.Table{}
	if nil == target || nil == key || nil == key.Rollup || 7 < *depth {
		return empty
	}
	id := rollupTargetID{avID: target.ID, keyID: key.ID}
	if context.renderingRollupTargets[id] {
		return empty
	}
	if nil == context.renderingRollupTargets {
		context.renderingRollupTargets = map[rollupTargetID]bool{}
	}
	context.renderingRollupTargets[id] = true
	defer delete(context.renderingRollupTargets, id)

	// 独立副本避免自关联和菱形依赖修改外层正在计算的值。
	cloned := *target
	cloned.KeyValues = nil
	cloned.RenderedViewables = nil
	view := &av.View{ID: ast.NewNodeID(), LayoutType: av.LayoutTypeTable, Table: av.NewLayoutTable()}
	view.GroupItemIDs = itemIDs
	for _, keyValues := range target.KeyValues {
		if nil == keyValues || nil == keyValues.Key {
			continue
		}
		copiedKey := *keyValues.Key
		copiedKey.RenderTemplate = ""
		copied := &av.KeyValues{Key: &copiedKey}
		for _, value := range keyValues.Values {
			if nil != value {
				clonedValue := av.CloneStoredValue(value).Clone()
				if copiedKey.ID == key.ID {
					// 关联条目或目标字段已删除时，不能保留上次渲染的汇总内容。
					clonedValue.Rollup = &av.ValueRollup{}
				}
				copied.Values = append(copied.Values, clonedValue)
			}
		}
		cloned.KeyValues = append(cloned.KeyValues, copied)
		if av.KeyTypeBlock == copiedKey.Type || copiedKey.ID == key.ID || copiedKey.ID == key.Rollup.RelationKeyID {
			view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: copiedKey.ID}})
		}
	}
	cache := make(map[string]*av.AttributeView, len(cachedAttrViews)+1)
	maps.Copy(cache, cachedAttrViews)
	cache[target.ID] = &cloned

	// 每条依赖分支使用独立深度，兄弟字段不会消耗彼此的递归预算。
	nestedDepth := *depth
	viewable := renderView(&cloned, view, "", &nestedDepth, cache, false, false, context)
	if nil == viewable {
		return empty
	}
	return viewable.(av.Collection)
}
