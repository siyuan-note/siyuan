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

func TestMarkReviewQuickRoundTrip(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	quick, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"block"}, CreatedAt: now + 1})
	if err != nil {
		t.Fatal(err)
	}
	original := quick.CardIDs[0]
	if _, err = store.CreateLegacyReviewSet(ctx, "first-deck", "original-deck", "Original", now+1, 10, 10); err != nil {
		t.Fatal(err)
	}
	if _, err = store.AddLegacyQuickCards(ctx, "first-add", "original-deck", []string{"block"}, now+2); err != nil {
		t.Fatal(err)
	}
	applyTagEntitiesForTest(t, ctx, store, "test-tags", now, Tag{ID: "geography", Name: "Geography", NormalizedName: "geography"})
	if _, err = store.SetTagAssignments(ctx, SetTagAssignmentsRequest{OperationID: "tag-source", TargetType: "source",
		TargetIDs: quick.SourceIDs, TagIDs: []string{"geography"}, ChangedAt: now + 2}); err != nil {
		t.Fatal(err)
	}
	review, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review-original", CardID: original, Rating: ReviewGood,
		ReviewMode: "normal", ReviewedAt: now + 2})
	if err != nil {
		t.Fatal(err)
	}
	setReviewStateForTest(t, ctx, store, "learned", original, now+2, now+1000000, 8)
	req := MarkReviewRequest{SourceID: quick.SourceIDs[0], BlockID: "block", MarkReview: MarkReview{Mode: "individual", MarkIDs: []string{"a", "b", "c"}}, UpdatedAt: now + 3}
	check := func(kept, created, retired int) {
		t.Helper()
		req.Confirmation = ""
		preview, err := store.ChangeMarkReview(ctx, req, func() error { t.Fatal("preview tried to write the document"); return nil })
		if err != nil || preview.Confirmation == "" || preview.Kept != kept || preview.Created != created || preview.Retired != retired {
			t.Fatalf("unexpected preview %+v, %v", preview, err)
		}
		req.Confirmation = preview.Confirmation
		if _, err = store.ChangeMarkReview(ctx, req, func() error { return ErrRevisionConflict }); !errors.Is(err, ErrRevisionConflict) {
			t.Fatal("stale document accepted", err)
		}
		applied, err := store.ChangeMarkReview(ctx, req, nil)
		if err != nil || !applied.Applied {
			t.Fatal(applied, err)
		}
		repeat, err := store.ChangeMarkReview(ctx, req, func() error { t.Fatal("retry wrote document"); return nil })
		if err != nil || !repeat.Applied {
			t.Fatal(repeat, err)
		}
	}
	check(0, 3, 1)
	deck, err := store.Projection().LegacyQuickCards(ctx, "original-deck")
	if err != nil || len(deck) != 3 {
		t.Fatalf("split lost the original deck: %d %v", len(deck), err)
	}
	if _, err = store.AddLegacyQuickCards(ctx, "same-deck", "original-deck", []string{"block"}, now+4); err != nil {
		t.Fatal("existing membership must not be duplicated", err)
	}
	assertReviewStateForTest(t, ctx, store, original, now+1000000, 8)
	if cardStatusForTest(t, ctx, store, original) != GenerationDeleted {
		t.Fatal("whole card remained in the queue")
	}
	individual, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "quick-again", BlockIDs: []string{"block"}, CreatedAt: now + 4})
	if err != nil || len(individual.CardIDs) != 3 {
		t.Fatal(individual, err)
	}
	for _, id := range individual.CardIDs {
		assertReviewStateForTest(t, ctx, store, id, now+3, 0)
		if events, err := store.projection.CardHistory(ctx, id, 20, 0); err != nil || len(events) != 0 {
			t.Fatalf("new card inherited events: %v %v", events, err)
		}
	}
	sourceID, _ := json.Marshal(quick.SourceIDs[0])
	query := predicateQuery("sourceID", QueryEqual, sourceID)
	results, err := store.projection.SearchCards(ctx, &query, CardSearchOptions{Now: now + 4})
	if err != nil || len(results) != 3 {
		t.Fatal(results, err)
	}
	for _, r := range results {
		if !equalStrings(r.SourceTagIDs, []string{"geography"}) || r.EffectivePresetID != legacyPresetID {
			t.Fatal("lost source tag or preset", r)
		}
	}
	id := individual.CardIDs[0]
	setReviewStateForTest(t, ctx, store, "learn-individual", id, now+5, now+500000, 2)
	if _, err = store.CreateLegacyReviewSet(ctx, "new-deck", "deck", "Test", now+6, 10, 10); err != nil {
		t.Fatal(err)
	}
	legacy, err := store.AddLegacyQuickCards(ctx, "add", "deck", []string{"block"}, now+7)
	if err != nil || len(legacy) != 3 {
		t.Fatalf("legacy add: %d %v", len(legacy), err)
	}
	req.Mode = "together"
	req.UpdatedAt = now + 8
	check(1, 0, 3)
	history, err := store.projection.CardHistory(ctx, original, 20, 0)
	if err != nil || len(history) != 1 || history[0].EventID != review.Event.EventID {
		t.Fatal("original review event was not retained", history, err)
	}
	deck, err = store.Projection().LegacyQuickCards(ctx, "deck")
	if err != nil || len(deck) != 1 || deck[0].Card.ID != original {
		t.Fatalf("restored card lost the shared deck: %v %v", deck, err)
	}
	assertReviewStateForTest(t, ctx, store, original, now+1000000, 8)
	req.Mode = "individual"
	req.UpdatedAt++
	check(3, 0, 1)
	assertReviewStateForTest(t, ctx, store, id, now+500000, 2)
	req.Confirmation = "old-preview"
	if _, err = store.ChangeMarkReview(ctx, req, nil); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("obsolete preview accepted", err)
	}
	req.Mode = "together"
	req.MarkIDs = []string{"a", "b", "replacement"}
	req.UpdatedAt++
	check(0, 1, 3)
	if cardStatusForTest(t, ctx, store, original) == GenerationActive {
		t.Fatal("a different set of marks inherited the original card")
	}
	req.MarkIDs = nil
	req.UpdatedAt++
	check(1, 0, 1)
	assertReviewStateForTest(t, ctx, store, original, now+1000000, 8)
}

func TestMarkReviewPreservesLegacyQuickGenerationConfig(t *testing.T) {
	for _, original := range []string{`["old",2]`, `"auto"`, `false`, `{"mode":"auto","other":3}`} {
		t.Run(original, func(t *testing.T) {
			source := CardSource{SourceType: "block", GenerationConfig: json.RawMessage(original)}
			for _, mode := range []string{"individual", "together"} {
				review := MarkReview{Mode: mode, MarkIDs: []string{"first", "second"}}
				config, err := updatedMarkReviewConfig(source, review)
				if err != nil {
					t.Fatal(err)
				}
				source.GenerationConfig = config
				active, err := quickMarkReview(config)
				if err != nil || active == nil || active.Mode != mode {
					t.Fatalf("expected %s mode, got %+v, %v", mode, active, err)
				}
			}
			restored, err := updatedMarkReviewConfig(source, MarkReview{Mode: "together"})
			if err != nil || string(restored) != original {
				t.Fatalf("restored config = %s, %v", restored, err)
			}
		})
	}
}

func TestQuickToggleRestoresSplitCardsAndKeepsManualSource(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)

	toggle := func(operation string, updatedAt int64) QuickSourceResult {
		t.Helper()
		result, err := store.ToggleQuickSources(ctx, QuickSourceRequest{
			OperationID: operation, BlockIDs: []string{"question"}, CreatedAt: updatedAt, Toggle: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	quick := toggle("quick-create", now+1)
	if quick.Action != QuickSourceActionCreated || len(quick.SourceIDs) != 1 {
		t.Fatal(quick)
	}
	const manualSourceID = "manual-source"
	_, err := store.CreateBasicSource(ctx, BasicSourceRequest{
		OperationID: "manual-create", SourceID: manualSourceID, Direction: BasicDirectionForward,
		BlockIDs: []string{"question", "answer"}, CreatedAt: now + 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := MarkReviewRequest{SourceID: quick.SourceIDs[0], BlockID: "question",
		MarkReview: MarkReview{Mode: "individual", MarkIDs: []string{"one", "two"}}, UpdatedAt: now + 3}
	preview, err := store.ChangeMarkReview(ctx, request, nil)
	if err != nil || preview.Created != 2 || preview.Confirmation == "" {
		t.Fatal(preview, err)
	}
	request.Confirmation = preview.Confirmation
	if applied, err := store.ChangeMarkReview(ctx, request, nil); err != nil || !applied.Applied {
		t.Fatal(applied, err)
	}
	first, err := store.CreateQuickSources(ctx, QuickSourceRequest{
		OperationID: "read-split", BlockIDs: []string{"question"}, CreatedAt: now + 4,
	})
	if err != nil || len(first.CardIDs) != 2 {
		t.Fatal(first, err)
	}
	splitCardID := first.CardIDs[0]
	review, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review-split", CardID: splitCardID,
		Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + 5})
	if err != nil {
		t.Fatal(err)
	}
	setReviewStateForTest(t, ctx, store, "due-split", splitCardID, now+6, now+86400000, 9)

	removed := toggle("quick-remove", now+7)
	if removed.Action != QuickSourceActionRemoved || !equalStrings(removed.CardIDs, first.CardIDs) {
		t.Fatal(removed)
	}
	marked, err := store.Projection().ActiveSourceBlockIDs(ctx, []string{"question"})
	if err != nil || !equalStrings(marked, []string{"question"}) {
		t.Fatalf("manual source badge disappeared: %v %v", marked, err)
	}
	query := predicateQuery("primaryBlockID", QueryEqual, json.RawMessage(`"question"`))
	remaining, err := store.Projection().SearchCards(ctx, &query, CardSearchOptions{Now: now + 7})
	manualCardID := GeneratedCardID(manualSourceID, basicForwardTemplateID, BasicDirectionForward)
	if err != nil || len(remaining) != 1 || remaining[0].Card.ID != manualCardID {
		t.Fatalf("only the manual card should remain active: %v %v", remaining, err)
	}
	restored := toggle("quick-restore", now+8)
	if restored.Action != QuickSourceActionCreated || !equalStrings(restored.SourceIDs, quick.SourceIDs) ||
		!equalStrings(restored.CardIDs, first.CardIDs) {
		t.Fatal(restored)
	}
	assertReviewStateForTest(t, ctx, store, splitCardID, now+86400000, 9)
	history, err := store.Projection().CardHistory(ctx, splitCardID, 20, 0)
	if err != nil || len(history) != 1 || history[0].EventID != review.Event.EventID {
		t.Fatalf("restored card lost its actual review event: %v %v", history, err)
	}
}

func TestMarkReviewExistingClozeGroupsKeepTheirOriginalScheduling(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 100)
	setup, err := store.CreateAdvancedSource(ctx, AdvancedSourceRequest{SourceID: "source", OperationID: "cloze", Mode: AdvancedModeCloze, CreatedAt: 200, BlockIDs: []string{"block"},
		InlineOcclusions: []AdvancedInlineOcclusion{{ID: "a", BlockID: "block", DisplayOrder: 0}, {ID: "b", BlockID: "block", DisplayOrder: 1}},
		ClozeGroups:      []AdvancedClozeGroup{{ID: "first", DisplayOrder: 0, OcclusionIDs: []string{"a"}}, {ID: "second", DisplayOrder: 1, OcclusionIDs: []string{"b"}}}})
	if err != nil {
		t.Fatal(err)
	}
	old := setup.Cards.Created[0]
	setReviewStateForTest(t, ctx, store, "progress", old, 201, 9999, 7)
	req := MarkReviewRequest{SourceID: "source", BlockID: "block", MarkReview: MarkReview{Mode: "together", MarkIDs: []string{"a", "b"}}, UpdatedAt: 202}
	for _, mode := range []string{"together", "individual"} {
		req.Mode = mode
		req.Confirmation = ""
		req.UpdatedAt++
		preview, err := store.ChangeMarkReview(ctx, req, nil)
		if err != nil {
			t.Fatal(err)
		}
		if mode == "together" && (preview.Retired != 2 || preview.Created != 1) || mode == "individual" && (preview.Kept != 2 || preview.Created != 0 || preview.Retired != 1) {
			t.Fatal(preview)
		}
		req.Confirmation = preview.Confirmation
		if _, err = store.ChangeMarkReview(ctx, req, nil); err != nil {
			t.Fatal(err)
		}
	}
	assertReviewStateForTest(t, ctx, store, old, 9999, 7)
}
