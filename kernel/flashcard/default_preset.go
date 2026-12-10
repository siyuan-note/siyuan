// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"

	"github.com/open-spaced-repetition/go-fsrs/v3"
)

var errDeleteDefaultPreset = errors.New("the default flashcard scheduling preset cannot be deleted")

// restoreDefaultPresetLocked 从历史有效修订恢复曾被删除的内置预设，保留原 ID 和已有引用。
func (store *Store) restoreDefaultPresetLocked(ctx context.Context) error {
	current, found, err := store.projection.CurrentEntity(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil || !found || !current.Deleted {
		return err
	}
	var payload []byte
	var sourceID string
	err = store.projection.db.QueryRowContext(ctx, `SELECT revision_id, payload FROM entity_revisions
        WHERE entity_type = ? AND entity_id = ? AND deleted = 0
        ORDER BY updated_at DESC, revision_id DESC LIMIT 1`, EntitySchedulerPreset, legacyPresetID).Scan(&sourceID, &payload)
	if errors.Is(err, sql.ErrNoRows) {
		weights := fsrs.DefaultWeights()
		param := fsrs.DefaultParam()
		payload, err = CanonicalJSON(SchedulerPreset{
			ID: legacyPresetID, Name: "Default", SchedulerVersion: SchedulerVersionFSRS6,
			RequestRetention: param.RequestRetention, MaximumInterval: int(param.MaximumInterval), Weights: weights[:],
			NewLimit: 20, ReviewLimit: 200, BuryNewSiblings: true, BuryReviewSiblings: true, LeechThreshold: 8, LeechAction: "tag",
		})
	}
	if err != nil {
		return err
	}
	parents, err := store.projection.conflictRevisionIDs(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil {
		return err
	}
	if len(parents) == 0 {
		parents = []string{current.RevisionID}
	}
	operationID := DeterministicID("restore-default-preset", append([]string{sourceID}, parents...)...)
	revision, err := NewOperationEntityRevision(operationID, EntitySchedulerPreset, legacyPresetID, parents,
		current.UpdatedAt, false, json.RawMessage(payload))
	if err != nil {
		return err
	}
	_, err = store.applyLocked(ctx, operationID, []Change{{Kind: RecordEntityRevision, Revision: &revision}})
	return err
}

// validateSchedulerPresetEdit 保留可读取的旧排期参数，只限制新增或修改的值。
func validateSchedulerPresetEdit(payload json.RawMessage, current EntityRevision) error {
	var preset, previous SchedulerPreset
	if err := decodeStrictJSON(payload, &preset); err != nil {
		return err
	}
	if !current.Deleted && len(current.Payload) > 0 {
		if err := decodeStrictJSON(current.Payload, &previous); err != nil {
			return err
		}
	}
	cents := preset.RequestRetention * 100
	if preset.RequestRetention != previous.RequestRetention &&
		(preset.RequestRetention < 0.01 || preset.RequestRetention > 0.99 || math.Abs(cents-math.Round(cents)) > 1e-9) {
		return errors.New("scheduler preset target retention must be 0.01-0.99 in steps of 0.01")
	}
	if preset.MaximumInterval != previous.MaximumInterval && (preset.MaximumInterval < 1 || preset.MaximumInterval > 36500) {
		return errors.New("scheduler preset maximum interval must be 1-36500 days")
	}
	return nil
}
