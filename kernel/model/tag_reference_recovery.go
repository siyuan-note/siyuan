// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/sha256"
	stdsql "database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 索引不保留已关闭笔记本的记录。仅在本机保留暂时不可见的绑定及已确认删除、尚未恢复完的目标。
// 缺少块树或索引未就绪本身不能证明文档已删除。
type tagRecoveryState struct {
	Suspended map[string][]sql.SuspendedTag
	Deleted   map[string]string
}

const tagRecoveryKey = "local-tag-reference-recovery"

var tagRecovery struct {
	sync.Mutex
	dir   string
	state *tagRecoveryState
}

func tagRecoveryLocked() *tagRecoveryState {
	if tagRecovery.state != nil && tagRecovery.dir == util.DataDir {
		return tagRecovery.state
	}
	state := &tagRecoveryState{}
	if util.DataDir != "" {
		if value := GetLocalStorage()[tagRecoveryKey]; value != nil {
			data, err := json.Marshal(value)
			if err != nil || json.Unmarshal(data, state) != nil {
				state = &tagRecoveryState{}
			}
		}
	}
	if state.Suspended == nil {
		state.Suspended = map[string][]sql.SuspendedTag{}
	}
	if state.Deleted == nil {
		state.Deleted = map[string]string{}
	}
	tagRecovery.dir, tagRecovery.state = util.DataDir, state
	return state
}

func saveTagRecoveryLocked(state *tagRecoveryState) {
	if util.DataDir == "" {
		return
	}
	if _, err := SetLocalStorageVals(map[string]any{tagRecoveryKey: state}); err != nil {
		logging.LogErrorf("save tag recovery: %s", err)
	}
}

// 本地只需要判定标签是否相同，不保留已关闭笔记本的标签原文。
func suspendedLabel(label string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(label))) }

func suspendTagReferences(box string) {
	if IsEncryptedBox(box) {
		return
	}
	sql.FlushQueue()
	entries, err := sql.TagsForClosingBox(box)
	if err != nil {
		logging.LogErrorf("suspend tag references: %s", err)
		return
	}
	tagRecovery.Lock()
	defer tagRecovery.Unlock()
	state := tagRecoveryLocked()
	if len(entries) == 0 && len(state.Suspended[box]) == 0 {
		return
	}
	for i := range entries {
		entries[i].Label = suspendedLabel(entries[i].Label)
	}
	state.Suspended[box] = entries
	saveTagRecoveryLocked(state)
}

func suspendedTags(label string) (ret []sql.SuspendedTag) {
	tagRecovery.Lock()
	defer tagRecovery.Unlock()
	state := tagRecoveryLocked()
	if len(state.Suspended) == 0 {
		return nil
	}
	label = suspendedLabel(label)
	for owner, items := range state.Suspended {
		if IsEncryptedBox(owner) || Conf.Box(owner) != nil && treenode.DocumentMetadataState(owner) == "ready" {
			continue
		}
		for _, item := range items {
			if item.Label == label && ast.IsNodeIDPattern(item.Box) && !IsEncryptedBox(item.Box) && state.Deleted[item.ID] == "" {
				ret = append(ret, item)
			}
		}
	}
	return
}

func queueDeletedTagRefs(box string, ids []string) {
	if !ast.IsNodeIDPattern(box) || IsEncryptedBox(box) {
		return
	}
	tagRecovery.Lock()
	defer tagRecovery.Unlock()
	state := tagRecoveryLocked()
	changed := false
	for _, id := range ids {
		rows, err := sql.TagReferenceRoots(id)
		if err == nil && len(rows) == 0 && !state.hasSuspendedSource(id) {
			continue
		}
		state.Deleted[id] = box
		changed = true
	}
	if changed {
		saveTagRecoveryLocked(state)
		preRefIndexChanged.Store(true)
	}
}

func (s *tagRecoveryState) hasSuspendedSource(id string) bool {
	for _, items := range s.Suspended {
		for _, entry := range items {
			if entry.ID == id {
				return true
			}
		}
	}
	return false
}

// 同步中同一文档的删除和重新写入可能是移动。只登记没有同步写入记录的删除。
func queueSyncedTagDeletes(removes, upserts []string) {
	moved := map[string]bool{}
	for _, p := range upserts {
		if strings.HasSuffix(p, ".sy") {
			moved[util.GetTreeID(p)] = true
		}
	}
	deleted := map[string][]string{}
	for _, p := range removes {
		p = strings.TrimPrefix(filepath.ToSlash(p), "/")
		box, _, ok := strings.Cut(p, "/")
		if !ok || !strings.HasSuffix(p, ".sy") {
			continue
		}
		id := util.GetTreeID(p)
		if !moved[id] && ast.IsNodeIDPattern(id) {
			deleted[box] = append(deleted[box], id)
		}
	}
	for box, ids := range deleted {
		queueDeletedTagRefs(box, ids)
	}
}

// 事务提交时只登记删除。由外层删除操作或后台预引用任务在释放事务锁后重试。
func retryDeletedTagRefs() {
	tagRecovery.Lock()
	state := tagRecoveryLocked()
	if len(state.Suspended) == 0 && len(state.Deleted) == 0 {
		tagRecovery.Unlock()
		return
	}
	pending := map[string]string{}
	changed := false
	for owner := range state.Suspended {
		if IsEncryptedBox(owner) || Conf.GetBox(owner) == nil || Conf.Box(owner) != nil && treenode.DocumentMetadataState(owner) == "ready" {
			delete(state.Suspended, owner)
			changed = true
		}
	}
	for id, box := range state.Deleted {
		pending[id] = box
	}
	if changed {
		saveTagRecoveryLocked(state)
	}
	tagRecovery.Unlock()
	for id, box := range pending {
		if !ast.IsNodeIDPattern(id) || !ast.IsNodeIDPattern(box) || IsEncryptedBox(box) || Conf.Box(box) == nil || treenode.DocumentMetadataState(box) != "ready" {
			continue
		}
		// 撤销后重做、移动和快照恢复都可能恢复原 ID。
		current, lookupErr := treenode.LookupBlockTree(id)
		if lookupErr != nil && !errors.Is(lookupErr, stdsql.ErrNoRows) {
			continue
		}
		restored := current != nil
		if !restored {
			if err := WithTransactionHistory(func(execute func(*Transaction) error) error {
				sql.FlushQueue()
				if _, err := treenode.LookupBlockTree(id); !errors.Is(err, stdsql.ErrNoRows) {
					return err
				}
				return restoreDeletedTagRefs(box, []string{id}, execute)
			}); err != nil {
				logging.LogErrorf("restore deleted tag references: %s", err)
				continue
			}
			sql.FlushQueue()
			if rows, err := sql.TagReferenceRoots(id); err != nil || len(rows) > 0 {
				continue
			}
		}
		tagRecovery.Lock()
		if state.Deleted[id] == box && (restored || !state.hasSuspendedSource(id)) {
			delete(state.Deleted, id)
			saveTagRecoveryLocked(state)
		}
		tagRecovery.Unlock()
	}
}
