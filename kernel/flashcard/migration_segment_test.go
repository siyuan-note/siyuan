// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/riff"
)

func TestLegacyMigrationExceedsSegmentSize(t *testing.T) {
	ctx := context.Background()
	legacyRoot := t.TempDir()
	const deckID, legacyCardID = "large-migration", "legacy-card"
	const lastReview = 1785900000000
	deck := riff.Deck{ID: deckID, Name: "Large migration", Algo: riff.AlgoFSRS,
		Created: 1785000000000, Updated: 1786000000000}
	writeMsgpack(t, filepath.Join(legacyRoot, deckID+".deck"), deck)
	writeMsgpack(t, filepath.Join(legacyRoot, deckID+".cards"), map[string]*riff.FSRSCard{
		legacyCardID: legacyFSRSCard(legacyCardID, "block-large-migration", lastReview, 3),
	})
	const reviewCount = 26
	logs := make([]*riff.Log, reviewCount)
	for index := range logs {
		logs[index] = &riff.Log{ID: fmt.Sprintf("log-%d", index), CardID: legacyCardID, Rating: riff.Good,
			ScheduledDays: 3, ElapsedDays: 2, Reviewed: int64(1785900000 + index), State: riff.Review}
	}
	writeMsgpack(t, filepath.Join(legacyRoot, "logs", "202608.msgpack"), logs)
	plan, err := PrepareLegacyMigration(ctx, legacyRoot, preparingMigrationTestOptions())
	if err != nil {
		t.Fatal(err)
	}
	if plan.Report.ReviewEvents != reviewCount {
		t.Fatalf("prepared %d reviews, want %d", plan.Report.ReviewEvents, reviewCount)
	}

	root := filepath.Join(legacyRoot, "v2")
	path := filepath.Join(t.TempDir(), "source.db")
	const segmentLimit = 4096
	source, err := OpenStore(ctx, root, path, "device-a", &JournalOptions{WriterID: testWriterA, MaxSegmentBytes: segmentLimit})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = source.Close() })
	first, err := source.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil || first.Status.State != MigrationStateActive {
		t.Fatalf("large migration state=%s err=%v", first.Status.State, err)
	}
	if err = source.Close(); err != nil {
		t.Fatal(err)
	}

	segmentsDir := filepath.Join(root, "writers", testWriterA, "segments")
	segments, err := filepath.Glob(filepath.Join(segmentsDir, "*.json"))
	if err != nil || len(segments) != 1 {
		t.Fatalf("prepare and activate should share one sealed segment, got %v: %v", segments, err)
	}
	encoded, err := os.ReadFile(segments[0])
	if err != nil {
		t.Fatal(err)
	}
	var descriptor migrationSegmentDescriptor
	if err = decodeStrictJSON(encoded, &descriptor); err != nil || descriptor.Size <= segmentLimit {
		t.Fatalf("missing multipart migration descriptor: %+v %v", descriptor, err)
	}
	if err = decodeStrictJSON(encoded, &Segment{}); err == nil {
		t.Fatal("the ordinary segment format accepted a multipart descriptor")
	}
	parts, err := filepath.Glob(filepath.Join(segmentsDir, "*.flashcard-migration"))
	if err != nil || len(parts) < 2 {
		t.Fatalf("expected migration parts, got %v: %v", parts, err)
	}
	for _, part := range parts {
		info, statErr := os.Stat(part)
		if statErr != nil || info.Size() > segmentLimit {
			t.Fatalf("migration part exceeded the physical segment limit: %s %v", part, statErr)
		}
	}

	receiverWorkspace := t.TempDir()
	receiverRoot := filepath.Join(receiverWorkspace, "v2")
	copyMigrationWriter(t, receiverRoot, root, testWriterA)
	receiverPath := filepath.Join(receiverWorkspace, "receiver.db")
	receiverSegments := filepath.Join(receiverRoot, "writers", testWriterA, "segments")
	descriptorPath := filepath.Join(receiverSegments, filepath.Base(segments[0]))
	if err = os.Remove(descriptorPath); err != nil {
		t.Fatal(err)
	}
	pending, err := OpenStore(ctx, receiverRoot, receiverPath, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pending.Close() })
	status, err := pending.LegacyMigrationStatus(ctx)
	if err != nil || status.State != MigrationStateLegacy {
		t.Fatalf("unpublished parts changed migration state: %s (%v)", status.State, err)
	}
	missingPart := filepath.Join(receiverSegments, filepath.Base(parts[len(parts)-1]))
	part, err := os.ReadFile(missingPart)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Remove(missingPart); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(descriptorPath, encoded, 0600); err != nil {
		t.Fatal(err)
	}
	if err = pending.Refresh(ctx); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("receiver accepted a partially synced migration: %v", err)
	}
	if err = os.WriteFile(missingPart, part, 0600); err != nil {
		t.Fatal(err)
	}
	receiver, err := OpenStore(ctx, receiverRoot, receiverPath, "device-b", &JournalOptions{WriterID: testWriterB})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = receiver.Close() })
	status, err = receiver.LegacyMigrationStatus(ctx)
	if err != nil || status.State != MigrationStateActive {
		t.Fatalf("synced migration state=%s err=%v", status.State, err)
	}

	retried, err := receiver.ActivateLegacyMigration(ctx, legacyRoot, plan)
	if err != nil || retried.PreparedBatch.BatchID != first.PreparedBatch.BatchID ||
		retried.ActivationBatch.BatchID != first.ActivationBatch.BatchID {
		t.Fatalf("migration retry should reuse both synced batches: %v", err)
	}
	if err = VerifyLegacyMigrationInputs(legacyRoot, plan.InputFiles); err != nil {
		t.Fatal(err)
	}
	cards, err := receiver.projection.LegacyQuickCards(ctx, deckID)
	if err != nil || len(cards) != 1 || cards[0].ReviewState.Due != lastReview+86400000 ||
		cards[0].ReviewState.Reps != 3 {
		t.Fatalf("migration did not preserve the card and its schedule: %+v (%v)", cards, err)
	}
	var count int
	if err = receiver.projection.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM review_events").Scan(&count); err != nil || count != reviewCount {
		t.Fatalf("migration review count = %d, want %d: %v", count, reviewCount, err)
	}

	part[0] ^= 1
	if err = os.WriteFile(missingPart, part, 0600); err != nil {
		t.Fatal(err)
	}
	if err = receiver.Refresh(ctx); !errors.Is(err, ErrCorruptSegment) {
		t.Fatalf("cached descriptor skipped part integrity check: %v", err)
	}
}
