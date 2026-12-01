// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func globalAttributeViewScope(view *av.AttributeView) string {
	if boxID, known := view.StorageContext(); known {
		return boxID
	}
	_, boxID := view.StoragePath()
	return boxID
}

// 块值仅用于独立视图的当前渲染，历史视图不读取当前文档。
func projectGlobalAttributes(view *av.AttributeView, rows bool, onlyBlockID string) error {
	if !view.HasGlobalAttributes() {
		return nil
	}
	boxID := globalAttributeViewScope(view)
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return err
	}
	bound := map[string]map[string]string{}
	trees := map[string]*parse.Tree{}
	primary := view.GetBlockKeyValues()
	if rows && primary != nil {
		blockItems := map[string][]string{}
		for _, item := range primary.Values {
			if item == nil || item.IsDetached || item.Block == nil || onlyBlockID != "" && item.Block.ID != onlyBlockID {
				continue
			}
			blockItems[item.Block.ID] = append(blockItems[item.Block.ID], item.BlockID)
		}
		engine := util.NewLute()
		for ids := range slices.Chunk(slices.Collect(maps.Keys(blockItems)), 500) {
			for id, bt := range treenode.GetBlockTreesInBox(ids, boxID) {
				tree := trees[bt.RootID]
				if tree == nil {
					tree, err = filesys.LoadTree(bt.BoxID, bt.Path, engine)
					if err != nil {
						return err
					}
					trees[bt.RootID] = tree
				}
				if node := treenode.GetNodeInTree(tree, id); node != nil {
					attrs := parse.IAL2Map(node.KramdownIAL)
					for _, itemID := range blockItems[id] {
						bound[itemID] = attrs
					}
				}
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
		av.ApplyGlobalAttributeDefinition(kv.Key, field)
		if av.GlobalAttributeComputed(kv.Key.Type) {
			continue
		}
		kv.Values = slices.DeleteFunc(kv.Values, func(value *av.Value) bool {
			return value != nil && value.IsRenderAutoFill && bound[value.BlockID] != nil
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

func (tx *Transaction) addGlobalAttributeColumn(op *Operation) error {
	boxID, exact, err := resolveAttributeViewCarrierBoxID(op.BlockID)
	if err != nil || !exact {
		return errors.New("global attribute column requires a database block")
	}
	view, err := tx.readAttributeViewForMutation(op.AvID, op.BlockID, boxID, true)
	if err != nil {
		return err
	}
	if _, err = view.GetKey(op.ID); err == nil {
		return errors.New("database already contains this field")
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return err
	}
	field := av.GlobalAttributeFieldByID(&catalog, op.GlobalID)
	if field == nil || field.Archived || op.ID != field.ID {
		return errors.New("unknown global attribute")
	}
	current, err := resolveAttributeViewView(view, op.ViewID, "", op.BlockID)
	if err != nil {
		return err
	}
	key := av.NewKey(op.ID, "", "", av.KeyType(field.Type))
	key.GlobalID = field.ID
	av.ApplyGlobalAttributeDefinition(key, field)
	key.Name = ""
	addAttributeViewKey(view, current, key, op.PreviousID)
	return av.SaveAttributeView(view)
}

func (tx *Transaction) writeGlobalAttributeCell(view *av.AttributeView, key *av.Key, block *av.Value, payload any) (*av.Value, error) {
	boxID := globalAttributeViewScope(view)
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return nil, err
	}
	field := av.GlobalAttributeFieldByID(&catalog, key.GlobalID)
	if field == nil {
		return nil, errors.New("global attribute definition is unavailable")
	}
	node, tree, err := getNodeByBlockID(tx, block.Block.ID)
	if err != nil {
		return nil, err
	}
	if err = validateAttributeViewBindingInStorage(view.ID, boxID, tree); err != nil {
		return nil, err
	}
	if field.Attribute == "title-img" && node.Type != ast.NodeDocument {
		return nil, errors.New("title image requires a document")
	}
	raw := node.IALAttr(av.GlobalAttributeName(field))
	value, err := av.DecodeGlobalAttribute(field, raw)
	if err != nil {
		return nil, err
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	previousText := value.Text
	if previousText != nil {
		copy := *previousText
		previousText = &copy
	}
	if err = json.Unmarshal(data, value); err != nil {
		return nil, err
	}
	value.Type = av.KeyType(field.Type)
	if value.Type == av.KeyTypeText && value.Text != nil {
		if previousText != nil && !attributeViewTextRichFieldPresent(data) && previousText.Content != value.Text.Content {
			value.Text.Rich = nil
		}
		if err = value.Text.NormalizeRichContent(); err != nil {
			return nil, err
		}
	}
	next, err := av.EncodeGlobalAttribute(field, value)
	if err != nil {
		return nil, err
	}
	attrs := map[string]string{av.GlobalAttributeName(field): next}
	if tx != nil {
		if err = tx.rememberAttributeViewMutationTree(node.ID); err != nil {
			return nil, err
		}
		err = setNodeAttrsWithTx(tx, node, tree, attrs)
		if err == nil {
			refreshGlobalAttributeViews(attrs, node)
		}
	} else {
		err = setNodeAttrs(node, tree, attrs)
	}
	value.KeyID, value.BlockID = key.ID, block.BlockID
	return value, err
}

func refreshGlobalAttributeViews(attrs map[string]string, node *ast.Node) {
	ids := node.IALAttr(av.NodeAttrNameAvs)
	if ids == "" {
		return
	}
	for name := range attrs {
		if strings.HasPrefix(name, "custom-") && !strings.HasPrefix(name, "custom-av") || name == "name" || name == "alias" || name == "memo" || name == "title-img" {
			for id := range strings.SplitSeq(ids, ",") {
				if ast.IsNodeIDPattern(id) {
					ReloadAttrView(id)
				}
			}
			return
		}
	}
}
