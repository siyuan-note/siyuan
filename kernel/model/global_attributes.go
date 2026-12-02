// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

// ResolveGlobalAttributeBlock 在没有显式笔记本时仅接受唯一匹配，避免同 ID 的普通块和加密块错用属性库。
func ResolveGlobalAttributeBlock(id, box string) (*treenode.BlockTree, error) {
	if !ast.IsNodeIDPattern(id) || box != "" && !ast.IsNodeIDPattern(box) {
		return nil, ErrBlockNotFound
	}
	found := treenode.GetBlockTreeInExactBox(id, box)
	if box == "" {
		for _, opened := range treenode.GetOpenedEncryptedBoxIDs() {
			if bt := treenode.GetBlockTreeInExactBox(id, opened); bt != nil {
				if found != nil {
					return nil, errors.New("block ID matches multiple notebooks")
				}
				found = bt
			}
		}
	}
	if found == nil {
		return nil, ErrBlockNotFound
	}
	return found, nil
}

func BlockAttributesInNotebook(ids []string, notebook string) (map[string]map[string]string, error) {
	if !ast.IsNodeIDPattern(notebook) {
		return nil, ErrBlockNotFound
	}
	result, err := sql.BlockAttributesInStorage(ids, notebook)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		if result[id] == nil {
			return nil, ErrBlockNotFound
		}
	}
	return result, nil
}

func globalAttributeCarrierStorage(id string, context map[string]any) (string, error) {
	notebook, _ := context["globalAttributeBox"].(string)
	bt, err := ResolveGlobalAttributeBlock(id, notebook)
	if err != nil {
		return "", err
	}
	if IsEncryptedBox(bt.BoxID) {
		return bt.BoxID, nil
	}
	return "", nil
}

func (tx *Transaction) addGlobalAttributeColumn(op *Operation) error {
	boxID, err := globalAttributeCarrierStorage(op.BlockID, op.Context)
	if err != nil {
		return err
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

func globalAttributeNode(tx *Transaction, blockID, boxID string) (*ast.Node, *parse.Tree, error) {
	bt := treenode.GetBlockTreeInExactBox(blockID, boxID)
	if bt == nil {
		return nil, nil, ErrBlockNotFound
	}
	var tree *parse.Tree
	var err error
	if tx == nil {
		tree, err = LoadTreeByBlockIDInExactBox(blockID, boxID)
	} else {
		tree, err = tx.loadIndexedTree(bt)
	}
	if err != nil {
		return nil, nil, err
	}
	node := treenode.GetNodeInTree(tree, blockID)
	if node == nil {
		return nil, nil, ErrBlockNotFound
	}
	return node, tree, nil
}

// 复制为非绑定条目时，从事务中的块读取共享列，其他列仍由数据库提供。
func boundGlobalValuesForCopy(tx *Transaction, view *av.AttributeView, ids []string) (map[string]map[string]*av.Value, error) {
	rows := map[string]map[string]*av.Value{}
	if !view.HasGlobalAttributes() {
		return rows, nil
	}
	box := view.GlobalAttributeStorageBox()
	catalog, err := av.ReadGlobalAttributeCatalog(box)
	if err != nil {
		return nil, err
	}
	wanted := map[string]bool{}
	for _, id := range ids {
		wanted[id] = true
	}
	blockItems := map[string][]string{}
	for _, row := range view.GetBlockKeyValues().Values {
		if row == nil || !wanted[row.BlockID] || row.IsDetached || row.Block == nil {
			continue
		}
		blockItems[row.Block.ID] = append(blockItems[row.Block.ID], row.BlockID)
	}
	var trees map[string]*parse.Tree
	if tx != nil {
		trees = tx.trees
	}
	attrs, err := sql.BlockAttributesInStorageWithTrees(slices.Collect(maps.Keys(blockItems)), box, trees)
	if err != nil {
		return nil, err
	}
	for block, items := range blockItems {
		if attrs[block] == nil {
			return nil, ErrBlockNotFound
		}
		values := map[string]*av.Value{}
		for _, kv := range view.KeyValues {
			if kv.Key.GlobalID == "" || av.GlobalAttributeComputed(kv.Key.Type) {
				continue
			}
			field := av.GlobalAttributeFieldByID(&catalog, kv.Key.GlobalID)
			if field == nil {
				return nil, errors.New("global attribute definition is unavailable")
			}
			if raw := attrs[block][av.GlobalAttributeName(field)]; raw != "" {
				value, err := av.DecodeGlobalAttribute(field, raw)
				if err != nil {
					return nil, err
				}
				value.KeyID = kv.Key.ID
				values[kv.Key.ID] = value
			}
		}
		for _, id := range items {
			rows[id] = values
		}
	}
	return rows, nil
}

func identifyGlobalFilterOptions(view *av.AttributeView, filters []*av.ViewFilter) error {
	if !view.HasGlobalAttributes() || len(filters) == 0 {
		return nil
	}
	catalog, err := av.ReadGlobalAttributeCatalog(view.GlobalAttributeStorageBox())
	if err != nil {
		return err
	}
	view.ResolveGlobalFilterOptions(&catalog, filters, false)
	return nil
}

func globalRelationCell(tx *Transaction, view *av.AttributeView, keyID, itemID string) (*av.Value, error) {
	key, err := view.GetKey(keyID)
	if err != nil {
		return nil, err
	}
	row := view.GetBlockValue(itemID)
	if key.GlobalID == "" || row == nil || row.IsDetached || row.Block == nil {
		return view.GetValue(keyID, itemID), nil
	}
	box := view.GlobalAttributeStorageBox()
	catalog, err := av.ReadGlobalAttributeCatalog(box)
	if err != nil {
		return nil, err
	}
	field := av.GlobalAttributeFieldByID(&catalog, key.GlobalID)
	if field == nil {
		return nil, errors.New("global attribute definition is unavailable")
	}
	node, _, err := globalAttributeNode(tx, row.Block.ID, box)
	if err != nil {
		return nil, err
	}
	return av.DecodeGlobalAttribute(field, node.IALAttr(av.GlobalAttributeName(field)))
}

func (tx *Transaction) writeGlobalAttributeCell(view *av.AttributeView, key *av.Key, block *av.Value, payload any) (*av.Value, error) {
	boxID := view.GlobalAttributeStorageBox()
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return nil, err
	}
	field := av.GlobalAttributeFieldByID(&catalog, key.GlobalID)
	if field == nil {
		return nil, errors.New("global attribute definition is unavailable")
	}
	node, tree, err := globalAttributeNode(tx, block.Block.ID, boxID)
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
	// JSON 数组会复用旧切片元素；按名称提交的新选项不能继承旧元素的 ID。
	if field.Type == string(av.KeyTypeSelect) || field.Type == string(av.KeyTypeMSelect) {
		var patch map[string]json.RawMessage
		if err = json.Unmarshal(data, &patch); err != nil {
			return nil, err
		}
		if _, present := patch["mSelect"]; present {
			value.MSelect = nil
		}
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
		if err = tx.rememberAttributeViewTree(tree); err != nil {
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
