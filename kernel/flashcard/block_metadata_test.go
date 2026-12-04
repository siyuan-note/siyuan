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

func TestReplaceFlashcardBlockMetadataUpdatesChangedInputs(t *testing.T) {
	projection, err := OpenProjection(filepath.Join(t.TempDir(), "projection.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer projection.Close()
	ctx := context.Background()
	metadata := []BlockMetadata{{BlockID: "block", NotebookID: "notebook", RootID: "document",
		Path: "/document.sy", HPath: "/Document", Content: "Original"}}
	availability := map[string]bool{"source": true}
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
	metadata[0].Content = "Updated"
	replace()
	assertState("Updated", true)
	availability["source"] = false
	replace()
	assertState("Updated", false)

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
