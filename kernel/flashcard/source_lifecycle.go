// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
)

const (
	SourceActionDelete                   = "delete"
	SourceActionRestore                  = "restore"
	SourceActionPreviewPurge             = "previewPurge"
	SourceActionPurge                    = "purge"
	SourceActionPreviewPurgeActive       = "previewPurgeActive"
	SourceActionPurgeActive              = "purgeActive"
	SourceActionPreviewPurgeOrphanedAnki = "previewPurgeOrphanedAnki"
	SourceActionPurgeOrphanedAnki        = "purgeOrphanedAnki"
)

// SourceLifecycleRequest 描述卡源移除、恢复和永久删除操作。
type SourceLifecycleRequest struct {
	OperationID      string `json:"operationID"`
	SourceID         string `json:"sourceID"`
	Action           string `json:"action"`
	ExpectedRevision string `json:"expectedRevision,omitempty"`
	PurgeToken       string `json:"purgeToken,omitempty"`
	ChangedAt        int64  `json:"changedAt"`
}

// SourceLifecycleResult 返回卡源修订，永久删除预览不产生批次。
type SourceLifecycleResult struct {
	PurgePreview   *SourcePurgePreview `json:"purgePreview,omitempty"`
	Batch          *OperationBatch     `json:"batch,omitempty"`
	SourceRevision EntityRevision      `json:"sourceRevision"`
}

// ReconcileSourceAvailability 按批次协调块的可用性，卡源和生成的卡片在同一事务中提交。
func (store *Store) ReconcileSourceAvailability(ctx context.Context, dependencies []SourceBlockDependency,
	availability map[string]bool) error {
	if len(dependencies) == 0 {
		return nil
	}
	restoredSources, err := store.projection.activeSourcesWithOrphanedCards(ctx)
	if err != nil {
		return err
	}
	targets := make([]SourceBlockDependency, 0)
	for _, dependency := range dependencies {
		available := availability[dependency.SourceID]
		if available != (dependency.SourceStatus == "active") || (available && restoredSources[dependency.SourceID]) {
			targets = append(targets, dependency)
		}
	}
	for batch := range slices.Chunk(targets, 256) {
		store.mu.Lock()
		err := store.reconcileSourceAvailabilityLocked(ctx, batch, availability)
		store.mu.Unlock()
		if err != nil {
			return err
		}
	}
	return nil
}

func (store *Store) reconcileSourceAvailabilityLocked(ctx context.Context, dependencies []SourceBlockDependency,
	availability map[string]bool) error {
	if store.closed {
		return errors.New("flashcard store is closed")
	}
	changes := make([]Change, 0, len(dependencies))
	for _, dependency := range dependencies {
		current, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, dependency.SourceID)
		if err != nil {
			return err
		}
		// 卡源在读取块树期间可能已被编辑，下一次刷新再按新修订判断可用性。
		if !found || current.Deleted || current.RevisionID != dependency.SourceRevisionID {
			continue
		}
		conflicted, err := store.projection.entityHasUnresolvedConflict(ctx, EntityCardSource, dependency.SourceID)
		if err != nil {
			return err
		}
		if conflicted {
			continue
		}
		// 块可用性变化会重新生成整组卡片。模板或复习状态尚未同步完整时保留该组原记录，不影响其他卡源恢复。
		var incomplete bool
		if err = store.projection.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM cards c
			JOIN card_sources s ON s.id = c.source_id WHERE c.source_id = ?
			AND (NOT `+cardTemplateReadySQL+` OR NOT `+cardReviewStateReadySQL+`))`,
			dependency.SourceID).Scan(&incomplete); err != nil {
			return fmt.Errorf("check card references before source reconciliation: %w", err)
		}
		if incomplete {
			continue
		}
		var source CardSource
		if err = decodeStrictJSON(current.Payload, &source); err != nil {
			return err
		}
		desiredStatus := "orphaned"
		if availability[source.ID] {
			desiredStatus = "active"
		}
		if source.Status == desiredStatus {
			// 旧版本可能已恢复卡源，但仍留下来源缺失的卡片。
			mutations, err := store.projection.orphanedCardRestores(ctx, source.ID, current.UpdatedAt+1)
			if err != nil {
				return err
			}
			for _, mutation := range mutations {
				operationID := DeterministicID("restore-orphaned-card", current.RevisionID, mutation.ExpectedRevisionID)
				revision, err := NewOperationEntityRevision(operationID, EntityCard, mutation.EntityID,
					[]string{mutation.ExpectedRevisionID}, mutation.UpdatedAt, false, mutation.Payload)
				if err != nil {
					return err
				}
				changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
			}
			continue
		}
		source.Status = desiredStatus
		updatedAt := current.UpdatedAt + 1
		operationID := DeterministicID("source-availability", source.ID, current.RevisionID, desiredStatus)
		revision, err := NewOperationEntityRevision(operationID, EntityCardSource, source.ID,
			[]string{current.RevisionID}, updatedAt, false, source)
		if err != nil {
			return err
		}
		cardOperationID := DeterministicID("source-availability-cards", source.ID, revision.RevisionID)
		cardChanges, _, err := store.reconcileSourceChanges(ctx, cardOperationID, source, updatedAt+1)
		if err != nil {
			return err
		}
		changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
		changes = append(changes, cardChanges...)
	}
	if len(changes) == 0 {
		return nil
	}
	if err := store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return err
	}
	digest, err := checksum(changes)
	if err != nil {
		return err
	}
	_, err = store.applyLocked(ctx, DeterministicID("source-availability-batch", digest), changes)
	if errors.Is(err, errSegmentTooLarge) && len(dependencies) > 1 {
		middle := len(dependencies) / 2
		if err = store.reconcileSourceAvailabilityLocked(ctx, dependencies[:middle], availability); err != nil {
			return err
		}
		return store.reconcileSourceAvailabilityLocked(ctx, dependencies[middle:], availability)
	}
	return err
}

func (projection *Projection) activeSourcesWithOrphanedCards(ctx context.Context) (map[string]bool, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT DISTINCT c.source_id FROM cards c
		JOIN card_sources source ON source.id = c.source_id
		WHERE c.generation_status = ? AND source.status = 'active'`, GenerationOrphaned)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sources := make(map[string]bool)
	for rows.Next() {
		var sourceID string
		if err = rows.Scan(&sourceID); err != nil {
			return nil, err
		}
		sources[sourceID] = true
	}
	return sources, rows.Err()
}

func (projection *Projection) orphanedCardRestores(ctx context.Context, sourceID string,
	updatedAt int64) ([]EntityMutation, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT e.entity_id, e.revision_id, e.updated_at, e.payload
		FROM cards c JOIN entities e ON e.entity_type = ? AND e.entity_id = c.id
		WHERE c.source_id = ? AND c.generation_status = ? AND e.deleted = 0 ORDER BY c.id`,
		EntityCard, sourceID, GenerationOrphaned)
	if err != nil {
		return nil, err
	}
	revisions, err := scanCurrentRevisions(rows, EntityCard)
	if err != nil {
		return nil, err
	}
	mutations := make([]EntityMutation, 0, len(revisions))
	for _, revision := range revisions {
		conflicted, err := projection.entityHasUnresolvedConflict(ctx, EntityCard, revision.EntityID)
		if err != nil {
			return nil, err
		}
		if conflicted {
			continue
		}
		var card Card
		if err = decodeStrictJSON(revision.Payload, &card); err != nil {
			return nil, err
		}
		card.GenerationStatus = GenerationActive
		card.UpdatedAt = updatedAt
		mutations = append(mutations, legacyMutation(EntityCard, card.ID, revision, true, updatedAt, card))
	}
	return mutations, nil
}

// ManageSourceLifecycle 通过卡源状态控制整组卡片是否可复习，恢复时同步恢复来源缺失的卡片。
func (store *Store) ManageSourceLifecycle(ctx context.Context,
	request SourceLifecycleRequest) (SourceLifecycleResult, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return SourceLifecycleResult{}, errors.New("flashcard store is closed")
	}
	switch request.Action {
	case SourceActionPreviewPurge, SourceActionPurge:
		return store.purgeSourceLocked(ctx, request, "deleted", request.Action == SourceActionPurge)
	case SourceActionPreviewPurgeActive, SourceActionPurgeActive:
		return store.purgeSourceLocked(ctx, request, "active", request.Action == SourceActionPurgeActive)
	case SourceActionPreviewPurgeOrphanedAnki, SourceActionPurgeOrphanedAnki:
		return store.purgeSourceLocked(ctx, request, "orphaned", request.Action == SourceActionPurgeOrphanedAnki)
	}
	if strings.TrimSpace(request.OperationID) == "" || strings.TrimSpace(request.SourceID) == "" ||
		request.ChangedAt <= 0 || (request.Action != SourceActionDelete && request.Action != SourceActionRestore) {
		return SourceLifecycleResult{}, errors.New("flashcard source lifecycle request is invalid")
	}
	if existing, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return SourceLifecycleResult{}, err
	} else if found {
		return sourceLifecycleResultFromBatch(existing, request)
	}
	conflicted, err := store.projection.entityHasUnresolvedConflict(ctx, EntityCardSource, request.SourceID)
	if err != nil {
		return SourceLifecycleResult{}, err
	}
	if conflicted {
		return SourceLifecycleResult{}, fmt.Errorf("flashcard source [%s] has an unresolved entity conflict",
			request.SourceID)
	}
	current, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, request.SourceID)
	if err != nil {
		return SourceLifecycleResult{}, err
	}
	if !found || current.Deleted {
		return SourceLifecycleResult{}, ErrEntityNotFound
	}
	if request.ExpectedRevision != "" && request.ExpectedRevision != current.RevisionID {
		return SourceLifecycleResult{}, fmt.Errorf("%w: expected [%s]", ErrRevisionConflict, request.ExpectedRevision)
	}
	var source CardSource
	if err = decodeStrictJSON(current.Payload, &source); err != nil {
		return SourceLifecycleResult{}, err
	}
	desiredStatus := "deleted"
	if request.Action == SourceActionRestore {
		desiredStatus = "active"
	}
	if source.Status == desiredStatus {
		return SourceLifecycleResult{SourceRevision: current}, nil
	}
	source.Status = desiredStatus
	mutations := []EntityMutation{legacyMutation(EntityCardSource, source.ID, current, true, request.ChangedAt, source)}
	if request.Action == SourceActionRestore {
		cards, err := store.projection.orphanedCardRestores(ctx, source.ID, request.ChangedAt)
		if err != nil {
			return SourceLifecycleResult{}, err
		}
		mutations = append(mutations, cards...)
	}
	result, err := store.mutateEntitiesLocked(ctx, request.OperationID, mutations)
	if err != nil {
		return SourceLifecycleResult{}, err
	}
	return sourceLifecycleResultFromBatch(result.Batch, request)
}

func sourceLifecycleResultFromBatch(batch OperationBatch,
	request SourceLifecycleRequest) (SourceLifecycleResult, error) {
	if len(batch.Changes) == 0 || batch.Changes[0].Kind != RecordEntityRevision ||
		batch.Changes[0].Revision == nil {
		return SourceLifecycleResult{}, ErrOperationConflict
	}
	revision := *batch.Changes[0].Revision
	if revision.EntityType != EntityCardSource || revision.EntityID != request.SourceID || revision.Deleted ||
		revision.UpdatedAt != request.ChangedAt {
		return SourceLifecycleResult{}, ErrOperationConflict
	}
	var source CardSource
	if err := decodeStrictJSON(revision.Payload, &source); err != nil {
		return SourceLifecycleResult{}, err
	}
	expectedStatus := "deleted"
	if request.Action == SourceActionRestore {
		expectedStatus = "active"
	}
	if source.Status != expectedStatus {
		return SourceLifecycleResult{}, ErrOperationConflict
	}
	for _, change := range batch.Changes[1:] {
		if request.Action != SourceActionRestore || change.Kind != RecordEntityRevision || change.Revision == nil ||
			change.Revision.EntityType != EntityCard || change.Revision.Deleted || change.Revision.UpdatedAt != request.ChangedAt {
			return SourceLifecycleResult{}, ErrOperationConflict
		}
		var card Card
		if err := decodeStrictJSON(change.Revision.Payload, &card); err != nil {
			return SourceLifecycleResult{}, err
		}
		if card.SourceID != source.ID || card.GenerationStatus != GenerationActive {
			return SourceLifecycleResult{}, ErrOperationConflict
		}
	}
	return SourceLifecycleResult{Batch: &batch, SourceRevision: revision}, nil
}
