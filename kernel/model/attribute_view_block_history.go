// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func boundAttributeViewHistoryPath(historyDir, boxID, avID string) string {
	return filepath.Join(historyDir, boxID, "storage", "av", avID+".json")
}

func readBoundAttributeViewHistory(filename, boxID, avID string) (*av.AttributeView, error) {
	data, err := filelock.ReadFile(filename)
	if err != nil {
		return nil, err
	}
	if boxID != "" {
		if !util.IsCiphertext(data) {
			return nil, errors.New("encrypted database history is plaintext")
		}
		data, err = av.DecryptAVData(boxID, avID, data)
		if err != nil {
			return nil, err
		}
	} else if util.IsCiphertext(data) {
		return nil, errors.New("encrypted database history has no notebook context")
	}
	view, err := av.ParseAttributeViewData(avID, data)
	if err != nil {
		return nil, err
	}
	if view.ID != avID {
		return nil, errors.New("database history ID does not match its filename")
	}
	for _, kv := range view.KeyValues {
		if kv == nil || kv.Key == nil {
			return nil, errors.New("database history contains an invalid field")
		}
		for _, value := range kv.Values {
			if value == nil {
				return nil, errors.New("database history contains an invalid value")
			}
		}
	}
	if view.GetBlockKeyValues() == nil {
		return nil, errors.New("database history has no primary field")
	}
	for _, layout := range view.Views {
		if layout == nil {
			return nil, errors.New("database history contains an invalid view")
		}
		for _, group := range layout.Groups {
			if group == nil {
				return nil, errors.New("database history contains an invalid group")
			}
		}
	}
	return view, nil
}

// 内嵌数据库也先认证历史，并与绑定条目恢复一起纳入失败回滚。
func (tx *Transaction) preflightEmbeddedAttributeViewHistory(filename, boxID, avID string) error {
	if _, err := readBoundAttributeViewHistory(filename, boxID, avID); err != nil {
		if boxID == "" && os.IsNotExist(err) {
			return nil
		}
		return err
	}
	_, err := tx.readAttributeViewForMutation(avID, "", boxID)
	if errors.Is(err, av.ErrViewNotFound) {
		return nil
	}
	return err
}

func (tx *Transaction) restoreEmbeddedAttributeViewHistory(filename, boxID, avID string) error {
	historical, err := readBoundAttributeViewHistory(filename, boxID, avID)
	if err != nil {
		if boxID == "" && os.IsNotExist(err) {
			return nil
		}
		return err
	}
	current, err := tx.readAttributeViewForMutation(avID, "", boxID)
	if errors.Is(err, av.ErrViewNotFound) {
		tx.recordRestoredDatabase(boxID, avID)
		current, err = av.NewAttributeView(avID), nil
	}
	if err != nil {
		return err
	}
	if current.Spec >= av.SubItemsSpec && historical.Spec < current.Spec {
		historical.Spec = current.Spec
	}
	return tx.saveAttributeViewFieldChanges(&attributeViewFieldsSnapshot{boxID: boxID},
		map[string]*av.AttributeView{avID: current}, map[string]*av.AttributeView{avID: historical})
}

func (tx *Transaction) recordRestoredDatabase(boxID, id string) {
	cache.RemoveAVDataInBox(id, boxID)
	if tx.attributeViewRollback.createdViews == nil {
		tx.attributeViewRollback.createdViews = map[string]string{}
	}
	tx.attributeViewRollback.createdViews[boxID+"/"+id] = boundAttributeViewHistoryPath(util.DataDir, boxID, id)
}

type attributeViewBacklinkRepair struct {
	tree     *parse.Tree
	blockIDs []string
}

// 仅给回滚前后仍绑定同一块的原有条目补写其他文档的反向关联。
func (tx *Transaction) restoreRetainedAttributeViewBacklinks(restored *parse.Tree, previousRootID, avBoxID string, avIDs []string) ([]attributeViewBacklinkRepair, error) {
	if tx.attributeViewRollback == nil {
		return nil, nil
	}

	type document struct{ box, path, rootID string }
	targets := map[document]map[string][]string{}
	for _, avID := range avIDs {
		before := tx.attributeViewRollback.views[avBoxID+"/"+avID]
		if before == nil || before.GetBlockKeyValues() == nil {
			continue
		}
		after, err := tx.historyRecovery.readCurrent(avID, avBoxID)
		if err != nil {
			return nil, err
		}
		previousTargets := map[string]string{}
		for _, row := range before.GetBlockKeyValues().Values {
			if row != nil && !row.IsDetached && row.Block != nil && row.BlockID != "" {
				previousTargets[row.BlockID] = row.Block.ID
			}
		}
		for _, row := range after.GetBlockKeyValues().Values {
			if row == nil || row.IsDetached || row.Block == nil || row.Block.ID == "" || previousTargets[row.BlockID] != row.Block.ID {
				continue
			}
			bt := attributeViewBindingBlockTree(row.Block.ID, avBoxID)
			if bt == nil || bt.BoxID == restored.Box && (bt.RootID == previousRootID || bt.RootID == restored.ID) {
				continue
			}
			doc := document{box: bt.BoxID, path: bt.Path, rootID: bt.RootID}
			if targets[doc] == nil {
				targets[doc] = map[string][]string{}
			}
			targets[doc][row.Block.ID] = append(targets[doc][row.Block.ID], avID)
		}
	}

	var repairs []attributeViewBacklinkRepair
	luteEngine := util.NewLute()
	for doc, blocks := range targets {
		tree, before, err := filesys.LoadTreeSnapshot(doc.box, doc.path, luteEngine)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if tree.ID != doc.rootID {
			continue
		}
		repair := attributeViewBacklinkRepair{tree: tree}
		ast.Walk(tree.Root, func(node *ast.Node, entering bool) ast.WalkStatus {
			if !entering || !node.IsBlock() || len(blocks[node.ID]) == 0 {
				return ast.WalkContinue
			}
			original := node.IALAttr(av.NodeAttrNameAvs)
			var avIDs []string
			if original != "" {
				avIDs = strings.Split(original, ",")
			}
			for _, avID := range blocks[node.ID] {
				if !slices.Contains(avIDs, avID) {
					avIDs = append(avIDs, avID)
				}
			}
			if updated := strings.Join(avIDs, ","); updated != original {
				node.SetIALAttr(av.NodeAttrNameAvs, updated)
				repair.blockIDs = append(repair.blockIDs, node.ID)
			}
			return ast.WalkContinue
		})
		if len(repair.blockIDs) == 0 {
			continue
		}
		if err = filesys.RecordTreeWrites(tree, before, func(after []byte) error {
			return tx.historyRecovery.recordTree(tree, before, after)
		}, func() error {
			_, writeErr := filesys.WriteTreeIfUnchanged(tree, before)
			return writeErr
		}); err != nil {
			return nil, err
		}
		repairs = append(repairs, repair)
	}
	return repairs, nil
}

// 普通笔记本的数据库定义存放在全局目录，恢复笔记本时同时恢复内嵌数据库和缺失绑定条目。
func (tx *Transaction) restoreNotebookAttributeViewHistory(historyDir, staging, boxID string) error {
	if !filelock.IsExist(filepath.Join(historyDir, "storage", "av")) {
		return nil
	}
	data, err := filelock.ReadFile(filepath.Join(staging, ".siyuan", "conf.json"))
	if err != nil {
		return err
	}
	var boxConf struct {
		Encrypted bool `json:"encrypted"`
	}
	if err = json.Unmarshal(data, &boxConf); err != nil {
		return err
	}
	if boxConf.Encrypted {
		return nil
	}
	pages, err := pagedPathsWithError(staging, 32)
	if err != nil {
		return err
	}
	// 逐篇收集绑定，避免恢复大笔记本时同时保留全部文档树。跨文档关联等收齐后统一恢复。
	bound := map[string]map[string]struct{}{}
	for _, paths := range pages {
		for _, filename := range paths {
			data, readErr := filelock.ReadFile(filename)
			if readErr != nil {
				return readErr
			}
			tree, parseErr := loadTreeByData0(data)
			if parseErr != nil {
				return parseErr
			}
			collectDeletedAttributeViewBlocks(tree.Root, true, bound)
			for _, node := range tree.Root.ChildrenByType(ast.NodeAttributeView) {
				if _, readErr := tx.readAttributeViewForMutation(node.AttributeViewID, "", ""); readErr == nil {
					continue
				} else if !errors.Is(readErr, av.ErrViewNotFound) {
					return readErr
				}
				if err = tx.restoreEmbeddedAttributeViewHistory(boundAttributeViewHistoryPath(historyDir, "", node.AttributeViewID), "", node.AttributeViewID); err != nil {
					return err
				}
			}
		}
	}
	return tx.restoreBoundAttributeViewItems(historyDir, boxID, bound, nil)
}

// 删除文档前备份内嵌和绑定的数据库，沿用现有历史格式与加密路径，保留同一批删除的早期快照。
func backupBoundAttributeViewHistory(tree *parse.Tree, historyDir string) error {
	bound := map[string]map[string]struct{}{}
	collectDeletedAttributeViewBlocks(tree.Root, true, bound)
	for _, node := range tree.Root.ChildrenByType(ast.NodeAttributeView) {
		bound[node.AttributeViewID] = nil
	}
	boxID := ""
	if IsEncryptedBox(tree.Box) {
		boxID = tree.Box
	}
	// 单向关联的值存放在引用方数据库，删除前与绑定数据库一起保留快照。
	for _, id := range sortedAttributeViewFieldKeys(bound) {
		if len(bound[id]) == 0 {
			continue
		}
		source, _ := av.FindAttributeViewPathInBox(id, boxID)
		if source == "" {
			continue
		}
		view, err := readBoundAttributeViewHistory(source, boxID, id)
		if err != nil {
			return err
		}
		for _, relatedID := range deletedAttributeViewRelationIDs(view) {
			if relatedID != "" {
				if _, exists := bound[relatedID]; !exists {
					bound[relatedID] = nil
				}
			}
		}
	}
	for _, id := range sortedAttributeViewFieldKeys(bound) {
		source, _ := av.FindAttributeViewPathInBox(id, boxID)
		if source == "" {
			continue
		}
		if _, err := readBoundAttributeViewHistory(source, boxID, id); err != nil {
			return err
		}
		dest := boundAttributeViewHistoryPath(historyDir, boxID, id)
		if _, err := os.Stat(dest); err == nil {
			if _, err = readBoundAttributeViewHistory(dest, boxID, id); err != nil {
				return err
			}
			continue
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := filelock.Copy(source, dest); err != nil {
			return err
		}
	}
	return nil
}

// 文档回滚只合并该文档缺失的条目，不覆盖数据库中其他条目的后续编辑。
func (tx *Transaction) restoreBoundAttributeViewHistory(tree *parse.Tree, historyDir string) error {
	bound := map[string]map[string]struct{}{}
	collectDeletedAttributeViewBlocks(tree.Root, true, bound)
	return tx.restoreBoundAttributeViewItems(historyDir, tree.Box, bound, tree)
}

func (tx *Transaction) restoreBoundAttributeViewItems(historyDir, notebookID string, bound map[string]map[string]struct{}, document *parse.Tree) error {
	boxID := ""
	if IsEncryptedBox(notebookID) {
		boxID = notebookID
	}
	before, after := map[string]*av.AttributeView{}, map[string]*av.AttributeView{}
	sharedSyncHistory := boxID == "" && strings.HasSuffix(filepath.Base(historyDir), "-"+HistoryOpSync)
	missingViews := map[string]bool{}
	load := func(id string, snapshot *av.AttributeView) (*av.AttributeView, error) {
		if after[id] != nil {
			return after[id], nil
		}
		current, err := tx.readAttributeViewForMutation(id, "", boxID)
		if sharedSyncHistory && errors.Is(err, av.ErrViewNotFound) {
			// 绑定段落和关联行可以独立于内嵌数据库所在的文档恢复。只在文件确实缺失时补回历史版本，
			// 等全部绑定和关联检查通过后，再和其他数据库一起写入。
			if _, statErr := os.Lstat(boundAttributeViewHistoryPath(util.DataDir, boxID, id)); !os.IsNotExist(statErr) {
				return nil, err
			}
			if snapshot == nil {
				snapshot, err = readBoundAttributeViewHistory(boundAttributeViewHistoryPath(historyDir, boxID, id), boxID, id)
				if err != nil {
					return nil, err
				}
			}
			empty := av.NewAttributeView(id)
			if empty.Spec >= av.SubItemsSpec && snapshot.Spec < empty.Spec {
				snapshot.Spec = empty.Spec
			}
			before[id], after[id], missingViews[id] = empty, snapshot, true
			return snapshot, nil
		}
		if err != nil {
			return nil, err
		}
		copy, err := cloneAttributeViewForFieldMutation(current)
		if err != nil {
			return nil, err
		}
		before[id], after[id] = current, copy
		return copy, nil
	}
	restoredItems := map[string][]string{}
	restoredBindings := false
	for _, id := range sortedAttributeViewFieldKeys(bound) {
		historical, err := readBoundAttributeViewHistory(boundAttributeViewHistoryPath(historyDir, boxID, id), boxID, id)
		if os.IsNotExist(err) {
			// 早期文档历史可能没有绑定数据库快照，保留原有文档回滚能力。
			continue
		}
		if err != nil {
			return err
		}
		current, err := load(id, historical)
		if err != nil {
			return err
		}
		var itemIDs []string
		for _, primary := range historical.GetBlockKeyValues().Values {
			if primary.IsDetached || primary.Block == nil {
				continue
			}
			if _, exists := bound[id][primary.Block.ID]; !exists {
				continue
			}
			if existing := current.GetBlockValueByBoundID(primary.Block.ID); existing != nil {
				// 内嵌数据库整份恢复后条目已存在，仍需恢复删除期间被清理的外部关联。
				key := boxID + "/" + id
				original := tx.attributeViewRollback.views[key]
				_, created := tx.attributeViewRollback.createdViews[key]
				if created || missingViews[id] || original != nil && original.GetBlockValue(existing.BlockID) == nil {
					restoredItems[id] = append(restoredItems[id], existing.BlockID)
				}
				continue
			}
			if existing := current.GetBlockValue(primary.BlockID); existing != nil {
				// 列表转换只适用于回滚工作区内仍然存在的同一篇文档。
				if document == nil || !canRestoreListConversionBinding(document, primary, existing) {
					return fmt.Errorf("database entry [%s] has a different binding", primary.BlockID)
				}
				block := primary.Clone().Block
				block.Created, block.Updated = existing.Block.Created, existing.Block.Updated
				existing.Block = block
				restoredBindings = true
				continue
			}
			itemIDs = append(itemIDs, primary.BlockID)
		}
		if len(itemIDs) == 0 {
			continue
		}
		restoring := attributeViewItemIDSet(itemIDs)
		for _, kv := range historical.KeyValues {
			if !slices.ContainsFunc(kv.Values, func(value *av.Value) bool { return restoring[value.BlockID] }) {
				continue
			}
			field, err := current.GetKeyValues(kv.Key.ID)
			if err != nil || field.Key.Type != kv.Key.Type || !reflect.DeepEqual(field.Key.Relation, kv.Key.Relation) {
				return fmt.Errorf("database field [%s] changed since document deletion", kv.Key.ID)
			}
			// 整本恢复时每列只扫描一次现有值。同一 ID 取首个值的位置，与 GetValue 一致。
			positions := make(map[string]int, len(itemIDs))
			for i, currentValue := range slices.Backward(field.Values) {
				if restoring[currentValue.BlockID] {
					positions[currentValue.BlockID] = i
				}
			}
			for _, value := range kv.Values {
				if !restoring[value.BlockID] {
					continue
				}
				if i, found := positions[value.BlockID]; !found {
					positions[value.BlockID] = len(field.Values)
					field.Values = append(field.Values, value.Clone())
				} else if field.Key.Type == av.KeyTypeRelation {
					// 删除整篇文档会清理保留字段中的关联 ID，恢复条目时从历史还原关联值。
					field.Values[i] = value.Clone()
				}
			}
		}
		var orderIndex *av.SubItemsIndex
		for _, view := range current.Views {
			var fallbackRanks map[string]int
			if old := historical.GetView(view.ID); old != nil {
				view.ItemIDs = restoreAttributeViewItemOrder(view.ItemIDs, old.ItemIDs, itemIDs)
				for _, group := range view.Groups {
					if oldGroup := old.GetGroupByID(group.ID); oldGroup != nil {
						group.GroupItemIDs = restoreAttributeViewItemOrder(group.GroupItemIDs, oldGroup.GroupItemIDs, itemIDs)
						if len(oldGroup.SubItemsItemIDs) > 0 {
							order := group.SubItemsItemIDs
							if len(order) == 0 {
								// 当前组已回到缺省顺序时，先保留现有成员的有效顺序，再插回历史条目。
								original := before[id]
								if original.HasSubItems() {
									if orderIndex == nil {
										var indexErr error
										orderIndex, indexErr = original.BuildSubItemsIndex()
										if indexErr != nil {
											return indexErr
										}
									}
									if originalView := original.GetView(view.ID); originalView != nil {
										if fallbackRanks == nil {
											fallbackRanks = map[string]int{}
											for position, itemID := range originalView.ItemIDs {
												fallbackRanks[itemID] = position
											}
										}
										order = boundHistorySubItemsFallbackOrder(group, orderIndex, fallbackRanks)
									}
								}
							}
							group.SubItemsItemIDs = restoreAttributeViewItemOrder(order, oldGroup.SubItemsItemIDs, itemIDs)
						}
					}
				}
			}
		}
		for _, itemID := range itemIDs {
			if covers := historical.CardCoverPositions[itemID]; covers != nil {
				if current.CardCoverPositions == nil {
					current.CardCoverPositions = map[string]map[string]*av.CardCoverPosition{}
				}
				current.CardCoverPositions[itemID] = covers
			}
		}
		if current.HasSubItems() {
			index, graphErr := historical.BuildSubItemsIndex()
			if graphErr != nil {
				return graphErr
			}
			parents, graphErr := current.GetKeyValues(current.SubItems.ParentKeyID)
			if graphErr != nil {
				return graphErr
			}
			changes := map[string]string{}
			for child, parent := range index.Parents {
				if !restoring[parent] || current.GetBlockValue(child) == nil {
					continue
				}
				expected := index.Parents[parent]
				for restoring[expected] {
					expected = index.Parents[expected]
				}
				actual := ""
				if value := parents.GetValue(child); value != nil && value.Relation != nil && len(value.Relation.BlockIDs) > 0 {
					actual = value.Relation.BlockIDs[0]
				}
				if actual != expected && actual != parent {
					return fmt.Errorf("database parent entry [%s] changed since document deletion", child)
				}
				changes[child] = parent
			}
			if err = current.RestoreSubItemsParents(changes); err != nil {
				return err
			}
		}
		restoredItems[id] = append(restoredItems[id], itemIDs...)
	}
	// 先合并所有主键，再恢复双向关联，允许同一文档内的条目互相关联。
	for id, itemIDs := range restoredItems {
		for _, kv := range after[id].KeyValues {
			if after[id].IsSubItemsKey(kv.Key.ID) {
				continue
			}
			relation := kv.Key.Relation
			if relation == nil || !relation.IsTwoWay {
				continue
			}
			for _, value := range kv.Values {
				if !slices.Contains(itemIDs, value.BlockID) || value.Relation == nil || len(value.Relation.BlockIDs) == 0 {
					continue
				}
				dest, err := load(relation.AvID, nil)
				if err != nil {
					return err
				}
				back, err := dest.GetKeyValues(relation.BackKeyID)
				if err != nil || back.Key.Relation == nil || !back.Key.Relation.IsTwoWay ||
					back.Key.Relation.AvID != id || back.Key.Relation.BackKeyID != kv.Key.ID {
					return errors.New("database back relation changed since document deletion")
				}
				for _, targetID := range value.Relation.BlockIDs {
					if dest.GetBlockValue(targetID) == nil {
						return fmt.Errorf("related database entry [%s] is missing", targetID)
					}
					backValue := back.GetValue(targetID)
					if backValue == nil {
						backValue = &av.Value{ID: ast.NewNodeID(), KeyID: back.Key.ID, BlockID: targetID,
							Type: av.KeyTypeRelation, Relation: &av.ValueRelation{}}
						back.Values = append(back.Values, backValue)
					}
					if backValue.Relation == nil {
						return errors.New("database back relation value is invalid")
					}
					if !slices.Contains(backValue.Relation.BlockIDs, value.BlockID) {
						backValue.Relation.BlockIDs = append(backValue.Relation.BlockIDs, value.BlockID)
					}
				}
			}
		}
	}
	// 只合并指向本次恢复条目的历史关联，保留引用方其他条目的后续编辑。
	for id, itemIDs := range restoredItems {
		for _, sourceID := range av.GetSrcAvIDs(id) {
			historical, err := readBoundAttributeViewHistory(boundAttributeViewHistoryPath(historyDir, boxID, sourceID), boxID, sourceID)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			source, err := load(sourceID, historical)
			if err != nil {
				return err
			}
			for _, oldField := range historical.KeyValues {
				if source.IsSubItemsKey(oldField.Key.ID) {
					continue
				}
				if oldField.Key.Type != av.KeyTypeRelation || oldField.Key.Relation == nil || oldField.Key.Relation.AvID != id {
					continue
				}
				field, fieldErr := source.GetKeyValues(oldField.Key.ID)
				if fieldErr != nil || field.Key.Type != av.KeyTypeRelation || !reflect.DeepEqual(field.Key.Relation, oldField.Key.Relation) {
					continue
				}
				for _, oldValue := range oldField.Values {
					if oldValue.Relation == nil || source.GetBlockValue(oldValue.BlockID) == nil {
						continue
					}
					var missing []string
					value := field.GetValue(oldValue.BlockID)
					if value != nil && value.Relation == nil {
						return errors.New("database relation value is invalid")
					}
					for _, targetID := range oldValue.Relation.BlockIDs {
						if slices.Contains(itemIDs, targetID) && (value == nil || !slices.Contains(value.Relation.BlockIDs, targetID)) {
							missing = append(missing, targetID)
						}
					}
					if len(missing) == 0 {
						continue
					}
					if value == nil {
						value = oldValue.Clone()
						value.Relation.BlockIDs = nil
						field.Values = append(field.Values, value)
					}
					value.Relation.BlockIDs = restoreAttributeViewItemOrder(value.Relation.BlockIDs, oldValue.Relation.BlockIDs, missing)
					value.Relation.Contents = nil
				}
			}
		}
	}
	if len(restoredItems) == 0 && !restoredBindings {
		return nil
	}
	for id := range missingViews {
		tx.recordRestoredDatabase(boxID, id)
	}
	for _, view := range after {
		regenAttrViewGroups(view)
	}
	return tx.saveAttributeViewFieldChanges(&attributeViewFieldsSnapshot{boxID: boxID}, before, after)
}

// 按缺省优先级补齐当前树形组，遍历实际成员而非为每组扫描全库。
func boundHistorySubItemsFallbackOrder(group *av.View, index *av.SubItemsIndex, viewRanks map[string]int) []string {
	flatRanks := map[string]int{}
	order := []string{}
	for position, id := range group.GroupItemIDs {
		flatRanks[id] = position
		if parent, exists := index.Parents[id]; !exists || parent != "" {
			continue
		}
		pending := []string{id}
		for len(pending) > 0 {
			id = pending[len(pending)-1]
			pending = pending[:len(pending)-1]
			order = append(order, id)
			for child := len(index.Children[id]) - 1; child >= 0; child-- {
				pending = append(pending, index.Children[id][child])
			}
		}
	}
	rank := func(id string) int {
		if position, found := flatRanks[id]; found {
			return position
		}
		if position, found := viewRanks[id]; found {
			return len(group.GroupItemIDs) + position
		}
		return len(group.GroupItemIDs) + len(viewRanks)
	}
	slices.SortStableFunc(order, func(left, right string) int { return rank(left) - rank(right) })
	return order
}

// 仅将同一条目从历史列表的首块还原到外壳，不覆盖无关换绑或后续字段编辑。
func canRestoreListConversionBinding(tree *parse.Tree, historical, current *av.Value) bool {
	if current.IsDetached || current.Block == nil || historical.ID != current.ID || historical.KeyID != current.KeyID {
		return false
	}
	source := treenode.GetNodeInTree(tree, historical.Block.ID)
	if source == nil {
		return false
	}
	if source.Type == ast.NodeList {
		items := listConversionItems(source)
		if len(items) != 1 {
			return false
		}
		source = items[0]
	}
	if source.Type != ast.NodeListItem {
		return false
	}
	first := firstListConversionBlock(source)
	if first == nil || first.ID != current.Block.ID {
		return false
	}
	currentTree, err := LoadTreeByBlockID(first.ID)
	if err != nil || currentTree.ID != tree.ID || currentTree.Box != tree.Box {
		return false
	}
	return treenode.GetNodeInTree(currentTree, historical.Block.ID) == nil
}
