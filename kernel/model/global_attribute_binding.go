// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"reflect"
	"slices"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
)

// 记录单个字段的差异，撤销或重做前检查当前值，避免覆盖绑定后发生的编辑。
type globalAttributeBindingChange struct {
	keyID, name, targetID   string
	beforeLocal, afterLocal *av.Value
	beforeBlock, afterBlock string
}

func globalBindingLocal(view *av.AttributeView, keyID, itemID string) *av.Value {
	v := view.GetValue(keyID, itemID)
	if v == nil {
		return nil
	}
	return v.Clone()
}

func planGlobalAttributeBinding(view *av.AttributeView, item, desired *av.Value, nodes map[string]*ast.Node,
	resolve func(apicontract.GlobalAttributeConflict) string) ([]globalAttributeBindingChange, error) {
	if !view.HasGlobalAttributes() || item.IsDetached == desired.IsDetached && item.Block.ID == desired.Block.ID {
		return nil, nil
	}
	catalog, err := av.ReadGlobalAttributeCatalog(view.GlobalAttributeStorageBox())
	if err != nil {
		return nil, err
	}
	var changes []globalAttributeBindingChange
	for _, kv := range view.KeyValues {
		if kv.Key.GlobalID == "" || av.GlobalAttributeComputed(kv.Key.Type) {
			continue
		}
		field := av.GlobalAttributeFieldByID(&catalog, kv.Key.GlobalID)
		if field == nil {
			return nil, errors.New("global attribute definition is unavailable")
		}
		name := av.GlobalAttributeName(field)
		change := globalAttributeBindingChange{keyID: kv.Key.ID, name: name, beforeLocal: globalBindingLocal(view, kv.Key.ID, item.BlockID)}
		if desired.IsDetached {
			raw := nodes[item.Block.ID].IALAttr(name)
			if raw != "" {
				val, err := av.DecodeGlobalAttribute(field, raw)
				if err != nil {
					return nil, err
				}
				val.ID, val.KeyID, val.BlockID = ast.NewNodeID(), kv.Key.ID, item.BlockID
				change.afterLocal = val
			}
		} else {
			change.targetID = desired.Block.ID
			change.beforeBlock = nodes[desired.Block.ID].IALAttr(name)
			change.afterBlock = change.beforeBlock
			if item.IsDetached && change.beforeLocal != nil {
				local := change.beforeLocal.Clone()
				if err := av.ResolveGlobalOptions(field, local, true); err != nil {
					return nil, err
				}
				raw, encodeErr := av.EncodeGlobalAttribute(field, local)
				if encodeErr != nil {
					return nil, encodeErr
				}
				if raw != "" {
					if change.beforeBlock == "" {
						change.afterBlock = raw
					} else {
						blockValue, err := av.DecodeGlobalAttribute(field, change.beforeBlock)
						if err != nil {
							return nil, err
						}
						canonical, err := av.EncodeGlobalAttribute(field, blockValue)
						if err != nil {
							return nil, err
						}
						if raw != canonical {
							token := fmt.Sprintf("global-%x", sha256.Sum256([]byte(field.ID+"\x00"+change.targetID+"\x00"+raw+"\x00"+change.beforeBlock)))
							switch resolve(apicontract.GlobalAttributeConflict{Name: field.Name, Token: token, BlockValue: blockValue.String(false), RowValue: change.beforeLocal.String(false)}) {
							case "row":
								change.afterBlock = raw
							case "block":
							default:
								return nil, fmt.Errorf("global attribute conflict: %s", field.Name)
							}
						}
					}
				}
			}
		}
		changes = append(changes, change)
	}
	return changes, nil
}

func applyGlobalBindingChanges(view *av.AttributeView, itemID string, nodes map[string]*ast.Node, changes []globalAttributeBindingChange, undo bool) (map[string]map[string]string, error) {
	writes := map[string]map[string]string{}
	for _, change := range changes {
		kv, err := view.GetKeyValues(change.keyID)
		if err != nil {
			return nil, err
		}
		expected, updated := change.beforeBlock, change.afterBlock
		expectedLocal, local := change.beforeLocal, change.afterLocal
		if undo {
			expected, updated = updated, expected
			expectedLocal, local = local, expectedLocal
		}
		if !reflect.DeepEqual(globalBindingLocal(view, change.keyID, itemID), expectedLocal) {
			return nil, errors.New("database field changed since binding")
		}
		if expected != updated && change.targetID != "" {
			node := nodes[change.targetID]
			if node == nil || node.IALAttr(change.name) != expected {
				return nil, errors.New("global attribute changed since binding")
			}
			if writes[change.targetID] == nil {
				writes[change.targetID] = map[string]string{}
			}
			writes[change.targetID][change.name] = updated
		}
		kv.Values = slices.DeleteFunc(kv.Values, func(v *av.Value) bool { return v.BlockID == itemID })
		if local != nil {
			kv.Values = append(kv.Values, local.Clone())
		}
	}
	return writes, nil
}

func GlobalAttributeBindingConflicts(request apicontract.GlobalAttributeBindingRequest, boxID string) ([]apicontract.GlobalAttributeConflict, error) {
	conflicts := []apicontract.GlobalAttributeConflict{}
	if !ast.IsNodeIDPattern(request.BlockID) || !ast.IsNodeIDPattern(request.NextID) || !ast.IsNodeIDPattern(request.ItemID) {
		return nil, errors.New("invalid database binding")
	}
	view, err := av.ParseAttributeViewWithStorageContext(request.AvID, boxID)
	if err != nil {
		return nil, err
	}
	if !view.HasGlobalAttributes() {
		return conflicts, nil
	}
	item := view.GetBlockValue(request.ItemID)
	if item == nil || item.Block == nil {
		return nil, av.ErrItemNotFound
	}
	if !item.IsDetached || view.GetBlockValueByBoundID(request.NextID) != nil {
		return conflicts, nil
	}
	node, tree, err := globalAttributeNode(nil, request.NextID, boxID)
	if err != nil {
		return nil, err
	}
	if err = validateAttributeViewBindingInStorage(view.ID, boxID, tree); err != nil {
		return nil, err
	}
	desired := item.Clone()
	desired.IsDetached, desired.Block.ID = false, request.NextID
	_, err = planGlobalAttributeBinding(view, item, desired, map[string]*ast.Node{request.NextID: node}, func(conflict apicontract.GlobalAttributeConflict) string {
		conflicts = append(conflicts, conflict)
		return "block"
	})
	return conflicts, err
}

// 批量 API 和旧版主键单元格编辑沿用相同的归并规则，遇到冲突时保留两侧原值。
func transferGlobalBindingValues(tx *Transaction, view *av.AttributeView, previous, next *av.Value) error {
	if !view.HasGlobalAttributes() || previous.IsDetached == next.IsDetached && previous.Block.ID == next.Block.ID {
		return nil
	}
	box := view.GlobalAttributeStorageBox()
	nodes, trees := map[string]*ast.Node{}, map[string]*parse.Tree{}
	for _, item := range []*av.Value{previous, next} {
		if item.IsDetached {
			continue
		}
		node, tree, err := globalAttributeNode(tx, item.Block.ID, view.GlobalAttributeStorageBox())
		if err != nil {
			return err
		}
		if err = validateAttributeViewBindingInStorage(view.ID, box, tree); err != nil {
			return err
		}
		nodes[item.Block.ID], trees[item.Block.ID] = node, tree
	}
	changes, err := planGlobalAttributeBinding(view, previous, next, nodes, func(apicontract.GlobalAttributeConflict) string { return "" })
	if err != nil {
		return err
	}
	writes, err := applyGlobalBindingChanges(view, previous.BlockID, nodes, changes, false)
	if err != nil {
		return err
	}
	for id, attrs := range writes {
		if tx != nil {
			if err = tx.rememberAttributeViewTree(trees[id]); err == nil {
				err = setNodeAttrsWithTx(tx, nodes[id], trees[id], attrs)
			}
		} else {
			err = setNodeAttrs(nodes[id], trees[id], attrs)
		}
		if err != nil {
			return err
		}
		refreshGlobalAttributeViews(attrs, nodes[id])
	}
	return nil
}
