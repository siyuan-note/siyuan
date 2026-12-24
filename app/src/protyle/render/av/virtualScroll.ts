import {isTableLikeView} from "./viewType";
import {Constants} from "../../../constants";
import {getRowHTML} from "./row";
import {IAVSelectedCell, reconcileAVSelectedItemIDs, restoreAVCellSelection} from "./selectionState";
import {getGroupTableViewportWindow, getTableBufferRatio, getTablePinIndex, getTableRowBudget, GROUP_TABLE_INITIAL_ROW_BUDGET, hasTableCellBudgetOverflow} from "./groupTableVirtual";
import {renderAVRichTextElements} from "./richText";
import {getBacklinkScrollElement} from "./backlinkScroll";
import {AVTableRowHeights} from "./tableRowHeights";
import {initAVColumnWindow, updateAVColumnWindow} from "./columnWindow";

const BUFFER_RATIO = 1;

interface IBodyState {
    renderedStart: number;
    renderedEnd: number;
    dataOffset: number;
    view: IAVView;
    topSpacerHeight: number;
    pinIndex?: number;
    // 未挂载行的高度估值；表格另外保留逐行实测值，避免长文本扩大整个滚动范围。
    rowHeight?: number;
    rowHeights?: AVTableRowHeights;
    fillSignature?: string;
    // 分组、树形和宽表格使用底部占位保持未渲染行的布局高度。
    reserveBottomSpacer?: boolean;
    // 选中行 ID 快照。trim 会移除/回填行 DOM，而选中高亮（av__row--select）是纯运行时状态、
    // getRowHTML 不携带，故在每次 trim 处理前从现存 DOM 同步，回填后据此恢复。
    selectedRowIds?: Set<string>;
}

const dataStore = new WeakMap<HTMLElement, {
    protyle: IProtyle;
    data: IAV;
    lastScrollTop?: number;
}>();
const blockDataStore = new WeakMap<HTMLElement, IAV>();
const bodyStates = new WeakMap<HTMLElement, IBodyState>();
const trimPending = new WeakSet<HTMLElement>();

// 子项新增按钮独立于数据行，但测量、裁剪和回填时跟随前一行。
const getSubItemsEnd = (row: Element) => {
    const end = row.nextElementSibling;
    return end?.classList.contains("av__sub-items-end") ? end : undefined;
};

const getVirtualRowRect = (row: HTMLElement) => {
    const rect = row.getBoundingClientRect();
    const extra = getSubItemsEnd(row)?.getBoundingClientRect().height || 0;
    return {top: rect.top, bottom: rect.bottom + extra, height: rect.height + extra};
};

const removeVirtualRow = (row: HTMLElement) => {
    getSubItemsEnd(row)?.remove();
    row.remove();
};

const measureTableRows = (bodyEl: HTMLElement, state: IBodyState, reset = false) => {
    const rows = Array.from(bodyEl.querySelectorAll<HTMLElement>(".av__row[data-id]"));
    const heights = rows.map(row => getVirtualRowRect(row).height || row.offsetHeight || 36);
    const sorted = heights.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 36;
    const firstCell = rows[0]?.querySelector?.<HTMLElement>(".av__cell");
    const style = firstCell && typeof getComputedStyle === "function" ? getComputedStyle(firstCell) : undefined;
    const normalHeight = style ? (parseFloat(style.lineHeight) || 26) + (parseFloat(style.paddingTop) || 0) +
        (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderTopWidth) || 0) +
        (parseFloat(style.borderBottomWidth) || 0) + 1 : rows.length > 1 ? median : 36;
    // 未挂载行只使用普通单行高度估值，避免一个高单元格扩大整个分组的占位。
    state.rowHeight = Math.min(median, Math.max(normalHeight, 1));
    if (!state.rowHeights || reset) {
        state.rowHeights = new AVTableRowHeights((state.view as IAVTable).rows.length, state.rowHeight);
        const beforeCount = state.renderedStart - state.dataOffset;
        if (beforeCount > 0 && state.topSpacerHeight > 0) {
            for (let index = 0; index < beforeCount; index++) {
                state.rowHeights.set(index, state.topSpacerHeight / beforeCount);
            }
        }
    }
    state.rowHeights.setEstimate(state.rowHeight);
    rows.forEach((row, index) => state.rowHeights.set(Number(row.dataset.index) - state.dataOffset, heights[index]));
};

// 测量 DOM 变更前后容器 scrollHeight 的差值，用于精确计算 gallery 多列网格中行移除/回填的实际高度（含 gap）
const measureHeightDiff = (el: HTMLElement, mutate: () => void): number => {
    const before = el?.scrollHeight || 0;
    mutate();
    return Math.abs((el?.scrollHeight || 0) - before);
};

const getTopSpacerHeight = (bodyEl: HTMLElement): number => {
    const spacerElement = bodyEl.querySelector(".av__spacer:not(.av__spacer--bottom)") as HTMLElement;
    if (!spacerElement) {
        return 0;
    }
    return parseFloat(spacerElement.style.height) || spacerElement.getBoundingClientRect().height;
};

const syncTableBottomSpacer = (bodyEl: HTMLElement, state: IBodyState, dataEnd: number) => {
    if (!state.reserveBottomSpacer) {
        return;
    }
    const spacerElement = bodyEl.querySelector(".av__spacer--bottom") as HTMLElement;
    const missingRowCount = Math.max(0, dataEnd - state.renderedEnd);
    if (missingRowCount === 0) {
        spacerElement?.remove();
        return;
    }
    const height = state.rowHeights ? state.rowHeights.offset(dataEnd - state.dataOffset + 1) -
        state.rowHeights.offset(state.renderedEnd - state.dataOffset + 1) :
        missingRowCount * Math.max(state.rowHeight || 36, 1);
    if (!spacerElement) {
        const utilElement = bodyEl.querySelector(".av__row--util");
        utilElement?.insertAdjacentHTML("beforebegin",
            `<div class="av__spacer av__spacer--bottom" data-row-count="${missingRowCount}" style="height: ${height}px"></div>`);
        return;
    }
    spacerElement.dataset.rowCount = missingRowCount.toString();
    spacerElement.style.height = height + "px";
};

const syncTableTopSpacer = (bodyEl: HTMLElement, state: IBodyState) => {
    if (!state.rowHeights) {
        return;
    }
    const height = state.rowHeights.offset(state.renderedStart - state.dataOffset);
    if (Math.abs(height - state.topSpacerHeight) < 0.01) {
        return;
    }
    const firstRow = bodyEl.querySelector<HTMLElement>(".av__row[data-id]");
    const block = bodyEl.closest<HTMLElement>(".av");
    const scroller = getBacklinkScrollElement(block) || dataStore.get(block)?.protyle.contentElement;
    const rowTop = firstRow?.getBoundingClientRect().top;
    const bodyRect = bodyEl.getBoundingClientRect();
    const viewport = scroller?.getBoundingClientRect();
    const preserveAnchor = firstRow && viewport && bodyRect.bottom > viewport.top && bodyRect.top < viewport.bottom;
    const spacer = bodyEl.querySelector<HTMLElement>(".av__spacer:not(.av__spacer--bottom)");
    if (height <= 0) {
        spacer?.remove();
    } else if (spacer) {
        spacer.style.height = height + "px";
    } else {
        firstRow?.insertAdjacentHTML("beforebegin", `<div class="av__spacer" style="height:${height}px"></div>`);
    }
    state.topSpacerHeight = height;
    if (preserveAnchor) {
        scroller.scrollTop += firstRow.getBoundingClientRect().top - rowTop;
    }
};

export const invalidateAVTableRowHeights = (blockElement: HTMLElement) => {
    blockElement.querySelectorAll<HTMLElement>(".av__body").forEach(bodyElement => {
        const state = bodyStates.get(bodyElement);
        if (!state?.reserveBottomSpacer) {
            return;
        }
        measureTableRows(bodyElement, state, true);
        syncTableBottomSpacer(bodyElement, state, state.dataOffset + (state.view as IAVTable).rows.length - 1);
    });
};

const queueTableViewportFill = (blockElement: HTMLElement, bodyElement: HTMLElement,
                                state: IBodyState, viewport: DOMRect) => {
    if (!state.reserveBottomSpacer || !blockElement.isConnected) {
        return;
    }
    const rows = bodyElement.querySelectorAll<HTMLElement>(".av__row[data-id]");
    if (!rows.length) {
        return;
    }
    const bodyRect = bodyElement.getBoundingClientRect();
    if (bodyRect.bottom <= viewport.top || bodyRect.top >= viewport.bottom) {
        return;
    }
    const first = rows[0].getBoundingClientRect();
    const last = getVirtualRowRect(rows[rows.length - 1]);
    if (state.renderedStart > state.dataOffset && first.top > viewport.top ||
        state.renderedEnd < state.dataOffset + (state.view as IAVTable).rows.length - 1 && last.bottom < viewport.bottom) {
        const signature = [state.renderedStart, state.renderedEnd, first.top, last.bottom, viewport.top, viewport.bottom]
            .map(value => Math.round(value * 100)).join(":");
        if (signature === state.fillSignature) {
            return;
        }
        state.fillSignature = signature;
        // 新行实测高度可能小于估值，即使用户停止滚动，也继续补齐当前视口。
        trimAVRows(blockElement, viewport);
    } else {
        state.fillSignature = undefined;
    }
};

const rebuildTableWindow = (bodyEl: HTMLElement, state: IBodyState,
                            renderWindow: ReturnType<typeof getGroupTableViewportWindow>) => {
    const endMarker = bodyEl.querySelector(".av__spacer--bottom") || bodyEl.querySelector(".av__row--util");
    if (!renderWindow || !endMarker) {
        return false;
    }
    const rows = (state.view as IAVTable).rows;
    state.pinIndex = getTablePinIndex(state.view as IAVTable);
    let rowsHTML = renderWindow.topSpacerHeight > 0 ?
        `<div class="av__spacer" style="height:${renderWindow.topSpacerHeight}px"></div>` : "";
    for (let i = renderWindow.renderedStart; i <= renderWindow.renderedEnd; i++) {
        rowsHTML += getRowHTML({data: state.view, row: rows[i - state.dataOffset], rowIndex: i,
            pinIndex: state.pinIndex, type: bodyEl.closest<HTMLElement>(".av").dataset.avType as TAVView});
    }
    bodyEl.querySelectorAll(".av__row[data-id], .av__sub-items-end, .av__spacer:not(.av__spacer--bottom)").forEach(row => row.remove());
    endMarker.insertAdjacentHTML("beforebegin", rowsHTML);
    state.renderedStart = renderWindow.renderedStart;
    state.renderedEnd = renderWindow.renderedEnd;
    state.topSpacerHeight = renderWindow.topSpacerHeight;
    syncTableBottomSpacer(bodyEl, state, state.dataOffset + rows.length - 1);
    bodyEl.querySelectorAll<HTMLElement>(".av__row[data-id]").forEach(row => {
        if (state.selectedRowIds?.has(row.dataset.id)) {
            row.classList.add("av__row--select");
            row.querySelector(".av__firstcol use")?.setAttribute("xlink:href", "#iconCheck");
        }
    });
    restoreAVCellSelection(bodyEl.closest(".av"));
    renderAVRichTextElements(bodyEl);
    measureTableRows(bodyEl, state);
    syncTableBottomSpacer(bodyEl, state, state.dataOffset + rows.length - 1);
    return true;
};

// 跨块进入表格时按当前已加载数据定位边界，仅回填边界附近的虚拟窗口。
export const ensureAVTableBoundaryRow = (blockElement: HTMLElement, direction: "up" | "down") => {
    const bodies = Array.from(blockElement.querySelectorAll<HTMLElement>(".av__body")).filter(body =>
        body.closest(".av") === blockElement && body.getClientRects().length > 0 && !body.classList.contains("fn__none"));
    if (direction === "up") {
        bodies.reverse();
    }
    for (const body of bodies) {
        const view = getBodyData(body) as IAVTable;
        if (!view) {
            return;
        }
        if (!view.rows?.length) {
            continue;
        }
        const state = bodyStates.get(body);
        if (state && state.view !== view) {
            return;
        }
        const row = view.rows[direction === "down" ? 0 : view.rows.length - 1];
        const findRow = () => Array.from(body.querySelectorAll<HTMLElement>(".av__row[data-id]"))
            .find(item => item.dataset.id === row.id);
        const existing = findRow();
        if (existing) {
            return existing;
        }
        if (!state || !blockElement.isConnected) {
            return;
        }
        const dataStart = state.dataOffset;
        const dataEnd = dataStart + view.rows.length - 1;
        const rowHeight = Math.max(state.rowHeight || 36, 1);
        const viewportHeight = (getBacklinkScrollElement(blockElement) ||
            dataStore.get(blockElement)?.protyle.contentElement)?.clientHeight || rowHeight;
        const targetIndex = direction === "down" ? 0 : view.rows.length - 1;
        const targetTop = state.rowHeights ? state.rowHeights.offset(targetIndex) : targetIndex * rowHeight;
        if (!rebuildTableWindow(body, state, getGroupTableViewportWindow({
            dataStart, dataEnd, bodyTop: 0, headerHeight: 0, rowHeight,
            viewportTop: targetTop, viewportBottom: targetTop + viewportHeight,
            bufferRatio: blockElement.dataset.avType === "table" && getTableBufferRatio(view) < 1 ?
                getTableBufferRatio(view) : undefined,
            rowHeights: state.rowHeights,
        }))) {
            return;
        }
        return findRow();
    }
};

export const ensureAVTableRow = (blockElement: HTMLElement, rowID: string, groupID: string) => {
    const body = Array.from(blockElement.querySelectorAll<HTMLElement>(".av__body"))
        .find(item => item.closest(".av") === blockElement && (item.dataset.groupId || "") === groupID &&
            !item.classList.contains("fn__none"));
    if (!body || !blockElement.isConnected) return;
    const view = getBodyData(body) as IAVTable;
    const index = view?.rows?.findIndex(row => row.id === rowID) ?? -1;
    if (index < 0) return;
    const findRow = () => Array.from(body.querySelectorAll<HTMLElement>(".av__row[data-id]"))
        .find(row => row.dataset.id === rowID);
    const existing = findRow();
    if (existing) return existing;
    const state = bodyStates.get(body);
    if (!state || state.view !== view) return;
    const rowHeight = Math.max(state.rowHeight || 36, 1);
    const viewportHeight = (getBacklinkScrollElement(blockElement) ||
        dataStore.get(blockElement)?.protyle.contentElement)?.clientHeight || rowHeight;
    const top = state.rowHeights ? state.rowHeights.offset(index) : index * rowHeight;
    if (rebuildTableWindow(body, state, getGroupTableViewportWindow({
        dataStart: state.dataOffset, dataEnd: state.dataOffset + view.rows.length - 1,
        bodyTop: 0, headerHeight: 0, rowHeight, viewportTop: top, viewportBottom: top + viewportHeight,
        bufferRatio: blockElement.dataset.avType === "table" && getTableBufferRatio(view) < 1 ? getTableBufferRatio(view) : undefined,
        rowHeights: state.rowHeights,
    }))) return findRow();
};

const doTrim = (blockElement: HTMLElement, elementRect: DOMRect): void => {
    const localScroller = getBacklinkScrollElement(blockElement);
    if (localScroller) {
        elementRect = localScroller.getBoundingClientRect();
    }
    const viewportHeight = elementRect.bottom - elementRect.top;
    const blockRect = blockElement.getBoundingClientRect();

    // AV 重渲/新增分组/局部更新未走完整 initVirtualScroll 时 dataStore 可能缺失，跳过本次 trim，
    // 等下次 initVirtualScroll 重新登记后再处理，避免解引用 undefined.protyle
    const stored = dataStore.get(blockElement);
    if (!stored) {
        return;
    }
    const protyle = stored.protyle;
    const scrollTop = (localScroller || protyle.contentElement).scrollTop;
    const previousScrollTop = stored.lastScrollTop;
    const isScrollingUp = previousScrollTop !== undefined && previousScrollTop > scrollTop;
    // 每个显示实例独立消费滚动位置，避免同帧中其他数据库先更新方向。
    stored.lastScrollTop = scrollTop;

    if ((blockRect.bottom < elementRect.top && !isScrollingUp) || (blockRect.top > elementRect.bottom && isScrollingUp)) {
        return;
    }

    const type = blockElement.getAttribute("data-av-type") as TAVView;
    const bodies = blockElement.querySelectorAll(".av__body:not(.fn__none)") as NodeListOf<HTMLElement>;
    bodies.forEach((bodyEl: HTMLElement) => {
        const state = bodyStates.get(bodyEl);
        // body 尚未在 initVirtualScroll 中登记（重渲/新增分组/局部更新未走完整流程），
        // WeakMap 查不到则跳过本次 trim，避免解引用 undefined.view
        if (!state) {
            return;
        }
        if (isTableLikeView(type)) {
            state.pinIndex = getTablePinIndex(state.view as IAVTable);
        }
        const bufferRatio = type === "table" ? getTableBufferRatio(state.view as IAVTable) : BUFFER_RATIO;
        const buffer = viewportHeight * bufferRatio;
        const topLimit = elementRect.top - buffer;
        const bottomLimit = elementRect.bottom + buffer;
        const dataRows = isTableLikeView(type) ? (state.view as IAVTable).rows : (state.view as IAVKanban).cards;
        const dataStart = state.dataOffset;
        const dataEnd = dataStart + dataRows.length - 1;
        let currentRows: NodeListOf<HTMLElement>;
        let bottomElement: Element;
        if (isTableLikeView(type)) {
            currentRows = bodyEl.querySelectorAll(".av__row:not(.av__row--header):not(.av__row--footer):not(.av__row--util)") as NodeListOf<HTMLElement>;
            bottomElement = bodyEl.querySelector(".av__spacer--bottom") || bodyEl.querySelector(".av__row--util");
        } else {
            currentRows = bodyEl.querySelectorAll(".av__gallery-item") as NodeListOf<HTMLElement>;
            bottomElement = bodyEl.querySelector(".av__gallery-add");
        }
        if (currentRows.length === 0) {
            return;
        }
        if (isTableLikeView(type) && state.reserveBottomSpacer) {
            measureTableRows(bodyEl, state);
        }
        // 数据行数不超过 trim 有效范围（视口 + 上下 buffer）时不 trim（如看板中较短的分组），
        // 全部渲染即可，避免短列因 trim 导致 spacer 抖动或全部移除后无法回填
        const trimRange = viewportHeight + buffer * 2;
        const coversAllRows = state.renderedStart <= dataStart && state.renderedEnd >= dataEnd;
        const windowedTable = isTableLikeView(type) && state.reserveBottomSpacer;
        if (!windowedTable && coversAllRows && bodyEl.dataset.avLocateWindow !== "true" &&
            dataRows.length <= Math.ceil(trimRange / Math.max(state.rowHeight || currentRows[0].offsetHeight, 1))) {
            // 数据已经完整渲染时无需 trim，清理可能残留的 spacer。
            const spacerEl = bodyEl.querySelector(".av__spacer:not(.av__spacer--bottom)") as HTMLElement;
            if (spacerEl) {
                spacerEl.remove();
                state.topSpacerHeight = 0;
                state.renderedStart = dataStart;
                state.renderedEnd = dataEnd;
                bodyStates.set(bodyEl, state);
            }
            bodyEl.querySelector(".av__spacer--bottom")?.remove();
            return;
        }
        let topElement = currentRows[0];
        // body 在本次 trim 期间被并发重渲（如 avRender）时 currentRows 为过期快照，需跳过
        if (!topElement.isConnected) {
            return;
        }
        try {
            const spacerElement = bodyEl.querySelector(".av__spacer:not(.av__spacer--bottom)") as HTMLElement;
        // 选中高亮是纯 DOM 运行时状态、getRowHTML 不携带。selectedRowIds 由 selectRow 等变更点
        // 维护（见 updateAVRowSelect），trim 回填行后据此恢复，避免虚拟滚动丢失选中态。
        if (!state.selectedRowIds) {
            state.selectedRowIds = new Set();
        }
        // 给回填的行恢复选中态：遍历 body 内现存数据行，命中 selectedRowIds 的补回高亮类与选中图标。
        const restoreSelect = () => {
            if (state.selectedRowIds.size > 0) {
                bodyEl.querySelectorAll(isTableLikeView(type) ? ".av__row[data-id]" : ".av__gallery-item[data-id]").forEach((row: HTMLElement) => {
                    if (state.selectedRowIds.has(row.getAttribute("data-id"))) {
                        row.classList.add(isTableLikeView(type) ? "av__row--select" : "av__gallery-item--select");
                        const use = row.querySelector(".av__firstcol use") as SVGUseElement;
                        if (use) {
                            use.setAttribute("xlink:href", "#iconCheck");
                        }
                    }
                });
            }
            if (isTableLikeView(type)) {
                restoreAVCellSelection(blockElement);
            }
        };
        let firstVisibleIndex: number;
        let lastVisibleIndex: number;
        const toRemoveAbove: HTMLElement[] = [];
        const toRemoveBelow: HTMLElement[] = [];
        const minRetainedRows = windowedTable ? 1 : 10;
        let galleryColumn = isTableLikeView(type) ? 1 : 0;
        // 列表行随窄屏布局改变高度；表格使用稳定行高缓存。
        const rowHeight = blockElement.dataset.avType === "list" ? currentRows[0].offsetHeight :
            state.rowHeight || currentRows[0].offsetHeight;
        state.rowHeight = rowHeight;
        const bodyRect = bodyEl.getBoundingClientRect();
        if (currentRows.length <= minRetainedRows &&
            ((bodyRect.bottom < topLimit && !isScrollingUp) || (bodyRect.top > bottomLimit && isScrollingUp))) {
            return;
        }
        const firstTop = currentRows[0].getBoundingClientRect().top;
        const bottomSpacerElement = bodyEl.querySelector(".av__spacer--bottom") as HTMLElement;
        const firstRowRect = currentRows[0].getBoundingClientRect();
        const lastRowRect = getVirtualRowRect(currentRows[currentRows.length - 1]);
        const viewportTop = Math.max(elementRect.top, blockRect.top);
        const viewportBottom = Math.min(elementRect.bottom, blockRect.bottom);
        const windowOutsideBuffer = lastRowRect.bottom < topLimit || firstRowRect.top > bottomLimit;
        const bodyIntersectsViewport = bodyRect.bottom > viewportTop && bodyRect.top < viewportBottom;
        if (windowedTable && (spacerElement || bottomSpacerElement) && windowOutsideBuffer && bodyIntersectsViewport) {
            // 当前窗口完全离开缓冲区时，按视口在表格中的位置重建附近窗口。
            const headerHeight = type === "list" ? 0 :
                (bodyEl.querySelector(".av__row--header") as HTMLElement)?.offsetHeight || rowHeight;
            rebuildTableWindow(bodyEl, state, getGroupTableViewportWindow({
                dataStart,
                dataEnd,
                bodyTop: bodyRect.top,
                headerHeight,
                viewportTop,
                viewportBottom,
                rowHeight,
                bufferRatio: bufferRatio < 1 ? bufferRatio : undefined,
                rowHeights: state.rowHeights,
            }));
            queueTableViewportFill(blockElement, bodyEl, state, elementRect);
            return;
        }
        // 大跨度跳转（如 Ctrl+Home）后渲染窗口与视口脱钩：spacer 把现存行整体顶出视口，
        // 渐进式 trim 无法回填（firstVisibleIndex 取不到、回填分支依赖连续滚动方向）。
        // 此处用 spacer 下沿（即 renderedStart 行的实际位置）反推视口应显示的起始行，
        // 与 renderedStart 偏差超过一屏时整体重置渲染窗口，不依赖滚动方向与连续性。
        if (!windowedTable && spacerElement && state.renderedStart > 0) {
            const viewportStartTop = Math.max(elementRect.top, blockRect.top);
            const renderedStartTop = spacerElement.getBoundingClientRect().bottom;
            const rowsPerViewport = Math.ceil(viewportHeight / Math.max(rowHeight, 1));
            // renderedStartTop 远在视口下方，说明视口正落在 spacer 空白区，顶部行未渲染
            if (renderedStartTop - viewportStartTop > rowHeight * rowsPerViewport) {
                currentRows.forEach(removeVirtualRow);
                spacerElement.remove();
                const newEnd = Math.min(dataStart + rowsPerViewport - 1, dataEnd);
                let rowsHTML = "";
                const viewType = blockElement.getAttribute("data-av-type") as TAVView;
                for (let i = dataStart; i <= newEnd; i++) {
                    rowsHTML += getRowHTML({
                        data: state.view,
                        row: dataRows[i - dataStart],
                        rowIndex: i,
                        pinIndex: state.pinIndex,
                        type: viewType
                    });
                }
                if (bottomElement && bottomElement.isConnected) {
                    bottomElement.insertAdjacentHTML("beforebegin", rowsHTML);
                }
                restoreSelect();
                state.renderedStart = dataStart;
                state.renderedEnd = newEnd;
                state.topSpacerHeight = 0;
                return;
            }
        }
        let foundFirstVisible = false;
        for (let i = 0; i < currentRows.length; i++) {
            const rect = getVirtualRowRect(currentRows[i]);
            if (rect.top === firstTop) {
                galleryColumn++;
            }
            if ((isTableLikeView(type) ? rect.bottom : rect.top) > topLimit) {
                if (!foundFirstVisible) {
                    foundFirstVisible = true;
                    firstVisibleIndex = parseInt(currentRows[i].getAttribute("data-index"));
                }
            } else {
                if ((!isScrollingUp || windowedTable) && toRemoveAbove.length + minRetainedRows < currentRows.length) {
                    toRemoveAbove.push(currentRows[i]);
                }
            }
            if (rect.bottom < bottomLimit) {
                lastVisibleIndex = parseInt(currentRows[i].getAttribute("data-index"));
            } else {
                if ((isScrollingUp || windowedTable) && (!isTableLikeView(type) || rect.top > bottomLimit) &&
                    toRemoveBelow.length + minRetainedRows < currentRows.length) {
                    toRemoveBelow.push(currentRows[i]);
                }
                // 表格下滚时 top 单调递增，后续行必然都在下方，可提前结束扫描
                if (isTableLikeView(type) && !isScrollingUp && !windowedTable) {
                    break;
                }
            }
            if (i === currentRows.length - 1 && (!isScrollingUp || windowedTable) && rect.bottom < bottomLimit) {
                lastVisibleIndex = Math.min(state.renderedEnd + Math.ceil((bottomLimit - rect.bottom) / rowHeight) * galleryColumn, dataEnd);
            }
        }
        // gallery 多列布局需按视觉行整体移除，不能拆分同一行的卡片，否则 grid 重排导致列跳动。
        // 若最后一个被收集卡片和首个保留卡片在同一视觉行，说明该行被拆分，需将该行从 toRemoveAbove 中移除
        if (type === "gallery" && toRemoveAbove.length > 0 && !isScrollingUp) {
            const lastRemoved = toRemoveAbove[toRemoveAbove.length - 1];
            const firstKept = lastRemoved.nextElementSibling as HTMLElement;
            if (firstKept && firstKept.offsetTop === lastRemoved.offsetTop) {
                const incompleteTop = lastRemoved.offsetTop;
                while (toRemoveAbove.length > 0 &&
                    (toRemoveAbove[toRemoveAbove.length - 1] as HTMLElement).offsetTop === incompleteTop) {
                    toRemoveAbove.pop();
                }
            }
        }
        // 需等待 galleryColumn 计算完成
        if ((isScrollingUp || windowedTable) && firstTop > topLimit) {
            firstVisibleIndex = Math.max(dataStart, state.renderedStart - Math.ceil((firstTop - topLimit) / rowHeight) * galleryColumn);
        }
        if (!isScrollingUp || windowedTable) {
            if (toRemoveAbove.length > 0) {
                // 计算被移除行的总高度并累加到 topSpacerHeight，保持文档总高度不变、视口不跳
                topElement = currentRows[toRemoveAbove.length];
                let removeHeight = 0;
                if (type === "gallery") {
                    // gallery 多列网格：用容器 scrollHeight 差值精确计算（含 gap，避免逐行估算不准）
                    const galleryEl = bodyEl.querySelector(".av__gallery") as HTMLElement;
                    removeHeight = measureHeightDiff(galleryEl, () => {
                        toRemoveAbove.forEach((row) => {
                            row.remove();
                        });
                    });
                } else if (isTableLikeView(type) && topElement) {
                    const removeStartTop = toRemoveAbove[0].getBoundingClientRect().top;
                    const removeEndTop = topElement.getBoundingClientRect().top;
                    removeHeight = removeEndTop - removeStartTop;
                    toRemoveAbove.forEach(removeVirtualRow);
                } else { // kanban
                    // grid 布局中 spacer 与行、行与行之间均有 16px gap，每行都需计入
                    removeHeight = toRemoveAbove.reduce((sum, row) => sum + row.offsetHeight + 16, 0);
                    toRemoveAbove.forEach((row) => {
                        row.remove();
                    });
                }
                state.topSpacerHeight += removeHeight;
                state.renderedStart = state.renderedStart + toRemoveAbove.length;

                if (spacerElement) {
                    spacerElement.style.height = state.topSpacerHeight + "px";
                } else if (state.topSpacerHeight > 0 && topElement.isConnected) {
                    topElement.insertAdjacentHTML("beforebegin", `<div class="av__spacer" style="height:${state.topSpacerHeight}px"></div>`);
                }
            }

        }
        if (isScrollingUp || windowedTable) {
            if (toRemoveBelow.length > 0) {
                toRemoveBelow.forEach(removeVirtualRow);
                state.renderedEnd = state.renderedEnd - toRemoveBelow.length;
            }
        }
        if (!isScrollingUp || windowedTable) {
            if (lastVisibleIndex > state.renderedEnd) {
                // 限制单帧渲染的新行数为一个视口，避免快速下滚时一次性拼出/插入大量 HTML，
                // 超出部分由后续滚动帧补齐
                const rowsPerViewport = Math.ceil(viewportHeight / Math.max(rowHeight, 1));
                const maxRowsPerFrame = rowsPerViewport * (galleryColumn || 1);
                if (lastVisibleIndex > state.renderedEnd + maxRowsPerFrame) {
                    lastVisibleIndex = state.renderedEnd + maxRowsPerFrame;
                }
                let rowsHTML = "";
                const viewType = blockElement.getAttribute("data-av-type") as TAVView;
                for (let i = state.renderedEnd + 1; i <= lastVisibleIndex; i++) {
                    rowsHTML += getRowHTML({
                        data: state.view,
                        row: dataRows[i - dataStart],
                        rowIndex: i,
                        pinIndex: state.pinIndex,
                        type: viewType
                    });
                }
                if (bottomElement && bottomElement.isConnected) {
                    bottomElement.insertAdjacentHTML("beforebegin", rowsHTML);
                }
                restoreSelect();
                state.renderedEnd = lastVisibleIndex;
            }
        }
        if (isScrollingUp || windowedTable) {
            if (typeof firstVisibleIndex === "number" && firstVisibleIndex < state.renderedStart) {
                if (windowedTable) {
                    firstVisibleIndex = Math.max(firstVisibleIndex,
                        state.renderedStart - Math.ceil(viewportHeight / Math.max(rowHeight, 1)));
                }
                let rowsHTML = "";
                const viewType = blockElement.getAttribute("data-av-type") as TAVView;
                for (let i = firstVisibleIndex; i < state.renderedStart; i++) {
                    rowsHTML += getRowHTML({
                        data: state.view,
                        row: dataRows[i - dataStart],
                        rowIndex: i,
                        pinIndex: state.pinIndex,
                        type: viewType
                    });
                }
                if (!topElement.isConnected) {
                    return;
                }
                let renderedHeight = 0;
                if (type === "gallery") {
                    // gallery 多列网格：用容器 scrollHeight 差值精确计算（含 gap，避免逐行估算不准）
                    const galleryEl = bodyEl.querySelector(".av__gallery") as HTMLElement;
                    renderedHeight = measureHeightDiff(galleryEl, () => {
                        topElement.insertAdjacentHTML("beforebegin", rowsHTML);
                    });
                } else {
                    topElement.insertAdjacentHTML("beforebegin", rowsHTML);
                    if (isTableLikeView(type)) {
                        const firstInsertedElement = bodyEl.querySelector(
                            `.av__row[data-index="${firstVisibleIndex}"]`) as HTMLElement;
                        if (firstInsertedElement) {
                            renderedHeight = topElement.getBoundingClientRect().top -
                                firstInsertedElement.getBoundingClientRect().top;
                        }
                    } else { // kanban
                        let newRowElement = topElement.previousElementSibling as HTMLElement;
                        while (newRowElement) {
                            // grid 布局中行与行之间均有 16px gap，每行都需计入
                            renderedHeight += newRowElement.offsetHeight + 16;
                            newRowElement = newRowElement.previousElementSibling as HTMLElement;
                            if (!newRowElement || newRowElement.classList.contains("av__spacer") ||
                                newRowElement.classList.contains("av__row--header")) {
                                break;
                            }
                        }
                    }
                }
                state.renderedStart = firstVisibleIndex;
                if (state.renderedStart === dataStart) {
                    state.topSpacerHeight = 0;
                    spacerElement?.remove();
                } else {
                    state.topSpacerHeight = Math.max(0, state.topSpacerHeight - renderedHeight);
                    if (state.topSpacerHeight === 0) {
                        spacerElement?.remove();
                    } else if (spacerElement) {
                        spacerElement.style.height = state.topSpacerHeight + "px";
                    }
                }
                restoreSelect();
            }
        }
        } finally {
            if (isTableLikeView(type)) {
                if (state.reserveBottomSpacer) {
                    measureTableRows(bodyEl, state);
                }
                syncTableBottomSpacer(bodyEl, state, dataEnd);
                syncTableTopSpacer(bodyEl, state);
                queueTableViewportFill(blockElement, bodyEl, state, elementRect);
            }
            bodyStates.set(bodyEl, state);
            renderAVRichTextElements(bodyEl);
        }
    });
};

// 读取虚拟滚动渲染窗口。insertAttrViewBlockAnimation/insertGalleryItemAnimation 插入的 ghost 占位行
// 没有 data-index，会污染 renderedEnd，需跳过；同时内核按 previousID 决定新行在数据中的位置，
// 需据此扩展渲染窗口让新行立即可见，否则虚拟滚动下新行会落在窗口外不渲染。
export const getBodyVirtualData = (bodyEl: HTMLElement, endSelector: string, firstRowIndex: number): IAVVirtualData => {
    // 末尾标记前可能存在连续 ghost 行，向前回溯找到真实末行
    // 末尾标记（.av__row--util / .av__gallery-add）缺失时（重渲竞态）直接回退到 firstRowIndex，
    // 避免解引用 null.previousElementSibling
    const endMarker = bodyEl.querySelector(endSelector);
    let lastRow = endMarker ? endMarker.previousElementSibling as HTMLElement : null;
    while (lastRow && !lastRow.getAttribute("data-index")) {
        lastRow = lastRow.previousElementSibling as HTMLElement;
    }
    let renderedStart = firstRowIndex;
    let renderedEnd = parseInt(lastRow?.getAttribute("data-index") || "");
    const ghostElements = bodyEl.querySelectorAll('[data-type="ghost"]');
    if (ghostElements.length > 0) {
        // 连续 ghost 行紧跟同一 previousElement，取首个 ghost 前最近的非 ghost 元素确定新行插入点
        let prev = (ghostElements[0] as HTMLElement).previousElementSibling as HTMLElement;
        while (prev && prev.getAttribute("data-type") === "ghost") {
            prev = prev.previousElementSibling as HTMLElement;
        }
        const prevIndex = prev?.getAttribute("data-index");
        if (prevIndex) {
            renderedEnd = Math.max(renderedEnd, parseInt(prevIndex) + ghostElements.length);
        } else {
            // previousElement 为表头（previousID 为空），新行插在数据最前面
            renderedStart = 0;
            renderedEnd = Math.max(renderedEnd, ghostElements.length - 1);
        }
    }
    return {
        renderedStart,
        renderedEnd,
        topSpacerHeight: getTopSpacerHeight(bodyEl),
    };
};

const getBodyData = (bodyEl: HTMLElement) => {
    const avEl = bodyEl.closest(".av") as HTMLElement;
    if (!avEl) return null;
    const stored = dataStore.get(avEl);
    const data = blockDataStore.get(avEl) || stored?.data;
    if (!data) return null;

    const groupId = bodyEl.dataset.groupId;
    return groupId ? data.view.groups.find((g: IAVView) => g.id === groupId) : data.view;
};

// 对外暴露 body 数据源，供虚拟滚动状态下写入/粘贴未渲染行时生成占位行 HTML
export const getAvBodyData = (bodyEl: HTMLElement): IAVView | null => {
    return getBodyData(bodyEl);
};

export const getAVPreviousItemID = (bodyElement: HTMLElement | false | null, itemID: string) => {
    const view = bodyElement ? getBodyData(bodyElement) : null;
    const items: Array<IAVRow | IAVGalleryItem> = view ?
        ((view as IAVTable).rows || (view as IAVGallery).cards || []) : [];
    const index = items.findIndex(item => item.id === itemID);
    if (index >= 0) {
        return index > 0 ? items[index - 1].id : "";
    }
    let previousElement = bodyElement ? bodyElement.querySelector<HTMLElement>(
        `.av__row[data-id="${itemID}"], .av__gallery-item[data-id="${itemID}"]`)?.previousElementSibling as HTMLElement : null;
    while (previousElement && !previousElement.dataset.id) {
        previousElement = previousElement.previousElementSibling as HTMLElement;
    }
    return previousElement?.dataset.id || "";
};

export const ensureAVTableAdjacentRow = (rowElement: HTMLElement, direction: "previous" | "next") => {
    const bodyElement = rowElement.closest<HTMLElement>(".av__body");
    if (!bodyElement) {
        return;
    }
    const end = getSubItemsEnd(rowElement) || rowElement;
    let adjacentElement = direction === "previous" ? rowElement.previousElementSibling : end.nextElementSibling;
    if (direction === "previous" && adjacentElement?.classList.contains("av__sub-items-end")) {
        adjacentElement = adjacentElement.previousElementSibling;
    }
    if (adjacentElement?.matches(".av__row[data-id]")) {
        return adjacentElement as HTMLElement;
    }
    const state = bodyStates.get(bodyElement);
    const currentIndex = parseInt(rowElement.dataset.index);
    if (!state || isNaN(currentIndex)) {
        return;
    }
    const dataRows = (state.view as IAVTable).rows;
    const targetIndex = currentIndex + (direction === "previous" ? -1 : 1);
    const dataEnd = state.dataOffset + dataRows.length - 1;
    if (targetIndex < state.dataOffset || targetIndex > dataEnd) {
        return;
    }
    const row = dataRows[targetIndex - state.dataOffset];
    state.pinIndex = getTablePinIndex(state.view as IAVTable);
    const anchor = direction === "previous" ? rowElement : end;
    anchor.insertAdjacentHTML(direction === "previous" ? "beforebegin" : "afterend", getRowHTML({
        data: state.view,
        row,
        rowIndex: targetIndex,
        pinIndex: state.pinIndex,
        type: bodyElement.closest<HTMLElement>(".av").dataset.avType as TAVView,
    }));
    if (direction === "previous") {
        state.renderedStart = targetIndex;
        const topSpacer = bodyElement.querySelector(".av__spacer:not(.av__spacer--bottom)") as HTMLElement;
        const inserted = bodyElement.querySelector<HTMLElement>(`.av__row[data-index="${targetIndex}"]`);
        const height = (inserted && getVirtualRowRect(inserted).height) || state.rowHeight || 36;
        state.rowHeights?.set(targetIndex - state.dataOffset, height);
        state.topSpacerHeight = Math.max(0, state.topSpacerHeight - height);
        if (state.topSpacerHeight === 0) {
            topSpacer?.remove();
        } else if (topSpacer) {
            topSpacer.style.height = state.topSpacerHeight + "px";
        }
    } else {
        state.renderedEnd = targetIndex;
        syncTableBottomSpacer(bodyElement, state, dataEnd);
    }
    bodyStates.set(bodyElement, state);
    syncTableTopSpacer(bodyElement, state);
    const newRowElement = bodyElement.querySelector<HTMLElement>(`.av__row[data-index="${targetIndex}"]`);
    if (newRowElement) {
        renderAVRichTextElements(newRowElement);
    }
    if (newRowElement && state.selectedRowIds?.has(row.id)) {
        newRowElement.classList.add("av__row--select");
        newRowElement.querySelector(".av__firstcol use")?.setAttribute("xlink:href", "#iconCheck");
    }
    const blockElement = bodyElement.closest<HTMLElement>(".av");
    if (blockElement) {
        restoreAVCellSelection(blockElement);
    }
    return newRowElement;
};

// 同步选中行 ID 到虚拟滚动状态。选中高亮是纯 DOM 运行时状态，trim 会移除/回填行 DOM，
// 若不在变更点维护一份 ID 快照，被 trim 掉的选中行回填后将永久丢失选中态。
// selectRow 等所有变更选中态的入口在改完 DOM 后需调用：selected=true 记入、false 移除。
export const updateAVRowSelect = (bodyEl: HTMLElement, rowId: string, selected: boolean): void => {
    const state = bodyStates.get(bodyEl);
    if (!state) {
        return;
    }
    if (!state.selectedRowIds) {
        state.selectedRowIds = new Set();
    }
    if (selected) {
        state.selectedRowIds.add(rowId);
    } else {
        state.selectedRowIds.delete(rowId);
    }
};

// 全量重置某 body 的选中行 ID 快照（全选/全不选/avRender 重渲后调用）。
export const resetAVRowSelect = (bodyEl: HTMLElement, rowIds: string[]): void => {
    const state = bodyStates.get(bodyEl);
    if (!state) {
        return;
    }
    state.selectedRowIds = new Set(rowIds);
};

// 返回某 body 的选中统计，供虚拟滚动场景下 updateHeader 显示真实计数。
// 虚拟滚动时 DOM 内只有渲染窗口的行，直接查 DOM 会低估选中数；此处改用 selectedRowIds 快照与
// 已加载分页行总数（state.view.rows）计算。非虚拟滚动（无 state）时返回 null 表示回退到 DOM 计数。
export const getAVSelectStat = (bodyEl: HTMLElement): { selectCount: number, loadedCount: number } | null => {
    const state = bodyStates.get(bodyEl);
    if (!state || !state.selectedRowIds) {
        return null;
    }
    const dataRows = state.view ? ((state.view as IAVTable).rows || (state.view as IAVKanban).cards || []) : [];
    return {
        selectCount: state.selectedRowIds.size,
        loadedCount: dataRows.length,
    };
};

export const getAVSelectedItems = (blockElement: HTMLElement): { itemID: string, isDetached: boolean }[] => {
    const selectedItems = new Map<string, boolean>();
    blockElement.querySelectorAll(".av__body").forEach((bodyElement: HTMLElement) => {
        const state = bodyStates.get(bodyElement);
        if (state?.selectedRowIds) {
            const rows = (state.view as IAVTable).rows;
            const cards = (state.view as IAVGallery).cards;
            const items = new Map<string, IAVRow | IAVGalleryItem>();
            rows?.forEach(row => items.set(row.id, row));
            cards?.forEach(card => items.set(card.id, card));
            const renderedItems = new Map<string, HTMLElement>();
            bodyElement.querySelectorAll<HTMLElement>(".av__row[data-id], .av__gallery-item[data-id]").forEach(item => {
                renderedItems.set(item.dataset.id, item);
            });
            state.selectedRowIds.forEach(itemID => {
                const item = items.get(itemID);
                let values: IAVCell[];
                if (item && "cells" in item) {
                    values = item.cells;
                } else if (item) {
                    values = (item as IAVGalleryItem).values;
                }
                const blockValue = values?.find(cell => cell.value?.type === "block")?.value;
                if (blockValue) {
                    selectedItems.set(itemID, blockValue.isDetached === true);
                } else {
                    const itemElement = renderedItems.get(itemID);
                    const blockCell = itemElement?.querySelector('.av__cell[data-dtype="block"]') as HTMLElement;
                    selectedItems.set(itemID, blockCell?.dataset.detached === "true");
                }
            });
            return;
        }
        bodyElement.querySelectorAll(".av__row--select:not(.av__row--header), .av__gallery-item--select").forEach((item: HTMLElement) => {
            const itemID = item.dataset.id;
            const blockCell = item.querySelector('.av__cell[data-dtype="block"]') as HTMLElement;
            const primaryCell = getAVPrimaryCell(blockElement, itemID);
            if (itemID && (blockCell || primaryCell)) {
                selectedItems.set(itemID, blockCell ?
                    blockCell.dataset.detached === "true" : primaryCell.value?.isDetached === true);
            }
        });
    });
    return Array.from(selectedItems, ([itemID, isDetached]) => ({itemID, isDetached}));
};

export const getAVData = (blockElement: HTMLElement) => {
    return blockDataStore.get(blockElement);
};

export interface IAVItemInfo {
    itemID: string;
    groupID: string;
    previousID: string;
    item: IAVRow | IAVGalleryItem;
    primaryCell?: IAVCell;
}

export interface IAVItemPoint {
    itemID: string;
    groupID: string;
}

const getAVItemPointKey = (item: IAVItemPoint) => `${item.groupID}:${item.itemID}`;

export const getAVSelectedItemPoints = (blockElement: HTMLElement): IAVItemPoint[] => {
    const points: IAVItemPoint[] = [];
    blockElement.querySelectorAll<HTMLElement>(".av__body").forEach(bodyElement => {
        if (bodyElement.closest(".av") !== blockElement) {
            return;
        }
        const groupID = bodyElement.dataset.groupId || "";
        const state = bodyStates.get(bodyElement);
        if (state?.selectedRowIds) {
            state.selectedRowIds.forEach(itemID => points.push({itemID, groupID}));
            return;
        }
        bodyElement.querySelectorAll<HTMLElement>(
            ".av__row--select:not(.av__row--header), .av__gallery-item--select").forEach(item => {
            if (item.dataset.id) {
                points.push({itemID: item.dataset.id, groupID});
            }
        });
    });
    return points;
};

export const getAVLoadedItemInfos = (blockElement: HTMLElement, visibleOnly = false): IAVItemInfo[] => {
    const data = blockDataStore.get(blockElement);
    if (!data) {
        return [];
    }
    const infos: IAVItemInfo[] = [];
    const collect = (view: IAVView, groupID = "") => {
        if (view.groups?.length > 0) {
            view.groups.forEach(group => {
                if (visibleOnly) {
                    const bodyElement = blockElement.querySelector<HTMLElement>(
                        `.av__body[data-group-id="${group.id}"]`);
                    if (!bodyElement || bodyElement.classList.contains("fn__none")) {
                        return;
                    }
                } else if (group.groupHidden !== 0) {
                    return;
                }
                collect(group, group.id);
            });
            return;
        }
        const items: Array<IAVRow | IAVGalleryItem> =
            (view as IAVTable).rows || (view as IAVGallery).cards || [];
        items.forEach((item, index) => {
            const cells = "cells" in item ? item.cells : item.values;
            infos.push({
                itemID: item.id,
                groupID,
                previousID: items[index - 1]?.id || "",
                item,
                primaryCell: cells.find(cell =>
                    cell.valueType === "block" || cell.value?.type === "block"),
            });
        });
    };
    collect(data.view);
    return infos;
};

export const getAVSelectedItemInfos = (blockElement: HTMLElement) => {
    const selectedKeys = new Set(getAVSelectedItemPoints(blockElement).map(getAVItemPointKey));
    const selectedIDs = new Set<string>();
    return getAVLoadedItemInfos(blockElement).filter(item => {
        if (!selectedKeys.has(getAVItemPointKey(item)) || selectedIDs.has(item.itemID)) {
            return false;
        }
        selectedIDs.add(item.itemID);
        return true;
    });
};

export const getAVPrimaryCell = (blockElement: HTMLElement, itemID: string) => {
    return getAVLoadedItemInfos(blockElement).find(item => item.itemID === itemID)?.primaryCell;
};

export const setAVData = (blockElement: HTMLElement, data: IAV) => {
    blockDataStore.set(blockElement, data);
};

export const getAVSelectedItemIDs = (blockElement: HTMLElement) => {
    const selectedIDs = new Set(getAVSelectedItemPoints(blockElement).map(item => item.itemID));
    const data = blockDataStore.get(blockElement);
    if (!data) {
        return Array.from(selectedIDs);
    }

    const orderedIDs: string[] = [];
    const collectIDs = (view: IAVView) => {
        if (view.groups?.length > 0) {
            view.groups.forEach(collectIDs);
            return;
        }
        const items = (view as IAVTable).rows || (view as IAVGallery).cards || [];
        items.forEach((item: IAVRow | IAVGalleryItem) => {
            if (selectedIDs.delete(item.id)) {
                orderedIDs.push(item.id);
            }
        });
    };
    collectIDs(data.view);
    return orderedIDs;
};

export const getAVSelectedTableCells = (blockElement: HTMLElement): IAVSelectedCell[] => {
    if (!isTableLikeView(blockElement.dataset.avType)) {
        return [];
    }
    const selectedKeys = new Set(getAVSelectedItemPoints(blockElement).map(getAVItemPointKey));
    const selectedIDs = new Set<string>();
    const cells: IAVSelectedCell[] = [];
    const data = blockDataStore.get(blockElement);
    const findView = (view: IAVView, groupID: string): IAVView | undefined => {
        if ((!groupID && !view.groups?.length) || view.id === groupID) {
            return view;
        }
        for (const group of view.groups || []) {
            const result = findView(group, groupID);
            if (result) {
                return result;
            }
        }
    };
    getAVLoadedItemInfos(blockElement).forEach(info => {
        if (!selectedKeys.has(getAVItemPointKey(info)) || selectedIDs.has(info.itemID) ||
            !("cells" in info.item)) {
            return;
        }
        selectedIDs.add(info.itemID);
        const table = data ? findView(data.view, info.groupID) as IAVTable : undefined;
        const rowIndex = table?.rows?.findIndex(row => row.id === info.itemID);
        if (typeof rowIndex !== "number" || rowIndex < 0) {
            return;
        }
        const visibleColumns = table?.columns?.filter(column => !column.hidden) || [];
        const sourceColIndexes = new Map(table.columns.map((column, index) => [column.id, index]));
        const row = info.item as IAVRow;
        visibleColumns.forEach((column, colIndex) => {
            const sourceColIndex = sourceColIndexes.get(column.id);
            if (typeof sourceColIndex !== "number") {
                return;
            }
            const cell = row.cells[sourceColIndex];
            if (cell) {
                cells.push({
                    groupID: info.groupID,
                    rowID: info.itemID,
                    colID: column.id,
                    rowIndex,
                    colIndex,
                    cell,
                    column,
                });
            }
        });
    });
    return cells;
};

export const trimAVRows = (blockElement: HTMLElement, elementRect: DOMRect): void => {
    if (blockElement.getAttribute(Constants.ATTRIBUTE_V_SCROLL) !== "true" || trimPending.has(blockElement)) {
        return;
    }
    trimPending.add(blockElement);
    requestAnimationFrame(() => {
        trimPending.delete(blockElement);
        doTrim(blockElement, elementRect);
        updateAVColumnWindow(blockElement);
    });
};

// 同步执行 doTrim（不另起 rAF），供已处于 rAF 回调中的调用方使用，例如 scroll 事件中
// 与 stickyRow 合并到同一 rAF。调用方负责保证不在同一帧重复调用（外部已有 avScrollPending 去重）。
export const trimAVRowsSync = (blockElement: HTMLElement, elementRect: DOMRect): void => {
    if (blockElement.getAttribute(Constants.ATTRIBUTE_V_SCROLL) !== "true") {
        return;
    }
    doTrim(blockElement, elementRect);
    updateAVColumnWindow(blockElement);
};

export const initVirtualScroll = (options: {
    protyle: IProtyle,
    blockElement: HTMLElement,
    data: IAV,
    selectedItemPoints?: IAVItemPoint[],
}): void => {
    setAVData(options.blockElement, options.data);
    const initColumns = () => initAVColumnWindow(options.blockElement, {
        enabled: options.data.viewType === "table" && hasTableCellBudgetOverflow(options.data.view as IAVTable),
        onRowHeight: (row, height) => {
            const body = row.closest<HTMLElement>(".av__body");
            const state = body && bodyStates.get(body);
            state?.rowHeights?.set(Number(row.dataset.index) - state.dataOffset, height);
        },
    });
    const virtualized = options.blockElement.getAttribute(Constants.ATTRIBUTE_V_SCROLL) === "true";
    const needsGroupedTableState = isTableLikeView(options.data.viewType) && options.data.view.groups?.length > 0;
    if (virtualized) {
        dataStore.set(options.blockElement, {
            protyle: options.protyle,
            data: options.data,
            lastScrollTop: (getBacklinkScrollElement(options.blockElement) || options.protyle.contentElement).scrollTop,
        });
    } else {
        dataStore.delete(options.blockElement);
    }
    if (!virtualized && !needsGroupedTableState) {
        initColumns();
        return;
    }

    options.blockElement.querySelectorAll(".av__body").forEach((item: HTMLElement) => {
        const dataOffset = item.dataset.avLocateWindow === "true" ? options.data.target?.offset || 0 : 0;
        const view = getBodyData(item);
        if (!view) {
            return;
        }
        // 从现存 DOM 初始化选中行 ID 快照，重渲后保留选中态
        const selectedRowCandidates = new Set<string>();
        item.querySelectorAll(isTableLikeView(options.data.viewType) ? ".av__row--select" : ".av__gallery-item--select").forEach((row: HTMLElement) => {
            const id = row.getAttribute("data-id");
            if (id) {
                selectedRowCandidates.add(id);
            }
        });
        options.selectedItemPoints?.forEach(point => {
            if (point.groupID === (item.dataset.groupId || "")) {
                selectedRowCandidates.add(point.itemID);
            }
        });
        const viewItems: Array<IAVRow | IAVGalleryItem> =
            (view as IAVTable).rows || (view as IAVGallery).cards || [];
        const selectedRowIds = reconcileAVSelectedItemIDs(
            viewItems.map(viewItem => viewItem.id), selectedRowCandidates);
        item.querySelectorAll<HTMLElement>(".av__row[data-id], .av__gallery-item[data-id]").forEach(row => {
            if (!selectedRowIds.has(row.dataset.id)) {
                return;
            }
            if (isTableLikeView(options.data.viewType)) {
                row.classList.add("av__row--select");
                row.querySelector(".av__firstcol use")?.setAttribute("xlink:href", "#iconCheck");
            } else {
                row.classList.add("av__gallery-item--select");
            }
        });
        if (isTableLikeView(options.data.viewType)) {
            const firstRow = item.querySelector(".av__row[data-id]") as HTMLElement;
            let lastRow = item.querySelector(".av__row--util")?.previousElementSibling as HTMLElement;
            while (lastRow && !lastRow.dataset.index) {
                lastRow = lastRow.previousElementSibling as HTMLElement;
            }
            if (!firstRow || !lastRow) {
                if (needsGroupedTableState) {
                    bodyStates.set(item, {
                        renderedStart: dataOffset,
                        renderedEnd: dataOffset - 1,
                        dataOffset,
                        view,
                        topSpacerHeight: 0,
                        rowHeight: 36,
                        reserveBottomSpacer: true,
                        selectedRowIds,
                    });
                }
                return;
            }
            const state: IBodyState = {
                renderedStart: parseInt(firstRow.dataset.index),
                pinIndex: parseInt(item.querySelector(".av__row--header > .block__icons")?.getAttribute("data-pinindex")),
                renderedEnd: parseInt(lastRow.dataset.index),
                dataOffset,
                view,
                topSpacerHeight: getTopSpacerHeight(item),
                rowHeight: firstRow.offsetHeight || 36,
                reserveBottomSpacer: options.data.view.groups?.length > 0 || !!(view as IAVTable).nested ||
                    options.data.viewType === "table" && getTableRowBudget(view as IAVTable) < GROUP_TABLE_INITIAL_ROW_BUDGET,
                selectedRowIds,
            };
            bodyStates.set(item, state);
            if (state.reserveBottomSpacer) {
                measureTableRows(item, state);
            }
            syncTableBottomSpacer(item, state, dataOffset + (view as IAVTable).rows.length - 1);
        } else {
            const firstItem = item.querySelector(".av__gallery-item") as HTMLElement;
            let lastItem = item.querySelector(".av__gallery-add")?.previousElementSibling as HTMLElement;
            while (lastItem && !lastItem.dataset.index) {
                lastItem = lastItem.previousElementSibling as HTMLElement;
            }
            if (!firstItem || !lastItem) {
                return;
            }
            bodyStates.set(item, {
                renderedStart: parseInt(firstItem.dataset.index),
                renderedEnd: parseInt(lastItem.dataset.index),
                dataOffset,
                view,
                topSpacerHeight: getTopSpacerHeight(item),
                selectedRowIds,
            });
        }
    });
    initColumns();
    if (virtualized) {
        trimAVRows(options.blockElement, options.protyle.contentElement.getBoundingClientRect());
    }
};
