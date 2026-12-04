import {test} from "node:test";
import * as assert from "node:assert/strict";
import {
    statisticsBucketStart, statisticsChartMarkup, statisticsChartOption, statisticsCharts,
    trimStatisticsDistribution, type IStatisticsViewOptions,
} from "./flashcardV2StatisticsView";
import type {FlashcardV2StatisticsResult} from "../types/api";

Object.defineProperty(globalThis, "window", {value: {siyuan: {languages: {
    emptyContent: "No <data>", flashcardStatisticsData: "Data", flashcardUpcomingReviews: "Upcoming",
    flashcardStatisticsOverdue: "Earlier overdue", flashcardReviews: "Reviews", total: "Total",
}}}});

test("statistics time buckets use local midnight and the start of the local week or month", () => {
    const time = Date.UTC(2026, 10, 30, 21);
    assert.equal(statisticsBucketStart(time, "day", 480), Date.UTC(2026, 10, 30, 16));
    assert.equal(statisticsBucketStart(time, "week", 480), Date.UTC(2026, 10, 29, 16));
    assert.equal(statisticsBucketStart(time, "month", 480), Date.UTC(2026, 10, 30, 16));
});

test("distribution trimming preserves zero bins and removes the same count from each tail", () => {
    const points = [0, 2, 20, 18, 0].map((count, index) => ({count, label: String(index), min: index, max: index + 1}));
    assert.deepEqual(trimStatisticsDistribution(points, 100), [0, 2, 20, 18, 0]);
    assert.deepEqual(trimStatisticsDistribution(points, 80), [0, 0, 18, 14, 0]);
    assert.deepEqual(points.map(point => point.count), [0, 2, 20, 18, 0]);
});

test("chart markup escapes labels, shows an empty state and retains zero values in the data table", () => {
    const empty = statisticsChartMarkup({title: "<Title>", labels: ["A"], series: [{name: "Cards", data: [0], color: 0}]}, 0);
    assert.match(empty, /&lt;Title>[\s\S]*No &lt;data>/);
    assert.doesNotMatch(empty, /data-statistics-chart/);
    const html = statisticsChartMarkup({title: "<Title>", labels: ["A", "<B>"],
        series: [{name: "Cards", data: [7, 0], color: 0}]}, 2);
    assert.match(html, /data-statistics-chart="2"/);
    assert.match(html, /&lt;B><\/th><td>0<\/td>/);
    const calendar = statisticsChartMarkup({title: "Calendar", calendar: {
        start: "2026-01-01", end: "2026-12-31", data: [["2026-12-31", 4]],
    }}, 3);
    assert.match(calendar, /class="card__stats-calendar-scroll" tabindex="0"/);
    assert.match(calendar, /--card-calendar-width:480px/);
    assert.match(calendar, /2026-12-31<\/th><td>4<\/td>/);
});

test("the forecast window is independent of history and only stacks prior-day overdue cards on today", () => {
    const today = Date.UTC(2026, 10, 30);
    const stats = {from: today - 7 * 86400000, to: today, futureDue: Array.from({length: 90}, (_, i) =>
        ({start: today + i * 86400000, cards: 3})), dashboard: {pastDue: 4}} as FlashcardV2StatisticsResult;
    const options = {section: "forecast", forecastDays: 30, offsetMinutes: 0, today} as IStatisticsViewOptions;
    const chart = statisticsCharts(stats, options).charts[0];
    assert.equal(chart.labels.length, 30);
    assert.deepEqual(chart.series[0].data.slice(0, 2), [3, 3]);
    assert.deepEqual(chart.series[1].data.slice(0, 2), [4, 0]);
    assert.equal(statisticsCharts(stats, {...options, forecastDays: 90}).charts[0].labels.length, 90);
});

test("long date axes adapt to the chart width while retaining every day and value", t => {
    Object.defineProperty(globalThis, "document", {configurable: true, value: {documentElement: {lang: "en"}}});
    Object.defineProperty(globalThis, "getComputedStyle", {configurable: true,
        value: () => ({fontFamily: "sans-serif", getPropertyValue: () => ""})});
    t.after(() => { Reflect.deleteProperty(globalThis, "document"); Reflect.deleteProperty(globalThis, "getComputedStyle"); });
    const days = Array.from({length: 90}, (_, index) => String(index + 1));
    const values = days.map(Number);
    const element = {clientWidth: 1180};
    const chart = {title: "Forecast", dateAxis: true, labels: days, series: [{name: "Cards", color: 0, data: values}]};
    const option = statisticsChartOption(element as HTMLElement, chart);
    assert.ok("xAxis" in option);
    const interval = option.xAxis.axisLabel.interval;
    assert.ok(typeof interval === "function");
    const desktop = days.filter((_, index) => interval(index));
    element.clientWidth = 380;
    const mobile = days.filter((_, index) => interval(index));
    assert.ok(mobile.length >= 2 && mobile.length < desktop.length && desktop.length < days.length);
    assert.equal(desktop.at(-1), "90");
    assert.equal(mobile.at(-1), "90");
    assert.deepEqual(option.xAxis.data, days);
    assert.deepEqual(option.series[0].data, values);
    const categories = statisticsChartOption(element as HTMLElement, {...chart, dateAxis: false});
    assert.ok("xAxis" in categories);
    assert.equal(categories.xAxis.axisLabel.rotate, 0);
});

test("chart series use theme accents while axis text and reference lines use the text color", t => {
    Object.defineProperty(globalThis, "document", {configurable: true, value: {documentElement: {lang: "en"}}});
    Object.defineProperty(globalThis, "getComputedStyle", {configurable: true,
        value: () => ({fontFamily: "sans-serif", getPropertyValue: (name: string) => name})});
    t.after(() => { Reflect.deleteProperty(globalThis, "document"); Reflect.deleteProperty(globalThis, "getComputedStyle"); });
    const chart = statisticsChartOption({clientWidth: 480} as HTMLElement, {
        title: "Recall", labels: ["0", "1"], series: [
            {name: "Estimate", data: [100, 80], color: 0, type: "line"},
            {name: "Reference", data: [100, 34], color: 1, type: "line", dashed: true},
        ],
    });
    assert.ok("xAxis" in chart);
    const [estimate, reference] = chart.series;
    assert.equal(estimate.lineStyle.color, chart.color[0]);
    assert.equal(estimate.itemStyle.color, estimate.lineStyle.color);
    assert.notEqual(estimate.lineStyle.color, chart.xAxis.axisLabel.color);
    assert.equal(reference.lineStyle.color, chart.xAxis.axisLabel.color);
    assert.equal(reference.lineStyle.type, "dashed");
    assert.equal(new Set(chart.color.slice(0, 5)).size, 5);
});
