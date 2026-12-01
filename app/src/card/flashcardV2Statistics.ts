import {Dialog} from "../dialog";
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
    initialStart.setDate(initialStart.getDate() - 29);
    const lifetime = new AbortController();
    const options: IStatisticsViewOptions = {
        section: "study", studyGranularity: "day", durabilityGranularity: "day", studyMode: "ratings",
        forecastDays: 30, percentile: 100, ...initial?.view,
        today: initialNow.getTime(), offsetMinutes: -initialNow.getTimezoneOffset(),
    };
    let data: FlashcardV2StatisticsResult;
    let activeRequest: AbortController;
    let chartGeneration = 0;
    let chartElements: HTMLElement[] = [];
    let chartObserver: ResizeObserver;
    let resizeTimer: ReturnType<typeof setTimeout>;
    let reviewTimer: ReturnType<typeof setTimeout>;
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
<label><span>${escapeHtml(lang.flashcardReviewSet)}</span><select data-type="statisticsDeck" class="b3-select">
<option value="">${escapeHtml(lang.all)}</option>${reviewSetID ?
        `<option value="${escapeAttr(reviewSetID)}" selected>${escapeHtml(lang.flashcardReviewSet)}</option>` : ""}</select></label>
<label><span>${escapeHtml(lang.flashcardStatisticsRange)}</span><select data-type="statisticsRange" class="b3-select">
${[1, 7, 30, 90, 365].map(days => `<option value="${days}"${days === 30 ? " selected" : ""}>${escapeHtml(statisticsDayLabel(days))}</option>`).join("")}
<option value="all">${escapeHtml(lang.flashcardAllHistory)}</option><option value="custom">${escapeHtml(lang.custom)}</option></select></label>
<label class="fn__none" data-custom-date><span>${escapeHtml(lang.startDate)}</span><input data-type="statisticsFrom" class="b3-text-field"
 type="date" value="${dateKey(initialStart.getTime(), -initialStart.getTimezoneOffset())}"></label>
<label class="fn__none" data-custom-date><span>${escapeHtml(lang.endDate)}</span><input data-type="statisticsTo" class="b3-text-field"
 type="date" value="${dateKey(options.today, options.offsetMinutes)}"></label>
<button data-type="statisticsApply" type="button" class="b3-button b3-button--outline">${escapeHtml(lang.refresh)}</button>
${openTab ? `<button data-type="statisticsOpenTab" type="button" class="b3-button b3-button--outline">${escapeHtml(lang.openInNewTab)}</button>` : ""}
</div>
<div class="card__stats-note ft__on-surface">${escapeHtml(lang.flashcardStatisticsScopeTip)}</div>
<div data-statistics-status role="status" class="card__stats-status"></div>
<div class="card__stats-body" data-statistics-body aria-busy="true">
<div data-statistics-overview></div>
<div class="card__stats-section-bar">
<div class="card__stats-tabs" role="group" aria-label="${escapeAttr(lang.flashcardStatistics)}">${tabs.map(tab =>
        `<button type="button" class="b3-button b3-button--outline" data-statistics-tab="${tab}" aria-pressed="${tab === options.section}">
${escapeHtml(lang[statisticsSections[tab]])}</button>`).join("")}</div>
<div class="card__stats-options" data-statistics-options></div></div>
<div data-statistics-content></div></div></div>`;
    const dialog = mount ? undefined : new Dialog({
        title: lang.flashcardStatistics,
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
    const range = root.querySelector<HTMLSelectElement>("[data-type=statisticsRange]");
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
    if (initial?.range && [...range.options].some(option => option.value === initial.range)) {
        range.value = initial.range;
        root.querySelectorAll("[data-custom-date]").forEach(element => element.classList.toggle("fn__none", range.value !== "custom"));
    }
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
        content.innerHTML = `<div class="card__stats-panels">${charts.map(statisticsChartMarkup).join("")}${details ?? ""}</div>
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
        activeRequest?.abort();
        const request = new AbortController();
        activeRequest = request;
        const now = new Date();
        const start = range.value === "custom" ? new Date(from.value + "T00:00:00") : new Date(now);
        const end = range.value === "custom" ? new Date(to.value + "T00:00:00") : new Date(now);
        if (range.value !== "custom") {
            start.setHours(0, 0, 0, 0);
            start.setDate(start.getDate() - (Number(range.value) || 1) + 1);
        }
        end.setHours(0, 0, 0, 0);
        end.setDate(end.getDate() + 1);
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end) {
            body.setAttribute("aria-busy", "false");
            status.textContent = lang.flashcardStatisticsInvalidRange;
            apply.disabled = false;
            return;
        }
        const dateRange = range.value;
        const offsetMinutes = -now.getTimezoneOffset();
        body.setAttribute("aria-busy", "true");
        apply.disabled = true;
        status.textContent = lang.loading;
        try {
            const response = await fetchSyncPost("/api/flashcard/getStatistics", {
                reviewSetID: deck.value, query, from: dateRange === "all" ? 0 : start.getTime(), to: end.getTime(),
                now: now.getTime(), timezoneOffsetMinutes: offsetMinutes, futureDays: 365,
                bucket: dateRange === "all" || Number(dateRange) > 90 ? "month" : "day", dashboard: true,
            }, undefined, false, request.signal);
            if (!active() || activeRequest !== request) { return; }
            if (response.code !== 0) {
                status.textContent = response.msg || lang.flashcardLoadFailed;
                return;
            }
            options.today = now.getTime();
            options.offsetMinutes = offsetMinutes;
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
        const button = (event.target as Element).closest<HTMLButtonElement>("[data-statistics-tab]");
        if (!button) { return; }
        options.section = button.dataset.statisticsTab as TStatisticsSection;
        root.querySelectorAll("[data-statistics-tab]").forEach(tab => tab.setAttribute("aria-pressed", String(tab === button)));
        void render(true);
    }, listener);
    sectionOptions.addEventListener("change", (event) => {
        const select = event.target as HTMLSelectElement;
        switch (select.dataset.type) {
            case "sectionGranularity":
                if (options.section === "study") { options.studyGranularity = select.value as TStatisticsGranularity; }
                else { options.durabilityGranularity = select.value as TStatisticsGranularity; }
                break;
            case "studyMode": options.studyMode = select.value === "activity" ? "activity" : "ratings"; break;
            case "forecastDays": options.forecastDays = Number(select.value); break;
            case "percentile": options.percentile = Number(select.value); break;
        }
        void render();
    }, listener);
    range.addEventListener("change", () => {
        root.querySelectorAll("[data-custom-date]").forEach(element => element.classList.toggle("fn__none", range.value !== "custom"));
        void load();
    }, listener);
    for (const input of [deck, from, to]) {
        input.addEventListener("change", () => void load(), listener);
    }
    apply.addEventListener("click", () => void load(), listener);
    openTabButton?.addEventListener("click", async () => {
        openTabButton.disabled = true;
        try {
            const opened = await openTab({reviewSetID: deck.value, query, range: range.value, from: from.value,
                to: to.value, view: {...options}});
            if (opened && active()) { dialog.destroy(); }
        } catch (error) {
            if (active()) { console.error(error); }
        } finally {
            if (active()) { openTabButton.disabled = false; }
        }
    }, listener);
    onFlashcardV2ReviewChange(() => {
        clearTimeout(reviewTimer);
        reviewTimer = setTimeout(() => void load(), 250);
    }, lifetime.signal);
    void getDecks(lifetime.signal).then(decks => {
        if (!active()) { return; }
        const selected = deck.value;
        deck.replaceChildren(new Option(lang.all, ""), ...decks.map(item => new Option(item.name, item.id)));
        if (selected && !decks.some(item => item.id === selected)) {
            deck.add(new Option(lang.flashcardReviewSet, selected));
        }
        deck.value = selected;
    }).catch(error => {
        if (active()) { console.error(error); }
    });
    void render(true);
    void load();
};
