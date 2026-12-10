// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"slices"
	"strings"
)

type TagDeletionReviewSet struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type TagDeletionPreview struct {
	Token       string                 `json:"token"`
	CardCount   int                    `json:"cardCount"`
	SourceCount int                    `json:"sourceCount"`
	ChildCount  int                    `json:"childCount"`
	ReviewSets  []TagDeletionReviewSet `json:"reviewSets"`
	Protected   bool                   `json:"protected"`
}

type DeleteTagRequest struct {
	TagID       string `json:"tagID"`
	Token       string `json:"token"`
	OperationID string `json:"operationID"`
	DeletedAt   int64  `json:"deletedAt"`
}

func (store *Store) PreviewTagDeletion(ctx context.Context, tagID string) (TagDeletionPreview, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return TagDeletionPreview{}, errors.New("flashcard store is closed")
	}
	preview, _, err := store.tagDeletionPlanLocked(ctx, strings.TrimSpace(tagID))
	return preview, err
}

func (store *Store) DeleteTag(ctx context.Context, request DeleteTagRequest) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return errors.New("flashcard store is closed")
	}
	request.TagID = strings.TrimSpace(request.TagID)
	request.OperationID = strings.TrimSpace(request.OperationID)
	if request.TagID == "" || request.OperationID == "" || request.Token == "" || request.DeletedAt <= 0 {
		return errors.New("invalid flashcard tag deletion request")
	}
	if batch, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return err
	} else if found {
		return checkTagDeletionRetry(batch, request)
	}
	preview, mutations, err := store.tagDeletionPlanLocked(ctx, request.TagID)
	if err != nil {
		return err
	}
	if preview.Token != request.Token || preview.Protected || preview.ChildCount > 0 || len(preview.ReviewSets) > 0 {
		return ErrRevisionConflict
	}
	for i := range mutations {
		mutations[i].Deleted = true
		mutations[i].UpdatedAt = request.DeletedAt
	}
	_, err = store.mutateEntitiesLocked(ctx, request.OperationID, mutations)
	return err
}

// 预览和提交都在写锁内读取关系，防止确认后删除新增或替换的标签分配。
func (store *Store) tagDeletionPlanLocked(ctx context.Context, tagID string) (TagDeletionPreview, []EntityMutation, error) {
	preview := TagDeletionPreview{ReviewSets: []TagDeletionReviewSet{}, Protected: tagID == builtinLeechTagID}
	tag, found, err := store.projection.CurrentEntity(ctx, EntityTag, tagID)
	if err != nil {
		return preview, nil, err
	}
	if !found || tag.Deleted {
		return preview, nil, ErrEntityNotFound
	}
	db := store.projection.db
	if err = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM tags WHERE parent_id = ?`, tagID).Scan(&preview.ChildCount); err != nil {
		return preview, nil, err
	}
	mutations := []EntityMutation{{EntityType: EntityTag, EntityID: tagID, ExpectedRevisionID: tag.RevisionID}}
	rows, err := db.QueryContext(ctx, `SELECT id, revision_id, target_type FROM tag_assignments
		WHERE tag_id = ? ORDER BY id`, tagID)
	if err != nil {
		return preview, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		mutation := EntityMutation{EntityType: EntityTagAssignment}
		var targetType string
		if err = rows.Scan(&mutation.EntityID, &mutation.ExpectedRevisionID, &targetType); err != nil {
			return preview, nil, err
		}
		if targetType == "source" {
			preview.SourceCount++
		} else {
			preview.CardCount++
		}
		mutations = append(mutations, mutation)
	}
	if err = rows.Err(); err != nil {
		return preview, nil, err
	}
	revisions := make([]string, 0, len(mutations))
	for _, mutation := range mutations {
		revisions = append(revisions, mutation.ExpectedRevisionID)
	}
	preview.Token = DeterministicID("delete-tag-preview", revisions...)
	preview.ReviewSets, err = store.projection.reviewSetsUsingTag(ctx, tagID, len(mutations) > 1)
	return preview, mutations, err
}

func checkTagDeletionRetry(batch OperationBatch, request DeleteTagRequest) error {
	parents := make([]string, 0, len(batch.Changes))
	for i, change := range batch.Changes {
		revision := change.Revision
		if change.Kind != RecordEntityRevision || revision == nil || !revision.Deleted ||
			revision.UpdatedAt != request.DeletedAt || len(revision.ParentRevisionIDs) != 1 {
			return ErrOperationConflict
		}
		if i == 0 {
			if revision.EntityType != EntityTag || revision.EntityID != request.TagID {
				return ErrOperationConflict
			}
		} else if revision.EntityType != EntityTagAssignment {
			return ErrOperationConflict
		}
		parents = append(parents, revision.ParentRevisionIDs[0])
	}
	if len(parents) == 0 || DeterministicID("delete-tag-preview", parents...) != request.Token {
		return ErrOperationConflict
	}
	return nil
}

func (projection *Projection) reviewSetsUsingTag(ctx context.Context, tagID string,
	includeAncestors bool) ([]TagDeletionReviewSet, error) {
	var ancestors []string
	if includeAncestors {
		rows, err := projection.db.QueryContext(ctx, `WITH RECURSIVE ancestors(id) AS (
			SELECT ? UNION SELECT t.parent_id FROM tags t JOIN ancestors a ON t.id = a.id WHERE t.parent_id <> ''
		) SELECT id FROM ancestors`, tagID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err = rows.Scan(&id); err != nil {
				return nil, err
			}
			ancestors = append(ancestors, id)
		}
		if err = rows.Err(); err != nil {
			return nil, err
		}
	}
	rows, err := projection.db.QueryContext(ctx, `SELECT id, name, query_ast FROM review_sets
		WHERE length(query_ast) > 0 ORDER BY name, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []TagDeletionReviewSet{}
	for rows.Next() {
		var deck TagDeletionReviewSet
		var raw []byte
		if err = rows.Scan(&deck.ID, &deck.Name, &raw); err != nil {
			return nil, err
		}
		query, err := ParseQueryAST(raw)
		if err != nil {
			return nil, err
		}
		if queryUsesTag(query.Root, tagID, ancestors) {
			result = append(result, deck)
		}
	}
	return result, rows.Err()
}

func queryUsesTag(expression QueryExpression, tagID string, ancestors []string) bool {
	if expression.Operator == QueryPredicate && expression.Field == "tagID" {
		values, err := decodeQueryValues(expression.Value, expression.Comparator == QueryIn || expression.Comparator == QueryNotIn)
		if err == nil {
			for _, value := range values {
				if id, ok := value.(string); ok &&
					(id == tagID || expression.Comparator == QueryDescendantOf && slices.Contains(ancestors, id)) {
					return true
				}
			}
		}
	}
	return slices.ContainsFunc(expression.Children, func(child QueryExpression) bool {
		return queryUsesTag(child, tagID, ancestors)
	})
}
