import {getAVCellShowIcon} from "../entryIcon";
import {AV_DATE_TYPES} from "../capabilities";
import {Constants} from "../../../../constants";
import {setStorageVal} from "../../../util/compatibility";
import dayjs from "dayjs";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../../../../util/escape";
import {transaction} from "../../../wysiwyg/transaction";
import {renderCell, updateCellsValue} from "../cell";
import {cellValueIsEmpty} from "../cellValue";
import {getAVBackgroundColor} from "../color";
import {getConditionalBackground} from "../conditionalColor";
import {getColNameByType} from "../col";
import {finishAVLocate} from "../locate";
import {createAttributeViewItem} from "../newItemTemplate";
import {openDatabaseRowByData} from "../openDatabaseRow";
import {avRender, genTabHeaderHTML, updateSearch} from "../render";
import {replaceAVContainer} from "../container";
import {renderAVRichTextElements} from "../richText";
import {avContextmenu} from "../action";
import {bindAvSearch, captureAvSearchSelection, deferAvSearchRender} from "../search";
import {getAVData, getAVSelectedItemIDs, setAVData} from "../virtualScroll";
import {unicode2Emoji} from "../../../../emoji";
import {fetchSyncPost} from "../../../../util/fetch";
import {addCalendarDays, calendarDay, calendarDayDistance, getCalendarDate, getCalendarInterval, ICalendarEvent,
    isCalendarDateEditable, moveCalendarDate, resizeCalendarDate} from "../calendar/date";
import {openCalendarJump} from "../calendar/jump";
import {getTimelineRequestRange, getTimelineState, setTimelineZoom} from "./state";
import {formatTimelineStickyLabel, getTimelineDayAtX, getTimelineLayout, getTimelineToday, getTimelineWeekends,
    ITimelineHeaderBlock, shiftTimelineAnchor, timelineDate, TTimelineZoom, TIMELINE_ZOOMS, getTimelineZoomLabel} from "./date";
import {addTimelineDateField, bindTimelineSettings, getTimelineSettingsHTML, isTimelineDateColumn} from "./settings";
import {bindTimelineUndated, getTimelineUndatedHTML} from "./undated";

const navIconButton = (action: string, icon: string, label: string) =>
    `<button type="button" class="av__timeline-nav-button" data-timeline-action="${action}" aria-label="${escapeAttr(label)}"><svg><use xlink:href="#${icon}"></use></svg></button>`;

const canEditTimeline = (protyle: IProtyle) => !protyle.disabled && !window.siyuan.isPublish &&
    !protyle.options.history?.created && !protyle.options.history?.snapshot;

export const refreshTimelineReadonly = (protyle: IProtyle) => {
    protyle.wysiwyg.element.querySelectorAll<HTMLElement>('.av[data-av-type="timeline"]').forEach(blockElement => {
        const data = getAVData(blockElement);
        if (data?.viewType === "timeline") {
            void renderTimeline(blockElement, protyle, data);
        }
    });
};

const openTimelineItem = (protyle: IProtyle, blockElement: HTMLElement, row: IAVRow) => {
    const primary = row.cells.find(cell => cell.valueType === "block" || cell.value?.type === "block");
    if (!primary?.value) {
        return;
    }
    return openDatabaseRowByData(protyle, {
        avID: blockElement.dataset.avId, databaseBlockID: blockElement.dataset.nodeId, notebookID: protyle.notebookId,
        itemID: row.id, valueID: primary.id || primary.value.id,
        title: primary.value.block?.content || window.siyuan.languages.untitled,
        boundBlockID: primary.value.block?.id, isDetached: !!primary.value.isDetached,
        focusPrimary: true,
    });
};

type TimelineDateChange = {cell: IAVCell; date: IAVCellDateValue};

const updateTimelineDates = (protyle: IProtyle, blockElement: HTMLElement, row: IAVRow,
                             changes: TimelineDateChange[], onUpdated?: () => void) => {
    if (!changes.length || !canEditTimeline(protyle) || changes.some(({cell}) => !isCalendarDateEditable(cell?.value))) {
        return;
    }
    const doOperations: IOperation[] = [];
    const undoOperations: IOperation[] = [];
    changes.forEach(({cell, date}) => {
        const operation = {
            action: "updateAttrViewCell" as const, avID: blockElement.dataset.avId, blockID: blockElement.dataset.nodeId,
            id: cell.id || cell.value.id, keyID: cell.value.keyID, rowID: row.id,
        };
        doOperations.push({...operation, data: {type: "date", date}});
        undoOperations.push({...operation, data: {type: "date", date: {...cell.value.date}}});
    });
    const updated = {action: "doUpdateUpdated" as const, id: blockElement.dataset.nodeId};
    doOperations.push({...updated, data: dayjs().format("YYYYMMDDHHmmss")});
    undoOperations.push({...updated, data: blockElement.getAttribute("updated")});
    transaction(protyle, doOperations, undoOperations, {callback: onUpdated});
};

const getEndDateKeyID = (settings: IAVTimelineSettings) => settings.endDateKeyID !== settings.dateKeyID ?
    settings.endDateKeyID || "" : "";

const canDragTimelineEvent = (view: IAVTable, event: ICalendarEvent, endpoint?: "start" | "end") => {
    if (event.invalid) {
        return false;
    }
    const editable = (cell: IAVCell) => isCalendarDateEditable(cell?.value);
    const startEditable = editable(event.date);
    if (!getEndDateKeyID(view.timeline)) {
        return startEditable;
    }
    const endEditable = editable(event.endDate);
    return endpoint === "start" ? startEditable : endpoint === "end" ? endEditable : startEditable && endEditable;
};

const getEventInterval = (view: IAVTable, date: IAVCell, endDate?: IAVCell) => {
    const startColumn = view.columns.find(field => field.id === view.timeline.dateKeyID);
    const endID = getEndDateKeyID(view.timeline);
    const endColumn = view.columns.find(field => field.id === endID);
    return getCalendarInterval(date?.value, startColumn?.dateFormat,
        endID ? {value: endDate?.value, format: endColumn?.dateFormat} : undefined);
};

const toPercent = (value: number, range: IAVTimelineRange) => {
    const total = range.end - range.start;
    if (total <= 0) {
        return 0;
    }
    return Math.max(0, Math.min(100, (value - range.start) / total * 100));
};

const getBarRect = (event: ICalendarEvent, range: IAVTimelineRange) => {
    const start = Math.max(event.start, range.start);
    const end = Math.min(event.end, range.end);
    if (start >= range.end || (end <= range.start && event.end > event.start)) {
        return;
    }
    const left = toPercent(start, range);
    const width = Math.max(0, toPercent(end, range) - left);
    return {left, width};
};

const DAY_HEADER_HTML = (blocks: ITimelineHeaderBlock[]) => blocks.map(item =>
    `<div class="av__timeline-day${item.className ? ` ${item.className}` : ""}" style="left:${item.left}%;width:${item.width}%"${item.title ? ` title="${escapeAttr(item.title)}"` : ""}><span class="av__timeline-day-number">${escapeHtml(item.label)}</span></div>`).join("");

const MONTH_HEADER_HTML = (blocks: ITimelineHeaderBlock[]) => blocks.map(item =>
    `<div class="av__timeline-month" style="left:${item.left}%"${item.title ? ` title="${escapeAttr(item.title)}"` : ""}>${escapeHtml(item.label)}</div>`).join("");

const getTimelineItemHTML = (event: ICalendarEvent, view: IAVTable, editable: boolean, range: IAVTimelineRange) => {
    const rect = getBarRect(event, range);
    if (!rect) {
        return "";
    }
    const primary = event.row.cells.find(cell => cell.value?.type === "block");
    const primaryValue = primary?.value?.block?.content || window.siyuan.languages.untitled;
    const colorValue = event.row.cells.find(cell => cell.value?.keyID === view.timeline.colorKeyID)?.value;
    const colorField = view.columns.find(field => field.id === view.timeline.colorKeyID && field.type === "select");
    const option = !view.conditionalColors ? colorField?.options?.find(item => item.name === colorValue?.mSelect?.[0]?.content) : undefined;
    const background = getConditionalBackground(event.row.conditionalColors?.background) ||
        (option ? getAVBackgroundColor(option) : "");
    const split = !!getEndDateKeyID(view.timeline);
    const firstValue = event.date?.value;
    const endValue = event.endDate?.value;
    const firstColumn = view.columns.find(field => field.id === firstValue?.keyID);
    const endColumn = view.columns.find(field => field.id === endValue?.keyID);
    const firstDate = getCalendarDate(firstValue, firstColumn?.dateFormat);
    const lastDate = getCalendarDate(endValue, endColumn?.dateFormat);
    const endOnly = split && !firstDate?.isNotEmpty;
    const rawDate = endOnly ? lastDate : firstDate;
    const displayDates = split ? [firstDate, lastDate].filter(date => date?.isNotEmpty).map(date => {
        const value = new Date(date.content);
        return date.isNotTime ? value.toLocaleDateString(window.siyuan.config.lang) :
            value.toLocaleString(window.siyuan.config.lang);
    }).join(" - ") : rawDate?.formattedContent || "";
    const title = `${primaryValue}\n${displayDates}${event.invalid ? `\n${window.siyuan.languages.calendarInvalidRange}` : ""}`;
    const drag = editable && canDragTimelineEvent(view, event);
    const resizeStart = editable && canDragTimelineEvent(view, event, "start");
    const resizeEnd = editable && canDragTimelineEvent(view, event, "end");
    const startVisible = event.start >= range.start;
    const endVisible = event.end <= range.end;
    const icon = getAVCellShowIcon(view, "block") && primary?.value?.block?.icon ?
        unicode2Emoji(primary.value.block.icon, "av__timeline-icon", true) : "";
    const fields = view.columns.map((field, index) => {
        if (!field || field.hidden || field.type === "block") {
            return "";
        }
        const cell = event.row.cells[index];
        if (!cell?.value || cellValueIsEmpty(cell.value, true, field.renderTemplate)) {
            return "";
        }
        const checkClass = field.type === "checkbox" ? (cell.value?.checkbox?.checked ? " av__cell-check" : " av__cell-uncheck") : "";
        const checkbox = field.type === "checkbox" && !field.renderTemplate?.trim() ?
            ` role="checkbox" tabindex="${editable ? "0" : "-1"}" aria-checked="${!!cell.value.checkbox?.checked}" aria-disabled="${!editable}" aria-label="${escapeAttr(field.name)}"` : "";
        const fieldID = escapeHtmlTextAndAttr(field.id);
        const value = `<div class="av__timeline-field${checkClass}"${checkbox} data-field-id="${fieldID}" data-col-id="${fieldID}" data-dtype="${escapeHtmlTextAndAttr(field.type)}" data-wrap="${field.wrap}"${field.renderTemplate?.trim() ? ' data-render-template="true"' : ""} title="${escapeAttr(field.name)}">${renderCell(cell.value, event.rowIndex || 0, getAVCellShowIcon(view, cell.value.type), "timeline", field.options, field.dateFormat, field.renderTemplate, false)}</div>`;
        return view.timeline.displayFieldName ?
            `<div class="av__timeline-field-row"><span class="av__timeline-field-name fn__ellipsis" title="${escapeAttr(field.name)}">${escapeHtml(field.name)}</span>${value}</div>` : value;
    }).join("");
    const itemID = escapeHtmlTextAndAttr(event.row.id);
    return `<div class="av__timeline-row" data-timeline-row="${itemID}">
    <div class="av__timeline-item${drag ? " av__timeline-item--draggable" : ""}" role="button" tabindex="0" data-timeline-item="${itemID}" data-id="${itemID}" title="${escapeAttr(title)}" style="--av-timeline-left:${rect.left}%;--av-timeline-width:${rect.width}%;${background ? `--b3-av-timeline-background:${background};` : ""}">
        ${resizeStart && startVisible ? `<span class="av__timeline-resize av__timeline-resize--start" data-timeline-resize="start" title="${window.siyuan.languages.calendarResizeStart}"></span>` : ""}
        <div class="av__timeline-item-content">${icon}<span class="av__timeline-title">${escapeHtml(primaryValue)}</span>${event.invalid ? '<svg class="av__timeline-warning"><use xlink:href="#iconInfo"></use></svg>' : ""}${fields}</div>
        ${resizeEnd && endVisible ? `<span class="av__timeline-resize av__timeline-resize--end" data-timeline-resize="end" title="${window.siyuan.languages.calendarResizeEnd}"></span>` : ""}
    </div>
</div>`;
};

const bindTimelineDrag = (root: HTMLElement, protyle: IProtyle, blockElement: HTMLElement,
                          events: Map<string, ICalendarEvent>, view: IAVTable, range: IAVTimelineRange, totalDays: number) => {
    const split = !!getEndDateKeyID(view.timeline);
    let suppressClick = false;
    root.addEventListener("click", event => {
        if (suppressClick) {
            event.stopImmediatePropagation();
            event.preventDefault();
        }
    }, true);
    root.addEventListener("pointerdown", event => {
        const target = event.target as HTMLElement;
        if (target.closest(".av__celltext--ref[data-id]")) {
            return;
        }
        const item = target.closest<HTMLElement>("[data-timeline-item]");
        if (!item) {
            return;
        }
        const entry = events.get(item.dataset.timelineItem);
        const endpoint = target.closest<HTMLElement>("[data-timeline-resize]")?.dataset.timelineResize as "start" | "end" | undefined;
        if (!entry || !canDragTimelineEvent(view, entry, endpoint) || !canEditTimeline(protyle) ||
            target.closest('[role="checkbox"]') || event.button !== 0 || event.pointerType === "touch") {
            return;
        }
        const canvas = root.querySelector<HTMLElement>(".av__timeline-canvas");
        const canvasWidth = canvas?.getBoundingClientRect().width || 0;
        if (!canvasWidth) {
            return;
        }
        event.stopPropagation();
        const pxPerDay = canvasWidth / Math.max(1, totalDays);
        const originX = event.clientX;
        const originStyle = item.getAttribute("style") || "";
        const changesAt = (clientX: number) => {
            const deltaDays = Math.round((clientX - originX) / pxPerDay);
            let changes: TimelineDateChange[];
            if (!split) {
                const current = entry.date.value.date;
                let date: IAVCellDateValue;
                if (!endpoint) {
                    date = moveCalendarDate(current, deltaDays);
                } else if (endpoint === "start") {
                    date = resizeCalendarDate(current, "start", addCalendarDays(calendarDay(entry.start), deltaDays));
                } else {
                    const lastDay = calendarDay(Math.max(entry.start, entry.end - 1));
                    date = resizeCalendarDate(current, "end", addCalendarDays(lastDay, deltaDays));
                }
                if (!date) {
                    return;
                }
                changes = [{cell: entry.date, date}];
            } else if (endpoint) {
                const cell = endpoint === "start" ? entry.date : entry.endDate;
                const current = cell.value.date;
                const base = current?.isNotEmpty ? current.content : endpoint === "start" ? entry.start : Math.max(entry.start, entry.end - 1);
                const targetDay = addCalendarDays(calendarDay(endpoint === "start" ? entry.start : Math.max(entry.start, entry.end - 1)), deltaDays);
                const content = addCalendarDays(base, calendarDayDistance(calendarDay(base), targetDay));
                changes = [{cell, date: {...current, content, isNotEmpty: true,
                    isNotTime: current?.isNotEmpty ? current.isNotTime : true}}];
            } else {
                const dayDelta = deltaDays;
                changes = [entry.date, entry.endDate].filter((cell): cell is IAVCell => !!cell?.value?.date?.isNotEmpty).map(cell => ({
                    cell, date: {...cell.value.date, content: addCalendarDays(cell.value.date.content, dayDelta)},
                }));
            }
            const updatedCell = (cell?: IAVCell) => {
                const change = changes.find(item => item.cell === cell);
                return change ? {...cell, value: {...cell.value, date: change.date}} : cell;
            };
            const date = updatedCell(entry.date);
            const endDate = updatedCell(entry.endDate);
            const interval = getEventInterval(view, date, endDate);
            if (!interval || interval.invalid) {
                return;
            }
            const next = {...entry, ...interval, date, endDate};
            const rect = getBarRect(next, range);
            if (!rect) {
                return;
            }
            const changed = changes.filter(({cell, date: nextDate}) => JSON.stringify(nextDate) !== JSON.stringify(cell.value.date));
            return {changes: changed, next: rect};
        };
        const controller = new AbortController();
        let dragging = false;
        let lastResult: ReturnType<typeof changesAt>;
        const clean = (finished: boolean) => {
            controller.abort();
            root.classList.remove("av__timeline--dragging", "av__timeline--invalid");
            if (!finished || !lastResult) {
                item.setAttribute("style", originStyle);
            }
            item.classList.remove("av__timeline-item--dragging");
            if (dragging) {
                suppressClick = true;
                setTimeout(() => { suppressClick = false; });
            }
        };
        document.addEventListener("pointermove", move => {
            if (move.pointerId !== event.pointerId) {
                return;
            }
            if (!root.isConnected) {
                clean(false);
                return;
            }
            if (!dragging && Math.hypot(move.clientX - originX, move.clientY - event.clientY) < 5) {
                return;
            }
            move.preventDefault();
            if (!dragging) {
                dragging = true;
                window.siyuan.menus.menu.remove();
                root.classList.add("av__timeline--dragging");
                item.classList.add("av__timeline-item--dragging");
            }
            lastResult = changesAt(move.clientX);
            root.classList.toggle("av__timeline--invalid", !lastResult);
            if (lastResult) {
                item.style.setProperty("--av-timeline-left", `${lastResult.next.left}%`);
                item.style.setProperty("--av-timeline-width", `${lastResult.next.width}%`);
            }
        }, {signal: controller.signal, passive: false});
        document.addEventListener("pointerup", up => {
            if (up.pointerId !== event.pointerId) {
                return;
            }
            if (dragging && root.isConnected) {
                const result = changesAt(up.clientX);
                if (result) {
                    updateTimelineDates(protyle, blockElement, entry.row, result.changes);
                    clean(true);
                    return;
                }
            }
            clean(false);
        }, {signal: controller.signal});
        document.addEventListener("pointercancel", cancel => {
            if (cancel.pointerId === event.pointerId) {
                clean(false);
            }
        }, {signal: controller.signal});
        window.addEventListener("blur", () => clean(false), {signal: controller.signal});
        document.addEventListener("keydown", key => {
            if (key.key === "Escape") {
                key.preventDefault();
                clean(false);
            }
        }, {signal: controller.signal, capture: true});
    });
};

const getPeriodStart = (timestamp: number, zoom: TTimelineZoom) => {
    const date = new Date(timestamp);
    if (zoom === "quarter") {
        return timelineDate(date.getFullYear(), Math.floor(date.getMonth() / 3) * 3, 1);
    }
    if (zoom === "year" || zoom === "fiveYears") {
        return timelineDate(date.getFullYear(), 0, 1);
    }
    return timelineDate(date.getFullYear(), date.getMonth(), 1);
};

const QUICK_ADD_DEFAULT_DAYS = 5;

export const renderTimeline = async (blockElement: HTMLElement, protyle: IProtyle, data: IAV, cb?: (data: IAV) => void) => {
    const search = blockElement.querySelector<HTMLElement>('[data-type="av-search"]');
    if (deferAvSearchRender(search, () => {
        blockElement.removeAttribute("data-render");
        void avRender(blockElement, protyle, cb);
    })) {
        return;
    }
    const view = data.view as IAVTable;
    if (!view.timeline) {
        return;
    }
    const state = getTimelineState(blockElement, data.viewID);
    const dateColumn = view.columns.find(field => field.id === view.timeline.dateKeyID && isTimelineDateColumn(field));
    const endDateKeyID = getEndDateKeyID(view.timeline);
    state.dateType = dateColumn?.type;
    state.dateHasTemplate = !!dateColumn?.renderTemplate?.trim();
    const dateEditable = isCalendarDateEditable(dateColumn);
    if (view.timelineTargetDate !== undefined) {
        const current = getTimelineRequestRange(blockElement, data.viewID);
        if (view.timelineTargetDate < current.start || view.timelineTargetDate >= current.end) {
            state.anchor = calendarDay(view.timelineTargetDate);
        }
    }
    const range = getTimelineRequestRange(blockElement, data.viewID);
    if (view.timelineRange?.start !== range.start || view.timelineRange?.end !== range.end || view.timelineRange?.timeZone !== range.timeZone) {
        blockElement.removeAttribute("data-render");
        await avRender(blockElement, protyle, cb);
        return;
    }
    const editable = canEditTimeline(protyle);
    const query = search?.textContent || "";
    const isSearching = search === document.activeElement;
    const selection = captureAvSearchSelection(search);
    const hasUndated = !!dateColumn && state.undatedCount?.dateKeyID === dateColumn.id &&
        (state.undatedCount.endDateKeyID || "") === endDateKeyID && state.undatedCount.query === query.trim() &&
        state.undatedCount.total > 0;
    const layout = getTimelineLayout(range, state.zoom);
    const locale = window.siyuan.config.lang;
    const events: ICalendarEvent[] = [];
    view.rows.forEach((row, rowIndex) => {
        const date = row.cells.find(cell => cell.value?.keyID === dateColumn?.id);
        const endDate = endDateKeyID ? row.cells.find(cell => cell.value?.keyID === endDateKeyID) : undefined;
        const interval = getEventInterval(view, date, endDate);
        if (interval) {
            events.push({...interval, row, date, endDate, rowIndex});
        }
    });
    const eventsByID = new Map(events.map(event => [event.row.id, event]));
    const oldRoot = blockElement.querySelector<HTMLElement>(".av__timeline");
    const preservedScroll = oldRoot?.dataset.viewId === data.viewID ?
        oldRoot.querySelector<HTMLElement>(".av__timeline-scroll")?.scrollLeft : undefined;

    let body = "";
    let toolbarHTML = "";
    if (!dateColumn) {
        body = `<div class="av__timeline-empty"><svg><use xlink:href="#iconTimeline"></use></svg><p>${window.siyuan.languages.timelineSelectDateField}</p>
            ${editable ? `<div class="av__timeline-setup">${getTimelineSettingsHTML(view)}</div><div class="av__timeline-create-fields">${AV_DATE_TYPES.map(type => `<button class="b3-button b3-button--outline" data-timeline-create-field="${type}">${window.siyuan.languages.newCol} ${getColNameByType(type)}</button>`).join("")}</div>` : ""}</div>`;
    } else {
        const zoomOptions = TIMELINE_ZOOMS.map(zoom => `<option value="${zoom}"${zoom === state.zoom ? " selected" : ""}>${escapeHtml(getTimelineZoomLabel(zoom))}</option>`).join("");
        const noDateToggle = editable && dateEditable ? `<button type="button" class="av__timeline-undated-toggle${hasUndated ? "" : " fn__none"}" data-timeline-undated-toggle aria-label="${escapeAttr(window.siyuan.languages.calendarUndated)}" aria-expanded="false">${escapeHtml(window.siyuan.languages.calendarUndated)}<span data-timeline-undated-badge>${hasUndated ? ` (${state.undatedCount.total})` : ""}</span></button>` : "";
        toolbarHTML = `<div class="av__timeline-toolbar">
            <div class="av__timeline-top-left">
                <button type="button" class="av__timeline-month-step" data-timeline-action="month-start" title="${escapeAttr(window.siyuan.languages.calendarJump)}"><svg class="av__timeline-chevron"><use xlink:href="#iconRight"></use></svg><svg class="av__timeline-chevron"><use xlink:href="#iconRight"></use></svg></button>
                <button type="button" class="av__timeline-month-label" data-timeline-action="jump" title="${escapeAttr(window.siyuan.languages.calendarJump)}">${escapeHtml(formatTimelineStickyLabel(state.anchor, state.zoom))}</button>
            </div>
            <div class="av__timeline-top-right">
                ${noDateToggle}
                ${editable ? `<button type="button" class="av__timeline-manage" data-timeline-action="manage-calendar"><svg><use xlink:href="#iconCalendar"></use></svg>${escapeHtml(window.siyuan.languages.timelineManageInCalendar)}</button>` : ""}
                <span class="av__timeline-zoom-wrap"><select class="av__timeline-zoom" data-timeline-zoom aria-label="${escapeAttr(window.siyuan.languages.timelineZoom)}">${zoomOptions}</select><svg><use xlink:href="#iconDown"></use></svg></span>
                <div class="av__timeline-nav">
                    ${navIconButton("previous", "iconLeft", window.siyuan.languages.previous)}
                    <button type="button" class="av__timeline-nav-button av__timeline-today" data-timeline-action="today">${escapeHtml(window.siyuan.languages.calendarToday)}</button>
                    ${navIconButton("next", "iconRight", window.siyuan.languages.next)}
                </div>
            </div>
        </div>`;
        const weekends = getTimelineWeekends(range, state.zoom).map(column =>
            `<div class="av__timeline-weekend" style="left:${column.left}%;width:${column.width}%"></div>`).join("");
        const today = getTimelineToday(range);
        const todayMarkers = today === undefined ? "" :
            `<div class="av__timeline-today-line" style="left:${today}%"></div><div class="av__timeline-today-dot" style="left:${today}%"></div>`;
        const rows = events.map(event => getTimelineItemHTML(event, view, editable, range)).join("");
        const addRow = editable ? `<div class="av__timeline-row av__timeline-row--new">
            <button type="button" class="av__timeline-new" data-timeline-add><svg><use xlink:href="#iconAdd"></use></svg>${escapeHtml(window.siyuan.languages.timelineNewItem)}</button>
            <div class="av__timeline-ghost" data-timeline-ghost role="button"><svg><use xlink:href="#iconAdd"></use></svg><span>${escapeHtml(window.siyuan.languages.timelineNewItem)}</span></div>
        </div>` : "";
        const canvas = `<div class="av__timeline-canvas" style="width:${layout.width}px">
            <div class="av__timeline-header">
                <div class="av__timeline-months">${MONTH_HEADER_HTML(layout.major)}</div>
                <div class="av__timeline-days">${DAY_HEADER_HTML(layout.minor)}</div>
            </div>
            <div class="av__timeline-body">
                <div class="av__timeline-weekends">${weekends}</div>
                ${todayMarkers}
                <div class="av__timeline-rows">${rows}${addRow}</div>
            </div>
        </div>`;
        body = `<div class="av__timeline-scroll" data-prevent-swipe="true">${canvas}</div>`;
    }
    replaceAVContainer(blockElement, `<div class="av__container fn__block">
        ${genTabHeaderHTML(data, !!query || isSearching, editable, blockElement, editable && !!dateColumn)}
        <div class="av__timeline" contenteditable="false" data-view-id="${escapeAttr(data.viewID)}">
            ${dateColumn && dateColumn.type !== "date" ? `<div class="av__timeline-source ft__on-surface">${escapeHtml(window.siyuan.languages.calendarReadOnlyDate)}</div>` : ""}
            ${toolbarHTML}
            ${editable && dateEditable ? getTimelineUndatedHTML(state) : ""}
            ${body}
        </div>
        <div class="av__cursor" contenteditable="true">${Constants.ZWSP}</div>
    </div>`);
    blockElement.dataset.render = "true";
    setAVData(blockElement, data);
    const root = blockElement.querySelector<HTMLElement>(".av__timeline");
    const scroll = root.querySelector<HTMLElement>(".av__timeline-scroll");
    const monthLabelButton = root.querySelector<HTMLButtonElement>(".av__timeline-month-label");
    let stickyMonthStart = getPeriodStart(state.anchor, state.zoom);
    const updateStickyLabel = () => {
        if (!scroll) {
            return;
        }
        const scrollWidth = scroll.scrollWidth;
        if (!scrollWidth) {
            return;
        }
        const ratio = Math.max(0, Math.min(1, scroll.scrollLeft / scrollWidth));
        const timestamp = range.start + ratio * (range.end - range.start);
        stickyMonthStart = getPeriodStart(timestamp, state.zoom);
        if (monthLabelButton) {
            monthLabelButton.textContent = formatTimelineStickyLabel(timestamp, state.zoom);
        }
    };
    if (scroll) {
        if (preservedScroll !== undefined && scroll.scrollWidth > scroll.clientWidth) {
            scroll.scrollLeft = preservedScroll;
        } else if (scroll.scrollWidth > scroll.clientWidth) {
            const ratio = Math.max(0, Math.min(1, (state.anchor - range.start) / (range.end - range.start)));
            // 初始浏览位置让当前日期略偏左，为后续日程留出更多空间。
            scroll.scrollLeft = Math.max(0, ratio * scroll.scrollWidth - scroll.clientWidth * 0.425);
        }
        updateStickyLabel();
        scroll.addEventListener("scroll", updateStickyLabel, {passive: true});
    }
    const selectedItemIDs = new Set(getAVSelectedItemIDs(blockElement));
    root.querySelectorAll<HTMLElement>("[data-timeline-item]").forEach(item => {
        item.classList.toggle("av__gallery-item--select", selectedItemIDs.has(item.dataset.timelineItem));
    });
    const refresh = (targetDate?: number) => {
        blockElement.removeAttribute("data-render");
        void avRender(blockElement, protyle, targetDate === undefined ? undefined : (newData: IAV) => {
            const newView = newData?.view as IAVTable | undefined;
            const nextRange = newView?.timelineRange;
            if (!nextRange) {
                cb?.(newData);
                return;
            }
            const nextScroll = blockElement.querySelector<HTMLElement>(".av__timeline-scroll");
            if (!nextScroll || nextScroll.scrollWidth <= nextScroll.clientWidth) {
                cb?.(newData);
                return;
            }
            const ratio = Math.max(0, Math.min(1, (targetDate - nextRange.start) / (nextRange.end - nextRange.start)));
            nextScroll.scrollLeft = Math.max(0, ratio * nextScroll.scrollWidth - nextScroll.clientWidth / 2);
            cb?.(newData);
        });
    };
    const create = (date: number, endDate?: number, moveAnchor = true) => {
        if (!dateEditable || !canEditTimeline(protyle)) {
            return;
        }
        const startDay = calendarDay(date);
        if (moveAnchor) {
            state.anchor = startDay;
        }
        createAttributeViewItem({protyle, blockElement, templateID: data.defaultTemplateID,
            position: {timelineDate: startDay,
                timelineEndDate: endDate !== undefined && endDate > startDay ? calendarDay(endDate) : undefined}});
    };
    bindTimelineDrag(root, protyle, blockElement, eventsByID, view, range, layout.totalDays);
    if (editable && dateEditable) {
        bindTimelineUndated({root, blockElement, data, state, query,
            onOpen: row => openTimelineItem(protyle, blockElement, row),
            onSchedule: (row, cell, day, onUpdated) => updateTimelineDates(protyle, blockElement, row, [{
                cell, date: {content: day, isNotEmpty: true, isNotTime: true, hasEndDate: false, isNotEmpty2: false},
            }], onUpdated)});
    }
    const newRow = root.querySelector<HTMLElement>(".av__timeline-row--new");
    const ghost = newRow?.querySelector<HTMLElement>("[data-timeline-ghost]");
    const hideGhost = () => {
        newRow?.classList.remove("av__timeline-row--ghost");
    };
    const updateGhost = (event: PointerEvent) => {
        if (!editable || !dateEditable || !newRow || !ghost || !scroll || !dateColumn || event.pointerType === "touch") {
            hideGhost();
            return;
        }
        if (root.classList.contains("av__timeline--dragging")) {
            hideGhost();
            return;
        }
        const target = event.target as HTMLElement;
        if (target.closest(".av__timeline-toolbar, .av__timeline-undated-panel, [data-timeline-item]")) {
            hideGhost();
            return;
        }
        // 指针落在预览条上时继续按指针横坐标计算，避免预览条只在离开原跨度后才移动。
        if (!target.closest(".av__timeline-body, [data-timeline-ghost]")) {
            hideGhost();
            return;
        }
        const canvas = root.querySelector<HTMLElement>(".av__timeline-canvas");
        const rect = canvas?.getBoundingClientRect();
        if (!rect) {
            hideGhost();
            return;
        }
        const hoveredDay = getTimelineDayAtX(rect, range, layout.totalDays, event.clientX);
        if (hoveredDay === undefined) {
            hideGhost();
            return;
        }
        const days = state.zoom === "hours" ? 1 : QUICK_ADD_DEFAULT_DAYS;
        const endInclusive = addCalendarDays(hoveredDay, days - 1);
        const left = toPercent(Math.max(hoveredDay, range.start), range);
        const right = toPercent(Math.min(addCalendarDays(hoveredDay, days), range.end), range);
        if (right <= left) {
            hideGhost();
            return;
        }
        ghost.style.setProperty("--av-timeline-left", `${left}%`);
        ghost.style.setProperty("--av-timeline-width", `${right - left}%`);
        ghost.dataset.timelineStart = String(hoveredDay);
        ghost.dataset.timelineEnd = String(endInclusive);
        ghost.title = `${window.siyuan.languages.timelineNewItem}: ${new Date(hoveredDay).toLocaleDateString(locale)} - ${new Date(endInclusive).toLocaleDateString(locale)}`;
        newRow.classList.add("av__timeline-row--ghost");
    };
    root.addEventListener("pointermove", event => updateGhost(event as PointerEvent));
    root.addEventListener("pointerleave", hideGhost);
    const toggleCheckbox = (target: HTMLElement) => {
        const field = target.closest<HTMLElement>('.av__timeline-field[role="checkbox"]');
        if (!field) {
            return false;
        }
        const item = field.closest<HTMLElement>("[data-timeline-item]");
        const entry = item && eventsByID.get(item.dataset.timelineItem);
        const colIndex = view.columns.findIndex(column => column.id === field.dataset.colId);
        const cell = entry?.row.cells[colIndex];
        if (canEditTimeline(protyle) && cell?.value?.type === "checkbox") {
            void updateCellsValue(protyle, blockElement, {checked: !cell.value.checkbox?.checked},
                undefined, undefined, undefined, false, false, false, [{
                    groupID: "", rowID: entry.row.id, colID: field.dataset.colId,
                    rowIndex: entry.rowIndex || 0, colIndex, cell, column: view.columns[colIndex],
                }]);
        }
        return true;
    };
    root.addEventListener("click", event => {
        const target = event.target as HTMLElement;
        if (target.closest(".av__celltext--ref[data-id]")) {
            return;
        }
        event.stopPropagation();
        window.siyuan.menus.menu.remove();
        const ghostElement = target.closest<HTMLElement>("[data-timeline-ghost]");
        if (ghostElement && editable) {
            const start = Number(ghostElement.dataset.timelineStart);
            const end = Number(ghostElement.dataset.timelineEnd);
            hideGhost();
            if (Number.isFinite(start)) {
                create(start, Number.isFinite(end) ? end : undefined, false);
            }
            return;
        }
        if (toggleCheckbox(target)) {
            return;
        }
        const item = target.closest<HTMLElement>("[data-timeline-item]");
        if (item) {
            const entry = eventsByID.get(item.dataset.timelineItem);
            if (entry) {
                void openTimelineItem(protyle, blockElement, entry.row);
            }
            return;
        }
        const action = target.closest<HTMLElement>("[data-timeline-action]")?.dataset.timelineAction;
        if (action) {
            const jumpDay = calendarDay(state.anchor);
            if (action === "jump") {
                openCalendarJump(jumpDay, 1, date => {
                    state.anchor = calendarDay(date);
                    refresh(state.anchor);
                });
                return;
            }
            if (action === "month-start") {
                if (scroll) {
                    const ratio = (stickyMonthStart - range.start) / (range.end - range.start);
                    scroll.scrollLeft = Math.max(0, Math.min(scroll.scrollWidth - scroll.clientWidth, ratio * scroll.scrollWidth));
                    updateStickyLabel();
                }
                return;
            }
            if (action === "manage-calendar") {
                void fetchSyncPost("/api/av/changeAttrViewLayout", {
                    blockID: blockElement.dataset.nodeId, avID: blockElement.dataset.avId, layoutType: "calendar",
                }).then(response => {
                    if (response.code === 0 && blockElement.isConnected) {
                        blockElement.removeAttribute("data-render");
                        void avRender(blockElement, protyle, cb);
                    }
                });
                return;
            }
            if (action === "today") {
                state.anchor = calendarDay(Date.now());
            } else {
                state.anchor = shiftTimelineAnchor(state.anchor, state.zoom, action === "previous" ? -1 : 1);
            }
            refresh(state.anchor);
            return;
        }
        if (target.closest("[data-timeline-add]") && editable) {
            hideGhost();
            create(state.anchor);
            return;
        }
        const field = target.closest<HTMLElement>("[data-timeline-create-field]");
        if (field && canEditTimeline(protyle)) {
            addTimelineDateField(protyle, blockElement, data, field.dataset.timelineCreateField as "date" | "created" | "updated");
        }
    });
    root.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.target === monthLabelButton && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            monthLabelButton.click();
            return;
        }
        const item = (event.target as HTMLElement).closest<HTMLElement>("[data-timeline-item]");
        if (item && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            if (!toggleCheckbox(event.target as HTMLElement)) {
                const entry = eventsByID.get(item.dataset.timelineItem);
                if (entry) {
                    void openTimelineItem(protyle, blockElement, entry.row);
                }
            }
        }
    });
    root.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const item = (event.target as HTMLElement).closest<HTMLElement>("[data-timeline-item]");
        if (!item) {
            return;
        }
        const entry = eventsByID.get(item.dataset.timelineItem);
        if (!entry) {
            return;
        }
        avContextmenu(protyle, item, {x: event.clientX, y: event.clientY}, {customize: menu => {
            menu.addSeparator();
            menu.addItem({icon: "iconOpen", label: window.siyuan.languages.openBy,
                click: () => { void openTimelineItem(protyle, blockElement, entry.row); }});
            if (canEditTimeline(protyle) && dateEditable) {
                const canvas = root.querySelector<HTMLElement>(".av__timeline-canvas");
                const rect = canvas?.getBoundingClientRect();
                const day = rect ? getTimelineDayAtX(rect, range, layout.totalDays, event.clientX) : state.anchor;
                menu.addItem({icon: "iconAdd", label: window.siyuan.languages.calendarNewOnDate,
                    click: () => create(day ?? state.anchor, undefined, false)});
                const cells = endDateKeyID ? [entry.date, entry.endDate].filter(cell => {
                    const column = view.columns.find(field => field.id === cell?.value?.keyID);
                    return getCalendarDate(cell?.value, column?.dateFormat)?.isNotEmpty;
                }) : [entry.date];
                if (cells.length && cells.every(cell => isCalendarDateEditable(cell?.value))) {
                    menu.addItem({icon: "iconTrashcan", label: window.siyuan.languages.calendarClearDate,
                        click: () => updateTimelineDates(protyle, blockElement, entry.row, cells.map(cell => ({
                            cell, date: {...cell.value.date, isNotEmpty: false,
                                isNotEmpty2: endDateKeyID ? cell.value.date.isNotEmpty2 : false},
                        })))});
                }
            }
        }});
    });
    root.querySelector<HTMLSelectElement>("[data-timeline-zoom]")?.addEventListener("change", event => {
        const zooms = setTimelineZoom(blockElement, data.viewID, (event.target as HTMLSelectElement).value as TTimelineZoom);
        if (zooms) {
            setStorageVal(Constants.LOCAL_AV_TIMELINE_ZOOMS, zooms);
        }
        refresh(calendarDay(state.anchor));
    });
    if (!dateColumn && editable) {
        bindTimelineSettings({protyle, blockElement, data, menuElement: root});
    }
    bindAvSearch({blockElement, query, isSearching, selection, onChange: () => updateSearch(blockElement, protyle)});
    renderAVRichTextElements(blockElement);
    finishAVLocate(blockElement, protyle, data);
    cb?.(data);
};
