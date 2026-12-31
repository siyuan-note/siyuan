// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

type SourceBatchRequest struct {
	SourceIDs []string `json:"sourceIDs"`
	Action    string   `json:"action"`
	Token     string   `json:"token,omitempty"`
	ChangedAt int64    `json:"changedAt,omitempty"`
}

type SourceBatchResult struct {
	SourceCount int                 `json:"sourceCount"`
	Preview     *SourcePurgePreview `json:"preview,omitempty"`
}

// ManageSources 在同一批次里处理整组卡源。预览与提交均按真实关联记录计数，不依赖管理列表的筛选、分页和原文可用性。
func (store *Store) ManageSources(ctx context.Context, request SourceBatchRequest) (SourceBatchResult, error) {
	var result SourceBatchResult
	if len(request.SourceIDs) == 0 || len(request.SourceIDs) > 100 {
		return result, errors.New("expected 1 to 100 flashcard sources")
	}
	ids := slices.Clone(request.SourceIDs)
	slices.Sort(ids)
	for i, id := range ids {
		if strings.TrimSpace(id) == "" || i > 0 && ids[i-1] == id {
			return result, errors.New("expected distinct non-empty flashcard source IDs")
		}
	}
	action := request.Action
	previewOnly := false
	switch action {
	case "previewDelete":
		action, previewOnly = SourceActionDelete, true
	case SourceActionPreviewPurge:
		action, previewOnly = SourceActionPurge, true
	case SourceActionDelete, SourceActionPurge:
		if request.Token == "" || request.ChangedAt <= 0 {
			return result, errors.New("flashcard source confirmation and timestamp required")
		}
	default:
		return result, errors.New("invalid flashcard source batch action")
	}

	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return result, errors.New("flashcard store is closed")
	}
	result.SourceCount = len(ids)
	var operationID string
	if !previewOnly {
		// 同一份确认请求重试时直接返回已落盘的结果，即使卡源后来已恢复或重新制卡也不能再次删除。
		operationID = DeterministicID("flashcard-source-batch", append([]string{action, request.Token, strconv.FormatInt(request.ChangedAt, 10)}, ids...)...)
		if _, found, err := store.findAppliedOperationLocked(ctx, operationID); err != nil || found {
			return result, err
		}
	}
	var preview SourcePurgePreview
	parts := []string{action}
	var changes []Change
	for _, id := range ids {
		source, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, id)
		if err != nil {
			return result, err
		}
		if !found || source.Deleted {
			return result, fmt.Errorf("%w: source [%s]", ErrEntityNotFound, id)
		}
		var value CardSource
		if err = decodeStrictJSON(source.Payload, &value); err != nil {
			return result, err
		}
		if (value.Status == "deleted") != (action == SourceActionPurge) {
			return result, fmt.Errorf("%w: source [%s]", ErrRevisionConflict, id)
		}
		targets, history, plan, err := store.projection.sourcePurgePlan(ctx, source)
		if err != nil {
			return result, fmt.Errorf("source [%s]: %w", id, err)
		}
		parts = append(parts, id, plan.Token)
		preview.CardCount += plan.CardCount
		preview.ReviewCount += plan.ReviewCount
		if previewOnly {
			continue
		}
		if action == SourceActionPurge {
			group, err := sourcePurgeChanges(operationID, request.ChangedAt, targets, history, plan.Token)
			if err != nil {
				return result, err
			}
			changes = append(changes, group...)
		} else {
			value.Status = "deleted"
			revision, err := NewOperationEntityRevision(operationID, EntityCardSource, id, []string{source.RevisionID}, request.ChangedAt, false, value)
			if err != nil {
				return result, err
			}
			changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
		}
	}
	preview.Token = DeterministicID("flashcard-source-batch-preview", parts...)
	if previewOnly {
		result.Preview = &preview
		return result, nil
	}
	if preview.Token != request.Token {
		return result, ErrRevisionConflict
	}
	if err := store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return result, err
	}
	_, err := store.applyLocked(ctx, operationID, changes)
	return result, err
}
