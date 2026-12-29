// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"sort"
)

// BlockPresence 区分源文件已确认缺失与暂时不可访问；未知值始终阻止清理。
type BlockPresence string

const (
	BlockPresent BlockPresence = "present"
	BlockMissing BlockPresence = "missing"
	BlockClosed  BlockPresence = "closed"
	BlockUnknown BlockPresence = "unknown"
)

type InvalidSource struct {
	SourceID   string        `json:"sourceID"`
	RevisionID string        `json:"revisionID"`
	BlockIDs   []string      `json:"blockIDs"`
	CardCount  int           `json:"cardCount"`
	Reason     BlockPresence `json:"reason"`
}

type CardReferenceIssue struct {
	SourceID string   `json:"sourceID"`
	Reason   string   `json:"reason"`
	CardIDs  []string `json:"cardIDs"`
}

type InvalidSourcesReport struct {
	Sources         []InvalidSource      `json:"sources"`
	ReferenceIssues []CardReferenceIssue `json:"referenceIssues,omitempty"`
}

type DeleteInvalidSourcesRequest struct {
	OperationID string          `json:"operationID"`
	Sources     []InvalidSource `json:"sources"`
	ChangedAt   int64           `json:"changedAt"`
}

type DeleteInvalidSourcesResult struct {
	Deleted []string `json:"deleted"`
	Skipped []string `json:"skipped"`
}

type ResolveBlockPresence func(context.Context, []string) (map[string]BlockPresence, error)

// 同步时引用可能暂时不完整，直接检查本地记录，避免复习和块依赖查询过滤掉这些卡源。
func (projection *Projection) cardReferenceIssues(ctx context.Context) ([]CardReferenceIssue, error) {
	rows, err := projection.db.QueryContext(ctx, `WITH source_issues AS (
		SELECT s.id AS source_id, 'missingSchema' AS reason FROM card_sources s
		WHERE s.status IN ('active', 'orphaned') AND NOT EXISTS (SELECT 1 FROM card_schemas WHERE id = s.schema_id)
		UNION ALL
		SELECT s.id, 'missingPrimaryRef' FROM card_sources s
		WHERE s.status IN ('active', 'orphaned') AND NOT EXISTS (
			SELECT 1 FROM card_source_refs WHERE id = s.primary_ref_id AND source_id = s.id)
	)
	SELECT i.source_id, i.reason, COALESCE(c.id, '') AS card_id FROM source_issues i
	LEFT JOIN cards c ON c.source_id = i.source_id AND c.generation_status <> 'deleted'
	UNION ALL
	SELECT c.source_id, CASE WHEN s.id IS NULL THEN 'missingSource'
		WHEN t.id IS NULL THEN 'missingTemplate' ELSE 'schemaMismatch' END, c.id
	FROM cards c
	LEFT JOIN card_sources s ON s.id = c.source_id
	LEFT JOIN card_templates t ON t.id = c.template_id
	WHERE c.generation_status <> 'deleted' AND (s.id IS NULL OR s.status IN ('active', 'orphaned'))
		AND (s.id IS NULL OR t.id IS NULL OR t.schema_id <> s.schema_id)
	UNION ALL
	SELECT c.source_id, 'missingReviewState', c.id FROM cards c
	LEFT JOIN card_sources s ON s.id = c.source_id
	WHERE c.generation_status <> 'deleted' AND (s.id IS NULL OR s.status IN ('active', 'orphaned'))
		AND NOT `+cardReviewStateReadySQL+`
	ORDER BY 1, 2, 3`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	issues := []CardReferenceIssue{}
	for rows.Next() {
		var sourceID, reason, cardID string
		if err = rows.Scan(&sourceID, &reason, &cardID); err != nil {
			return nil, err
		}
		if len(issues) == 0 || issues[len(issues)-1].SourceID != sourceID || issues[len(issues)-1].Reason != reason {
			issues = append(issues, CardReferenceIssue{SourceID: sourceID, Reason: reason, CardIDs: []string{}})
		}
		if cardID != "" {
			issue := &issues[len(issues)-1]
			issue.CardIDs = append(issue.CardIDs, cardID)
		}
	}
	return issues, rows.Err()
}

// InspectCardReferences 只检查本地闪卡记录，原文块扫描失败时仍可定位引用异常。
func (store *Store) InspectCardReferences(ctx context.Context) (InvalidSourcesReport, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.inspectCardReferencesLocked(ctx)
}

// InspectInvalidSources 在稳定的卡源视图上核验全部必需引用，不改变生成状态。
func (store *Store) InspectInvalidSources(ctx context.Context, resolve ResolveBlockPresence) (InvalidSourcesReport, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.inspectInvalidSourcesLocked(ctx, resolve)
}

func (store *Store) inspectCardReferencesLocked(ctx context.Context) (InvalidSourcesReport, error) {
	ret := InvalidSourcesReport{Sources: []InvalidSource{}}
	if store.closed {
		return ret, errors.New("flashcard store is closed")
	}
	issues, err := store.projection.cardReferenceIssues(ctx)
	ret.ReferenceIssues = issues
	return ret, err
}

func (store *Store) inspectInvalidSourcesLocked(ctx context.Context, resolve ResolveBlockPresence) (InvalidSourcesReport, error) {
	ret, err := store.inspectCardReferencesLocked(ctx)
	if err != nil {
		return ret, err
	}
	dependencies, err := store.projection.SourceBlockDependencies(ctx)
	if err != nil {
		return ret, err
	}
	// 删除前也会重新扫描。即使原文块已缺失，引用异常的卡源也不能作为清理候选。
	if len(ret.ReferenceIssues) > 0 {
		protected := make(map[string]bool, len(ret.ReferenceIssues))
		for _, issue := range ret.ReferenceIssues {
			protected[issue.SourceID] = true
		}
		dependencies = slices.DeleteFunc(dependencies, func(d SourceBlockDependency) bool { return protected[d.SourceID] })
	}
	ids := map[string]struct{}{}
	for _, dependency := range dependencies {
		for _, id := range dependency.BlockIDs {
			ids[id] = struct{}{}
		}
	}
	blockIDs := make([]string, 0, len(ids))
	for id := range ids {
		blockIDs = append(blockIDs, id)
	}
	sort.Strings(blockIDs)
	presence, err := resolve(ctx, blockIDs)
	if err != nil {
		return ret, err
	}
	for _, dependency := range dependencies {
		reason := BlockPresent
		for _, id := range dependency.BlockIDs {
			switch presence[id] {
			case BlockPresent:
			case BlockMissing:
				if reason == BlockPresent {
					reason = BlockMissing
				}
			case BlockClosed:
				if reason != BlockUnknown {
					reason = BlockClosed
				}
			default:
				reason = BlockUnknown
			}
		}
		if reason == BlockPresent {
			continue
		}
		revision, found, readErr := store.projection.CurrentEntity(ctx, EntityCardSource, dependency.SourceID)
		if readErr != nil {
			return ret, readErr
		}
		if !found || revision.Deleted {
			continue
		}
		var conflicts int
		if err = store.projection.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM entity_conflicts
			WHERE resolved = 0 AND ((entity_type = ? AND entity_id = ?) OR
			(entity_type = ? AND entity_id IN (SELECT id FROM card_source_refs WHERE source_id = ?)))`,
			EntityCardSource, dependency.SourceID, EntityCardSourceRef, dependency.SourceID).Scan(&conflicts); err != nil {
			return ret, err
		}
		if conflicts > 0 {
			reason = BlockUnknown
		}
		var count int
		if err = store.projection.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cards c
			JOIN entities e ON e.entity_type = ? AND e.entity_id = c.id AND e.deleted = 0
			WHERE c.source_id = ?`, EntityCard, dependency.SourceID).Scan(&count); err != nil {
			return ret, err
		}
		if count == 0 {
			continue
		}
		ret.Sources = append(ret.Sources, InvalidSource{SourceID: dependency.SourceID, RevisionID: revision.RevisionID,
			BlockIDs: dependency.BlockIDs, CardCount: count, Reason: reason})
	}
	return ret, nil
}

// DeleteInvalidSources 重新核验选中卡源后，在一个日志操作中软删除，保留排期和历史。
func (store *Store) DeleteInvalidSources(ctx context.Context, request DeleteInvalidSourcesRequest,
	resolve ResolveBlockPresence) (DeleteInvalidSourcesResult, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	ret := DeleteInvalidSourcesResult{Deleted: []string{}, Skipped: []string{}}
	if store.closed || request.OperationID == "" || request.ChangedAt <= 0 || len(request.Sources) == 0 {
		return ret, errors.New("invalid flashcard cleanup request")
	}
	// 从已写入日志恢复重试结果，不重复删除，也不受源文件后续变化影响。
	if batch, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return ret, err
	} else if found {
		selected := map[string]InvalidSource{}
		for _, source := range request.Sources {
			selected[source.SourceID] = source
		}
		for _, change := range batch.Changes {
			if change.Kind != RecordEntityRevision || change.Revision == nil || change.Revision.EntityType != EntityCardSource {
				return ret, ErrOperationConflict
			}
			revision := change.Revision
			source, ok := selected[revision.EntityID]
			var payload CardSource
			if !ok || len(revision.ParentRevisionIDs) != 1 || revision.ParentRevisionIDs[0] != source.RevisionID ||
				json.Unmarshal(revision.Payload, &payload) != nil || payload.Status != "deleted" {
				return ret, ErrOperationConflict
			}
			ret.Deleted = append(ret.Deleted, revision.EntityID)
			delete(selected, revision.EntityID)
		}
		for id := range selected {
			ret.Skipped = append(ret.Skipped, id)
		}
		sort.Strings(ret.Skipped)
		return ret, nil
	}
	report, err := store.inspectInvalidSourcesLocked(ctx, resolve)
	if err != nil {
		return ret, err
	}
	candidates := map[string]InvalidSource{}
	for _, source := range report.Sources {
		candidates[source.SourceID] = source
	}
	seen := map[string]bool{}
	var changes []Change
	for _, selected := range request.Sources {
		if seen[selected.SourceID] {
			continue
		}
		seen[selected.SourceID] = true
		candidate, found := candidates[selected.SourceID]
		if !found || candidate.Reason != BlockMissing || selected.RevisionID == "" || candidate.RevisionID != selected.RevisionID ||
			candidate.CardCount != selected.CardCount || !reflect.DeepEqual(candidate.BlockIDs, selected.BlockIDs) {
			ret.Skipped = append(ret.Skipped, selected.SourceID)
			continue
		}
		current, _, readErr := store.projection.CurrentEntity(ctx, EntityCardSource, selected.SourceID)
		if readErr != nil {
			return ret, readErr
		}
		var source CardSource
		if err = json.Unmarshal(current.Payload, &source); err != nil {
			return ret, err
		}
		source.Status = "deleted"
		revision, revisionErr := NewOperationEntityRevision(request.OperationID, EntityCardSource, source.ID,
			[]string{current.RevisionID}, request.ChangedAt, false, source)
		if revisionErr != nil {
			return ret, revisionErr
		}
		changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
		ret.Deleted = append(ret.Deleted, source.ID)
	}
	if len(changes) == 0 {
		return ret, nil
	}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return ret, err
	}
	_, err = store.applyLocked(ctx, request.OperationID, changes)
	return ret, err
}
