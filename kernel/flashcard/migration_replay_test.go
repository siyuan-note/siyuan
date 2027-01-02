// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/open-spaced-repetition/go-fsrs/v3"
	"github.com/siyuan-note/riff"
)

const (
	replayBlock  = "migration-replay-block"
	replayReview = int64(1785900000000)
)

func legacyMigrationReplayFixture(t *testing.T) (string, LegacyMigrationOptions) {
	t.Helper()
	legacy := t.TempDir()
	writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
		ID: "replay", Name: "Replay", Algo: riff.AlgoFSRS, Created: replayReview, Updated: replayReview,
	})
	writeMsgpack(t, filepath.Join(legacy, "replay.cards"), map[string]*riff.FSRSCard{
		"old-card": legacyFSRSCard("old-card", replayBlock, replayReview, 3),
	})
	writeMsgpack(t, filepath.Join(legacy, "logs", "202608.msgpack"), []*riff.Log{
		{ID: "legacy-score", CardID: "old-card", Rating: riff.Good, Reviewed: replayReview / 1000, State: riff.Review},
	})
	weights := fsrs.DefaultWeights()
	return legacy, LegacyMigrationOptions{
		RequestRetention: 0.9, MaximumInterval: 36500, Weights: weights[:],
		NewLimit: 20, ReviewLimit: 200, LeechThreshold: 8, LeechAction: "tag", PresetName: "Default",
		ResolveBlock: func(context.Context, string) (LegacyBlockInfo, error) {
			return LegacyBlockInfo{Exists: true}, nil
		},
	}
}

func orphanedLegacyMigrationPlan(t *testing.T, plan LegacyMigrationPlan, flag int) LegacyMigrationPlan {
	t.Helper()
	plan.Changes = slices.Clone(plan.Changes)
	last := len(plan.Changes) - 1
	for index := range last {
		change := &plan.Changes[index]
		if change.Revision == nil {
			continue
		}
		revision := *change.Revision
		switch revision.EntityType {
		case EntityCardSource:
			var source CardSource
			if err := decodeStrictJSON(revision.Payload, &source); err != nil {
				t.Fatal(err)
			}
			source.Status = "orphaned"
			revision.Payload = mustCanonicalJSON(t, source)
		case EntityCard:
			var card Card
			if err := decodeStrictJSON(revision.Payload, &card); err != nil {
				t.Fatal(err)
			}
			card.GenerationStatus = GenerationOrphaned
			card.Flag = flag
			revision.Payload = mustCanonicalJSON(t, card)
		default:
			continue
		}
		change.Revision = &revision
	}
	digest, err := checksum(plan.Changes[:last])
	if err != nil {
		t.Fatal(err)
	}
	plan.RecordDigest = digest
	event := *plan.Changes[last].Event
	var prepared MigrationPreparedPayload
	if err = decodeStrictJSON(event.Payload, &prepared); err != nil {
		t.Fatal(err)
	}
	prepared.RecordDigest = digest
	event.Payload = mustCanonicalJSON(t, prepared)
	plan.Changes[last].Event = &event
	return plan
}

func copyMigrationWriter(t *testing.T, target, source, writer string) {
	t.Helper()
	dir := filepath.Join("writers", writer)
	tree, err := fs.Sub(os.DirFS(source), filepath.ToSlash(dir))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.CopyFS(filepath.Join(target, dir), tree); err != nil {
		t.Fatal(err)
	}
}

func TestLegacyMigrationAvailabilityDoesNotChangeSynchronizedRecords(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	present, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	options.ResolveBlock = func(context.Context, string) (LegacyBlockInfo, error) {
		return LegacyBlockInfo{}, nil
	}
	missing, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	if missing.Report.OrphanedSources != 1 || present.Report.OrphanedSources != 0 ||
		present.OperationID != missing.OperationID || present.RecordDigest != missing.RecordDigest ||
		!bytes.Equal(mustCanonicalJSON(t, present.Changes), mustCanonicalJSON(t, missing.Changes)) {
		t.Fatal("local block availability changed the migration journal")
	}
}

func TestLegacyMigrationAvailabilityConflictReplaysWithoutLosingReviews(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	plan, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	oldPlan := orphanedLegacyMigrationPlan(t, plan, 0)
	oldRoot, peerRoot := t.TempDir(), t.TempDir()
	database := filepath.Join(t.TempDir(), "projection.db")
	old, err := OpenStore(ctx, oldRoot, database, "old", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	previousActivation, err := old.ActivateLegacyMigration(ctx, legacy, oldPlan)
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := old.CreateSnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	peer, err := OpenStore(ctx, peerRoot, filepath.Join(t.TempDir(), "peer.db"), "peer", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	if _, err = peer.ActivateLegacyMigration(ctx, legacy, plan); err != nil {
		t.Fatal(err)
	}
	sourceID := LegacyQuickSourceID(replayBlock)
	cardID := GeneratedCardID(sourceID, legacyQuickTemplateID, "legacy-quick")
	if _, err = peer.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-after-migration", CardID: cardID, Rating: ReviewGood,
		ReviewedAt: replayReview + 2*86400000, ReviewMode: "normal",
	}); err != nil {
		t.Fatal(err)
	}
	if err = peer.Close(); err != nil {
		t.Fatal(err)
	}
	oldSegments := old.journal.segmentsDir()
	if err = old.Close(); err != nil {
		t.Fatal(err)
	}
	old, err = OpenStore(ctx, oldRoot, database, "reopen", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	copyMigrationWriter(t, oldRoot, peerRoot, testWriterB)
	entries, err := os.ReadDir(oldSegments)
	if err != nil || len(entries) != 1 {
		t.Fatalf("read original segments: %v, %v", entries, err)
	}
	original := filepath.Join(oldSegments, entries[0].Name())
	originalBytes, err := os.ReadFile(original)
	if err != nil {
		t.Fatal(err)
	}
	if err = old.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	status, err := old.LegacyMigrationStatus(ctx)
	if err != nil || status.State != MigrationStateActive ||
		status.Activated.EventID == previousActivation.Status.Activated.EventID {
		t.Fatalf("canonical migration activation: %+v, %v", status, err)
	}
	if _, err = old.ActivateLegacyMigration(ctx, legacy, plan); err != nil {
		t.Fatalf("retry migration: %v", err)
	}
	if err = old.Projection().ReplaceSourceAvailability(ctx, map[string]bool{sourceID: false}); err != nil {
		t.Fatal(err)
	}
	result, err := old.Projection().SearchCards(ctx, nil, CardSearchOptions{IncludeInactive: true})
	if err != nil || len(result) != 1 || result[0].Card.ID != cardID ||
		result[0].Card.GenerationStatus != GenerationOrphaned || result[0].ReviewState.Reps != 4 {
		t.Fatalf("locally unavailable card lost its history: %+v, %v", result, err)
	}
	var events int
	if err = old.Projection().db.QueryRowContext(ctx, "SELECT count(*) FROM review_events").Scan(&events); err != nil || events != 2 {
		t.Fatalf("review history count %d: %v", events, err)
	}
	after, err := os.ReadFile(original)
	if err != nil || !bytes.Equal(originalBytes, after) {
		t.Fatalf("original migration segment changed: %v", err)
	}
	if err = old.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := OpenStore(ctx, oldRoot, filepath.Join(t.TempDir(), "rebuild.db"), "rebuild", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	result, err = reopened.Projection().SearchCards(ctx, nil, CardSearchOptions{})
	if err != nil || len(result) != 1 || result[0].Card.GenerationStatus != GenerationActive || result[0].ReviewState.Reps != 4 {
		t.Fatalf("rebuild with an older snapshot lost the card or reviews: %+v, %v", result, err)
	}
	if _, err = os.Stat(snapshot.Path); err != nil {
		t.Fatalf("original snapshot is missing: %v", err)
	}
}

func TestLegacyMigrationReplayRejectsInvalidPreparedRecords(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	plan, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	plan = orphanedLegacyMigrationPlan(t, plan, 0)
	for _, test := range []struct {
		name   string
		change func(*MigrationPreparedPayload)
		want   string
	}{
		{"record digest", func(payload *MigrationPreparedPayload) { payload.RecordDigest = "incorrect" },
			"legacy migration plan record digest changed"},
		{"record count", func(payload *MigrationPreparedPayload) { payload.ReviewEventCount++ },
			"legacy migration prepared event does not match its records"},
	} {
		t.Run(test.name, func(t *testing.T) {
			changes := slices.Clone(plan.Changes)
			last := &changes[len(changes)-1]
			prepared := *last.Event
			var payload MigrationPreparedPayload
			if err := decodeStrictJSON(prepared.Payload, &payload); err != nil {
				t.Fatal(err)
			}
			test.change(&payload)
			prepared.Payload = mustCanonicalJSON(t, payload)
			last.Event = &prepared

			// 封存通过分段校验、但迁移摘要与记录不符的旧批次。
			root := t.TempDir()
			journal, err := OpenJournal(root, "legacy-writer", nil)
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err = journal.Append(plan.OperationID, changes); err != nil {
				t.Fatal(err)
			}
			if err = journal.Close(); err != nil {
				t.Fatal(err)
			}
			if _, err = OpenJournal(root, "reader", nil); !errors.Is(err, ErrCorruptSegment) ||
				!strings.Contains(err.Error(), test.want) {
				t.Fatalf("expected %q, got %v", test.want, err)
			}
		})
	}
}

func TestLegacyMigrationAvailabilityReplayRejectsDifferentCardContent(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	plan, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	root, other := t.TempDir(), t.TempDir()
	for index, candidate := range []LegacyMigrationPlan{plan, orphanedLegacyMigrationPlan(t, plan, 2)} {
		dir, writer := root, testWriterA
		if index == 1 {
			dir, writer = other, testWriterB
		}
		journal, err := OpenJournal(dir, writer, &JournalOptions{WriterID: writer})
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err = journal.Append(candidate.OperationID, candidate.Changes); err != nil {
			t.Fatal(err)
		}
		if err = journal.Close(); err != nil {
			t.Fatal(err)
		}
	}
	copyMigrationWriter(t, root, other, testWriterB)
	_, err = OpenJournal(root, "different-card", nil)
	if !errors.Is(err, ErrCorruptSegment) || !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("different card content was accepted: %v", err)
	}
}

func writeCollidingIncrementalMigration(t *testing.T, ctx context.Context, store *Store, full LegacyMigrationPlan,
	status LegacyMigrationStatus) {
	t.Helper()
	incremental, err := store.rebaseDivergedLegacyMigration(ctx, full, status)
	if err != nil {
		t.Fatal(err)
	}
	last := len(incremental.Changes) - 1
	for _, change := range incremental.Changes[:last] {
		if revision := change.Revision; revision != nil {
			revision.RevisionID = OperationRevisionID(full.OperationID, revision.EntityType, revision.EntityID)
			if revision.EntityType == EntityReviewState {
				var state ReviewState
				if err = decodeStrictJSON(revision.Payload, &state); err != nil {
					t.Fatal(err)
				}
				state.StateRevisionID = revision.RevisionID
				revision.Payload = mustCanonicalJSON(t, state)
			}
		}
	}
	prepared := incremental.Changes[last].Event
	prepared.EventID = full.Changes[len(full.Changes)-1].Event.EventID
	var payload MigrationPreparedPayload
	if err = decodeStrictJSON(prepared.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	payload.RecordDigest, err = checksum(incremental.Changes[:last])
	if err != nil {
		t.Fatal(err)
	}
	prepared.Payload = mustCanonicalJSON(t, payload)
	if _, err = store.Apply(ctx, full.OperationID, incremental.Changes); err != nil {
		t.Fatal(err)
	}
	activation := Event{EventType: EventMigrationActivated,
		EventID:  DeterministicID("migration-activated-event", full.MigrationID, payload.RecordDigest),
		EntityID: full.MigrationID, OccurredAt: prepared.OccurredAt,
		Payload: mustCanonicalJSON(t, MigrationActivatedPayload{
			MigrationID: full.MigrationID, PreparedEventID: prepared.EventID, InputFiles: full.InputFiles,
			RecordDigest: payload.RecordDigest, FormatVersion: FormatVersion, MinimumClient: DefaultManifest().MinimumClient,
			ValidationMethod: "authority-digest+sqlite-quick-check-v1",
		}),
	}
	if _, err = store.Apply(ctx, "legacy-migration:"+full.MigrationID+":activate", []Change{{Kind: RecordEvent, Event: &activation}}); err != nil {
		t.Fatal(err)
	}
}

func TestLegacyFullAndIncrementalMigrationCollisionRetainsSchedulesAndHistory(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	initial, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	rootA, rootB := t.TempDir(), t.TempDir()
	dbA, dbB := filepath.Join(t.TempDir(), "a.db"), filepath.Join(t.TempDir(), "b.db")
	storeA, err := OpenStore(ctx, rootA, dbA, "incremental", &JournalOptions{WriterID: testWriterA})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = storeA.ActivateLegacyMigration(ctx, legacy, initial); err != nil {
		t.Fatal(err)
	}
	cardA := GeneratedCardID(LegacyQuickSourceID(replayBlock), legacyQuickTemplateID, "legacy-quick")
	const otherBlock = "migration-replay-other-block"
	cardB := GeneratedCardID(LegacyQuickSourceID(otherBlock), legacyQuickTemplateID, "legacy-quick")
	review := func(store *Store, cardID, operationID string, days int64) EntityRevision {
		t.Helper()
		_, err := store.ReviewCard(ctx, ReviewRequest{OperationID: operationID, CardID: cardID,
			Rating: ReviewGood, ReviewedAt: replayReview + days*86400000, ReviewMode: "normal"})
		if err != nil {
			t.Fatal(err)
		}
		state, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, cardID)
		if err != nil || !found {
			t.Fatalf("review state missing: %v", err)
		}
		return state
	}
	stateA := review(storeA, cardA, "prior-v2-review", 2)
	writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{ID: "replay", Name: "Replay", Algo: riff.AlgoFSRS,
		Created: replayReview, Updated: replayReview + 4*86400000})
	writeMsgpack(t, filepath.Join(legacy, "replay.cards"), map[string]*riff.FSRSCard{
		"old-card":   legacyFSRSCard("old-card", replayBlock, replayReview, 3),
		"other-card": legacyFSRSCard("other-card", otherBlock, replayReview+86400000, 2),
	})
	writeMsgpack(t, filepath.Join(legacy, "logs", "202608.msgpack"), []*riff.Log{
		{ID: "legacy-score", CardID: "old-card", Rating: riff.Good, Reviewed: replayReview / 1000, State: riff.Review},
		{ID: "legacy-score-new", CardID: "other-card", Rating: riff.Easy,
			Reviewed: (replayReview + 86400000) / 1000, State: riff.Review},
	})
	status, err := storeA.CheckLegacyDivergence(ctx, legacy)
	if err != nil || status.State != MigrationStateLegacyDiverged {
		t.Fatalf("divergence not recorded: %+v (%v)", status, err)
	}
	full, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	writeCollidingIncrementalMigration(t, ctx, storeA, full, status)
	if _, err = storeA.CreateSnapshot(ctx); err != nil {
		t.Fatal(err)
	}
	if err = storeA.Close(); err != nil {
		t.Fatal(err)
	}
	storeB, err := OpenStore(ctx, rootB, dbB, "full", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = storeB.ActivateLegacyMigration(ctx, legacy, full); err != nil {
		t.Fatal(err)
	}
	stateB := review(storeB, cardB, "full-v2-review", 6)
	if err = storeB.Close(); err != nil {
		t.Fatal(err)
	}
	copyMigrationWriter(t, rootA, rootB, testWriterB)
	copyMigrationWriter(t, rootB, rootA, testWriterA)
	raw := os.DirFS(rootA)
	segments, err := fs.Glob(raw, "writers/*/segments/*.json")
	if err != nil || len(segments) == 0 {
		t.Fatalf("find colliding segments: %v", err)
	}
	originals := make(map[string][]byte, len(segments))
	for _, name := range segments {
		if originals[name], err = fs.ReadFile(raw, name); err != nil {
			t.Fatal(err)
		}
	}
	for _, local := range []struct{ root, db string }{{rootA, dbA}, {rootB, dbB}, {rootA, filepath.Join(t.TempDir(), "fresh.db")}} {
		restored, err := OpenStore(ctx, local.root, local.db, "restored", nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, expected := range []EntityRevision{stateA, stateB} {
			current, found, err := restored.Projection().CurrentEntity(ctx, EntityReviewState, expected.EntityID)
			if err != nil || !found || current.RevisionID != expected.RevisionID || !bytes.Equal(current.Payload, expected.Payload) {
				t.Fatalf("restored schedule differs for %s: %+v (%v)", expected.EntityID, current, err)
			}
		}
		var count int
		if err = restored.Projection().db.QueryRowContext(ctx, "SELECT COUNT(*) FROM review_events").Scan(&count); err != nil || count != 4 {
			t.Fatalf("restored review history has %d events, want 4 (%v)", count, err)
		}
		restoredStatus, err := restored.LegacyMigrationStatus(ctx)
		if err != nil || restoredStatus.State != MigrationStateActive || restoredStatus.MigrationID != full.MigrationID {
			t.Fatalf("legacy migration not active after recovery: %+v (%v)", restoredStatus, err)
		}
		if err = restored.Close(); err != nil {
			t.Fatal(err)
		}
	}
	for name, expected := range originals {
		actual, err := fs.ReadFile(raw, name)
		if err != nil || !bytes.Equal(actual, expected) {
			t.Fatalf("recovery changed source segment %s: %v", name, err)
		}
	}
}

func TestLegacyMigrationAvailabilityReplayPreservesLegacyDivergence(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	plan, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	projection := filepath.Join(t.TempDir(), "legacy.db")
	store, err := OpenStore(ctx, root, projection, "old", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	old, err := store.ActivateLegacyMigration(ctx, legacy, orphanedLegacyMigrationPlan(t, plan, 0))
	if err != nil {
		t.Fatal(err)
	}
	writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
		ID: "replay", Name: "Renamed by an old client", Algo: riff.AlgoFSRS, Created: replayReview, Updated: replayReview + 1,
	})
	before, err := store.CheckLegacyDivergence(ctx, legacy)
	if err != nil || before.State != MigrationStateLegacyDiverged {
		t.Fatalf("record old client divergence: %+v, %v", before, err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := OpenStore(ctx, root, projection, "reopen", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	after, err := reopened.LegacyMigrationStatus(ctx)
	if err != nil || after.State != MigrationStateLegacyDiverged || after.Diverged.EventID != before.Diverged.EventID ||
		after.Activated.EventID == old.Status.Activated.EventID {
		t.Fatalf("replay lost legacy write protection: %+v, %v", after, err)
	}
}

func TestLegacyMigrationDifferentLimits(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	root, peerRoot := t.TempDir(), t.TempDir()
	path := filepath.Join(t.TempDir(), "projection.db")
	migrate := func(root, database, writer string, limit int) *Store {
		t.Helper()
		store, err := OpenStore(ctx, root, database, writer, &JournalOptions{WriterID: writer})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = store.Close() })
		options.ReviewLimit = limit
		plan, err := PrepareLegacyMigration(ctx, legacy, options)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.ActivateLegacyMigration(ctx, legacy, plan); err != nil {
			t.Fatal(err)
		}
		return store
	}
	store := migrate(root, path, testWriterB, 5)
	peer := migrate(peerRoot, filepath.Join(t.TempDir(), "peer.db"), testWriterA, 10)
	oldCard := LegacyQuickCardID(replayBlock)
	now := replayReview + 2*86400000
	_, err := peer.ReviewCard(ctx, ReviewRequest{OperationID: "peer-score", CardID: oldCard,
		Rating: ReviewGood, ReviewedAt: now, ReviewMode: "normal"})
	if err != nil {
		t.Fatal(err)
	}
	if err = peer.Close(); err != nil {
		t.Fatal(err)
	}
	copyMigrationWriter(t, root, peerRoot, testWriterA)
	check := func(wantEvents int) {
		t.Helper()
		groups, err := store.Projection().ListEntityConflicts(ctx, 100, "")
		if err != nil {
			t.Fatal(err)
		}
		var types []EntityType
		for _, group := range groups {
			types = append(types, group.EntityType)
		}
		if !slices.Equal(types, []EntityType{EntityReviewSet, EntitySchedulerPreset}) {
			t.Fatalf("expected only deck and preset limit conflicts, got %v", types)
		}
		for _, group := range groups {
			limits := map[int]bool{}
			for _, revision := range group.Revisions {
				var value struct {
					ReviewLimit int `json:"reviewLimit"`
				}
				if err = json.Unmarshal(revision.Payload, &value); err != nil {
					t.Fatal(err)
				}
				limits[value.ReviewLimit] = true
			}
			if !limits[5] || !limits[10] {
				t.Fatalf("lost limit versions: %v", limits)
			}
		}
		state, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, oldCard)
		if err != nil || !found || state.RevisionID != OperationRevisionID("peer-score", EntityReviewState, oldCard) {
			t.Fatalf("lost peer score: %v, %v", state, err)
		}
		var events int
		if err = store.projection.db.QueryRow("SELECT count(*) FROM review_events").Scan(&events); err != nil || events != wantEvents {
			t.Fatalf("review events: %d, %v", events, err)
		}
	}
	if err = store.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	check(2)
	deckID := LegacyReviewSetID("replay")
	summaries, err := store.projection.ReviewSetSummaries(ctx, []string{deckID}, now)
	if err != nil || summaries[deckID].Cards != 1 {
		t.Fatalf("deck summary unavailable: %+v, %v", summaries, err)
	}
	deck, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "open-deck", SessionID: "deck",
		ReviewMode: "reinforcement", ReviewSetID: deckID, Now: now + 1})
	if err != nil || !deck.MigrationLimitConflict || len(deck.SessionCards) != 1 || deck.SessionCards[0].CardID != oldCard {
		t.Fatalf("migrated deck queue: %+v, %v", deck.SessionCards, err)
	}
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "after-sync",
		BlockIDs: []string{"new-block"}, CreatedAt: now + 1})
	if err != nil {
		t.Fatal(err)
	}
	newCard := created.CardIDs[0]
	if err = store.projection.ReplaceBlockMetadata(ctx, []BlockMetadata{
		{BlockID: "new-block", NotebookID: "notebook", RootID: "doc", Path: "/doc.sy"},
	}); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"blockID", "rootID"} {
		value := "new-block"
		if field == "rootID" {
			value = "doc"
		}
		query := predicateQuery(field, QueryEqual, mustCanonicalJSON(t, value))
		session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "session-" + field, SessionID: field,
			Query: &query, Now: now + 2, NewLimit: 1, ReviewLimit: 1})
		if err != nil || !session.MigrationLimitConflict || session.ConflictBlocked ||
			len(session.SessionCards) != 1 || session.SessionCards[0].CardID != newCard {
			t.Fatalf("%s queue: %+v, %v", field, session.SessionCards, err)
		}
	}
	queue, err := store.projection.SessionQueueAt(ctx, "rootID", StudyDayOptions{Now: now + 3})
	if err != nil || len(queue) != 1 || queue[0].SessionCard.Status != "queued" {
		t.Fatalf("queue recheck: %+v, %v", queue, err)
	}
	preset, found, err := store.projection.CurrentEntity(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil || !found {
		t.Fatal("missing selected preset", err)
	}
	result, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "score-new", CardID: newCard,
		SessionID: "rootID", StateRevisionID: queue[0].SessionCard.StateRevisionID,
		Rating: ReviewGood, ReviewedAt: now + 3, ReviewMode: "normal"})
	if err != nil || result.PresetRevisionID != preset.RevisionID {
		t.Fatal("review did not use selected preset", err)
	}
	if err = store.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	check(3)
	// 模拟上一版已经登记全部批次和伪冲突的本地投影，升级时必须从日志修复。
	if _, err = store.projection.db.Exec(`INSERT INTO entity_conflicts
		(entity_type,entity_id,revision_id,selected_revision_id,detected_at)
		SELECT r.entity_type,r.entity_id,r.revision_id,e.revision_id,1 FROM entity_revisions r
		JOIN entities e USING(entity_type,entity_id) WHERE r.entity_type = 'cardTemplate';
		PRAGMA user_version=6`); err != nil {
		t.Fatal(err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = OpenStore(ctx, root, path, "reopen", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	check(3)
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	check(3)
	groups, err := store.projection.ListEntityConflicts(ctx, 10, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, group := range groups {
		_, err = store.ResolveEntityConflict(ctx, ConflictResolutionRequest{OperationID: "resolve-" + group.EntityID,
			EntityID: group.EntityID, EntityType: group.EntityType, SelectedRevision: group.Revisions[0].RevisionID, ResolvedAt: now + 4})
		if err != nil {
			t.Fatal(err)
		}
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	if count, err := store.projection.ConflictCount(ctx); err != nil || count != 0 {
		t.Fatalf("resolved limits reappeared: %d, %v", count, err)
	}
}

func TestLegacyMigrationIdenticalSourceReferences(t *testing.T) {
	ctx := t.Context()
	legacy, options := legacyMigrationReplayFixture(t)
	var plans []LegacyMigrationPlan
	var refs []EntityRevision
	for i := range 2 {
		writeMsgpack(t, filepath.Join(legacy, "replay.cards"), map[string]*riff.FSRSCard{
			"old-card": legacyFSRSCard("old-card", replayBlock, replayReview+int64(i)*86400000, uint64(3+i)),
		})
		plan, err := PrepareLegacyMigration(ctx, legacy, options)
		if err != nil {
			t.Fatal(err)
		}
		plans = append(plans, plan)
		for _, change := range plan.Changes {
			if r := change.Revision; r != nil && r.EntityType == EntityCardSourceRef {
				refs = append(refs, *r)
			}
		}
	}
	if len(refs) != 2 || refs[0].UpdatedAt >= refs[1].UpdatedAt || !bytes.Equal(refs[0].Payload, refs[1].Payload) {
		t.Fatalf("expected identical references with different review times: %+v", refs)
	}
	for _, order := range [][]int{{0, 1}, {1, 0}} {
		store := newGenerationTestStore(t, ctx)
		defer store.Close()
		for _, index := range order {
			if _, err := store.Apply(ctx, plans[index].OperationID, plans[index].Changes); err != nil {
				t.Fatal(err)
			}
		}
		check := func(p *Projection) {
			t.Helper()
			current, found, err := p.CurrentEntity(ctx, EntityCardSourceRef, refs[0].EntityID)
			if err != nil || !found || current.RevisionID != refs[1].RevisionID {
				t.Fatalf("unexpected reference after replay: %+v, %v", current, err)
			}
			if pending, err := p.entityHasUnresolvedConflict(ctx, EntityCardSourceRef, refs[0].EntityID); err != nil || pending {
				t.Fatalf("identical migrated references still conflict: %v", err)
			}
			if pending, err := p.entityHasUnresolvedConflict(ctx, EntityReviewState, LegacyQuickCardID(replayBlock)); err != nil || !pending {
				t.Fatalf("lost independent schedules: %v", err)
			}
			for _, ref := range refs {
				if _, found, err := p.entityRevisionByID(ctx, ref.RevisionID); err != nil || !found {
					t.Fatalf("lost original reference revision: %v", err)
				}
			}
		}
		check(store.Projection())
		if err := store.RebuildProjection(ctx); err != nil {
			t.Fatal(err)
		}
		check(store.Projection())
		// 模拟旧投影保留的两条冲突记录，两者都没有后继。
		tx, err := store.Projection().db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err = recordEntityConflicts(ctx, tx, &refs[1], refs[1].RevisionID, []string{refs[0].RevisionID, refs[1].RevisionID}); err != nil {
			_ = tx.Rollback()
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		path := store.projectionPath
		if err = store.Close(); err != nil {
			t.Fatal(err)
		}
		p, err := OpenProjection(path)
		if err != nil {
			t.Fatal(err)
		}
		check(p)
		if err = p.Close(); err != nil {
			t.Fatal(err)
		}
	}
	// 两个迁移根等价，但在其上独立产生的修改和删除仍须供用户选择。
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	var children []string
	for i, plan := range plans {
		if _, err := store.Apply(ctx, plan.OperationID, plan.Changes); err != nil {
			t.Fatal(err)
		}
		op := []string{"edit-ref", "delete-ref"}[i]
		var ref CardSourceRef
		if err := decodeStrictJSON(refs[i].Payload, &ref); err != nil {
			t.Fatal(err)
		}
		ref.EntityID = "another-block"
		payload := mustRawJSON(t, ref)
		if i == 1 {
			payload = json.RawMessage(`{}`)
		}
		child, err := NewOperationEntityRevision(op, EntityCardSourceRef, ref.ID, []string{refs[i].RevisionID},
			refs[i].UpdatedAt+1, i == 1, payload)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, op, []Change{{Kind: RecordEntityRevision, Revision: &child}}); err != nil {
			t.Fatal(err)
		}
		children = append(children, child.RevisionID)
	}
	slices.Sort(children)
	ids, err := store.Projection().conflictRevisionIDs(ctx, EntityCardSourceRef, refs[0].EntityID)
	if err != nil || !slices.Equal(ids, children) {
		t.Fatalf("independent changes to equivalent roots were lost: %v, %v", ids, err)
	}
}

func TestLegacyMigrationSchedulerConflictBlocksOnlyMatchingQueues(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	for _, retention := range []float64{0.9, 0.95} {
		options.RequestRetention = retention
		plan, err := PrepareLegacyMigration(ctx, legacy, options)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, plan.OperationID, plan.Changes); err != nil {
			t.Fatal(err)
		}
	}
	groups, err := store.projection.ListEntityConflicts(ctx, 10, "")
	if err != nil || len(groups) != 1 || groups[0].EntityType != EntitySchedulerPreset {
		t.Fatalf("expected only real scheduler differences: %+v, %v", groups, err)
	}
	now := replayReview + 2*86400000
	for _, test := range []struct {
		id, block string
		at        int64
		blocked   bool
	}{
		{"different-scope", "other-block", now, false},
		{"not-due", replayBlock, replayReview, false},
		{"due", replayBlock, now, true},
	} {
		query := predicateQuery("blockID", QueryEqual, mustCanonicalJSON(t, test.block))
		session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: test.id, SessionID: test.id,
			Query: &query, Now: test.at, NewLimit: 5, ReviewLimit: 5})
		if err != nil || session.MigrationLimitConflict || session.ConflictBlocked != test.blocked || len(session.SessionCards) != 0 {
			t.Fatalf("%s queue: %+v, %v", test.id, session, err)
		}
	}
	if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "blocked-score", CardID: LegacyQuickCardID(replayBlock),
		Rating: ReviewGood, ReviewedAt: now, ReviewMode: "normal"}); err == nil {
		t.Fatal("scheduler conflict allowed a review")
	}
}

func TestLegacyMigrationKeepsIndependentScheduleChanges(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	cardID := LegacyQuickCardID(replayBlock)
	var branches []string
	for index, operation := range []string{"local-due", "peer-due"} {
		options.ReviewLimit = 5 * (index + 1)
		plan, err := PrepareLegacyMigration(ctx, legacy, options)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, plan.OperationID, plan.Changes); err != nil {
			t.Fatal(err)
		}
		parent := OperationRevisionID(plan.OperationID, EntityReviewState, cardID)
		base, found, err := store.projection.entityRevisionByID(ctx, parent)
		if err != nil || !found {
			t.Fatal("missing original migration revision", err)
		}
		var state ReviewState
		if err = decodeStrictJSON(base.Payload, &state); err != nil {
			t.Fatal(err)
		}
		state.Due += int64(index+1) * 86400000
		state.StateRevisionID = OperationRevisionID(operation, EntityReviewState, cardID)
		branches = append(branches, state.StateRevisionID)
		revision, err := NewOperationEntityRevision(operation, EntityReviewState, cardID, []string{parent}, replayReview+1, false, state)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, operation, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
	}
	// 两台设备的修改产生真实冲突后，继续同步到达的同分支修改必须取代旧版本。
	current, found, err := store.projection.CurrentEntity(ctx, EntityReviewState, cardID)
	if err != nil || !found {
		t.Fatal("missing selected schedule", err)
	}
	var next ReviewState
	if err = decodeStrictJSON(current.Payload, &next); err != nil {
		t.Fatal(err)
	}
	next.Due++
	next.StateRevisionID = OperationRevisionID("later-due", EntityReviewState, cardID)
	revision, err := NewOperationEntityRevision("later-due", EntityReviewState, cardID, []string{current.RevisionID}, replayReview+2, false, next)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "later-due", []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
		t.Fatal(err)
	}
	index := slices.Index(branches, current.RevisionID)
	if index < 0 {
		t.Fatalf("selected a migration root instead of a later schedule: %s", current.RevisionID)
	}
	branches[index] = next.StateRevisionID
	slices.Sort(branches)
	ids, err := store.projection.conflictRevisionIDs(ctx, EntityReviewState, cardID)
	if err != nil || !slices.Equal(ids, branches) {
		t.Fatalf("expected both schedule edits %v, got %v, %v", branches, ids, err)
	}
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "due", SessionID: "due",
		ReviewSetID: LegacyReviewSetID("replay"), Now: replayReview + 4*86400000})
	if err != nil || !session.ConflictBlocked || len(session.SessionCards) != 0 {
		t.Fatalf("schedule edits did not block the deck queue: %+v, %v", session, err)
	}
}
