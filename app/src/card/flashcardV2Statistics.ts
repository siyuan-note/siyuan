import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {bindDatePicker} from "../datePicker/binding";
import {loadECharts} from "../protyle/util/echarts";
import type {FlashcardV2StatisticsResult} from "../types/api";
import {escapeAttr, escapeHtml} from "../util/escape";
import {fetchSyncPost} from "../util/fetch";
import type {IFlashcardQueryAST} from "./flashcardV2Query";
import {onFlashcardV2ReviewChange} from "./flashcardV2ReviewChanges";
import {
    dateKey, renderStatisticsOverview, statisticsChartMarkup, statisticsChartOption, statisticsCharts,
    statisticsDayLabel, statisticsSections, type IStatisticsViewOptions, type TStatisticsGranularity,
    type TStatisticsSection,
} from "./flashcardV2StatisticsView";

const tabs = Object.keys(statisticsSections) as TStatisticsSection[];
const units = ["day", "week", "month"] as const;
const granularity = (label: string, value: TStatisticsGranularity) =>
    `<select class="b3-select" data-type="sectionGranularity" aria-label="${escapeAttr(label)}">${units.map(unit =>
        `<option value="${unit}"${value === unit ? " selected" : ""}>${escapeHtml(window.siyuan.languages[unit])}</option>`).join("")}</select>`;

export interface IFlashcardStatisticsTabData {
    reviewSetID: string;
    query?: IFlashcardQueryAST;
    range?: string;
    scopeMode?: "active" | "deck" | "history";
    from?: string;
    to?: string;
    view?: IStatisticsViewOptions;
}

export interface IFlashcardStatisticsMount {
    element: HTMLElement;
    signal: AbortSignal;
}

export const openFlashcardStatisticsDashboard = (reviewSetID: string, query: IFlashcardQueryAST | undefined,
    getDecks: (signal: AbortSignal) => Promise<{id: string; name: string}[]>,
    presentation: {
        mount?: IFlashcardStatisticsMount,
        initial?: IFlashcardStatisticsTabData,
        openTab?: (data: IFlashcardStatisticsTabData) => Promise<unknown>
    } = {}) => {
    const {mount, initial, openTab} = presentation;
    if (mount?.signal.aborted) { return; }
    const lang = window.siyuan.languages;
    const initialNow = new Date();
    const initialStart = new Date(initialNow);
    initialStart.setDate(initialStart.getDate() - 364);
    const ranges = ["1", "7", "30", "90", "365", "all", "custom"];
    let range = ranges.includes(initial?.range) ? initial.range : "365";
    const scopeMode = initial?.scopeMode ?? (reviewSetID ? "deck" : "active");
    const lifetime = new AbortController();
    const options: IStatisticsViewOptions = {
        section: "curve", studyGranularity: "week", durabilityGranularity: "day", studyMode: "ratings",
        forecastDays: 30, percentile: 100, ...initial?.view,
        today: initialNow.getTime(), bucket: "month",
    };
    let data: FlashcardV2StatisticsResult;
    let activeRequest: AbortController;
    let chartGeneration = 0;
    let chartElements: HTMLElement[] = [];
    let chartObserver: ResizeObserver;
    let resizeTimer: ReturnType<typeof setTimeout>;
    let reviewTimer: ReturnType<typeof setTimeout>;
    let reviewDirty = false;
    const clearCharts = () => {
        chartGeneration++;
        clearTimeout(resizeTimer);
        chartObserver?.disconnect();
        chartElements.forEach(element => window.echarts?.dispose(element));
        chartElements = [];
    };
    const destroy = () => {
        lifetime.abort();
        activeRequest?.abort();
        clearTimeout(reviewTimer);
        clearCharts();
    };
    const contentHTML = `<div class="b3-dialog__content card__v2-statistics">
<div class="card__stats-toolbar">
<label><span>${escapeHtml(lang.flashcardStatsScope)}</span><select class="b3-select" data-type="statisticsScope">
${([["active", lang.flashcardStatsActive], ["deck", lang.flashcardStatsDeck], ["history", lang.flashcardStatsHistory]] as const).map(([key, label]) =>
        `<option value="${key}"${scopeMode === key ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select></label>
<label><span>${escapeHtml(lang.flashcardReviewSet)}</span><select data-type="statisticsDeck" class="b3-select">
<option value="">${escapeHtml(lang.all)}</option>${reviewSetID ?
        `<option value="${escapeAttr(reviewSetID)}" selected>${escapeHtml(lang.flashcardReviewSet)}</option>` : ""}</select></label>
<div class="card__stats-range-row"><div class="card__stats-range" role="group" aria-label="${escapeAttr(lang.flashcardStatisticsRange)}">
${ranges.map(key => `<button type="button" data-statistics-range="${key}" class="b3-button b3-button--text" aria-pressed="${range === key}">${escapeHtml(
        key === "custom" ? lang.custom : key === "all" ? lang.all : statisticsDayLabel(Number(key)))}</button>`).join("")}</div>
<button data-type="statisticsApply" type="button" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(lang.refresh)}"><svg aria-hidden="true"><use xlink:href="#iconRefresh"></use></svg></button></div>
<label class="fn__none" data-custom-date><span>${escapeHtml(lang.startDate)}</span><input data-type="statisticsFrom" class="b3-text-field"
 type="date" value="${dateKey(initialStart.getTime())}"></label>
<label class="fn__none" data-custom-date><span>${escapeHtml(lang.endDate)}</span><input data-type="statisticsTo" class="b3-text-field"
 type="date" value="${dateKey(options.today)}"></label>
${openTab ? `<button data-type="statisticsOpenTab" type="button" class="b3-button b3-button--outline">${escapeHtml(lang.openInNewTab)}</button>` : ""}
</div>
<div class="card__stats-note ft__on-surface">${escapeHtml(lang.flashcardStatisticsScopeTip)}</div>
<div data-statistics-status role="status" class="card__stats-status"></div>
<div class="card__stats-body" data-statistics-body aria-busy="true">
<div data-statistics-overview></div>
<div class="card__stats-section-bar">
<div class="card__stats-tabs" role="group" aria-label="${escapeAttr(lang.flashcardStatistics)}">${tabs.map(tab =>
        `<button type="button" class="b3-button b3-button--text" data-statistics-tab="${tab}" aria-pressed="${tab === options.section}">
${escapeHtml(lang[statisticsSections[tab]])}</button>`).join("")}</div>
<div class="card__stats-options" data-statistics-options></div></div>
<div data-statistics-content></div></div></div>`;
    const dialog = mount ? undefined : new AdaptiveDialog({
        mobileSheet: {initiallyExpanded: true},
        titleIcon: "iconChartColumnIncreasing",
        title: lang.flashcardStatistics,
        containerClassName: "card__dashboard-dialog",
        width: "min(1180px, 96vw)",
        height: "min(880px, 90vh)",
        destroyCallback: destroy,
        content: contentHTML,
    });
    const root = mount?.element ?? dialog.element;
    if (mount) {
        root.innerHTML = contentHTML;
        mount.signal.addEventListener("abort", destroy, {once: true});
    }
    const active = () => !lifetime.signal.aborted && root.isConnected && root.dataset.dialogClosing !== "true";
    const deck = root.querySelector<HTMLSelectElement>("[data-type=statisticsDeck]");
    const scope = root.querySelector<HTMLSelectElement>("[data-type=statisticsScope]");
    const from = root.querySelector<HTMLInputElement>("[data-type=statisticsFrom]");
    const to = root.querySelector<HTMLInputElement>("[data-type=statisticsTo]");
    const apply = root.querySelector<HTMLButtonElement>("[data-type=statisticsApply]");
    const openTabButton = root.querySelector<HTMLButtonElement>("[data-type=statisticsOpenTab]");
    const status = root.querySelector<HTMLElement>("[data-statistics-status]");
    const body = root.querySelector<HTMLElement>("[data-statistics-body]");
    const overview = root.querySelector<HTMLElement>("[data-statistics-overview]");
    const sectionOptions = root.querySelector<HTMLElement>("[data-statistics-options]");
    const content = root.querySelector<HTMLElement>("[data-statistics-content]");
    bindDatePicker(from);
    bindDatePicker(to);
    const updateRange = () => {
        root.querySelectorAll("[data-statistics-range]").forEach(button =>
            button.setAttribute("aria-pressed", String(button.getAttribute("data-statistics-range") === range)));
        root.querySelectorAll("[data-custom-date]").forEach(element => element.classList.toggle("fn__none", range !== "custom"));
    };
    updateRange();
    if (initial?.from) { from.value = initial.from; }
    if (initial?.to) { to.value = initial.to; }

    const render = async (updateControls = false) => {
        clearCharts();
        const currentChart = chartGeneration;
        if (updateControls) {
            const group = escapeAttr(lang.group);
            switch (options.section) {
                case "study":
                    sectionOptions.innerHTML = `<select data-type="studyMode" class="b3-select" aria-label="${escapeAttr(lang.type)}">
<option value="ratings"${options.studyMode === "ratings" ? " selected" : ""}>${escapeHtml(lang.flashcardStatisticsRetention)}</option>
<option value="activity"${options.studyMode === "activity" ? " selected" : ""}>${escapeHtml(lang.flashcardReviews)}</option></select>` +
                        granularity(group, options.studyGranularity);
                    break;
                case "durability":
                    sectionOptions.innerHTML = granularity(group, options.durabilityGranularity);
                    break;
                case "forecast":
                    sectionOptions.innerHTML = `<select class="b3-select" data-type="forecastDays" aria-label="${escapeAttr(lang.flashcardUpcomingReviews)}">
${[30, 90, 365].map(days => `<option value="${days}"${days === options.forecastDays ? " selected" : ""}>
${escapeHtml(statisticsDayLabel(days))}</option>`).join("")}</select>`;
                    break;
                case "distribution":
                    sectionOptions.innerHTML = `<label>${escapeHtml(lang.flashcardStatisticsPercentile)} <select class="b3-select" data-type="percentile">
${[100, 95, 90, 80].map(value => `<option value="${value}"${value === options.percentile ? " selected" : ""}>${value}%</option>`).join("")}</select></label>`;
                    break;
                default:
                    sectionOptions.replaceChildren();
            }
        }
        if (!data) { return; }
        const {charts, details, note} = statisticsCharts(data, options);
        content.innerHTML = `<div class="card__stats-panels" data-section="${options.section}">${options.section === "retention" ? details ?? "" : ""}${charts.map(statisticsChartMarkup).join("")}${options.section === "retention" ? "" : details ?? ""}</div>
${note ? `<p class="card__stats-note ft__on-surface">${escapeHtml(note)}</p>` : ""}`;
        const elements = Array.from(content.querySelectorAll<HTMLElement>("[data-statistics-chart]"));
        if (!elements.length) { return; }
        try {
            await loadECharts();
            if (!active() || currentChart !== chartGeneration) { return; }
            if (!window.echarts) { throw new Error("ECharts unavailable"); }
            chartElements = elements;
            const instances = elements.map(element => {
                const index = Number(element.dataset.statisticsChart);
                const model = charts[index];
                const chart = window.echarts.init(element);
                chart.setOption(statisticsChartOption(element, model));
                if (model.detail) {
                    chart.on("click", (event: {dataIndex?: number}) => {
                        if (event.dataIndex === undefined) { return; }
                        const detail = content.querySelector<HTMLElement>(`[data-statistics-detail="${index}"]`);
                        detail.innerHTML = model.detail(event.dataIndex);
                    });
                }
                return chart;
            });
            chartObserver = new ResizeObserver(() => {
                clearTimeout(resizeTimer);
                resizeTimer = setTimeout(() => {
                    if (active() && currentChart === chartGeneration) {
                        instances.forEach(instance => instance.resize());
                    }
                }, 120);
            });
            elements.forEach(element => chartObserver.observe(element));
        } catch (error) {
            if (active() && currentChart === chartGeneration) {
                elements.forEach(element => {
                    element.classList.add("card__stats-empty");
                    element.textContent = lang.flashcardLoadFailed;
                });
            }
            console.error(error);
        }
    };

    const load = async () => {
        if (!active()) { return; }
        clearTimeout(reviewTimer);
        reviewDirty = false;
        activeRequest?.abort();
        const request = new AbortController();
        activeRequest = request;
        const now = new Date();
        const start = range === "custom" ? new Date(from.value + "T00:00:00") : new Date(now);
        const end = range === "custom" ? new Date(to.value + "T00:00:00") : new Date(now);
        if (range !== "custom") {
            start.setDate(start.getDate() - (Number(range) || 1) + 1);
            start.setHours(0, 0, 0, 0);
        }
        end.setDate(end.getDate() + 1);
        end.setHours(0, 0, 0, 0);
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end) {
            body.setAttribute("aria-busy", "false");
            status.textContent = lang.flashcardStatisticsInvalidRange;
            apply.disabled = false;
            return;
        }
        const dateRange = range;
        const bucket = dateRange === "all" || Number(dateRange) > 90 ? "month" : "day";
        body.setAttribute("aria-busy", "true");
        apply.disabled = true;
        status.textContent = lang.loading;
        try {
            const response = await fetchSyncPost("/api/flashcard/getStatistics", {
                reviewSetID: deck.value, activeOnly: scope.value !== "history", query, from: dateRange === "all" ? 0 : start.getTime(), to: end.getTime(),
                now: now.getTime(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                timezoneOffsetMinutes: -now.getTimezoneOffset(), futureDays: 365, bucket, dashboard: true, compactDurability: true,
            }, undefined, false, request.signal);
            if (!active() || activeRequest !== request) { return; }
            if (response.code !== 0) {
                status.textContent = response.msg || lang.flashcardLoadFailed;
                return;
            }
            options.today = now.getTime();
            options.bucket = bucket;
            data = response.data;
            status.textContent = "";
            overview.innerHTML = renderStatisticsOverview(data);
            void render();
        } catch (error) {
            if (active() && activeRequest === request && !request.signal.aborted) {
                status.textContent = lang.flashcardLoadFailed;
                console.error(error);
            }
        } finally {
            if (active() && activeRequest === request) {
                body.setAttribute("aria-busy", "false");
                apply.disabled = false;
            }
        }
    };

    const listener = {signal: lifetime.signal};
    root.addEventListener("click", (event) => {
        const target = event.target as Element;
        const rangeButton = target.closest<HTMLButtonElement>("[data-statistics-range]");
        if (rangeButton) {
            range = rangeButton.dataset.statisticsRange;
            if (range !== "custom" && !options.manualStudyGranularity) {
                options.studyGranularity = range === "all" ? "month" : Number(range) > 90 ? "week" : "day";
            }
            updateRange();
            void render(true);
            void load();
            return;
        }
        const button = target.closest<HTMLButtonElement>("[data-statistics-tab]");
        if (!button) { return; }
        options.section = button.dataset.statisticsTab as TStatisticsSection;
        root.querySelectorAll("[data-statistics-tab]").forEach(tab => tab.setAttribute("aria-pressed", String(tab === button)));
        void render(true);
    }, listener);
    sectionOptions.addEventListener("change", (event) => {
        const select = event.target as HTMLSelectElement;
        switch (select.dataset.type) {
            case "sectionGranularity":
                if (options.section === "study") {
                    options.studyGranularity = select.value as TStatisticsGranularity;
                    options.manualStudyGranularity = true;
                } else {
                    options.durabilityGranularity = select.value as TStatisticsGranularity;
                }
                break;
            case "studyMode": options.studyMode = select.value === "activity" ? "activity" : "ratings"; break;
            case "forecastDays": options.forecastDays = Number(select.value); break;
            case "percentile": options.percentile = Number(select.value); break;
        }
        void render();
    }, listener);
    deck.addEventListener("change", () => {
        scope.value = deck.value ? "deck" : "active";
        void load();
    }, listener);
    scope.addEventListener("change", () => {
        if (scope.value === "deck") {
            if (!deck.value) { deck.selectedIndex = Math.min(1, deck.options.length - 1); }
            if (!deck.value) { scope.value = "active"; }
        } else {
            deck.value = "";
        }
        void load();
    }, listener);
    for (const input of [from, to]) {
        input.addEventListener("change", () => void load(), listener);
    }
    apply.addEventListener("click", () => void load(), listener);
    openTabButton?.addEventListener("click", async () => {
        openTabButton.disabled = true;
        try {
            const opened = await openTab({reviewSetID: deck.value, query, range, scopeMode: scope.value as IFlashcardStatisticsTabData["scopeMode"], from: from.value,
                to: to.value, view: {...options}});
            if (opened && active()) { dialog.destroy(); }
        } catch (error) {
            if (active()) { console.error(error); }
        } finally {
            if (active()) { openTabButton.disabled = false; }
        }
    }, listener);
    // 隐藏的页签仍挂在文档中。复习期间只记下变更，切回时刷新一次，分屏可见的页签继续实时更新。
    let visible = true;
    const refreshReviews = () => {
        if (!reviewDirty || !visible || root.ownerDocument.hidden || !active()) { return; }
        if (!root.getClientRects().length) {
            // 布局已隐藏，观察回调还未到达。重新观察可避免快速切回时漏掉一次刷新。
            visible = false;
            visibility.unobserve(root);
            visibility.observe(root);
            return;
        }
        void load();
    };
    const visibility = new IntersectionObserver((entries) => {
        visible = entries[entries.length - 1].isIntersecting;
        refreshReviews();
    });
    visibility.observe(root);
    lifetime.signal.addEventListener("abort", () => visibility.disconnect(), {once: true});
    root.ownerDocument.addEventListener("visibilitychange", refreshReviews, listener);
    onFlashcardV2ReviewChange(() => {
        clearTimeout(reviewTimer);
        reviewDirty = true;
        reviewTimer = setTimeout(refreshReviews, 250);
    }, lifetime.signal);
    void getDecks(lifetime.signal).then(decks => {
        if (!active()) { return; }
        const selected = deck.value;
        deck.replaceChildren(new Option(lang.all, ""), ...decks.map(item => new Option(item.name, item.id)));
        if (selected && !decks.some(item => item.id === selected)) {
            deck.add(new Option(lang.flashcardReviewSet, selected));
        }
        deck.value = selected;
        scope.querySelector<HTMLOptionElement>('[value="deck"]').disabled = deck.options.length < 2;
    }).catch(error => {
        if (active()) { console.error(error); }
    });
    void render(true);
    void load();
};
