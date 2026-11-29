// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
)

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
