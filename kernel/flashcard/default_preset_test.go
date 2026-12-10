// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"testing"
)

func TestDefaultPresetProtectsDeletionAndRestoresHistoricalTombstone(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	preset := testSchedulerPreset(legacyPresetID, false, false)
	preset.Name = "Renamed preset"
	applyGenerationEntities(t, ctx, store, "test-original-preset", 1, preset)

	current, found, err := store.projection.CurrentEntity(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil || !found {
		t.Fatalf("original default preset unavailable: %+v, %v", current, err)
	}
	_, err = store.MutateEntities(ctx, "test-denied", []EntityMutation{{
		EntityType: EntitySchedulerPreset, EntityID: legacyPresetID, ExpectedRevisionID: current.RevisionID,
		Deleted: true, UpdatedAt: 2,
	}})
	if !errors.Is(err, errDeleteDefaultPreset) {
		t.Fatalf("expected protected default preset, got %v", err)
	}

	tombstone, err := NewOperationEntityRevision("test-old-deletion", EntitySchedulerPreset, legacyPresetID,
		[]string{current.RevisionID}, 2, true, struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "test-old-deletion", []Change{{Kind: RecordEntityRevision, Revision: &tombstone}}); err != nil {
		t.Fatal(err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	restored, found, err := store.projection.CurrentEntity(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil || !found || restored.Deleted || string(restored.Payload) != string(current.Payload) {
		t.Fatalf("deleted preset was not restored with original values: %+v, %v", restored, err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	rebuilt, found, err := store.projection.CurrentEntity(ctx, EntitySchedulerPreset, legacyPresetID)
	if err != nil || !found || rebuilt.RevisionID != restored.RevisionID {
		t.Fatalf("repair was not durable across rebuild: %+v, %v", rebuilt, err)
	}
}

func TestSchedulerPresetEditValidatesNewValuesAndPreservesOldValues(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	preset := testSchedulerPreset("old-preset", true, false)
	preset.RequestRetention = 1
	preset.MaximumInterval = 40000
	applyGenerationEntities(t, ctx, store, "old-preset", 1, preset)
	edit := func(operationID string, value SchedulerPreset) error {
		_, err := store.MutateEntities(ctx, operationID, []EntityMutation{{EntityID: value.ID,
			EntityType: EntitySchedulerPreset, UpdatedAt: 2, Payload: mustRawJSON(t, value)}})
		return err
	}
	preset.Name = "Renamed"
	if err := edit("rename-old-preset", preset); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []SchedulerPreset{
		func() SchedulerPreset { value := preset; value.RequestRetention = 0.875; return value }(),
		func() SchedulerPreset { value := preset; value.MaximumInterval = 36501; return value }(),
		func() SchedulerPreset { value := preset; value.ID = "new-invalid"; return value }(),
	} {
		if err := edit("invalid-preset-parameters", invalid); err == nil {
			t.Fatalf("invalid preset was saved: %+v", invalid)
		}
	}
	preset.RequestRetention, preset.MaximumInterval = 0.99, 36500
	if err := edit("fix-old-preset", preset); err != nil {
		t.Fatal(err)
	}
}
