// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
)

const eventPresetLimit = "presetReviewLimit"

// 3.9.0 严格解码预设，但会原样同步和重放扩展事件。开关与预设修订在同一批次提交，不改变原预设格式。
type presetOptions struct {
	SchedulerPreset
	IncludeNewInReviewLimit *bool `json:"includeNewInReviewLimit,omitempty"`
}

func presetLimitChange(revisionID, presetID string, at int64, enabled bool) Change {
	value := strconv.AppendBool(nil, enabled)
	return Change{Kind: RecordEvent, Event: &Event{EventID: eventPresetLimit + ":" + revisionID,
		EntityID: presetID, EventType: eventPresetLimit, OccurredAt: at, Payload: value}}
}

func splitPresetLimits(operationID string, mutations []EntityMutation) ([]EntityMutation, []Change, error) {
	var events []Change
	for i, mutation := range mutations {
		if mutation.EntityType != EntitySchedulerPreset || mutation.Deleted {
			continue
		}
		var options presetOptions
		if err := decodeStrictJSON(mutation.Payload, &options); err != nil {
			return nil, nil, err
		}
		if options.IncludeNewInReviewLimit == nil {
			continue
		}
		if len(events) == 0 {
			mutations = slices.Clone(mutations)
		}
		payload, err := CanonicalJSON(options.SchedulerPreset)
		if err != nil {
			return nil, nil, err
		}
		mutations[i].Payload = payload
		id := OperationRevisionID(operationID, mutation.EntityType, mutation.EntityID)
		events = append(events, presetLimitChange(id, mutation.EntityID, mutation.UpdatedAt, *options.IncludeNewInReviewLimit))
	}
	return mutations, events, nil
}

// 旧版编辑不会生成开关事件，沿当前分支继承最近一次显式设置。删除后重建不继承。
func (projection *Projection) includeNewInReviewLimit(ctx context.Context, revision EntityRevision) (bool, error) {
	var payload []byte
	err := projection.db.QueryRowContext(ctx, `WITH RECURSIVE history(id) AS (
        SELECT ?
        UNION
        SELECT p.parent_revision_id FROM history h
        JOIN revision_parents p ON p.revision_id = h.id
        JOIN entity_revisions r ON r.revision_id = p.parent_revision_id AND r.deleted = 0
        WHERE NOT EXISTS (SELECT 1 FROM events WHERE event_id = ? || h.id)
    )
    SELECT e.payload FROM history h JOIN events e ON e.event_id = ? || h.id
        WHERE e.event_type = ? AND e.entity_id = ? ORDER BY e.occurred_at DESC, e.event_id LIMIT 1`,
		revision.RevisionID, eventPresetLimit+":", eventPresetLimit+":", eventPresetLimit, revision.EntityID).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var enabled bool
	err = json.Unmarshal(payload, &enabled)
	return enabled, err
}

// PresentPresetLimits 只给管理界面的返回副本补充开关，不改动权威批次和修订。
func (projection *Projection) PresentPresetLimits(ctx context.Context, revisions []EntityRevision) error {
	for i, revision := range revisions {
		if revision.EntityType != EntitySchedulerPreset || revision.Deleted {
			continue
		}
		enabled, err := projection.includeNewInReviewLimit(ctx, revision)
		if err != nil {
			return err
		}
		if enabled {
			var options presetOptions
			if err = decodeStrictJSON(revision.Payload, &options); err != nil {
				return err
			}
			options.IncludeNewInReviewLimit = &enabled
			revisions[i].Payload, err = CanonicalJSON(options)
			if err != nil {
				return err
			}
		}
	}
	return nil
}
