// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"testing"
)

func TestPurgeRemovedSource(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"one", "two"}, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	sourceID, cardID := created.SourceIDs[0], created.CardIDs[0]
	original, _, err := store.projection.CurrentEntity(ctx, EntityCardSource, sourceID)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range created.CardIDs {
		if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "review-" + id, CardID: id, Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + 1}); err != nil {
			t.Fatal(err)
		}
	}
	preview := SourceLifecycleRequest{SourceID: sourceID, Action: "previewPurge"}
	if _, err = store.ManageSourceLifecycle(ctx, preview); err == nil {
		t.Fatal("preview accepted an active source")
	}
	removed, err := store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "remove", SourceID: sourceID, Action: "delete", ChangedAt: now + 2})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{
		SourceID: sourceID, Action: SourceActionPreviewPurgeActive,
	}); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("review preview accepted a removed source", err)
	}
	planned, err := store.ManageSourceLifecycle(ctx, preview)
	if err != nil || planned.PurgePreview == nil || planned.PurgePreview.CardCount != 1 || planned.PurgePreview.ReviewCount != 1 || planned.Batch != nil {
		t.Fatal(planned, err)
	}
	req := SourceLifecycleRequest{OperationID: "purge", SourceID: sourceID, Action: "purge", ChangedAt: now + 3, ExpectedRevision: removed.SourceRevision.RevisionID}
	if _, err = store.ManageSourceLifecycle(ctx, req); err == nil {
		t.Fatal("purged without preview token")
	}
	req.PurgeToken = planned.PurgePreview.Token
	req.ExpectedRevision = original.RevisionID
	if _, err = store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("stale revision", err)
	}
	req.ExpectedRevision = removed.SourceRevision.RevisionID
	result, err := store.ManageSourceLifecycle(ctx, req)
	if err != nil || !result.SourceRevision.Deleted {
		t.Fatal(result, err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "restore", Action: "restore", SourceID: sourceID, ChangedAt: now + 4}); !errors.Is(err, ErrEntityNotFound) {
		t.Fatal("restored purged source", err)
	}
	check := func(projection *Projection) {
		t.Helper()
		cards, err := projection.SearchCards(ctx, nil, CardSearchOptions{Now: now + 5, IncludeInactive: true, IncludeSuspended: true, IncludeBuried: true, IncludePaused: true, IncludeConflicts: true})
		if err != nil || len(cards) != 1 || cards[0].Card.ID != created.CardIDs[1] {
			t.Fatalf("unexpected cards %v, %v", cards, err)
		}
		if versions, err := projection.SourceHistory(ctx, sourceID, 50, 0); err != nil || len(versions) != 0 {
			t.Fatal(versions, err)
		}
		if _, err := projection.SourceHistoryVersion(ctx, sourceID, original.RevisionID); !errors.Is(err, ErrEntityNotFound) {
			t.Fatal("old source revision exposed", err)
		}
		if events, err := projection.CardHistory(ctx, cardID, 50, 0); err != nil || len(events) != 0 {
			t.Fatal(events, err)
		}
		var id string
		if err := projection.db.QueryRowContext(ctx, "SELECT card_id FROM review_events GROUP BY 1 HAVING (SELECT COUNT(*) FROM review_events)=1").Scan(&id); err != nil || id != created.CardIDs[1] {
			t.Fatal("review statistics", id, err)
		}
	}
	check(store.projection)
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	check(store.projection)
	// 先收到删除批次，再收到旧设备的复习事件。
	late := newGenerationTestStore(t, ctx)
	defer late.Close()
	if err = late.projection.ApplyBatch(ctx, *result.Batch); err != nil {
		t.Fatal(err)
	}
	for _, b := range store.journal.Batches() {
		if err = late.projection.ApplyBatch(ctx, b); err != nil {
			t.Fatal(err)
		}
	}
	check(late.projection)
	if conflicts, err := late.projection.ConflictCount(ctx); err != nil || conflicts != 0 {
		t.Fatalf("out-of-order purge left %d conflicts: %v", conflicts, err)
	}
	if _, err = store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "recreate", BlockIDs: []string{"one"}, CreatedAt: now + 5}); err != nil {
		t.Fatal(err)
	}
	assertReviewStateForTest(t, ctx, store, cardID, now+5, 0)
	if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "new-review", CardID: cardID, Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + 6}); err != nil {
		t.Fatal(err)
	}
	if retry, err := store.ManageSourceLifecycle(ctx, req); err != nil || retry.SourceRevision.RevisionID != result.SourceRevision.RevisionID {
		t.Fatal(retry, err)
	}
	req.PurgeToken = "different"
	if _, err = store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrOperationConflict) {
		t.Fatal("reused operation", err)
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	if events, err := store.projection.CardHistory(ctx, cardID, 50, 0); err != nil || len(events) != 1 || events[0].OccurredAt != now+6 {
		t.Fatal(events, err)
	}
	if versions, err := store.projection.SourceHistory(ctx, sourceID, 50, 0); err != nil || len(versions) != 1 || versions[0].UpdatedAt != now+5 {
		t.Fatal(versions, err)
	}
}

func TestPurgeSourceRequiresCurrentPlanAndPreservesSharedEntities(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	applyGenerationEntities(t, ctx, store, "preset", 1, testSchedulerPreset(legacyPresetID, false, false))
	applyTagEntitiesForTest(t, ctx, store, "tag", 2, Tag{ID: "tag", Name: "Tag", NormalizedName: "tag"})
	deck := ReviewSet{ID: "set", Name: "Set", NewLimit: 20, ReviewLimit: 200, DefaultReviewMode: "normal"}
	rev, err := NewOperationEntityRevision("deck", EntityReviewSet, deck.ID, nil, 2, false, deck)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "deck", []Change{{Kind: RecordEntityRevision, Revision: &rev}}); err != nil {
		t.Fatal(err)
	}
	const sourceID = "purge-group"
	created, err := store.CreateBasicSource(ctx, BasicSourceRequest{OperationID: "basic", SourceID: sourceID,
		BlockIDs: []string{"prompt", "answer"}, Direction: BasicDirectionBidirectional, ReviewSetIDs: []string{deck.ID}, CreatedAt: 100})
	if err != nil {
		t.Fatal(err)
	}
	cardID := BasicForwardCardID(sourceID)
	for kind, id := range map[string]string{"card": cardID, "source": sourceID} {
		if _, err = store.SetTagAssignments(ctx, SetTagAssignmentsRequest{OperationID: "tag-" + kind, TargetType: kind,
			TargetIDs: []string{id}, TagIDs: []string{"tag"}, ChangedAt: 101}); err != nil {
			t.Fatal(err)
		}
	}
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "session", SessionID: "session",
		CardIDs: []string{cardID}, ReviewMode: "normal", Seed: "stable", Now: 105, NewLimit: 5, ReviewLimit: 5})
	if err != nil || len(session.SessionCards) != 1 {
		t.Fatal(session, err)
	}
	removed, err := store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{SourceID: sourceID, Action: "delete", OperationID: "remove", ChangedAt: 110})
	if err != nil {
		t.Fatal(err)
	}
	preview := SourceLifecycleRequest{SourceID: sourceID, Action: "previewPurge"}
	plan, err := store.ManageSourceLifecycle(ctx, preview)
	if err != nil || plan.PurgePreview.CardCount != 2 || plan.PurgePreview.ReviewCount != 0 {
		t.Fatal(plan, err)
	}
	req := SourceLifecycleRequest{SourceID: sourceID, Action: "purge", OperationID: "purge", ChangedAt: 120,
		ExpectedRevision: removed.SourceRevision.RevisionID, PurgeToken: plan.PurgePreview.Token}
	setReviewStateForTest(t, ctx, store, "new-state", cardID, 115, 500, 3)
	if _, err = store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("stale plan", err)
	}
	assertReviewStateForTest(t, ctx, store, cardID, 500, 3)
	plan, err = store.ManageSourceLifecycle(ctx, preview)
	if err != nil {
		t.Fatal(err)
	}
	req.PurgeToken = plan.PurgePreview.Token
	result, err := store.ManageSourceLifecycle(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	deleted := map[EntityType]int{}
	for _, change := range result.Batch.Changes {
		if r := change.Revision; r != nil && r.Deleted {
			deleted[r.EntityType]++
		}
	}
	if deleted[EntityCard] != 2 || deleted[EntityReviewState] != 2 || deleted[EntityCardSourceRef] != 2 ||
		deleted[EntityTagAssignment] != 2 || deleted[EntityReviewSetMembership] != len(created.Memberships) || deleted[EntitySessionCard] != 1 {
		t.Fatalf("incorrect purge scope: %v", deleted)
	}
	for kind, id := range map[EntityType]string{EntityTag: "tag", EntityStudySession: "session", EntityReviewSet: deck.ID, EntitySchedulerPreset: legacyPresetID} {
		if current, found, err := store.projection.CurrentEntity(ctx, kind, id); err != nil || !found || current.Deleted {
			t.Fatal(kind, err)
		}
	}
	if queue, err := store.projection.SessionQueue(ctx, "session"); err != nil || len(queue) != 0 {
		t.Fatal(queue, err)
	}
}

func TestPurgeActiveSourceDuringReview(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"keep"}, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	const sourceID = "active"
	_, err = store.CreateBasicSource(ctx, BasicSourceRequest{OperationID: "basic", SourceID: sourceID,
		BlockIDs: []string{"prompt", "answer"}, Direction: BasicDirectionBidirectional, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	cardID := BasicForwardCardID(sourceID)
	session, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "study", SessionID: "session",
		CardIDs: []string{cardID, created.CardIDs[0]}, ReviewMode: "normal", Seed: "stable", Now: now + 1, NewLimit: 5, ReviewLimit: 5})
	if err != nil || len(session.SessionCards) != 2 {
		t.Fatal(session, err)
	}
	before := len(store.journal.Batches())
	preview := SourceLifecycleRequest{SourceID: sourceID, Action: SourceActionPreviewPurgeActive}
	plan, err := store.ManageSourceLifecycle(ctx, preview)
	if err != nil || plan.PurgePreview == nil || plan.PurgePreview.CardCount != 2 ||
		plan.PurgePreview.ReviewCount != 0 || before != len(store.journal.Batches()) {
		t.Fatal(plan, err)
	}
	req := SourceLifecycleRequest{SourceID: sourceID, OperationID: "purge-active", Action: SourceActionPurge, ChangedAt: now + 3,
		ExpectedRevision: plan.SourceRevision.RevisionID, PurgeToken: plan.PurgePreview.Token}
	if _, err = store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("wrong source status", err)
	}
	req.Action = SourceActionPurgeActive
	if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "review", CardID: cardID, Rating: ReviewGood,
		ReviewMode: "normal", ReviewedAt: now + 2}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("stale confirmation", err)
	}
	plan, err = store.ManageSourceLifecycle(ctx, preview)
	if err != nil || plan.PurgePreview == nil || plan.PurgePreview.ReviewCount != 1 {
		t.Fatal(plan, err)
	}
	req.PurgeToken = plan.PurgePreview.Token
	before = len(store.journal.Batches())
	for range 2 {
		result, err := store.ManageSourceLifecycle(ctx, req)
		if err != nil || !result.SourceRevision.Deleted || len(store.journal.Batches()) != before+1 {
			t.Fatal(result, err)
		}
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	queue, err := store.projection.SessionQueue(ctx, "session")
	if err != nil || len(queue) != 1 || queue[0].Card.ID != created.CardIDs[0] {
		t.Fatal(queue, err)
	}
	if history, err := store.projection.CardHistory(ctx, cardID, 50, 0); err != nil || len(history) != 0 {
		t.Fatal(history, err)
	}
}

func TestPurgeRejectsConflictingCard(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 100)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"block"}, CreatedAt: 101})
	if err != nil {
		t.Fatal(err)
	}
	sourceID, cardID := created.SourceIDs[0], created.CardIDs[0]
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "remove", SourceID: sourceID, Action: "delete", ChangedAt: 102}); err != nil {
		t.Fatal(err)
	}
	current, _, err := store.projection.CurrentEntity(ctx, EntityCard, cardID)
	if err != nil {
		t.Fatal(err)
	}
	branch, err := NewOperationEntityRevision("offline", EntityCard, cardID, nil, 103, false, current.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "offline", []Change{{Kind: RecordEntityRevision, Revision: &branch}}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{Action: "previewPurge", SourceID: sourceID}); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("allowed conflicting card", err)
	}
}

func TestPurgeOrphanedAnkiRequiresEveryCardToRemainInvalid(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	writer := &ankiImportTestWriter{}
	request := AnkiImportRequest{OperationID: "import", PackagePath: createAnkiImportPackageForTest(t),
		TargetID: "notebook", ImportedAt: now + 1, Writer: writer}
	if _, err := store.ImportAnkiPackage(ctx, request); err != nil || len(writer.notes) != 1 {
		t.Fatal("import", err)
	}
	sourceID := writer.notes[0].SourceID
	preview := SourceLifecycleRequest{SourceID: sourceID, Action: SourceActionPreviewPurgeOrphanedAnki}
	reject := func(req SourceLifecycleRequest) {
		t.Helper()
		before := len(store.journal.Batches())
		if _, err := store.ManageSourceLifecycle(ctx, req); !errors.Is(err, ErrRevisionConflict) || len(store.journal.Batches()) != before {
			t.Fatalf("expected conflict without writes for %s: %v", req.Action, err)
		}
	}
	reject(preview)
	setSourceStatusForTest(t, ctx, store, "orphan", sourceID, "orphaned", now+2)
	reject(preview)

	// 模拟同一笔记的另一张卡尚未同步到复习状态。不能连带删除第一张引用完整的卡。
	page, err := store.Projection().ListEntities(ctx, EntityCard, EntityListOptions{})
	if err != nil || page.Total != 1 {
		t.Fatal(page.Total, err)
	}
	originalID := page.Entities[0].EntityID
	var card Card
	if err = decodeStrictJSON(page.Entities[0].Payload, &card); err != nil {
		t.Fatal(err)
	}
	card.VariantKey = "anki-card:21"
	card.ID = GeneratedCardID(sourceID, card.TemplateID, card.VariantKey)
	rev, err := NewOperationEntityRevision("partial", EntityCard, card.ID, nil, now+3, false, card)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "partial", []Change{{Kind: RecordEntityRevision, Revision: &rev}}); err != nil {
		t.Fatal(err)
	}
	reject(preview)

	// 共享模板恢复不会改变删除令牌，提交时必须重新检查引用。
	removeTemplate := func() {
		t.Helper()
		if _, err := store.projection.db.ExecContext(ctx, "DELETE FROM card_templates WHERE id = ?", card.TemplateID); err != nil {
			t.Fatal(err)
		}
	}
	removeTemplate()
	reject(SourceLifecycleRequest{SourceID: sourceID, Action: SourceActionPreviewPurgeActive})
	reject(SourceLifecycleRequest{SourceID: sourceID, Action: SourceActionPreviewPurge})
	before := len(store.journal.Batches())
	plan, err := store.ManageSourceLifecycle(ctx, preview)
	if err != nil || plan.PurgePreview == nil || plan.PurgePreview.CardCount != 2 || plan.PurgePreview.ReviewCount != 1 || len(store.journal.Batches()) != before {
		t.Fatal(plan, err)
	}
	req := SourceLifecycleRequest{Action: SourceActionPurgeOrphanedAnki, SourceID: sourceID, ChangedAt: now + 4,
		OperationID: "purge", ExpectedRevision: plan.SourceRevision.RevisionID, PurgeToken: plan.PurgePreview.Token}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	reject(req)
	removeTemplate()
	stale := req
	stale.PurgeToken = "stale"
	reject(stale)
	for range 2 {
		result, err := store.ManageSourceLifecycle(ctx, req)
		if err != nil || !result.SourceRevision.Deleted || len(store.journal.Batches()) != before+1 {
			t.Fatal(result, err)
		}
	}
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	if page, err = store.Projection().ListEntities(ctx, EntityCard, EntityListOptions{}); err != nil || page.Total != 0 {
		t.Fatal(page.Total, err)
	}
	if history, err := store.Projection().CardHistory(ctx, originalID, 10, 0); err != nil || len(history) != 0 {
		t.Fatal(history, err)
	}
}

func TestPurgeOrphanedAnkiRejectsOtherSources(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupLegacyCompatibilityBuiltins(t, ctx, store, 100)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"block"}, CreatedAt: 101})
	if err != nil {
		t.Fatal(err)
	}
	setSourceStatusForTest(t, ctx, store, "orphan", created.SourceIDs[0], "orphaned", 102)
	if _, err = store.projection.db.ExecContext(ctx, "DELETE FROM review_states WHERE card_id = ?", created.CardIDs[0]); err != nil {
		t.Fatal(err)
	}
	empty := testGenerationSource("empty", "missing", "anki", mustRawJSON(t, ImportedGenerationConfig{
		CollectionID: "collection", Variants: []ImportedVariant{{TemplateID: "template", Key: "anki-card:20"}},
	}))
	empty.Status = "orphaned"
	applyGenerationEntities(t, ctx, store, "empty", 103, empty)
	for _, id := range []string{created.SourceIDs[0], empty.ID} {
		if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{Action: SourceActionPreviewPurgeOrphanedAnki, SourceID: id}); !errors.Is(err, ErrRevisionConflict) {
			t.Fatalf("unexpected preview for %s: %v", id, err)
		}
	}
}
