// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestManageCardsPersistsAuditedStateAndMetadataChanges(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	createdAt := int64(1786431600000)
	schemaID := "schema-management"
	templateID := "template-management"
	source := testGenerationSource("source-management", schemaID, "qa", json.RawMessage(`{}`))
	preset := testSchedulerPreset("preset-management", false, false)
	source.DefaultPresetID = preset.ID
	applyGenerationEntities(t, ctx, store, "setup-management", createdAt,
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), source, preset)
	if _, err := store.ReconcileSourceCards(ctx, "reconcile-management", source.ID, createdAt); err != nil {
		t.Fatal(err)
	}
	cardID := GeneratedCardID(source.ID, templateID, "forward")
	stateRevision, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, cardID)
	if err != nil || !found {
		t.Fatalf("review state was not found: found=%v err=%v", found, err)
	}
	suspendRequest := CardManagementRequest{
		OperationID: "manage-suspend", CardIDs: []string{cardID}, Action: CardActionSuspend,
		ChangedAt: createdAt + 100, ExpectedStateRevisions: map[string]string{cardID: stateRevision.RevisionID},
	}
	suspended, err := store.ManageCards(ctx, suspendRequest)
	if err != nil {
		t.Fatal(err)
	}
	if !suspended.States[cardID].Suspended || len(suspended.Events) != 1 {
		t.Fatalf("unexpected suspend result: %#v", suspended)
	}
	retry, err := store.ManageCards(ctx, suspendRequest)
	if err != nil || retry.Batch.BatchID != suspended.Batch.BatchID {
		t.Fatalf("suspend retry was not idempotent: result=%#v err=%v", retry, err)
	}
	conflicting := suspendRequest
	conflicting.Action = CardActionResume
	if _, err = store.ManageCards(ctx, conflicting); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("expected conflicting management retry, got %v", err)
	}

	buriedUntil := createdAt + 86400000
	buried, err := store.ManageCards(ctx, CardManagementRequest{
		OperationID: "manage-bury", CardIDs: []string{cardID}, Action: CardActionBury,
		ChangedAt: createdAt + 200, BuriedUntil: buriedUntil, Reason: "manual",
	})
	if err != nil {
		t.Fatal(err)
	}
	if buried.States[cardID].BuriedUntil != buriedUntil || buried.States[cardID].BuriedReason != "manual" {
		t.Fatalf("unexpected buried state: %#v", buried.States[cardID])
	}
	setReviewStateForTest(t, ctx, store, "prepare-management-reset", cardID, createdAt+300, createdAt+5000, 7)
	reset, err := store.ManageCards(ctx, CardManagementRequest{
		OperationID: "manage-reset", CardIDs: []string{cardID}, Action: CardActionReset, ChangedAt: createdAt + 400,
	})
	if err != nil {
		t.Fatal(err)
	}
	resetState := reset.States[cardID]
	if resetState.State != "new" || resetState.Reps != 0 || !resetState.Suspended ||
		resetState.BuriedUntil != buriedUntil {
		t.Fatalf("reset did not preserve independent availability state: %#v", resetState)
	}
	flagged, err := store.ManageCards(ctx, CardManagementRequest{
		OperationID: "manage-flag", CardIDs: []string{cardID}, Action: CardActionSetFlag,
		ChangedAt: createdAt + 500, Flag: 7,
	})
	if err != nil || flagged.Cards[cardID].Flag != 7 {
		t.Fatalf("card flag was not updated: result=%#v err=%v", flagged, err)
	}
	history, err := store.Projection().CardHistory(ctx, cardID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 4 {
		t.Fatalf("management history is incomplete: %#v", history)
	}
	for _, event := range history {
		if event.EventType != EventCardStateChanged {
			t.Fatalf("unexpected event in management-only history: %#v", event)
		}
	}
}

func TestManageCardsRejectsWholeBatchWhenOneCardIsMissing(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	createdAt := int64(1786431600000)
	schemaID := "schema-management-atomic"
	templateID := "template-management-atomic"
	source := testGenerationSource("source-management-atomic", schemaID, "qa", json.RawMessage(`{}`))
	preset := testSchedulerPreset("preset-management-atomic", false, false)
	source.DefaultPresetID = preset.ID
	applyGenerationEntities(t, ctx, store, "setup-management-atomic", createdAt,
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), source, preset)
	if _, err := store.ReconcileSourceCards(ctx, "reconcile-management-atomic", source.ID, createdAt); err != nil {
		t.Fatal(err)
	}
	cardID := GeneratedCardID(source.ID, templateID, "forward")
	before, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, cardID)
	if err != nil || !found {
		t.Fatalf("review state was not found: found=%v err=%v", found, err)
	}
	if _, err = store.ManageCards(ctx, CardManagementRequest{
		OperationID: "manage-atomic", CardIDs: []string{cardID, "missing-card"},
		Action: CardActionSuspend, ChangedAt: createdAt + 100,
	}); !errors.Is(err, ErrEntityNotFound) {
		t.Fatalf("expected missing card error, got %v", err)
	}
	after, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, cardID)
	if err != nil || !found || after.RevisionID != before.RevisionID {
		t.Fatalf("rejected batch changed its valid card: before=%s after=%s err=%v", before.RevisionID,
			after.RevisionID, err)
	}
}

func TestManageCardsMarksPendingEditsWithoutOverwritingNotesOrSchedule(t *testing.T) {
	ctx := context.Background()
	store, cardID, siblingID, now := editLaterTestCards(t)
	marked, err := store.SetCardEditLater(ctx, SetCardEditLaterRequest{
		OperationID: "mark-one", CardID: cardID, Enabled: true, Note: "Keep this note", ChangedAt: now + 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	before, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, siblingID)
	if err != nil || !found {
		t.Fatalf("review state missing: found=%v err=%v", found, err)
	}
	request := CardManagementRequest{
		OperationID: "mark-batch", CardIDs: []string{cardID, siblingID}, Action: CardActionEditLater, ChangedAt: now + 2,
	}
	result, err := store.ManageCards(ctx, request)
	if err != nil || len(result.Cards) != 1 || len(result.States) != 0 {
		t.Fatalf("mark batch: result=%#v err=%v", result, err)
	}
	if pending := result.Cards[siblingID].EditLater; pending == nil || pending.Note != "" || pending.UpdatedAt != request.ChangedAt {
		t.Fatalf("new pending edit is incorrect: %#v", pending)
	}
	current, found, err := store.Projection().CurrentEntity(ctx, EntityCard, cardID)
	if err != nil || !found || current.RevisionID != marked.RevisionID {
		t.Fatalf("existing note revision changed: current=%#v err=%v", current, err)
	}
	after, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, siblingID)
	if err != nil || !found || after.RevisionID != before.RevisionID {
		t.Fatalf("marking changed the review state: current=%#v err=%v", after, err)
	}
	retry, err := store.ManageCards(ctx, request)
	if err != nil || retry.Batch.BatchID != result.Batch.BatchID {
		t.Fatalf("retry created a second batch: result=%#v err=%v", retry, err)
	}
}

func TestDeleteReviewSetPreservesCardsAndCompletedSessionHistory(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	if _, err := store.CreateLegacyReviewSet(ctx, "delete-review-set-setup", "delete-deck", "Delete Set",
		now, 20, 200); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddLegacyQuickCards(ctx, "delete-review-set-card", "delete-deck", []string{"delete-block"},
		now+1); err != nil {
		t.Fatal(err)
	}
	reviewSetID := LegacyReviewSetID("delete-deck")
	endedAt := now + 1
	session := StudySession{ID: "completed-review-set-session", ReviewSetID: reviewSetID,
		ReviewMode: "normal", Status: "completed", Seed: "seed", SelectionDigest: "digest", StartedAt: now,
		EndedAt: &endedAt}
	if _, err := store.MutateEntities(ctx, "completed-review-set-session", []EntityMutation{{
		EntityType: EntityStudySession, EntityID: session.ID, UpdatedAt: endedAt, Payload: mustRawJSON(t, session),
	}}); err != nil {
		t.Fatal(err)
	}
	revision, found, err := store.Projection().CurrentEntity(ctx, EntityReviewSet, reviewSetID)
	if err != nil || !found {
		t.Fatalf("review set was not found: found=%v err=%v", found, err)
	}
	if _, err = store.DeleteReviewSet(ctx, "delete-review-set", reviewSetID, revision.RevisionID,
		now+2); err != nil {
		t.Fatal(err)
	}
	deletedRevision, found, err := store.Projection().CurrentEntity(ctx, EntityReviewSet, reviewSetID)
	if err != nil || !found || !deletedRevision.Deleted {
		t.Fatalf("review set was not deleted: found=%v revision=%+v err=%v", found, deletedRevision, err)
	}
	if _, found, err = store.Projection().CurrentEntity(ctx, EntityCard,
		LegacyQuickCardID("delete-block")); err != nil || !found {
		t.Fatalf("review set deletion removed a shared card: found=%v err=%v", found, err)
	}
	if _, found, err = store.Projection().CurrentEntity(ctx, EntityStudySession, session.ID); err != nil || !found {
		t.Fatalf("review set deletion removed completed session history: found=%v err=%v", found, err)
	}
}

func TestDeleteReviewSetAbandonsOnlyItsActiveSessions(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	for _, deck := range []string{"target", "other"} {
		if _, err := store.CreateLegacyReviewSet(ctx, "create-"+deck, deck, deck, now, 20, 200); err != nil {
			t.Fatal(err)
		}
		if _, err := store.AddLegacyQuickCards(ctx, "add-"+deck, deck, []string{"shared"}, now+1); err != nil {
			t.Fatal(err)
		}
	}
	setID, cardID := LegacyReviewSetID("target"), LegacyQuickCardID("shared")
	start := func(id, setID string, at int64) {
		t.Helper()
		queue, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start-" + id,
			SessionID: id, ReviewSetID: setID, Now: at, NewLimit: 20, ReviewLimit: 200})
		if err != nil || len(queue.SessionCards) != 1 || queue.SessionCards[0].CardID != cardID {
			t.Fatalf("start %s: %+v, %v", id, queue.SessionCards, err)
		}
	}
	start("remote", setID, now+1000)
	start("local", setID, now+2)
	start("unrelated", LegacyReviewSetID("other"), now+2)
	start("global", "", now+2)
	review, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "rate", SessionID: "local",
		ReviewSetID: setID, CardID: cardID, Rating: ReviewGood, ReviewedAt: now + 3, ReviewMode: "normal"})
	if err != nil || review.AfterState == nil {
		t.Fatalf("review failed: %+v, %v", review, err)
	}
	deletedAt := now + 4
	if _, err = store.DeleteReviewSet(ctx, "stale", setID, "outdated", deletedAt); !errors.Is(err, ErrRevisionConflict) {
		t.Fatalf("expected stale deck revision to be rejected: %v", err)
	}
	expected := OperationRevisionID("create-target", EntityReviewSet, setID)
	result, err := store.DeleteReviewSet(ctx, "delete", setID, expected, deletedAt)
	if err != nil {
		t.Fatal(err)
	}
	// 两个会话、一个成员关系和卡包应在同一批次中更新，重建后仍保留原评分和排期。
	if len(result.Revisions) != 4 {
		t.Fatalf("unexpected deletion batch: %+v", result.Revisions)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	for id, endedAt := range map[string]int64{"remote": now + 1000, "local": deletedAt} {
		revision, found, err := store.Projection().CurrentEntity(ctx, EntityStudySession, id)
		var session StudySession
		if err != nil || !found || revision.Deleted || decodeStrictJSON(revision.Payload, &session) != nil ||
			session.Status != "abandoned" || session.EndedAt == nil || *session.EndedAt != endedAt ||
			session.ReviewSetID != setID || revision.RevisionID != OperationRevisionID("delete", EntityStudySession, id) {
			t.Fatalf("unexpected session %s after deletion: %+v, %v", id, session, err)
		}
	}
	for _, id := range []string{"unrelated", "global"} {
		if _, err = store.requireActiveSession(ctx, id, "", ""); err != nil {
			t.Fatalf("unrelated session %s was interrupted: %v", id, err)
		}
	}
	cards, err := store.Projection().LegacyQuickCards(ctx, "other")
	if err != nil || len(cards) != 1 || cards[0].ReviewState.StateRevisionID != review.AfterState.StateRevisionID {
		t.Fatalf("shared card schedule changed: %+v, %v", cards, err)
	}
	history, err := store.Projection().CardHistory(ctx, cardID, 0, 0)
	if err != nil || len(history) != 1 || history[0].EventID != review.Event.EventID {
		t.Fatalf("review history changed: %+v, %v", history, err)
	}
}

func TestManageCardsRemovesOnlySelectedCardsAndKeepsReviewData(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	source := testGenerationSource("source-batch-remove", "schema-batch-remove", "qa", json.RawMessage("{}"))
	source.DefaultPresetID = "preset-batch-remove"
	templates := []string{"first-template", "second-template", "third-template"}
	applyGenerationEntities(t, ctx, store, "setup-batch-remove", 100,
		testGenerationSchema(source.SchemaID, templates),
		testGenerationTemplate(templates[0], source.SchemaID, GenerationStatic, "forward", true),
		testGenerationTemplate(templates[1], source.SchemaID, GenerationStatic, "reverse", true),
		testGenerationTemplate(templates[2], source.SchemaID, GenerationStatic, "other", true), source,
		testSchedulerPreset(source.DefaultPresetID, false, false))
	if _, err := store.ReconcileSourceCards(ctx, "generate-batch-remove", source.ID, 100); err != nil {
		t.Fatal(err)
	}
	first := GeneratedCardID(source.ID, templates[0], "forward")
	second := GeneratedCardID(source.ID, templates[1], "reverse")
	sibling := GeneratedCardID(source.ID, templates[2], "other")
	readRevision := func(entityType EntityType, id string) EntityRevision {
		t.Helper()
		revision, found, err := store.Projection().CurrentEntity(ctx, entityType, id)
		if err != nil || !found {
			t.Fatalf("missing %s %s: %v", entityType, id, err)
		}
		return revision
	}
	setReviewStateForTest(t, ctx, store, "prepare-remove", first, 110, 1000, 3)
	beforeReview := readRevision(EntityReviewState, first)
	beforeSibling := readRevision(EntityCard, sibling)
	beforeSource := readRevision(EntityCardSource, source.ID)
	flag := CardManagementRequest{OperationID: "flag-before-remove", CardIDs: []string{first},
		Action: CardActionSetFlag, ChangedAt: 120, Flag: 2}
	if _, err := store.ManageCards(ctx, flag); err != nil {
		t.Fatal(err)
	}
	remove := CardManagementRequest{OperationID: "remove-selected", CardIDs: []string{first, second},
		Action: CardActionRemove, ChangedAt: 130}
	result, err := store.ManageCards(ctx, remove)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Cards) != 2 || len(result.States) != 0 || len(result.Events) != 2 {
		t.Fatalf("unexpected batch removal result: %#v", result)
	}
	retry, err := store.ManageCards(ctx, remove)
	if err != nil || retry.Batch.BatchID != result.Batch.BatchID {
		t.Fatalf("removal retry changed the batch: %#v, %v", retry, err)
	}
	if _, err = store.ReconcileSourceCards(ctx, "regenerate-after-remove", source.ID, 140); err != nil {
		t.Fatal(err)
	}
	for _, id := range remove.CardIDs {
		var card Card
		revision := readRevision(EntityCard, id)
		if err = decodeStrictJSON(revision.Payload, &card); err != nil || card.GenerationStatus != GenerationDeleted {
			t.Fatalf("removed card returned after regeneration: %#v, %v", card, err)
		}
	}
	if readRevision(EntityCard, sibling).RevisionID != beforeSibling.RevisionID ||
		readRevision(EntityCardSource, source.ID).RevisionID != beforeSource.RevisionID ||
		readRevision(EntityReviewState, first).RevisionID != beforeReview.RevisionID {
		t.Fatal("removal changed the sibling, source or review state")
	}
	cards, err := store.Projection().SearchCards(ctx, nil, CardSearchOptions{Now: 140})
	if err != nil || len(cards) != 1 || cards[0].Card.ID != sibling {
		t.Fatalf("default search did not keep exactly the unchecked card: %#v, %v", cards, err)
	}
	history, err := store.Projection().CardHistory(ctx, first, 0, 0)
	if err != nil || len(history) != 2 {
		t.Fatalf("the existing card history and new removal event were not both retained: %#v, %v", history, err)
	}
}
