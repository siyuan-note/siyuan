// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

const eventSourcePurged = "sourcePurged"

// SourcePurgePreview 用同一份计划生成确认信息和校验令牌，覆盖筛选和分页之外的同源卡片。
type SourcePurgePreview struct {
	CardCount   int    `json:"cardCount"`
	ReviewCount int    `json:"reviewCount"`
	Token       string `json:"token"`
}

type sourcePurgeHistory struct {
	Token       string   `json:"token"`
	EventIDs    []string `json:"eventIDs"`
	RevisionIDs []string `json:"revisionIDs"`
}

func (store *Store) purgeSourceLocked(ctx context.Context, request SourceLifecycleRequest, requiredStatus string, commit bool) (SourceLifecycleResult, error) {
	var result SourceLifecycleResult
	if strings.TrimSpace(request.SourceID) == "" || commit && (strings.TrimSpace(request.OperationID) == "" || request.ChangedAt <= 0 || request.ExpectedRevision == "" || request.PurgeToken == "") {
		return result, errors.New("invalid flashcard source purge request")
	}
	if commit {
		batch, found, err := store.findAppliedOperationLocked(ctx, request.OperationID)
		if err != nil {
			return result, err
		}
		if found {
			if len(batch.Changes) < 2 {
				return result, ErrOperationConflict
			}
			first, last := batch.Changes[0].Revision, batch.Changes[len(batch.Changes)-1].Event
			var history sourcePurgeHistory
			if first == nil || first.EntityType != EntityCardSource || !first.Deleted || first.EntityID != request.SourceID ||
				len(first.ParentRevisionIDs) != 1 || first.ParentRevisionIDs[0] != request.ExpectedRevision || first.UpdatedAt != request.ChangedAt ||
				last == nil || last.EventType != eventSourcePurged || decodeStrictJSON(last.Payload, &history) != nil || history.Token != request.PurgeToken {
				return result, ErrOperationConflict
			}
			return SourceLifecycleResult{Batch: &batch, SourceRevision: *first}, nil
		}
	}
	source, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, request.SourceID)
	if err != nil {
		return result, err
	}
	if !found || source.Deleted {
		return result, ErrEntityNotFound
	}
	var value CardSource
	if err = decodeStrictJSON(source.Payload, &value); err != nil {
		return result, err
	}
	if value.Status != requiredStatus || commit && source.RevisionID != request.ExpectedRevision {
		return result, ErrRevisionConflict
	}
	targets, history, preview, err := store.projection.sourcePurgePlan(ctx, source)
	if err != nil {
		return result, err
	}
	if requiredStatus == "orphaned" {
		if value.SourceType != "anki" || preview.CardCount == 0 {
			return result, ErrRevisionConflict
		}
		if err = store.projection.checkOrphanedAnkiCards(ctx, source.EntityID, preview.CardCount); err != nil {
			return result, err
		}
	}
	if !commit {
		return SourceLifecycleResult{SourceRevision: source, PurgePreview: &preview}, nil
	}
	if preview.Token != request.PurgeToken {
		return result, ErrRevisionConflict
	}

	changes, err := sourcePurgeChanges(request.OperationID, request.ChangedAt, targets, history, preview.Token)
	if err != nil {
		return result, err
	}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return result, err
	}
	batch, err := store.applyLocked(ctx, request.OperationID, changes)
	if err != nil {
		return result, err
	}
	return SourceLifecycleResult{Batch: &batch, SourceRevision: *changes[0].Revision}, nil
}

// 原文暂不可用不代表闪卡引用异常。共享卡型和模板不在删除计划内，预览和提交时都要复核全部同源卡。
func (projection *Projection) checkOrphanedAnkiCards(ctx context.Context, sourceID string, cardCount int) error {
	var invalid int
	err := projection.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cards c
		JOIN card_sources s ON s.id = c.source_id
		WHERE c.source_id = ? AND c.generation_status <> 'deleted'
		AND NOT (`+sourceReferencesReadySQL+` AND `+cardTemplateReadySQL+` AND `+cardReviewStateReadySQL+`)`, sourceID).Scan(&invalid)
	if err != nil {
		return err
	}
	if invalid != cardCount {
		return ErrRevisionConflict
	}
	return nil
}

func sourcePurgeChanges(operationID string, changedAt int64, targets []EntityRevision, history sourcePurgeHistory, token string) ([]Change, error) {
	source := targets[0]
	// 所有从属实体都写入正常的删除修订。保留共享卡型、卡包、标签、预设和笔记正文。
	changes := make([]Change, 0, len(targets)+1)
	for _, target := range targets {
		revision, err := NewOperationEntityRevision(operationID, target.EntityType, target.EntityID,
			[]string{target.RevisionID}, changedAt, true, struct{}{})
		if err != nil {
			return nil, err
		}
		changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
	}
	history.Token = token
	history.RevisionIDs = append(history.RevisionIDs, changes[0].Revision.RevisionID)
	payload, err := CanonicalJSON(history)
	if err != nil {
		return nil, err
	}
	changes = append(changes, Change{Kind: RecordEvent, Event: &Event{EventType: eventSourcePurged,
		EventID:  DeterministicID(eventSourcePurged, operationID, source.EntityID),
		EntityID: source.EntityID, OccurredAt: changedAt, Payload: payload}})
	return changes, nil
}

func (projection *Projection) sourcePurgePlan(ctx context.Context, source EntityRevision) ([]EntityRevision, sourcePurgeHistory, SourcePurgePreview, error) {
	var preview SourcePurgePreview
	var history sourcePurgeHistory
	// 复习会话和卡包可能包含其他卡片，只删除当前卡片的成员关系。
	rows, err := projection.db.QueryContext(ctx, `WITH owned AS (SELECT id FROM cards WHERE source_id=?1),
        targets(kind,id) AS (
        SELECT 'cardSource',?1
        UNION ALL SELECT 'cardSourceRef',id FROM card_source_refs WHERE source_id=?1
        UNION ALL SELECT 'card',id FROM owned
        UNION ALL SELECT 'reviewState',card_id FROM review_states WHERE card_id IN owned
        UNION ALL SELECT 'sessionCard',id FROM session_cards WHERE card_id IN owned
        UNION ALL SELECT 'reviewSetMembership',id FROM review_set_memberships WHERE card_id IN owned
        UNION ALL SELECT 'legacyCardAlias',id FROM legacy_card_aliases WHERE card_id IN owned
        UNION ALL SELECT 'tagAssignment',id FROM tag_assignments WHERE (target_type='source' AND target_id=?1)
            OR (target_type='card' AND target_id IN owned)
        )
        SELECT t.kind,t.id,e.revision_id,EXISTS(SELECT 1 FROM entity_conflicts c
            WHERE c.resolved=0 AND c.entity_type=t.kind AND c.entity_id=t.id)
        FROM targets t JOIN entities e ON e.entity_type=t.kind AND e.entity_id=t.id AND e.deleted=0
        ORDER BY t.kind='cardSource' DESC,t.kind,t.id`, source.EntityID)
	if err != nil {
		return nil, history, preview, err
	}
	defer rows.Close()
	var targets []EntityRevision
	var ids []string
	for rows.Next() {
		var target EntityRevision
		var conflict bool
		if err = rows.Scan(&target.EntityType, &target.EntityID, &target.RevisionID, &conflict); err != nil {
			return nil, history, preview, err
		}
		if conflict {
			return nil, history, preview, ErrRevisionConflict
		}
		if target.EntityType == EntityCard {
			preview.CardCount++
		}
		targets = append(targets, target)
		ids = append(ids, target.RevisionID)
	}
	if err = rows.Err(); err != nil {
		return nil, history, preview, err
	}
	if len(targets) == 0 || targets[0].RevisionID != source.RevisionID {
		return nil, history, preview, ErrRevisionConflict
	}

	// 块闪卡重新制卡会复用 ID。只清除本次确认过的事件和卡源修订，避免按设备时间推断新旧记录。
	records, err := projection.db.QueryContext(ctx, `SELECT event_type,event_id FROM events
        WHERE entity_id IN (SELECT id FROM cards WHERE source_id=?1)
        UNION ALL SELECT 'source',revision_id FROM entity_revisions
        WHERE entity_type='cardSource' AND entity_id=?1 AND NOT EXISTS(
            SELECT 1 FROM purged_history WHERE record_type='source' AND record_id=revision_id)
        ORDER BY 1,2`, source.EntityID)
	if err != nil {
		return nil, history, preview, err
	}
	defer records.Close()
	for records.Next() {
		var kind, id string
		if err = records.Scan(&kind, &id); err != nil {
			return nil, history, preview, err
		}
		if kind == "source" {
			history.RevisionIDs = append(history.RevisionIDs, id)
		} else if isCardHistoryEvent(kind) {
			history.EventIDs = append(history.EventIDs, id)
			if kind == EventReview {
				preview.ReviewCount++
			}
		} else {
			continue
		}
		ids = append(ids, id)
	}
	if err = records.Err(); err != nil {
		return nil, history, preview, err
	}
	preview.Token = DeterministicID("purge-source-preview", ids...)
	return targets, history, preview, nil
}

func isCardHistoryEvent(kind string) bool {
	return kind == EventReview || kind == EventReviewUndone || kind == EventCardStateChanged || kind == EventReviewConflictResolved
}

// 日志按设备重放，删除记录可能先于被删除的事件到达。索引重建也必须保留这个边界。
func projectSourcePurge(ctx context.Context, tx *sql.Tx, event *Event) error {
	var history sourcePurgeHistory
	if err := decodeStrictJSON(event.Payload, &history); err != nil {
		return err
	}
	for _, statement := range []string{
		`INSERT OR IGNORE INTO purged_history SELECT 'source',value FROM json_each(?,'$.revisionIDs')`,
		`INSERT OR IGNORE INTO purged_history SELECT 'event',value FROM json_each(?,'$.eventIDs')`,
		`DELETE FROM review_events WHERE event_id IN(SELECT value FROM json_each(?,'$.eventIDs'))`,
		`DELETE FROM events WHERE event_id IN(SELECT value FROM json_each(?,'$.eventIDs'))`,
	} {
		if _, err := tx.ExecContext(ctx, statement, string(event.Payload)); err != nil {
			return err
		}
	}
	return nil
}
