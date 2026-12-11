// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/siyuan-note/riff"
)

func openIncrementalMigrationStore(t *testing.T, ctx context.Context, root, path, writer string) *Store {
	t.Helper()
	store, err := OpenStore(ctx, root, path, writer, &JournalOptions{WriterID: writer})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func prepareIncrementalMigration(t *testing.T, ctx context.Context, legacy string, options LegacyMigrationOptions) LegacyMigrationPlan {
	t.Helper()
	plan, err := PrepareLegacyMigration(ctx, legacy, options)
	if err != nil {
		t.Fatal(err)
	}
	return plan
}

func activateIncrementalMigration(t *testing.T, ctx context.Context, store *Store, legacy string,
	plan LegacyMigrationPlan) LegacyActivationResult {
	t.Helper()
	result, err := store.ActivateLegacyMigration(ctx, legacy, plan)
	if err != nil || result.Status.State != MigrationStateActive {
		t.Fatalf("migration status=%s err=%v", result.Status.State, err)
	}
	return result
}

func checkIncrementalMigrationDivergence(t *testing.T, ctx context.Context, store *Store, legacy string) LegacyMigrationStatus {
	t.Helper()
	status, err := store.CheckLegacyDivergence(ctx, legacy)
	if err != nil || status.State != MigrationStateLegacyDiverged {
		t.Fatalf("divergence status=%s err=%v", status.State, err)
	}
	return status
}

func TestConcurrentLegacyIncrementsReplayOnBothDevices(t *testing.T) {
	for _, tc := range []struct {
		name       string
		historical bool
		emptyPeer  bool
	}{
		{name: "different parents"},
		{name: "empty and nonempty", emptyPeer: true},
		{name: "old batches with different parents", historical: true},
		{name: "old empty and nonempty batches", historical: true, emptyPeer: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			legacy, options := legacyMigrationReplayFixture(t)
			rootA, rootB := t.TempDir(), t.TempDir()
			dbA, dbB := filepath.Join(t.TempDir(), "a.db"), filepath.Join(t.TempDir(), "b.db")
			first := openIncrementalMigrationStore(t, ctx, rootA, dbA, testWriterA)
			activateIncrementalMigration(t, ctx, first, legacy, prepareIncrementalMigration(t, ctx, legacy, options))
			if err := first.Close(); err != nil {
				t.Fatal(err)
			}
			copyMigrationWriter(t, rootB, rootA, testWriterA)
			a := openIncrementalMigrationStore(t, ctx, rootA, dbA, testWriterA)
			b := openIncrementalMigrationStore(t, ctx, rootB, dbB, testWriterB)
			const legacyName = "Legacy rename"
			localName, legacyUpdated := "Local rename", replayReview+4*86400000
			if tc.emptyPeer {
				localName, legacyUpdated = legacyName, replayReview
			}
			if err := b.RenameLegacyReviewSet(ctx, "local-rename", "replay", localName, replayReview+2*86400000); err != nil {
				t.Fatal(err)
			}
			checkCardBranches := tc.historical && !tc.emptyPeer
			cardID := LegacyQuickCardID(replayBlock)
			if checkCardBranches {
				if _, err := b.SetCardEditLater(ctx, SetCardEditLaterRequest{
					OperationID: "peer-card-note", CardID: cardID, Enabled: true, Note: "Before import",
					ChangedAt: replayReview + 2*86400000,
				}); err != nil {
					t.Fatal(err)
				}
			}
			writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
				ID: "replay", Name: legacyName, Algo: riff.AlgoFSRS, Created: replayReview, Updated: legacyUpdated,
			})
			plan := prepareIncrementalMigration(t, ctx, legacy, options)
			apply := func(store *Store) OperationBatch {
				status := checkIncrementalMigrationDivergence(t, ctx, store, legacy)
				if tc.historical {
					return writeHistoricalLegacyIncrement(t, ctx, store, plan, status)
				}
				return activateIncrementalMigration(t, ctx, store, legacy, plan).PreparedBatch
			}
			batchA, batchB := apply(a), apply(b)
			if len(batchA.Changes) <= 1 || (len(batchB.Changes) == 1) != tc.emptyPeer ||
				(batchA.OperationID == batchB.OperationID) != tc.historical {
				t.Fatalf("unexpected preparations: %s (%d) and %s (%d)", batchA.OperationID, len(batchA.Changes),
					batchB.OperationID, len(batchB.Changes))
			}
			if checkCardBranches {
				writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
					ID: "replay", Name: "Later legacy rename", Algo: riff.AlgoFSRS,
					Created: replayReview, Updated: replayReview + 5*86400000,
				})
				checkIncrementalMigrationDivergence(t, ctx, b, legacy)
				plan = prepareIncrementalMigration(t, ctx, legacy, options)
				activateIncrementalMigration(t, ctx, b, legacy, plan)
			}
			// 同步前两端都允许继续使用新版数据。
			var edits []string
			for index, store := range []*Store{a, b} {
				if checkCardBranches {
					edit, err := store.SetCardEditLater(ctx, SetCardEditLaterRequest{
						OperationID: "clear-note-" + store.journal.WriterID(), CardID: cardID,
						ChangedAt: replayReview + 6*86400000,
					})
					if err != nil {
						t.Fatal(err)
					}
					edits = append(edits, edit.RevisionID)
				}
				if _, err := store.ReviewCard(ctx, ReviewRequest{
					OperationID: store.journal.WriterID(), CardID: cardID, Rating: ReviewGood,
					ReviewedAt: replayReview + int64(index+7)*86400000, ReviewMode: "normal",
				}); err != nil {
					t.Fatal(err)
				}
				if err := store.Close(); err != nil {
					t.Fatal(err)
				}
			}
			copyMigrationWriter(t, rootA, rootB, testWriterB)
			for _, db := range []string{dbA, dbB, filepath.Join(t.TempDir(), "rebuild.db")} {
				restored := openIncrementalMigrationStore(t, ctx, rootA, db, testWriterC)
				status, err := restored.CheckLegacyDivergence(ctx, legacy)
				if err != nil || status.State != MigrationStateActive || status.MigrationID != plan.MigrationID {
					t.Fatalf("merged journal status=%+v err=%v", status, err)
				}
				if checkCardBranches {
					retry := activateIncrementalMigration(t, ctx, restored, legacy, plan)
					changes := retry.PreparedBatch.Changes
					var prepared MigrationPreparedPayload
					var activated MigrationActivatedPayload
					if err := decodeStrictJSON(changes[len(changes)-1].Event.Payload, &prepared); err != nil {
						t.Fatal(err)
					}
					if err := decodeStrictJSON(retry.ActivationBatch.Changes[0].Event.Payload, &activated); err != nil {
						t.Fatal(err)
					}
					if err := validateLegacyReplayPreparation(changes[:len(changes)-1], &prepared, false); err != nil ||
						prepared.RecordDigest != activated.RecordDigest {
						t.Fatalf("the later migration lost its replay digest: %v", err)
					}
				}
				cards, err := restored.Projection().LegacyQuickCards(ctx, "replay")
				if err != nil || len(cards) != 1 || cards[0].Card.ID != cardID {
					t.Fatalf("the imported card was lost or duplicated: %+v (%v)", cards, err)
				}
				var reviews int
				if err := restored.projection.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM review_events").Scan(&reviews); err != nil || reviews != 3 {
					t.Fatalf("expected one old review and both new reviews: %d (%v)", reviews, err)
				}
				for index, id := range edits {
					revision, found, err := restored.projection.entityRevisionByID(ctx, id)
					if err != nil || !found || len(revision.ParentRevisionIDs) != 1 {
						t.Fatalf("missing later edit %s: %+v (%v)", id, revision, err)
					}
					parent, found, err := restored.projection.entityRevisionByID(ctx, revision.ParentRevisionIDs[0])
					if err != nil || !found {
						t.Fatalf("missing recovered migration revision for edit %s (%v)", id, err)
					}
					var card Card
					if err = decodeStrictJSON(parent.Payload, &card); err != nil ||
						index == 0 && card.EditLater != nil || index == 1 && (card.EditLater == nil || card.EditLater.Note != "Before import") {
						t.Fatalf("edit %s attached to a different migration variant: %+v (%v)", id, card, err)
					}
				}
				if err := restored.Close(); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

// 写入旧版用前一次激活标识增量批次时的记录形状。
func writeHistoricalLegacyIncrement(t *testing.T, ctx context.Context, store *Store, plan LegacyMigrationPlan,
	status LegacyMigrationStatus) OperationBatch {
	t.Helper()
	rebased, err := store.rebaseDivergedLegacyMigration(ctx, plan, status)
	if err != nil {
		t.Fatal(err)
	}
	operation := "legacy-migration:" + plan.MigrationID + ":incremental:" + status.Activated.EventID
	preparation := operation + ":prepare"
	records := rebased.Changes[:len(rebased.Changes)-1]
	for _, change := range records {
		if revision := change.Revision; revision != nil {
			if err = setLegacyMigrationRevisionID(revision, OperationRevisionID(preparation, revision.EntityType, revision.EntityID)); err != nil {
				t.Fatal(err)
			}
		}
	}
	digest, err := checksum(records)
	if err != nil {
		t.Fatal(err)
	}
	prepared := rebased.Changes[len(records)].Event
	var payload MigrationPreparedPayload
	if err = decodeStrictJSON(prepared.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	payload.RecordDigest = digest
	prepared.EventID = DeterministicID("migration-prepared-event", preparation)
	prepared.Payload = mustCanonicalJSON(t, payload)
	batch, err := store.Apply(ctx, preparation, rebased.Changes)
	if err != nil {
		t.Fatal(err)
	}
	activationID := DeterministicID("migration-activated-event", plan.MigrationID, digest)
	if len(records) == 0 {
		activationID = DeterministicID("migration-activated-event", plan.MigrationID, digest, prepared.EventID)
	}
	activation := Event{EventType: EventMigrationActivated, EventID: activationID, EntityID: plan.MigrationID,
		OccurredAt: prepared.OccurredAt, Payload: mustCanonicalJSON(t, MigrationActivatedPayload{
			MigrationID: plan.MigrationID, PreparedEventID: prepared.EventID, InputFiles: plan.InputFiles, RecordDigest: digest,
			FormatVersion: FormatVersion, MinimumClient: DefaultManifest().MinimumClient, ValidationMethod: "authority-digest+sqlite-quick-check-v1",
		})}
	if _, err = store.Apply(ctx, operation+":activate", []Change{{Kind: RecordEvent, Event: &activation}}); err != nil {
		t.Fatal(err)
	}
	return batch
}

func TestLegacyIncrementalMigrationResumesCompletedRequest(t *testing.T) {
	for _, historical := range []bool{false, true} {
		name := "new batches"
		if historical {
			name = "old batches"
		}
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			legacy, options := legacyMigrationReplayFixture(t)
			root := t.TempDir()
			source := openIncrementalMigrationStore(t, ctx, root, filepath.Join(t.TempDir(), "source.db"), testWriterA)
			activateIncrementalMigration(t, ctx, source, legacy, prepareIncrementalMigration(t, ctx, legacy, options))
			writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
				ID: "replay", Name: "Renamed", Algo: riff.AlgoFSRS, Created: replayReview, Updated: replayReview + 86400000,
			})
			plan := prepareIncrementalMigration(t, ctx, legacy, options)
			status := checkIncrementalMigrationDivergence(t, ctx, source, legacy)
			var prepared, activated OperationBatch
			if historical {
				prepared = writeHistoricalLegacyIncrement(t, ctx, source, plan, status)
				operationID := strings.TrimSuffix(prepared.OperationID, ":prepare") + ":activate"
				var ok bool
				if activated, ok = source.journal.FindOperation(operationID); !ok {
					t.Fatal("incremental activation missing from journal")
				}
			} else {
				result := activateIncrementalMigration(t, ctx, source, legacy, plan)
				prepared, activated = result.PreparedBatch, result.ActivationBatch
			}
			if len(prepared.Changes) <= 1 {
				t.Fatal("expected a nonempty incremental migration")
			}
			if err := source.Close(); err != nil {
				t.Fatal(err)
			}
			receiverRoot := t.TempDir()
			copyMigrationWriter(t, receiverRoot, root, testWriterA)
			receiver := openIncrementalMigrationStore(t, ctx, receiverRoot, filepath.Join(t.TempDir(), "receiver.db"), testWriterB)
			retry := activateIncrementalMigration(t, ctx, receiver, legacy, plan)
			if retry.PreparedBatch.BatchID != prepared.BatchID || retry.ActivationBatch.BatchID != activated.BatchID {
				t.Fatal("the repeated request did not return the same preparation and activation")
			}
		})
	}
}

func TestLegacyIncrementalMigrationPreservesCardRemoval(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	store := openIncrementalMigrationStore(t, ctx, t.TempDir(), filepath.Join(t.TempDir(), "store.db"), testWriterA)
	activateIncrementalMigration(t, ctx, store, legacy, prepareIncrementalMigration(t, ctx, legacy, options))
	if err := store.RemoveLegacyQuickCards(ctx, "remove-v2-card", "replay", []string{replayBlock}, replayReview+2*86400000); err != nil {
		t.Fatal(err)
	}
	applyDeckContent := func(day int64, expected int, restored bool) {
		t.Helper()
		writeMsgpack(t, filepath.Join(legacy, "replay.deck"), riff.Deck{
			ID: "replay", Name: "Legacy rename", Algo: riff.AlgoFSRS, Created: replayReview, Updated: replayReview + day*86400000,
		})
		checkIncrementalMigrationDivergence(t, ctx, store, legacy)
		activateIncrementalMigration(t, ctx, store, legacy, prepareIncrementalMigration(t, ctx, legacy, options))
		cards, err := store.Projection().LegacyQuickCards(ctx, "replay")
		if err != nil || len(cards) != expected {
			t.Fatalf("expected %d cards after reconciliation, got %+v (%v)", expected, cards, err)
		}
		originalFound := slices.ContainsFunc(cards, func(card LegacyQuickCard) bool { return card.BlockID == replayBlock })
		if originalFound != restored {
			t.Fatalf("unexpected restored state for the removed card: %t", originalFound)
		}
	}
	applyDeckContent(3, 0, false)
	cardsFile := filepath.Join(legacy, "replay.cards")
	writeMsgpack(t, cardsFile, map[string]*riff.FSRSCard{
		"old-card":  legacyFSRSCard("old-card", replayBlock, replayReview, 3),
		"unrelated": legacyFSRSCard("unrelated", "legacy-unrelated-block", replayReview+2*86400000, 1),
	})
	applyDeckContent(4, 1, false)
	writeMsgpack(t, cardsFile, map[string]*riff.FSRSCard{
		"re-added-card": legacyFSRSCard("re-added-card", replayBlock, replayReview+4*86400000, 1),
		"unrelated":     legacyFSRSCard("unrelated", "legacy-unrelated-block", replayReview+2*86400000, 1),
	})
	applyDeckContent(5, 2, true)
}

func TestLegacyMigrationRetainsCardsBeforeDeckMetadataArrives(t *testing.T) {
	ctx := context.Background()
	legacy, options := legacyMigrationReplayFixture(t)
	store := openIncrementalMigrationStore(t, ctx, t.TempDir(), filepath.Join(t.TempDir(), "store.db"), testWriterA)
	activateIncrementalMigration(t, ctx, store, legacy, prepareIncrementalMigration(t, ctx, legacy, options))
	const name, blockID = "awaiting-deck", "card-from-unpaired-file"
	cardsFile := filepath.Join(legacy, name+".cards")
	writeMsgpack(t, cardsFile, map[string]*riff.FSRSCard{"unpaired": legacyFSRSCard("unpaired", blockID, replayReview, 2)})
	before, err := os.ReadFile(cardsFile)
	if err != nil {
		t.Fatal(err)
	}
	verify := func(dispName string) {
		t.Helper()
		checkIncrementalMigrationDivergence(t, ctx, store, legacy)
		plan := prepareIncrementalMigration(t, ctx, legacy, options)
		if err := VerifyLegacyMigrationInputs(legacy, plan.InputFiles); err != nil {
			t.Fatal(err)
		}
		activateIncrementalMigration(t, ctx, store, legacy, plan)
		_, set, err := store.legacyReviewSet(ctx, name)
		if err != nil || set.Name != dispName {
			t.Fatalf("expected deck name %q, got %+v (%v)", dispName, set, err)
		}
		cards, err := store.Projection().LegacyQuickCards(ctx, name)
		if err != nil || len(cards) != 1 || cards[0].BlockID != blockID {
			t.Fatalf("expected one preserved card, got %+v (%v)", cards, err)
		}
	}
	verify(name)
	const expectedName = "Recovered deck metadata"
	writeMsgpack(t, filepath.Join(legacy, name+".deck"), riff.Deck{
		ID: name, Name: expectedName, Algo: riff.AlgoFSRS, Created: replayReview, Updated: replayReview + 86400000,
	})
	verify(expectedName)
	after, err := os.ReadFile(cardsFile)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("legacy card data was modified: %v", err)
	}
}
