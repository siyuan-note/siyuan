import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {loadModule} from "../testSupport/loadModule";
import {escapeAttr, escapeHtml} from "../util/escape";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

const harness = () => {
    const handlers = new Map<string, () => void>();
    const boundDates: unknown[] = [];
    const control = (name: string, value = "") => ({value, disabled: false, innerHTML: "", textContent: "",
        querySelectorAll: (): unknown[] => [],
        replaceChildren() {},
        addEventListener: (event: string, handler: () => void) => handlers.set(`${name}:${event}`, handler)});
    let writes = 0;
    const body = {busy: "", setAttribute(_key: string, value: string) { this.busy = value; writes++; }};
    const scope = control("deck");
    const range = control("range", "30");
    const from = control("from", "2026-10-01");
    const to = control("to", "2026-10-30");
    const apply = control("apply");
    const overview = control("overview");
    const status = control("status");
    const controls: Record<string, unknown> = {
        "[data-type=statisticsDeck]": scope, "[data-type=statisticsRange]": range,
        "[data-type=statisticsFrom]": from, "[data-type=statisticsTo]": to, "[data-type=statisticsApply]": apply,
        "[data-statistics-body]": body, "[data-statistics-status]": status, "[data-statistics-overview]": overview,
        "[data-statistics-options]": control("options"), "[data-statistics-content]": control("content"),
    };
    const element = {...control("dialog"), isConnected: true, dataset: {dialogClosing: "false"},
        querySelector: (selector: string) => controls[selector]};
    let options: {content: string, destroyCallback: () => void};
    const requests: Array<{data: Record<string, unknown>, signal: AbortSignal,
        resolve: (result: unknown) => void, reject: (error: Error) => void}> = [];
    const languages = {
        flashcardReviewSet: 'Deck "<&', flashcardStatisticsRange: 'Range "<&', startDate: 'Start "<&',
        endDate: 'End "<&', group: 'Group "<&', type: "Type", flashcardLoadFailed: "Load failed",
        flashcardStatisticsScopeTip: 'Separate history and forecast "<&', flashcardStatistics: "Statistics",
        loading: "Loading...", refresh: "Refresh", flashcardStatisticsInvalidRange: "Invalid dates",
        flashcardAllHistory: "All history", all: "All", custom: "Custom", flashcardReviews: "Reviews",
        flashcardStatisticsRetention: "Retention", day: "Day", week: "Week", month: "Month",
    };
    const api = loadModule<typeof import("./flashcardV2Statistics")>("src/card/flashcardV2Statistics.ts", {
        window: {siyuan: {languages}}, AbortController, setTimeout, clearTimeout, console: {error() {}},
        require(name: string) {
            if (name === "../dialog") return {Dialog: class {element = element; constructor(value: typeof options) { options = value; }}};
            if (name === "../util/escape") return {escapeAttr, escapeHtml};
            if (name === "../datePicker/binding") return {bindDatePicker: (input: unknown) => boundDates.push(input)};
            if (name === "./flashcardV2ReviewChanges") return {onFlashcardV2ReviewChange() {}};
            if (name === "../util/fetch") return {fetchSyncPost: (_url: string, data: Record<string, unknown>, _a: unknown,
                                                                  _b: unknown, signal: AbortSignal) =>
                new Promise((resolve, reject) => requests.push({data, resolve, reject, signal}))};
            if (name === "./flashcardV2StatisticsView") return {
                statisticsSections: {study: "flashcardReviews"}, dateKey: () => "2026-10-01",
                statisticsDayLabel: (days: number) => String(days),
                statisticsCharts: (): {charts: unknown[]} => ({charts: []}),
                statisticsChartMarkup: () => "",
                renderStatisticsOverview: (value: {name: string}) => value.name,
            };
            return {};
        },
    });
    api.openFlashcardStatisticsDashboard("", undefined, () => new Promise(() => {}));
    return {requests, range, scope, from, to, body, overview, status, element, apply, handlers, languages, boundDates,
        get options() { return options; }, get writes() { return writes; }};
};

test("statistics filters have distinct escaped labels and the range explanation is translated", () => {
    const h = harness();
    assert.deepEqual(h.boundDates, [h.from, h.to]);
    for (const key of ["flashcardReviewSet", "flashcardStatisticsRange", "startDate", "endDate"] as const) {
        assert.ok(h.options.content.includes(`<span>${escapeHtml(h.languages[key])}</span>`));
    }
    assert.ok(h.options.content.indexOf(escapeHtml(h.languages.flashcardStatisticsScopeTip)) >
        h.options.content.indexOf('data-type="statisticsApply"'));
    for (const file of readdirSync("appearance/langs").filter(name => name.endsWith(".json"))) {
        const language = JSON.parse(readFileSync(`appearance/langs/${file}`, "utf8"));
        assert.ok(language.flashcardStatisticsScopeTip.length > 0);
        assert.ok(language.flashcardStatisticsCurve.length > 0);
    }
});

test("custom history and selected deck do not limit the forecast horizon", () => {
    const before = Date.now();
    const h = harness();
    h.range.value = "custom";
    h.scope.value = "deck-1";
    h.from.value = "2020-01-01";
    h.to.value = "2020-01-07";
    h.handlers.get("apply:click")();
    const request = h.requests.at(-1).data;
    assert.equal(request.from, new Date("2020-01-01T00:00:00").getTime());
    assert.equal(request.to, new Date("2020-01-08T00:00:00").getTime());
    assert.ok(Number(request.now) >= before && Number(request.now) <= Date.now());
    assert.equal(request.reviewSetID, "deck-1");
    assert.equal(request.futureDays, 365);
    assert.equal(request.dashboard, true);
    assert.equal(request.bucket, "day");
});

for (const phase of ["closing", "detached", "destroyed"]) {
    for (const outcome of ["success", "failure"]) {
        test(`statistics ${outcome} after ${phase} does not update the old dialog`, async () => {
            const h = harness();
            if (phase === "closing") { h.element.dataset.dialogClosing = "true"; }
            if (phase === "detached") { h.element.isConnected = false; }
            if (phase === "destroyed") { h.options.destroyCallback(); }
            const writes = h.writes;
            if (outcome === "success") { h.requests[0].resolve({code: 0, data: {name: "late"}}); }
            else { h.requests[0].reject(new Error("late failure")); }
            await settle();
            h.handlers.get("apply:click")();
            assert.equal(h.requests.length, 1);
            assert.equal(h.writes, writes);
            assert.equal(h.overview.innerHTML, "");
            assert.equal(h.apply.disabled, true);
        });
    }
}

test("the latest statistics request wins and aborts the previous request", async () => {
    const h = harness();
    h.handlers.get("range:change")();
    assert.equal(h.requests[0].signal.aborted, true);
    h.requests[0].resolve({code: 0, data: {name: "old"}});
    await settle();
    assert.equal(h.overview.innerHTML, "");
    assert.equal(h.apply.disabled, true);
    h.requests[1].resolve({code: 0, data: {name: "new"}});
    await settle();
    assert.equal(h.overview.innerHTML, "new");
    assert.equal(h.apply.disabled, false);
    assert.equal(h.body.busy, "false");
});

test("a failed request leaves the refresh button available and can recover", async () => {
    const h = harness();
    h.requests[0].reject(new Error("network"));
    await settle();
    assert.equal(h.status.textContent, "Load failed");
    assert.equal(h.apply.disabled, false);
    h.handlers.get("apply:click")();
    h.requests[1].resolve({code: 0, data: {name: "recovered"}});
    await settle();
    assert.equal(h.overview.innerHTML, "recovered");
    assert.equal(h.status.textContent, "");
});
