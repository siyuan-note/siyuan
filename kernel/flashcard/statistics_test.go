// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"testing"
	"time"
)

func TestStatisticsKeepsDeletedGlobalHistoryAndExcludesUnknownDuration(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupQueryFixtures(t, ctx, store, now)
	knownDuration := int64(1500)
	first := statisticsLegacyReviewEvent(t, "statistics-review-a", "card-query-1", "source-query-1",
		ReviewAgain, now-7200000, nil)
	second := statisticsLegacyReviewEvent(t, "statistics-review-b", "card-query-4", "source-query-2",
		ReviewGood, now-3600000, &knownDuration)
	if _, err := store.Apply(ctx, "statistics-reviews", []Change{{Kind: RecordEvent, Event: &first},
		{Kind: RecordEvent, Event: &second}}); err != nil {
		t.Fatal(err)
	}
	cardRevision, found, err := store.Projection().CurrentEntity(ctx, EntityCard, "card-query-1")
	if err != nil || !found {
		t.Fatalf("flashcard to delete was not found: found=%v err=%v", found, err)
	}
	deleted, err := NewOperationEntityRevision("statistics-delete", EntityCard, "card-query-1",
		[]string{cardRevision.RevisionID}, now-1000, true, map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "statistics-delete", []Change{{Kind: RecordEntityRevision, Revision: &deleted}}); err != nil {
		t.Fatal(err)
	}
	result, err := store.Projection().Statistics(ctx, StatisticsRequest{
		From: now - 86400000, To: now + 1, Now: now, Bucket: StatisticsBucketDay,
		TimezoneOffsetMinutes: 8 * 60, FutureDays: 3,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Scope != "global" || result.Overview.CurrentCards != 4 || result.Overview.DeletedCards != 1 ||
		result.History.Reviews != 2 || result.History.UniqueCards != 2 || result.History.Correct != 1 ||
		result.History.Lapses != 1 || result.History.DurationKnown != 1 || result.History.DurationUnknown != 1 ||
		result.History.DurationTotalMS != knownDuration || result.History.AverageDurationMS == nil ||
		*result.History.AverageDurationMS != float64(knownDuration) || result.History.Ratings[string(ReviewAgain)] != 1 ||
		result.History.Ratings[string(ReviewGood)] != 1 || math.Abs(result.History.TrueRetention-0.5) > 0.000001 {
		t.Fatalf("unexpected global statistics: %+v", result)
	}
	if len(result.Series) != 1 || result.Series[0].Reviews != 2 || result.Series[0].UniqueCards != 2 ||
		len(result.FutureDue) != 3 {
		t.Fatalf("unexpected statistics series or forecast: series=%+v future=%+v", result.Series, result.FutureDue)
	}
	if encoded, marshalErr := json.Marshal(result); marshalErr != nil || !json.Valid(encoded) {
		t.Fatalf("statistics result is not valid JSON: %s err=%v", encoded, marshalErr)
	}
	active, err := store.Projection().Statistics(ctx, StatisticsRequest{
		ActiveOnly: true, From: now - 86400000, To: now + 1, Now: now, Bucket: StatisticsBucketDay,
	})
	if err != nil || active.History.Reviews != 1 || active.History.Ratings[string(ReviewGood)] != 1 ||
		active.Overview.CurrentCards != 3 || active.Overview.DeletedCards != 0 {
		t.Fatalf("active scope included unavailable cards or deleted history: %+v err=%v", active, err)
	}
}

func TestStatisticsDashboardUsesRecordedReviewsAndKeepsSelectedHistory(t *testing.T) {
	now := time.Date(2026, time.November, 30, 12, 0, 0, 0, time.UTC).UnixMilli()
	day := int64((24 * time.Hour) / time.Millisecond)
	previous := &ReviewStateSnapshot{State: "review", LastReview: now - 6*day, Stability: 12, Reps: 1}
	current := ReviewStateSnapshot{State: "review", LastReview: now - 2*day, Stability: 32, Reps: 2, Due: now - day}
	cards := []CardSearchResult{
		{Card: Card{ID: "retained", GenerationStatus: GenerationActive}, ReviewState: ReviewState{ReviewStateSnapshot: current}},
		{Card: Card{ID: "new", GenerationStatus: GenerationActive}, ReviewState: ReviewState{ReviewStateSnapshot: ReviewStateSnapshot{State: "new", Due: now}}},
	}
	reviews := []statisticsReview{
		{CardID: "retained", Kind: "review", Rating: ReviewGood, ReviewedAt: now - 2*day,
			ReviewMode: "normal", Before: previous, After: &current},
		{CardID: "legacy", Kind: "review", Rating: ReviewHard, ReviewedAt: now - day, ReviewMode: "normal"},
		{CardID: "new", Kind: "review", Rating: ReviewEasy, ReviewedAt: now, ReviewMode: "normal",
			Before: &ReviewStateSnapshot{State: "new"}, After: &ReviewStateSnapshot{State: "learning", Stability: 3, Reps: 1}},
		{CardID: "retained", Kind: "review", Rating: ReviewAgain, ReviewedAt: now, ReviewMode: "reinforcement",
			Before: &current, After: &current},
	}
	request := StatisticsRequest{Dashboard: true, Now: now, From: now - 2*day, To: now - day}
	result := newStatisticsResult(request, "global")
	result.Dashboard = &StatisticsDashboard{CardBuckets: map[string]int{}}
	populateStatisticsDashboard(request, reviews, cards, &result)
	dashboard := result.Dashboard
	if len(dashboard.StudyDays) != 3 || dashboard.ConsecutiveDays != 3 || dashboard.PastDue != 1 ||
		dashboard.Today.Reviews != 2 || dashboard.Today.UniqueCards != 2 || dashboard.Today.Correct != 1 ||
		dashboard.Today.NewCards != 1 || dashboard.Today.Ratings["again"] != 1 {
		t.Fatalf("unexpected study dashboard: %+v", dashboard)
	}
	if dashboard.Retention[2].Reviews != 1 || dashboard.Retention[2].Passed != 1 {
		t.Fatalf("expected one recorded four-day interval in the selected range: %+v", dashboard.Retention)
	}
	last := dashboard.Durability[len(dashboard.Durability)-1]
	if last.Learned != 2 || last.Days30 != 1 || last.Days60 != 0 ||
		len(dashboard.Recall) != 21 || dashboard.Recall[0].Rate != 1 || dashboard.Recall[20].Rate >= 1 {
		t.Fatalf("unexpected stability or recall data: %+v %+v", last, dashboard.Recall)
	}
}

func TestStatisticsCompactDurabilityKeepsPeriodEndStates(t *testing.T) {
	request := StatisticsRequest{Now: time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC).UnixMilli(),
		Dashboard: true, TimeZone: "America/New_York"}
	location := request.location()
	today := time.UnixMilli(request.Now).In(location)
	cards := []CardSearchResult{{Card: Card{ID: "one", GenerationStatus: GenerationActive}}}
	var reviews []statisticsReview
	for i := 1200; i >= 0; i -= 11 {
		reviews = append(reviews, statisticsReview{Kind: "review", CardID: "one", ReviewMode: "normal",
			ReviewedAt: today.AddDate(0, 0, -i).UnixMilli(), After: &ReviewStateSnapshot{Reps: 2, Stability: float64(i % 100)}})
	}
	points := func(compact bool) []StatisticsDurabilityPoint {
		request.CompactDurability = compact
		result := StatisticsResult{Dashboard: &StatisticsDashboard{}}
		populateStatisticsDashboard(request, reviews, cards, &result)
		return result.Dashboard.Durability
	}
	full, compact := points(false), points(true)
	if len(full) < 1200 || len(compact) > 90+90+42 {
		t.Fatalf("unexpected point counts: full=%d compact=%d", len(full), len(compact))
	}
	for unit, start := range map[StatisticsBucket]time.Time{
		StatisticsBucketDay:   today.AddDate(0, 0, -89),
		StatisticsBucketWeek:  today.AddDate(0, 0, -89*7),
		StatisticsBucketMonth: today.AddDate(0, -41, 1-today.Day()),
	} {
		periods := func(points []StatisticsDurabilityPoint) map[int64]StatisticsDurabilityPoint {
			values := map[int64]StatisticsDurabilityPoint{}
			for _, p := range points {
				bucket := startOfStatisticsBucket(time.UnixMilli(p.Start).In(location), unit)
				if !bucket.Before(startOfStatisticsBucket(start, unit)) {
					values[bucket.UnixMilli()] = p
				}
			}
			return values
		}
		if !maps.Equal(periods(full), periods(compact)) {
			t.Errorf("compact %s periods differ from full history", unit)
		}
	}
}

func TestDashboardGroupsCreationDatesAndPreReviewStages(t *testing.T) {
	now := time.Date(2026, 12, 1, 20, 0, 0, 0, time.UTC)
	start := now.Add(-48 * time.Hour).UnixMilli()
	created := now.Add(-time.Hour).UnixMilli()
	request := StatisticsRequest{Now: now.UnixMilli(), From: start, To: now.UnixMilli() + 1,
		Bucket: StatisticsBucketDay, TimezoneOffsetMinutes: 480}
	cards := []CardSearchResult{{Card: Card{ID: "unreviewed", CreatedAt: created, GenerationStatus: GenerationActive}},
		{Card: Card{ID: "older", CreatedAt: start - 1, GenerationStatus: GenerationActive}}}
	reviews := []statisticsReview{
		{Kind: "review", ReviewedAt: start, Rating: ReviewHard, Before: &ReviewStateSnapshot{State: "relearning", ScheduledDays: 30}},
		{Kind: "review", ReviewedAt: start, Rating: ReviewGood, Before: &ReviewStateSnapshot{State: "review", ScheduledDays: 20}},
		{Kind: "review", ReviewedAt: start, Rating: ReviewEasy, Before: &ReviewStateSnapshot{State: "review", ScheduledDays: 21}},
		{Kind: "review", ReviewedAt: start, Rating: ReviewAgain},
		{Kind: "review", ReviewedAt: request.To, Rating: ReviewGood, Before: &ReviewStateSnapshot{State: "review"}},
	}
	result := newStatisticsResult(request, "global")
	result.Dashboard = &StatisticsDashboard{CardBuckets: map[string]int{}}
	populateStatisticsDashboard(request, reviews, cards, &result)
	points := result.Dashboard.Created
	if len(points) != 1 || points[0].Cards != 1 || points[0].Start != time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("unexpected local creation dates: %+v", points)
	}
	stages := result.Dashboard.RatingsByStage
	if len(stages["learning"]) != 1 || stages["learning"]["hard"] != 1 || len(stages["young"]) != 1 ||
		stages["young"]["good"] != 1 || len(stages["mature"]) != 1 || stages["mature"]["easy"] != 1 {
		t.Fatalf("unexpected ratings by recorded pre-review stage: %+v", stages)
	}
}

func TestStatisticsCurrentCardScopeDoesNotResurrectDeletedHistory(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupQueryFixtures(t, ctx, store, now)
	duration := int64(900)
	first := statisticsLegacyReviewEvent(t, "statistics-scope-a", "card-query-1", "source-query-1",
		ReviewAgain, now-2000, &duration)
	second := statisticsLegacyReviewEvent(t, "statistics-scope-b", "card-query-4", "source-query-2",
		ReviewEasy, now-1000, &duration)
	if _, err := store.Apply(ctx, "statistics-scope-reviews", []Change{{Kind: RecordEvent, Event: &first},
		{Kind: RecordEvent, Event: &second}}); err != nil {
		t.Fatal(err)
	}
	cardRevision, found, err := store.Projection().CurrentEntity(ctx, EntityCard, "card-query-1")
	if err != nil || !found {
		t.Fatal(err)
	}
	deleted, err := NewOperationEntityRevision("statistics-scope-delete", EntityCard, "card-query-1",
		[]string{cardRevision.RevisionID}, now, true, map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "statistics-scope-delete",
		[]Change{{Kind: RecordEntityRevision, Revision: &deleted}}); err != nil {
		t.Fatal(err)
	}
	result, err := store.Projection().Statistics(ctx, StatisticsRequest{
		CardIDs: []string{"card-query-1", "card-query-4"}, From: now - 10000, To: now + 1, Now: now,
		Bucket: StatisticsBucketDay, FutureDays: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Scope != "cards" || result.Overview.CurrentCards != 1 || result.Overview.DeletedCards != 0 ||
		result.History.Reviews != 1 || result.History.UniqueCards != 1 || result.History.Lapses != 0 ||
		result.History.Ratings[string(ReviewEasy)] != 1 {
		t.Fatalf("deleted card history entered current-card statistics: %+v", result)
	}
}

func TestStatisticsUsesClientTimeZoneAcrossSeasons(t *testing.T) {
	now := time.Date(2026, 12, 31, 17, 0, 0, 0, time.UTC).UnixMilli()
	midsummer := time.Date(2026, 7, 1, 4, 0, 0, 0, time.UTC).UnixMilli()
	request := StatisticsRequest{Now: now, To: now + 1, Bucket: StatisticsBucketDay, TimeZone: "America/New_York", TimezoneOffsetMinutes: -300}
	reviews := []statisticsReview{{Kind: "review", ReviewedAt: midsummer + 1800000, Rating: ReviewGood, ReviewMode: "normal"}}
	result := newStatisticsResult(request, "global")
	result.Dashboard = &StatisticsDashboard{CardBuckets: map[string]int{}}
	collectReviewStatistics(request, reviews, &result)
	populateStatisticsDashboard(request, reviews, []CardSearchResult{{Card: Card{CreatedAt: midsummer}}}, &result)
	if result.ByHour[0].Reviews != 1 || result.Series[0].Start != midsummer || result.Dashboard.StudyDays[0].Start != midsummer ||
		result.Dashboard.Created[0].Start != midsummer || result.Dashboard.Today.Start != now-12*3600000 {
		t.Fatal("statistics did not use the client offset at each recorded date")
	}
	for _, fallback := range []string{"", "unknown-zone"} {
		request.TimeZone = fallback
		result = newStatisticsResult(request, "global")
		collectReviewStatistics(request, reviews, &result)
		if result.ByHour[23].Reviews != 1 || result.Series[0].Start != midsummer-23*3600000 {
			t.Fatal("missing or unknown zone did not preserve the fixed offset")
		}
	}
}

func TestStatisticsCalendarDayWithSkippedMidnight(t *testing.T) {
	location := StatisticsRequest{TimeZone: "America/Sao_Paulo"}.location()
	previous := time.Date(2018, 11, 3, 0, 0, 0, 0, location)
	sunday := shiftStatisticsDay(previous, 1)
	monday := shiftStatisticsDay(sunday, 1)
	if sunday.Day() != 4 || sunday.Hour() != 1 || monday.Day() != 5 || monday.Hour() != 0 ||
		!shiftStatisticsDay(monday, -1).Equal(sunday) || !shiftStatisticsDay(sunday, -1).Equal(previous) {
		t.Fatalf("incorrect local day boundaries %v, %v, %v", previous, sunday, monday)
	}
}

func TestStatisticsRetentionIntervalsRequireElapsedDay(t *testing.T) {
	const now int64 = 1786431600000
	request := StatisticsRequest{Now: now, To: now + 1, Bucket: StatisticsBucketDay}
	result := newStatisticsResult(request, "global")
	result.Dashboard = &StatisticsDashboard{CardBuckets: map[string]int{}}
	reviews := []statisticsReview{
		{Kind: "review", ReviewMode: "normal", ReviewedAt: now, Rating: ReviewAgain},
		{Kind: "review", ReviewMode: "normal", ReviewedAt: now, Rating: ReviewAgain, Before: &ReviewStateSnapshot{State: "review", LastReview: now - 86400000 + 1}},
		{Kind: "review", ReviewMode: "normal", ReviewedAt: now, Rating: ReviewHard, Before: &ReviewStateSnapshot{State: "relearning", LastReview: now - 86400000}},
		{Kind: "review", ReviewMode: "reinforcement", ReviewedAt: now, Rating: ReviewGood, Before: &ReviewStateSnapshot{State: "review", LastReview: now - 86400000}},
	}
	collectReviewStatistics(request, reviews, &result)
	populateStatisticsDashboard(request, reviews, nil, &result)
	if result.History.RetentionReviews != 3 || result.Dashboard.Retention[0].Reviews != 1 || result.Dashboard.Retention[0].Passed != 1 {
		t.Fatalf("unexpected historical or interval retention: %+v %+v", result.History, result.Dashboard.Retention)
	}
}

func TestStatisticsRejectsAmbiguousScope(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	_, err := store.Projection().Statistics(ctx, StatisticsRequest{
		ReviewSetID: "set", CardIDs: []string{"card"}, Now: 1, Bucket: StatisticsBucketDay,
	})
	if err == nil {
		t.Fatal("statistics accepted multiple scopes")
	}
}

func TestStatisticsLapsesFollowNormalSchedulingState(t *testing.T) {
	now := int64(1786431600000)
	request := StatisticsRequest{From: now - 10000, To: now + 1, Now: now, Bucket: StatisticsBucketDay}
	result := newStatisticsResult(request, "global")
	reviews := []statisticsReview{
		{CardID: "normal-forgotten", Kind: "review", Rating: ReviewAgain, ReviewedAt: now - 3, ReviewMode: "normal",
			Before: &ReviewStateSnapshot{State: "review", Lapses: 2}, After: &ReviewStateSnapshot{State: "relearning", Lapses: 3}},
		{CardID: "normal-forgotten", Kind: "review", Rating: ReviewAgain, ReviewedAt: now - 2, ReviewMode: "normal",
			Before: &ReviewStateSnapshot{State: "relearning", Lapses: 3}, After: &ReviewStateSnapshot{State: "relearning", Lapses: 3}},
		{CardID: "practice-forgotten", Kind: "review", Rating: ReviewAgain, ReviewedAt: now - 1, ReviewMode: "reinforcement",
			Before: &ReviewStateSnapshot{State: "review", Lapses: 1}},
	}
	collectReviewStatistics(request, reviews, &result)
	if result.History.Reviews != 3 || result.History.Ratings[string(ReviewAgain)] != 3 || result.History.Lapses != 1 {
		t.Fatalf("practice or repeated relearning inflated scheduling lapses: %+v", result.History)
	}
}

func TestStatisticsIntersectsReviewSetAndQuery(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupQueryFixtures(t, ctx, store, now)
	query := predicateQuery("flag", QueryEqual, json.RawMessage(`4`))
	validations := 0
	result, err := store.Projection().Statistics(ctx, StatisticsRequest{
		ReviewSetID: "review-set-query", Query: &query, From: now - 86400000, To: now + 1, Now: now,
		Bucket: StatisticsBucketDay, FutureDays: 1,
		ValidateCards: func(_ context.Context, results []CardSearchResult) error {
			validations++
			assertSearchCardIDs(t, results, []string{"card-query-4"})
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if validations != 1 || result.Scope != "reviewSet" || result.Overview.CurrentCards != 1 {
		t.Fatalf("review set query statistics did not intersect scopes: %+v", result)
	}
}

func TestStatisticsEmptyReviewSetDoesNotIncludeGlobalHistory(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupQueryFixtures(t, ctx, store, now)
	revision, err := NewOperationEntityRevision("empty-set", EntityReviewSet, "empty", nil, now-2000, false, ReviewSet{
		ID: "empty", Name: "Empty", NewLimit: 20, ReviewLimit: 200, DefaultReviewMode: "normal",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "empty-set", []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
		t.Fatal(err)
	}
	event := statisticsLegacyReviewEvent(t, "unrelated", "card-query-1", "source-query-1", ReviewGood, now-1000, nil)
	if _, err := store.Apply(ctx, "unrelated-review", []Change{{Kind: RecordEvent, Event: &event}}); err != nil {
		t.Fatal(err)
	}
	result, err := store.Projection().Statistics(ctx, StatisticsRequest{ReviewSetID: "empty", Now: now, Dashboard: true})
	if err != nil || result.Overview.CurrentCards != 0 || result.History.Reviews != 0 || len(result.Dashboard.StudyDays) != 0 {
		t.Fatalf("empty review set included unrelated data: overview=%+v history=%+v err=%v", result.Overview, result.History, err)
	}
}

func TestStatisticsValidatesItsScopeAndCountsStudyEligibleCards(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupQueryFixtures(t, ctx, store, now)
	request := StatisticsRequest{From: now - 86400000, To: now + 1, Now: now, Bucket: StatisticsBucketDay, FutureDays: 1}
	rejected := errors.New("source validation failed")
	request.ValidateCards = func(_ context.Context, results []CardSearchResult) error {
		if len(results) != 5 {
			t.Fatalf("expected the full statistics scope, got %d cards", len(results))
		}
		return rejected
	}
	if _, err := store.Projection().Statistics(ctx, request); !errors.Is(err, rejected) {
		t.Fatalf("statistics did not propagate validation failure: %v", err)
	}
	request.ValidateCards = nil
	result, err := store.Projection().Statistics(ctx, request)
	if err != nil {
		t.Fatal(err)
	}
	if result.Overdue != 0 || len(result.FutureDue) != 1 || result.FutureDue[0].Cards != 2 {
		t.Fatalf("suspended, buried or disabled cards entered the forecast: %+v", result.FutureDue)
	}
}

func TestStatisticsExcludesCardsWithUnresolvedSourceConflict(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	now := int64(1786431600000)
	setupQueryFixtures(t, ctx, store, now)
	base, found, err := store.Projection().CurrentEntity(ctx, EntityCardSource, "source-query-2")
	if err != nil || !found {
		t.Fatalf("base source was not found: found=%v err=%v", found, err)
	}
	for index, operationID := range []string{"statistics-source-branch-a", "statistics-source-branch-b"} {
		var source CardSource
		if err = decodeStrictJSON(base.Payload, &source); err != nil {
			t.Fatal(err)
		}
		source.Priority = []string{"exam", "learning"}[index]
		revision, revisionErr := NewOperationEntityRevision(operationID, EntityCardSource, source.ID,
			[]string{base.RevisionID}, now+int64(index+1), false, source)
		if revisionErr != nil {
			t.Fatal(revisionErr)
		}
		if _, err = store.Apply(ctx, operationID,
			[]Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
	}
	result, err := store.Projection().Statistics(ctx, StatisticsRequest{
		From: now - 86400000, To: now + 1, Now: now, Bucket: StatisticsBucketDay, FutureDays: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Overview.CurrentCards != 2 {
		t.Fatalf("source-conflicted cards entered statistics: %+v", result.Overview)
	}
}

func statisticsLegacyReviewEvent(t *testing.T, operationID, cardID, sourceID string, rating ReviewRating,
	reviewedAt int64, duration *int64) Event {
	t.Helper()
	event, err := NewReviewEvent(operationID, ReviewEventPayload{
		CardID: cardID, SourceID: sourceID, OriginCardID: "legacy-" + cardID, Kind: "review", Rating: rating,
		ReviewedAt: reviewedAt, DurationMS: duration, SchedulerVersion: "legacy-unknown",
		PresetRevisionID: "legacy-preset", SchedulerInput: json.RawMessage(`{}`), ReviewMode: "normal",
	})
	if err != nil {
		t.Fatal(err)
	}
	return event
}
