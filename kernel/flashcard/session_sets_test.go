// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"testing"
)

func TestMixedReviewSetsPreservePresetsAndDeduplicate(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	first := testSchedulerPreset("mixed-a", false, false)
	second := testSchedulerPreset("mixed-b", false, false)
	first.MaximumInterval, second.MaximumInterval = 1, 100
	first.NewLimit, second.NewLimit = 1, 1
	a := setupDailyLimitCards(t, ctx, store, now-1000, first, 2)
	b := setupDailyLimitCards(t, ctx, store, now-1000, second, 1)
	for _, id := range []string{"set-a", "set-b"} {
		set := ReviewSet{ID: id, Name: id, NewLimit: 10, ReviewLimit: 10, DefaultReviewMode: "normal"}
		if id == "set-a" {
			set.QueryAST = mustRawJSON(t, QueryAST{Version: QueryVersion, Root: QueryExpression{
				Operator: QueryPredicate, Field: "presetID", Comparator: QueryEqual, Value: mustRawJSON(t, first.ID)}})
		}
		if _, err := store.MutateEntities(ctx, "create-"+id, []EntityMutation{{EntityType: EntityReviewSet,
			EntityID: id, UpdatedAt: now, Payload: mustRawJSON(t, set)}}); err != nil {
			t.Fatal(err)
		}
	}
	for setID, ids := range map[string][]string{"set-a": {a[0]}, "set-b": {a[0], b[0]}} {
		if _, err := store.SetReviewSetMemberships(ctx, SetReviewSetMembershipsRequest{OperationID: "members-" + setID,
			ReviewSetID: setID, CardIDs: ids, Mode: MembershipInclude, ChangedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SetReviewSetMemberships(ctx, SetReviewSetMembershipsRequest{OperationID: "exclude-a",
		ReviewSetID: "set-a", CardIDs: []string{a[1]}, Mode: MembershipExclude, ChangedAt: now}); err != nil {
		t.Fatal(err)
	}
	request := StudyQueueRequest{OperationID: "mixed", SessionID: "mixed-session", ReviewSetIDs: []string{"set-b", "set-a", "set-a"},
		Now: now + 1, NewLimit: 10, ReviewLimit: 10, ReviewMode: "normal"}
	result, err := store.StartStudySession(ctx, request)
	if err != nil || len(result.SessionCards) != 2 {
		t.Fatalf("mixed queue: %+v, %v", result.SessionCards, err)
	}
	request.ReviewSetIDs = []string{"set-a", "set-b"}
	if retry, retryErr := store.StartStudySession(ctx, request); retryErr != nil || retry.Batch.BatchID != result.Batch.BatchID {
		t.Fatalf("reordered retry: %v", retryErr)
	}
	request.ReviewSetIDs = []string{"set-a"}
	if _, err = store.StartStudySession(ctx, request); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("changed membership scope accepted: %v", err)
	}
	filteredRequest := request
	filteredRequest.OperationID, filteredRequest.SessionID = "filtered", "filtered-session"
	filteredRequest.ReviewSetIDs = []string{"set-a", "set-b"}
	filteredRequest.Query = &QueryAST{Version: QueryVersion, Root: QueryExpression{Operator: QueryPredicate,
		Field: "cardID", Comparator: QueryEqual, Value: mustRawJSON(t, b[0])}}
	filtered, filterErr := store.StartStudySession(ctx, filteredRequest)
	if filterErr != nil || len(filtered.SessionCards) != 1 || filtered.SessionCards[0].CardID != b[0] {
		t.Fatalf("query did not intersect set union: %+v %v", filtered, filterErr)
	}
	filteredRequest.Query = nil
	if _, err = store.StartStudySession(ctx, filteredRequest); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("retry dropped query: %v", err)
	}
	// 卡片列表与多个卡包取交集，显式顺序优先于默认队列顺序。
	orderedRequest := StudyQueueRequest{OperationID: "mixed-ordered", SessionID: "mixed-ordered",
		ReviewSetIDs: []string{"set-a", "set-b"}, CardIDs: []string{b[0], a[0], a[1]},
		Now: now + 1, NewLimit: 10, ReviewLimit: 10, ReviewMode: "reinforcement"}
	ordered, orderedErr := store.StartStudySession(ctx, orderedRequest)
	if orderedErr != nil {
		t.Fatal(orderedErr)
	}
	assertOrderedSessionCards(t, ordered.SessionCards, []string{b[0], a[0]})
	for _, item := range result.SessionCards {
		presetID := first.ID
		if item.CardID == b[0] {
			presetID = second.ID
		} else if item.CardID != a[0] {
			t.Fatalf("unselected card %s", item.CardID)
		}
		revision, _, _ := store.Projection().CurrentEntity(ctx, EntitySchedulerPreset, presetID)
		review, reviewErr := store.ReviewCard(ctx, ReviewRequest{OperationID: "rate-" + item.CardID, CardID: item.CardID,
			SessionID: result.Session.ID, ReviewMode: "normal", Rating: ReviewEasy, ReviewedAt: now + 2})
		if reviewErr != nil || review.PresetRevisionID != revision.RevisionID {
			t.Fatalf("card did not use its own preset: %+v %v", review, reviewErr)
		}
	}
	request.OperationID, request.SessionID = "exhausted", "exhausted-session"
	request.ReviewSetIDs = []string{"set-a", "set-b"}
	remaining, remainingErr := store.StartStudySession(ctx, request)
	if remainingErr != nil || len(remaining.SessionCards) != 0 {
		t.Fatalf("mixed review did not consume shared preset budgets: %+v %v", remaining, remainingErr)
	}
	request.OperationID, request.SessionID = "missing", "missing-session"
	request.ReviewSetIDs = []string{"missing"}
	if _, err = store.StartStudySession(ctx, request); err == nil {
		t.Fatal("missing review set accepted")
	}
	request.ReviewSetIDs = []string{}
	if _, err = store.StartStudySession(ctx, request); err == nil {
		t.Fatal("empty explicit selection became global review")
	}
}

func TestSessionQueueRechecksDeckAndTagScope(t *testing.T) {
	for _, mode := range []string{"normal", "reinforcement"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			now := int64(1786431600000)
			preset := testSchedulerPreset("scope-preset", false, false)
			ids := setupDailyLimitCards(t, ctx, store, now-1000, preset, 4)
			set := ReviewSet{ID: "set", Name: "Deck", NewLimit: 10, ReviewLimit: 10, DefaultReviewMode: mode}
			if _, err := store.MutateEntities(ctx, "create-set", []EntityMutation{{EntityType: EntityReviewSet,
				EntityID: set.ID, UpdatedAt: now, Payload: mustRawJSON(t, set)}}); err != nil {
				t.Fatal(err)
			}
			setMembers := func(operationID string, cardIDs []string, membership MembershipMode, at int64) {
				t.Helper()
				if _, err := store.SetReviewSetMemberships(ctx, SetReviewSetMembershipsRequest{OperationID: operationID,
					ReviewSetID: set.ID, CardIDs: cardIDs, Mode: membership, ChangedAt: at}); err != nil {
					t.Fatal(err)
				}
			}
			setTags := func(operationID string, cardIDs, tags []string, at int64) {
				t.Helper()
				if _, err := store.SetTagAssignments(ctx, SetTagAssignmentsRequest{OperationID: operationID,
					TargetType: "card", TargetIDs: cardIDs, TagIDs: tags, ChangedAt: at}); err != nil {
					t.Fatal(err)
				}
			}
			setMembers("add", ids[:3], MembershipInclude, now)
			tag := Tag{ID: "review-tag", Name: "Tag", NormalizedName: "tag"}
			applyTagEntitiesForTest(t, ctx, store, "create-tag", now, tag)
			setTags("tag-cards", ids, []string{tag.ID}, now)
			query := predicateQuery("tagID", QueryEqual, mustRawJSON(t, tag.ID))
			result, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session",
				CardIDs: ids, ReviewSetIDs: []string{set.ID}, Query: &query, Now: now + 1, ReviewMode: mode,
				NewLimit: 10, ReviewLimit: 10})
			if err != nil {
				t.Fatal(err)
			}
			assertOrderedSessionCards(t, result.SessionCards, ids[:3])
			setMembers("remove", ids[:1], MembershipExclude, now+2)
			setTags("untag", ids[1:2], []string{}, now+2)
			setMembers("new-member", ids[3:], MembershipInclude, now+2)
			assertQueue := func(at int64, lastStatus string) {
				t.Helper()
				queue, queueErr := store.Projection().SessionQueueAt(ctx, result.Session.ID, StudyDayOptions{Now: at})
				if queueErr != nil || len(queue) != 3 {
					t.Fatalf("queue: %+v, %v", queue, queueErr)
				}
				for i, item := range queue {
					if item.Card.ID != ids[i] {
						t.Fatalf("card at %d: %s, want %s", i, item.Card.ID, ids[i])
					}
					if i < 2 && (item.SessionCard.Status != "skipped" || item.SessionCard.SkipReason != "no-longer-eligible") {
						t.Fatalf("out-of-scope card was not skipped: %+v", item.SessionCard)
					}
				}
				if queue[2].SessionCard.Status != lastStatus {
					t.Fatalf("in-scope card status: %s, want %s", queue[2].SessionCard.Status, lastStatus)
				}
			}
			assertQueue(now+3, "queued")
			rate := func(cardID string) error {
				_, reviewErr := store.ReviewCard(ctx, ReviewRequest{OperationID: "rate-" + cardID, CardID: cardID,
					SessionID: result.Session.ID, ReviewMode: mode, Rating: ReviewEasy, ReviewedAt: now + 4})
				return reviewErr
			}
			if err = rate(ids[0]); err == nil {
				t.Fatal("card removed from the session deck was graded")
			}
			if err = rate(ids[1]); err == nil {
				t.Fatal("card with a removed tag was graded")
			}
			if err = rate(ids[2]); err != nil {
				t.Fatal(err)
			}
			if err = store.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
			assertQueue(now+5, "reviewed")
		})
	}
}

func TestReviewUndoDoesNotRestoreExcludedSessionCard(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	preset := testSchedulerPreset("undo-excluded-preset", false, false)
	ids := setupDailyLimitCards(t, ctx, store, now-1000, preset, 2)
	set := ReviewSet{ID: "undo-excluded-set", Name: "Deck", NewLimit: 10, ReviewLimit: 10, DefaultReviewMode: "normal"}
	if _, err := store.MutateEntities(ctx, "create-set", []EntityMutation{{EntityType: EntityReviewSet,
		EntityID: set.ID, UpdatedAt: now, Payload: mustRawJSON(t, set)}}); err != nil {
		t.Fatal(err)
	}
	membership := SetReviewSetMembershipsRequest{OperationID: "add-cards", ReviewSetID: set.ID,
		CardIDs: ids, Mode: MembershipInclude, ChangedAt: now}
	if _, err := store.SetReviewSetMemberships(ctx, membership); err != nil {
		t.Fatal(err)
	}
	start, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: "start", SessionID: "session",
		ReviewSetID: set.ID, Now: now + 1})
	if err != nil {
		t.Fatal(err)
	}
	ids = []string{start.SessionCards[0].CardID, start.SessionCards[1].CardID}
	reviewed, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review-first", CardID: ids[0], SessionID: start.Session.ID,
		ReviewSetID: set.ID, Rating: ReviewEasy, ReviewedAt: now + 2, ReviewMode: "normal"})
	if err != nil {
		t.Fatal(err)
	}
	membership.OperationID, membership.CardIDs, membership.Mode, membership.ChangedAt = "exclude-card", ids[:1], MembershipExclude, now+3
	if _, err = store.SetReviewSetMemberships(ctx, membership); err != nil {
		t.Fatal(err)
	}
	second, err := store.ReviewCard(ctx, ReviewRequest{OperationID: "review-second", CardID: ids[1], SessionID: start.Session.ID,
		ReviewSetID: set.ID, Rating: ReviewEasy, ReviewedAt: now + 4, ReviewMode: "normal"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.UndoReview(ctx, ReviewUndoRequest{OperationID: "undo-second", ReviewEventID: second.Event.EventID,
		CardID: ids[1], UndoneAt: now + 5}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.UndoReview(ctx, ReviewUndoRequest{OperationID: "undo-first", ReviewEventID: reviewed.Event.EventID,
		CardID: ids[0], UndoneAt: now + 6}); err == nil {
		t.Fatal("excluded card was restored by undo")
	}
	queue, err := store.Projection().SessionQueueAt(ctx, start.Session.ID, StudyDayOptions{Now: now + 6})
	if err != nil || len(queue) != 2 || queue[0].Card.ID != ids[0] || queue[0].SessionCard.Status != "reviewed" ||
		!queue[0].UndoBlocked || queue[1].SessionCard.Status != "queued" || queue[1].UndoBlocked {
		t.Fatalf("unexpected queue after undo: %+v, %v", queue, err)
	}
}

func TestReinforcementQueueRechecksAvailabilityWithSavedOptions(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	preset := testSchedulerPreset("availability", false, false)
	ids := setupDailyLimitCards(t, ctx, store, now-1000, preset, 5)
	setReviewStateForTest(t, ctx, store, "future", ids[4], now-100, now+100000, 4)
	for _, id := range []string{"default", "include"} {
		include := id == "include"
		result, err := store.StartStudySession(ctx, StudyQueueRequest{OperationID: id, SessionID: id, CardIDs: ids,
			Now: now, ReviewMode: "reinforcement", ReinforcementLimit: len(ids),
			IncludePaused: include, IncludeSuspended: include, IncludeBuried: include})
		if err != nil {
			t.Fatal(err)
		}
		assertOrderedSessionCards(t, result.SessionCards, ids)
	}
	for _, request := range []CardManagementRequest{
		{OperationID: "pause", CardIDs: ids[:1], Action: CardActionSetPriority, Priority: "paused", ChangedAt: now + 1},
		{OperationID: "suspend", CardIDs: ids[1:2], Action: CardActionSuspend, ChangedAt: now + 1},
		{OperationID: "bury", CardIDs: ids[2:3], Action: CardActionBury, BuriedUntil: now + 10000, Reason: "manual", ChangedAt: now + 1},
	} {
		if _, err := store.ManageCards(ctx, request); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "delete-source",
		SourceID: "source-availability-3", Action: SourceActionDelete, ChangedAt: now + 1}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"default", "include"} {
		queue, err := store.Projection().SessionQueueAt(ctx, id, StudyDayOptions{Now: now + 2})
		if err != nil || len(queue) != len(ids) {
			t.Fatalf("%s queue: %+v, %v", id, queue, err)
		}
		for i, item := range queue {
			skipped := i == 3 || id == "default" && i < 3
			if (item.SessionCard.Status == "skipped") != skipped {
				t.Fatalf("%s queue card %d: %s", id, i, item.SessionCard.Status)
			}
		}
		if queue[3].Card.GenerationStatus != GenerationDeleted {
			t.Fatalf("deleted source card status: %s", queue[3].Card.GenerationStatus)
		}
	}
}
