// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestDeleteTagUsesConfirmedAssignmentsAndOneBatch(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyGenerationEntities(t, ctx, store, "preset", 1, testSchedulerPreset(legacyPresetID, false, false))
	applyTagEntitiesForTest(t, ctx, store, "tags", 2,
		Tag{ID: "tag-parent", Name: "Parent", NormalizedName: "parent"},
		Tag{ID: "tag-study", ParentID: "tag-parent", Name: "Study", NormalizedName: "study"})

	source := BasicSourceRequest{OperationID: "create-source", SourceID: "source-study",
		BlockIDs: []string{"block-q", "block-a"}, Direction: BasicDirectionForward, CreatedAt: 10}
	if _, err := store.CreateBasicSource(ctx, source); err != nil {
		t.Fatal(err)
	}
	cardID := GeneratedCardID(source.SourceID, basicForwardTemplateID, BasicDirectionForward)
	if _, err := store.SetTagAssignments(ctx, SetTagAssignmentsRequest{
		OperationID: "assign-card", TargetType: "card", TargetIDs: []string{cardID}, TagIDs: []string{"tag-study"}, ChangedAt: 11,
	}); err != nil {
		t.Fatal(err)
	}
	initial, err := store.PreviewTagDeletion(ctx, "tag-study")
	if err != nil || initial.Token == "" || initial.CardCount != 1 || initial.SourceCount != 0 {
		t.Fatalf("initial card assignments not counted: preview=%+v err=%v", initial, err)
	}
	if _, err = store.SetTagAssignments(ctx, SetTagAssignmentsRequest{
		OperationID: "assign-source", TargetType: "source", TargetIDs: []string{source.SourceID},
		TagIDs: []string{"tag-study"}, ChangedAt: 12,
	}); err != nil {
		t.Fatal(err)
	}
	request := DeleteTagRequest{TagID: "tag-study", Token: initial.Token, OperationID: "delete-tag", DeletedAt: 13}
	if err = store.DeleteTag(ctx, request); !errors.Is(err, ErrRevisionConflict) {
		t.Fatalf("stale deletion was not rejected: %v", err)
	}
	if _, found := store.journal.FindOperation(request.OperationID); found {
		t.Fatal("stale deletion wrote an operation")
	}
	preview, err := store.PreviewTagDeletion(ctx, request.TagID)
	if err != nil || preview.CardCount != 1 || preview.SourceCount != 1 || preview.Token == initial.Token {
		t.Fatalf("stale deletion changed assignments: preview=%+v err=%v", preview, err)
	}
	request.Token = preview.Token
	deck := ReviewSet{ID: "deck", Name: "Parent and children", DefaultReviewMode: "normal", QueryAST: mustRawJSON(t,
		predicateQuery("tagID", QueryDescendantOf, json.RawMessage(`"tag-parent"`)))}
	saved, err := store.MutateEntities(ctx, "create-deck", []EntityMutation{
		{EntityType: EntityReviewSet, EntityID: deck.ID, Payload: mustRawJSON(t, deck), UpdatedAt: 13},
	})
	if err != nil {
		t.Fatal(err)
	}
	request.DeletedAt = 14
	blocked, err := store.PreviewTagDeletion(ctx, request.TagID)
	if err != nil || len(blocked.ReviewSets) != 1 || blocked.ReviewSets[0].ID != deck.ID {
		t.Fatalf("deck using an ancestor tag did not block removal of an assigned child: %+v, %v", blocked, err)
	}
	if err = store.DeleteTag(ctx, request); !errors.Is(err, ErrRevisionConflict) {
		t.Fatalf("new ancestor reference was missed at commit: %v", err)
	}
	deck.QueryAST = nil
	if _, err = store.MutateEntities(ctx, "clear-deck-filter", []EntityMutation{
		{EntityType: EntityReviewSet, EntityID: deck.ID, ExpectedRevisionID: saved.Revisions[0].RevisionID,
			Payload: mustRawJSON(t, deck), UpdatedAt: 15},
	}); err != nil {
		t.Fatal(err)
	}
	request.DeletedAt = 16
	if err = store.DeleteTag(ctx, request); err != nil {
		t.Fatal(err)
	}
	batch, found := store.journal.FindOperation(request.OperationID)
	if !found || len(batch.Changes) != 3 {
		t.Fatalf("expected one batch with three deletions: %+v", batch.Changes)
	}
	if _, err = store.PreviewTagDeletion(ctx, request.TagID); !errors.Is(err, ErrEntityNotFound) {
		t.Fatalf("deleted tag could still be previewed: %v", err)
	}
	for _, target := range []struct {
		entityType EntityType
		kind       string
		id         string
	}{{EntityCard, "card", cardID}, {EntityCardSource, "source", source.SourceID}} {
		revision, found, err := store.projection.CurrentEntity(ctx, target.entityType, target.id)
		if err != nil || !found || revision.Deleted {
			t.Fatalf("deleting tag changed %s: found=%v revision=%+v err=%v", target.kind, found, revision, err)
		}
		assignments, err := store.projection.tagAssignmentsForTarget(ctx, target.kind, target.id)
		if err != nil || len(assignments) != 0 {
			t.Fatalf("stale %s assignment: %+v, %v", target.kind, assignments, err)
		}
	}
	if err = store.DeleteTag(ctx, request); err != nil {
		t.Fatalf("committed deletion could not be retried: %v", err)
	}
	request.Token = initial.Token
	if err = store.DeleteTag(ctx, request); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("different request was accepted as an operation retry: %v", err)
	}
}

func TestDeleteTagRevalidatesChildrenProtectedTagsAndDeckReferences(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyTagEntitiesForTest(t, ctx, store, "tags", 2,
		Tag{ID: builtinLeechTagID, Name: "Leech", NormalizedName: "leech"},
		Tag{ID: "tag-parent", Name: "Parent", NormalizedName: "parent"},
		Tag{ID: "tag-child", ParentID: "tag-parent", Name: "Child", NormalizedName: "child"})

	childPreview, err := store.PreviewTagDeletion(ctx, "tag-child")
	if err != nil || len(childPreview.ReviewSets) != 0 {
		t.Fatalf("unexpected initial blockers: preview=%+v err=%v", childPreview, err)
	}
	query := predicateQuery("tagID", QueryNotIn, json.RawMessage(`["other", "tag-child"]`))
	deck := ReviewSet{ID: "deck", Name: "Dynamic", DefaultReviewMode: "normal", QueryAST: mustRawJSON(t, query)}
	if _, err = store.MutateEntities(ctx, "new-deck", []EntityMutation{
		{EntityType: EntityReviewSet, EntityID: deck.ID, Payload: mustRawJSON(t, deck), UpdatedAt: 3},
		{EntityType: EntityReviewSet, EntityID: "static", UpdatedAt: 3, Payload: mustRawJSON(t,
			ReviewSet{ID: "static", Name: "Static", DefaultReviewMode: "normal"})},
	}); err != nil {
		t.Fatal(err)
	}
	for _, tagID := range []string{"tag-parent", "tag-child", builtinLeechTagID} {
		preview, err := store.PreviewTagDeletion(ctx, tagID)
		if err != nil {
			t.Fatal(err)
		}
		switch tagID {
		case "tag-parent":
			if preview.ChildCount != 1 {
				t.Fatalf("child count missing: %+v", preview)
			}
		case "tag-child":
			if len(preview.ReviewSets) != 1 || preview.ReviewSets[0] != (TagDeletionReviewSet{ID: deck.ID, Name: deck.Name}) ||
				preview.Token != childPreview.Token {
				t.Fatalf("new deck reference was not detected independently of the preview token: %+v", preview)
			}
		default:
			if !preview.Protected {
				t.Fatalf("built-in tag is not protected: %+v", preview)
			}
		}
		request := DeleteTagRequest{TagID: tagID, Token: preview.Token, OperationID: "delete-" + tagID, DeletedAt: 4}
		if err = store.DeleteTag(ctx, request); !errors.Is(err, ErrRevisionConflict) {
			t.Fatalf("blocked tag %s was not rejected: %v", tagID, err)
		}
		if _, found := store.journal.FindOperation(request.OperationID); found {
			t.Fatalf("blocked deletion wrote an operation for %s", tagID)
		}
	}
}
