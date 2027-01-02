// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"sort"
)

// 迁移操作的身份仍包含本地配置，以保证操作与摘要一一对应。只在投影中标记已校验的全量迁移根修订。
func projectLegacyMigrationBatch(ctx context.Context, tx *sql.Tx, batch *OperationBatch) error {
	payload, ok, err := legacyPreparation(batch)
	if err != nil || !ok {
		return err
	}
	records := batch.Changes[:len(batch.Changes)-1]
	if incremental, valid := legacyPreparationShape(batch); incremental || !valid {
		return nil
	}
	if err = validateLegacyReplayPreparation(records, &payload, false); err != nil {
		return err
	}
	sort.Slice(payload.InputFiles, func(i, j int) bool { return payload.InputFiles[i].Path < payload.InputFiles[j].Path })
	digest, err := checksum(payload.InputFiles)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO legacy_migration_batches(batch_id, input_digest) VALUES (?, ?)", batch.BatchID, digest)
	return err
}

// 等价根共享后继。只要其中任一版本已有后继，其他等价根就不能重新覆盖用户修改或与之冲突。
// 保留每个原始修订及其父边，供复习历史、撤销和后续同步按原 ID 查询。
func reconcileRevisionBranches(ctx context.Context, tx *sql.Tx, revision *EntityRevision, currentID string) (bool, error) {
	rows, err := tx.QueryContext(ctx, `SELECT r.revision_id, r.updated_at, r.deleted, r.payload, COALESCE(m.input_digest, ''),
		CASE WHEN r.entity_type = 'reviewState' AND m.batch_id IS NOT NULL THEN json_remove(r.payload, '$.stateRevisionID') END,
		EXISTS(SELECT 1 FROM revision_parents p WHERE p.parent_revision_id = r.revision_id)
		FROM entity_revisions r LEFT JOIN legacy_migration_batches m ON r.batch_id = m.batch_id
		WHERE r.entity_type = ? AND r.entity_id = ?`, revision.EntityType, revision.EntityID)
	if err != nil {
		return false, fmt.Errorf("query flashcard revision branches: %w", err)
	}
	defer rows.Close()
	type rootKey struct {
		input     string
		updatedAt int64
		payload   string
	}
	type branch struct {
		root     EntityRevision
		hasChild bool
	}
	roots := map[rootKey]branch{}
	var leaves []EntityRevision
	merged := false
	for rows.Next() {
		r := EntityRevision{EntityType: revision.EntityType, EntityID: revision.EntityID}
		var payload, normalizedState []byte
		var input string
		var hasChild bool
		if err = rows.Scan(&r.RevisionID, &r.UpdatedAt, &r.Deleted, &payload, &input, &normalizedState, &hasChild); err != nil {
			return false, err
		}
		r.Payload = payload
		if input == "" {
			if !hasChild {
				leaves = append(leaves, r)
			}
			continue
		}
		// 载荷已经规范化，复习状态的自引用也已校验。只排除这个字段，保留所有排期和进度差异。
		if r.EntityType == EntityReviewState {
			payload = normalizedState
		}
		key := rootKey{input, r.UpdatedAt, string(payload)}
		// 旧版卡源引用的时间来自卡包或最后一次复习。不同快照全量迁移出的同一引用只比较完整内容，
		// 排期、删除和后续编辑仍按各自的修订处理。
		if r.EntityType == EntityCardSourceRef && !r.Deleted {
			key = rootKey{payload: string(payload)}
		}
		previous, found := roots[key]
		merged = merged || found
		previous.hasChild = previous.hasChild || hasChild
		if !found || revisionWins(r.Deleted, r.UpdatedAt, r.RevisionID, previous.root.Deleted, previous.root.UpdatedAt, previous.root.RevisionID) {
			previous.root = r
		}
		roots[key] = previous
	}
	if err = rows.Err(); err != nil {
		return false, err
	}
	for _, branch := range roots {
		if !branch.hasChild {
			leaves = append(leaves, branch.root)
		}
	}
	if len(leaves) == 0 {
		return false, ErrProjectionConflict
	}
	// 修订图无环，只有一个末端时其他修订必定都是它的祖先，不能再按时间戳选回旧版本。
	// 仍有多条分支且没有等价迁移根时，交给常规冲突处理。
	if len(leaves) > 1 && !merged {
		return false, nil
	}
	selected := leaves[0]
	ids := make([]string, 0, len(leaves))
	for _, leaf := range leaves {
		ids = append(ids, leaf.RevisionID)
		if revisionWins(leaf.Deleted, leaf.UpdatedAt, leaf.RevisionID, selected.Deleted, selected.UpdatedAt, selected.RevisionID) {
			selected = leaf
		}
	}
	if selected.RevisionID != currentID {
		if err = upsertCurrentRevision(ctx, tx, &selected); err != nil {
			return true, err
		}
	}
	if _, err = tx.ExecContext(ctx, `UPDATE entity_conflicts SET resolved = 1, selected_revision_id = ?
		WHERE entity_type = ? AND entity_id = ? AND resolved = 0`, selected.RevisionID, revision.EntityType, revision.EntityID); err != nil {
		return true, err
	}
	if len(ids) > 1 {
		return true, recordEntityConflicts(ctx, tx, revision, selected.RevisionID, ids)
	}
	return true, nil
}

func (projection *Projection) usesConflictingMigrationLimit(ctx context.Context, cards []studyCandidate, setIDs []string) (bool, error) {
	if len(cards) == 0 {
		return false, nil
	}
	rows, err := projection.db.QueryContext(ctx, "SELECT entity_type, entity_id FROM legacy_limit_conflicts")
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind EntityType
		var id string
		if err = rows.Scan(&kind, &id); err != nil {
			return false, err
		}
		if kind == EntityReviewSet && slices.Contains(setIDs, id) || kind == EntitySchedulerPreset &&
			slices.ContainsFunc(cards, func(card studyCandidate) bool { return card.presetID == id }) {
			return true, nil
		}
	}
	return false, rows.Err()
}
