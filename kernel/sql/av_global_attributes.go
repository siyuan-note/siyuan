// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"fmt"
	"maps"
	"slices"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 块值仅用于独立视图的当前渲染，历史视图不读取当前文档。
func ProjectGlobalAttributes(view *av.AttributeView, rows bool, onlyBlockID string) error {
	return projectGlobalAttributes(view, rows, onlyBlockID, nil)
}

// ProjectGlobalAttributePage 读取当前页绑定的块，字段定义和游离选项仍按整个数据库解析。
func ProjectGlobalAttributePage(view *av.AttributeView, itemIDs []string) error {
	selected := make(map[string]bool, len(itemIDs))
	for _, id := range itemIDs {
		selected[id] = true
	}
	return projectGlobalAttributes(view, true, "", selected)
}

func projectGlobalAttributes(view *av.AttributeView, rows bool, onlyBlockID string, selected map[string]bool) error {
	if !view.HasGlobalAttributes() {
		return nil
	}
	boxID := view.GlobalAttributeStorageBox()
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return err
	}
	bound := map[string]map[string]string{}
	views := slices.Clone(view.Views)
	for len(views) > 0 {
		current := views[len(views)-1]
		views = views[:len(views)-1]
		if current == nil {
			continue
		}
		view.ResolveGlobalFilterOptions(&catalog, current.Filters, true)
		for _, rule := range current.ConditionalColors {
			if rule != nil {
				view.ResolveGlobalFilterOptions(&catalog, []*av.ViewFilter{rule.Filter}, true)
			}
		}
		views = append(views, current.Groups...)
	}

	primary := view.GetBlockKeyValues()
	if rows && primary != nil && slices.ContainsFunc(view.KeyValues, func(kv *av.KeyValues) bool {
		return kv != nil && kv.Key != nil && kv.Key.GlobalID != "" && !av.GlobalAttributeComputed(kv.Key.Type)
	}) {
		blockItems := map[string][]string{}
		for _, item := range primary.Values {
			if item == nil || item.IsDetached || item.Block == nil || onlyBlockID != "" && item.Block.ID != onlyBlockID || selected != nil && !selected[item.BlockID] {
				continue
			}
			blockItems[item.Block.ID] = append(blockItems[item.Block.ID], item.BlockID)
		}
		attrs, err := BlockAttributesInStorage(slices.Collect(maps.Keys(blockItems)), boxID)
		if err != nil {
			return err
		}
		for blockID, values := range attrs {
			for _, itemID := range blockItems[blockID] {
				bound[itemID] = values
			}
		}
	}
	for _, kv := range view.KeyValues {
		if kv.Key.GlobalID == "" {
			continue
		}
		field := av.GlobalAttributeFieldByID(&catalog, kv.Key.GlobalID)
		if field == nil {
			continue
		}
		if kv.Key.Type == av.KeyTypeSelect || kv.Key.Type == av.KeyTypeMSelect {
			for _, value := range kv.Values {
				if value != nil && !value.IsRenderAutoFill {
					// 已被删除或没有历史映射的旧选项保留原文字，用户仍然可以查看并重新选择。
					for _, selected := range value.MSelect {
						av.ResolveGlobalOption(field, selected, true)
					}
				}
			}
		}
		av.ApplyGlobalAttributeDefinition(kv.Key, field)
		if av.GlobalAttributeComputed(kv.Key.Type) {
			continue
		}
		kv.Values = slices.DeleteFunc(kv.Values, func(value *av.Value) bool {
			return value != nil && value.IsRenderAutoFill && (rows && onlyBlockID == "" || bound[value.BlockID] != nil)
		})
		for itemID, attrs := range bound {
			raw := attrs[av.GlobalAttributeName(field)]
			if raw == "" {
				continue
			}
			value, decodeErr := av.DecodeGlobalAttribute(field, raw)
			if decodeErr != nil {
				return fmt.Errorf("read global attribute %s: %w", field.ID, decodeErr)
			}
			value.ID, value.KeyID, value.BlockID = ast.NewNodeID(), kv.Key.ID, itemID
			value.IsRenderAutoFill = true
			kv.Values = append(kv.Values, value)
		}
	}
	return nil
}

// BlockAttributesInStorage 只从指定存储读取。每份文档只遍历一次，即便其块分布在多个索引查询批次。
func BlockAttributesInStorage(ids []string, box string) (map[string]map[string]string, error) {
	return BlockAttributesInStorageWithTrees(ids, box, nil)
}

// 优先读取事务里已经加载的文档，其余文档仅用于取值，无需加入事务写集。
func BlockAttributesInStorageWithTrees(ids []string, box string, trees map[string]*parse.Tree) (map[string]map[string]string, error) {
	type documentBlocks struct {
		tree *treenode.BlockTree
		ids  map[string]bool
	}
	documents := map[string]*documentBlocks{}
	for batch := range slices.Chunk(ids, 500) {
		for id, bt := range treenode.GetBlockTreesInBox(batch, box) {
			if box != "" && bt.BoxID != box {
				continue
			}
			doc := documents[bt.RootID]
			if doc == nil {
				doc = &documentBlocks{bt, map[string]bool{}}
				documents[bt.RootID] = doc
			}
			doc.ids[id] = true
		}
	}
	result := map[string]map[string]string{}
	if len(documents) == 0 {
		return result, nil
	}
	engine := util.NewLute()
	for _, doc := range documents {
		tree := trees[doc.tree.RootID]
		if tree == nil || tree.Box != doc.tree.BoxID {
			var err error
			tree, err = filesys.LoadTree(doc.tree.BoxID, doc.tree.Path, engine)
			if err != nil {
				return nil, err
			}
		}
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && doc.ids[n.ID] {
				result[n.ID] = parse.IAL2Map(n.KramdownIAL)
			}
			return ast.WalkContinue
		})
	}
	return result, nil
}
