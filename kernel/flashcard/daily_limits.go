// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"
)

type presetDailyUsage struct {
	newCards    int
	reviewCards int
}

type presetDailyBudget struct {
	usage    map[string]presetDailyUsage
	reviewed map[string]struct{}
	presets  map[string]presetOptions
}

// StudyDayOptions 保存当前查询时刻及客户端本地复习日界。
type StudyDayOptions struct {
	Now            int64 `json:"now,omitempty"`
	ReviewDayStart int64 `json:"reviewDayStart,omitempty"`
	ReviewDayEnd   int64 `json:"reviewDayEnd,omitempty"`
}

// reviewDayBounds 使用调用方的本地日界，未提供时按内核本地日历计算，兼容夏令时切换。
func reviewDayBounds(now, start, end int64) (int64, int64, error) {
	if start == 0 && end == 0 {
		local := time.UnixMilli(now).In(time.Local)
		day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, local.Location())
		return day.UnixMilli(), day.AddDate(0, 0, 1).UnixMilli(), nil
	}
	if start > now || end <= now || end-start < int64(23*time.Hour/time.Millisecond) ||
		end-start > int64(25*time.Hour/time.Millisecond) {
		return 0, 0, errors.New("flashcard review day boundaries are invalid")
	}
	return start, end, nil
}

// dailyPresetBudget 按当天首次有效正常评分计算用量，不为缺少原状态的导入历史推测新卡类别。
func (projection *Projection) dailyPresetBudget(ctx context.Context, start, end int64) (*presetDailyBudget, error) {
	// 撤销可以跨日，只按候选卡和复习事件 ID 核对，不能限制撤销发生的时间。
	rows, err := projection.db.QueryContext(ctx, `SELECT review.card_id,
		COALESCE(preset.entity_id, ''), review.before_state
		FROM review_events review
		LEFT JOIN entity_revisions preset ON preset.revision_id = review.preset_revision_id
			AND preset.entity_type = ?
		WHERE review.reviewed_at >= ? AND review.reviewed_at < ?
			AND review.kind = 'review' AND review.review_mode = 'normal'
			AND NOT EXISTS (SELECT 1 FROM events undo INDEXED BY idx_events_entity_time
				WHERE undo.entity_id = review.card_id AND undo.event_type = ?
				AND json_extract(undo.payload, '$.reviewEventID') = review.event_id)
		ORDER BY review.reviewed_at, review.event_id`, EntitySchedulerPreset, start, end, EventReviewUndone)
	if err != nil {
		return nil, fmt.Errorf("query flashcard daily preset usage: %w", err)
	}
	defer rows.Close()
	budget := &presetDailyBudget{usage: map[string]presetDailyUsage{}, reviewed: map[string]struct{}{},
		presets: map[string]presetOptions{}}
	for rows.Next() {
		var cardID, presetID string
		var beforePayload []byte
		if err = rows.Scan(&cardID, &presetID, &beforePayload); err != nil {
			return nil, fmt.Errorf("scan flashcard daily preset usage: %w", err)
		}
		if _, found := budget.reviewed[cardID]; found {
			continue
		}
		if len(beforePayload) == 0 || presetID == "" {
			continue
		}
		var before ReviewStateSnapshot
		if err = decodeStrictJSON(beforePayload, &before); err != nil {
			return nil, err
		}
		budget.reviewed[cardID] = struct{}{}
		usage := budget.usage[presetID]
		if before.State == "new" {
			usage.newCards++
		} else {
			usage.reviewCards++
		}
		budget.usage[presetID] = usage
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flashcard daily preset usage: %w", err)
	}
	return budget, nil
}

func (budget *presetDailyBudget) selectCard(ctx context.Context, projection *Projection,
	cardID, presetID, state string) (bool, error) {
	if _, found := budget.reviewed[cardID]; found {
		return true, nil
	}
	preset, found := budget.presets[presetID]
	if !found {
		revision, exists, err := projection.CurrentEntity(ctx, EntitySchedulerPreset, presetID)
		if err != nil {
			return false, err
		}
		if !exists || revision.Deleted {
			return false, fmt.Errorf("%w: scheduler preset [%s]", ErrEntityNotFound, presetID)
		}
		if err = decodeStrictJSON(revision.Payload, &preset); err != nil {
			return false, err
		}
		enabled, err := projection.includeNewInReviewLimit(ctx, revision)
		if err != nil {
			return false, err
		}
		preset.IncludeNewInReviewLimit = &enabled
		budget.presets[presetID] = preset
	}
	usage := budget.usage[presetID]
	if *preset.IncludeNewInReviewLimit && usage.newCards+usage.reviewCards >= preset.ReviewLimit {
		return false, nil
	}
	if state == "new" {
		if usage.newCards >= preset.NewLimit {
			return false, nil
		}
		usage.newCards++
	} else {
		if usage.reviewCards >= preset.ReviewLimit {
			return false, nil
		}
		usage.reviewCards++
	}
	budget.usage[presetID] = usage
	return true, nil
}

// 先分配本轮能入选的旧卡，再给新卡分配剩余额度。按原下标返回，保留优先级、临时排序和指定顺序。
func (budget *presetDailyBudget) selectCards(ctx context.Context, projection *Projection, count, reviewLimit int,
	candidate func(int) (cardID, presetID, state string)) ([]bool, error) {
	selected := make([]bool, count)
	for _, newCards := range []bool{false, true} {
		for i := range count {
			id, presetID, state := candidate(i)
			if (state == "new") != newCards {
				continue
			}
			if !newCards && reviewLimit == 0 {
				break
			}
			allowed, err := budget.selectCard(ctx, projection, id, presetID, state)
			if err != nil {
				return nil, err
			}
			selected[i] = allowed
			if allowed && !newCards {
				reviewLimit--
			}
		}
	}
	return selected, nil
}

func (projection *Projection) limitStudyQueueByPreset(ctx context.Context, results []studyCandidate,
	start, end int64, reviewLimit int) ([]studyCandidate, error) {
	budget, err := projection.dailyPresetBudget(ctx, start, end)
	if err != nil {
		return nil, err
	}
	allowed, err := budget.selectCards(ctx, projection, len(results), reviewLimit, func(i int) (string, string, string) {
		item := &results[i]
		return item.cardID, item.presetID, item.state
	})
	if err != nil {
		return nil, err
	}
	selected := make([]studyCandidate, 0, len(results))
	for i, ok := range allowed {
		if ok {
			selected = append(selected, results[i])
		}
	}
	return selected, nil
}

// SessionQueueAt 重新检查会话范围和复习资格，保留持久会话顺序及排期。
func (projection *Projection) SessionQueueAt(ctx context.Context, sessionID string,
	options StudyDayOptions) ([]SessionQueueCard, error) {
	now := options.Now
	if now <= 0 {
		return nil, errors.New("flashcard session queue time is invalid")
	}
	queue, err := projection.SessionQueue(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	revision, found, err := projection.CurrentEntity(ctx, EntityStudySession, sessionID)
	if err != nil {
		return nil, err
	}
	if !found || revision.Deleted {
		return nil, ErrEntityNotFound
	}
	var session StudySession
	if err = decodeStrictJSON(revision.Payload, &session); err != nil {
		return nil, err
	}
	if session.Status != "active" {
		return queue, nil
	}
	eligible, err := projection.eligibleSessionCards(ctx, session, queue, now)
	if err != nil {
		return nil, err
	}
	var undoCandidates []string
	for _, item := range queue {
		if _, available := eligible[item.Card.ID]; item.SessionCard.Status == "reviewed" && !available {
			undoCandidates = append(undoCandidates, item.Card.ID)
		}
	}
	excluded, err := projection.excludedSessionCards(ctx, session, undoCandidates)
	if err != nil {
		return nil, err
	}
	for i := range queue {
		_, queue[i].UndoBlocked = excluded[queue[i].Card.ID]
	}
	if session.ReviewMode == "reinforcement" {
		for index := range queue {
			item := &queue[index]
			if item.SessionCard.Status == "queued" || item.SessionCard.Status == "shown" {
				if _, available := eligible[item.Card.ID]; !available {
					item.SessionCard.Status = "skipped"
					item.SessionCard.SkipReason = "no-longer-eligible"
				}
			}
		}
		return queue, nil
	}
	start, end := options.ReviewDayStart, options.ReviewDayEnd
	if start == 0 && end == 0 && now >= session.ReviewDayStart && now < session.ReviewDayEnd {
		start, end = session.ReviewDayStart, session.ReviewDayEnd
	}
	start, end, err = reviewDayBounds(now, start, end)
	if err != nil {
		return nil, err
	}
	budget, err := projection.dailyPresetBudget(ctx, start, end)
	if err != nil {
		return nil, err
	}
	candidates := make([]int, 0, len(queue))
	for index := range queue {
		item := &queue[index]
		if item.SessionCard.Status == "reviewed" {
			current, available := eligible[item.Card.ID]
			if !available {
				continue
			}
			repeat, repeatErr := projection.canRepeatSessionCard(ctx, item.SessionCard, current.ReviewState)
			if repeatErr != nil {
				return nil, repeatErr
			}
			if !repeat {
				continue
			}
			candidates = append(candidates, index)
			continue
		}
		if item.SessionCard.Status != "queued" && item.SessionCard.Status != "shown" {
			continue
		}
		current, available := eligible[item.Card.ID]
		if available && current.ReviewState.Due <= now {
			available, err = projection.sessionScheduleMatches(ctx, item.SessionCard, current.ReviewState.StateRevisionID)
			if err != nil {
				return nil, err
			}
		}
		if !available || current.ReviewState.Due > now {
			item.SessionCard.Status = "skipped"
			item.SessionCard.SkipReason = "no-longer-eligible"
			continue
		}
		candidates = append(candidates, index)
	}
	allowed, err := budget.selectCards(ctx, projection, len(candidates), len(candidates), func(i int) (string, string, string) {
		id := queue[candidates[i]].Card.ID
		current := eligible[id]
		return id, current.EffectivePresetID, current.ReviewState.State
	})
	if err != nil {
		return nil, err
	}
	for i, index := range candidates {
		item := &queue[index]
		if item.SessionCard.Status == "reviewed" {
			if allowed[i] {
				item.RepeatDue = eligible[item.Card.ID].ReviewState.Due
			}
		} else if !allowed[i] {
			item.SessionCard.Status = "skipped"
			item.SessionCard.SkipReason = "preset-daily-limit"
		}
	}
	return queue, nil
}

func (projection *Projection) eligibleSessionCards(ctx context.Context, session StudySession, queue []SessionQueueCard,
	now int64) (map[string]CardSearchResult, error) {
	cardIDs := make([]string, 0, len(queue))
	for _, item := range queue {
		if item.SessionCard.Status == "queued" || item.SessionCard.Status == "shown" || item.SessionCard.Status == "reviewed" {
			cardIDs = append(cardIDs, item.Card.ID)
		}
	}
	return projection.eligibleCardsForSession(ctx, session, cardIDs, now)
}

func (projection *Projection) eligibleCardsForSession(ctx context.Context, session StudySession, cardIDs []string,
	now int64) (map[string]CardSearchResult, error) {
	eligible := make(map[string]CardSearchResult, len(cardIDs))
	if len(cardIDs) == 0 {
		return eligible, nil
	}
	ids, err := CanonicalJSON(cardIDs)
	if err != nil {
		return nil, err
	}
	options := CardSearchOptions{Now: now, ForStudy: true, scopedCardIDsJSON: string(ids)}
	if session.ReviewMode == "reinforcement" {
		options.IncludeSuspended = session.IncludeSuspended
		options.IncludeBuried = session.IncludeBuried
		options.IncludePaused = session.IncludePaused
	}
	var query *QueryAST
	if len(session.QueryAST) != 0 {
		parsed, parseErr := ParseQueryAST(session.QueryAST)
		if parseErr != nil {
			return nil, parseErr
		}
		query = &parsed
	}
	results, err := projection.SearchCards(ctx, query, options)
	if err != nil || len(results) == 0 {
		return eligible, err
	}
	members := make(map[string]struct{})
	matchSets := func(setIDs []string) error {
		clear(members)
		candidates := reviewSetCandidates(results)
		for _, setID := range setIDs {
			page, pageErr := projection.reviewSetCardPageWithEligible(ctx, setID, nil, options, candidates)
			if errors.Is(pageErr, ErrReviewSetNotFound) || errors.Is(pageErr, errReviewSetConflict) {
				continue
			}
			if pageErr != nil {
				return pageErr
			}
			for _, id := range page.CardIDs {
				members[id] = struct{}{}
			}
		}
		results = slices.DeleteFunc(results, func(result CardSearchResult) bool {
			_, matched := members[result.Card.ID]
			return !matched
		})
		return nil
	}
	if len(session.ReviewSetIDs) != 0 {
		if err = matchSets(session.ReviewSetIDs); err != nil {
			return nil, err
		}
	}
	if session.ReviewSetID != "" && len(results) != 0 {
		if err = matchSets([]string{session.ReviewSetID}); err != nil {
			return nil, err
		}
	}
	for _, result := range results {
		eligible[result.Card.ID] = result
	}
	return eligible, nil
}

func (projection *Projection) eligibleCardsByID(ctx context.Context, cardIDs []string,
	now int64) (map[string]CardSearchResult, error) {
	ret := make(map[string]CardSearchResult, len(cardIDs))
	for offset := 0; offset < len(cardIDs); offset += 500 {
		end := min(offset+500, len(cardIDs))
		value, err := CanonicalJSON(cardIDs[offset:end])
		if err != nil {
			return nil, err
		}
		query := QueryAST{Version: QueryVersion, Root: QueryExpression{Operator: QueryPredicate,
			Field: "cardID", Comparator: QueryIn, Value: value}}
		results, err := projection.SearchCards(ctx, &query, CardSearchOptions{Now: now, ForStudy: true})
		if err != nil {
			return nil, err
		}
		for _, result := range results {
			ret[result.Card.ID] = result
		}
	}
	return ret, nil
}
