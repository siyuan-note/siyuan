import type {
    FlashcardV2StatisticsDistributionPoint,
    FlashcardV2StatisticsResult,
} from "../types/api";
import {escapeAttr, escapeHtml} from "../util/escape";

export const statisticsSections = {
    curve: "flashcardStatisticsCurve",
    study: "flashcardStatisticsStudy",
    durability: "flashcardStatisticsDurability",
    forecast: "flashcardUpcomingReviews",
    calendar: "flashcardStatisticsCalendar",
    distribution: "flashcardStatisticsDistribution",
    retention: "flashcardStatisticsRetention",
} as const;

export type TStatisticsSection = keyof typeof statisticsSections;
export type TStatisticsGranularity = "day" | "week" | "month";

const dayMS = 86400000;
const ratings = ["easy", "good", "hard", "again"] as const;
const ratingColors = [2, 0, 3, 4];
const chartColors = ["--b3-font-color10", "--b3-card-info-color", "--b3-theme-success", "--b3-theme-secondary",
    "--b3-theme-error", "--b3-font-color9", "--b3-graph-heading-point", "--b3-font-color12", "--b3-theme-on-surface"];
const referenceRecall = [100, 34, 28, 25, 25, 25, 25, 25, 25, 25, 25, 25, 24, 24, 24, 22, 21, 17, 15, 12, 4];

interface IStatisticsSeries {
    name: string;
    data: number[];
    color: number;
    type?: "line" | "bar";
    stack?: string;
    percent?: boolean;
    dashed?: boolean;
}

interface IStatisticsChart {
    title: string;
    labels?: string[];
    donut?: boolean;
    dateAxis?: boolean;
    series?: IStatisticsSeries[];
    calendar?: {start: string; end: string; data: [string, number][]};
    detail?: (index: number) => string;
    selectedIndex?: number;
}

export interface IStatisticsViewOptions {
    section: TStatisticsSection;
    studyGranularity: TStatisticsGranularity;
    durabilityGranularity: TStatisticsGranularity;
    studyMode: "ratings" | "activity";
    forecastDays: number;
    percentile: number;
    offsetMinutes: number;
    today: number;
}

const dateText = (value: number, offset: number, options: Intl.DateTimeFormatOptions = {}) =>
    new Date(value + offset * 60000).toLocaleDateString(undefined, {...options, timeZone: "UTC"});
export const dateKey = (value: number, offset: number) =>
    new Date(value + offset * 60000).toISOString().slice(0, 10);

export const statisticsDayLabel = (days: number) => new Intl.NumberFormat(undefined, {style: "unit", unit: "day"}).format(days);
const number = (value: number) => value.toLocaleString();
const percentValue = (value: number) => Number((value * 100).toFixed(1));
const percentText = (value: number) => value.toLocaleString(undefined, {style: "percent", maximumFractionDigits: 1});

const duration = (ms?: number) => ms == null ? "—" : new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: ms >= 60000 ? "minute" : "second",
    maximumFractionDigits: 1,
}).format(ms / (ms >= 60000 ? 60000 : 1000));

const ratingLabel = (rating: typeof ratings[number]) =>
    window.siyuan.languages["cardRating" + rating[0].toUpperCase() + rating.slice(1)];

const metricGrid = (pairs: [string, string | number][], extraClass = "") =>
    `<dl class="card__stats-metrics ${extraClass}">${pairs.map(([label, value]) =>
        `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(typeof value === "number" ? number(value) : value)}</dd></div>`).join("")}</dl>`;

export const renderStatisticsOverview = (stats: FlashcardV2StatisticsResult) => {
    const lang = window.siyuan.languages;
    const dashboard = stats.dashboard;
    const today = dashboard?.today;
    const due = (dashboard?.pastDue ?? 0) + (stats.futureDue?.[0]?.cards ?? 0);
    const history = stats.history;
    const days = new Map((dashboard?.studyDays ?? []).map(day => [day.start, day.reviews]));
    const recent = Array.from({length: 14}, (_, index) => days.get((today?.start ?? 0) - (13 - index) * dayMS) ?? 0);
    const bars = (values: number[]) => {
        const max = Math.max(1, ...values);
        return `<span aria-hidden="true" class="card__stats-spark">${values.map(value =>
            `<i style="--card-bar:${Math.round(value * 100 / max)}%"></i>`).join("")}</span>`;
    };
    const kpi = (label: string, value: string, note: string, graphic = "") =>
        `<div><dt>${escapeHtml(label)}${graphic}</dt><dd>${escapeHtml(value)}</dd>${note ? `<small>${escapeHtml(note)}</small>` : ""}</div>`;
    const progress = Math.round(100 * (today?.reviews ?? 0) / Math.max(1, due + (today?.reviews ?? 0)));
    const ring = `<span aria-hidden="true" class="card__stats-ring" style="--card-progress:${progress}%"></span>`;
    const pair = (label: string, value: number) => `${label} · ${number(value)}`;
    const overview = `<dl class="card__stats-metrics card__stats-kpis">${[
        kpi(lang.flashcardDueCard, number(dashboard ? due : stats.overdue), dashboard ? pair(lang.flashcardStatisticsOverdue, dashboard.pastDue) : "", dashboard ? ring : ""),
        kpi(lang.flashcardStatisticsTodayReviewed, today ? number(today.reviews) : "—", today ? pair(lang.flashcardReviewedCards, today.uniqueCards) : "", bars(recent)),
        kpi(lang.flashcardAccuracy, history.reviews ? percentText(history.accuracy) : "—", pair(lang.flashcardReviews, history.reviews)),
        kpi(lang.flashcardStatisticsStreak, dashboard ? statisticsDayLabel(dashboard.consecutiveDays) : "—", "", bars(recent.map(value => value > 0 ? 1 : 0))),
    ].join("")}</dl>`;
    return overview + (today ? `<section class="card__stats-snapshot"><h3>${escapeHtml(new Date(today.start + 12 * 3600000).toLocaleDateString(undefined,
        {month: "long", day: "numeric", weekday: "short"}))}</h3>` + metricGrid([
        [lang.flashcardReviews, today.reviews], [lang.flashcardReviewedCards, today.uniqueCards],
        [lang.flashcardAccuracy, today.reviews ? percentText(today.correct / today.reviews) : "—"],
        [lang.flashcardTotalReviewDuration, duration(today.durationKnown ? today.durationTotalMS : undefined)],
        [lang.flashcardAverageReviewDuration, duration(today.durationKnown ? today.durationTotalMS / today.durationKnown : undefined)],
        [lang.flashcardStatisticsOverdue, dashboard.pastDue],
    ], "card__stats-today") + "</section>" : "");
};

export const statisticsBucketStart = (value: number, unit: TStatisticsGranularity, offset: number) => {
    const date = new Date(value + offset * 60000);
    date.setUTCHours(0, 0, 0, 0);
    if (unit === "week") {
        date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    } else if (unit === "month") {
        date.setUTCDate(1);
    }
    return date.getTime() - offset * 60000;
};

const recentPeriods = (today: number, unit: TStatisticsGranularity, offset: number) => {
    const length = unit === "month" ? 42 : 90;
    const last = statisticsBucketStart(today, unit, offset);
    return Array.from({length}, (_, index) => {
        const delta = index - length + 1;
        if (unit !== "month") {
            return last + delta * dayMS * (unit === "day" ? 1 : 7);
        }
        const date = new Date(last + offset * 60000);
        date.setUTCMonth(date.getUTCMonth() + delta);
        return date.getTime() - offset * 60000;
    });
};

const studyChart = (stats: FlashcardV2StatisticsResult, options: IStatisticsViewOptions): IStatisticsChart => {
    const lang = window.siyuan.languages;
    const unit = options.studyGranularity;
    const starts = recentPeriods(options.today, unit, options.offsetMinutes);
    const totals = new Map(starts.map(start => [start, {
        reviews: 0, newCards: 0, duration: 0, durationKnown: 0, ratings: {again: 0, hard: 0, good: 0, easy: 0},
    }]));
    for (const day of stats.dashboard?.studyDays ?? []) {
        const point = totals.get(statisticsBucketStart(day.start, unit, options.offsetMinutes));
        if (point) {
            point.reviews += day.reviews;
            point.newCards += day.newCards;
            point.duration += day.durationTotalMS;
            point.durationKnown += day.durationKnown;
            ratings.forEach(rating => point.ratings[rating] += day.ratings?.[rating] ?? 0);
        }
    }
    const points = [...totals.values()];
    const due = (stats.dashboard?.pastDue ?? 0) + (stats.futureDue?.[0]?.cards ?? 0);
    const series: IStatisticsSeries[] = options.studyMode === "ratings" ?
        ratings.map((rating, index) => ({name: ratingLabel(rating), data: points.map(point => point.ratings[rating]),
            color: ratingColors[index], stack: "study"})) : [
            {name: lang.flashcardReviews, data: points.map(point => point.reviews - point.newCards), color: 0, stack: "study"},
            {name: lang.flashcardNewCard, data: points.map(point => point.newCards), color: 2, stack: "study"},
            {name: lang.flashcardDueCard, data: points.map((_, i) => i === points.length - 1 ? due : 0), color: 1, stack: "study"},
        ];
    const detail = (index: number) => {
        const point = points[index];
        if (!point) { return ""; }
        return metricGrid([
            [lang.flashcardReviews, point.reviews],
            [lang.flashcardNewCard, point.newCards],
            [lang.flashcardTotalReviewDuration, duration(point.durationKnown ? point.duration : undefined)],
        ]);
    };
    return {title: lang.flashcardStatisticsStudy, dateAxis: true, labels: starts.map(start => dateText(start, options.offsetMinutes)),
        series, detail, selectedIndex: starts.length - 1};
};

export const trimStatisticsDistribution = (points: FlashcardV2StatisticsDistributionPoint[], percentile: number) => {
    const counts = points.map(point => point.count);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const trim = Math.floor(total * (100 - percentile) / 200);
    let left = trim;
    let right = trim;
    for (let i = 0; i < counts.length && left > 0; i++) {
        const remove = Math.min(left, counts[i]);
        counts[i] -= remove;
        left -= remove;
    }
    for (let i = counts.length - 1; i >= 0 && right > 0; i--) {
        const remove = Math.min(right, counts[i]);
        counts[i] -= remove;
        right -= remove;
    }
    return counts;
};

const renderRetentionByInterval = (stats: FlashcardV2StatisticsResult, metrics: string) => {
    const lang = window.siyuan.languages;
    const rows = (stats.dashboard?.retention ?? []).map(point => {
        const label = point.maxDays === point.minDays ? statisticsDayLabel(point.minDays) :
            point.maxDays ? `${point.minDays}–${statisticsDayLabel(point.maxDays)}` : `≥ ${statisticsDayLabel(point.minDays)}`;
        return `<tr><th scope="row">${escapeHtml(label)}</th><td>${number(point.reviews)}</td>
<td>${point.reviews > 0 ? percentText(point.passed / point.reviews) : "—"}</td></tr>`;
    }).join("");
    return `<div class="card__stats-panel"><h3>${escapeHtml(lang.flashcardTrueRetention)}</h3>
<div class="ft__on-surface">${escapeHtml(lang.flashcardStatisticsRetentionTip)}</div>
<table class="card__stats-table"><thead><tr><th>${escapeHtml(lang.flashcardInterval)}</th>
<th>${escapeHtml(lang.flashcardReviews)}</th><th>${escapeHtml(lang.flashcardTrueRetention)}</th></tr></thead>
<tbody>${rows}</tbody></table>${metrics}</div>`;
};

export const statisticsCharts = (stats: FlashcardV2StatisticsResult, options: IStatisticsViewOptions): {
    charts: IStatisticsChart[]; details?: string; note?: string;
} => {
    const lang = window.siyuan.languages;
    const dashboard = stats.dashboard;
    const date = (start: number) => dateText(start, options.offsetMinutes);
    switch (options.section) {
        case "study":
            return {charts: [studyChart(stats, options)]};
        case "curve": {
            const recall = dashboard?.recall ?? [];
            return {charts: [{title: lang.flashcardStatisticsCurve,
                labels: recall.map(point => statisticsDayLabel(point.days)),
                series: [{name: lang.flashcardStatisticsRecallEstimate, data: recall.map(point => percentValue(point.rate)),
                    color: 0, type: "line", percent: true},
                {name: lang.flashcardStatisticsRecallReference, data: referenceRecall.slice(0, recall.length),
                    color: 1, type: "line", percent: true, dashed: true}]}],
            note: lang.flashcardStatisticsRecallTip};
        }
        case "durability": {
            const starts = recentPeriods(options.today, options.durabilityGranularity, options.offsetMinutes);
            const data = new Map((dashboard?.durability ?? []).map(point =>
                [statisticsBucketStart(point.start, options.durabilityGranularity, options.offsetMinutes), point]));
            const points = starts.map(start => data.get(start));
            return {charts: [{title: lang.flashcardStatisticsDurability, dateAxis: true, labels: starts.map(date),
                series: (["learned", "days10", "days30", "days60", "days90"] as const).map((key, i) => ({
                    name: key === "learned" ? lang.flashcardReviewedCards : `≥ ${statisticsDayLabel(Number(key.slice(4)))}`,
                    data: points.map(point => point?.[key] ?? 0), color: i, type: "line",
                }))}], note: lang.flashcardStatisticsDurabilityTip};
        }
        case "forecast": {
            const future = (stats.futureDue ?? []).slice(0, options.forecastDays);
            return {charts: [{title: lang.flashcardUpcomingReviews, dateAxis: true, labels: future.map(point => date(point.start)),
                series: [{name: lang.flashcardUpcomingReviews, data: future.map(point => point.cards), color: 0, stack: "due"},
                    {name: lang.flashcardStatisticsOverdue, data: future.map((_, i) => i === 0 ? dashboard?.pastDue ?? 0 : 0),
                        color: 4, stack: "due"}]}],
            details: metricGrid([[lang.total, future.reduce((sum, point) => sum + point.cards, 0)],
                [lang.flashcardStatisticsOverdue, dashboard?.pastDue ?? 0]])};
        }
        case "calendar": {
            const end = Math.min(options.today, stats.to - 1);
            const start = Math.max(end - 364 * dayMS, stats.from);
            const calendar = (dashboard?.studyDays ?? []).filter(point => start <= point.start && point.start <= end);
            return {charts: [{title: lang.flashcardStatisticsCalendar, calendar: {
                start: dateKey(start, options.offsetMinutes), end: dateKey(end, options.offsetMinutes),
                data: calendar.map(point => [dateKey(point.start, options.offsetMinutes), point.reviews]),
            }}, {title: lang.flashcardReviews, dateAxis: true, labels: (stats.series ?? []).map(point => date(point.start)),
                series: [{name: lang.flashcardReviews, data: (stats.series ?? []).map(point => point.reviews), color: 0}]}]};
        }
        case "distribution": {
            const fields = [[lang.flashcardInterval, stats.intervalDistribution],
                [lang.flashcardStability, stats.stabilityDistribution], [lang.flashcardDifficulty, stats.difficultyDistribution],
                [lang.flashcardRetrievability, stats.retrievabilityDistribution]] as const;
            const labels = [lang.flashcardNewCard, lang.flashcardLearningCards, lang.flashcardStatisticsWeak,
                lang.flashcardStatisticsStrong, lang.flashcardLeeches, lang.flashcardSuspendedCards,
                lang.flashcardPausedCards, lang.flashcardPendingEdits, lang.flashcardBuriedCards];
            const buckets = ["new", "learning", "weak", "strong", "leech", "suspended", "paused", "editLater", "buried"];
            const counts = buckets.map(bucket => dashboard?.cardBuckets?.[bucket] ?? 0);
            const distribution: IStatisticsChart = {title: lang.flashcardCard, donut: true, labels,
                series: [{name: lang.riffCard, color: 0, data: counts}]};
            return {charts: [distribution, ...fields.map(([title, values]) => ({title, labels: (values ?? []).map(point => point.label),
                series: [{name: lang.riffCard, data: trimStatisticsDistribution(values ?? [], options.percentile), color: 0}]}))]};
        }
        case "retention": {
            const hours = stats.byHour ?? [];
            const stages = ["learning", "young", "mature"];
            const counts = dashboard?.ratingsByStage;
            const grouped: IStatisticsChart = counts ? {title: lang.flashcardStatisticsRetention,
                labels: [lang.flashcardLearningCards, lang.flashcardStatsYoung, lang.flashcardStatsMature],
                series: ratings.map((rating, i) => ({name: ratingLabel(rating), color: ratingColors[i],
                    stack: "ratings", data: stages.map(stage => counts[stage]?.[rating] ?? 0)}))} :
                {title: lang.flashcardStatisticsRetention, labels: ratings.map(ratingLabel),
                    series: [{name: lang.flashcardReviews, color: 0, data: ratings.map(rating => stats.history.ratings?.[rating] ?? 0)}]};
            const created = dashboard?.created ?? [];
            return {charts: [grouped,
            {title: lang.flashcardReviewsByHour, labels: hours.map(hour => `${String(hour.hour).padStart(2, "0")}:00`),
                series: [{name: lang.flashcardReviews, color: 0, data: hours.map(hour => hour.reviews)},
                    {name: lang.flashcardAccuracy, color: 2, data: hours.map(hour => percentValue(hour.retention)),
                        type: "line", percent: true}]},
            {title: lang.flashcardStatsCreated, dateAxis: true, labels: created.map(point => date(point.start)),
                series: [{name: lang.flashcardStatsCreated, color: 2, data: created.map(point => point.cards)}]}],
            details: renderRetentionByInterval(stats, metricGrid([
                [lang.flashcardReviewedCards, stats.history.uniqueCards],
                [lang.flashcardLapses, stats.history.lapses],
                [lang.flashcardTrueRetention, stats.history.retentionReviews ? percentText(stats.history.trueRetention) : "—"],
                [lang.flashcardKnownDurationReviews, stats.history.durationKnown],
                [lang.flashcardUnknownDurationReviews, stats.history.durationUnknown],
            ]))};
        }
    }
};

export const statisticsChartHasData = (chart: IStatisticsChart) =>
    Boolean(chart.calendar ? chart.calendar.data.length : chart.series?.some(series => series.data.some(value => value > 0)));

export const statisticsChartMarkup = (chart: IStatisticsChart, index: number) =>
    `<section class="card__stats-panel"><h3>${escapeHtml(chart.title)}</h3>
${statisticsChartHasData(chart) ? `${chart.calendar ? `<div class="card__stats-calendar-scroll" tabindex="0" role="region" aria-label="${escapeAttr(chart.title)}">` : ""}
<div class="card__stats-chart${chart.calendar ? " card__stats-chart--calendar" : ""}" data-statistics-chart="${index}"
 ${chart.calendar ? `style="--card-calendar-width:${Math.ceil((Date.parse(chart.calendar.end) - Date.parse(chart.calendar.start) + dayMS) / (7 * dayMS)) * 8 + 56}px"` : ""}
 role="img" aria-label="${escapeAttr(chart.title)}"></div>${chart.calendar ? "</div>" : ""}
${chart.detail ? `<div data-statistics-detail="${index}">${chart.detail(chart.selectedIndex)}</div>` : ""}
${statisticsChartTable(chart)}` : `<p class="card__stats-empty">${escapeHtml(window.siyuan.languages.emptyContent)}</p>`}</section>`;

const statisticsChartTable = (chart: IStatisticsChart) => {
    const lang = window.siyuan.languages;
    const labels = chart.calendar ? chart.calendar.data.map(([key]) => key) : chart.labels;
    const series = chart.calendar ? [{name: lang.flashcardReviews, data: chart.calendar.data.map(([, count]) => count),
        percent: false}] : chart.series;
    return `<details class="card__stats-data"><summary>${escapeHtml(lang.flashcardStatisticsData)}</summary><div class="card__stats-data-scroll">
<table class="card__stats-table"><thead><tr><th>${escapeHtml(chart.calendar ? lang.date : chart.title)}</th>
${series.map(item => `<th>${escapeHtml(item.name)}</th>`).join("")}</tr></thead><tbody>
${labels.map((label, i) => `<tr><th scope="row">${escapeHtml(label)}</th>${series.map(item =>
        `<td>${item.percent ? percentText(item.data[i] / 100) : number(item.data[i])}</td>`).join("")}</tr>`).join("")}
</tbody></table></div></details>`;
};

export const statisticsChartOption = (element: HTMLElement, chart: IStatisticsChart) => {
    const style = getComputedStyle(element);
    const ink = style.getPropertyValue("--b3-theme-on-surface").trim();
    const colors = chartColors.map(name => style.getPropertyValue(name).trim());
    const border = style.getPropertyValue("--b3-border-color").trim();
    const locale = new Intl.Locale(document.documentElement.lang || navigator.language).language;
    const common = {animation: false, color: colors, backgroundColor: "transparent", textStyle: {color: ink, fontFamily: style.fontFamily},
        tooltip: {trigger: chart.calendar ? "item" : "axis", renderMode: "richText", textStyle: {fontFamily: style.fontFamily}}};
    if (chart.calendar) {
        return {...common, calendar: {range: [chart.calendar.start, chart.calendar.end], top: 30, left: 30, right: 12,
            cellSize: ["auto", 16], splitLine: {show: false}, itemStyle: {color: style.getPropertyValue("--b3-theme-surface"),
                borderColor: style.getPropertyValue("--b3-theme-background")},
            yearLabel: {show: false}, dayLabel: {nameMap: locale === "zh" ? "cn" : "en", color: ink},
            monthLabel: {nameMap: locale === "zh" ? "cn" : "en", color: ink}}, visualMap: {show: false, min: 0,
            max: Math.max(1, ...chart.calendar.data.map(([, count]) => count)), inRange: {color: [border, colors[0]]}},
        series: [{type: "heatmap", coordinateSystem: "calendar", data: chart.calendar.data}]};
    }
    if (chart.donut) {
        return {...common, tooltip: {...common.tooltip, trigger: "item"},
            legend: {type: "scroll", bottom: 0, textStyle: {color: ink}},
            series: [{type: "pie", radius: ["48%", "72%"], center: ["50%", "44%"], label: {show: false},
                data: chart.labels.map((name, i) => ({name, value: chart.series[0].data[i]}))}]};
    }
    const denseDates = chart.dateAxis && chart.labels.length > 14;
    const dateInterval = (index: number) => {
        const capacity = Math.max(2, Math.floor((element.clientWidth - 100) / 42));
        const last = chart.labels.length - 1;
        const step = Math.ceil(last / (capacity - 1));
        return index === last || (last - index) % step === 0;
    };
    const primaryPercent = chart.series.every(series => series.percent);
    const secondary = !primaryPercent && chart.series.some(series => series.percent);
    const axis = (asPercent: boolean) => ({type: "value", max: asPercent ? 100 : undefined, minInterval: 1,
        axisLabel: {color: ink, formatter: asPercent ? "{value}%" : "{value}"},
        splitLine: {lineStyle: {color: border}}});
    return {...common, grid: {top: 40, right: secondary ? 56 : 24, bottom: denseDates ? 72 : 32, left: 52},
        legend: chart.series.length > 1 ? {type: "scroll", top: 8, textStyle: {color: ink}} : undefined,
        xAxis: {type: "category", data: chart.labels, axisLabel: {color: ink, rotate: denseDates ? 90 : 0,
            interval: denseDates ? dateInterval : "auto", hideOverlap: true},
            axisLine: {lineStyle: {color: border}}},
        yAxis: secondary ? [axis(false), {...axis(true), splitLine: {show: false}}] : [axis(primaryPercent)],
        series: chart.series.map(series => ({name: series.name, data: series.data,
            type: series.type ?? "bar", stack: series.stack, yAxisIndex: secondary && series.percent ? 1 : 0,
            itemStyle: {color: series.dashed ? ink : colors[series.color]},
            lineStyle: {color: series.dashed ? ink : colors[series.color], type: series.dashed ? "dashed" : "solid",
                opacity: series.dashed ? 0.5 : 1},
            showSymbol: series.type === "line" && !series.dashed && chart.labels.length <= 24,
            symbolSize: 4, barMaxWidth: 30}))};
};
