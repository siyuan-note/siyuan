// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"testing"
)

func TestPresetLimitSurvivesLegacyEditAndReplay(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	preset := testSchedulerPreset("shared", false, false)
	enabled := true
	edit := func(operation string, flag *bool) (EntityMutationResult, error) {
		return store.MutateEntities(ctx, operation, []EntityMutation{{EntityType: EntitySchedulerPreset,
			EntityID: preset.ID, UpdatedAt: 1234, Payload: mustRawJSON(t, presetOptions{preset, flag})}})
	}
	result, err := edit("on", &enabled)
	if err != nil {
		t.Fatal(err)
	}
	var legacy SchedulerPreset
	if len(result.Batch.Changes) != 2 || len(result.Revisions) != 1 ||
		decodeStrictJSON(result.Batch.Changes[0].Revision.Payload, &legacy) != nil || legacy.ID != preset.ID {
		t.Fatal("preset is not readable by the original strict decoder")
	}
	if retry, err := edit("on", &enabled); err != nil || retry.Batch.BatchID != result.Batch.BatchID {
		t.Fatalf("retry failed: %v", err)
	}
	disabled := false
	if _, err = edit("on", &disabled); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("changed option accepted on retry: %v", err)
	}
	check := func(want bool) {
		t.Helper()
		if err := store.RebuildProjection(ctx); err != nil {
			t.Fatal(err)
		}
		page, err := store.Projection().ListEntities(ctx, EntitySchedulerPreset, EntityListOptions{})
		if err != nil || len(page.Entities) != 1 {
			t.Fatalf("list presets: %v", err)
		}
		if err = store.Projection().PresentPresetLimits(ctx, page.Entities); err != nil {
			t.Fatal(err)
		}
		var options presetOptions
		if err = decodeStrictJSON(page.Entities[0].Payload, &options); err != nil || options.Name != preset.Name ||
			(options.IncludeNewInReviewLimit != nil && *options.IncludeNewInReviewLimit) != want {
			t.Fatalf("replayed preset: %s, %v", page.Entities[0].Payload, err)
		}
	}
	preset.Name = "Edited on 3.9.0"
	if _, err = edit("legacy", nil); err != nil {
		t.Fatal(err)
	}
	check(true)
	if _, err = edit("off", &disabled); err != nil {
		t.Fatal(err)
	}
	check(false)
}

func TestSharedDailyLimitReservesOnlySelectedReviews(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now = int64(1786449600000)
	preset := testSchedulerPreset("shared", false, false)
	preset.NewLimit, preset.ReviewLimit = 2, 2
	ids := setupDailyLimitCards(t, ctx, store, now-1000, preset, 4)
	for _, id := range ids[2:] {
		setReviewStateForTest(t, ctx, store, "due-"+id, id, now-100, now-50, 3)
	}
	start := func(id string, limit int, want []string) {
		t.Helper()
		result, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: id, SessionID: id,
			CardIDs: ids, Now: now + 10, NewLimit: 2, ReviewLimit: limit})
		if err != nil {
			t.Fatal(err)
		}
		assertOrderedSessionCards(t, result.SessionCards, want)
	}
	start("independent", 2, ids)
	setLimit := func(id string, limit int) {
		t.Helper()
		preset.ReviewLimit = limit
		enabled := true
		if _, err := store.MutateEntities(ctx, id, []EntityMutation{{EntityType: EntitySchedulerPreset, EntityID: preset.ID,
			UpdatedAt: now, Payload: mustRawJSON(t, presetOptions{preset, &enabled})}}); err != nil {
			t.Fatal(err)
		}
	}
	setLimit("shared", 2)
	start("reviews", 2, ids[2:])
	start("mixed", 1, []string{ids[0], ids[2]})
	start("only-new", 0, ids[:2])
	queue, err := store.Projection().SessionQueueAt(ctx, "independent", StudyDayOptions{Now: now})
	if err != nil || len(queue) != 4 || queue[0].SessionCard.SkipReason != "preset-daily-limit" ||
		queue[2].SessionCard.Status != "queued" {
		t.Fatalf("frozen session did not reserve reviews: %+v %v", queue, err)
	}
	grade := func(i int) (ReviewResult, error) {
		return store.ReviewCard(ctx, ReviewRequest{OperationID: "grade-" + ids[i], CardID: ids[i],
			Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + int64(i)})
	}
	first, err := grade(0)
	if err != nil {
		t.Fatal(err)
	}
	start("one-left", 2, ids[2:3])
	if _, err = grade(2); err != nil {
		t.Fatal(err)
	}
	if _, err = grade(1); err == nil {
		t.Fatal("direct review bypassed the shared limit")
	}
	if _, err = store.UndoReview(ctx, ReviewUndoRequest{OperationID: "undo-new", ReviewEventID: first.Event.EventID,
		CardID: ids[0], UndoneAt: now + 4}); err != nil {
		t.Fatal(err)
	}
	start("restored", 2, ids[3:])
	setLimit("zero", 0)
	start("empty", 2, []string{})
}

func TestPresetLimitOutOfOrderSyncAndConflict(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	preset := testSchedulerPreset("sync", false, false)
	apply := func(op, parent string, at int64, enabled *bool) string {
		t.Helper()
		var parents []string
		if parent != "" {
			parents = []string{parent}
		}
		rev, err := NewOperationEntityRevision(op, EntitySchedulerPreset, preset.ID, parents, at, false, preset)
		if err != nil {
			t.Fatal(err)
		}
		changes := []Change{{Kind: RecordEntityRevision, Revision: &rev}}
		if enabled != nil {
			changes = append(changes, presetLimitChange(rev.RevisionID, rev.EntityID, at, *enabled))
		}
		if _, err = store.Apply(ctx, op, changes); err != nil {
			t.Fatal(err)
		}
		return rev.RevisionID
	}
	enabled, disabled := true, false
	middle := OperationRevisionID("middle", EntitySchedulerPreset, preset.ID)
	legacy := apply("legacy", middle, 300, nil)
	root := apply("root", "", 100, nil)
	apply("middle", root, 200, &enabled)
	if n, err := store.Projection().ConflictCount(ctx); err != nil || n != 0 {
		t.Fatalf("linear preset history reported a conflict: %d, %v", n, err)
	}
	branch := apply("branch", root, 400, &disabled)
	if n, err := store.Projection().ConflictCount(ctx); err != nil || n == 0 {
		t.Fatalf("concurrent preset edit lost: %d, %v", n, err)
	}
	request := ConflictResolutionRequest{OperationID: "resolve", EntityType: EntitySchedulerPreset, EntityID: preset.ID,
		SelectedRevision: legacy, ResolvedAt: 500}
	merged, err := store.ResolveEntityConflict(ctx, request)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := store.Projection().includeNewInReviewLimit(ctx, merged); err != nil || !ok {
		t.Fatalf("lost selected preset option: %v", err)
	}
	if _, err = store.ResolveEntityConflict(ctx, request); err != nil {
		t.Fatal(err)
	}
	request.SelectedRevision = branch
	if _, err = store.ResolveEntityConflict(ctx, request); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("retry changed selected option: %v", err)
	}
}
