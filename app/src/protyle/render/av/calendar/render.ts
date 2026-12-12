import {getAVCellShowIcon} from "../entryIcon";
import {AV_DATE_TYPES} from "../capabilities";
import {Constants} from "../../../../constants";
import {setStorageVal} from "../../../util/compatibility";
import dayjs from "dayjs";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../../../../util/escape";
import {isMobile} from "../../../../util/functions";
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
import {addCalendarDays, calendarDay, calendarDayDistance, getCalendarDate, getCalendarInterval, getISOWeekForCalendarRow, ICalendarEvent, ICalendarSegment,
    isCalendarDateEditable, moveCalendarDate, packCalendarWeek, resizeCalendarDate} from "./date";
import {openCalendarJump} from "./jump";
import {getCalendarDropDay} from "./hitTest";
import {createCalendarPreviewLayout} from "./preview";
import {addCalendarDateField, bindCalendarSettings, getCalendarSettingsHTML, isCalendarDateColumn} from "./settings";
import {getCalendarRequestRange, getCalendarState, setCalendarMode} from "./state";
import {bindCalendarUndated, getCalendarUndatedHTML} from "./undated";

const iconButton = (action: string, icon: string, label: string) => `<button type="button" class="block__icon block__icon--show ariaLabel" data-calendar-action="${action}" data-position="8south" aria-label="${escapeAttr(label)}"><svg><use xlink:href="#${icon}"></use></svg></button>`;

const canEditCalendar = (protyle: IProtyle) => !protyle.disabled && !window.siyuan.isPublish &&
    !protyle.options.history?.created && !protyle.options.history?.snapshot;

export const refreshCalendarReadonly = (protyle: IProtyle) => {
    protyle.wysiwyg.element.querySelectorAll<HTMLElement>('.av[data-av-type="calendar"]').forEach(blockElement => {
        const data = getAVData(blockElement);
        if (data?.viewType === "calendar") {
            void renderCalendar(blockElement, protyle, data);
        }
    });
};

const openCalendarItem = (protyle: IProtyle, blockElement: HTMLElement, row: IAVRow) => {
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

type CalendarDateChange = {cell: IAVCell; date: IAVCellDateValue};

const updateCalendarDates = (protyle: IProtyle, blockElement: HTMLElement, row: IAVRow,
                             changes: CalendarDateChange[], onUpdated?: () => void) => {
    if (!changes.length || !canEditCalendar(protyle) || changes.some(({cell}) => !isCalendarDateEditable(cell?.value))) {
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

const getEndDateKeyID = (settings: IAVCalendarSettings) => settings.endDateKeyID !== settings.dateKeyID ?
    settings.endDateKeyID || "" : "";

const canDragCalendarEvent = (view: IAVTable, event: ICalendarEvent, endpoint?: "start" | "end") => {
    if (event.invalid) {
        return false;
    }
    const editable = (cell: IAVCell) => isCalendarDateEditable(cell?.value) &&
        !view.columns.find(field => field.id === cell.value.keyID)?.renderTemplate?.trim();
    const startEditable = editable(event.date);
    if (!getEndDateKeyID(view.calendar)) {
        return startEditable;
    }
    const endEditable = editable(event.endDate);
    return endpoint === "start" ? startEditable : endpoint === "end" ? endEditable : startEditable && endEditable;
};

const getEventInterval = (view: IAVTable, date: IAVCell, endDate?: IAVCell) => {
    const startColumn = view.columns.find(field => field.id === view.calendar.dateKeyID);
    const endID = getEndDateKeyID(view.calendar);
    const endColumn = view.columns.find(field => field.id === endID);
    return getCalendarInterval(date?.value, startColumn?.dateFormat,
        endID ? {value: endDate?.value, format: endColumn?.dateFormat} : undefined);
};

const getEventHTML = (segment: ICalendarSegment, view: IAVTable, editable: boolean) => {
    const {event, starts, ends} = segment;
    const primary = event.row.cells.find(cell => cell.value?.type === "block");
    const colorValue = event.row.cells.find(cell => cell.value?.keyID === view.calendar.colorKeyID)?.value;
    const colorField = view.columns.find(field => field.id === view.calendar.colorKeyID && field.type === "select");
    const option = !view.conditionalColors ? colorField?.options?.find(item => item.name === colorValue?.mSelect?.[0]?.content) : undefined;
    const background = getConditionalBackground(event.row.conditionalColors?.background) ||
        (option ? getAVBackgroundColor(option) : "");
    const split = !!getEndDateKeyID(view.calendar);
    const firstValue = event.date?.value;
    const endValue = event.endDate?.value;
    const firstColumn = view.columns.find(field => field.id === firstValue?.keyID);
    const endColumn = view.columns.find(field => field.id === endValue?.keyID);
    const firstDate = getCalendarDate(firstValue, firstColumn?.dateFormat);
    const lastDate = getCalendarDate(endValue, endColumn?.dateFormat);
    const endOnly = split && !firstDate?.isNotEmpty;
    const dateValue = endOnly ? endValue : firstValue;
    const column = endOnly ? endColumn : firstColumn;
    const rawDate = endOnly ? lastDate : firstDate;
    const showTime = dateValue.type === "date" ? !rawDate.isNotTime : !!column?.[dateValue.type as "created" | "updated"]?.includeTime;
    const formatTime = (value: number) => new Date(value).toLocaleTimeString(window.siyuan.config.lang, {hour: "2-digit", minute: "2-digit"});
    const time = showTime ? formatTime(event.start) + (event.end > event.start && calendarDay(event.start) === calendarDay(event.end) ? ` - ${formatTime(event.end)}` : "") : "";
    const drag = editable && canDragCalendarEvent(view, event);
    const resizeStart = editable && canDragCalendarEvent(view, event, "start");
    const resizeEnd = editable && canDragCalendarEvent(view, event, "end");
    const displayDates = split ? [firstDate, lastDate].filter(date => date?.isNotEmpty).map(date => {
        const value = new Date(date.content);
        return date.isNotTime ? value.toLocaleDateString(window.siyuan.config.lang) :
            value.toLocaleString(window.siyuan.config.lang);
    }).join(" - ") : rawDate.formattedContent || "";
    const title = `${primary?.value?.block?.content || window.siyuan.languages.untitled}\n${displayDates}${event.invalid ? `\n${window.siyuan.languages.calendarInvalidRange}` : ""}`;
    const fields = event.row.cells.map((cell, index) => {
        const field = view.columns[index];
        if (!field || field.hidden || !cell.value ||
            (field.type !== "block" && cellValueIsEmpty(cell.value, true, field.renderTemplate))) {
            return "";
        }
        const checkClass = field.type === "checkbox" ? (cell.value?.checkbox?.checked ? " av__cell-check" : " av__cell-uncheck") : "";
        const checkbox = field.type === "checkbox" && !field.renderTemplate?.trim() ?
            ` role="checkbox" tabindex="${editable ? "0" : "-1"}" aria-checked="${!!cell.value.checkbox?.checked}" aria-disabled="${!editable}" aria-label="${escapeAttr(field.name)}"` : "";
        const fieldID = escapeHtmlTextAndAttr(field.id);
        const value = `<div class="av__calendar-field${checkClass}"${checkbox} data-field-id="${fieldID}" data-col-id="${fieldID}" data-dtype="${escapeHtmlTextAndAttr(field.type)}" data-align="${escapeHtmlTextAndAttr(field.align || "")}" data-wrap="${field.wrap}"${field.renderTemplate?.trim() ? ' data-render-template="true"' : ""} title="${escapeAttr(field.name)}">${renderCell(cell.value, event.rowIndex || 0, getAVCellShowIcon(view, cell.value.type), "calendar", field.options, field.dateFormat, field.renderTemplate, false)}</div>`;
        return view.calendar.displayFieldName && field.type !== "block" ?
            `<div class="av__calendar-field-row"><span class="av__calendar-field-name fn__ellipsis" title="${escapeAttr(field.name)}">${escapeHtml(field.name)}</span>${value}</div>` : value;
    }).join("");
    const itemID = escapeHtmlTextAndAttr(event.row.id);
    return `<div class="av__calendar-item${starts ? " av__calendar-item--start" : ""}${ends ? " av__calendar-item--end" : ""}" role="button" tabindex="0" data-calendar-item="${itemID}" data-id="${itemID}" title="${escapeAttr(title)}" style="grid-column:${segment.column + 1}/span ${segment.span};grid-row:${segment.lane + 1};${background ? `--b3-av-calendar-background:${background}` : ""}">
        ${resizeStart && starts ? `<span class="av__calendar-resize av__calendar-resize--start" data-calendar-resize="start" title="${window.siyuan.languages.calendarResizeStart}"></span>` : ""}
        ${drag && !isMobile() ? `<span class="av__calendar-move" data-calendar-move title="${window.siyuan.languages.move}"><svg><use xlink:href="#iconDrag"></use></svg></span>` : ""}
        <div class="av__calendar-item-content">${time ? `<span class="av__calendar-time">${time}</span>` : ""}${event.invalid ? '<svg class="av__calendar-warning"><use xlink:href="#iconInfo"></use></svg>' : ""}${fields || escapeHtml(primary?.value?.block?.content || window.siyuan.languages.untitled)}</div>
        ${resizeEnd && ends ? `<span class="av__calendar-resize av__calendar-resize--end" data-calendar-resize="end" title="${window.siyuan.languages.calendarResizeEnd}"></span>` : ""}
    </div>`;
};

const bindCalendarDrag = (root: HTMLElement, protyle: IProtyle, blockElement: HTMLElement,
                          events: Map<string, ICalendarEvent>, view: IAVTable) => {
    const split = !!getEndDateKeyID(view.calendar);
    let suppressClick = false;
    root.addEventListener("click", event => {
        if (suppressClick) {
            event.stopImmediatePropagation();
            event.preventDefault();
        }
    }, true);
    const createSession = (entry: ICalendarEvent, endpoint: "start" | "end" | undefined, x: number, y: number) => {
        const origin = getCalendarDropDay(root, x, y);
        let destination = origin;
        let dragging = false;
        let cleaned = false;
        let lastX = x;
        let lastY = y;
        const previewLayout = createCalendarPreviewLayout();
        const sourceItems = Array.from(root.querySelectorAll<HTMLElement>("[data-calendar-item]"))
            .filter(element => element.dataset.calendarItem === entry.row.id);
        const clearPreview = () => {
            root.querySelectorAll(".av__calendar-preview-layer").forEach(element => element.remove());
        };
        const candidate = () => {
            if (destination === undefined || origin === undefined) {
                return;
            }
            let changes: CalendarDateChange[];
            if (!split) {
                const current = entry.date.value.date;
                const date = endpoint ? resizeCalendarDate(current, endpoint, destination) :
                    moveCalendarDate(current, calendarDayDistance(origin, destination));
                if (!date) {
                    return;
                }
                changes = [{cell: entry.date, date}];
            } else if (endpoint) {
                const cell = endpoint === "start" ? entry.date : entry.endDate;
                const current = cell.value.date;
                const base = current?.isNotEmpty ? current.content : destination;
                let content = addCalendarDays(base, calendarDayDistance(base, destination));
                if (endpoint === "end" && current?.isNotEmpty && !current.isNotTime &&
                    entry.end > entry.start && calendarDay(base) === base) {
                    // 午夜结束端点的手柄显示在前一天。
                    content = addCalendarDays(content, 1);
                }
                changes = [{cell, date: {...current, content, isNotEmpty: true,
                    isNotTime: current?.isNotEmpty ? current.isNotTime : true}}];
            } else {
                const days = calendarDayDistance(origin, destination);
                changes = [entry.date, entry.endDate].filter(cell => cell.value.date?.isNotEmpty).map(cell => ({
                    cell, date: {...cell.value.date, content: addCalendarDays(cell.value.date.content, days)},
                }));
            }
            const updatedCell = (cell?: IAVCell) => {
                const change = changes.find(item => item.cell === cell);
                return change ? {...cell, value: {...cell.value, date: change.date}} : cell;
            };
            const date = updatedCell(entry.date);
            const endDate = updatedCell(entry.endDate);
            const interval = getEventInterval(view, date, endDate);
            if (interval && !interval.invalid) {
                return {changes, next: {...entry, ...interval, date, endDate}};
            }
        };
        const preview = () => {
            clearPreview();
            const result = candidate();
            root.classList.toggle("av__calendar--invalid", !result);
            if (!result) {
                return;
            }
            const {next} = result;
            root.querySelectorAll<HTMLElement>("[data-calendar-week]").forEach(week => {
                const segment = packCalendarWeek([next], Number(week.dataset.calendarWeek))[0];
                if (!segment) {
                    return;
                }
                const layer = document.createElement("div");
                layer.className = "av__calendar-preview-layer";
                layer.setAttribute("aria-hidden", "true");
                layer.innerHTML = `<div class="av__calendar-drop" style="left:${segment.column * 100 / 7}%;width:${segment.span * 100 / 7}%"></div>` +
                    getEventHTML(segment, view, false);
                const card = layer.querySelector<HTMLElement>(".av__calendar-item");
                card.classList.add("av__calendar-preview");
                card.removeAttribute("data-calendar-item");
                card.removeAttribute("data-id");
                card.removeAttribute("tabindex");
                card.style.left = `${segment.column * 100 / 7}%`;
                card.style.width = `calc(${segment.span * 100 / 7}% - 4px)`;
                card.style.top = "0";
                week.append(layer);
                const source = next.start === entry.start && next.end === entry.end ?
                    sourceItems.find(element => week.contains(element)) : undefined;
                previewLayout.place(week, layer, card, source);
            });
        };
        const clean = () => {
            if (cleaned) {
                return;
            }
            cleaned = true;
            clearPreview();
            previewLayout.destroy();
            root.classList.remove("av__calendar--dragging", "av__calendar--invalid");
            sourceItems.forEach(element => element.classList.remove("av__calendar-item--dragging"));
            if (dragging) {
                suppressClick = true;
                setTimeout(() => { suppressClick = false; });
            }
        };
        const begin = () => {
            if (dragging) {
                return;
            }
            dragging = true;
            window.siyuan.menus.menu.remove();
            root.classList.add("av__calendar--dragging");
            sourceItems.forEach(element => element.classList.add("av__calendar-item--dragging"));
        };
        return {
            begin,
            move: (clientX: number, clientY: number) => {
                if (!root.isConnected) {
                    clean();
                    return;
                }
                begin();
                if (clientX === lastX && clientY === lastY) {
                    return;
                }
                lastX = clientX;
                lastY = clientY;
                destination = getCalendarDropDay(root, clientX, clientY);
                preview();
            },
            finish: (clientX: number, clientY: number) => {
                // 占位扩展后，同一落点沿用已展示的预览日期，避免松手时跳到相邻周。
                if (clientX !== lastX || clientY !== lastY) {
                    destination = getCalendarDropDay(root, clientX, clientY);
                }
                if (dragging && root.isConnected) {
                    const result = candidate();
                    if (result) {
                        const changed = result.changes.filter(({cell, date}) => JSON.stringify(date) !== JSON.stringify(cell.value.date));
                        updateCalendarDates(protyle, blockElement, entry.row, changed);
                    }
                }
                clean();
            },
            clean,
        };
    };
    root.addEventListener("pointerdown", event => {
        const target = event.target as HTMLElement;
        if (target.closest(".av__celltext--ref[data-id]")) {
            return;
        }
        event.stopPropagation();
        const item = target.closest<HTMLElement>("[data-calendar-item]");
        const entry = item && events.get(item.dataset.calendarItem);
        const endpoint = target.closest<HTMLElement>("[data-calendar-resize]")?.dataset.calendarResize as "start" | "end" | undefined;
        if (target.closest('[role="checkbox"]') || event.button !== 0 || !entry || !canDragCalendarEvent(view, entry, endpoint) || !canEditCalendar(protyle) ||
            event.pointerType === "touch" && !endpoint && !target.closest("[data-calendar-move]")) {
            return;
        }
        const controller = new AbortController();
        const session = createSession(entry, endpoint, event.clientX, event.clientY);
        let dragging = false;
        const clean = () => {
            controller.abort();
            session.clean();
        };
        document.addEventListener("pointermove", move => {
            if (move.pointerId !== event.pointerId) {
                return;
            }
            if (!root.isConnected) {
                clean();
                return;
            }
            if (!dragging && Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 5) {
                return;
            }
            move.preventDefault();
            dragging = true;
            session.move(move.clientX, move.clientY);
        }, {signal: controller.signal, passive: false});
        document.addEventListener("pointerup", up => {
            if (up.pointerId !== event.pointerId) {
                return;
            }
            session.finish(up.clientX, up.clientY);
            clean();
        }, {signal: controller.signal});
        document.addEventListener("pointercancel", cancel => {
            if (cancel.pointerId === event.pointerId) {
                clean();
            }
        }, {signal: controller.signal});
        window.addEventListener("blur", clean, {signal: controller.signal});
        document.addEventListener("keydown", key => {
            if (key.key === "Escape") {
                key.preventDefault();
                clean();
            }
        }, {signal: controller.signal, capture: true});
    });
    root.addEventListener("touchstart", event => {
        if (!isMobile() || event.touches.length !== 1 || !canEditCalendar(protyle)) {
            return;
        }
        const target = event.target as HTMLElement;
        if (target.closest('[data-calendar-resize], [role="checkbox"], .av__celltext--ref[data-id]')) {
            return;
        }
        const item = target.closest<HTMLElement>("[data-calendar-item]");
        const entry = item && events.get(item.dataset.calendarItem);
        if (!entry || !canDragCalendarEvent(view, entry)) {
            return;
        }
        const touch = event.touches[0];
        const identifier = touch.identifier;
        const startX = touch.clientX;
        const startY = touch.clientY;
        const session = createSession(entry, undefined, startX, startY);
        const controller = new AbortController();
        let dragging = false;
        const clean = () => {
            clearTimeout(timer);
            controller.abort();
            session.clean();
        };
        const timer = window.setTimeout(() => {
            if (!root.isConnected) {
                clean();
                return;
            }
            dragging = true;
            session.begin();
        }, Constants.TIMEOUT_LONGPRESS);
        root.addEventListener("touchmove", move => {
            if (move.touches.length !== 1) {
                clean();
                return;
            }
            const point = Array.from(move.touches).find(current => current.identifier === identifier);
            if (!point) {
                clean();
                return;
            }
            if (!dragging) {
                if (Math.hypot(point.clientX - startX, point.clientY - startY) > 5) {
                    clean();
                }
                return;
            }
            move.preventDefault();
            move.stopPropagation();
            session.move(point.clientX, point.clientY);
        }, {signal: controller.signal, passive: false});
        root.addEventListener("touchend", end => {
            const point = Array.from(end.changedTouches).find(current => current.identifier === identifier);
            if (!point) {
                return;
            }
            if (dragging) {
                end.preventDefault();
                end.stopPropagation();
                session.finish(point.clientX, point.clientY);
            }
            clean();
        }, {signal: controller.signal});
        root.addEventListener("touchcancel", clean, {signal: controller.signal});
        root.addEventListener("contextmenu", menuEvent => {
            if (dragging && item.contains(menuEvent.target as Node)) {
                menuEvent.preventDefault();
                menuEvent.stopImmediatePropagation();
            }
        }, {signal: controller.signal, capture: true});
        window.addEventListener("blur", clean, {signal: controller.signal});
    }, {passive: true});
};

export const renderCalendar = async (blockElement: HTMLElement, protyle: IProtyle, data: IAV, cb?: (data: IAV) => void) => {
    const search = blockElement.querySelector<HTMLElement>('[data-type="av-search"]');
    if (deferAvSearchRender(search, () => {
        // 组合输入结束后重新读取当前视图和查询，并沿用渲染请求的过期检查。
        blockElement.removeAttribute("data-render");
        void avRender(blockElement, protyle, cb);
    })) {
        return;
    }
    const view = data.view as IAVTable;
    const state = getCalendarState(blockElement, data.viewID);
    const rowLimit = view.calendar.rowLimit || 3;
    if (state.rowLimit !== rowLimit) {
        state.expandedWeeks.clear();
        state.rowLimit = rowLimit;
    }
    const dateColumn = view.columns.find(field => field.id === view.calendar.dateKeyID && isCalendarDateColumn(field));
    const endDateKeyID = getEndDateKeyID(view.calendar);
    state.weekStart = view.calendar.weekStart;
    state.dateType = dateColumn?.type;
    state.dateHasTemplate = !!dateColumn?.renderTemplate?.trim();
    const dateEditable = isCalendarDateEditable(dateColumn);
    if (view.calendarTargetDate !== undefined) {
        const current = getCalendarRequestRange(blockElement, data.viewID);
        if (view.calendarTargetDate < current.start || view.calendarTargetDate >= current.end) {
            state.anchor = calendarDay(view.calendarTargetDate);
        }
    }
    const range = getCalendarRequestRange(blockElement, data.viewID);
    if (view.calendarRange?.start !== range.start || view.calendarRange?.end !== range.end || view.calendarRange?.timeZone !== range.timeZone) {
        blockElement.removeAttribute("data-render");
        await avRender(blockElement, protyle, cb);
        return;
    }
    const editable = canEditCalendar(protyle);
    const query = search?.textContent || "";
    const isSearching = search === document.activeElement;
    const selection = captureAvSearchSelection(search);
    const hasUndated = !!dateColumn && state.undatedCount?.dateKeyID === dateColumn.id &&
        (state.undatedCount.endDateKeyID || "") === endDateKeyID && state.undatedCount.query === query.trim() &&
        state.undatedCount.total > 0;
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
    const locale = window.siyuan.config.lang;
    const anchor = new Date(state.anchor);
    const label = state.mode === "month" ? anchor.toLocaleDateString(locale, {year: "numeric", month: "long"}) :
        `${new Date(range.start).toLocaleDateString(locale)} - ${new Date(addCalendarDays(range.end, -1)).toLocaleDateString(locale)}`;
    const days = Array.from({length: 7}, (_, day) => new Date(addCalendarDays(range.start, day)).toLocaleDateString(locale, {weekday: "short"}));
    const weekStartDay = new Date(range.start).getDay();
    let body = "";
    if (!dateColumn) {
        body = `<div class="av__calendar-empty"><svg><use xlink:href="#iconCalendar"></use></svg><p>${window.siyuan.languages.calendarSelectDateField}</p>
            ${editable ? `<div class="av__calendar-setup">${getCalendarSettingsHTML(view)}</div><div class="av__calendar-create-fields">${AV_DATE_TYPES.map(type => `<button class="b3-button b3-button--outline" data-calendar-create-field="${type}">${window.siyuan.languages.newCol} ${getColNameByType(type)}</button>`).join("")}</div>` : ""}</div>`;
    } else {
        for (let start = range.start; start < range.end; start = addCalendarDays(start, 7)) {
            const isoWeek = getISOWeekForCalendarRow(start);
            const weekLabel = `${window.siyuan.languages.calendarISOWeek} ${isoWeek.year}-W${String(isoWeek.week).padStart(2, "0")}`;
            const segments = packCalendarWeek(events, start);
            if (data.target?.status === "visible" && segments.some(segment => segment.event.row.id === data.target.itemID)) {
                state.expandedWeeks.add(start);
            }
            const expanded = state.mode === "week" || rowLimit === -1 || state.expandedWeeks.has(start);
            const visible = expanded ? segments : segments.filter(segment => segment.lane < rowLimit);
            const maxLane = Math.max(0, ...visible.map(segment => segment.lane + 1));
            const dayHeaders = Array.from({length: 7}, (_, day) => {
                const timestamp = addCalendarDays(start, day);
                const date = new Date(timestamp);
                return `<div class="av__calendar-day${date.getMonth() === anchor.getMonth() || state.mode === "week" ? "" : " av__calendar-day--outside"}${calendarDay(Date.now()) === timestamp ? " av__calendar-day--today" : ""}" data-calendar-day="${timestamp}">
                    <span title="${escapeAttr(date.toLocaleDateString(locale))}">${date.getDate() === 1 ? date.toLocaleDateString(locale, {month: "short", day: "numeric"}) : date.getDate()}</span>
                    ${editable && dateEditable && date.getFullYear() >= 1 && date.getFullYear() <= 9999 ? `<button type="button" class="block__icon" data-calendar-add="${timestamp}" aria-label="${window.siyuan.languages.newRow}"><svg><use xlink:href="#iconAdd"></use></svg></button>` : ""}
                </div>`;
            }).join("");
            const overflow = Array.from({length: 7}, (_, day) => {
                const hidden = segments.filter(segment => segment.lane >= rowLimit && segment.column <= day && segment.column + segment.span > day).length;
                return hidden && !expanded ? `<button class="b3-button b3-button--cancel b3-button--small av__calendar-more" data-calendar-expand="${start}" style="grid-column:${day + 1}">${escapeHtml(window.siyuan.languages.calendarMore.replace("${x}", hidden.toString()))}</button>` : "";
            }).join("");
            body += `<div class="av__calendar-week-row"><span class="av__calendar-week-number" title="${escapeAttr(weekLabel)}">${String(isoWeek.week).padStart(2, "0")}</span>
                <div class="av__calendar-week" data-calendar-week="${start}"><div class="av__calendar-days">${dayHeaders}</div>
                <div class="av__calendar-events" style="grid-template-rows:repeat(${Math.max(1, maxLane)},auto)">${visible.map(segment => getEventHTML(segment, view, editable)).join("")}</div>
                ${overflow ? `<div class="av__calendar-overflow">${overflow}</div>` : ""}</div></div>`;
        }
    }
    blockElement.removeAttribute(Constants.ATTRIBUTE_V_SCROLL);
    const selectedItemIDs = new Set(getAVSelectedItemIDs(blockElement));
    replaceAVContainer(blockElement, `<div class="av__container fn__block">
        ${genTabHeaderHTML(data, !!query || isSearching, editable, blockElement, editable && !!dateColumn)}
        <div class="av__calendar" contenteditable="false">
            <div class="av__calendar-toolbar">
                <span class="av__calendar-label">${escapeHtml(label)}</span>
                <div class="av__calendar-controls">
                ${editable && dateEditable ? `<button type="button" class="block__icon block__icon--show ariaLabel${hasUndated ? "" : " fn__none"}" data-calendar-undated-toggle data-position="8south" aria-label="${escapeAttr(window.siyuan.languages.calendarUndated)}" aria-expanded="false"><svg><use xlink:href="#iconInbox"></use></svg></button>` : ""}
                ${iconButton("previous", "iconLeft", window.siyuan.languages.previous)}
                <button type="button" class="b3-button b3-button--cancel av__calendar-today ariaLabel" data-calendar-action="today" data-position="8south" aria-label="${escapeAttr(window.siyuan.languages.calendarToday)}">${window.siyuan.languages.calendarToday}</button>
                ${iconButton("next", "iconRight", window.siyuan.languages.next)}
                ${iconButton("jump", "iconCalendar", window.siyuan.languages.calendarJump)}
                <select class="b3-select" data-calendar-mode aria-label="${window.siyuan.languages.calendarView}"><option value="month"${state.mode === "month" ? " selected" : ""}>${window.siyuan.languages.month}</option><option value="week"${state.mode === "week" ? " selected" : ""}>${window.siyuan.languages.week}</option></select>
                </div>
            </div>
            ${editable && dateEditable ? getCalendarUndatedHTML(state) : ""}
            ${dateColumn && dateColumn.type !== "date" ? `<div class="av__calendar-source ft__on-surface">${window.siyuan.languages.calendarReadOnlyDate}</div>` : ""}
            <div class="av__calendar-scroll" data-prevent-swipe="true">
                ${dateColumn ? `<div class="av__calendar-weekdays"><div class="av__calendar-week-label fn__ellipsis" title="${escapeAttr(window.siyuan.languages.calendarISOWeek)}">${escapeHtml(window.siyuan.languages.calendarWeekLabel)}</div>${days.map(day => `<div>${day}</div>`).join("")}</div>` : ""}
                <div class="av__body av__calendar-grid${dateColumn ? "" : " av__calendar-grid--empty"}" data-group-id="" style="--av-calendar-saturday:${(6 - weekStartDay + 7) % 7};--av-calendar-sunday:${(7 - weekStartDay) % 7};">${body}</div>
            </div>
        </div>
        <div class="av__cursor" contenteditable="true">${Constants.ZWSP}</div>
    </div>`);
    blockElement.dataset.render = "true";
    setAVData(blockElement, data);
    const root = blockElement.querySelector<HTMLElement>(".av__calendar");
    root.querySelectorAll<HTMLElement>("[data-calendar-item]").forEach(item => {
        item.classList.toggle("av__gallery-item--select", selectedItemIDs.has(item.dataset.calendarItem));
    });
    const refresh = (targetDate?: number) => {
        blockElement.removeAttribute("data-render");
        void avRender(blockElement, protyle, targetDate === undefined ? undefined : () => {
            // 跳转时只移动日历内部的横向滚动条，避免改变文档阅读位置。
            const scroll = blockElement.querySelector<HTMLElement>(".av__calendar-scroll");
            const day = scroll?.querySelector<HTMLElement>(`[data-calendar-day="${targetDate}"]`);
            if (!day || scroll.scrollWidth <= scroll.clientWidth) {
                return;
            }
            const bounds = scroll.getBoundingClientRect();
            const rect = day.getBoundingClientRect();
            if (rect.left < bounds.left || rect.right > bounds.right) {
                scroll.scrollLeft += (rect.left + rect.right - bounds.left - bounds.right) / 2;
            }
        });
    };
    const create = (date: number) => {
        if (!dateEditable || !canEditCalendar(protyle)) {
            return;
        }
        state.anchor = date;
        createAttributeViewItem({protyle, blockElement, templateID: data.defaultTemplateID,
            position: {calendarDate: date}});
    };
    bindCalendarDrag(root, protyle, blockElement, eventsByID, view);
    if (editable && dateEditable) {
        bindCalendarUndated({root, blockElement, data, state, query,
            onOpen: row => openCalendarItem(protyle, blockElement, row),
            onSchedule: (row, cell, day, onUpdated) => updateCalendarDates(protyle, blockElement, row, [{
                cell, date: {content: day, isNotEmpty: true, isNotTime: true, hasEndDate: false, isNotEmpty2: false},
            }], onUpdated)});
    }
    const toggleCheckbox = (target: HTMLElement) => {
        const field = target.closest<HTMLElement>('.av__calendar-field[role="checkbox"]');
        if (!field) {
            return false;
        }
        const item = field.closest<HTMLElement>("[data-calendar-item]");
        const entry = item && eventsByID.get(item.dataset.calendarItem);
        const colIndex = view.columns.findIndex(column => column.id === field.dataset.colId);
        const cell = entry?.row.cells[colIndex];
        if (canEditCalendar(protyle) && cell?.value?.type === "checkbox") {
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
        // 主键引用交给编辑器处理，保留普通跳转、分屏修饰键和移动端的引用交互。
        if (target.closest(".av__celltext--ref[data-id]")) {
            return;
        }
        event.stopPropagation();
        window.siyuan.menus.menu.remove();
        if (toggleCheckbox(target)) {
            return;
        }
        const item = target.closest<HTMLElement>("[data-calendar-item]");
        if (item) {
            void openCalendarItem(protyle, blockElement, eventsByID.get(item.dataset.calendarItem).row);
            return;
        }
        const action = target.closest<HTMLElement>("[data-calendar-action]")?.dataset.calendarAction;
        if (action) {
            if (action === "jump") {
                openCalendarJump(state.anchor, state.weekStart, date => {
                    state.anchor = date;
                    state.expandedWeeks.clear();
                    refresh(date);
                });
                return;
            }
            if (action === "today") {
                state.anchor = calendarDay(Date.now());
            } else if (state.mode === "week") {
                state.anchor = addCalendarDays(state.anchor, action === "previous" ? -7 : 7);
            } else {
                const date = new Date(state.anchor);
                date.setDate(1);
                date.setMonth(date.getMonth() + (action === "previous" ? -1 : 1));
                state.anchor = date.getTime();
            }
            state.anchor = Math.max(new Date("0001-01-01T00:00:00").getTime(),
                Math.min(new Date("9999-12-31T00:00:00").getTime(), state.anchor));
            state.expandedWeeks.clear();
            refresh(action === "today" ? state.anchor : undefined);
        }
        const add = target.closest<HTMLElement>("[data-calendar-add]");
        if (add && editable) {
            create(Number(add.dataset.calendarAdd));
        }
        const expand = target.closest<HTMLElement>("[data-calendar-expand]");
        if (expand) {
            state.expandedWeeks.add(Number(expand.dataset.calendarExpand));
            void renderCalendar(blockElement, protyle, data);
        }
        const field = target.closest<HTMLElement>("[data-calendar-create-field]");
        if (field && canEditCalendar(protyle)) {
            addCalendarDateField(protyle, blockElement, data, field.dataset.calendarCreateField as "date" | "created" | "updated");
        }
    });
    root.addEventListener("keydown", event => {
        event.stopPropagation();
        const item = (event.target as HTMLElement).closest<HTMLElement>("[data-calendar-item]");
        if (item && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            if (!toggleCheckbox(event.target as HTMLElement)) {
                void openCalendarItem(protyle, blockElement, eventsByID.get(item.dataset.calendarItem).row);
            }
        }
    });
    root.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const item = (event.target as HTMLElement).closest<HTMLElement>("[data-calendar-item]");
        if (!item) {
            return;
        }
        const entry = eventsByID.get(item.dataset.calendarItem);
        avContextmenu(protyle, item, {x: event.clientX, y: event.clientY}, {customize: menu => {
            menu.addSeparator();
            menu.addItem({icon: "iconOpen", label: window.siyuan.languages.openBy,
                click: () => { void openCalendarItem(protyle, blockElement, entry.row); }});
            if (canEditCalendar(protyle) && dateEditable) {
                const week = item.closest<HTMLElement>("[data-calendar-week]");
                const rect = week.getBoundingClientRect();
                const day = addCalendarDays(Number(week.dataset.calendarWeek),
                    Math.max(0, Math.min(6, Math.floor((event.clientX - rect.left) / (rect.width / 7)))));
                menu.addItem({icon: "iconAdd", label: window.siyuan.languages.calendarNewOnDate,
                    click: () => create(day)});
                const cells = endDateKeyID ? [entry.date, entry.endDate].filter(cell => {
                    const column = view.columns.find(field => field.id === cell?.value?.keyID);
                    return getCalendarDate(cell?.value, column?.dateFormat)?.isNotEmpty;
                }) : [entry.date];
                if (cells.length && cells.every(cell => isCalendarDateEditable(cell?.value))) {
                    menu.addItem({icon: "iconTrashcan", label: window.siyuan.languages.calendarClearDate,
                        click: () => updateCalendarDates(protyle, blockElement, entry.row, cells.map(cell => ({
                            cell, date: {...cell.value.date, isNotEmpty: false,
                                isNotEmpty2: endDateKeyID ? cell.value.date.isNotEmpty2 : false},
                        })))});
                }
            }
        }});
    });
    root.querySelector<HTMLSelectElement>("[data-calendar-mode]").addEventListener("change", event => {
        const modes = setCalendarMode(blockElement, data.viewID, (event.target as HTMLSelectElement).value as "month" | "week");
        if (modes) {
            setStorageVal(Constants.LOCAL_AV_CALENDAR_MODES, modes);
        }
        state.expandedWeeks.clear();
        refresh();
    });
    if (!dateColumn && editable) {
        bindCalendarSettings({protyle, blockElement, data, menuElement: root});
    }
    bindAvSearch({blockElement, query, isSearching, selection, onChange: () => updateSearch(blockElement, protyle)});
    renderAVRichTextElements(blockElement);
    finishAVLocate(blockElement, protyle, data);
    cb?.(data);
};
