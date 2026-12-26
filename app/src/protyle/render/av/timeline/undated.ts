import type {AVTableRow} from "../../../../types/api";
import {fetchSyncPost} from "../../../../util/fetch";
import {escapeAttr, escapeHtml} from "../../../../util/escape";
import {bindMenuMouseScroll} from "../../../../menus/menuMouseScroll";
import {isMobile} from "../../../../util/functions";
import {isInMobileApp} from "../../../util/compatibility";
import {getAVPrimaryPreviewHTML} from "../primaryRich";
import type {ITimelineState} from "./state";

const PAGE_SIZE = 50;
const dismissControllers = new WeakMap<ITimelineState, AbortController>();

const toUndatedRow = (source: AVTableRow, dateKeyID: string): IAVRow | undefined => {
    const primary = source.cells?.find(cell => cell?.value?.type === "block");
    const dateCell = source.cells?.find(cell => cell?.value?.keyID === dateKeyID || cell?.valueType === "date");
    if (!primary?.value?.block) {
        return;
    }
    return {id: source.id, cells: [
        {id: primary.id, valueType: "block", value: {id: primary.value.id, type: "block", isDetached: primary.value.isDetached,
            block: {...primary.value.block}}},
        {id: dateCell?.id || "", valueType: "date", value: {id: dateCell?.value?.id || dateCell?.id || "", keyID: dateKeyID, type: "date",
            date: dateCell?.value?.date || {isNotEmpty: false}}},
    ]};
};

const QUERY_ATTR = "data-timeline-undated";

export const getTimelineUndatedHTML = (state: ITimelineState) => `<div class="b3-menu av__timeline-undated-panel${state.undatedOpen ? "" : " fn__none"}" data-timeline-undated-panel role="dialog" aria-label="${escapeAttr(window.siyuan.languages.calendarUndated)}">
    <div class="av__timeline-undated-head"><svg class="b3-menu__icon" aria-hidden="true"><use xlink:href="#iconInbox"></use></svg><span class="b3-menu__label">${escapeHtml(window.siyuan.languages.calendarUndated)}</span><span class="counter ${isMobile() ? "counter--compact" : "counter--bg"} fn__none" data-timeline-undated-count></span></div>
    <div class="av__timeline-undated-search"><input type="search" class="b3-text-field" data-timeline-undated-search aria-label="${escapeAttr(window.siyuan.languages.search)}" placeholder="${escapeAttr(window.siyuan.languages.timelineUndatedSearch)}" value="${escapeAttr(state.undatedSearch)}"></div>
    <div class="av__timeline-undated-hint ft__on-surface">${escapeHtml(window.siyuan.languages.timelineUndatedHint)}</div>
    <div class="b3-menu__items av__timeline-undated-list" data-timeline-undated-list></div>
    <button type="button" class="b3-button b3-button--cancel av__timeline-undated-more fn__none" data-timeline-undated-more>${escapeHtml(window.siyuan.languages.loadMore)}</button>
</div>`;

export const bindTimelineUndated = (options: {
    root: HTMLElement;
    blockElement: HTMLElement;
    data: IAV;
    state: ITimelineState;
    query: string;
    onOpen: (row: IAVRow) => void;
    onSchedule: (row: IAVRow, cell: IAVCell, day: number, onUpdated: () => void) => void;
}) => {
    const {root, blockElement, data, state, query, onOpen, onSchedule} = options;
    const panel = root.querySelector<HTMLElement>(`[${QUERY_ATTR}-panel]`);
    if (!panel) {
        return;
    }
    const toggle = root.querySelector<HTMLButtonElement>(`[${QUERY_ATTR}-toggle]`);
    const badge = root.querySelector<HTMLElement>("[data-timeline-undated-badge]");
    const search = panel.querySelector<HTMLInputElement>(`[${QUERY_ATTR}-search]`);
    const list = panel.querySelector<HTMLElement>(`[${QUERY_ATTR}-list]`);
    const count = panel.querySelector<HTMLElement>(`[${QUERY_ATTR}-count]`);
    const more = panel.querySelector<HTMLButtonElement>(`[${QUERY_ATTR}-more]`);
    const settings = (data.view as IAVTable).timeline;
    const dateKeyID = settings.dateKeyID;
    const endDateKeyID = settings.endDateKeyID !== dateKeyID ? settings.endDateKeyID : undefined;
    const mobile = isMobile();
    const resetMouseScroll = mobile ? undefined : bindMenuMouseScroll(panel, () =>
        !isInMobileApp() && window.siyuan.config.appearance?.menuMouseScroll === true);
    const normalizedQuery = query.trim();
    const cache = state.undatedCache?.dateKeyID === dateKeyID &&
        state.undatedCache.endDateKeyID === endDateKeyID && state.undatedCache.query === normalizedQuery &&
        state.undatedCache.search === state.undatedSearch.trim() ? state.undatedCache : undefined;
    let rows: IAVRow[] = cache ? [...cache.rows] : [];
    let total = cache?.total || 0;
    let page = cache?.page || 0;
    let hasResult = !!cache;
    let loading = false;
    let request: AbortController;
    let searchTimer: number;
    const countRequest = new AbortController();

    const updateUndatedCount = (value: number) => {
        state.undatedCount = {dateKeyID, endDateKeyID, query: normalizedQuery, total: value};
        toggle?.classList.toggle("fn__none", value === 0);
        if (badge) {
            badge.textContent = ` (${value})`;
        }
    };
    const refreshCount = async () => {
        try {
            const response = await fetchSyncPost("/api/av/getAttributeViewTimelineUndated", {
                id: data.id, blockID: blockElement.dataset.nodeId || "", viewID: data.viewID,
                query: normalizedQuery, search: "", page: 1, pageSize: 1,
            }, undefined, false, countRequest.signal);
            if (!countRequest.signal.aborted && root.isConnected && response.code === 0 && response.data) {
                updateUndatedCount(response.data.total);
            }
        } catch {
            // 保留已知的无日期条目数量，等待下一次视图刷新。
        }
    };
    const renderRows = () => {
        state.undatedCache = {dateKeyID, endDateKeyID, query: normalizedQuery, search: state.undatedSearch.trim(), rows: [...rows], total, page};
        if (!state.undatedSearch.trim()) {
            updateUndatedCount(total);
        }
        count.textContent = total.toString();
        count.classList.remove("fn__none");
        const rowHTML = rows.map(row => {
            const primary = row.cells.find(cell => cell.value?.type === "block")?.value;
            const title = primary?.block?.content || window.siyuan.languages.untitled;
            const previewID = primary?.isDetached ? "" : primary?.block?.id;
            const preview = primary?.block?.richBlockDOM ? getAVPrimaryPreviewHTML(primary) : escapeHtml(title);
            return `<div class="b3-menu__item av__timeline-undated-item" role="button" tabindex="0" data-timeline-undated-row="${escapeAttr(row.id)}" title="${escapeAttr(window.siyuan.languages.timelineUndatedHint)}"><svg class="b3-menu__icon${previewID ? " popover__block" : ""}"${previewID ? ` data-id="${escapeAttr(previewID)}"` : ""}><use xlink:href="#iconFile"></use></svg><span class="b3-menu__label fn__ellipsis"><span class="${previewID ? "av__celltext--ref " : ""}${primary?.block?.richBlockDOM ? "b3-typography document-title-preview" : ""}" data-protyle-lite-render="safe">${preview}</span></span><button type="button" class="block__icon block__icon--show ariaLabel" data-timeline-undated-open="${escapeAttr(row.id)}" data-position="4west" aria-label="${escapeAttr(window.siyuan.languages.openBy)}"><svg><use xlink:href="#iconOpen"></use></svg></button></div>`;
        }).join("");
        list.innerHTML = rows.length ? rowHTML :
            `<div class="av__timeline-undated-empty ft__on-surface">${escapeHtml(window.siyuan.languages.empty)}</div>`;
        more.classList.toggle("fn__none", page * PAGE_SIZE >= total);
        hasResult = true;
    };
    const load = async (reset = false) => {
        if (!root.isConnected || !state.undatedOpen) {
            return;
        }
        if (!reset && loading) {
            return;
        }
        const nextPage = reset ? 1 : page + 1;
        const controller = new AbortController();
        const searchValue = state.undatedSearch.trim();
        request?.abort();
        request = controller;
        loading = true;
        more.classList.add("fn__none");
        if (reset && !hasResult) {
            list.innerHTML = `<div class="av__timeline-undated-empty ft__on-surface">${escapeHtml(window.siyuan.languages.loading)}</div>`;
        }
        try {
            const response = await fetchSyncPost("/api/av/getAttributeViewTimelineUndated", {
                id: data.id, blockID: blockElement.dataset.nodeId || "", viewID: data.viewID,
                query: normalizedQuery, search: searchValue, page: nextPage, pageSize: PAGE_SIZE,
            }, undefined, false, controller.signal);
            if (controller.signal.aborted || !root.isConnected || searchValue !== state.undatedSearch.trim()) {
                return;
            }
            if (response.code !== 0 || !response.data) {
                throw new Error(response.msg || "");
            }
            const nextRows = (response.data.rows || []).filter((row): row is AVTableRow => !!row)
                .map(row => toUndatedRow(row, dateKeyID)).filter((row): row is IAVRow => !!row);
            rows = reset ? nextRows : [...rows, ...nextRows];
            page = nextPage;
            total = response.data.total;
            if (!searchValue) {
                countRequest.abort();
            }
            renderRows();
        } catch {
            if (!controller.signal.aborted && root.isConnected && searchValue === state.undatedSearch.trim()) {
                list.innerHTML = `<button type="button" class="b3-button b3-button--cancel av__timeline-undated-retry" data-timeline-undated-retry>${escapeHtml(window.siyuan.languages.retry)}</button>`;
            }
        } finally {
            if (request === controller) {
                loading = false;
            }
        }
    };
    const setOpen = (open: boolean, focusSearch = false) => {
        resetMouseScroll?.();
        dismissControllers.get(state)?.abort();
        dismissControllers.delete(state);
        state.undatedOpen = open;
        panel.classList.toggle("fn__none", !open);
        toggle?.setAttribute("aria-expanded", open.toString());
        if (open) {
            if (!mobile) {
                const dismissController = new AbortController();
                dismissControllers.set(state, dismissController);
                document.addEventListener("pointerdown", event => {
                    const target = event.target as HTMLElement;
                    if (panel.contains(target) || toggle?.contains(target)) {
                        return;
                    }
                    setOpen(false);
                }, {signal: dismissController.signal, capture: true});
            }
            void load(true);
            if (focusSearch && !mobile) {
                search.focus();
            }
        } else {
            clearTimeout(searchTimer);
            request?.abort();
            if (focusSearch) {
                toggle?.focus();
            }
        }
    };
    const schedule = (rowID: string, day: number) => {
        const row = rows.find(item => item.id === rowID);
        const cell = row?.cells.find(item => item.value?.type === "date" && item.value.keyID === dateKeyID);
        const year = new Date(day).getFullYear();
        if (!row || !cell?.value || year < 1 || year > 9999) {
            return false;
        }
        const remaining = Math.max(0, total - 1);
        countRequest.abort();
        updateUndatedCount(remaining);
        request?.abort();
        onSchedule(row, cell, day, () => {
            if (root.isConnected && state.undatedOpen) {
                void load(true);
            }
        });
        rows = rows.filter(item => item.id !== rowID);
        total = remaining;
        renderRows();
        return true;
    };
    const targetDay = () => state.anchor;

    toggle?.addEventListener("click", event => {
        event.stopPropagation();
        setOpen(!state.undatedOpen, true);
    });
    more.addEventListener("click", () => { void load(); });
    panel.addEventListener("beforeinput", event => event.stopPropagation());
    panel.addEventListener("keyup", event => event.stopPropagation());
    panel.addEventListener("compositionstart", event => event.stopPropagation());
    panel.addEventListener("compositionend", event => event.stopPropagation());
    search.addEventListener("input", event => {
        event.stopPropagation();
        state.undatedSearch = search.value;
        clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => { void load(true); }, 200);
    });
    panel.addEventListener("click", event => {
        event.stopPropagation();
        const target = event.target as HTMLElement;
        if (target.closest("[data-timeline-undated-retry]")) {
            void load(page === 0);
            return;
        }
        const open = target.closest<HTMLElement>("[data-timeline-undated-open]");
        if (open) {
            const row = rows.find(item => item.id === open.dataset.timelineUndatedOpen);
            if (row) {
                onOpen(row);
            }
            return;
        }
        const item = target.closest<HTMLElement>("[data-timeline-undated-row]");
        if (item) {
            schedule(item.dataset.timelineUndatedRow, targetDay());
        }
    });
    panel.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false, true);
        } else if ((event.key === "Enter" || event.key === " ") &&
            (event.target as HTMLElement).matches("[data-timeline-undated-row]")) {
            event.preventDefault();
            const row = event.target as HTMLElement;
            if (row.dataset.timelineUndatedRow) {
                schedule(row.dataset.timelineUndatedRow, targetDay());
            }
        }
    });
    if (cache) {
        renderRows();
    }
    if (state.undatedOpen) {
        setOpen(true);
    }
    if (!state.undatedOpen || state.undatedSearch.trim()) {
        void refreshCount();
    }
};
