// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/open-spaced-repetition/go-fsrs/v3"
	"github.com/siyuan-note/riff"
	"github.com/vmihailenco/msgpack/v5"
)

func TestQueryASTValidatesFieldsComparatorsAndComplexity(t *testing.T) {
	query := QueryAST{
		Version: QueryVersion,
		Root: QueryExpression{
			Operator: QueryAnd,
			Children: []QueryExpression{
				{Operator: QueryPredicate, Field: "due", Comparator: QueryLessOrEqual, Value: json.RawMessage(`1786431600000`)},
				{Operator: QueryPredicate, Field: "tagID", Comparator: QueryDescendantOf, Value: json.RawMessage(`"tag-1"`)},
			},
		},
	}
	data, err := CanonicalJSON(query)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ParseQueryAST(data)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Version != QueryVersion || parsed.Root.Operator != QueryAnd {
		t.Fatalf("unexpected parsed query: %+v", parsed)
	}

	query.Root.Children[0].Field = "unknown"
	if err = query.Validate(); err == nil || !strings.Contains(err.Error(), "unsupported flashcard query field") {
		t.Fatalf("expected unsupported field error, got %v", err)
	}
	query.Root.Children[0].Field = "due"
	query.Root.Children[0].Comparator = QueryContains
	if err = query.Validate(); err == nil || !strings.Contains(err.Error(), "unsupported comparator") {
		t.Fatalf("expected unsupported comparator error, got %v", err)
	}
}

func TestEntityAndReviewEventValidationRejectsIncompleteAuthorityRecords(t *testing.T) {
	revision := EntityRevision{
		EntityType: EntityCardSource,
		EntityID:   "source-1",
		RevisionID: "revision-1",
		UpdatedAt:  1,
		Payload:    json.RawMessage(`{"id":"source-1"}`),
	}
	if err := revision.Validate(); err == nil || !strings.Contains(err.Error(), "identity is incomplete") {
		t.Fatalf("expected incomplete card source to be rejected, got %v", err)
	}

	payload := ReviewEventPayload{
		CardID:     "card-1",
		SourceID:   "source-1",
		Kind:       "review",
		Rating:     ReviewGood,
		ReviewedAt: 1,
		ReviewMode: "normal",
	}
	if _, err := NewReviewEvent("operation-1", payload); err == nil ||
		!strings.Contains(err.Error(), "lacks scheduler state") {
		t.Fatalf("expected incomplete review event to be rejected, got %v", err)
	}
}

func TestOperationDerivedIdentitiesAreStable(t *testing.T) {
	card := testCard("card-1", "source-1", "template-1", "forward", 100)
	first, err := NewOperationEntityRevision("operation-1", EntityCard, card.ID, nil, 100, false, card)
	if err != nil {
		t.Fatal(err)
	}
	second, err := NewOperationEntityRevision("operation-1", EntityCard, card.ID, nil, 100, false, card)
	if err != nil {
		t.Fatal(err)
	}
	if first.RevisionID != second.RevisionID || first.RevisionID != OperationRevisionID("operation-1", EntityCard, card.ID) {
		t.Fatal("operation-derived revision identity is not stable")
	}

	state := testReviewState("card-1", "state-before", 100)
	eventPayload := testReviewEventPayload(state.ReviewStateSnapshot, state.ReviewStateSnapshot, 100)
	eventA, err := NewReviewEvent("operation-2", eventPayload)
	if err != nil {
		t.Fatal(err)
	}
	eventB, err := NewReviewEvent("operation-2", eventPayload)
	if err != nil {
		t.Fatal(err)
	}
	if eventA.EventID != eventB.EventID || eventA.EventID != ReviewEventID("operation-2", "card-1") {
		t.Fatal("operation-derived review event identity is not stable")
	}
}

func TestBusinessProjectionAndReviewHistoryRebuildFromAuthority(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	journalRoot := filepath.Join(workspace, "data", "storage", "riff", "v2")
	projectionPath := filepath.Join(workspace, "temp", "flashcards.db")
	store, err := OpenStore(ctx, journalRoot, projectionPath, "device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	card := testCard("card-1", "source-1", "template-1", "forward", 100)
	cardRevision, err := NewOperationEntityRevision("operation-review", EntityCard, card.ID, nil, 100, false, card)
	if err != nil {
		t.Fatal(err)
	}
	stateRevisionID := OperationRevisionID("operation-review", EntityReviewState, card.ID)
	before := testReviewState(card.ID, "state-before", 90)
	after := testReviewState(card.ID, stateRevisionID, 200)
	stateRevision, err := NewOperationEntityRevision("operation-review", EntityReviewState, card.ID, nil, 100, false, after)
	if err != nil {
		t.Fatal(err)
	}
	eventPayload := testReviewEventPayload(before.ReviewStateSnapshot, after.ReviewStateSnapshot, 100)
	event, err := NewReviewEvent("operation-review", eventPayload)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "operation-review", []Change{
		{Kind: RecordEntityRevision, Revision: &cardRevision},
		{Kind: RecordEntityRevision, Revision: &stateRevision},
		{Kind: RecordEvent, Event: &event},
	}); err != nil {
		t.Fatal(err)
	}
	assertBusinessProjection(t, ctx, store.Projection(), card.ID, stateRevisionID, event.EventID)
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}

	if err = os.RemoveAll(filepath.Dir(projectionPath)); err != nil {
		t.Fatal(err)
	}
	rebuilt, err := OpenStore(ctx, journalRoot, projectionPath, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	defer rebuilt.Close()
	assertBusinessProjection(t, ctx, rebuilt.Projection(), card.ID, stateRevisionID, event.EventID)
}

func TestCardVariantUniquenessIsRejectedBeforeJournalWrite(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	first := testCard("card-1", "source-1", "template-1", "forward", 100)
	firstRevision, err := NewOperationEntityRevision("operation-1", EntityCard, first.ID, nil, 100, false, first)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "operation-1", []Change{{Kind: RecordEntityRevision, Revision: &firstRevision}}); err != nil {
		t.Fatal(err)
	}
	duplicate := testCard("card-2", "source-1", "template-1", "forward", 101)
	duplicateRevision, err := NewOperationEntityRevision("operation-2", EntityCard, duplicate.ID, nil, 101, false,
		duplicate)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "operation-2", []Change{{Kind: RecordEntityRevision, Revision: &duplicateRevision}}); err == nil || !strings.Contains(err.Error(), "UNIQUE constraint failed") {
		t.Fatalf("expected duplicate card variant to be rejected, got %v", err)
	}
	if len(store.journal.Batches()) != 1 {
		t.Fatal("invalid card variant reached the authority journal")
	}
}

func TestProjectionSchemaDamageTriggersAuthorityRebuild(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	root := filepath.Join(workspace, "v2")
	path := filepath.Join(workspace, "temp", "flashcards.db")
	store, err := OpenStore(ctx, root, path, "device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	card := testCard("card-1", "source-1", "template-1", "forward", 100)
	revision, err := NewOperationEntityRevision("operation-1", EntityCard, card.ID, nil, 100, false, card)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "operation-1", []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
		t.Fatal(err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("DROP TABLE cards"); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	if !ProjectionNeedsRebuild(path) {
		t.Fatal("projection with a missing business table was considered healthy")
	}
	rebuilt, err := OpenStore(ctx, root, path, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	defer rebuilt.Close()
	var count int
	if err = rebuilt.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM cards WHERE id = ?", card.ID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("card was not restored after schema rebuild: count=%d err=%v", count, err)
	}
}

func TestStoreRefreshImportsGrowingSyncedWriterSegment(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	root := filepath.Join(workspace, "v2")
	store, err := OpenStore(ctx, root, filepath.Join(workspace, "temp", "flashcards.db"), "device-a",
		&JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	remote, err := OpenJournal(root, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	for index, cardID := range []string{"card-1", "card-2"} {
		operationID := "remote-operation-" + cardID
		card := testCard(cardID, "source-1", "template-1", cardID, int64(index+1))
		revision, revisionErr := NewOperationEntityRevision(operationID, EntityCard, card.ID, nil,
			int64(index+1), false, card)
		if revisionErr != nil {
			t.Fatal(revisionErr)
		}
		if _, _, err = remote.Append(operationID, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
		if err = store.Refresh(ctx); err != nil {
			t.Fatal(err)
		}
		var count int
		if err = store.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM cards").Scan(&count); err != nil ||
			count != index+1 {
			t.Fatalf("unexpected refreshed card count: count=%d err=%v", count, err)
		}
	}
	if err = remote.Close(); err != nil {
		t.Fatal(err)
	}
	if err = store.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	if watermark, watermarkErr := store.Projection().HighWatermark(ctx, testWriterB); watermarkErr != nil || watermark != 2 {
		t.Fatalf("unexpected remote writer watermark: watermark=%d err=%v", watermark, watermarkErr)
	}
}

func TestSnapshotFallsBackAndReplaysAllAuthorityBatches(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	root := filepath.Join(workspace, "v2")
	projectionPath := filepath.Join(workspace, "temp", "flashcards.db")
	now := time.UnixMilli(1786431600000)
	store, err := OpenStore(ctx, root, projectionPath, "device-a", &JournalOptions{
		WriterID: testWriterA,
		Now:      func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	for index, cardID := range []string{"card-1", "card-2"} {
		operationID := "operation-" + cardID
		card := testCard(cardID, "source-1", "template-1", cardID, int64(index+1))
		revision, revisionErr := NewOperationEntityRevision(operationID, EntityCard, card.ID, nil,
			int64(index+1), false, card)
		if revisionErr != nil {
			t.Fatal(revisionErr)
		}
		if _, err = store.Apply(ctx, operationID, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
		if index == 0 {
			if err = store.Projection().ReplaceBlockMetadataAndSourceAvailability(ctx, []BlockMetadata{{
				BlockID: "block-1", NotebookID: "notebook-1", RootID: "root-1", Path: "/root-1.sy",
			}}, map[string]bool{"source-1": false}); err != nil {
				t.Fatal(err)
			}
			var snapshot SnapshotInfo
			if snapshot, err = store.CreateSnapshot(ctx); err != nil {
				t.Fatal(err)
			}
			assertDisposableSnapshotTablesEmpty(t, snapshot.Path)
			var liveMetadata int
			if err = store.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM block_metadata").
				Scan(&liveMetadata); err != nil || liveMetadata != 1 {
				t.Fatalf("snapshot cleanup changed live disposable metadata: count=%d err=%v", liveMetadata, err)
			}
		}
	}
	newest, err := store.CreateSnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	assertDisposableSnapshotTablesEmpty(t, newest.Path)
	best, found, err := BestSnapshot(SnapshotRoot(root))
	if err != nil || !found || best.BatchCount != 2 || best.Path != newest.Path {
		t.Fatalf("unexpected best snapshot: found=%v snapshot=%+v err=%v", found, best, err)
	}
	if err = os.WriteFile(newest.Path, []byte("corrupt snapshot"), 0600); err != nil {
		t.Fatal(err)
	}
	best, found, err = BestSnapshot(SnapshotRoot(root))
	if err != nil || !found || best.BatchCount != 1 {
		t.Fatalf("older snapshot was not selected after corruption: found=%v snapshot=%+v err=%v", found, best, err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.RemoveAll(filepath.Dir(projectionPath)); err != nil {
		t.Fatal(err)
	}
	rebuilt, err := OpenStore(ctx, root, projectionPath, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	defer rebuilt.Close()
	var count int
	if err = rebuilt.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM cards").Scan(&count); err != nil || count != 2 {
		t.Fatalf("authority batches were not replayed after snapshot restore: count=%d err=%v", count, err)
	}
}

func TestSnapshotIsCreatedOnlyAfterConfiguredBatchDelta(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"),
		filepath.Join(workspace, "temp", "flashcards.db"), "device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, created, createErr := store.CreateSnapshotIfNeeded(ctx, 2); createErr != nil || !created {
		t.Fatalf("initial snapshot was not created: created=%v err=%v", created, createErr)
	}
	if _, created, createErr := store.CreateSnapshotIfNeeded(ctx, 2); createErr != nil || created {
		t.Fatalf("unchanged projection created another snapshot: created=%v err=%v", created, createErr)
	}
	for index := 1; index <= 2; index++ {
		event := fixedEvent("test", fmt.Sprintf("snapshot-delta-event-%d", index), "card-1", int64(index), `{}`)
		if _, err = store.Apply(ctx, fmt.Sprintf("snapshot-delta-operation-%d", index),
			[]Change{{Kind: RecordEvent, Event: &event}}); err != nil {
			t.Fatal(err)
		}
		_, created, createErr := store.CreateSnapshotIfNeeded(ctx, 2)
		if createErr != nil || created != (index == 2) {
			t.Fatalf("unexpected snapshot decision at delta %d: created=%v err=%v", index, created, createErr)
		}
	}
}

func TestSnapshotDoesNotReplaceUnavailableAuthorityBatches(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	root := filepath.Join(workspace, "v2")
	projectionPath := filepath.Join(workspace, "temp", "flashcards.db")
	store, err := OpenStore(ctx, root, projectionPath, "device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	event := fixedEvent("test", "snapshot-ahead-event", "card-1", 100, `{}`)
	if _, err = store.Apply(ctx, "snapshot-ahead-operation", []Change{{Kind: RecordEvent, Event: &event}}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.CreateSnapshot(ctx); err != nil {
		t.Fatal(err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.RemoveAll(filepath.Dir(projectionPath)); err != nil {
		t.Fatal(err)
	}

	if err = RebuildProjectionWithSnapshots(ctx, projectionPath, nil, SnapshotRoot(root)); err != nil {
		t.Fatal(err)
	}
	projection, err := OpenProjection(projectionPath)
	if err != nil {
		t.Fatal(err)
	}
	defer projection.Close()
	assertProjectionCounts(t, ctx, projection, 0, 0, 0)
}

func assertDisposableSnapshotTablesEmpty(t *testing.T, path string) {
	t.Helper()
	db, err := sql.Open("sqlite3", path+"?mode=ro&_busy_timeout=1000")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tables := []string{"block_metadata", "block_search_content", "source_availability"}
	if flashcardFTSAvailable {
		tables = append(tables, "block_search_fts")
	}
	for _, table := range tables {
		var count int
		if err = db.QueryRow("SELECT COUNT(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("disposable snapshot table [%s] is not empty: count=%d err=%v", table, count, err)
		}
	}
}

func TestLegacyMigrationIsDeterministicMergesDuplicatesAndExcludesEncryptedCards(t *testing.T) {
	ctx := context.Background()
	legacyRoot := t.TempDir()
	olderReview := int64(1786000000000)
	newerReview := int64(1786100000000)
	deckA := riff.Deck{ID: "deck-a", Name: "Deck A", Algo: riff.AlgoFSRS, Created: 1785000000000,
		Updated: 1786200000000}
	deckB := riff.Deck{ID: "deck-b", Name: "Deck B", Algo: riff.AlgoFSRS, Created: 1785100000000,
		Updated: 1786300000000}
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-a.deck"), deckA)
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-b.deck"), deckB)
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-a.cards"), map[string]*riff.FSRSCard{
		"legacy-a": legacyFSRSCard("legacy-a", "block-shared", olderReview, 2),
		"legacy-e": legacyFSRSCard("legacy-e", "block-encrypted", olderReview, 1),
		"legacy-o": legacyFSRSCard("legacy-o", "block-orphaned", olderReview, 1),
	})
	writeMsgpack(t, filepath.Join(legacyRoot, "deck-b.cards"), map[string]*riff.FSRSCard{
		"legacy-b": legacyFSRSCard("legacy-b", "block-shared", newerReview, 5),
	})
	writeMsgpack(t, filepath.Join(legacyRoot, "logs", "202608.msgpack"), []*riff.Log{
		{ID: "log-a", CardID: "legacy-a", Rating: riff.Good, ScheduledDays: 3, ElapsedDays: 2,
			Reviewed: olderReview / 1000, State: riff.Review},
		{ID: "log-b", CardID: "legacy-b", Rating: riff.Easy, ScheduledDays: 5, ElapsedDays: 3,
			Reviewed: newerReview / 1000, State: riff.Review},
		{ID: "log-e", CardID: "legacy-e", Rating: riff.Hard, ScheduledDays: 1, ElapsedDays: 1,
			Reviewed: newerReview / 1000, State: riff.Learning},
		{ID: "log-deleted", CardID: "legacy-deleted", Rating: riff.Good, ScheduledDays: 8, ElapsedDays: 4,
			Reviewed: newerReview / 1000, State: riff.Review},
	})
	weights := fsrs.DefaultWeights()
	options := LegacyMigrationOptions{
		RequestRetention: 0.9,
		MaximumInterval:  36500,
		Weights:          append([]float64(nil), weights[:]...),
		NewLimit:         20,
		ReviewLimit:      200,
		LeechThreshold:   8,
		LeechAction:      "tag",
		PresetName:       "Default",
		ResolveBlock: func(_ context.Context, blockID string) (LegacyBlockInfo, error) {
			switch blockID {
			case "block-encrypted":
				return LegacyBlockInfo{Exists: true, Encrypted: true}, nil
			case "block-orphaned":
				return LegacyBlockInfo{}, nil
			default:
				return LegacyBlockInfo{Exists: true}, nil
			}
		},
	}
	first, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	if err = first.Validate(); err != nil {
		t.Fatal(err)
	}
	if !first.Report.Complete || first.Report.LegacyDecks != 2 || first.Report.LegacyCards != 4 ||
		first.Report.MigratedSources != 2 || first.Report.MigratedCards != 2 || first.Report.MergedCards != 1 ||
		first.Report.ArchivedCards != 1 || first.Report.ReviewSets != 2 || first.Report.ReviewEvents != 3 ||
		first.Report.OrphanedSources != 1 ||
		first.Report.SkippedEncryptedCards != 1 || first.Report.SkippedEncryptedLogs != 1 {
		t.Fatalf("unexpected migration report: %+v", first.Report)
	}
	canonicalChanges, err := CanonicalJSON(first.Changes)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(canonicalChanges), "block-encrypted") || strings.Contains(string(canonicalChanges), "legacy-e") {
		t.Fatal("encrypted flashcard metadata reached migration authority records")
	}
	sharedCardID := GeneratedCardID(DeterministicID("legacy-card-source", "block-shared"), legacyQuickTemplateID,
		"legacy-quick")
	selectedLegacyCard := ""
	for _, change := range first.Changes {
		if change.Kind != RecordEntityRevision || change.Revision == nil {
			continue
		}
		switch change.Revision.EntityType {
		case EntityReviewState:
			if change.Revision.EntityID != sharedCardID {
				continue
			}
			var state ReviewState
			if err = decodeStrictJSON(change.Revision.Payload, &state); err != nil {
				t.Fatal(err)
			}
			if state.LastReview != newerReview || state.Reps != 5 {
				t.Fatalf("newest duplicate state was not selected: %+v", state)
			}
		case EntityLegacyCardAlias:
			var alias LegacyCardAlias
			if err = decodeStrictJSON(change.Revision.Payload, &alias); err != nil {
				t.Fatal(err)
			}
			if alias.CardID == sharedCardID && alias.Selected {
				selectedLegacyCard = alias.LegacyCardID
			}
		}
	}
	if selectedLegacyCard != "legacy-b" {
		t.Fatalf("unexpected selected legacy card [%s]", selectedLegacyCard)
	}

	deckPath := filepath.Join(legacyRoot, "deck-a.deck")
	changedTime := time.Now().Add(5 * time.Second)
	if err = os.Chtimes(deckPath, changedTime, changedTime); err != nil {
		t.Fatal(err)
	}
	second, err := PrepareLegacyMigration(ctx, legacyRoot, options)
	if err != nil {
		t.Fatal(err)
	}
	if first.MigrationID != second.MigrationID || first.RecordDigest != second.RecordDigest ||
		string(canonicalChanges) != string(mustCanonicalJSON(t, second.Changes)) {
		t.Fatal("migration identities changed when only local file modification time changed")
	}

	workspace := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(workspace, "v2"), filepath.Join(workspace, "temp", "flashcards.db"),
		"device-a", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err = store.Apply(ctx, first.OperationID, first.Changes); err != nil {
		t.Fatal(err)
	}
	for table, expected := range map[string]int{
		"cards":                  3,
		"review_states":          2,
		"review_events":          3,
		"review_sets":            2,
		"review_set_memberships": 3,
		"legacy_card_aliases":    6,
	} {
		var count int
		if err = store.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table).Scan(&count); err != nil ||
			count != expected {
			t.Fatalf("unexpected migrated table [%s] count: count=%d err=%v", table, count, err)
		}
	}
	historyCardID := DeterministicID("legacy-history-card", "legacy-deleted")
	var generationStatus string
	if err = store.Projection().db.QueryRowContext(ctx,
		"SELECT generation_status FROM cards WHERE id = ?", historyCardID).Scan(&generationStatus); err != nil ||
		generationStatus != string(GenerationDeleted) {
		t.Fatalf("deleted legacy card history was not archived: status=%s err=%v", generationStatus, err)
	}
	var historyEvents int
	if err = store.Projection().db.QueryRowContext(ctx,
		"SELECT COUNT(*) FROM review_events WHERE card_id = ?", historyCardID).Scan(&historyEvents); err != nil ||
		historyEvents != 1 {
		t.Fatalf("deleted legacy card review history was not preserved: count=%d err=%v", historyEvents, err)
	}
}

func testCard(id, sourceID, templateID, variantKey string, updatedAt int64) Card {
	return Card{
		ID:               id,
		SourceID:         sourceID,
		TemplateID:       templateID,
		VariantKey:       variantKey,
		GenerationStatus: GenerationActive,
		CreatedAt:        updatedAt,
		UpdatedAt:        updatedAt,
	}
}

func legacyFSRSCard(cardID, blockID string, lastReview int64, reps uint64) *riff.FSRSCard {
	return &riff.FSRSCard{
		BaseCard: &riff.BaseCard{CID: cardID, BID: blockID},
		C: &fsrs.Card{
			Due:           time.UnixMilli(lastReview + 86400000),
			Stability:     3,
			Difficulty:    5,
			ElapsedDays:   2,
			ScheduledDays: 3,
			Reps:          reps,
			Lapses:        1,
			State:         fsrs.Review,
			LastReview:    time.UnixMilli(lastReview),
		},
	}
}

func writeMsgpack(t *testing.T, path string, value any) {
	t.Helper()
	data, err := msgpack.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func mustCanonicalJSON(t *testing.T, value any) []byte {
	t.Helper()
	data, err := CanonicalJSON(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func testReviewState(cardID, stateRevisionID string, due int64) ReviewState {
	return ReviewState{
		CardID: cardID,
		ReviewStateSnapshot: ReviewStateSnapshot{
			State:           "review",
			Due:             due,
			LastReview:      due - 10,
			Stability:       3,
			Difficulty:      5,
			ElapsedDays:     1,
			ScheduledDays:   3,
			Reps:            2,
			StateRevisionID: stateRevisionID,
		},
	}
}

func testReviewEventPayload(before, after ReviewStateSnapshot, reviewedAt int64) ReviewEventPayload {
	duration := int64(1500)
	return ReviewEventPayload{
		CardID:              "card-1",
		SourceID:            "source-1",
		Kind:                "review",
		Rating:              ReviewGood,
		ReviewedAt:          reviewedAt,
		DurationMS:          &duration,
		BaseStateRevisionID: before.StateRevisionID,
		BeforeState:         &before,
		AfterState:          &after,
		SchedulerVersion:    "fsrs-6",
		PresetRevisionID:    "preset-revision-1",
		SchedulerInput:      json.RawMessage(`{"requestRetention":0.9}`),
		SessionID:           "session-1",
		ReviewSetID:         "review-set-1",
		ReviewMode:          "normal",
	}
}

func assertBusinessProjection(t *testing.T, ctx context.Context, projection *Projection, cardID, stateRevisionID,
	eventID string) {
	t.Helper()
	var cardCount int
	if err := projection.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM cards WHERE id = ?", cardID).Scan(&cardCount); err != nil || cardCount != 1 {
		t.Fatalf("unexpected projected card count: count=%d err=%v", cardCount, err)
	}
	var projectedStateRevisionID string
	if err := projection.db.QueryRowContext(ctx, "SELECT state_revision_id FROM review_states WHERE card_id = ?", cardID).
		Scan(&projectedStateRevisionID); err != nil || projectedStateRevisionID != stateRevisionID {
		t.Fatalf("unexpected projected state revision: id=%s err=%v", projectedStateRevisionID, err)
	}
	var projectedEventID string
	if err := projection.db.QueryRowContext(ctx, "SELECT event_id FROM review_events WHERE event_id = ?", eventID).
		Scan(&projectedEventID); err != nil || projectedEventID != eventID {
		t.Fatalf("unexpected projected review event: id=%s err=%v", projectedEventID, err)
	}
}

func TestSyncedMembershipSurvivesConcurrentDeckDeletion(t *testing.T) {
	ctx := context.Background()
	root := filepath.Join(t.TempDir(), "v2")
	open := func(writer string) *Store {
		t.Helper()
		store, err := OpenStore(ctx, root, filepath.Join(t.TempDir(), "flashcards.db"), writer, &JournalOptions{WriterID: writer})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = store.Close() })
		return store
	}
	local := open(testWriterA)
	setupLegacyCompatibilityBuiltins(t, ctx, local, 1)
	set, err := local.CreateLegacyReviewSet(ctx, "create-set", "deck", "Deck", 2, 20, 200)
	if err != nil {
		t.Fatal(err)
	}
	cards, err := local.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create-card", BlockIDs: []string{"block"}, CreatedAt: 3})
	if err != nil {
		t.Fatal(err)
	}
	remote := open(testWriterB)
	if _, err = local.DeleteReviewSet(ctx, "delete-set", set.ReviewSetID, "", 4); err != nil {
		t.Fatal(err)
	}
	if _, err = remote.SetReviewSetMemberships(ctx, SetReviewSetMembershipsRequest{
		OperationID: "include", ReviewSetID: set.ReviewSetID, CardIDs: cards.CardIDs, Mode: MembershipInclude, ChangedAt: 5,
	}); err != nil {
		t.Fatal(err)
	}
	if err = remote.Close(); err != nil {
		t.Fatal(err)
	}
	if err = local.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	for i, block := range []string{"after-sync", "after-rebuild"} {
		if i == 1 {
			if err = local.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
		}
		if _, err = local.ToggleQuickSources(ctx, QuickSourceRequest{OperationID: block,
			BlockIDs: []string{block}, CreatedAt: int64(6 + i)}); err != nil {
			t.Fatalf("%s: unrelated creation failed: %v", block, err)
		}
		if got, queryErr := local.Projection().LegacyQuickCards(ctx, "deck"); queryErr != nil || len(got) != 0 {
			t.Fatalf("deleted deck returned cards: %+v, %v", got, queryErr)
		}
	}
	payload := mustCanonicalJSON(t, ReviewSet{ID: set.ReviewSetID, Name: "Deck", LegacyDeckID: "deck", DefaultReviewMode: "normal"})
	if _, err = local.MutateEntities(ctx, "restore", []EntityMutation{{EntityType: EntityReviewSet,
		EntityID: set.ReviewSetID, Payload: payload, UpdatedAt: 8}}); err != nil {
		t.Fatal(err)
	}
	if got, queryErr := local.Projection().LegacyQuickCards(ctx, "deck"); queryErr != nil || len(got) != 1 || got[0].Card.ID != cards.CardIDs[0] {
		t.Fatalf("restored deck lost membership: %+v, %v", got, queryErr)
	}
	if _, err = local.MutateEntities(ctx, "invalid-delete", []EntityMutation{{EntityType: EntityReviewSet,
		EntityID: set.ReviewSetID, Deleted: true, UpdatedAt: 9}}); err == nil {
		t.Fatal("accepted a deletion leaving a dangling membership")
	}
}

func TestMembershipBeforeCardArrival(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 1)
	set, err := store.CreateLegacyReviewSet(ctx, "create-set", "deck", "Deck", 2, 20, 200)
	if err != nil {
		t.Fatal(err)
	}
	member := ReviewSetMembership{ID: "membership", CardID: LegacyQuickCardID("late"),
		ReviewSetID: set.ReviewSetID, Mode: MembershipInclude}
	mutation := EntityMutation{EntityType: EntityReviewSetMembership, EntityID: member.ID,
		Payload: mustCanonicalJSON(t, member), UpdatedAt: 3}
	if _, err = store.MutateEntities(ctx, "invalid-add", []EntityMutation{mutation}); err == nil {
		t.Fatal("accepted a new membership for a missing card")
	}
	// 模拟来自另一台设备的成员关系先于卡片到达。
	revision, err := NewOperationEntityRevision("synced", EntityReviewSetMembership, member.ID, nil, 3, false, member)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "synced", []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
		t.Fatal(err)
	}
	assertIncluded := func(want int) {
		t.Helper()
		summaries, queryErr := store.Projection().ReviewSetSummaries(ctx, []string{set.ReviewSetID}, 10)
		if queryErr != nil || len(summaries) != 1 || summaries[set.ReviewSetID].Included != want {
			t.Fatalf("want %d included cards, got %+v, %v", want, summaries, queryErr)
		}
	}
	assertIncluded(0)
	if _, err = store.MutateEntities(ctx, "invalid-edit", []EntityMutation{mutation}); err == nil {
		t.Fatal("accepted a write to an unresolved membership")
	}
	for i, block := range []string{"other", "late"} {
		if _, err = store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: block,
			BlockIDs: []string{block}, CreatedAt: int64(4 + i)}); err != nil {
			t.Fatal(err)
		}
	}
	assertIncluded(1)
	if _, err = store.MutateEntities(ctx, "invalid-delete", []EntityMutation{
		{EntityType: EntityCard, EntityID: member.CardID, Deleted: true, UpdatedAt: 6},
		{EntityType: EntityReviewState, EntityID: member.CardID, Deleted: true, UpdatedAt: 6},
	}); err == nil || !strings.Contains(err.Error(), "membership") {
		t.Fatalf("expected dangling membership error, got %v", err)
	}
}

func TestUnresolvedSourceDoesNotBlockReview(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 1)
	if _, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "cards",
		BlockIDs: []string{"ready", "pending"}, CreatedAt: 2}); err != nil {
		t.Fatal(err)
	}
	sourceID := LegacyQuickSourceID("pending")
	refs, err := store.Projection().CardSourceReferences(ctx, sourceID)
	if err != nil || len(refs) != 1 {
		t.Fatalf("missing primary reference: %+v, %v", refs, err)
	}
	ref := refs[0]
	revision, found, err := store.Projection().CurrentEntity(ctx, EntityCardSourceRef, ref.ID)
	if err != nil || !found {
		t.Fatal("missing reference revision", err)
	}
	if _, err = store.MutateEntities(ctx, "invalid-delete", []EntityMutation{{EntityType: EntityCardSourceRef,
		EntityID: ref.ID, Deleted: true, UpdatedAt: 3}}); err == nil {
		t.Fatal("allowed local deletion of a primary reference")
	}

	moved := ref
	moved.SourceID = LegacyQuickSourceID("ready")
	if _, err = store.MutateEntities(ctx, "invalid-transfer", []EntityMutation{{EntityType: EntityCardSourceRef,
		EntityID: ref.ID, Payload: mustCanonicalJSON(t, moved), UpdatedAt: 3}}); err == nil {
		t.Fatal("allowed moving a primary reference to a different source")
	}
	prior, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "prior", SessionID: "prior",
		CardIDs: []string{LegacyQuickCardID("pending")}, Now: 3, ReviewMode: "reinforcement", ReinforcementLimit: 1})
	if err != nil || len(prior.SessionCards) != 1 {
		t.Fatalf("failed to start prior session: %+v, %v", prior.SessionCards, err)
	}

	// 模拟同步后卡源的主引用暂时缺失，重建投影也不能补齐该引用。
	missing, err := NewOperationEntityRevision("sync", EntityCardSourceRef, ref.ID, []string{revision.RevisionID}, 3, true, struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "sync", []Change{{Kind: RecordEntityRevision, Revision: &missing}}); err != nil {
		t.Fatal(err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	queue, err := store.Projection().SessionQueue(ctx, "prior")
	if err != nil || len(queue) != 1 || queue[0].Card.GenerationStatus != GenerationOrphaned {
		t.Fatalf("existing session did not isolate incomplete card: %+v, %v", queue, err)
	}
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session",
		Now: 1000, NewLimit: 20, ReviewLimit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if len(session.SessionCards) != 1 || session.SessionCards[0].CardID != LegacyQuickCardID("ready") {
		t.Fatalf("expected only the complete card, got %+v", session.SessionCards)
	}
	result, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review", SessionID: "session",
		CardID: LegacyQuickCardID("ready"), Rating: ReviewGood, ReviewedAt: 2000, ReviewMode: "normal"})
	if err != nil || result.AfterState == nil || result.AfterState.Reps != 1 {
		t.Fatalf("review of unrelated card failed: %+v, %v", result, err)
	}
	if _, err = store.MutateEntities(ctx, "restore", []EntityMutation{{EntityType: EntityCardSourceRef, EntityID: ref.ID,
		Payload: mustCanonicalJSON(t, ref), UpdatedAt: 3000}}); err != nil {
		t.Fatal(err)
	}
	cards, err := store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: 4000, ForStudy: true})
	if err != nil || len(cards) != 2 {
		t.Fatalf("restored source did not return to study: %+v, %v", cards, err)
	}
}

func TestSourceBeforeSchemaArrival(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	source := testGenerationSource("pending", "late-schema", "qa", json.RawMessage(`{}`))
	applyGenerationEntities(t, ctx, store, "sync-source", 100, source)
	setupLegacyCompatibilityBuiltins(t, ctx, store, 101)
	projection := store.Projection()
	if _, deps, err := projection.BlockMetadataInputs(ctx); err != nil || len(deps) != 0 {
		t.Fatalf("incomplete source included in block reconciliation: %+v, %v", deps, err)
	}
	if _, err := store.MutateEntities(ctx, "invalid-edit", []EntityMutation{{EntityType: EntityCardSource,
		EntityID: source.ID, Payload: mustCanonicalJSON(t, source), UpdatedAt: 102}}); err == nil {
		t.Fatal("accepted an edit with a missing schema")
	}
	applyGenerationEntities(t, ctx, store, "sync-schema", 103, testGenerationSchema(source.SchemaID, nil))
	if _, deps, err := projection.BlockMetadataInputs(ctx); err != nil || len(deps) != 1 || deps[0].SourceID != source.ID {
		t.Fatalf("schema arrival did not restore source dependencies: %+v, %v", deps, err)
	}
	if _, err := store.MutateEntities(ctx, "delete-schema", []EntityMutation{{EntityType: EntityCardSchema,
		EntityID: source.SchemaID, Deleted: true, UpdatedAt: 104}}); err == nil {
		t.Fatal("allowed local deletion of a schema in use")
	}
}

func TestUnresolvedGeneratedCardDoesNotBlockReview(t *testing.T) {
	for _, problem := range []string{"source", "template", "schema"} {
		t.Run(problem, func(t *testing.T) {
			ctx := context.Background()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			setupLegacyCompatibilityBuiltins(t, ctx, store, 1)
			if _, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "cards",
				BlockIDs: []string{"ready", "pending"}, CreatedAt: 2}); err != nil {
				t.Fatal(err)
			}
			ready, pending := LegacyQuickCardID("ready"), LegacyQuickCardID("pending")
			prior, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "prior", SessionID: "prior",
				CardIDs: []string{pending}, Now: 3, ReviewMode: "reinforcement", ReinforcementLimit: 1})
			if err != nil || len(prior.SessionCards) != 1 {
				t.Fatalf("initial session: %+v, %v", prior.SessionCards, err)
			}
			revision, found, err := store.Projection().CurrentEntity(ctx, EntityCard, pending)
			if err != nil || !found {
				t.Fatal("missing card", err)
			}
			var card Card
			if err = decodeStrictJSON(revision.Payload, &card); err != nil {
				t.Fatal(err)
			}
			switch problem {
			case "source":
				card.SourceID = "missing"
			case "template":
				card.TemplateID = "missing"
			case "schema":
				applyGenerationEntities(t, ctx, store, "other", 4, testGenerationSchema("other", []string{"wrong"}),
					testGenerationTemplate("wrong", "other", GenerationStatic, "forward", true))
				card.TemplateID = "wrong"
			}
			broken, err := NewOperationEntityRevision("sync", EntityCard, pending, []string{revision.RevisionID}, 5, false, card)
			if err != nil {
				t.Fatal(err)
			}
			changes := []Change{{Kind: RecordEntityRevision, Revision: &broken}}
			if err = store.Projection().ValidateBusinessChanges(ctx, changes); err == nil || !strings.Contains(err.Error(), "generated card source or template") {
				t.Fatalf("invalid local change: %v", err)
			}
			if _, err = store.Apply(ctx, "sync", changes); err != nil {
				t.Fatal(err)
			}
			if err = store.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
			if problem != "source" {
				// 模拟刷新块元数据时同时发现多个块暂时不可用，再恢复其中的正常卡源。
				for _, available := range []bool{false, true} {
					deps, depErr := store.Projection().SourceBlockDependencies(ctx)
					if depErr != nil {
						t.Fatal(depErr)
					}
					if err = store.ReconcileSourceAvailability(ctx, deps, map[string]bool{LegacyQuickSourceID("ready"): available}); err != nil {
						t.Fatal(err)
					}
				}
			}
			queue, err := store.Projection().SessionQueue(ctx, "prior")
			if err != nil || len(queue) != 1 || queue[0].Card.GenerationStatus != GenerationOrphaned {
				t.Errorf("incomplete card in existing queue: %+v, %v", queue, err)
			}
			session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session",
				Now: 1000, NewLimit: 20, ReviewLimit: 20})
			if err != nil || len(session.SessionCards) != 1 || session.SessionCards[0].CardID != ready {
				t.Fatalf("global review: %+v, %v", session.SessionCards, err)
			}
			result, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review", SessionID: "session",
				CardID: ready, Rating: ReviewGood, ReviewedAt: 2000, ReviewMode: "normal"})
			if err != nil || result.AfterState == nil || result.AfterState.Reps != 1 {
				t.Fatalf("review of unrelated card failed: %+v, %v", result, err)
			}
			if _, err = store.MutateEntities(ctx, "restore", []EntityMutation{{EntityType: EntityCard, EntityID: pending,
				Payload: revision.Payload, UpdatedAt: 3000}}); err != nil {
				t.Fatal(err)
			}
			cards, err := store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: 4000, ForStudy: true})
			if err != nil || len(cards) != 2 {
				t.Fatalf("restored card missing: %+v, %v", cards, err)
			}
		})
	}
}

func TestIncompleteSyncedSessionDoesNotBlockReview(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 1)
	ready := LegacyQuickCardID("ready")
	if _, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "setup", BlockIDs: []string{"ready"}, CreatedAt: 2}); err != nil {
		t.Fatal(err)
	}
	// 旧会话可能先于卡包、卡片到达，队列项也可能先于会话到达。本地写入仍必须检查这些引用。
	session := StudySession{ID: "prior", ReviewSetID: "late-set", ReviewMode: "normal",
		Status: "active", Seed: "seed", SelectionDigest: "digest", StartedAt: 3}
	queued := SessionCard{ID: "queued", SessionID: session.ID, CardID: "late-card", Status: "queued"}
	early := SessionCard{ID: "early", SessionID: "late-session", CardID: ready, Status: "queued"}
	for _, item := range []struct {
		kind    EntityType
		id      string
		payload any
		want    string
	}{
		{EntityStudySession, session.ID, session, "study session review set"},
		{EntitySessionCard, queued.ID, queued, "study session card"},
		{EntitySessionCard, early.ID, early, "study session card"},
	} {
		revision, err := NewOperationEntityRevision(item.id, item.kind, item.id, nil, 3, false, item.payload)
		if err != nil {
			t.Fatal(err)
		}
		changes := []Change{{Kind: RecordEntityRevision, Revision: &revision}}
		if err = store.projection.ValidateBusinessChanges(ctx, changes); err == nil || !strings.Contains(err.Error(), item.want) {
			t.Fatalf("local write %s: %v", item.id, err)
		}
		if _, err = store.Apply(ctx, item.id, changes); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	result, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "fresh",
		Now: 1000, NewLimit: 20, ReviewLimit: 20})
	if err != nil || len(result.SessionCards) != 1 || result.SessionCards[0].CardID != ready {
		t.Fatalf("global review: %+v %v", result.SessionCards, err)
	}
	if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "rate", SessionID: result.Session.ID,
		CardID: ready, Rating: ReviewGood, ReviewedAt: 2000, ReviewMode: "normal"}); err != nil {
		t.Fatal(err)
	}
	if prior, found, err := store.projection.CurrentEntity(ctx, EntityStudySession, session.ID); err != nil || !found || prior.Deleted ||
		prior.RevisionID != OperationRevisionID(session.ID, EntityStudySession, session.ID) {
		t.Fatalf("prior session changed: %+v %v", prior, err)
	}
	// 卡包补齐后，删除任一被引用的实体都不能留下新的悬空引用。
	set := ReviewSet{ID: session.ReviewSetID, Name: "Late", DefaultReviewMode: "normal"}
	if _, err = store.MutateEntities(ctx, "restore-set", []EntityMutation{{
		EntityType: EntityReviewSet, EntityID: set.ID, UpdatedAt: 2001, Payload: mustRawJSON(t, set),
	}}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.MutateEntities(ctx, "delete-set", []EntityMutation{
		{EntityType: EntityReviewSet, EntityID: set.ID, Deleted: true, UpdatedAt: 2002},
	}); err == nil || !strings.Contains(err.Error(), "study session review set") {
		t.Fatalf("active session lost its deck: %v", err)
	}
	if _, err = store.MutateEntities(ctx, "delete-session", []EntityMutation{
		{EntityType: EntityStudySession, EntityID: result.Session.ID, Deleted: true, UpdatedAt: 2002},
	}); err == nil || !strings.Contains(err.Error(), "study session card") {
		t.Fatalf("queue lost its session: %v", err)
	}
	if _, err = store.MutateEntities(ctx, "delete-card", []EntityMutation{
		{EntityType: EntityCard, EntityID: ready, Deleted: true, UpdatedAt: 2002},
		{EntityType: EntityReviewState, EntityID: ready, Deleted: true, UpdatedAt: 2002},
	}); err == nil || !strings.Contains(err.Error(), "study session card") {
		t.Fatalf("queue lost its card: %v", err)
	}
}

func TestMissingReviewStateDoesNotBlockReview(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 1)
	if _, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "cards",
		BlockIDs: []string{"ready", "pending"}, CreatedAt: 2}); err != nil {
		t.Fatal(err)
	}
	ready, pending := LegacyQuickCardID("ready"), LegacyQuickCardID("pending")
	setReviewStateForTest(t, ctx, store, "prior-state", pending, 3, 100, 4)
	previous, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "prior", SessionID: "prior",
		CardIDs: []string{pending}, Now: 4, ReviewMode: "reinforcement", ReinforcementLimit: 1})
	if err != nil || len(previous.SessionCards) != 1 {
		t.Fatalf("initial session: %+v %v", previous.SessionCards, err)
	}
	state, found, err := store.projection.CurrentEntity(ctx, EntityReviewState, pending)
	if err != nil || !found {
		t.Fatal("missing initial state", err)
	}
	card, found, err := store.projection.CurrentEntity(ctx, EntityCard, pending)
	if err != nil || !found {
		t.Fatal("missing initial card", err)
	}
	removed, err := NewOperationEntityRevision("remove-card", EntityCard, pending, []string{card.RevisionID}, 5, true, struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	if err = store.projection.ValidateBusinessChanges(ctx, []Change{{Kind: RecordEntityRevision, Revision: &removed}}); err == nil || !strings.Contains(err.Error(), "card review state") {
		t.Fatalf("local card deletion left an orphaned state: %v", err)
	}
	missing, err := NewOperationEntityRevision("sync", EntityReviewState, pending, []string{state.RevisionID}, 5, true, struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	changes := []Change{{Kind: RecordEntityRevision, Revision: &missing}}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err == nil || !strings.Contains(err.Error(), "card missing review state") {
		t.Fatalf("local state deletion not rejected: %v", err)
	}
	if _, err = store.Apply(ctx, "sync", changes); err != nil {
		t.Fatal(err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	if queue, err := store.projection.SessionQueue(ctx, "prior"); err != nil || len(queue) != 0 {
		t.Errorf("pending card still in existing session: %+v %v", queue, err)
	}
	t.Run("save unrelated deck conflict", func(t *testing.T) {
		set := ReviewSet{ID: "deck", Name: "Keep", DefaultReviewMode: "normal"}
		keep, err := NewOperationEntityRevision("keep", EntityReviewSet, set.ID, nil, 6, false, set)
		if err != nil {
			t.Fatal(err)
		}
		drop, err := NewOperationEntityRevision("drop", EntityReviewSet, set.ID, nil, 7, true, struct{}{})
		if err != nil {
			t.Fatal(err)
		}
		for _, branch := range []EntityRevision{keep, drop} {
			if _, err = store.Apply(ctx, branch.RevisionID, []Change{{Kind: RecordEntityRevision, Revision: &branch}}); err != nil {
				t.Fatal(err)
			}
		}
		merged, err := store.ResolveEntityConflict(ctx, ConflictResolutionRequest{OperationID: "resolve", EntityType: EntityReviewSet,
			EntityID: set.ID, SelectedRevision: keep.RevisionID, ResolvedAt: 8})
		if err != nil || merged.Deleted || string(merged.Payload) != string(keep.Payload) {
			t.Fatalf("could not keep selected deck: %+v %v", merged, err)
		}
		if groups, err := store.projection.ListEntityConflicts(ctx, 10, set.ID); err != nil || len(groups) != 0 {
			t.Fatalf("deck conflict still present: %+v %v", groups, err)
		}
	})
	// 刷新块可用性不能因一张卡缺少状态而中断，也不能为它重新初始化排期。
	for _, available := range []bool{false, true} {
		deps, err := store.projection.SourceBlockDependencies(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if err = store.ReconcileSourceAvailability(ctx, deps, map[string]bool{LegacyQuickSourceID("ready"): available}); err != nil {
			t.Errorf("refresh availability: %v", err)
		}
	}
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session", Now: 1000, NewLimit: 20, ReviewLimit: 20})
	if err != nil || len(session.SessionCards) != 1 || session.SessionCards[0].CardID != ready {
		t.Fatalf("global review: %+v %v", session.SessionCards, err)
	}
	result, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review", SessionID: "session",
		CardID: ready, Rating: ReviewGood, ReviewedAt: 2000, ReviewMode: "normal"})
	if err != nil || result.AfterState == nil || result.AfterState.Reps != 1 {
		t.Fatalf("review of unrelated card: %+v %v", result, err)
	}
	if rev, ok, err := store.projection.CurrentEntity(ctx, EntityReviewState, pending); err != nil || !ok || !rev.Deleted || rev.RevisionID != missing.RevisionID {
		t.Fatalf("missing state was overwritten: %+v %v", rev, err)
	}
	var restored ReviewState
	if err = decodeStrictJSON(state.Payload, &restored); err != nil {
		t.Fatal(err)
	}
	restored.StateRevisionID = OperationRevisionID("restore", EntityReviewState, pending)
	incoming, err := NewOperationEntityRevision("restore", EntityReviewState, pending, []string{missing.RevisionID}, 3000, false, restored)
	if err != nil {
		t.Fatal(err)
	}
	changes = []Change{{Kind: RecordEntityRevision, Revision: &incoming}}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "restore", changes); err != nil {
		t.Fatal(err)
	}
	assertReviewStateForTest(t, ctx, store, pending, 100, 4)
	if queue, err := store.projection.SessionQueue(ctx, "prior"); err != nil || len(queue) != 1 || queue[0].Card.ID != pending {
		t.Fatalf("restored state was not reused: %+v %v", queue, err)
	}
}
