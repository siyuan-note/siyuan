import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {loadModule} from "../testSupport/loadModule";
import {escapeAttr, escapeHtml} from "../util/escape";
import type {IFlashcardStatisticsTabData} from "./flashcardV2Statistics";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

const harness = (initial?: IFlashcardStatisticsTabData, openTab?: (data: IFlashcardStatisticsTabData) => Promise<boolean>) => {
    const handlers = new Map<string, (event?: unknown) => void>();
    const boundDates: unknown[] = [];
    const control = (name: string, value = "") => ({value, disabled: false, innerHTML: "", textContent: "",
        querySelectorAll: (): unknown[] => [],
        replaceChildren() {},
        addEventListener: (event: string, handler: (event?: unknown) => void) => handlers.set(`${name}:${event}`, handler)});
    let writes = 0;
    const body = {busy: "", setAttribute(_key: string, value: string) { this.busy = value; writes++; }};
    const deck = control("deck", initial?.reviewSetID);
    const scope = control("scope", initial?.scopeMode ?? (initial?.reviewSetID ? "deck" : "active"));
    const chooseRange = (value: string) => handlers.get("dialog:click")({target: {
        closest: (selector: string) => selector === "[data-statistics-range]" ? {dataset: {statisticsRange: value}} : null,
    }});
    const from = control("from", "2026-10-01");
    const to = control("to", "2026-10-30");
    const apply = control("apply");
    const open = control("open");
    const overview = control("overview");
    const status = control("status");
    const controls: Record<string, unknown> = {
        "[data-type=statisticsDeck]": deck, "[data-type=statisticsScope]": scope,
        "[data-type=statisticsFrom]": from, "[data-type=statisticsTo]": to, "[data-type=statisticsApply]": apply,
        "[data-type=statisticsOpenTab]": openTab && open,
        "[data-statistics-body]": body, "[data-statistics-status]": status, "[data-statistics-overview]": overview,
        "[data-statistics-options]": control("options"), "[data-statistics-content]": control("content"),
    };
    const ownerDocument = Object.assign(new EventTarget(), {hidden: false});
    let review: () => void;
    let visibility: (entries: {isIntersecting: boolean}[]) => void;
    let disconnected = false;
    let observations = 0;
    const element = {...control("dialog"), ownerDocument, isConnected: true, dataset: {dialogClosing: "false"},
        getClientRects: () => [{}],
        querySelector: (selector: string) => controls[selector]};
    let options: {content: string, destroyCallback: () => void};
    const mount = new AbortController();
    const requests: Array<{data: Record<string, unknown>, signal: AbortSignal,
        resolve: (result: unknown) => void, reject: (error: Error) => void}> = [];
    const languages = {
        flashcardStatsScope: 'Scope "<&', flashcardStatsActive: "Active", flashcardStatsDeck: "Deck", flashcardStatsHistory: "History",
        flashcardReviewSet: 'Deck "<&', flashcardStatisticsRange: 'Range "<&', startDate: 'Start "<&',
        endDate: 'End "<&', group: 'Group "<&', type: "Type", flashcardLoadFailed: "Load failed",
        flashcardStatisticsScopeTip: 'Separate history and forecast "<&', flashcardStatistics: "Statistics",
        loading: "Loading...", refresh: "Refresh", flashcardStatisticsInvalidRange: "Invalid dates", openInNewTab: "Open in New Tab",
        flashcardAllHistory: "All history", all: "All", custom: "Custom", flashcardReviews: "Reviews",
        flashcardStatisticsCurve: "Curve", flashcardStatisticsRetention: "Retention", day: "Day", week: "Week", month: "Month",
    };
    const api = loadModule<typeof import("./flashcardV2Statistics")>("src/card/flashcardV2Statistics.ts", {
        window: {siyuan: {languages}}, AbortController, setTimeout, clearTimeout, console: {error() {}},
        IntersectionObserver: class {
            constructor(callback: typeof visibility) { visibility = callback; }
            observe() { observations++; }
            unobserve() {}
            disconnect() { disconnected = true; }
        },
        require(name: string) {
            if (name === "../dialog/adaptiveDialog") return {AdaptiveDialog: class {
                element = element;
                constructor(value: typeof options) { options = value; }
                destroy() { element.isConnected = false; options.destroyCallback(); }
            }};
            if (name === "../util/escape") return {escapeAttr, escapeHtml};
            if (name === "../datePicker/binding") return {bindDatePicker: (input: unknown) => boundDates.push(input)};
            if (name === "./flashcardV2ReviewChanges") return {onFlashcardV2ReviewChange(callback: () => void) { review = callback; }};
            if (name === "../util/fetch") return {fetchSyncPost: (_url: string, data: Record<string, unknown>, _a: unknown,
                                                                  _b: unknown, signal: AbortSignal) =>
                new Promise((resolve, reject) => requests.push({data, resolve, reject, signal}))};
            if (name === "./flashcardV2StatisticsView") return {
                statisticsSections: {curve: "flashcardStatisticsCurve", study: "flashcardReviews"}, dateKey: () => "2026-10-01",
                statisticsDayLabel: (days: number) => String(days),
                statisticsCharts: (): {charts: unknown[]} => ({charts: []}),
                statisticsChartMarkup: () => "",
                renderStatisticsOverview: (value: {name: string}) => value.name,
            };
            return {};
        },
    });
    api.openFlashcardStatisticsDashboard(initial?.reviewSetID || "", initial?.query, () => new Promise(() => {}), {
        initial, openTab, mount: initial ? {element: element as unknown as HTMLElement, signal: mount.signal} : undefined,
    });
    return {requests, chooseRange, deck, scope, from, to, body, overview, status, element, apply, handlers, languages, boundDates,
        mount, open, review, visibility, get observations() { return observations; },
        get disconnected() { return disconnected; }, get options() { return options; }, get writes() { return writes; }};
};

test("statistics filters have distinct escaped labels and the range explanation is translated", () => {
    const h = harness();
    assert.deepEqual(h.boundDates, [h.from, h.to]);
    for (const key of ["flashcardReviewSet", "flashcardStatsScope", "startDate", "endDate"] as const) {
        assert.ok(h.options.content.includes(`<span>${escapeHtml(h.languages[key])}</span>`));
    }
    assert.ok(h.options.content.includes(`role="group" aria-label="${escapeAttr(h.languages.flashcardStatisticsRange)}"`));
    assert.match(h.options.content, /data-statistics-range="365"[^>]*aria-pressed="true"/);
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
    h.chooseRange("custom");
    h.deck.value = "deck-1";
    h.handlers.get("deck:change")();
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
    assert.equal(request.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.equal(request.compactDurability, true);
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

test("hidden statistics defer review refresh until both the pane and document are visible", async () => {
    const h = harness({reviewSetID: ""});
    h.element.getClientRects = () => [];
    h.review();
    h.review();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(h.requests.length, 1);
    assert.equal(h.observations, 2);
    h.visibility([{isIntersecting: false}]);
    h.element.getClientRects = () => [{}];
    h.element.ownerDocument.dispatchEvent(new Event("visibilitychange"));
    assert.equal(h.requests.length, 1);
    h.element.ownerDocument.hidden = true;
    h.visibility([{isIntersecting: true}]);
    assert.equal(h.requests.length, 1);
    h.element.ownerDocument.hidden = false;
    h.element.ownerDocument.dispatchEvent(new Event("visibilitychange"));
    h.visibility([{isIntersecting: true}]);
    assert.equal(h.requests.length, 2);
    h.review();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(h.requests.length, 3);
    h.mount.abort();
    assert.equal(h.disconnected, true);
});

test("the latest statistics request wins and aborts the previous request", async () => {
    const h = harness();
    h.chooseRange("30");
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

test("range changes choose a default study interval until the user selects one", async () => {
    for (const manual of [false, true]) {
        let opened: IFlashcardStatisticsTabData;
        const h = harness(undefined, async (data) => { opened = data; return true; });
        if (manual) {
            h.handlers.get("dialog:click")({target: {
                closest: (selector: string) => selector === "[data-statistics-tab]" ? {dataset: {statisticsTab: "study"}} : null,
            }});
            h.handlers.get("options:change")({target: {dataset: {type: "sectionGranularity"}, value: "month"}});
        }
        h.chooseRange("7");
        h.handlers.get("open:click")();
        await settle();
        assert.equal(opened.view.studyGranularity, manual ? "month" : "day");
        assert.equal(!!opened.view.manualStudyGranularity, manual);
    }
});

test("opening statistics in a tab carries the deck, dates and dashboard state", async () => {
    let opened: IFlashcardStatisticsTabData;
    const h = harness(undefined, async (data) => { opened = data; return true; });
    assert.match(h.options.content, /data-type="statisticsOpenTab"/);
    h.deck.value = "selected";
    h.handlers.get("deck:change")();
    h.chooseRange("custom");
    h.handlers.get("open:click")();
    await settle();
    assert.equal(opened.reviewSetID, "selected");
    assert.equal(opened.range, "custom");
    assert.equal(opened.from, h.from.value);
    assert.equal(opened.to, h.to.value);
    assert.equal(opened.scopeMode, "deck");
    assert.equal(opened.view.section, "curve");
    assert.equal(h.element.isConnected, false);
    assert.equal(h.requests[0].signal.aborted, true);
});

test("a mounted statistics tab restores its range and aborts on close", async () => {
    const h = harness({reviewSetID: "retained", range: "custom", from: "2026-11-01", to: "2026-11-29"});
    const request = h.requests[0];
    assert.equal(h.options, undefined);
    assert.doesNotMatch(h.element.innerHTML, /data-type="statisticsOpenTab"/);
    assert.match(h.element.innerHTML, /data-statistics-range="custom"[^>]*aria-pressed="true"/);
    assert.equal(request.data.reviewSetID, "retained");
    assert.equal(request.data.from, new Date("2026-11-01T00:00:00").getTime());
    h.mount.abort();
    assert.equal(request.signal.aborted, true);
    request.resolve({code: 0, data: {name: "discarded"}});
    await settle();
    assert.equal(h.overview.innerHTML, "");
});

test("switching from deck to all history clears the deck and includes deleted cards", () => {
    const h = harness({reviewSetID: "selected"});
    assert.equal(h.requests[0].data.activeOnly, true);
    h.scope.value = "history";
    h.handlers.get("scope:change")();
    assert.equal(h.requests.at(-1).data.reviewSetID, "");
    assert.equal(h.requests.at(-1).data.activeOnly, false);
});
