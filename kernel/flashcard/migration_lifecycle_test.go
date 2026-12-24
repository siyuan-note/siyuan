// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/open-spaced-repetition/go-fsrs/v3"
	"github.com/siyuan-note/riff"
)

func TestLegacyMigrationActivationAndDivergenceAreImmutableAndIdempotent(t *testing.T) {
	ctx := context.Background()
	legacyRoot := t.TempDir()
	deck := riff.Deck{ID: "deck-lifecycle", Name: "Lifecycle", Algo: riff.AlgoFSRS,
		Created: 1785000000000, Updated: 1786000000000}
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-lifecycle.deck"), deck)
	cardsPath := filepath.Join(legacyRoot, "deck-lifecycle.cards")
	writeMsgpack(t, cardsPath, map[string]*riff.FSRSCard{
		"legacy-lifecycle": legacyFSRSCard("legacy-lifecycle", "block-lifecycle", 1785900000000, 3),
	})
	logsPath := filepath.Join(legacyRoot, "logs", "202608.msgpack")
	writeMsgpack(t, logsPath, []*riff.Log{
		{ID: "log-lifecycle", CardID: "legacy-lifecycle", Rating: riff.Good, ScheduledDays: 3,
			ElapsedDays: 2, Reviewed: 1785900000, State: riff.Review},
	})
	inputs := make(map[string][]byte)
	for _, path := range []string{filepath.Join(legacyRoot, "deck-lifecycle.deck"), cardsPath, logsPath} {
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		inputs[path] = data
	}
	weights := fsrs.DefaultWeights()
	plan, err := PrepareLegacyMigration(ctx, legacyRoot, LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: append([]float64(nil), weights[:]...),
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{Exists: true}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	first, err := store.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil {
		t.Fatal(err)
	}
	if first.Status.State != MigrationStateActive || first.Status.MigrationID != plan.MigrationID ||
		first.Status.Activated == nil {
		t.Fatalf("unexpected activated migration status: %#v", first.Status)
	}
	retry, err := store.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil {
		t.Fatal(err)
	}
	if retry.PreparedBatch.BatchID != first.PreparedBatch.BatchID ||
		retry.ActivationBatch.BatchID != first.ActivationBatch.BatchID {
		t.Fatal("migration activation retry created different authority batches")
	}
	for path, before := range inputs {
		after, readErr := os.ReadFile(path)
		if readErr != nil || !bytes.Equal(before, after) {
			t.Fatalf("legacy input changed during preparation, activation or retry: path=%s err=%v", path, readErr)
		}
	}
	var historyCount int
	if err = store.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM review_events").Scan(&historyCount); err != nil || historyCount != 1 {
		t.Fatalf("legacy review history lost or duplicated during activation retry: count=%d err=%v", historyCount, err)
	}

	data, err := os.ReadFile(cardsPath)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(cardsPath, append(data, 0), 0600); err != nil {
		t.Fatal(err)
	}
	status, err := store.CheckLegacyDivergence(ctx, legacyRoot)
	if err != nil {
		t.Fatal(err)
	}
	if status.State != MigrationStateLegacyDiverged || status.Diverged == nil ||
		status.Diverged.EntityID != plan.MigrationID {
		t.Fatalf("unexpected diverged migration status: %#v", status)
	}
	eventCount, err := store.Projection().EventCount(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.CheckLegacyDivergence(ctx, legacyRoot); err != nil {
		t.Fatal(err)
	}
	retryEventCount, err := store.Projection().EventCount(ctx)
	if err != nil || retryEventCount != eventCount {
		t.Fatalf("divergence retry duplicated an event: before=%d after=%d err=%v", eventCount, retryEventCount, err)
	}
}

func TestLegacyMigrationActivationRejectsChangedPreviewInput(t *testing.T) {
	ctx := context.Background()
	legacyRoot := t.TempDir()
	deck := riff.Deck{ID: "deck-preview", Name: "Preview", Algo: riff.AlgoFSRS,
		Created: 1785000000000, Updated: 1786000000000}
	deckPath := filepath.Join(legacyRoot, "deck-preview.deck")
	writeMsgpack(t, deckPath, deck)
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-preview.cards"), map[string]*riff.FSRSCard{
		"legacy-preview": legacyFSRSCard("legacy-preview", "block-preview", 1785900000000, 3),
	})
	weights := fsrs.DefaultWeights()
	plan, err := PrepareLegacyMigration(ctx, legacyRoot, LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: append([]float64(nil), weights[:]...),
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{Exists: true}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(deckPath, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err = store.ActivateLegacyMigration(ctx, legacyRoot, plan); err == nil {
		t.Fatal("expected changed migration input to reject activation")
	}
	if count, countErr := store.Projection().OperationCount(ctx); countErr != nil || count != 0 {
		t.Fatalf("rejected activation wrote authority records: count=%d err=%v", count, countErr)
	}
}

func TestPreparingLegacyMigrationResumesTheSamePlan(t *testing.T) {
	ctx := context.Background()
	legacyRoot := filepath.Join(t.TempDir(), "missing-riff")
	plan, err := PrepareLegacyMigration(ctx, legacyRoot, preparingMigrationTestOptions())
	if err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	preparedBatch, err := store.Apply(ctx, plan.OperationID, plan.Changes)
	if err != nil {
		t.Fatal(err)
	}
	status, err := store.LegacyMigrationStatus(ctx)
	if err != nil || status.State != MigrationStatePreparing || status.MigrationID != plan.MigrationID {
		t.Fatalf("migration did not remain preparing after its candidate batch: status=%+v err=%v", status, err)
	}
	activation, err := store.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil {
		t.Fatal(err)
	}
	if activation.PreparedBatch.BatchID != preparedBatch.BatchID || activation.Status.State != MigrationStateActive {
		t.Fatalf("same preparing plan did not resume idempotently: activation=%+v", activation)
	}
	if conflicts, countErr := store.Projection().ConflictCount(ctx); countErr != nil || conflicts != 0 {
		t.Fatalf("same preparing plan created entity conflicts: count=%d err=%v", conflicts, countErr)
	}
}

func TestPreparingLegacyMigrationRejectsDifferentPlan(t *testing.T) {
	ctx := context.Background()
	legacyRoot := filepath.Join(t.TempDir(), "riff")
	options := preparingMigrationTestOptions()
	firstPlan, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err = store.Apply(ctx, firstPlan.OperationID, firstPlan.Changes); err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(legacyRoot, 0755); err != nil {
		t.Fatal(err)
	}
	deck := riff.Deck{ID: "deck-preparing-changed", Name: "Changed", Algo: riff.AlgoFSRS,
		Created: 1785000000000, Updated: 1786000000000}
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-preparing-changed.deck"), deck)
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-preparing-changed.cards"), map[string]*riff.FSRSCard{
		"legacy-preparing-changed": legacyFSRSCard("legacy-preparing-changed", "block-preparing-changed",
			1785900000000, 3),
	})
	secondPlan, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	if secondPlan.MigrationID == firstPlan.MigrationID {
		t.Fatal("changed legacy input did not produce another migration plan")
	}
	if _, err = store.ActivateLegacyMigration(ctx, legacyRoot, secondPlan); err == nil {
		t.Fatal("preparing migration accepted a different parentless plan")
	}
	if _, found := store.journal.FindOperation(secondPlan.OperationID); found {
		t.Fatal("rejected preparing migration wrote the different candidate plan")
	}
	status, err := store.LegacyMigrationStatus(ctx)
	if err != nil || status.State != MigrationStatePreparing || status.MigrationID != firstPlan.MigrationID {
		t.Fatalf("rejected plan changed preparing migration status: status=%+v err=%v", status, err)
	}
	if conflicts, countErr := store.Projection().ConflictCount(ctx); countErr != nil || conflicts != 0 {
		t.Fatalf("rejected preparing plan created parentless conflicts: count=%d err=%v", conflicts, countErr)
	}
}

func preparingMigrationTestOptions() LegacyMigrationOptions {
	weights := fsrs.DefaultWeights()
	return LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: append([]float64(nil), weights[:]...),
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		EmptyDeckID: "builtin-preparing", EmptyDeckName: "Built-in Deck",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{Exists: true}, nil
		},
	}
}

func TestDivergedLegacyMigrationRebasesExistingEntities(t *testing.T) {
	ctx := context.Background()
	legacyRoot := t.TempDir()
	deck := riff.Deck{ID: "deck-incremental", Name: "Incremental", Algo: riff.AlgoFSRS,
		Created: 1785000000000, Updated: 1786000000000}
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-incremental.deck"), deck)
	cardsPath := filepath.Join(legacyRoot, "deck-incremental.cards")
	firstCard := legacyFSRSCard("legacy-first", "block-first", 1785900000000, 3)
	writeMsgpack(t, cardsPath, map[string]*riff.FSRSCard{"legacy-first": firstCard})
	logsPath := filepath.Join(legacyRoot, "logs", "202608.msgpack")
	firstDeletedLog := &riff.Log{ID: "log-deleted-first", CardID: "legacy-deleted", Rating: riff.Good,
		ScheduledDays: 3, ElapsedDays: 2, Reviewed: 1785950000, State: riff.Review}
	writeMsgpack(t, logsPath, []*riff.Log{firstDeletedLog})
	weights := fsrs.DefaultWeights()
	options := LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: append([]float64(nil), weights[:]...),
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{Exists: true}, nil
		},
	}
	firstPlan, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err = store.ActivateLegacyMigration(ctx, legacyRoot, firstPlan); err != nil {
		t.Fatal(err)
	}

	deck.Updated = 1787000000000
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-incremental.deck"), deck)
	secondCard := legacyFSRSCard("legacy-deleted", "block-second", 1786900000000, 2)
	writeMsgpack(t, cardsPath, map[string]*riff.FSRSCard{"legacy-first": firstCard, "legacy-deleted": secondCard})
	writeMsgpack(t, logsPath, []*riff.Log{firstDeletedLog,
		{ID: "log-deleted-second", CardID: "legacy-deleted", Rating: riff.Easy, ScheduledDays: 5,
			ElapsedDays: 3, Reviewed: 1786950000, State: riff.Review}})
	status, err := store.CheckLegacyDivergence(ctx, legacyRoot)
	if err != nil || status.State != MigrationStateLegacyDiverged {
		t.Fatalf("legacy change did not enter divergence: status=%+v err=%v", status, err)
	}
	secondPlan, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	rebased, err := store.rebaseDivergedLegacyMigration(ctx, secondPlan, status)
	if err != nil || rebased.OperationID == secondPlan.OperationID {
		t.Fatalf("incremental preparation did not get its own operation ID: %s (%v)", rebased.OperationID, err)
	}
	persisted, err := store.Apply(ctx, rebased.OperationID, rebased.Changes)
	if err != nil {
		t.Fatal(err)
	}
	activation, err := store.ActivateLegacyMigration(ctx, legacyRoot, secondPlan)
	if err != nil {
		t.Fatal(err)
	}
	if activation.PreparedBatch.BatchID != persisted.BatchID || activation.ActivationBatch.OperationID == "legacy-migration:"+secondPlan.MigrationID+":activate" {
		t.Fatalf("incremental activation did not resume its persisted preparation: %+v", activation.Status)
	}
	if activation.Status.State != MigrationStateActive || activation.Status.MigrationID != secondPlan.MigrationID {
		t.Fatalf("incremental migration did not reactivate v2: %+v", activation.Status)
	}
	if conflicts, countErr := store.Projection().ConflictCount(ctx); countErr != nil || conflicts != 0 {
		t.Fatalf("incremental migration created entity conflicts: count=%d err=%v", conflicts, countErr)
	}
	cards, err := store.Projection().LegacyQuickCards(ctx, "deck-incremental")
	if err != nil || len(cards) != 2 {
		t.Fatalf("incremental migration did not retain both cards: cards=%+v err=%v", cards, err)
	}
	archivedCardID := DeterministicID("legacy-history-card", "legacy-deleted")
	activeCardID := GeneratedCardID(DeterministicID("legacy-card-source", "block-second"), legacyQuickTemplateID,
		"legacy-quick")
	for cardID, expected := range map[string]int{archivedCardID: 1, activeCardID: 1} {
		var count int
		if err = store.Projection().db.QueryRowContext(ctx,
			"SELECT COUNT(*) FROM review_events WHERE card_id = ?", cardID).Scan(&count); err != nil ||
			count != expected {
			t.Fatalf("incremental legacy history mapping is invalid: card=%s count=%d err=%v", cardID, count, err)
		}
	}
	historyAliasID := DeterministicID("legacy-history-alias", "legacy-deleted")
	historyAliasRevision, found, err := store.Projection().CurrentEntity(ctx, EntityLegacyCardAlias, historyAliasID)
	if err != nil || !found {
		t.Fatalf("incremental legacy history alias was not found: found=%t err=%v", found, err)
	}
	var historyAlias LegacyCardAlias
	if err = decodeStrictJSON(historyAliasRevision.Payload, &historyAlias); err != nil ||
		historyAlias.CardID != activeCardID {
		t.Fatalf("incremental legacy history alias did not follow the restored card: alias=%+v err=%v", historyAlias, err)
	}
}

func TestDivergedLegacyMigrationAdvancesWatermarkWithoutNewRecords(t *testing.T) {
	for _, tc := range []struct {
		name         string
		segmentLimit int
	}{
		{name: "standard"},
		{name: "multipart", segmentLimit: 2300},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			legacyRoot, options := legacyMigrationReplayFixture(t)
			first, err := PrepareLegacyMigration(ctx, legacyRoot, options)
			if err != nil {
				t.Fatal(err)
			}
			sourceRoot := filepath.Join(t.TempDir(), "v2")
			source, err := OpenStore(ctx, sourceRoot, filepath.Join(t.TempDir(), "source.db"), "device-a",
				&JournalOptions{WriterID: testWriterA, MaxSegmentBytes: tc.segmentLimit})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = source.Close() })
			if _, err = source.ActivateLegacyMigration(ctx, legacyRoot, first); err != nil {
				t.Fatal(err)
			}

			extraLog := filepath.Join(legacyRoot, "logs", "202609.msgpack")
			writeMsgpack(t, extraLog, []*riff.Log{})
			activate := func() (LegacyMigrationPlan, LegacyActivationResult) {
				t.Helper()
				status, statusErr := source.CheckLegacyDivergence(ctx, legacyRoot)
				if statusErr != nil || status.State != MigrationStateLegacyDiverged {
					t.Fatalf("expected divergence for changed inputs, got %s (%v)", status.State, statusErr)
				}
				plan, planErr := PrepareLegacyMigration(ctx, legacyRoot, options)
				if planErr != nil {
					t.Fatal(planErr)
				}
				if plan.Report != first.Report {
					t.Fatalf("the input change should leave the preview counts unchanged: %+v", plan.Report)
				}
				result, activationErr := source.ActivateLegacyMigration(ctx, legacyRoot, plan)
				if activationErr != nil || result.Status.State != MigrationStateActive {
					t.Fatalf("empty increment did not reactivate flashcards: %s (%v)", result.Status.State, activationErr)
				}
				if len(result.PreparedBatch.Changes) != 1 || result.PreparedBatch.Changes[0].Revision != nil ||
					len(result.ActivationBatch.Changes) != 1 {
					t.Fatal("empty increment must only record the preparation and activation events")
				}
				status, statusErr = source.CheckLegacyDivergence(ctx, legacyRoot)
				if statusErr != nil || status.State != MigrationStateActive {
					t.Fatalf("rechecking the same files must keep flashcards active: %s (%v)", status.State, statusErr)
				}
				return plan, result
			}

			previous, earlier := activate()
			if err = os.Rename(extraLog, extraLog+".bak"); err != nil {
				t.Fatal(err)
			}
			activate()
			if err = os.Rename(extraLog+".bak", extraLog); err != nil {
				t.Fatal(err)
			}
			plan, result := activate()
			if plan.MigrationID != previous.MigrationID || result.Status.Activated.EventID == earlier.Status.Activated.EventID {
				t.Fatal("the same legacy input after a new divergence must get a distinct activation")
			}

			if err = source.Close(); err != nil {
				t.Fatal(err)
			}
			segmentPattern := fmt.Sprintf("%020d-%020d-*.json", result.PreparedBatch.Sequence, result.ActivationBatch.Sequence)
			segments, err := filepath.Glob(filepath.Join(sourceRoot, "writers", testWriterA, "segments", segmentPattern))
			if err != nil || len(segments) != 1 {
				t.Fatalf("the preparation and activation must share one segment: %v (%v)", segments, err)
			}
			encoded, err := os.ReadFile(segments[0])
			wantMultipart := tc.segmentLimit != 0
			if err != nil || bytes.Contains(encoded, []byte(`"migrationSegmentVersion"`)) != wantMultipart {
				t.Fatalf("unexpected migration segment format, want multipart=%t (%v)", wantMultipart, err)
			}
			receiverRoot := filepath.Join(t.TempDir(), "v2")
			copyMigrationWriter(t, receiverRoot, sourceRoot, testWriterA)
			receiver, err := OpenStore(ctx, receiverRoot, filepath.Join(t.TempDir(), "receiver.db"), "device-b",
				&JournalOptions{WriterID: testWriterB})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = receiver.Close() })
			retried, err := receiver.ActivateLegacyMigration(ctx, legacyRoot, plan)
			if err != nil || retried.Status.State != MigrationStateActive ||
				retried.PreparedBatch.BatchID != result.PreparedBatch.BatchID ||
				retried.ActivationBatch.BatchID != result.ActivationBatch.BatchID {
				t.Fatalf("retry after sync did not reuse the committed migration: %v", err)
			}

			cards, err := receiver.Projection().LegacyQuickCards(ctx, "replay")
			if err != nil || len(cards) != 1 || cards[0].ReviewState.Reps != 3 ||
				cards[0].ReviewState.Due != replayReview+86400000 {
				t.Fatalf("the original card or its schedule changed: %+v (%v)", cards, err)
			}
			var reviews int
			if err = receiver.projection.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM review_events").Scan(&reviews); err != nil || reviews != 1 {
				t.Fatalf("the original review was lost or duplicated: count=%d err=%v", reviews, err)
			}
		})
	}
}

func TestEmptyWorkspaceCanActivateV2WithBuiltinCompatibilityEntities(t *testing.T) {
	ctx := context.Background()
	legacyRoot := filepath.Join(t.TempDir(), "missing-riff")
	weights := fsrs.DefaultWeights()
	plan, err := PrepareLegacyMigration(ctx, legacyRoot, LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: append([]float64(nil), weights[:]...),
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		EmptyDeckID: "builtin-empty", EmptyDeckName: "Built-in Deck",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if plan.Report.LegacyDecks != 0 || plan.Report.ReviewSets != 1 || len(plan.InputFiles) != 0 {
		t.Fatalf("unexpected empty-workspace migration report: %+v", plan.Report)
	}
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	activation, err := store.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil {
		t.Fatal(err)
	}
	if activation.Status.State != MigrationStateActive {
		t.Fatalf("empty workspace did not activate v2: %+v", activation.Status)
	}
	sets, err := store.Projection().LegacyReviewSets(ctx)
	if err != nil || len(sets) != 1 || sets[0].DeckID != "builtin-empty" || sets[0].Size != 0 {
		t.Fatalf("empty workspace lacks its built-in compatibility review set: sets=%+v err=%v", sets, err)
	}
	for _, entityType := range []EntityType{EntityCardSchema, EntityCardTemplate, EntitySchedulerPreset} {
		page, pageErr := store.Projection().ListEntities(ctx, entityType, EntityListOptions{Limit: 10})
		if pageErr != nil || page.Total != 1 {
			t.Fatalf("empty workspace lacks built-in entity [%s]: page=%+v err=%v", entityType, page, pageErr)
		}
	}
}

func TestLegacyMigrationQuarantinesInvalidRecordsAndImportsRepairs(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	cardsPath := filepath.Join(root, "deck.cards")
	logPath := filepath.Join(root, "logs", "202608.msgpack")
	valid := legacyFSRSCard("valid", "active-block", 1785900000000, 3)
	invalid := legacyFSRSCard("invalid", "private-block", 1785900000000, 1)
	invalid.C.State = 99
	cards := map[string]*riff.FSRSCard{"invalid": invalid, "valid": valid}
	logs := []*riff.Log{
		{ID: "invalid-card-log", CardID: "invalid", Rating: riff.Good, State: riff.Review, Reviewed: 1785900000},
		{ID: "bad-rating", CardID: "bad-history", Rating: 99, State: riff.Review, Reviewed: 1785900001},
		{ID: "valid-log", CardID: "valid", Rating: riff.Good, State: riff.Review, Reviewed: 1785900002},
		{ID: "removed", CardID: "old", Rating: riff.Easy, State: riff.Review, Reviewed: 1785900003},
	}
	writeMsgpack(t, cardsPath, cards)
	writeMsgpack(t, logPath, logs)
	options := preparingMigrationTestOptions()
	plan := prepareIncrementalMigration(t, ctx, root, options)
	report := plan.Report
	if !report.Complete || report.InvalidCards != 1 || report.UnmappedLogs != 2 || report.MigratedCards != 1 ||
		report.ReviewEvents != 2 || report.ArchivedCards != 1 || len(plan.QuarantineSamples) != 3 {
		t.Fatalf("unexpected report: %+v, %v", report, plan.QuarantineSamples)
	}
	samples := strings.Join(plan.QuarantineSamples, ",")
	if !strings.Contains(samples, "unsupported card state") || !strings.Contains(samples, "unsupported review rating") ||
		strings.Contains(samples, "private-block") || strings.Contains(samples, "bad-history") {
		t.Fatalf("unexpected diagnostics: %s", samples)
	}
	candidate := string(mustCanonicalJSON(t, plan.Changes))
	for _, excluded := range []string{"private-block", "invalid", "bad-history", "unsupported review rating"} {
		if strings.Contains(candidate, excluded) {
			t.Fatalf("quarantined metadata reached the migration records: %s", excluded)
		}
	}
	again := prepareIncrementalMigration(t, ctx, root, options)
	if again.MigrationID != plan.MigrationID || again.RecordDigest != plan.RecordDigest {
		t.Fatal("same inputs produced different migration records")
	}
	v2 := filepath.Join(t.TempDir(), "v2")
	store := openIncrementalMigrationStore(t, ctx, v2, filepath.Join(t.TempDir(), "source.db"), testWriterA)
	first := activateIncrementalMigration(t, ctx, store, root, plan)
	retry := activateIncrementalMigration(t, ctx, store, root, again)
	if first.ActivationBatch.BatchID != retry.ActivationBatch.BatchID {
		t.Fatal("retry duplicated activation")
	}
	if err := VerifyLegacyMigrationInputs(root, plan.InputFiles); err != nil {
		t.Fatal(err)
	}
	checkCounts := func(store *Store, cards, reviews int) {
		t.Helper()
		for table, expected := range map[string]int{"review_states": cards, "review_events": reviews} {
			var count int
			if err := store.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table).Scan(&count); err != nil || count != expected {
				t.Fatalf("%s = %d, expected %d: %v", table, count, expected, err)
			}
		}
	}
	checkCounts(store, 1, 2)
	invalid.C.State = fsrs.Review
	logs[1].Rating = riff.Hard
	writeMsgpack(t, cardsPath, cards)
	writeMsgpack(t, logPath, logs)
	checkIncrementalMigrationDivergence(t, ctx, store, root)
	if _, err := store.ActivateLegacyMigration(ctx, root, plan); err == nil {
		t.Fatal("stale quarantine preview was accepted")
	}
	repaired := prepareIncrementalMigration(t, ctx, root, options)
	if !repaired.Report.Complete || repaired.Report.InvalidCards+repaired.Report.UnmappedLogs != 0 {
		t.Fatalf("repaired records still quarantined: %+v", repaired.Report)
	}
	activateIncrementalMigration(t, ctx, store, root, repaired)
	checkCounts(store, 2, 4)
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	peer := openIncrementalMigrationStore(t, ctx, v2, filepath.Join(t.TempDir(), "peer.db"), testWriterB)
	checkCounts(peer, 2, 4)
}

func TestLegacyMigrationOnlyInvalidRecords(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	badState := legacyFSRSCard("bad", "block", 1785900000000, 1)
	badState.C.Stability = -1
	writeMsgpack(t, filepath.Join(root, "deck.cards"), map[string]*riff.FSRSCard{"missing": nil, "bad": badState})
	writeMsgpack(t, filepath.Join(root, "logs", "invalid.msgpack"), []*riff.Log{nil, {}, {CardID: "old", Rating: riff.Good, State: 99}})
	plan := prepareIncrementalMigration(t, ctx, root, preparingMigrationTestOptions())
	if !plan.Report.Complete || plan.Report.InvalidCards != 2 || plan.Report.UnmappedLogs != 3 ||
		plan.Report.ReviewEvents+plan.Report.ArchivedCards+plan.Report.MigratedCards != 0 {
		t.Fatalf("unexpected report: %+v", plan.Report)
	}
	store := openIncrementalMigrationStore(t, ctx, filepath.Join(t.TempDir(), "v2"), filepath.Join(t.TempDir(), "index.db"), testWriterA)
	activateIncrementalMigration(t, ctx, store, root, plan)
	if err := VerifyLegacyMigrationInputs(root, plan.InputFiles); err != nil {
		t.Fatal(err)
	}
}
