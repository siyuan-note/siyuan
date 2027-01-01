// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"testing"
)

func TestStudySessionFreezesPriorityQueueAndTracksReviewLifecycle(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	createdAt := int64(1786431600000)
	schemaID := "schema-session"
	templateID := "template-session"
	preset := testSchedulerPreset("preset-session", false, false)
	sources := []CardSource{
		testGenerationSource("source-session-exam", schemaID, "qa", json.RawMessage(`{}`)),
		testGenerationSource("source-session-learning", schemaID, "qa", json.RawMessage(`{}`)),
		testGenerationSource("source-session-retaining", schemaID, "qa", json.RawMessage(`{}`)),
		testGenerationSource("source-session-paused", schemaID, "qa", json.RawMessage(`{}`)),
	}
	priorities := []string{"exam", "learning", "retaining", "paused"}
	values := []any{
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), preset,
	}
	for index := range sources {
		sources[index].DefaultPresetID = preset.ID
		sources[index].Priority = priorities[index]
		values = append(values, sources[index])
	}
	applyGenerationEntities(t, ctx, store, "setup-session", createdAt, values...)
	cardIDs := make([]string, len(sources))
	for index, source := range sources {
		if _, err := store.ReconcileSourceCards(ctx, "reconcile-session-"+source.ID, source.ID, createdAt); err != nil {
			t.Fatal(err)
		}
		cardIDs[index] = GeneratedCardID(source.ID, templateID, "forward")
	}
	setReviewStateForTest(t, ctx, store, "set-session-review", cardIDs[1], createdAt+1, createdAt-100, 4)
	query := QueryAST{Version: QueryVersion, Root: QueryExpression{Operator: QueryMatchAll}}
	request := StudyQueueRequest{
		OperationID: "start-session", SessionID: "session-priority", Query: &query, ReviewMode: "normal",
		Seed: "stable-seed", Now: createdAt + 100, NewLimit: 1, ReviewLimit: 1,
	}
	validationErr := errors.New("blocked card source")
	blocked := request
	blocked.OperationID = "start-blocked-session"
	blocked.SessionID = "blocked-session"
	blocked.ValidateCardIDs = func(_ context.Context, cardIDs []string) error {
		if len(cardIDs) != 2 {
			t.Fatalf("unexpected queue passed to isolation validation: %v", cardIDs)
		}
		return validationErr
	}
	if _, err := store.StartStudySession(ctx, blocked); !errors.Is(err, validationErr) {
		t.Fatalf("study session ignored card isolation validation: %v", err)
	}
	if _, found, err := store.Projection().CurrentEntity(ctx, EntityStudySession, blocked.SessionID); err != nil || found {
		t.Fatalf("rejected study session left persisted state: found=%v err=%v", found, err)
	}
	result, err := store.StartStudySession(ctx, request)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.SessionCards) != 2 || result.SessionCards[0].CardID != cardIDs[0] ||
		result.SessionCards[1].CardID != cardIDs[1] {
		t.Fatalf("unexpected priority and limit queue: %#v", result.SessionCards)
	}
	retry, err := store.StartStudySession(ctx, request)
	if err != nil || retry.Batch.BatchID != result.Batch.BatchID {
		t.Fatalf("session retry was not idempotent: result=%#v err=%v", retry, err)
	}
	conflicting := request
	conflicting.Seed = "different-seed"
	if _, err = store.StartStudySession(ctx, conflicting); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("expected conflicting session retry, got %v", err)
	}
	queue, err := store.Projection().SessionQueue(ctx, request.SessionID)
	if err != nil || len(queue) != 2 || queue[0].Card.ID != cardIDs[0] {
		t.Fatalf("unexpected persisted session queue: queue=%#v err=%v", queue, err)
	}

	review, err := store.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-session-card", CardID: cardIDs[0], Rating: ReviewGood,
		ReviewedAt: createdAt + 1000, DurationMS: 800, SessionID: request.SessionID, ReviewMode: "normal",
	})
	if err != nil {
		t.Fatal(err)
	}
	if review.SessionCard == nil || review.SessionCard.Status != "reviewed" {
		t.Fatalf("review did not advance its session card: %#v", review.SessionCard)
	}
	skipped, err := store.UpdateSessionCard(ctx, SessionCardUpdateRequest{
		OperationID: "skip-session-card", SessionID: request.SessionID, CardID: cardIDs[1],
		Status: "skipped", SkipReason: "later", UpdatedAt: createdAt + 1100,
	})
	if err != nil || skipped.Status != "skipped" {
		t.Fatalf("session card was not skipped: card=%#v err=%v", skipped, err)
	}
	if _, err = store.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-skipped-session-card", CardID: cardIDs[1], Rating: ReviewGood,
		ReviewedAt: createdAt + 1200, DurationMS: 800, SessionID: request.SessionID, ReviewMode: "normal",
	}); err == nil {
		t.Fatal("skipped session card was reviewed without first being restored")
	}
	restored, err := store.UpdateSessionCard(ctx, SessionCardUpdateRequest{
		OperationID: "restore-session-card", SessionID: request.SessionID, CardID: cardIDs[1],
		Status: "queued", UpdatedAt: createdAt + 1250,
	})
	if err != nil || restored.Status != "queued" {
		t.Fatalf("session card was not restored before completion: card=%#v err=%v", restored, err)
	}
	finished, err := store.FinishStudySession(ctx, FinishSessionRequest{
		OperationID: "finish-session", SessionID: request.SessionID, Status: "completed", EndedAt: createdAt + 1300,
	})
	if err != nil || finished.Status != "completed" {
		t.Fatalf("study session was not completed: session=%#v err=%v", finished, err)
	}
	queue, err = store.Projection().SessionQueue(ctx, request.SessionID)
	if err != nil || queue[1].SessionCard.Status != "skipped" ||
		queue[1].SessionCard.SkipReason != "session-completed" {
		t.Fatalf("completion did not persistently skip pending cards: queue=%#v err=%v", queue, err)
	}
	if _, err = store.UpdateSessionCard(ctx, SessionCardUpdateRequest{
		OperationID: "update-finished-session", SessionID: request.SessionID, CardID: cardIDs[1],
		Status: "queued", UpdatedAt: createdAt + 1400,
	}); err == nil {
		t.Fatal("finished session accepted a card update")
	}
}

func TestReinforcementSessionCanExplicitlyIncludePausedCards(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	createdAt := int64(1786431600000)
	schemaID := "schema-reinforcement-session"
	templateID := "template-reinforcement-session"
	source := testGenerationSource("source-reinforcement-paused", schemaID, "qa", json.RawMessage(`{}`))
	source.Priority = "paused"
	preset := testSchedulerPreset("preset-reinforcement-session", false, false)
	source.DefaultPresetID = preset.ID
	applyGenerationEntities(t, ctx, store, "setup-reinforcement-session", createdAt,
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), source, preset)
	if _, err := store.ReconcileSourceCards(ctx, "reconcile-reinforcement-session", source.ID, createdAt); err != nil {
		t.Fatal(err)
	}
	query := QueryAST{Version: QueryVersion, Root: QueryExpression{Operator: QueryMatchAll}}
	withoutPaused, err := store.StartStudySession(ctx, StudyQueueRequest{
		OperationID: "reinforcement-without-paused", SessionID: "reinforcement-without-paused", Query: &query,
		ReviewMode: "reinforcement", Now: createdAt, NewLimit: 10, ReviewLimit: 10,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(withoutPaused.SessionCards) != 0 {
		t.Fatalf("paused card entered reinforcement without explicit inclusion: %#v", withoutPaused.SessionCards)
	}
	withPaused, err := store.StartStudySession(ctx, StudyQueueRequest{
		OperationID: "reinforcement-with-paused", SessionID: "reinforcement-with-paused", Query: &query,
		ReviewMode: "reinforcement", Now: createdAt, NewLimit: 10, ReviewLimit: 10, IncludePaused: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(withPaused.SessionCards) != 1 {
		t.Fatalf("explicit paused reinforcement did not include the card: %#v", withPaused.SessionCards)
	}
}

func TestNormalSessionRejectsCardReviewedInAnotherSession(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	createdAt := int64(1786431600000)
	schemaID := "schema-concurrent-session"
	templateID := "template-concurrent-session"
	source := testGenerationSource("source-concurrent-session", schemaID, "qa", json.RawMessage(`{}`))
	preset := testSchedulerPreset("preset-concurrent-session", false, false)
	source.DefaultPresetID = preset.ID
	applyGenerationEntities(t, ctx, store, "setup-concurrent-session", createdAt,
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), source, preset)
	if _, err := store.ReconcileSourceCards(ctx, "reconcile-concurrent-session", source.ID, createdAt); err != nil {
		t.Fatal(err)
	}
	query := QueryAST{Version: QueryVersion, Root: QueryExpression{Operator: QueryMatchAll}}
	for _, sessionID := range []string{"concurrent-session-a", "concurrent-session-b"} {
		result, err := store.StartStudySession(ctx, StudyQueueRequest{
			OperationID: "start-" + sessionID, SessionID: sessionID, Query: &query,
			ReviewMode: "normal", Now: createdAt, NewLimit: 10, ReviewLimit: 10,
		})
		if err != nil || len(result.SessionCards) != 1 || result.SessionCards[0].StateRevisionID == "" {
			t.Fatalf("session did not freeze the current review state: result=%+v err=%v", result, err)
		}
	}
	cardID := GeneratedCardID(source.ID, templateID, "forward")
	firstReview, err := store.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-concurrent-session-a", CardID: cardID, Rating: ReviewGood,
		ReviewedAt: createdAt + 1000, DurationMS: 500, SessionID: "concurrent-session-a", ReviewMode: "normal",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-before-next-due", CardID: cardID, Rating: ReviewGood,
		ReviewedAt: createdAt + 1100, DurationMS: 500, ReviewMode: "normal",
	}); err == nil {
		t.Fatal("a card that was no longer due was reviewed normally")
	}
	if firstReview.AfterState == nil || firstReview.AfterState.Due <= createdAt+1000 {
		t.Fatalf("first review did not schedule a future due date: %+v", firstReview.AfterState)
	}
	if _, err := store.ReviewCard(ctx, ReviewRequest{
		OperationID: "review-concurrent-session-b", CardID: cardID, Rating: ReviewGood,
		ReviewedAt: firstReview.AfterState.Due, DurationMS: 500,
		SessionID: "concurrent-session-b", ReviewMode: "normal",
	}); err == nil {
		t.Fatal("a stale session reviewed a card after another session changed its schedule")
	}
}

func TestStudyCandidatesMatchEligibleCards(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786449600000
	setupQueryFixtures(t, ctx, store, now)
	p := store.Projection()
	for _, mode := range []string{"normal", "reinforcement"} {
		options := CardSearchOptions{Now: now, ForStudy: true, IncludeSuspended: mode == "reinforcement", IncludeBuried: mode == "reinforcement"}
		cards, err := p.SearchCards(ctx, nil, options)
		if err != nil {
			t.Fatal(err)
		}
		var want []studyCandidate
		for _, item := range cards {
			card, state := item.Card, item.ReviewState
			if mode == "normal" && state.Due > now {
				continue
			}
			want = append(want, studyCandidate{cardID: card.ID, sourceID: card.SourceID, createdAt: card.CreatedAt, state: state.State,
				due: state.Due, stateRevisionID: state.StateRevisionID, difficulty: state.Difficulty, lapses: state.Lapses,
				priority: item.EffectivePriority, presetID: item.EffectivePresetID})
		}
		got, err := p.studyCandidates(ctx, nil, options, nil, mode)
		if err != nil || len(want) == 0 || !slices.Equal(got, want) {
			t.Fatalf("%s: got %+v, want %+v, err %v", mode, got, want, err)
		}
	}
}

func TestStudyCandidatesWithDeckAndCardConflicts(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786449600000
	setupQueryFixtures(t, ctx, store, now)
	p := store.Projection()
	for _, item := range []struct {
		kind EntityType
		id   string
		want int
	}{
		{EntityReviewSet, "review-set-query", 1},
		{EntityCard, "card-query-1", 0},
	} {
		if _, err := p.db.ExecContext(ctx, `INSERT INTO entity_conflicts
            (entity_type,entity_id,revision_id,selected_revision_id,detected_at) VALUES (?,?, 'other','current',?)`,
			item.kind, item.id, now); err != nil {
			t.Fatal(err)
		}
		got, err := p.studyCandidates(ctx, nil, CardSearchOptions{ForStudy: true, Now: now}, nil, "normal")
		if err != nil || len(got) != item.want || len(got) > 0 && got[0].cardID != "card-query-1" {
			t.Fatalf("%s conflict: %+v, %v", item.kind, got, err)
		}
	}
}

func TestReviewSetQueueOrdersAreStable(t *testing.T) {
	fixtures := []studyCandidate{
		{cardID: "card-a", createdAt: 30, due: 10, priority: "retaining"},
		{cardID: "card-b", createdAt: 10, due: 30, priority: "exam"},
		{cardID: "card-c", createdAt: 20, due: 20, priority: "learning"},
	}
	assertOrder := func(mode string, expected []string) {
		t.Helper()
		results := append([]studyCandidate(nil), fixtures...)
		sortStudyQueue(results, ReviewSetOrder{Mode: mode}, "stable-seed", true)
		actual := make([]string, len(results))
		for index := range results {
			actual[index] = results[index].cardID
		}
		for index := range expected {
			if actual[index] != expected[index] {
				t.Fatalf("unexpected %s queue order: got=%v want=%v", mode, actual, expected)
			}
		}
	}
	assertOrder(ReviewSetOrderPriorityDue, []string{"card-b", "card-c", "card-a"})
	assertOrder(ReviewSetOrderDue, []string{"card-a", "card-c", "card-b"})
	assertOrder(ReviewSetOrderAdded, []string{"card-b", "card-c", "card-a"})
	randomFirst := append([]studyCandidate(nil), fixtures...)
	randomSecond := append([]studyCandidate(nil), fixtures...)
	sortStudyQueue(randomFirst, ReviewSetOrder{Mode: ReviewSetOrderRandom}, "stable-seed", true)
	sortStudyQueue(randomSecond, ReviewSetOrder{Mode: ReviewSetOrderRandom}, "stable-seed", true)
	for index := range randomFirst {
		if randomFirst[index].cardID != randomSecond[index].cardID {
			t.Fatalf("random review set order changed for the same seed: first=%v second=%v", randomFirst, randomSecond)
		}
	}
	if _, err := parseReviewSetOrder(json.RawMessage(`{"mode":"unknown"}`)); err == nil {
		t.Fatal("expected an unsupported review set order to fail")
	}
}

func TestDefaultSpacedReviewQueueRanksStatesBeforeDue(t *testing.T) {
	card := func(id, state, priority string, due, createdAt int64) studyCandidate {
		return studyCandidate{cardID: id, createdAt: createdAt, priority: priority, state: state, due: due}
	}
	fixtures := []studyCandidate{
		card("legacy-new-b", "new", "", 0, 2),
		card("review", "review", "", 10, 3),
		card("learning", "learning", "", 20, 4),
		card("relearning", "relearning", "", 15, 5),
		card("legacy-new-z", "new", "", 0, 1),
		card("legacy-new-a", "new", "", 0, 2),
		card("exam-new", "new", "exam", 5, 6),
	}
	tests := []struct {
		name   string
		mode   string
		spaced bool
		want   []string
	}{
		{"default spaced review", ReviewSetOrderPriorityDue, true,
			[]string{"exam-new", "relearning", "learning", "review", "legacy-new-z", "legacy-new-a", "legacy-new-b"}},
		{"due sort", ReviewSetOrderDue, true,
			[]string{"legacy-new-a", "legacy-new-b", "legacy-new-z", "exam-new", "review", "relearning", "learning"}},
		{"default reinforcement", ReviewSetOrderPriorityDue, false,
			[]string{"exam-new", "legacy-new-a", "legacy-new-b", "legacy-new-z", "review", "relearning", "learning"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			queue := slices.Clone(fixtures)
			sortStudyQueue(queue, ReviewSetOrder{Mode: test.mode}, "stable-seed", test.spaced)
			got := make([]string, len(queue))
			for index, item := range queue {
				got[index] = item.cardID
			}
			if !slices.Equal(got, test.want) {
				t.Fatalf("got %v, want %v", got, test.want)
			}
			if test.mode == ReviewSetOrderPriorityDue && test.spaced {
				picked := limitStudyQueue(queue, 2, 1)
				if len(picked) != 3 || picked[1].cardID != "relearning" {
					t.Fatalf("old-card quota did not go to a due learning card: %+v", picked)
				}
			}
		})
	}
}
