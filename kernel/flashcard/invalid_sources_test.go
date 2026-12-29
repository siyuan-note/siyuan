// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"testing"
)

func TestInvalidSourcesRevalidateAndPreserveState(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 100)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "cleanup-create",
		BlockIDs: []string{"missing", "restored", "closed", "unknown", "active", "stale"}, CreatedAt: 101})
	if err != nil {
		t.Fatal(err)
	}
	states := map[string]BlockPresence{"missing": BlockMissing, "restored": BlockMissing,
		"closed": BlockClosed, "unknown": BlockUnknown, "active": BlockPresent, "stale": BlockMissing}
	resolve := func(context.Context, []string) (map[string]BlockPresence, error) { return states, nil }
	preview, err := store.InspectInvalidSources(ctx, resolve)
	if err != nil || len(preview.Sources) != 5 {
		t.Fatalf("preview: %+v %v", preview, err)
	}
	var missing InvalidSource
	for _, source := range preview.Sources {
		if source.BlockIDs[0] == "missing" {
			missing = source
		}
	}
	if missing.CardCount != 1 || missing.Reason != BlockMissing {
		t.Fatalf("missing: %+v", missing)
	}
	var cardID string
	for _, id := range created.CardIDs {
		revision, _, _ := store.projection.CurrentEntity(ctx, EntityCard, id)
		var card Card
		if err = decodeStrictJSON(revision.Payload, &card); err != nil {
			t.Fatal(err)
		}
		if card.SourceID == missing.SourceID {
			cardID = id
		}
	}
	setReviewStateForTest(t, ctx, store, "cleanup-schedule", cardID, 110, 500, 3)
	cardBefore, _, _ := store.projection.CurrentEntity(ctx, EntityCard, cardID)
	stateBefore, _, _ := store.projection.CurrentEntity(ctx, EntityReviewState, cardID)
	states["restored"] = BlockPresent
	for index := range preview.Sources {
		if preview.Sources[index].BlockIDs[0] == "stale" {
			preview.Sources[index].RevisionID = "outdated"
		}
	}
	request := DeleteInvalidSourcesRequest{OperationID: "cleanup-delete", Sources: preview.Sources, ChangedAt: 120}
	deleted, err := store.DeleteInvalidSources(ctx, request, resolve)
	if err != nil || !reflect.DeepEqual(deleted.Deleted, []string{missing.SourceID}) || len(deleted.Skipped) != 4 {
		t.Fatalf("cleanup deleted unsafe sources: %+v %v", deleted, err)
	}
	cardAfter, _, _ := store.projection.CurrentEntity(ctx, EntityCard, cardID)
	stateAfter, _, _ := store.projection.CurrentEntity(ctx, EntityReviewState, cardID)
	if !reflect.DeepEqual(cardBefore, cardAfter) || !reflect.DeepEqual(stateBefore, stateAfter) {
		t.Fatal("cleanup changed card or schedule")
	}
	if _, err = store.DeleteInvalidSources(ctx, request, func(context.Context, []string) (map[string]BlockPresence, error) {
		return nil, errors.New("retry should use journal")
	}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "cleanup-restore",
		SourceID: missing.SourceID, Action: SourceActionRestore, ChangedAt: 130}); err != nil {
		t.Fatal(err)
	}
	assertReviewStateForTest(t, ctx, store, cardID, 500, 3)
}

func TestInvalidSourcesRequiredReferencesAndAtomicFailure(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyGenerationEntities(t, ctx, store, "cleanup-preset", 1, testSchedulerPreset(legacyPresetID, false, false))
	_, err := store.CreateBasicSource(ctx, BasicSourceRequest{OperationID: "cleanup-basic", SourceID: "source-basic",
		BlockIDs: []string{"question", "answer"}, Direction: BasicDirectionBidirectional, CreatedAt: 100})
	if err != nil {
		t.Fatal(err)
	}
	states := map[string]BlockPresence{"question": BlockPresent, "answer": BlockMissing}
	resolve := func(context.Context, []string) (map[string]BlockPresence, error) { return states, nil }
	report, err := store.InspectInvalidSources(ctx, resolve)
	if err != nil || len(report.Sources) != 1 || report.Sources[0].CardCount != 2 || report.Sources[0].Reason != BlockMissing {
		t.Fatalf("required answer was not detected: %+v %v", report, err)
	}
	request := DeleteInvalidSourcesRequest{OperationID: "cleanup-basic-delete", Sources: report.Sources, ChangedAt: 110}
	before, _, _ := store.projection.CurrentEntity(ctx, EntityCardSource, "source-basic")
	if _, err = store.DeleteInvalidSources(ctx, request, func(context.Context, []string) (map[string]BlockPresence, error) {
		return nil, errors.New("read failure")
	}); err == nil {
		t.Fatal("scan failure ignored")
	}
	after, _, _ := store.projection.CurrentEntity(ctx, EntityCardSource, "source-basic")
	if !reflect.DeepEqual(before, after) {
		t.Fatal("scan failure changed source")
	}
	states["question"] = BlockClosed
	report, err = store.InspectInvalidSources(ctx, resolve)
	if err != nil || report.Sources[0].Reason != BlockClosed {
		t.Fatalf("closed dependency was not protected: %+v %v", report, err)
	}
	delete(states, "question")
	report, err = store.InspectInvalidSources(ctx, resolve)
	if err != nil || report.Sources[0].Reason != BlockUnknown {
		t.Fatalf("unknown dependency was not protected: %+v %v", report, err)
	}
	states["question"] = BlockPresent
	stale := request
	stale.Sources = append([]InvalidSource(nil), request.Sources...)
	stale.Sources[0].CardCount++
	if result, err := store.DeleteInvalidSources(ctx, stale, resolve); err != nil || len(result.Deleted) != 0 {
		t.Fatalf("changed card count was not protected: %+v %v", result, err)
	}
	stale.Sources[0] = request.Sources[0]
	stale.Sources[0].BlockIDs = []string{"old-reference"}
	if result, err := store.DeleteInvalidSources(ctx, stale, resolve); err != nil || len(result.Deleted) != 0 {
		t.Fatalf("changed references were not protected: %+v %v", result, err)
	}
	var refID string
	if err = store.projection.db.QueryRowContext(ctx, `SELECT id FROM card_source_refs WHERE source_id = ? LIMIT 1`, "source-basic").Scan(&refID); err != nil {
		t.Fatal(err)
	}
	if _, err = store.projection.db.ExecContext(ctx, `INSERT INTO entity_conflicts
		(entity_type, entity_id, revision_id, selected_revision_id, detected_at) VALUES (?, ?, 'conflict', 'selected', 100)`,
		EntityCardSourceRef, refID); err != nil {
		t.Fatal(err)
	}
	if result, err := store.DeleteInvalidSources(ctx, request, resolve); err != nil || len(result.Deleted) != 0 {
		t.Fatalf("conflicted reference was not protected: %+v %v", result, err)
	}
	if _, err = store.projection.db.ExecContext(ctx, `DELETE FROM entity_conflicts`); err != nil {
		t.Fatal(err)
	}
	request.Sources = append(request.Sources, request.Sources[0])
	result, err := store.DeleteInvalidSources(ctx, request, resolve)
	if err != nil || len(result.Deleted) != 1 {
		t.Fatalf("duplicate source not deduplicated: %+v %v", result, err)
	}
}

func TestInvalidSourcesReferenceIssuesAreReadOnly(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyGenerationEntities(t, ctx, store, "preset", 1, testSchedulerPreset(legacyPresetID, false, false))
	ids := map[string][]string{}
	for _, id := range []string{"healthy", "template", "mismatch", "schema", "ref", "orphan", "empty", "deleted", "state"} {
		created, err := store.CreateBasicSource(ctx, BasicSourceRequest{OperationID: "create-" + id, SourceID: id,
			BlockIDs: []string{id + "-question", id + "-answer"}, Direction: BasicDirectionBidirectional, CreatedAt: 100})
		if err != nil || len(created.Cards.Created) != 2 {
			t.Fatalf("create %s: %+v %v", id, created, err)
		}
		ids[id] = created.Cards.Created
		slices.Sort(ids[id])
	}
	resolve := func(_ context.Context, blocks []string) (map[string]BlockPresence, error) {
		states := map[string]BlockPresence{}
		for _, block := range blocks {
			states[block] = BlockMissing
		}
		return states, nil
	}
	preview, err := store.InspectInvalidSources(ctx, resolve)
	if err != nil || len(preview.Sources) != len(ids) || len(preview.ReferenceIssues) != 0 {
		t.Fatalf("preview: %+v %v", preview, err)
	}
	// 模拟同步期间引用未到齐，卡源版本和卡片数量均未变化。
	exec := func(query string) {
		t.Helper()
		if _, err := store.projection.db.ExecContext(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = store.projection.db.ExecContext(ctx, `DELETE FROM review_states WHERE card_id = ?
		OR card_id IN (SELECT id FROM cards WHERE source_id IN ('empty','deleted'))`, ids["state"][0]); err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE cards SET template_id = 'absent' WHERE source_id IN ('template', 'deleted')`)
	exec(`UPDATE card_sources SET status = 'deleted' WHERE id = 'deleted'`)
	exec(`UPDATE cards SET source_id = 'absent' WHERE source_id = 'orphan'`)
	exec(`UPDATE card_sources SET schema_id = 'absent' WHERE id = 'mismatch'`)
	exec(`UPDATE card_sources SET primary_ref_id = (SELECT primary_ref_id FROM card_sources WHERE id = 'healthy') WHERE id = 'ref'`)
	exec(`UPDATE cards SET generation_status = 'deleted', template_id = 'absent' WHERE source_id = 'empty'`)
	exec(`UPDATE card_sources SET primary_ref_id = 'absent' WHERE id = 'empty'`)
	exec(`UPDATE card_sources SET schema_id = 'absent' WHERE id = 'schema'`)
	exec(`UPDATE cards SET template_id = 'absent' WHERE source_id = 'schema'`)
	before := len(store.journal.Batches())
	report, err := store.InspectInvalidSources(ctx, resolve)
	want := []CardReferenceIssue{
		{SourceID: "absent", Reason: "missingSource", CardIDs: ids["orphan"]},
		{SourceID: "empty", Reason: "missingPrimaryRef", CardIDs: []string{}},
		{SourceID: "mismatch", Reason: "missingSchema", CardIDs: ids["mismatch"]},
		{SourceID: "mismatch", Reason: "schemaMismatch", CardIDs: ids["mismatch"]},
		{SourceID: "ref", Reason: "missingPrimaryRef", CardIDs: ids["ref"]},
		{SourceID: "schema", Reason: "missingSchema", CardIDs: ids["schema"]},
		{SourceID: "schema", Reason: "missingTemplate", CardIDs: ids["schema"]},
		{SourceID: "state", Reason: "missingReviewState", CardIDs: ids["state"][:1]},
		{SourceID: "template", Reason: "missingTemplate", CardIDs: ids["template"]},
	}
	if err != nil || !reflect.DeepEqual(report.ReferenceIssues, want) || len(report.Sources) != 1 || report.Sources[0].SourceID != "healthy" {
		t.Fatalf("unexpected diagnostics: %+v %v", report, err)
	}
	local, err := store.InspectCardReferences(ctx)
	if err != nil || !reflect.DeepEqual(local.ReferenceIssues, want) || len(local.Sources) != 0 {
		t.Fatalf("reference-only inspection: %+v %v", local, err)
	}
	request := DeleteInvalidSourcesRequest{OperationID: "delete-stale", ChangedAt: 110}
	for _, source := range preview.Sources {
		if source.SourceID == "template" || source.SourceID == "state" {
			request.Sources = append(request.Sources, source)
		}
	}
	result, err := store.DeleteInvalidSources(ctx, request, resolve)
	if err != nil || len(result.Deleted) != 0 || !reflect.DeepEqual(result.Skipped, []string{"state", "template"}) || before != len(store.journal.Batches()) {
		t.Fatalf("stale deletion was not blocked: %+v %v", result, err)
	}
	exec(`UPDATE card_sources SET primary_ref_id = (SELECT id FROM card_source_refs WHERE source_id = 'ref' LIMIT 1) WHERE id = 'ref'`)
	refreshed, err := store.InspectInvalidSources(ctx, resolve)
	if err != nil || len(refreshed.ReferenceIssues) != len(want)-1 || len(refreshed.Sources) != 2 {
		t.Fatalf("restored reference: %+v %v", refreshed, err)
	}
}
