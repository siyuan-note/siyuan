// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"testing"
)

func TestFlashcardBlockMetadataInputsTrackCommittedSourceChanges(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	store, err := OpenStore(ctx, filepath.Join(root, "v2"), filepath.Join(root, "projection.db"), "device", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	created, err := store.CreateBasicSource(ctx, BasicSourceRequest{
		OperationID: "create-source", SourceID: "source", BlockIDs: []string{"question", "answer"},
		Direction: BasicDirectionForward, CreatedAt: 1000,
	})
	if err != nil {
		t.Fatal(err)
	}
	projection := store.Projection()
	inputs := func(wantIDs []string, wantStatus string) ([]string, []SourceBlockDependency) {
		t.Helper()
		ids, dependencies, err := projection.BlockMetadataInputs(ctx)
		if err != nil || !slices.Equal(ids, wantIDs) || len(dependencies) != 1 ||
			dependencies[0].SourceID != "source" || dependencies[0].SourceStatus != wantStatus ||
			!slices.Equal(dependencies[0].BlockIDs, wantIDs) {
			t.Fatalf("block metadata inputs: ids=%v, dependencies=%+v, error=%v", ids, dependencies, err)
		}
		return ids, dependencies
	}
	initial := []string{"answer", "question"}
	ids, dependencies := inputs(initial, "active")
	cached := projection.blockMetadataInputs
	ids[0] = "changed by caller"
	dependencies[0].BlockIDs[0] = "changed by caller"
	dependencies[0].SourceStatus = "changed by caller"
	event := fixedEvent("test", "unrelated-event", "unrelated", 1001, "{}")
	if _, err := store.Apply(ctx, "unrelated-operation", []Change{{Kind: RecordEvent, Event: &event}}); err != nil {
		t.Fatal(err)
	}
	inputs(initial, "active")
	if projection.blockMetadataInputs != cached {
		t.Fatal("unrelated event discarded the block reference cache")
	}

	var source CardSource
	if err := json.Unmarshal(created.SourceRevision.Payload, &source); err != nil {
		t.Fatal(err)
	}
	current, found, err := projection.CurrentEntity(ctx, EntityCardSourceRef, source.PrimaryRefID)
	if err != nil || !found {
		t.Fatalf("primary reference found=%t, error=%v", found, err)
	}
	var ref CardSourceRef
	if err := json.Unmarshal(current.Payload, &ref); err != nil {
		t.Fatal(err)
	}
	ref.EntityID = "new-question"
	const operation = "move-reference"
	revision, err := NewOperationEntityRevision(operation, EntityCardSourceRef, current.EntityID,
		[]string{current.RevisionID}, 1002, false, ref)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Apply(ctx, operation, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
		t.Fatal(err)
	}
	changed := []string{"answer", "new-question"}
	_, dependencies = inputs(changed, "active")
	if err := store.ReconcileSourceAvailability(ctx, dependencies, map[string]bool{"source": false}); err != nil {
		t.Fatal(err)
	}
	inputs(changed, "orphaned")
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, _, err := projection.BlockMetadataInputs(canceled); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled context, got %v", err)
	}
}

func TestDueReviewBlockMetadata(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786449600000
	setupQueryFixtures(t, ctx, store, now)
	p := store.Projection()
	metadata := []BlockMetadata{
		{BlockID: "block-query-1", NotebookID: "box", RootID: "doc", Path: "/doc.sy", HPath: "/Doc", Content: "one"},
		{BlockID: "block-query-2", NotebookID: "box", RootID: "doc", Path: "/doc.sy", HPath: "/Doc", Content: "two"},
	}
	check := func(at int64, want []BlockMetadata) {
		t.Helper()
		got, err := p.DueReviewBlockMetadata(ctx, at)
		if err != nil || (got == nil) != (want == nil) || len(got) != len(want) {
			t.Fatalf("at %d: metadata=%+v want %+v err=%v", at, got, want, err)
		}
		for _, m := range want {
			if !slices.Contains(got, m) {
				t.Fatalf("missing %+v in %+v", m, got)
			}
		}
	}
	check(now, nil)
	available := map[string]bool{"source-query-1": true, "source-query-2": true}
	if err := p.ReplaceBlockMetadataAndSourceAvailability(ctx, metadata, available); err != nil {
		t.Fatal(err)
	}
	check(now-1, []BlockMetadata{})
	check(now, metadata[:1])
	check(now+10000, metadata)
	// 即使只有一张选择题到期，动态干扰项也可能读取其他卡源。
	if _, err := p.db.ExecContext(ctx, "UPDATE card_sources SET source_type='choice' WHERE id='source-query-1'"); err != nil {
		t.Fatal(err)
	}
	check(now, nil)
}

func TestReviewBlockMetadataScopesAndInvalidation(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyGenerationEntities(t, ctx, store, "setup-preset", 1, testSchedulerPreset(legacyPresetID, false, false))
	var metadata []BlockMetadata
	var cards []string
	availability := map[string]bool{}
	for _, source := range []string{"first", "second", "unrelated"} {
		ids := []string{source + "-front", source + "-back"}
		_, err := store.CreateBasicSource(ctx, BasicSourceRequest{OperationID: "create-" + source, SourceID: source, BlockIDs: ids,
			Direction: BasicDirectionBidirectional, CreatedAt: 100})
		if err != nil {
			t.Fatal(err)
		}
		availability[source] = true
		for _, id := range ids {
			metadata = append(metadata, BlockMetadata{BlockID: id, NotebookID: "book", RootID: "doc", Path: "/doc.sy", HPath: "/Title", Content: id})
		}
		if source != "unrelated" {
			cards = append(cards, basicCardIDs(source)...)
		}
	}
	projection := store.Projection()
	replace := func(values []BlockMetadata) {
		t.Helper()
		if err := projection.ReplaceBlockMetadataAndSourceAvailability(ctx, values, availability); err != nil {
			t.Fatal(err)
		}
	}
	replace(metadata)
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session", CardIDs: cards,
		ReviewMode: "normal", Now: 1000, NewLimit: 10, ReviewLimit: 10})
	if err != nil || len(session.SessionCards) != 4 {
		t.Fatalf("start session: %d cards, %v", len(session.SessionCards), err)
	}
	check := func(cardID, sessionID string, want []BlockMetadata) {
		t.Helper()
		got, err := projection.ReviewBlockMetadata(ctx, cardID, sessionID)
		if err != nil || len(got) != len(want) {
			t.Fatalf("review metadata: %+v, want %+v, err %v", got, want, err)
		}
		for _, block := range want {
			if !slices.Contains(got, block) {
				t.Fatalf("missing block %+v in %+v", block, got)
			}
		}
	}
	check(cards[0], "", metadata[:2])
	check("", "session", metadata[:4])
	availability["second"] = false
	replace(metadata)
	check(cards[0], "", metadata[:2])
	check("", "session", nil)
	availability["second"] = true
	replace(metadata[1:])
	check(cards[0], "", nil)
	check("", "session", nil)
	metadata[0].Content = "edited"
	replace(metadata)
	check("", "session", metadata[:4])
	// 兼容卡源已恢复、同源卡片仍需从孤立状态恢复的旧数据。
	if _, err := projection.db.ExecContext(ctx, "UPDATE cards SET generation_status = ? WHERE id = ?", GenerationOrphaned, cards[1]); err != nil {
		t.Fatal(err)
	}
	check(cards[0], "", nil)
}

func TestReplaceFlashcardBlockMetadataUpdatesChangedInputs(t *testing.T) {
	projection, err := OpenProjection(filepath.Join(t.TempDir(), "projection.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer projection.Close()
	ctx := context.Background()
	metadata := []BlockMetadata{
		{BlockID: "block", NotebookID: "notebook", RootID: "document",
			Path: "/document.sy", HPath: "/Document", Content: "Original"},
		{BlockID: "untouched", NotebookID: "notebook", RootID: "document",
			Path: "/document.sy", HPath: "/Document", Content: "Untouched"},
		{BlockID: "removed", NotebookID: "notebook", RootID: "document",
			Path: "/document.sy", HPath: "/Document", Content: "Removed"},
	}
	availability := map[string]bool{"source": true, "unchanged": true, "removed": true}
	replace := func() {
		t.Helper()
		if err := projection.ReplaceBlockMetadataAndSourceAvailability(ctx, metadata, availability); err != nil {
			t.Fatal(err)
		}
	}
	assertState := func(content string, available bool) {
		t.Helper()
		var stored string
		err := projection.db.QueryRow("SELECT content FROM block_search_content WHERE block_id = 'block'").Scan(&stored)
		if err != nil || stored != content {
			t.Fatalf("content = %q, error = %v, want %q", stored, err, content)
		}
		if flashcardFTSAvailable {
			err = projection.db.QueryRow("SELECT content FROM block_search_fts WHERE block_id = 'block'").Scan(&stored)
			if err != nil || stored != content {
				t.Fatalf("FTS content = %q, error = %v, want %q", stored, err, content)
			}
		}
		var storedAvailability bool
		err = projection.db.QueryRow("SELECT available FROM source_availability WHERE source_id = 'source'").Scan(&storedAvailability)
		if err != nil || storedAvailability != available {
			t.Fatalf("availability = %t, error = %v, want %t", storedAvailability, err, available)
		}
	}
	replace()
	if _, err = projection.db.Exec(`CREATE TRIGGER protect_untouched_block BEFORE DELETE ON block_metadata
		WHEN old.block_id = 'untouched' BEGIN SELECT RAISE(ABORT, 'untouched block was deleted'); END;
		CREATE TRIGGER protect_untouched_source BEFORE DELETE ON source_availability
		WHEN old.source_id = 'unchanged' BEGIN SELECT RAISE(ABORT, 'untouched source was deleted'); END`); err != nil {
		t.Fatal(err)
	}
	metadata[0].Content = "Updated"
	metadata[0].RootID = "new-document"
	metadata[0].Path = "/new-document.sy"
	metadata = metadata[:2]
	delete(availability, "removed")
	availability["new-source"] = false
	replace()
	assertState("Updated", true)
	var path string
	if err = projection.db.QueryRow("SELECT path FROM block_metadata WHERE block_id = 'block'").Scan(&path); err != nil ||
		path != "/new-document.sy" {
		t.Fatalf("updated path = %q, error = %v", path, err)
	}
	checkRows := func(table, key, id string, want int) {
		t.Helper()
		var count int
		err := projection.db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE "+key+" = ?", id).Scan(&count)
		if err != nil || count != want {
			t.Fatalf("%s has %d rows for %s, want %d, error = %v", table, count, id, want, err)
		}
	}
	checkRows("block_metadata", "block_id", "removed", 0)
	checkRows("block_search_content", "block_id", "removed", 0)
	if flashcardFTSAvailable {
		checkRows("block_search_fts", "block_id", "removed", 0)
		checkRows("block_search_fts", "block_id", "block", 1)
	}
	checkRows("source_availability", "source_id", "removed", 0)
	checkRows("source_availability", "source_id", "new-source", 1)
	availability["source"] = false
	replace()
	assertState("Updated", false)
	if _, err = projection.db.Exec("DROP TRIGGER protect_untouched_block; DROP TRIGGER protect_untouched_source"); err != nil {
		t.Fatal(err)
	}

	if err = projection.ReplaceBlockMetadata(ctx, nil); err != nil {
		t.Fatal(err)
	}
	replace()
	if err = projection.ReplaceSourceAvailability(ctx, map[string]bool{"source": true}); err != nil {
		t.Fatal(err)
	}
	replace()
	assertState("Updated", false)
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err = projection.ReplaceBlockMetadataAndSourceAvailability(canceled, metadata, availability); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled context, got %v", err)
	}
}

func BenchmarkReplaceFlashcardBlockMetadata(b *testing.B) {
	projection, err := OpenProjection(filepath.Join(b.TempDir(), "projection.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer projection.Close()
	ctx := context.Background()
	const count = 4000
	metadata := make([]BlockMetadata, count)
	availability := make(map[string]bool, count)
	for index := range metadata {
		blockID := fmt.Sprintf("block-%04d", index)
		metadata[index] = BlockMetadata{
			BlockID: blockID, NotebookID: "notebook", RootID: "document", Path: "/document.sy",
			HPath: "/Document", Content: "Flashcard question and answer",
		}
		availability[fmt.Sprintf("source-%04d", index)] = true
	}
	if err = projection.ReplaceBlockMetadataAndSourceAvailability(ctx, metadata, availability); err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	for range b.N {
		if err = projection.ReplaceBlockMetadataAndSourceAvailability(ctx, metadata, availability); err != nil {
			b.Fatal(err)
		}
	}
}
