// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"fmt"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 换绑快照保留主键值和继承到目标块的图标，条目 ID 和其他字段值始终保持不变。
type attributeViewBindingSnapshot struct {
	globalChanges              []globalAttributeBindingChange
	avID, blockID, boxID       string
	before, after              *av.Value
	duplicateItemID            string
	iconBlockID, inheritedIcon string
}

func (tx *Transaction) replaceAttributeViewBinding(op *Operation) error {
	state := op.attributeViewBinding
	if state != nil {
		if !tx.isReplay || state.avID != op.AvID || state.before.BlockID != op.PreviousID {
			return fmt.Errorf("invalid database binding replay")
		}
		current, err := tx.readAttributeViewForMutation(state.avID, state.blockID, state.boxID, true)
		if err != nil {
			return err
		}
		if state.duplicateItemID != "" {
			op.RetData = map[string]any{"targetItemID": state.duplicateItemID, "duplicate": true}
			return nil
		}
		expected, desired := state.before, state.after
		if op.attributeViewBindingUndo {
			expected, desired = desired, expected
		}
		value := current.GetBlockValue(expected.BlockID)
		if value == nil || value.Block == nil || value.ID != expected.ID || value.KeyID != expected.KeyID ||
			value.IsDetached != expected.IsDetached || value.Block.ID != expected.Block.ID {
			return fmt.Errorf("database entry binding [%s] changed", expected.BlockID)
		}
		if err = tx.applyAttributeViewBinding(current, value, desired, state, op.attributeViewBindingUndo); err != nil {
			return err
		}
		op.RetData = map[string]any{"targetItemID": value.BlockID, "duplicate": false}
		return nil
	}

	var inverse *Operation
	if tx.fromAPI && !tx.isReplay {
		for _, undo := range tx.UndoOperations {
			if undo.Action == "replaceAttrViewBlock" && undo.AvID == op.AvID &&
				undo.PreviousID == op.PreviousID && undo.attributeViewBinding == nil {
				inverse = undo
				break
			}
		}
	}
	blockID := op.BlockID
	if blockID == "" {
		for _, operation := range tx.DoOperations {
			if operation.Action == "doUpdateUpdated" {
				blockID = operation.ID
				break
			}
		}
	}
	var box string
	var err error
	if _, explicit := op.Context["globalAttributeBox"]; explicit && blockID != "" {
		box, err = globalAttributeCarrierStorage(blockID, op.Context)
	} else {
		_, err = avParseView(op.AvID, blockID)
		box = av.GetAVBoxID(op.AvID)
	}
	if err != nil {
		return err
	}
	state = &attributeViewBindingSnapshot{avID: op.AvID, blockID: blockID, boxID: box}
	current, err := tx.readAttributeViewForMutation(op.AvID, blockID, state.boxID, true)
	if err != nil {
		return err
	}
	value := current.GetBlockValue(op.PreviousID)
	if value == nil || value.Block == nil {
		return av.ErrItemNotFound
	}
	state.before = value.Clone()
	desired := value.Clone()
	desired.IsDetached, desired.Block.ID = op.IsDetached, op.NextID
	if op.IsDetached {
		desired.Block.ID, desired.Block.RefSubtype = "", ""
	} else if existing := current.GetBlockValueByBoundID(op.NextID); existing != nil && existing.BlockID != value.BlockID {
		// 重复绑定仅定位到已有条目，撤销和重做都不能修改两个条目的绑定。
		node, tree, loadErr := globalAttributeNode(tx, op.NextID, state.boxID)
		if loadErr != nil {
			return loadErr
		}
		if node == nil {
			return ErrBlockNotFound
		}
		if err = validateAttributeViewBindingInStorage(current.ID, state.boxID, tree); err != nil {
			return err
		}
		state.duplicateItemID = existing.BlockID
	}
	if state.duplicateItemID == "" {
		if err = tx.applyAttributeViewBinding(current, value, desired, state, false, op.Context); err != nil {
			return err
		}
	} else if err = tx.rememberAttributeViewTreeInStorage(blockID, state.boxID); err != nil {
		return err
	}
	state.after = value.Clone()
	if inverse != nil {
		op.attributeViewBinding, inverse.attributeViewBinding = state, state
		inverse.attributeViewBindingUndo = true
	}
	targetItemID := value.BlockID
	if state.duplicateItemID != "" {
		targetItemID = state.duplicateItemID
	}
	op.RetData = map[string]any{"targetItemID": targetItemID, "duplicate": state.duplicateItemID != ""}
	return nil
}

func (tx *Transaction) applyAttributeViewBinding(current *av.AttributeView, value, desired *av.Value,
	state *attributeViewBindingSnapshot, undo bool, choices ...map[string]any) error {
	if !desired.IsDetached {
		if existing := current.GetBlockValueByBoundID(desired.Block.ID); existing != nil && existing.BlockID != value.BlockID {
			return fmt.Errorf("database block [%s] is already bound", desired.Block.ID)
		}
	}
	ids := []string{}
	if !value.IsDetached {
		ids = append(ids, value.Block.ID)
	}
	if !desired.IsDetached && !slices.Contains(ids, desired.Block.ID) {
		ids = append(ids, desired.Block.ID)
	}
	nodes, trees := map[string]*ast.Node{}, map[string]*parse.Tree{}
	for _, id := range ids {
		node, tree, err := globalAttributeNode(tx, id, state.boxID)
		if err != nil {
			return err
		}
		if node == nil {
			return ErrBlockNotFound
		}
		if err = validateAttributeViewBindingInStorage(current.ID, state.boxID, tree); err != nil {
			return err
		}
		nodes[id], trees[id] = node, tree
	}
	restoredDocs := append(append([]*parse.Tree{}, tx.restoredCreatedDocs...), tx.restoredTemplateCreatedDocs...)
	for _, id := range append([]string{state.blockID}, ids...) {
		// 本事务恢复的文档由创建文档事务负责回滚，此时可能尚未写入磁盘。
		if slices.ContainsFunc(restoredDocs, func(tree *parse.Tree) bool {
			return trees[id] != nil && tree.ID == trees[id].ID
		}) {
			continue
		}
		if err := tx.rememberAttributeViewTreeInStorage(id, state.boxID); err != nil {
			return err
		}
	}
	key := state.boxID + "/" + current.ID
	if tx.attributeViewRollback.views[key] == nil {
		original, err := cloneAttributeViewForFieldMutation(current)
		if err != nil {
			return err
		}
		tx.attributeViewRollback.views[key] = original
	}
	if !tx.isReplay {
		changes, err := planGlobalAttributeBinding(current, value, desired, nodes, func(conflict apicontract.GlobalAttributeConflict) string {
			if len(choices) > 0 {
				choice, _ := choices[0][conflict.Token].(string)
				return choice
			}
			return ""
		})
		if err != nil {
			return err
		}
		state.globalChanges = changes
	}
	writes, err := applyGlobalBindingChanges(current, value.BlockID, nodes, state.globalChanges, undo)
	if err != nil {
		return err
	}
	for _, id := range ids {
		bound := !desired.IsDetached && id == desired.Block.ID
		avIDs := strings.Split(nodes[id].IALAttr(av.NodeAttrNameAvs), ",")
		avIDs = slices.DeleteFunc(avIDs, func(id string) bool { return id == "" || (!bound && id == current.ID) })
		if bound && !slices.Contains(avIDs, current.ID) {
			avIDs = append(avIDs, current.ID)
		}
		avs := strings.Join(avIDs, ",")
		attrs := map[string]string{
			av.NodeAttrNameAvs: avs, av.NodeAttrViewNames: getAvNames(avs),
		}
		for name, raw := range writes[id] {
			attrs[name] = raw
		}
		if !tx.isReplay && bound {
			if icon := attributeViewInheritedBlockIcon(nodes[id], desired.Block.Icon); icon != "" {
				state.iconBlockID, state.inheritedIcon = id, icon
				attrs["icon"] = icon
			}
		} else if id == state.iconBlockID {
			// 仅恢复本次继承的图标，保留绑定后单独修改过的块图标。
			expected, desiredIcon := "", state.inheritedIcon
			if undo {
				expected, desiredIcon = desiredIcon, ""
			}
			if nodes[id].IALAttr("icon") == expected {
				attrs["icon"] = desiredIcon
			}
		}
		if err := setNodeAttrsWithTx(tx, nodes[id], trees[id], attrs); err != nil {
			return err
		}
		if len(writes[id]) > 0 {
			refreshGlobalAttributeViews(writes[id], nodes[id])
		}
	}
	block := desired.Clone().Block
	block.Created, block.Updated = value.Block.Created, value.Block.Updated
	value.IsDetached, value.Block = desired.IsDetached, block
	if !value.IsDetached {
		node := nodes[value.Block.ID]
		icon, content := getNodeAvBlockText(node, current.ID)
		value.Block.Icon, value.Block.Content = icon, util.UnescapeHTML(content)
		value.Block.RefSubtype = getNodeAvBlockRefSubtype(node, current.ID)
		refreshAttributeViewPrimarySource(value, node, current.ID)
	}
	regenAttrViewGroups(current)
	if err := avSaveView(current, state.blockID); err != nil {
		return err
	}
	refreshRelatedSrcAvsInBlock(current.ID, state.blockID, tx)
	return nil
}

// 无自定义图标的普通块继承条目图标，文档始终使用自身图标。
func attributeViewInheritedBlockIcon(node *ast.Node, icon string) string {
	if node == nil || node.Type == ast.NodeDocument || node.IALAttr("icon") != "" {
		return ""
	}
	icon, _ = util.FilterIconValue(icon)
	return icon
}

func inheritAttributeViewBlockIcon(tx *Transaction, node *ast.Node, tree *parse.Tree, icon string) error {
	icon = attributeViewInheritedBlockIcon(node, icon)
	if icon == "" {
		return nil
	}
	if tx != nil {
		if err := tx.rememberAttributeViewTree(tree); err != nil {
			return err
		}
		return setNodeAttrsWithTx(tx, node, tree, map[string]string{"icon": icon})
	}
	return setNodeAttrs(node, tree, map[string]string{"icon": icon})
}
