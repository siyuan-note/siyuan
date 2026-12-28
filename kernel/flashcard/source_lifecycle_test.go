// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
)

func TestReconcileSourceAvailabilityBatchesSourceAndCardRevisions(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "availability-create",
		BlockIDs: []string{"missing-a", "missing-b", "available"}, CreatedAt: now + 1})
	if err != nil {
		t.Fatal(err)
	}
	due := now + 86400000
	if _, err = store.ManageCards(ctx, CardManagementRequest{OperationID: "availability-due",
		CardIDs: created.CardIDs, Action: CardActionSetDue, ChangedAt: now + 2, Due: due}); err != nil {
		t.Fatal(err)
	}
	availability := make(map[string]bool, len(created.SourceIDs))
	dependencies, err := store.Projection().SourceBlockDependencies(ctx)
	if err != nil || len(dependencies) != 3 {
		t.Fatalf("unexpected source dependencies: %+v, %v", dependencies, err)
	}
	for _, dependency := range dependencies {
		availability[dependency.SourceID] = dependency.BlockIDs[0] == "available"
	}
	before := len(store.journal.Batches())
	if err = store.ReconcileSourceAvailability(ctx, dependencies, availability); err != nil {
		t.Fatal(err)
	}
	blocks, err := store.Projection().SourceValidationBlocks(ctx, append(created.SourceIDs, created.SourceIDs...))
	if err != nil || len(blocks) != 1 || blocks[0].ID != "available" || blocks[0].OptionalAnkiField {
		t.Fatalf("queue validation should check only active sources' blocks: %v, %v", blocks, err)
	}
	if _, err = store.Projection().SourceValidationBlocks(ctx, []string{"missing-source"}); !errors.Is(err, ErrEntityNotFound) {
		t.Fatalf("queue validation accepted a missing source: %v", err)
	}
	batches := store.journal.Batches()
	if len(batches) != before+1 || len(batches[before].Changes) != 4 {
		t.Fatalf("want one batch with two sources and two card revisions: got %d new batches", len(batches)-before)
	}
	if err = store.ReconcileSourceAvailability(ctx, dependencies, availability); err != nil {
		t.Fatal(err)
	}
	if len(store.journal.Batches()) != before+1 {
		t.Fatal("reconciling the same dependency snapshot wrote another batch")
	}
	dependencies, err = store.Projection().SourceBlockDependencies(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for sourceID := range availability {
		availability[sourceID] = true
	}
	if err = store.ReconcileSourceAvailability(ctx, dependencies, availability); err != nil {
		t.Fatal(err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	for _, cardID := range created.CardIDs {
		revision, found, readErr := store.Projection().CurrentEntity(ctx, EntityCard, cardID)
		var card Card
		if readErr != nil || !found || decodeStrictJSON(revision.Payload, &card) != nil ||
			card.GenerationStatus != GenerationActive {
			t.Fatalf("restored card %s was not reactivated: %+v, %v", cardID, card, readErr)
		}
		assertReviewStateForTest(t, ctx, store, cardID, due, 0)
	}
}

func TestSourceLifecyclePreservesCardStateAndSupportsRetry(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "source-lifecycle-create",
		BlockIDs: []string{"source-lifecycle-block"}, CreatedAt: now + 1})
	if err != nil {
		t.Fatal(err)
	}
	cardID := created.CardIDs[0]
	sourceID := created.SourceIDs[0]
	due := now + 86400000
	if _, err = store.ManageCards(ctx, CardManagementRequest{OperationID: "source-lifecycle-due",
		CardIDs: []string{cardID}, Action: CardActionSetDue, ChangedAt: now + 2, Due: due}); err != nil {
		t.Fatal(err)
	}
	dependencies, err := store.projection.SourceBlockDependencies(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err = store.ReconcileSourceAvailability(ctx, dependencies, map[string]bool{sourceID: false}); err != nil {
		t.Fatal(err)
	}
	if cardStatusForTest(t, ctx, store, cardID) != GenerationOrphaned {
		t.Fatal("missing block did not orphan its flashcard")
	}
	deleteRequest := SourceLifecycleRequest{OperationID: "source-lifecycle-delete", SourceID: sourceID,
		Action: SourceActionDelete, ChangedAt: now + 3}
	deleted, err := store.ManageSourceLifecycle(ctx, deleteRequest)
	if err != nil || deleted.SourceRevision.RevisionID == "" {
		t.Fatalf("delete source failed: result=%+v err=%v", deleted, err)
	}
	if retried, retryErr := store.ManageSourceLifecycle(ctx, deleteRequest); retryErr != nil ||
		retried.SourceRevision.RevisionID != deleted.SourceRevision.RevisionID {
		t.Fatalf("delete retry was not idempotent: result=%+v err=%v", retried, retryErr)
	}
	if results, searchErr := store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: now + 4}); searchErr != nil || len(results) != 0 {
		t.Fatalf("deleted source remained reviewable: results=%+v err=%v", results, searchErr)
	}
	results, err := store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: now + 4,
		IncludeInactive: true, IncludeSuspended: true, IncludeBuried: true, IncludePaused: true})
	if err != nil || len(results) != 1 || results[0].SourceStatus != "deleted" ||
		results[0].Card.GenerationStatus != GenerationDeleted {
		t.Fatalf("deleted source was not visible in management: results=%+v err=%v", results, err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "source-lifecycle-restore",
		SourceID: sourceID, Action: SourceActionRestore, ChangedAt: now + 5}); err != nil {
		t.Fatal(err)
	}
	assertReviewStateForTest(t, ctx, store, cardID, due, 0)
	results, err = store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: now + 6})
	if err != nil || len(results) != 1 || results[0].Card.ID != cardID || results[0].SourceStatus != "active" {
		t.Fatalf("restored source did not resume the same card: results=%+v err=%v", results, err)
	}
}

func TestRestoreMissingSourceCards(t *testing.T) {
	for _, method := range []string{"management", "quick", "old-data"} {
		t.Run(method, func(t *testing.T) {
			ctx := context.Background()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			const now int64 = 1786431600000
			const blockID = "restore-missing-block"
			setupLegacyCompatibilityBuiltins(t, ctx, store, now)
			quick, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create",
				BlockIDs: []string{blockID}, CreatedAt: now + 1})
			if err != nil {
				t.Fatal(err)
			}
			sourceID := quick.SourceIDs[0]
			mark := MarkReviewRequest{SourceID: sourceID, BlockID: blockID, UpdatedAt: now + 2,
				MarkReview: MarkReview{Mode: "individual", MarkIDs: []string{"first", "second", "third"}}}
			preview, err := store.ChangeMarkReview(ctx, mark, nil)
			if err != nil || preview.Confirmation == "" {
				t.Fatal(preview, err)
			}
			mark.Confirmation = preview.Confirmation
			if applied, err := store.ChangeMarkReview(ctx, mark, nil); err != nil || !applied.Applied {
				t.Fatal(applied, err)
			}
			active, converted, err := store.projection.markReviewQuickCards(ctx, sourceID)
			if err != nil || !converted || len(active) != 3 {
				t.Fatal(active, converted, err)
			}
			if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "review", CardID: active[0],
				Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + 3}); err != nil {
				t.Fatal(err)
			}
			for _, action := range []struct{ cardID, action string }{
				{active[0], CardActionSuspend},
				{active[2], CardActionRemove},
			} {
				if _, err = store.ManageCards(ctx, CardManagementRequest{OperationID: action.action,
					CardIDs: []string{action.cardID}, Action: action.action, ChangedAt: now + 4}); err != nil {
					t.Fatal(err)
				}
			}
			expectedState, _, err := store.projection.CurrentEntity(ctx, EntityReviewState, active[0])
			if err != nil {
				t.Fatal(err)
			}
			expectedHistory, err := store.projection.CardHistory(ctx, active[0], 20, 0)
			if err != nil || len(expectedHistory) != 2 {
				t.Fatal(expectedHistory, err)
			}
			reconcile := func(available bool) {
				t.Helper()
				dependencies, err := store.projection.SourceBlockDependencies(ctx)
				if err != nil {
					t.Fatal(err)
				}
				if err = store.ReconcileSourceAvailability(ctx, dependencies, map[string]bool{sourceID: available}); err != nil {
					t.Fatal(err)
				}
			}
			reconcile(false)
			if cardStatusForTest(t, ctx, store, active[0]) != GenerationOrphaned {
				t.Fatal("missing block did not orphan its flashcard")
			}
			if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "delete",
				SourceID: sourceID, Action: SourceActionDelete, ChangedAt: now + 8}); err != nil {
				t.Fatal(err)
			}

			switch method {
			case "management":
				request := SourceLifecycleRequest{OperationID: "restore", SourceID: sourceID,
					Action: SourceActionRestore, ChangedAt: now + 9}
				result, err := store.ManageSourceLifecycle(ctx, request)
				if err != nil || result.Batch == nil || len(result.Batch.Changes) != 3 {
					t.Fatal(result, err)
				}
				retried, err := store.ManageSourceLifecycle(ctx, request)
				if err != nil || retried.SourceRevision.RevisionID != result.SourceRevision.RevisionID {
					t.Fatal(retried, err)
				}
			case "quick":
				restored, err := store.ToggleQuickSources(ctx, QuickSourceRequest{OperationID: "quick-restore",
					BlockIDs: []string{blockID}, CreatedAt: now + 9, Toggle: true})
				if err != nil || restored.Action != QuickSourceActionCreated || !equalStrings(restored.CardIDs, active[:2]) {
					t.Fatal(restored, err)
				}
			case "old-data":
				revision, _, err := store.projection.CurrentEntity(ctx, EntityCardSource, sourceID)
				if err != nil {
					t.Fatal(err)
				}
				var source CardSource
				if err = json.Unmarshal(revision.Payload, &source); err != nil {
					t.Fatal(err)
				}
				source.Status = "active"
				if _, err = store.MutateEntities(ctx, "old-restore", []EntityMutation{
					legacyMutation(EntityCardSource, sourceID, revision, true, now+9, source),
				}); err != nil {
					t.Fatal(err)
				}
				reconcile(true)
				before := len(store.journal.Batches())
				reconcile(true)
				if len(store.journal.Batches()) != before {
					t.Fatal("reconciliation wrote a second repair batch")
				}
			}

			if err = store.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
			if cardStatusForTest(t, ctx, store, active[0]) != GenerationActive ||
				cardStatusForTest(t, ctx, store, active[1]) != GenerationActive ||
				cardStatusForTest(t, ctx, store, active[2]) != GenerationDeleted {
				t.Fatal("restoration did not preserve the deleted card and reactivate only the orphaned cards")
			}
			state, _, err := store.projection.CurrentEntity(ctx, EntityReviewState, active[0])
			if err != nil || state.RevisionID != expectedState.RevisionID {
				t.Fatal("restoration changed scheduling or suspension", state, err)
			}
			events, err := store.projection.CardHistory(ctx, active[0], 20, 0)
			if err != nil || !reflect.DeepEqual(events, expectedHistory) {
				t.Fatal("restoration changed review history", events, err)
			}
			cards, err := store.projection.SearchCards(ctx, nil, CardSearchOptions{Now: now + 10})
			if err != nil || len(cards) != 1 || cards[0].Card.ID != active[1] {
				t.Fatal("only the restored, unsuspended card should be available for review", cards, err)
			}
			blocks, err := store.projection.ActiveSourceBlockIDs(ctx, []string{blockID})
			if err != nil || !equalStrings(blocks, []string{blockID}) {
				t.Fatal("restoration did not make the source badge available", blocks, err)
			}
		})
	}
}
