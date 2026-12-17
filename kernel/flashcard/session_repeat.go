// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"errors"
	"slices"
)

// sessionScheduleMatches 允许尚未评分的卡片沿用恢复资格后的排期，评分、重置及分叉修订仍使原排期失效。
func (projection *Projection) sessionScheduleMatches(ctx context.Context, card SessionCard, current string) (bool, error) {
	if card.StateRevisionID == "" {
		return true, nil
	}
	for current != card.StateRevisionID {
		var parent string
		err := projection.db.QueryRowContext(ctx, `SELECT json_extract(revision.parent_revision_ids, '$[0]')
			FROM entity_revisions revision
			JOIN events event ON event.batch_id = revision.batch_id AND event.entity_id = revision.entity_id
			WHERE revision.revision_id = ? AND revision.entity_type = ? AND revision.entity_id = ?
			AND json_array_length(revision.parent_revision_ids) = 1 AND event.event_type = ?
			AND json_extract(event.payload, '$.action') IN (?, ?, ?, ?, ?)`, current, EntityReviewState, card.CardID,
			EventCardStateChanged, CardActionSuspend, CardActionResume, CardActionBury, CardActionUnbury, CardActionSetDue).Scan(&parent)
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		current = parent
	}
	return true, nil
}

// excludedSessionCards 查找本轮中明确移出卡包的卡片，评分造成的动态筛选变化不在此列。
func (projection *Projection) excludedSessionCards(ctx context.Context, session StudySession,
	cardIDs []string) (map[string]struct{}, error) {
	setIDs := session.ReviewSetIDs
	if session.ReviewSetID != "" && !slices.Contains(setIDs, session.ReviewSetID) {
		setIDs = append(slices.Clone(setIDs), session.ReviewSetID)
	}
	if len(setIDs) == 0 || len(cardIDs) == 0 {
		return nil, nil
	}
	setsJSON, err := CanonicalJSON(setIDs)
	if err != nil {
		return nil, err
	}
	cardsJSON, err := CanonicalJSON(cardIDs)
	if err != nil {
		return nil, err
	}
	rows, err := projection.db.QueryContext(ctx, `SELECT DISTINCT membership.card_id
		FROM review_set_memberships membership
		JOIN review_sets s ON s.id = membership.review_set_id
		JOIN entities current ON current.entity_type = ? AND current.entity_id = membership.id
		WHERE membership.mode = ? AND current.deleted = 0 AND current.updated_at >= ?
		AND membership.review_set_id IN (SELECT value FROM json_each(?))
		AND membership.card_id IN (SELECT value FROM json_each(?))`,
		EntityReviewSetMembership, MembershipExclude, session.StartedAt, string(setsJSON), string(cardsJSON))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ret := map[string]struct{}{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ret[id] = struct{}{}
	}
	return ret, rows.Err()
}

// canRepeatSessionCard 仅允许当前会话产生的学习排期回队，其他会话或管理操作产生的排期不继承。
// 回队资格从已认证的持久修订推导，读取队列不改写状态，保留撤销评分所需的修订链。
func (projection *Projection) canRepeatSessionCard(ctx context.Context, card SessionCard, state ReviewState) (bool, error) {
	if card.Status != "reviewed" || (state.State != "learning" && state.State != "relearning") || state.Due <= 0 {
		return false, nil
	}
	var sameBatch bool
	err := projection.db.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM entities current
		JOIN entity_revisions session_revision ON session_revision.revision_id = current.revision_id
		JOIN entity_revisions state_revision ON state_revision.batch_id = session_revision.batch_id
		WHERE current.entity_type = ? AND current.entity_id = ? AND current.deleted = 0
		AND state_revision.revision_id = ? AND state_revision.entity_type = ? AND state_revision.entity_id = ?
	)`, EntitySessionCard, card.ID, state.StateRevisionID, EntityReviewState, card.CardID).Scan(&sameBatch)
	return sameBatch, err
}
