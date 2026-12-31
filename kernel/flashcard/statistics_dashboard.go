// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"sort"
	"time"
)

type StatisticsDashboard struct {
	Today           StatisticsStudyDay          `json:"today"`
	StudyDays       []StatisticsStudyDay        `json:"studyDays"`
	Durability      []StatisticsDurabilityPoint `json:"durability"`
	Recall          []StatisticsRecallPoint     `json:"recall"`
	Retention       []StatisticsRetentionPoint  `json:"retention"`
	CardBuckets     map[string]int              `json:"cardBuckets"`
	Created         []StatisticsDuePoint        `json:"created"`
	RatingsByStage  map[string]map[string]int   `json:"ratingsByStage"`
	ConsecutiveDays int                         `json:"consecutiveDays"`
	PastDue         int                         `json:"pastDue"`
}

type StatisticsStudyDay struct {
	StatisticsTimePoint
	Ratings  map[string]int `json:"ratings"`
	NewCards int            `json:"newCards"`
}

type StatisticsDurabilityPoint struct {
	Start   int64 `json:"start"`
	Learned int   `json:"learned"`
	Days10  int   `json:"days10"`
	Days30  int   `json:"days30"`
	Days60  int   `json:"days60"`
	Days90  int   `json:"days90"`
}

type StatisticsRecallPoint struct {
	Days int     `json:"days"`
	Rate float64 `json:"rate"`
}

type StatisticsRetentionPoint struct {
	MinDays int `json:"minDays"`
	MaxDays int `json:"maxDays"`
	Reviews int `json:"reviews"`
	Passed  int `json:"passed"`
}

func statisticsDashboardStart(today time.Time) time.Time {
	return startOfStatisticsDay(time.Date(today.Year(), today.Month()-41, 1, 12, 0, 0, 0, today.Location()))
}

func populateStatisticsDashboard(request StatisticsRequest, reviews []statisticsReview, current []CardSearchResult,
	result *StatisticsResult) {
	location := request.location()
	today := startOfStatisticsDay(time.UnixMilli(request.Now).In(location))
	start := statisticsDashboardStart(today)
	dashboard := &StatisticsDashboard{
		StudyDays:      []StatisticsStudyDay{},
		Durability:     []StatisticsDurabilityPoint{},
		Recall:         []StatisticsRecallPoint{},
		CardBuckets:    result.Dashboard.CardBuckets,
		Created:        []StatisticsDuePoint{},
		RatingsByStage: map[string]map[string]int{"learning": {}, "young": {}, "mature": {}},
		Retention: []StatisticsRetentionPoint{
			{MinDays: 1, MaxDays: 1}, {MinDays: 2, MaxDays: 3}, {MinDays: 4, MaxDays: 7},
			{MinDays: 8, MaxDays: 14}, {MinDays: 15, MaxDays: 60}, {MinDays: 61},
		},
	}
	result.Dashboard = dashboard
	states := map[string]float64{}
	baseTime, todayTime := start.UnixMilli(), today.UnixMilli()
	recallDays := [...]int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 21, 30, 60, 90, 180, 365}
	recallSums := [len(recallDays)]float64{}
	recallSample := 0
	created := map[int64]int{}
	for _, item := range current {
		if at := item.Card.CreatedAt; at > 0 && at >= request.From && at < request.To {
			start := startOfStatisticsBucket(time.UnixMilli(at).In(location), request.Bucket)
			created[start.UnixMilli()]++
		}
		if item.Card.GenerationStatus != GenerationActive {
			continue
		}
		state := item.ReviewState
		if item.isStudyEligible(request.Now) && state.Due < todayTime {
			dashboard.PastDue++
		}
		states[item.Card.ID] = 0
		if state.Reps == 0 || state.Stability <= 0 {
			continue
		}
		if 0 < state.LastReview && state.LastReview < baseTime {
			states[item.Card.ID] = state.Stability
		}
		recallSample++
		for i, days := range recallDays {
			recallSums[i] += projectedRetrievability("review", request.Now, state.Stability,
				request.Now+int64(days)*int64((24*time.Hour)/time.Millisecond))
		}
	}
	for start, cards := range created {
		dashboard.Created = append(dashboard.Created, StatisticsDuePoint{Start: start, Cards: cards})
	}
	sort.Slice(dashboard.Created, func(i, j int) bool { return dashboard.Created[i].Start < dashboard.Created[j].Start })
	for i, days := range recallDays {
		if recallSample > 0 {
			dashboard.Recall = append(dashboard.Recall, StatisticsRecallPoint{Days: days, Rate: recallSums[i] / float64(recallSample)})
		}
	}

	// 第一次可用的复习前快照用于恢复图表区间开始时已存在的稳定度。
	seen := make(map[string]struct{}, len(states))
	for _, review := range reviews {
		_, inScope := states[review.CardID]
		_, alreadySeen := seen[review.CardID]
		if !inScope || alreadySeen || review.Kind != "review" || review.ReviewMode != "normal" ||
			review.ReviewedAt < baseTime || request.Now < review.ReviewedAt || review.Before == nil {
			continue
		}
		seen[review.CardID] = struct{}{}
		if review.Before.Reps > 0 && review.Before.LastReview < baseTime {
			states[review.CardID] = max(0, review.Before.Stability)
		}
	}
	counts := StatisticsDurabilityPoint{}
	for _, stability := range states {
		updateDurabilityCounts(&counts, stability, 1)
	}
	days := map[int64]*StatisticsStudyDay{}
	unique := map[string]struct{}{}
	currentDay := start
	dailyStart := shiftStatisticsDay(today, -89)
	weeklyStart := shiftStatisticsDay(startOfStatisticsBucket(today, StatisticsBucketWeek), -89*7)
	saveDurability := func(end time.Time) {
		for currentDay.Before(end) {
			next := shiftStatisticsDay(currentDay, 1)
			// 趋势按周期末的状态绘制，保留最近 90 天、90 周和 42 个月各自需要的采样点。
			if !request.CompactDurability || !currentDay.Before(dailyStart) ||
				(!currentDay.Before(weeklyStart) && next.Weekday() == time.Monday) || next.Day() == 1 {
				counts.Start = currentDay.UnixMilli()
				dashboard.Durability = append(dashboard.Durability, counts)
			}
			currentDay = next
		}
	}
	for _, review := range reviews {
		if review.Kind != "review" {
			continue
		}
		if request.From <= review.ReviewedAt && review.ReviewedAt < request.To {
			countStatisticsRetention(dashboard.Retention, review)
			if before := review.Before; before != nil {
				stage := "young"
				if before.State == "learning" || before.State == "relearning" {
					stage = "learning"
				} else if before.ScheduledDays >= 21 {
					stage = "mature"
				}
				dashboard.RatingsByStage[stage][string(review.Rating)]++
			}
		}
		if review.ReviewedAt < baseTime || request.Now < review.ReviewedAt {
			continue
		}
		date := startOfStatisticsDay(time.UnixMilli(review.ReviewedAt).In(location))
		if currentDay.Before(date) {
			saveDurability(date)
			clear(unique)
		}
		day := days[date.UnixMilli()]
		if day == nil {
			day = &StatisticsStudyDay{StatisticsTimePoint: StatisticsTimePoint{Start: date.UnixMilli()}, Ratings: map[string]int{}}
			days[date.UnixMilli()] = day
		}
		day.Reviews++
		day.Ratings[string(review.Rating)]++
		if review.Rating == ReviewHard || review.Rating == ReviewGood || review.Rating == ReviewEasy {
			day.Correct++
		}
		if _, found := unique[review.CardID]; !found {
			unique[review.CardID] = struct{}{}
			day.UniqueCards++
		}
		if review.DurationMS.Valid {
			day.DurationKnown++
			day.DurationTotalMS += review.DurationMS.Int64
		}
		if review.ReviewMode != "normal" || review.After == nil {
			continue
		}
		if review.After.Reps == 1 && (review.Before == nil || review.Before.Reps == 0) {
			day.NewCards++
		}
		if previous, found := states[review.CardID]; found {
			updateDurabilityCounts(&counts, previous, -1)
			states[review.CardID] = max(0, review.After.Stability)
			updateDurabilityCounts(&counts, states[review.CardID], 1)
		}
	}
	saveDurability(shiftStatisticsDay(today, 1))
	dashboard.Today = StatisticsStudyDay{StatisticsTimePoint: StatisticsTimePoint{Start: todayTime}, Ratings: map[string]int{}}
	if day := days[todayTime]; day != nil {
		dashboard.Today = *day
	} else {
		today = shiftStatisticsDay(today, -1)
	}
	for date := today; days[date.UnixMilli()] != nil; date = shiftStatisticsDay(date, -1) {
		dashboard.ConsecutiveDays++
	}
	for _, day := range days {
		dashboard.StudyDays = append(dashboard.StudyDays, *day)
	}
	sort.Slice(dashboard.StudyDays, func(i, j int) bool { return dashboard.StudyDays[i].Start < dashboard.StudyDays[j].Start })
}

func dashboardCardBucket(item CardSearchResult, now int64, leech bool) string {
	state := item.ReviewState
	switch {
	case state.Suspended:
		return "suspended"
	case item.EffectivePriority == "paused":
		return "paused"
	case state.BuriedUntil > now:
		return "buried"
	case item.Card.EditLater != nil:
		return "editLater"
	case leech:
		return "leech"
	case state.State == "new":
		return "new"
	case state.State == "learning" || state.State == "relearning":
		return "learning"
	case state.Stability < 21:
		return "weak"
	default:
		return "strong"
	}
}

func updateDurabilityCounts(counts *StatisticsDurabilityPoint, stability float64, change int) {
	if stability <= 0 {
		return
	}
	counts.Learned += change
	for _, threshold := range [...]struct {
		days  float64
		count *int
	}{{10, &counts.Days10}, {30, &counts.Days30}, {60, &counts.Days60}, {90, &counts.Days90}} {
		if stability >= threshold.days {
			*threshold.count += change
		}
	}
}

func countStatisticsRetention(points []StatisticsRetentionPoint, review statisticsReview) {
	if review.ReviewMode != "normal" || review.Before == nil ||
		(review.Before.State != "review" && review.Before.State != "relearning") || review.Before.LastReview <= 0 {
		return
	}
	elapsed := int((review.ReviewedAt - review.Before.LastReview) / int64((24*time.Hour)/time.Millisecond))
	for i := range points {
		point := &points[i]
		if point.MinDays <= elapsed && (point.MaxDays == 0 || elapsed <= point.MaxDays) {
			point.Reviews++
			if review.Rating == ReviewHard || review.Rating == ReviewGood || review.Rating == ReviewEasy {
				point.Passed++
			}
			return
		}
	}
}
