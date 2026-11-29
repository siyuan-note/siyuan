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
	SourceActionDelete  = "delete"
	SourceActionRestore = "restore"
)

// SourceLifecycleRequest 描述卡源软删除或恢复操作。
type SourceLifecycleRequest struct {
	OperationID      string `json:"operationID"`
	SourceID         string `json:"sourceID"`
	Action           string `json:"action"`
	ExpectedRevision string `json:"expectedRevision,omitempty"`
	ChangedAt        int64  `json:"changedAt"`
}

// SourceLifecycleResult 返回卡源的新修订；删除不修改排期和复习历史。
type SourceLifecycleResult struct {
	Batch          *OperationBatch `json:"batch,omitempty"`
	SourceRevision EntityRevision  `json:"sourceRevision"`
}

// ReconcileSourceAvailability 按批次协调块的可用性，卡源和生成的卡片在同一事务中提交。
func (store *Store) ReconcileSourceAvailability(ctx context.Context, dependencies []SourceBlockDependency,
	availability map[string]bool) error {
	targets := make([]SourceBlockDependency, 0)
	for _, dependency := range dependencies {
		if availability[dependency.SourceID] == (dependency.SourceStatus == "active") {
			continue
		}
		targets = append(targets, dependency)
	}
	for batch := range slices.Chunk(targets, 256) {
		store.mu.Lock()
		err := store.reconcileSourceAvailabilityLocked(ctx, batch)
		store.mu.Unlock()
		if err != nil {
			return err
		}
	}
	return nil
}

func (store *Store) reconcileSourceAvailabilityLocked(ctx context.Context, dependencies []SourceBlockDependency) error {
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
		var source CardSource
		if err = decodeStrictJSON(current.Payload, &source); err != nil {
			return err
		}
		desiredStatus := "active"
		if source.Status == "active" {
			desiredStatus = "orphaned"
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
		if err = store.reconcileSourceAvailabilityLocked(ctx, dependencies[:middle]); err != nil {
			return err
		}
		return store.reconcileSourceAvailabilityLocked(ctx, dependencies[middle:])
	}
	return err
}

// ManageSourceLifecycle 通过卡源状态控制整组卡片是否可复习，并保留卡片原生成状态。
func (store *Store) ManageSourceLifecycle(ctx context.Context,
	request SourceLifecycleRequest) (SourceLifecycleResult, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return SourceLifecycleResult{}, errors.New("flashcard store is closed")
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
	revision, err := NewOperationEntityRevision(request.OperationID, EntityCardSource, request.SourceID,
		[]string{current.RevisionID}, request.ChangedAt, false, source)
	if err != nil {
		return SourceLifecycleResult{}, err
	}
	changes := []Change{{Kind: RecordEntityRevision, Revision: &revision}}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return SourceLifecycleResult{}, err
	}
	batch, err := store.applyLocked(ctx, request.OperationID, changes)
	if err != nil {
		return SourceLifecycleResult{}, err
	}
	return SourceLifecycleResult{Batch: &batch, SourceRevision: revision}, nil
}

func sourceLifecycleResultFromBatch(batch OperationBatch,
	request SourceLifecycleRequest) (SourceLifecycleResult, error) {
	if len(batch.Changes) != 1 || batch.Changes[0].Kind != RecordEntityRevision ||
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
	return SourceLifecycleResult{Batch: &batch, SourceRevision: revision}, nil
}
