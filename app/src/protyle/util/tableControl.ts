import {Constants} from "../../constants";
import {toggleMenu} from "../../menus/menuToggle";
import {MenuItem} from "../../menus/Menu";
import {getTableGridRect, TableGridCache} from "./tableGridCache";
import {getVirtualTableGrid, restoreTableVirtualizationDOM, setTableVirtualSelection, TABLE_VIRTUAL_ID, TABLE_VIRTUAL_ROWS} from "./tableVirtualizationDOM";
import {clearTableCellContent, getTableCellPlainText, mergeTableCellContents} from "./tableCellRich";
import {renderTableCellRichElements} from "../render/tableCellRich";
import {updateTransaction} from "../wysiwyg/transaction";
import {copyPlainText, encodeBase64, isMac, readClipboard, writeClipboardData} from "./compatibility";
import {removeZWJ} from "./normalizeText";
import {paste} from "./paste";
import {getEditorRange, getUndoFocusContext} from "./selection";
import {focusByRange} from "./selectionOffsets";
import {matchHotKey} from "./hotKey";
import {
    buildTableGrid,
    deleteTableColumns,
    deleteTableRows,
    getTableCellSelectionIndexes,
    getTableClipboardBlockDOM,
    getTableRangeHTML,
    isTableHeaderEnabled,
    ITableCellInfo,
    ITableGrid,
    normalizeTableSections,
    replaceTableCellTag,
    splitTableCell,
    toggleTableHeader,
} from "./table";
import {
    constrainTableResizeCount,
    getTableAddControlAxis,
    getTableAddColumnEdge,
    getTableResizeControlCenter,
    getTableResizeCount,
    isTableCellContentEmpty,
    TABLE_ADD_CONTROL_GAP,
    TABLE_ADD_CONTROL_THICKNESS,
    TABLE_TOUCH_ADD_CONTROL_THICKNESS,
} from "./tableResize";
import {applyTableCellStyleHotkey, getTableCellTextStyleMenus} from "../toolbar/tableCell";
import {getTableCellsInRectangle, getTableDragEdge} from "./tableSelection";
import {
    getDistributedTableColumnWidth,
    isDefaultTableColumnWidth,
    TABLE_DEFAULT_COLUMN_WIDTH,
} from "./tableColumnWidth";
import {
    getInlineStyleByID,
    getInlineStyleIDFromValue,
    getInlineStylePropertyValue,
    getInlineStylesCache,
    getVisibleOrderedStyleKeys,
    isBuiltinOrderKey,
} from "../toolbar/inlineStyle";
import {escapeAttr} from "../../util/escape";
import {getTextWithoutSemanticMarkers} from "./inlineElementMarker";
import {isMobile} from "../../util/functions";
import {TableTouchControl, type ITableTouchState} from "./tableTouch";
import {finishTableCellEditing} from "./tableCellRichContext";
import {buildBlockDOMClipboardRichData} from "./blockDOMClipboard";
import {showMessage} from "../../dialog/message";
import {getTableRowBoundary, getTableRowOpeningHTML, startTableRowResize} from "./tableRowHeight";
import {applyTableHeight, createTableHeightMenu, startTableHeightResize} from "./tableHeight";

type TableSelectionMode = "row" | "column" | "cell";
type TableAddControlType = "add-row" | "add-column" | "add-both";
type TableControlType = TableSelectionMode | TableAddControlType;

interface ITableSelection {
    node: HTMLElement;
    table: HTMLTableElement;
    mode: TableSelectionMode;
    indexes: Set<number>;
    cells: Set<HTMLTableCellElement>;
    anchor: number | HTMLTableCellElement;
    activeCell: HTMLTableCellElement;
}

interface IDragState {
    mode: "row" | "column";
    startX: number;
    startY: number;
    target: number;
    dragging: boolean;
    handleCenter: number;
    handleSize: number;
    cellInfos: Map<HTMLTableCellElement, ITableCellInfo>;
}

interface IResizeState {
    mode: "row" | "column" | "both";
    node: HTMLElement;
    table: HTMLTableElement;
    tableHTML: string;
    oldHTML: string;
    pointerId: number;
    startX: number;
    startY: number;
    pointerX: number;
    pointerY: number;
    startRows: number;
    startColumns: number;
    targetRows: number;
    targetColumns: number;
    minRows: number;
    minColumns: number;
    invalidRowCounts: Set<number>;
    invalidColumnCounts: Set<number>;
    rowSizes: number[];
    columnSizes: number[];
    addedRowSize: number;
    addedColumnSize: number;
    dragging: boolean;
    cleanup?: () => void;
}

interface ITableControlRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

interface ITableEdgeHover {
    cell: HTMLTableCellElement;
    type: TableAddControlType;
    distance: number;
}

interface ITableDimensionBoundary {
    table: HTMLTableElement;
    row?: HTMLTableRowElement;
    column?: number;
    tableHeight?: boolean;
}

const scrollableTableSelector = '[data-type="NodeTable"][custom-pinthead="true"], ' +
    `[data-type="NodeTable"][${Constants.CUSTOM_SY_TABLE_HEIGHT}]`;

const getCell = (target: EventTarget | Node) => {
    const element = target instanceof Element ? target : (target as Node)?.parentElement;
    const cell = element?.closest?.("th, td") as HTMLTableCellElement;
    const editor = element?.closest?.(".table__cell-editor");
    return cell && !cell.closest(`.mindmap-view__preview-block, tr[${TABLE_VIRTUAL_ROWS}]`) &&
        (element.closest(".protyle-wysiwyg") === cell.closest(".protyle-wysiwyg") ||
        editor?.parentElement === cell) ? cell : undefined;
};

const getTableNode = (cell: HTMLTableCellElement) => {
    if (cell?.closest(".protyle-custom, .mindmap-view__preview-block")) {
        return;
    }
    return cell?.closest<HTMLElement>('[data-type="NodeTable"]');
};

const isTableFitWidth = (node: Element) => node?.getAttribute(Constants.CUSTOM_SY_TABLE_FIT_WIDTH) === "true";

const isPrimaryModifier = (event: MouseEvent | KeyboardEvent) => isMac() ? event.metaKey : event.ctrlKey;

// 编辑菜单中的插入数量时保留表格选区，但按键和剪贴板事件应交给输入框处理。
const isMenuInput = (target: EventTarget) => target instanceof HTMLElement &&
    document.getElementById("commonMenu")?.contains(target) &&
    (target.matches("input, textarea, select") || target.isContentEditable);

const getRangeIndexes = (start: number, end: number) => {
    const indexes: number[] = [];
    for (let index = Math.min(start, end); index <= Math.max(start, end); index++) {
        indexes.push(index);
    }
    return indexes;
};

const getIndexGroups = (indexes: Set<number>) => {
    const sorted = Array.from(indexes).sort((a, b) => a - b);
    const groups: {start: number; end: number}[] = [];
    sorted.forEach(index => {
        const group = groups[groups.length - 1];
        if (group && group.end + 1 === index) {
            group.end = index;
        } else {
            groups.push({start: index, end: index});
        }
    });
    return groups;
};

const intersectRects = (...rects: ITableControlRect[]) => {
    const left = Math.max(...rects.map(rect => rect.left));
    const top = Math.max(...rects.map(rect => rect.top));
    const right = Math.min(...rects.map(rect => rect.right));
    const bottom = Math.min(...rects.map(rect => rect.bottom));
    return {
        left,
        top,
        right,
        bottom,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
    };
};

const getTableHorizontalScrollbarTop = (scroller: HTMLElement) => {
    if (scroller.scrollWidth <= scroller.clientWidth) {
        return;
    }
    const {clientTop, clientHeight, offsetHeight} = scroller;
    const clientBottom = clientTop + clientHeight;
    if (offsetHeight - clientBottom <= parseFloat(getComputedStyle(scroller).borderBottomWidth)) {
        return;
    }
    const rect = scroller.getBoundingClientRect();
    return rect.top + clientBottom * rect.height / offsetHeight;
};

export const getCommonTableCellStyle = (cells: HTMLTableCellElement[], property: string) => {
    if (cells.length === 0) {
        return undefined;
    }
    const getValue = (cell: HTMLTableCellElement) => cell.style.getPropertyValue(property) ||
        (property === "text-align" ? cell.getAttribute("align") || "" : "");
    const value = getValue(cells[0]);
    return cells.every(cell => getValue(cell) === value) ? value : undefined;
};

export const setTableCellStyle = (protyle: IProtyle, node: HTMLElement, cells: HTMLTableCellElement[],
                                  property: string, value: string) => {
    const oldHTML = node.outerHTML;
    cells.forEach(cell => {
        if (property === "text-align") {
            cell.removeAttribute("align");
        }
        if (value) {
            cell.style.setProperty(property, value);
        } else {
            cell.style.removeProperty(property);
            if (!cell.getAttribute("style")) {
                cell.removeAttribute("style");
            }
        }
    });
    updateTransaction(protyle, node, oldHTML);
};

export const getTableCellBackgroundMenus = (cells: HTMLTableCellElement[],
                                             onChange: (color: string) => void): IMenu[] => {
    const backgroundColor = getCommonTableCellStyle(cells, "background-color");
    const data = getInlineStylesCache();
    const backgroundStyleID = getInlineStyleIDFromValue(backgroundColor);
    const colors = [{color: "", name: window.siyuan.languages.default, id: ""},
        ...getVisibleOrderedStyleKeys("backgroundColor", data).map(key => {
            if (isBuiltinOrderKey("backgroundColor", key)) {
                return {color: `var(--b3-font-background${key})`, name: "", id: ""};
            }
            const style = getInlineStyleByID(key, data);
            return {color: getInlineStylePropertyValue(style, "backgroundColor"), name: style.name, id: style.id};
        })];
    const colorHTML = colors.map(({color, name, id}) => {
        const currentClass = backgroundColor === color || (id && backgroundStyleID === id) ?
            " color__square--current" : "";
        const labelClass = name ? " ariaLabel" : "";
        const attributes = (color ? ` style="background-color:${escapeAttr(color)}"` : "") +
            (name ? ` aria-label="${escapeAttr(name)}" data-position="3south"` : "");
        return `<button type="button" data-color="${escapeAttr(color)}" class="color__square${currentClass}${labelClass}"${attributes}></button>`;
    }).join("");
    return [{
        type: "empty",
        label: `<div class="fn__flex fn__flex-wrap" style="width: 238px">${colorHTML}</div>`,
        bind: element => {
            element.classList.add("b3-menu__custom");
            element.addEventListener("click", event => {
                const colorTarget = (event.target as Element).closest<HTMLElement>(".color__square");
                if (!colorTarget || !element.contains(colorTarget)) {
                    return;
                }
                onChange(colorTarget.dataset.color);
                window.siyuan.menus.menu.remove();
            });
        },
    }];
};

export const getTableCellAlignmentMenus = (
    cells: HTMLTableCellElement[],
    onChange: (property: string, value: string) => void,
): IMenu[] => {
    const textAlign = getCommonTableCellStyle(cells, "text-align");
    return [{
        id: "alignLeft",
        icon: "iconAlignLeft",
        accelerator: window.siyuan.config.keymap.editor.general.alignLeft.custom,
        label: window.siyuan.languages.alignLeft,
        checked: textAlign === "left",
        click: () => onChange("text-align", "left"),
    }, {
        id: "alignCenter",
        icon: "iconAlignCenter",
        accelerator: window.siyuan.config.keymap.editor.general.alignCenter.custom,
        label: window.siyuan.languages.alignCenter,
        checked: textAlign === "center",
        click: () => onChange("text-align", "center"),
    }, {
        id: "alignRight",
        icon: "iconAlignRight",
        accelerator: window.siyuan.config.keymap.editor.general.alignRight.custom,
        label: window.siyuan.languages.alignRight,
        checked: textAlign === "right",
        click: () => onChange("text-align", "right"),
    }, {
        id: "useDefaultHorizontalAlign",
        label: window.siyuan.languages.useDefaultHorizontalAlign,
        checked: textAlign === "",
        click: () => onChange("text-align", ""),
    }, {
        type: "separator",
    }, ...getTableCellVerticalAlignmentMenus(cells, onChange)];
};

export const getTableCellVerticalAlignmentMenus = (
    cells: HTMLTableCellElement[],
    onChange: (property: string, value: string) => void,
): IMenu[] => {
    const verticalAlign = getCommonTableCellStyle(cells, "vertical-align");
    return [{
        id: "alignTop",
        icon: "iconAlignTop",
        label: window.siyuan.languages.alignTop,
        checked: verticalAlign === "top",
        click: () => onChange("vertical-align", "top"),
    }, {
        id: "alignMiddle",
        icon: "iconAlignMiddle",
        label: window.siyuan.languages.alignMiddle,
        checked: verticalAlign === "middle",
        click: () => onChange("vertical-align", "middle"),
    }, {
        id: "alignBottom",
        icon: "iconAlignBottom",
        label: window.siyuan.languages.alignBottom,
        checked: verticalAlign === "bottom",
        click: () => onChange("vertical-align", "bottom"),
    }, {
        id: "useDefaultVerticalAlign",
        label: window.siyuan.languages.useDefaultVerticalAlign,
        checked: verticalAlign === "",
        click: () => onChange("vertical-align", ""),
    }];
};

const TABLE_HANDLE_THICKNESS = 16;
const TABLE_EDGE_CONTROL_TRIGGER_SIZE = 8;
const TABLE_ADD_EDGE_TRIGGER_SIZE = 2;
const TABLE_RESIZE_DRAG_THRESHOLD = 4;
const TABLE_NON_TEXT_CONTENT_SELECTOR = "img, audio, video, iframe, canvas, svg, math, input, textarea, select, button, object, embed";

export class TableControl {
    private protyle: IProtyle;
    private wysiwygElement: HTMLElement;
    private element: HTMLElement;
    private rowHandle: HTMLButtonElement;
    private columnHandle: HTMLButtonElement;
    private cellHandle: HTMLButtonElement;
    private addRowButton: HTMLButtonElement;
    private addColumnButton: HTMLButtonElement;
    private addBothButton: HTMLButtonElement;
    private resizeLabel: HTMLElement;
    private dropIndicator: HTMLElement;
    private selection: ITableSelection;
    private hoverCell: HTMLTableCellElement;
    private caretCell: HTMLTableCellElement;
    private hoverType: TableControlType;
    private selectionElements: HTMLElement[] = [];
    private selectionElementIndex = 0;
    private selectedCells: HTMLTableCellElement[] = [];
    private selectionGrid: ITableGrid;
    private gridCache = new TableGridCache(table => {
        const grid = table.hasAttribute(TABLE_VIRTUAL_ID) ? getVirtualTableGrid(table) : buildTableGrid(table);
        return {grid, cells: new Map(grid.cellInfos.map(info => [info.cell, info])),
            merged: grid.cellInfos.some(info => info.rowspan > 1 || info.colspan > 1)};
    });
    private frame: number;
    private dragState: IDragState;
    private resizeState: IResizeState;
    private suppressAddClick = false;
    private bypassClipboardEvent = false;
    private observer: MutationObserver;
    private pinnedTableResizeObserver: ResizeObserver;
    private pinnedTableActions = new Set<HTMLElement>();
    private pinnedTableResizeTargets = new Set<HTMLElement>();
    private abortController = new AbortController();
    private touch: TableTouchControl;
    private dragCleanup?: () => void;
    private columnResizeCleanup?: () => void;
    private rowResizeCleanup?: () => void;
    private tableHeightResizeCleanup?: () => void;
    private rowResizeHandle: HTMLButtonElement;
    private tableHeightResizeHandle: HTMLButtonElement;
    private tableHeightResizeTable?: HTMLTableElement;
    private rowBoundary?: {cell: HTMLTableCellElement, row: HTMLTableRowElement};
    private dimensionBoundary?: ITableDimensionBoundary;
    private dimensionPointer?: {x: number, y: number};
    private dimensionHoverTimer?: number;
    private dimensionDragging = false;
    private dimensionGuide: HTMLElement;

    constructor(protyle: IProtyle, wysiwygElement: HTMLElement) {
        this.protyle = protyle;
        this.wysiwygElement = wysiwygElement;
        this.element = document.createElement("div");
        this.element.className = "protyle-table-control";
        this.element.setAttribute("contenteditable", "false");
        this.element.innerHTML = `<button type="button" class="protyle-table-control__handle protyle-table-control__handle--row fn__none" data-type="row" aria-label="${window.siyuan.languages.row}">
    <svg><use xlink:href="#iconDrag"></use></svg>
</button>
<button type="button" class="protyle-table-control__handle protyle-table-control__handle--column fn__none" data-type="column" aria-label="${window.siyuan.languages.column}">
    <svg><use xlink:href="#iconDrag"></use></svg>
</button>
<button type="button" class="protyle-table-control__handle protyle-table-control__handle--cell ariaLabel fn__none" data-type="cell" data-position="north" aria-label="${window.siyuan.languages.more}">
    <svg><use xlink:href="#iconMore"></use></svg>
</button>
<button type="button" class="protyle-table-control__add protyle-table-control__add--row ariaLabel fn__none" data-type="add-row" data-position="north" aria-label="${window.siyuan.languages.tableAddRowTip}">
    <svg><use xlink:href="#iconAdd"></use></svg>
</button>
<button type="button" class="protyle-table-control__add protyle-table-control__add--column ariaLabel fn__none" data-type="add-column" data-position="west" aria-label="${window.siyuan.languages.tableAddColumnTip}">
    <svg><use xlink:href="#iconAdd"></use></svg>
</button>
<button type="button" class="protyle-table-control__add protyle-table-control__add--both fn__none" data-type="add-both" aria-label="${window.siyuan.languages.insertRowBelow} ${window.siyuan.languages.insertColumnRight}">
    <svg><use xlink:href="#iconMove"></use></svg>
</button>
<div class="protyle-table-control__size fn__none"></div>
<div class="protyle-table-control__drop fn__none"></div>`;
        this.rowHandle = this.element.querySelector('[data-type="row"]');
        this.columnHandle = this.element.querySelector('[data-type="column"]');
        this.cellHandle = this.element.querySelector('[data-type="cell"]');
        this.addRowButton = this.element.querySelector('[data-type="add-row"]');
        this.addColumnButton = this.element.querySelector('[data-type="add-column"]');
        this.addBothButton = this.element.querySelector('[data-type="add-both"]');
        this.resizeLabel = this.element.querySelector(".protyle-table-control__size");
        this.dropIndicator = this.element.querySelector(".protyle-table-control__drop");
        this.rowResizeHandle = document.createElement("button");
        this.rowResizeHandle.type = "button";
        this.rowResizeHandle.className = "protyle-table-control__handle protyle-table-control__height fn__none";
        this.rowResizeHandle.setAttribute("aria-label", window.siyuan.languages.height);
        this.element.append(this.rowResizeHandle);
        this.tableHeightResizeHandle = document.createElement("button");
        this.tableHeightResizeHandle.type = "button";
        this.tableHeightResizeHandle.className = "protyle-table-control__table-height ariaLabel fn__none";
        this.tableHeightResizeHandle.dataset.position = "north";
        this.tableHeightResizeHandle.setAttribute("aria-label", window.siyuan.languages.tableHeightResizeTip);
        this.element.append(this.tableHeightResizeHandle);
        this.dimensionGuide = document.createElement("div");
        this.dimensionGuide.className = "protyle-table-control__height-guide fn__none";
        this.element.append(this.dimensionGuide);
        this.rowResizeHandle.addEventListener("pointerdown", event => {
            if (this.rowBoundary && event.button === 0) {
                event.preventDefault();
                event.stopPropagation();
                this.startRowResize(event, this.rowBoundary.cell, this.rowBoundary.row);
            }
        });
        this.tableHeightResizeHandle.addEventListener("pointerdown", event => {
            if (this.tableHeightResizeTable && event.button === 0) {
                event.preventDefault();
                event.stopPropagation();
                this.startTableHeightResize(event, this.tableHeightResizeTable);
            }
        });
        this.tableHeightResizeHandle.addEventListener("click", event => {
            if (event.detail !== 0 || !this.tableHeightResizeTable) {
                return;
            }
            const handle = this.tableHeightResizeHandle;
            const height = createTableHeightMenu(this.protyle, [this.tableHeightResizeTable.parentElement.parentElement]);
            if (height) {
                const rect = handle.getBoundingClientRect();
                toggleMenu({
                    target: handle,
                    build: (menu, session) => {
                        height.submenu.forEach(item => menu.append(new MenuItem(item, menu).element));
                        session.show(() => this.touch ? menu.fullscreen() : menu.popup({x: rect.left, y: rect.bottom}));
                    },
                });
            }
        });
        protyle.element.append(this.element);
        this.bindEvents();
        if (isMobile()) {
            this.touch = new TableTouchControl(wysiwygElement, this.element, () => protyle.contentElement || protyle.element, {
                enabled: () => !protyle.disabled && !protyle.toolbar.isMultiSelectMode(),
                activate: cell => {
                    if (protyle.disabled || !finishTableCellEditing(cell)) {
                        return false;
                    }
                    this.clear();
                    this.caretCell = cell;
                    this.blurTouchEditor();
                    return true;
                },
                state: () => this.getTouchState(),
                select: (cell, mode, toggle, extend) => this.startTouchSelection(cell, mode, toggle, extend),
                range: (anchor, active) => this.selectCellRange(anchor, active),
                drag: (event, cell, mode, handle) => this.startRowColumnDrag(event, mode, handle.getBoundingClientRect()),
                resize: (event, cell, type) => {
                    if (protyle.disabled || !finishTableCellEditing(cell)) {
                        return;
                    }
                    this.blurTouchEditor();
                    this.hoverCell = cell;
                    this.startResize(event, type);
                },
                add: (cell, type) => {
                    if (!protyle.disabled && !this.suppressAddClick && finishTableCellEditing(cell)) {
                        this.hoverCell = cell;
                        this.addAtEnd(type);
                    }
                },
                width: (event, cell, column) => this.startColumnResize(event, cell, column),
                columnAtEdge: (cell, right) => {
                    if (isTableFitWidth(getTableNode(cell))) {
                        return -1;
                    }
                    const table = cell.closest("table");
                    const grid = this.gridCache.get(table).grid;
                    const info = grid.cellInfos.find(item => item.cell === cell);
                    if (!info) {
                        return -1;
                    }
                    if (getComputedStyle(table).direction === "rtl") {
                        const index = right ? info.col : info.col + info.colspan;
                        return index < grid.columnCount ? index : -1;
                    }
                    return info.col + (right ? info.colspan : 0) - 1;
                },
                height: (event, cell, row) => this.startRowResize(event, cell, row),
                menu: () => this.openMenu(0, 0),
                selectAll: () => {
                    const state = this.getTouchState();
                    if (state?.selection) {
                        const {grid} = state;
                        this.selectCellRange(grid.grid[0][0], grid.grid[grid.rowCount - 1][grid.columnCount - 1]);
                    }
                },
                copy: () => this.execClipboardCommand("copy"),
                clear: () => this.clearCells(),
                finish: () => this.clear(),
                render: () => this.scheduleRender(),
            });
        }
        this.pinnedTableResizeObserver = new ResizeObserver(() => this.scheduleRender());
        this.observer = new MutationObserver(mutations => {
            if (this.resizeState && !this.resizeState.node.isConnected) {
                this.cancelResize();
            }
            if (this.selection && (!this.selection.node.isConnected || !this.selection.activeCell.isConnected)) {
                this.clear();
                return;
            }
            let render = false;
            if (this.hoverCell && !this.hoverCell.isConnected) {
                this.hoverCell = undefined;
                this.hoverType = undefined;
                render = true;
            }
            if (this.caretCell && !this.caretCell.isConnected) {
                this.caretCell = undefined;
                render = true;
            }
            const controlTables = [
                this.hoverCell?.closest("table"),
                this.caretCell?.closest("table"),
                this.selection?.table,
                this.dimensionBoundary?.table,
                this.rowBoundary?.cell.closest("table"),
            ].filter((table): table is HTMLTableElement => !!table?.isConnected);
            if (mutations.some(mutation => controlTables.some(table => table.contains(mutation.target)))) {
                render = true;
            }
            mutations.forEach(mutation => {
                if (mutation.attributeName === Constants.CUSTOM_SY_TABLE_HEIGHT && mutation.target instanceof HTMLElement) {
                    const scroller = mutation.target.querySelector<HTMLTableElement>(":scope > div:first-child > table")?.parentElement;
                    if (scroller) {
                        applyTableHeight(mutation.target, scroller);
                    }
                }
            });
            if (mutations.some(mutation => mutation.type === "attributes" ?
                mutation.attributeName === Constants.TABLE_PINNED_COLUMN_ACTIVE ||
                mutation.attributeName === Constants.CUSTOM_SY_TABLE_HEIGHT ||
                mutation.attributeName === "custom-pinthead" || mutation.attributeName === "style" &&
                mutation.target instanceof Element && mutation.target.contains(this.protyle.element) :
                (mutation.target instanceof Element && !!mutation.target.closest(scrollableTableSelector)) ||
                [...mutation.addedNodes, ...mutation.removedNodes].some(node => node instanceof Element &&
                    (node.matches(scrollableTableSelector) || !!node.querySelector(scrollableTableSelector))))) {
                render = true;
            }
            if (render) {
                this.scheduleRender();
            }
        });
        this.observer.observe(this.wysiwygElement, {
            attributeFilter: ["custom-pinthead", "style", Constants.TABLE_PINNED_COLUMN_ACTIVE,
                Constants.CUSTOM_SY_TABLE_HEIGHT],
            attributes: true,
            childList: true,
            characterData: true,
            subtree: true,
        });
        // 脑图控件使用屏幕坐标，画布缩放和节点重排后需要重新测量表格。
        if (protyle.element.closest(".mindmap-view")) {
            [".mindmap-view__world", ".mindmap-view__node"].forEach(selector => {
                const element = protyle.element.closest(selector);
                if (element) {
                    this.observer.observe(element, {attributes: true, attributeFilter: ["style"]});
                }
            });
            document.addEventListener("scroll", event => {
                if (event.target instanceof Node && event.target.contains(protyle.element)) {
                    this.onScroll();
                }
            }, {capture: true, signal: this.abortController.signal});
        }
        this.scheduleRender();
    }

    public destroy() {
        this.clearDimensionFeedback();
        this.rowResizeCleanup?.();
        this.tableHeightResizeCleanup?.();
        this.touch?.destroy();
        this.dragCleanup?.();
        this.columnResizeCleanup?.();
        this.cancelResize();
        this.abortController.abort();
        this.observer.disconnect();
        this.gridCache.destroy();
        this.pinnedTableResizeObserver.disconnect();
        this.pinnedTableActions.forEach(action => this.clearPinnedTableFrame(action));
        this.pinnedTableActions.clear();
        this.pinnedTableResizeTargets.clear();
        cancelAnimationFrame(this.frame);
        this.element.remove();
    }

    public clear() {
        this.rowResizeCleanup?.();
        this.tableHeightResizeCleanup?.();
        this.rowBoundary = undefined;
        this.touch?.reset();
        this.dragCleanup?.();
        this.columnResizeCleanup?.();
        this.cancelResize();
        this.clearDragPreview();
        this.dragState = undefined;
        this.clearCellSelection();
        this.clearDimensionFeedback();
        this.dropIndicator.classList.add("fn__none");
        this.resizeLabel.classList.add("fn__none");
        this.scheduleRender();
    }

    private clearCellSelection() {
        if (this.selection) {
            setTableVirtualSelection(this.selection.table);
        }
        this.selection = undefined;
        this.selectionGrid = undefined;
        this.selectedCells = [];
        this.selectionElements.forEach(item => item.remove());
        this.selectionElements = [];
        this.selectionElementIndex = 0;
    }

    public startTouchSelection(cell: HTMLTableCellElement, mode: TableSelectionMode = "cell", toggle = false,
                               extend = false) {
        if (!this.touch || this.protyle.disabled || cell?.closest(".protyle-wysiwyg") !== this.wysiwygElement ||
            !getTableNode(cell) || !finishTableCellEditing(cell)) {
            return false;
        }
        restoreTableVirtualizationDOM(cell.closest("table"));
        const entering = !this.selection;
        this.caretCell = cell;
        this.selectFromCell(mode, cell, toggle, extend);
        if (entering) {
            this.blurTouchEditor();
        }
        return true;
    }

    private blurTouchEditor() {
        (document.activeElement as HTMLElement)?.blur();
        window.dispatchEvent(new Event("siyuan-mobile-table-action"));
    }

    public hasTouchSelection() {
        return !!this.touch && !!this.selection;
    }

    private getTouchState(): ITableTouchState | undefined {
        const cell = [this.selection?.activeCell, this.caretCell, this.hoverCell].find(item => item?.isConnected);
        const node = getTableNode(cell);
        if (this.protyle.disabled || !cell?.isConnected || !node || !this.wysiwygElement.contains(cell) ||
            this.protyle.element.closest(".fn__none, [inert]")) {
            return;
        }
        const table = cell.closest("table");
        const grid = this.selectionGrid || this.gridCache.get(table).grid;
        const info = grid.cellInfos.find(item => item.cell === cell);
        const row = info && table.rows[info.row]?.getBoundingClientRect();
        const column = info && this.getColumnRect(table, grid, info.col);
        if (!row || !column) {
            return;
        }
        const viewport = this.getTableGridViewportRect(table);
        const visualViewport = window.visualViewport;
        viewport.left = Math.max(viewport.left, visualViewport?.offsetLeft || 0);
        viewport.right = Math.min(viewport.right, window.innerWidth);
        viewport.top = Math.max(viewport.top, visualViewport?.offsetTop || 0);
        viewport.bottom = Math.min(viewport.bottom, (visualViewport?.height || window.innerHeight) +
            (visualViewport?.offsetTop || 0), window.innerHeight);
        return {cell, table, viewport, grid,
            row: {index: info.row, top: row.top, bottom: row.bottom},
            column: {index: info.col, left: column.left, right: column.right},
            selection: this.selection ? {
                mode: this.selection.mode,
                cells: this.getSelectedCells(),
                indexes: this.selection.indexes,
                rectangle: this.isRectangle(),
            } : undefined};
    }

    private startRowResize(event: PointerEvent, cell: HTMLTableCellElement, row: HTMLTableRowElement) {
        this.rowResizeCleanup?.();
        this.columnResizeCleanup?.();
        this.rowResizeCleanup = startTableRowResize(this.protyle, cell, row, event, (height, x, y) => {
            this.showDimensionFeedback({table: cell.closest("table"), row}, height, x, y);
            this.scheduleRender();
        }, () => {
            this.rowResizeCleanup = undefined;
            this.rowBoundary = undefined;
            this.clearDimensionFeedback();
            this.scheduleRender();
        });
        if (this.rowResizeCleanup) {
            this.clearCellSelection();
            if (this.touch) {
                this.blurTouchEditor();
            }
            this.showDimensionFeedback({table: cell.closest("table"), row},
                Math.round(row.getBoundingClientRect().height), event.clientX, event.clientY);
        }
    }

    private startTableHeightResize(event: PointerEvent, table: HTMLTableElement) {
        const cell = [this.hoverCell, this.caretCell, this.selection?.activeCell].find(item =>
            item?.isConnected && item.closest("table") === table) || table.querySelector("th, td");
        if (!cell) {
            return;
        }
        this.rowResizeCleanup?.();
        this.columnResizeCleanup?.();
        this.tableHeightResizeCleanup = startTableHeightResize(this.protyle, cell, table, event, (height, x, y) => {
            this.showDimensionFeedback({table, tableHeight: true}, height, x, y);
            this.scheduleRender();
        }, () => {
            this.tableHeightResizeCleanup = undefined;
            this.tableHeightResizeTable = undefined;
            this.clearDimensionFeedback();
            this.scheduleRender();
        });
        if (this.tableHeightResizeCleanup) {
            this.clearCellSelection();
            if (this.touch) {
                this.blurTouchEditor();
            }
            this.showDimensionFeedback({table, tableHeight: true},
                Math.round(table.parentElement.getBoundingClientRect().height), event.clientX, event.clientY);
        }
    }

    public startColumnResize(event: MouseEvent, cell: HTMLTableCellElement, index: number) {
        const node = getTableNode(cell);
        if (event.button !== 0 || this.protyle.disabled || !node || isTableFitWidth(node) || !cell?.isConnected ||
            !this.wysiwygElement.contains(cell) || !finishTableCellEditing(cell)) {
            return;
        }
        const table = cell.closest("table");
        restoreTableVirtualizationDOM(table);
        const column = table.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col")[index];
        if (!column) {
            return;
        }
        this.columnResizeCleanup?.();
        this.rowResizeCleanup?.();
        this.clearCellSelection();
        event.preventDefault();
        event.stopPropagation();
        const oldHTML = node.outerHTML;
        const oldStyle = column.getAttribute("style");
        const grid = buildTableGrid(table);
        const cells = grid.cellInfos.filter(info => info.col === index)
            .map(info => ({cell: info.cell, style: info.cell.getAttribute("style")}));
        const width = this.getColumnRect(table, grid, index)?.width || TABLE_DEFAULT_COLUMN_WIDTH;
        const start = event.clientX;
        const pointerId = event instanceof PointerEvent ? event.pointerId : undefined;
        const scale = !this.touch && node.style.textAlign === "center" &&
            node.firstElementChild.clientWidth >= node.firstElementChild.scrollWidth ? 2 : 1;
        this.blurTouchEditor();
        this.showDimensionFeedback({table, column: index}, Math.round(width), event.clientX, event.clientY);
        const controller = new AbortController();
        const hideRange = this.wysiwygElement.classList.contains("protyle-wysiwyg--hiderange");
        this.wysiwygElement.classList.add("protyle-wysiwyg--hiderange");
        const restore = () => {
            if (oldStyle === null) {
                column.removeAttribute("style");
            } else {
                column.setAttribute("style", oldStyle);
            }
            cells.forEach(({cell: target, style}) => {
                if (style === null) {
                    target.removeAttribute("style");
                } else {
                    target.setAttribute("style", style);
                }
            });
        };
        const cleanup = () => {
            controller.abort();
            this.columnResizeCleanup = undefined;
            this.wysiwygElement.classList.toggle("protyle-wysiwyg--hiderange", hideRange);
            this.clearDimensionFeedback();
        };
        this.columnResizeCleanup = () => {
            restore();
            cleanup();
        };
        document.addEventListener(pointerId === undefined ? "mousemove" : "pointermove", (move: MouseEvent) => {
            if (pointerId !== undefined && (move as PointerEvent).pointerId !== pointerId) {
                return;
            }
            if (this.protyle.disabled || !node.isConnected || !column.isConnected || isTableFitWidth(node)) {
                this.columnResizeCleanup?.();
                return;
            }
            move.preventDefault();
            const nextWidth = Math.max(this.touch ? TABLE_DEFAULT_COLUMN_WIDTH : 1,
                Math.round(width + (move.clientX - start) * scale));
            column.style.width = `${nextWidth}px`;
            column.style.removeProperty("min-width");
            cells.forEach(({cell: target}) => target.style.removeProperty("width"));
            this.showDimensionFeedback({table, column: index}, Math.round(this.getColumnRect(table, grid, index)?.width || nextWidth),
                move.clientX, move.clientY);
        }, {signal: controller.signal, passive: false});
        const end = (up: MouseEvent) => {
            if (pointerId !== undefined && (up as PointerEvent).pointerId !== pointerId) {
                return;
            }
            if (up.type === "pointercancel" || this.protyle.disabled || !node.isConnected || isTableFitWidth(node)) {
                restore();
            } else if (node.outerHTML !== oldHTML) {
                updateTransaction(this.protyle, node, oldHTML);
            }
            cleanup();
            this.scheduleRender();
        };
        document.addEventListener(pointerId === undefined ? "mouseup" : "pointerup", end, {signal: controller.signal});
        document.addEventListener("pointercancel", end, {signal: controller.signal});
        document.addEventListener("keydown", key => {
            if (key.key === "Escape") {
                key.preventDefault();
                this.columnResizeCleanup?.();
                this.scheduleRender();
            }
        }, {signal: controller.signal, capture: true});
        window.addEventListener("blur", () => this.columnResizeCleanup?.(), {signal: controller.signal});
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) {
                this.columnResizeCleanup?.();
            }
        }, {signal: controller.signal});
    }

    public setHidden(hidden: boolean) {
        if (hidden) {
            this.rowResizeCleanup?.();
            this.columnResizeCleanup?.();
            this.clearDimensionFeedback();
        }
        this.element.classList.toggle("fn__none", hidden);
        if (!hidden) {
            this.scheduleRender();
        }
    }

    public selectCellRange(anchorCell: HTMLTableCellElement, activeCell: HTMLTableCellElement) {
        const node = getTableNode(anchorCell);
        const table = anchorCell?.closest("table") as HTMLTableElement;
        if (!node || !table || getTableNode(activeCell) !== node || activeCell.closest("table") !== table) {
            return false;
        }
        const cached = this.gridCache.get(table);
        const grid = cached.grid;
        const anchorInfo = cached.cells.get(anchorCell);
        const activeInfo = cached.cells.get(activeCell);
        const cells = getTableCellsInRectangle(grid.cellInfos, anchorInfo, activeInfo).map(item => item.cell);
        if (cells.length === 0) {
            return false;
        }
        node.querySelector(".table__select")?.removeAttribute("style");
        this.selection = {
            node,
            table,
            mode: "cell",
            indexes: new Set(),
            cells: new Set(cells),
            anchor: anchorCell,
            activeCell,
        };
        this.caretCell = undefined;
        setTableVirtualSelection(table, [anchorCell, activeCell]);
        this.updateSelectedCells(grid);
        getSelection()?.removeAllRanges();
        this.scheduleRender();
        return true;
    }

    private bindEvents() {
        const signal = this.abortController.signal;
        window.addEventListener("blur", () => {
            if (!this.dimensionDragging) {
                this.clearDimensionFeedback();
            }
        }, {signal});
        document.addEventListener("visibilitychange", () => {
            if (document.hidden && !this.dimensionDragging) {
                this.clearDimensionFeedback();
            }
        }, {signal});
        document.addEventListener("selectionchange", () => {
            const selection = getSelection();
            const cell = selection?.isCollapsed ? getCell(selection.focusNode) : undefined;
            const caretCell = cell && this.wysiwygElement.contains(cell) ? cell : undefined;
            if (caretCell !== this.caretCell) {
                this.caretCell = caretCell;
                this.scheduleRender();
            }
        }, {signal});
        this.wysiwygElement.addEventListener("pointermove", event => this.handleTablePointerMove(event, false), {signal});
        // 控件会截获指针事件，在控件容器上继续处理悬停状态。
        this.element.addEventListener("pointermove", event => this.handleTablePointerMove(event, true), {signal});
        this.wysiwygElement.addEventListener("pointerleave", event => {
            if (!this.rowResizeCleanup && !this.tableHeightResizeCleanup && !this.element.contains(event.relatedTarget as Node)) {
                this.hoverDimensionBoundary();
                this.rowBoundary = undefined;
                this.rowResizeHandle.classList.add("fn__none");
            }
            if (this.dragState || this.resizeState || this.element.contains(event.relatedTarget as Node)) {
                return;
            }
            this.hoverCell = undefined;
            this.hoverType = undefined;
            this.scheduleRender();
        }, {signal});
        this.wysiwygElement.addEventListener("pointerdown", event => {
            if (this.touch) {
                return;
            }
            if (event.button === 0 && !(event.ctrlKey && isMac()) &&
                !(event.target as Element).closest(".protyle-table-control")) {
                if (this.hoverType && this.hoverType !== "cell") {
                    this.hoverCell = undefined;
                    this.hoverType = undefined;
                    this.scheduleRender();
                }
                this.clear();
            }
        }, {capture: true, signal});
        this.wysiwygElement.addEventListener("contextmenu", event => {
            if (event.shiftKey || this.protyle.toolbar.isMultiSelectMode()) {
                return;
            }
            const cell = getCell(event.target);
            if (!cell || !getTableNode(cell) || cell.closest(".protyle-wysiwyg") !== this.wysiwygElement) {
                this.clear();
                return;
            }
            if (!this.selection || getTableNode(cell) !== this.selection.node) {
                // 保留触屏长按和内嵌编辑器的文字菜单；未进入编辑的单元格可直接右键操作。
                if (this.touch || (event.target as Element).closest(".table__cell-editor") ||
                    !finishTableCellEditing(cell)) {
                    return;
                }
                restoreTableVirtualizationDOM(cell.closest("table"));
                this.selectFromCell("cell", cell, false, false);
            } else if (!this.isCellInSelection(cell)) {
                this.selectFromCell(this.selection.mode, cell, false, false);
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            this.openMenu(event.clientX, event.clientY);
        }, {capture: true, signal});
        document.addEventListener("keydown", event => {
            if (!this.selection || this.protyle.disabled || isMenuInput(event.target)) {
                return;
            }
            if (this.handleTableHotkey(event)) {
                return;
            }
            const keymap = window.siyuan.config.keymap.editor.general;
            const undo = matchHotKey(keymap.undo, event);
            const redo = matchHotKey(keymap.redo, event);
            if (!event.isComposing && (undo || redo)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                // 单元格选择不持有文字选区，撤销前将焦点交回所属编辑器。
                const range = document.createRange();
                range.selectNodeContents(this.selection.activeCell);
                range.collapse(true);
                this.wysiwygElement.focus({preventScroll: true});
                focusByRange(range);
                this.clear();
                if (undo) {
                    this.protyle.undo.undo(this.protyle);
                } else {
                    this.protyle.undo.redo(this.protyle);
                }
                return;
            }
            if (!event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
                (event.key === "Backspace" || event.key === "Delete")) {
                event.preventDefault();
                event.stopImmediatePropagation();
                this.deleteSelection(true);
                return;
            }
            if (applyTableCellStyleHotkey(this.protyle, this.getSelectedCells(), event, () => this.scheduleRender())) {
                return;
            }
        }, {capture: true, signal});
        document.addEventListener("keydown", event => {
            if (event.key !== "Escape") {
                return;
            }
            if (this.resizeState) {
                this.cancelResize();
            } else if (this.selection) {
                this.clear();
            }
        }, {signal});
        document.addEventListener("pointerdown", event => {
            const target = event.target as Node;
            if (!this.selection) {
                if (this.caretCell && !this.element.contains(target) && !this.wysiwygElement.contains(target)) {
                    this.caretCell = undefined;
                    this.scheduleRender();
                }
                return;
            }
            if (this.element.contains(target) || this.touch?.containsToolbar(target) || this.selection.node.contains(target) ||
                document.getElementById("commonMenu")?.contains(target) ||
                this.touch && document.getElementById("commonMenuScrim")?.contains(target)) {
                return;
            }
            this.clear();
        }, {capture: true, signal});
        document.addEventListener("copy", event => {
            if (!this.selection || this.bypassClipboardEvent || isMenuInput(event.target)) {
                return;
            }
            this.writeClipboard(event);
            event.preventDefault();
            event.stopImmediatePropagation();
        }, {capture: true, signal});
        document.addEventListener("cut", event => {
            if (!this.selection || this.bypassClipboardEvent || isMenuInput(event.target)) {
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            if (this.protyle.disabled || !this.canMutateSelection()) {
                return;
            }
            if (this.writeClipboard(event)) {
                this.deleteSelection(true);
            }
        }, {capture: true, signal});
        document.addEventListener("paste", event => {
            if (!this.selection || this.protyle.disabled || isMenuInput(event.target)) {
                return;
            }
            const cell = this.getSelectedCells()[0];
            if (!cell) {
                return;
            }
            const range = getEditorRange(cell);
            range.selectNodeContents(cell);
            range.collapse(true);
            focusByRange(range);
        }, {capture: true, signal});
        this.protyle.element.addEventListener("scroll", () => this.onScroll(), {capture: true, signal});
        window.addEventListener("resize", () => this.scheduleRender(), {signal});
        this.element.addEventListener("wheel", event => {
            if (event.ctrlKey) {
                return;
            }
            event.preventDefault();
            this.protyle.contentElement.scrollBy({
                left: event.deltaX,
                top: event.deltaY,
            });
        }, {passive: false, signal});
        this.element.addEventListener("pointerdown", event => {
            if (!this.touch) {
                this.handlePointerDown(event);
            }
        }, {signal});
        this.element.addEventListener("click", event => {
            if (!this.touch) {
                this.handleClick(event);
            }
        }, {signal});
        this.element.addEventListener("contextmenu", event => {
            const type = (event.target as Element).closest<HTMLElement>("[data-type]")?.dataset.type;
            const cell = this.getControlCell(type);
            if (!cell || (type !== "row" && type !== "column" && type !== "cell")) {
                return;
            }
            if (!this.selection || this.selection.mode !== type || !this.isCellInSelection(cell)) {
                this.selectFromCell(type, cell, false, false);
            }
            event.preventDefault();
            event.stopPropagation();
            this.openMenu(event.clientX, event.clientY);
        }, {signal});
        this.element.addEventListener("pointerleave", event => {
            if (this.dragState || this.wysiwygElement.contains(event.relatedTarget as Node)) {
                return;
            }
            if (!this.rowResizeCleanup) {
                this.hoverDimensionBoundary();
                this.rowBoundary = undefined;
                this.rowResizeHandle.classList.add("fn__none");
            }
            this.hoverCell = undefined;
            this.hoverType = undefined;
            this.scheduleRender();
        }, {signal});
    }

    private handleTableHotkey(event: KeyboardEvent) {
        if (event.isComposing) {
            return false;
        }
        const keymap = window.siyuan.config.keymap.editor.table;
        const action = ["insertRowAbove", "insertRowBelow", "insertColumnLeft", "insertColumnRight",
            "moveToUp", "moveToDown", "moveToLeft", "moveToRight", "delete-row", "delete-column"]
            .find(key => matchHotKey(keymap[key], event));
        if (!action) {
            return false;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        const selection = this.selection;
        const grid = buildTableGrid(selection.table);
        const mode = ["insertRowAbove", "insertRowBelow", "moveToUp", "moveToDown", "delete-row"].includes(action) ?
            "row" : "column";
        // 将单元格选区投影到目标行列，沿用表格操作的合并单元格边界检查。
        const cells = new Set(this.getSelectedCells());
        const indexes = new Set<number>();
        grid.cellInfos.filter(info => cells.has(info.cell)).forEach(info => {
            const start = mode === "row" ? info.row : info.col;
            const span = mode === "row" ? info.rowspan : info.colspan;
            for (let index = start; index < start + span; index++) {
                indexes.add(index);
            }
        });
        const sorted = Array.from(indexes).sort((a, b) => a - b);
        if (sorted.length === 0) {
            return true;
        }
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        if (action.startsWith("insert")) {
            const index = action === "insertRowAbove" || action === "insertColumnLeft" ? first : last + 1;
            if (this.canInsertAtBoundary(grid, mode, index)) {
                if (mode === "row") {
                    this.insertRowAt(selection.node, selection.table, index);
                } else {
                    this.insertColumnAt(selection.node, selection.table, index);
                }
            }
        } else if (action === "delete-row" || action === "delete-column") {
            if (mode === "row") {
                deleteTableRows(this.protyle, selection.node, sorted);
            } else {
                deleteTableColumns(this.protyle, selection.node, sorted);
            }
            this.clear();
        } else {
            const target = action === "moveToUp" || action === "moveToLeft" ? first - 1 : last + 2;
            const count = mode === "row" ? grid.rowCount : grid.columnCount;
            if (target >= 0 && target <= count && !grid.cellInfos.some(info => info.rowspan > 1 || info.colspan > 1)) {
                selection.mode = mode;
                selection.indexes = indexes;
                selection.anchor = first;
                this.moveSelection(target);
                this.updateSelectedCells();
                this.scheduleRender();
            }
        }
        return true;
    }

    private handleTablePointerMove(event: PointerEvent, fromControl: boolean) {
        if (this.touch || event.buttons !== 0 || this.dimensionDragging) {
            return;
        }
        const eventCell = getCell(event.target);
        // 内嵌编辑器只处理自身表格，避免将外层单元格识别为自己的内容。
        const targetCell = eventCell && this.wysiwygElement.contains(eventCell) ? eventCell : undefined;
        const targetTable = targetCell?.closest("table") as HTMLTableElement;
        const targetViewportRect = targetTable ? this.getTableGridViewportRect(targetTable) : undefined;
        const fromCellHandle = fromControl && this.cellHandle.contains(event.target as Node);
        const fromAddControl = fromControl && [this.addRowButton, this.addColumnButton, this.addBothButton]
            .some(button => button.contains(event.target as Node));
        const fromHeightHandle = fromControl && this.tableHeightResizeHandle.contains(event.target as Node);
        const edgeHover = !fromCellHandle && !fromHeightHandle && (!targetCell || (targetViewportRect &&
            (event.clientX <= targetViewportRect.left + TABLE_EDGE_CONTROL_TRIGGER_SIZE ||
                event.clientX >= targetViewportRect.right - TABLE_ADD_EDGE_TRIGGER_SIZE ||
                event.clientY >= Math.min(targetViewportRect.bottom,
                    getTableHorizontalScrollbarTop(targetTable.parentElement) ?? Infinity) - TABLE_ADD_EDGE_TRIGGER_SIZE))) ?
            this.getEdgeHover(event.clientX, event.clientY, fromAddControl) : undefined;
        let boundary: ITableDimensionBoundary;
        const resizeHandle = (event.target as Element).closest(".table__resize");
        const resizeTable = resizeHandle?.closest('[data-type="NodeTable"]')?.querySelector("table");
        if (!edgeHover && resizeTable && this.wysiwygElement.contains(resizeTable) &&
            !isTableFitWidth(resizeTable.closest(".table")) && !event.shiftKey) {
            boundary = {table: resizeTable, column: Number(resizeHandle.getAttribute("data-col-index"))};
        } else if (!edgeHover && fromControl && this.rowResizeHandle.contains(event.target as Node) && this.rowBoundary) {
            boundary = {table: this.rowBoundary.cell.closest("table"), row: this.rowBoundary.row};
        } else if (!edgeHover && targetCell && getTableNode(targetCell) && !this.protyle.disabled) {
            const table = targetCell.closest("table");
            const rect = targetCell.getBoundingClientRect();
            const info = this.gridCache.get(table).cells.get(targetCell);
            const resizeWidth = !event.shiftKey && !isTableFitWidth(getTableNode(targetCell));
            if (info && resizeWidth && Math.abs(event.clientX - rect.right) <= 4) {
                boundary = {table, column: info.col + info.colspan - 1};
            } else if (info?.col > 0 && resizeWidth && Math.abs(event.clientX - rect.left) <= 4) {
                boundary = {table, column: info.col - 1};
            } else {
                const row = getTableRowBoundary(targetCell, event.clientX, event.clientY, 4);
                if (row) {
                    boundary = {table, row};
                }
            }
        }
        this.hoverDimensionBoundary(boundary);
        this.dimensionPointer = boundary ? {x: event.clientX, y: event.clientY} : undefined;
        if (!this.rowResizeCleanup && (!fromControl || edgeHover)) {
            const row = !edgeHover && targetCell && !this.protyle.disabled && getTableNode(targetCell) ?
                getTableRowBoundary(targetCell, event.clientX, event.clientY, 4) : undefined;
            if (row !== this.rowBoundary?.row || targetCell !== this.rowBoundary?.cell && row) {
                this.rowBoundary = row ? {cell: targetCell, row} : undefined;
                this.scheduleRender();
            }
        }
        const cell = edgeHover?.cell || targetCell;
        const node = getTableNode(cell);
        if (cell && node && !this.protyle.disabled) {
            const nodeID = node.getAttribute("data-node-id");
            const gutter = this.protyle.gutter;
            if (nodeID && gutter && !gutter.element.querySelector(`[data-node-id="${CSS.escape(nodeID)}"]`)) {
                // 初次移入时块标可能因编辑器仍在完成渲染而跳过，指针继续移动时补充渲染
                gutter.render(this.protyle, node, cell);
            }
            const hoverType = edgeHover?.type || "cell";
            if (cell === this.hoverCell && hoverType === this.hoverType) {
                return;
            }
            this.hoverCell = cell;
            this.hoverType = hoverType;
            this.scheduleRender();
            return;
        }
        // 单元格菜单按钮优先于边缘添加控件，其余控件保留当前悬停目标。
        if (this.hoverCell && (!fromControl || (fromCellHandle && this.hoverType !== "cell"))) {
            this.hoverCell = undefined;
            this.hoverType = undefined;
            this.scheduleRender();
        }
    }

    private getControlCell(type?: string) {
        if (type === "cell") {
            return this.selection?.mode === "cell" ? this.selection.activeCell : this.caretCell;
        }
        if (type === "add-row" || type === "add-column" || type === "add-both") {
            return this.hoverCell;
        }
        return this.hoverCell || this.caretCell ||
            (this.selection?.mode === type ? this.selection.activeCell : undefined);
    }

    private handlePointerDown(event: PointerEvent) {
        const type = (event.target as Element).closest<HTMLElement>("[data-type]")?.dataset.type;
        const cell = this.getControlCell(type);
        if (!type || !cell) {
            return;
        }
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (type === "add-row" || type === "add-column" || type === "add-both") {
            this.startResize(event, type);
            return;
        }
        if (type !== "row" && type !== "column") {
            return;
        }
        this.selectFromCell(type, cell, isPrimaryModifier(event), event.shiftKey);
        this.startRowColumnDrag(event, type, (type === "row" ? this.rowHandle : this.columnHandle).getBoundingClientRect());
    }

    private startRowColumnDrag(event: PointerEvent, type: "row" | "column", handleRect: DOMRect) {
        if (this.protyle.disabled || !this.selection) {
            return;
        }
        const grid = buildTableGrid(this.selection.table);
        if (grid.cellInfos.some(info => info.rowspan > 1 || info.colspan > 1) ||
            (type === "row" && this.selection.indexes.size > 1 && this.selection.indexes.has(0))) {
            return;
        }
        this.dragCleanup?.();
        this.clearDimensionFeedback();
        this.dragState = {
            mode: type,
            startX: event.clientX,
            startY: event.clientY,
            target: -1,
            dragging: false,
            handleCenter: type === "row" ? handleRect.top + handleRect.height / 2 :
                handleRect.left + handleRect.width / 2,
            handleSize: type === "row" ? handleRect.height : handleRect.width,
            cellInfos: new Map(grid.cellInfos.map(info => [info.cell, info])),
        };
        const move = (moveEvent: PointerEvent) => {
            if (moveEvent.pointerId === event.pointerId) {
                moveEvent.preventDefault();
                this.handleDragMove(moveEvent);
            }
        };
        const up = (upEvent: PointerEvent) => {
            if (upEvent.pointerId !== event.pointerId) {
                return;
            }
            this.dragCleanup?.();
            if (upEvent.type === "pointercancel") {
                this.dragState = undefined;
                this.clearDragPreview();
                this.dropIndicator.classList.add("fn__none");
            } else {
                this.handleDragEnd(upEvent);
            }
            this.scheduleRender();
        };
        const cancel = () => {
            this.dragCleanup?.();
            this.dragState = undefined;
            this.clearDragPreview();
            this.dropIndicator.classList.add("fn__none");
        };
        this.dragCleanup = () => {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", up);
            document.removeEventListener("pointercancel", up);
            window.removeEventListener("blur", cancel);
            this.dragCleanup = undefined;
        };
        document.addEventListener("pointermove", move, {passive: false});
        document.addEventListener("pointerup", up);
        document.addEventListener("pointercancel", up);
        window.addEventListener("blur", cancel);
    }

    private handleClick(event: MouseEvent) {
        const type = (event.target as Element).closest<HTMLElement>("[data-type]")?.dataset.type;
        const cell = this.getControlCell(type);
        if (!type || !cell) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (type === "add-row" || type === "add-column" || type === "add-both") {
            if (this.suppressAddClick) {
                return;
            }
            this.addAtEnd(type);
            return;
        }
        if (type !== "row" && type !== "column" && type !== "cell") {
            return;
        }
        if (type === "row" || type === "column") {
            if (this.dragState?.dragging) {
                this.dragState = undefined;
                return;
            }
            if (!isPrimaryModifier(event) && !event.shiftKey) {
                const handle = type === "row" ? this.rowHandle : this.columnHandle;
                const rect = handle.getBoundingClientRect();
                this.openMenu(rect.right, rect.bottom, handle);
            }
            return;
        }
        if (!this.selection || this.selection.mode !== "cell" || !this.isCellInSelection(cell)) {
            this.selectFromCell(type, cell, isPrimaryModifier(event), event.shiftKey);
        }
        if (!isPrimaryModifier(event) && !event.shiftKey) {
            const rect = this.cellHandle.getBoundingClientRect();
            this.openMenu(rect.right, rect.bottom, this.cellHandle);
        }
    }

    private selectFromCell(mode: TableSelectionMode, cell: HTMLTableCellElement, toggle: boolean, extend: boolean) {
        const node = getTableNode(cell);
        const table = cell.closest("table") as HTMLTableElement;
        if (!node || !table) {
            return;
        }
        node.querySelector(".table__select")?.removeAttribute("style");
        this.wysiwygElement.querySelectorAll(".protyle-wysiwyg--select").forEach(item => {
            item.classList.remove("protyle-wysiwyg--select");
        });
        const grid = buildTableGrid(table);
        const info = grid.cellInfos.find(item => item.cell === cell);
        if (!info) {
            return;
        }
        const index = mode === "row" ? info.row : info.col;
        const sameSelection = this.selection?.node === node && this.selection.mode === mode;
        if (!sameSelection) {
            this.selection = {
                node,
                table,
                mode,
                indexes: new Set(),
                cells: new Set(),
                anchor: mode === "cell" ? cell : index,
                activeCell: cell,
            };
        }
        this.selection.activeCell = cell;
        if (mode === "cell") {
            if (extend && this.selection.anchor instanceof HTMLTableCellElement) {
                const anchorInfo = grid.cellInfos.find(item => item.cell === this.selection.anchor);
                const selected = getTableCellsInRectangle(grid.cellInfos, anchorInfo, info).map(item => item.cell);
                if (!toggle) {
                    this.selection.cells.clear();
                }
                selected.forEach(item => this.selection.cells.add(item));
            } else if (toggle) {
                if (this.selection.cells.has(cell)) {
                    this.selection.cells.delete(cell);
                } else {
                    this.selection.cells.add(cell);
                }
                this.selection.anchor = cell;
            } else {
                this.selection.cells = new Set([cell]);
                this.selection.anchor = cell;
            }
        } else {
            if (extend && typeof this.selection.anchor === "number") {
                if (!toggle) {
                    this.selection.indexes.clear();
                }
                getRangeIndexes(this.selection.anchor, index).forEach(item => this.selection.indexes.add(item));
            } else if (toggle) {
                const toggleIndexes = this.getMergedIndexClosure(grid.cellInfos, index);
                if (this.selection.indexes.has(index)) {
                    toggleIndexes.forEach(item => this.selection.indexes.delete(item));
                } else {
                    toggleIndexes.forEach(item => this.selection.indexes.add(item));
                }
                this.selection.anchor = index;
            } else {
                this.selection.indexes = new Set([index]);
                this.selection.anchor = index;
            }
            this.expandMergedIndexes(grid.cellInfos);
        }
        if (this.selection.indexes.size === 0 && this.selection.cells.size === 0) {
            this.clear();
            return;
        }
        this.updateSelectedCells(grid);
        getSelection()?.removeAllRanges();
        this.scheduleRender();
    }

    private expandMergedIndexes(cellInfos: ITableCellInfo[]) {
        if (!this.selection || this.selection.mode === "cell") {
            return;
        }
        let changed = true;
        while (changed) {
            changed = false;
            cellInfos.forEach(info => {
                const start = this.selection.mode === "row" ? info.row : info.col;
                const span = this.selection.mode === "row" ? info.rowspan : info.colspan;
                const indexes = getRangeIndexes(start, start + span - 1);
                if (indexes.some(index => this.selection.indexes.has(index))) {
                    indexes.forEach(index => {
                        if (!this.selection.indexes.has(index)) {
                            this.selection.indexes.add(index);
                            changed = true;
                        }
                    });
                }
            });
        }
    }

    private getMergedIndexClosure(cellInfos: ITableCellInfo[], index: number) {
        const indexes = new Set([index]);
        let changed = true;
        while (changed) {
            changed = false;
            cellInfos.forEach(info => {
                const start = this.selection.mode === "row" ? info.row : info.col;
                const span = this.selection.mode === "row" ? info.rowspan : info.colspan;
                const spanIndexes = getRangeIndexes(start, start + span - 1);
                if (spanIndexes.some(item => indexes.has(item))) {
                    spanIndexes.forEach(item => {
                        if (!indexes.has(item)) {
                            indexes.add(item);
                            changed = true;
                        }
                    });
                }
            });
        }
        return indexes;
    }

    private isCellInSelection(cell: HTMLTableCellElement) {
        if (!this.selection) {
            return false;
        }
        const grid = this.selectionGrid || buildTableGrid(this.selection.table);
        const info = grid.cellInfos.find(item => item.cell === cell);
        if (!info) {
            return false;
        }
        if (this.selection.mode === "cell") {
            return this.selection.cells.has(cell);
        }
        const start = this.selection.mode === "row" ? info.row : info.col;
        const span = this.selection.mode === "row" ? info.rowspan : info.colspan;
        return getRangeIndexes(start, start + span - 1).some(index => this.selection.indexes.has(index));
    }

    public getSelectedCells() {
        return this.selectedCells.filter(cell => cell.isConnected);
    }

    public hasVirtualCellSelection() {
        return this.selection?.mode === "cell" && this.selection.table.hasAttribute(TABLE_VIRTUAL_ID);
    }

    private updateSelectedCells(grid?: ITableGrid) {
        if (!this.selection) {
            this.selectedCells = [];
            this.selectionGrid = undefined;
            return;
        }
        grid = grid || buildTableGrid(this.selection.table);
        this.selectionGrid = grid;
        if (this.selection.mode === "cell") {
            this.selectedCells = grid.cellInfos.filter(info => this.selection.cells.has(info.cell)).map(info => info.cell);
            return;
        }
        this.selectedCells = grid.cellInfos.filter(info => {
            const start = this.selection.mode === "row" ? info.row : info.col;
            const span = this.selection.mode === "row" ? info.rowspan : info.colspan;
            return getRangeIndexes(start, start + span - 1).some(index => this.selection.indexes.has(index));
        }).map(info => info.cell);
    }

    private isRectangle() {
        if (!this.selection || this.selection.mode !== "cell" || this.selection.cells.size === 0) {
            return false;
        }
        const grid = this.selectionGrid || buildTableGrid(this.selection.table);
        const infos = grid.cellInfos.filter(info => this.selection.cells.has(info.cell));
        const rowStart = Math.min(...infos.map(info => info.row));
        const rowEnd = Math.max(...infos.map(info => info.row + info.rowspan - 1));
        const colStart = Math.min(...infos.map(info => info.col));
        const colEnd = Math.max(...infos.map(info => info.col + info.colspan - 1));
        const slots = new Set<string>();
        infos.forEach(info => {
            for (let row = info.row; row < info.row + info.rowspan; row++) {
                for (let col = info.col; col < info.col + info.colspan; col++) {
                    slots.add(`${row}:${col}`);
                }
            }
        });
        return slots.size === (rowEnd - rowStart + 1) * (colEnd - colStart + 1);
    }

    private scheduleRender() {
        if (this.frame) {
            return;
        }
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            this.render();
        });
    }

    private setPosition(element: HTMLElement, left: number, top: number) {
        element.style.left = `${Math.round(left)}px`;
        element.style.top = `${Math.round(top)}px`;
    }

    private onScroll() {
        if (!this.dimensionDragging) {
            this.clearDimensionFeedback();
            this.rowBoundary = undefined;
            this.wysiwygElement.querySelectorAll<HTMLElement>(".table__resize").forEach(element => {
                element.style.display = "none";
            });
        }
        this.scheduleRender();
    }

    private hoverDimensionBoundary(boundary?: ITableDimensionBoundary) {
        if (this.dimensionDragging || boundary?.table === this.dimensionBoundary?.table &&
            boundary?.row === this.dimensionBoundary?.row && boundary?.column === this.dimensionBoundary?.column) {
            return;
        }
        this.clearDimensionFeedback();
        this.dimensionBoundary = boundary;
        if (boundary) {
            this.dimensionHoverTimer = window.setTimeout(() => {
                this.dimensionHoverTimer = undefined;
                this.renderDimensionGuide();
            }, 200);
        }
    }

    private clearDimensionFeedback() {
        clearTimeout(this.dimensionHoverTimer);
        this.dimensionHoverTimer = undefined;
        this.dimensionBoundary = undefined;
        this.dimensionPointer = undefined;
        this.dimensionDragging = false;
        this.dimensionGuide.classList.add("fn__none");
        this.resizeLabel.classList.add("fn__none");
    }

    private renderDimensionGuide() {
        const boundary = this.dimensionBoundary;
        this.dimensionGuide.classList.add("fn__none");
        if (!boundary?.table.isConnected || boundary.row && !boundary.row.isConnected || this.protyle.disabled ||
            this.protyle.element.closest(".fn__none, [inert]")) {
            return;
        }
        if (boundary.tableHeight) {
            const edge = this.getTableHeightResizeEdge(boundary.table);
            if (!edge) {
                return;
            }
            this.dimensionGuide.className = "protyle-table-control__height-guide";
            this.dimensionGuide.style.left = `${edge.left}px`;
            this.dimensionGuide.style.top = `${edge.bottom}px`;
            this.dimensionGuide.style.width = `${edge.width}px`;
            this.dimensionGuide.style.height = "";
            return;
        }
        const viewport = this.getTableGridViewportRect(boundary.table);
        const row = boundary.row?.getBoundingClientRect();
        const column = !row && this.getColumnRect(boundary.table, this.gridCache.get(boundary.table).grid, boundary.column);
        if (viewport.right <= viewport.left || viewport.bottom <= viewport.top ||
            row && (row.bottom < viewport.top || row.bottom > viewport.bottom + 1) ||
            column && (column.right < viewport.left || column.right > viewport.right + 1) || !row && !column) {
            return;
        }
        const pointer = this.dimensionPointer;
        // 输入和删除可使边界离开静止的指针，悬停反馈只在当前命中范围内显示。
        if (!this.dimensionDragging && pointer && (row ?
            Math.abs(pointer.y - row.bottom) > 4 || pointer.x < viewport.left || pointer.x > viewport.right :
            Math.abs(pointer.x - column.right) > 4 || pointer.y < viewport.top || pointer.y > viewport.bottom)) {
            this.clearDimensionFeedback();
            return;
        }
        this.dimensionGuide.className = row ? "protyle-table-control__height-guide" : "protyle-table-control__width-guide";
        this.dimensionGuide.style.left = `${row ? viewport.left : column.right}px`;
        this.dimensionGuide.style.top = `${row ? row.bottom : viewport.top}px`;
        this.dimensionGuide.style.width = row ? `${viewport.width}px` : "";
        this.dimensionGuide.style.height = row ? "" : `${viewport.height}px`;
    }

    private showDimensionFeedback(boundary: ITableDimensionBoundary, value: number, x: number, y: number) {
        clearTimeout(this.dimensionHoverTimer);
        this.dimensionHoverTimer = undefined;
        this.dimensionDragging = true;
        this.dimensionBoundary = boundary;
        if (!this.touch) {
            [this.rowHandle, this.columnHandle, this.cellHandle, this.rowResizeHandle, this.tableHeightResizeHandle,
                this.addRowButton, this.addColumnButton, this.addBothButton].forEach(item => item.classList.add("fn__none"));
        }
        this.renderDimensionGuide();
        this.resizeLabel.textContent = `${value}px`;
        this.resizeLabel.classList.remove("fn__none");
        const viewport = window.visualViewport;
        const left = viewport?.offsetLeft || 0;
        const top = viewport?.offsetTop || 0;
        const right = left + (viewport?.width || window.innerWidth);
        const bottom = top + (viewport?.height || window.innerHeight);
        this.setPosition(this.resizeLabel,
            Math.max(left + 4, Math.min(x - 12 - this.resizeLabel.offsetWidth, right - this.resizeLabel.offsetWidth - 4)),
            Math.max(top + 4, Math.min(y - (this.touch ? 48 : 12) - this.resizeLabel.offsetHeight,
                bottom - this.resizeLabel.offsetHeight - 4)));
    }

    private getTableViewportRect(table: HTMLTableElement) {
        const tableRect = table.getBoundingClientRect();
        const wrapperRect = table.parentElement.getBoundingClientRect();
        const contentRect = (this.protyle.contentElement || this.protyle.element).getBoundingClientRect();
        return intersectRects(tableRect, wrapperRect, contentRect);
    }

    private getTableHeightResizeEdge(table: HTMLTableElement) {
        const wrapperRect = table.parentElement.getBoundingClientRect();
        const contentRect = (this.protyle.contentElement || this.protyle.element).getBoundingClientRect();
        const visibleTable = intersectRects(table.getBoundingClientRect(), wrapperRect, contentRect);
        if (visibleTable.width > 0 && visibleTable.height > 0 && wrapperRect.bottom <= contentRect.bottom) {
            return {left: visibleTable.left, width: visibleTable.width, bottom: wrapperRect.bottom};
        }
    }

    private getTableAddRowEdge(table: HTMLTableElement) {
        const scroller = table.parentElement;
        const scrollerBottom = scroller.getBoundingClientRect().bottom;
        return scroller.parentElement.matches(scrollableTableSelector) ? scrollerBottom :
            Math.max(table.getBoundingClientRect().bottom, scrollerBottom);
    }

    private getTableAddColumnControlEdge(table: HTMLTableElement, tableRight: number, visibleRight: number,
                                         contentRight: number, controlSize = TABLE_ADD_CONTROL_THICKNESS) {
        const scroller = table.parentElement;
        if (scroller.parentElement.matches(scrollableTableSelector) && scroller.scrollHeight > scroller.clientHeight) {
            const scrollerRight = scroller.getBoundingClientRect().right;
            return getTableAddColumnEdge(scrollerRight, scrollerRight, contentRight, controlSize);
        }
        return getTableAddColumnEdge(tableRight, visibleRight, contentRight, controlSize);
    }

    private getDesktopAddControls(table: HTMLTableElement, gridRect: ITableControlRect, viewport: ITableControlRect,
                                  content: ITableControlRect) {
        const viewportBounds = this.getTableViewportRect(table);
        const scrollbarTop = getTableHorizontalScrollbarTop(table.parentElement);
        const tableBounds = scrollbarTop === undefined || scrollbarTop >= viewportBounds.bottom ? viewportBounds :
            intersectRects(viewportBounds, {...viewportBounds, bottom: scrollbarTop});
        let rowEdge = this.getTableAddRowEdge(table);
        const columnEdge = this.getTableAddColumnControlEdge(table, gridRect.right, viewport.right, Infinity);
        let rowLimit = content.bottom;
        let columnLimit = content.right;
        // 下方和右侧的相邻块限制浮动条的命中范围，编辑器不为浮动条保留布局空间。
        for (let block = table.closest<HTMLElement>('[data-type="NodeTable"]');
             block && block !== this.wysiwygElement; block = block.parentElement) {
            for (let next = block.nextElementSibling; next; next = next.nextElementSibling) {
                if (!next.hasAttribute("data-node-id")) {
                    continue;
                }
                const rect = next.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) {
                    continue;
                }
                if (rect.bottom > rowEdge && rect.top >= tableBounds.top &&
                    rect.left < tableBounds.right && rect.right > tableBounds.left) {
                    rowLimit = Math.min(rowLimit, rect.top);
                }
                if (rect.right > columnEdge && rect.left >= tableBounds.left &&
                    rect.top < tableBounds.bottom && rect.bottom > tableBounds.top) {
                    columnLimit = Math.min(columnLimit, rect.left);
                }
                break;
            }
        }
        let row: ReturnType<typeof getTableAddControlAxis>;
        if (viewport.width > 0 && rowEdge >= content.top && rowEdge <= content.bottom + 1) {
            row = getTableAddControlAxis(rowEdge, scrollbarTop === undefined ? tableBounds.top : rowEdge, rowLimit);
            if (scrollbarTop !== undefined) {
                // 横向滚动条不参与新增行的命中，外侧放不下时把整条移到滚动条上方。
                if (row) {
                    rowEdge += TABLE_ADD_EDGE_TRIGGER_SIZE;
                } else {
                    rowEdge = scrollbarTop;
                    row = getTableAddControlAxis(rowEdge, tableBounds.top, Math.min(rowLimit, scrollbarTop));
                }
            }
        }
        return {
            tableBounds,
            rowEdge,
            columnEdge,
            row,
            column: viewport.height > 0 && columnEdge >= viewport.left ?
                getTableAddControlAxis(columnEdge, tableBounds.left, columnLimit) : undefined,
        };
    }

    private getTableGridViewportRect(table: HTMLTableElement, gridRect = getTableGridRect(table)) {
        return intersectRects(this.getTableViewportRect(table), gridRect);
    }

    private getColumnRect(table: HTMLTableElement, grid: ITableGrid, index: number) {
        if (index === 0 && table.hasAttribute(Constants.TABLE_PINNED_COLUMN_ACTIVE)) {
            const pinned = grid.cellInfos.find(({cell}) => cell.isConnected && cell.hasAttribute(Constants.TABLE_PINNED_COLUMN_CELL));
            if (pinned) {
                return pinned.cell.getBoundingClientRect();
            }
        }
        const column = table.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col")[index];
        const columnRect = column?.getBoundingClientRect();
        const tableRect = table.getBoundingClientRect();
        if (columnRect?.width > 0 && columnRect.right > tableRect.left && columnRect.left < tableRect.right) {
            return columnRect;
        }
        const info = grid.cellInfos.find(item => item.col === index && item.colspan === 1) ||
            grid.cellInfos.find(item => item.col <= index && item.col + item.colspan > index);
        if (!info) {
            return;
        }
        const cellRect = info.cell.getBoundingClientRect();
        if (info.colspan === 1) {
            return cellRect;
        }
        const width = cellRect.width / info.colspan;
        const left = cellRect.left + width * (index - info.col);
        return {
            left,
            top: cellRect.top,
            right: left + width,
            bottom: cellRect.bottom,
            width,
            height: cellRect.height,
        };
    }

    private getEdgeHover(clientX: number, clientY: number, fromControl: boolean) {
        const candidates: ITableEdgeHover[] = [];
        const tables = new Set<HTMLTableElement>();
        const addTables = (element: Element) => {
            const node = element?.closest('[data-type="NodeTable"]');
            if (node && this.wysiwygElement.contains(node)) {
                node.querySelectorAll<HTMLTableElement>("table").forEach(table => tables.add(table));
            }
        };
        // 添加按钮位于表格右侧和下方，命中范围向内探测即可定位候选表格，避免扫描整篇文档。
        const reach = TABLE_ADD_CONTROL_GAP + TABLE_ADD_CONTROL_THICKNESS + 1;
        for (const dx of [0, reach]) {
            for (const dy of [0, reach]) {
                addTables(this.wysiwygElement.ownerDocument.elementFromPoint(clientX - dx, clientY - dy));
            }
        }
        addTables(this.hoverCell);
        const contentRect = tables.size ? (this.protyle.contentElement || this.protyle.element).getBoundingClientRect() : undefined;
        tables.forEach(table => {
            if (table.closest(".protyle-custom, .mindmap-view__preview-block")) {
                return;
            }
            const gridRect = getTableGridRect(table);
            const viewportRect = this.getTableGridViewportRect(table, gridRect);
            const {row, column, rowEdge, columnEdge, tableBounds} =
                this.getDesktopAddControls(table, gridRect, viewportRect, contentRect);
            const hit = (coordinate: number, edge: number, axis: typeof row) => axis && coordinate < axis.end &&
                (fromControl ? coordinate >= Math.min(edge, axis.start) :
                    coordinate >= Math.min(edge, axis.end) - TABLE_ADD_EDGE_TRIGGER_SIZE);
            const nearRow = hit(clientY, rowEdge, row);
            const nearColumn = hit(clientX, columnEdge, column);
            if (!nearRow && !nearColumn) {
                return;
            }
            const cell = this.gridCache.get(table).grid.cellInfos[0]?.cell;
            if (!cell) {
                return;
            }
            if (nearRow && nearColumn) {
                candidates.push({cell, type: "add-both", distance: -1});
            } else if (nearColumn && clientY >= tableBounds.top && clientY <= tableBounds.bottom) {
                candidates.push({cell, type: "add-column", distance: Math.abs(clientX - columnEdge)});
            } else if (nearRow && clientX >= tableBounds.left && clientX <= tableBounds.right) {
                candidates.push({cell, type: "add-row", distance: Math.abs(clientY - rowEdge)});
            }
        });
        candidates.sort((a, b) => a.distance - b.distance);
        return candidates[0];
    }

    private appendSelectionRect(rect: ITableControlRect, viewportRect: ITableControlRect,
                                gridRect: ITableControlRect) {
        const visibleRect = intersectRects(rect, viewportRect);
        if (visibleRect.width === 0 || visibleRect.height === 0) {
            return;
        }
        let selectionElement = this.selectionElements[this.selectionElementIndex];
        if (!selectionElement) {
            selectionElement = document.createElement("div");
            selectionElement.className = "protyle-table-control__selection";
            this.element.append(selectionElement);
            this.selectionElements.push(selectionElement);
        }
        this.selectionElementIndex++;
        selectionElement.classList.remove("fn__none");
        selectionElement.style.left = `${visibleRect.left}px`;
        selectionElement.style.top = `${visibleRect.top}px`;
        selectionElement.style.width = `${visibleRect.width}px`;
        selectionElement.style.height = `${visibleRect.height}px`;
        const radius = "var(--b3-border-radius-s)";
        const touches = (edge: number, target: number) => Math.abs(edge - target) < 1;
        const top = touches(rect.top, gridRect.top) && touches(visibleRect.top, rect.top);
        const right = touches(rect.right, gridRect.right) && touches(visibleRect.right, rect.right);
        const bottom = touches(rect.bottom, gridRect.bottom) && touches(visibleRect.bottom, rect.bottom);
        const left = touches(rect.left, gridRect.left) && touches(visibleRect.left, rect.left);
        selectionElement.style.borderRadius = [
            top && left ? radius : "0",
            top && right ? radius : "0",
            bottom && right ? radius : "0",
            bottom && left ? radius : "0",
        ].join(" ");
    }

    private positionCellHandle(rect: ITableControlRect, viewportRect: ITableControlRect) {
        const visibleRect = intersectRects(rect, viewportRect);
        if (visibleRect.width === 0 || visibleRect.height === 0) {
            return;
        }
        this.cellHandle.classList.remove("fn__none");
        this.cellHandle.style.left = `${visibleRect.right - 0.5}px`;
        this.cellHandle.style.top = `${Math.round(visibleRect.top + visibleRect.height / 2)}px`;
    }

    private renderDesktopAddControls({row, column, tableBounds}: ReturnType<TableControl["getDesktopAddControls"]>,
                                     mode: TableAddControlType, active = false) {
        const thickness = TABLE_ADD_CONTROL_THICKNESS;
        const half = thickness / 2;
        const place = (button: HTMLButtonElement, x: number, y: number, width: number, height: number,
                       overlapsTable = false) => {
            button.classList.remove("fn__none");
            button.classList.toggle("protyle-table-control__add--active", active);
            button.classList.toggle("protyle-table-control__add--overlap", !active && overlapsTable);
            button.style.width = `${width}px`;
            button.style.height = `${height}px`;
            this.setPosition(button, x, y);
        };
        if (row && (mode === "add-row" || mode === "add-both")) {
            place(this.addRowButton, tableBounds.left + tableBounds.width / 2, row.start + half,
                tableBounds.width, thickness, row.start < tableBounds.bottom);
        }
        if (column && (mode === "add-column" || mode === "add-both")) {
            place(this.addColumnButton, column.start + half, tableBounds.top + tableBounds.height / 2,
                thickness, tableBounds.height, column.start < tableBounds.right);
        }
        if (row && column && mode === "add-both") {
            place(this.addBothButton, column.start + half, row.start + half, thickness, thickness);
        }
    }

    private renderResize() {
        const state = this.resizeState;
        if (!state) {
            return;
        }
        const [addRowButton, addColumnButton, addBothButton] = this.touch?.renderResize() ||
            [this.addRowButton, this.addColumnButton, this.addBothButton];
        [this.rowHandle, this.columnHandle, this.cellHandle, addRowButton, addColumnButton,
            addBothButton].forEach(item => {
            item?.classList.add("fn__none");
            item?.classList.remove("protyle-table-control__add--active");
        });
        this.selectionElements.forEach(item => item.classList.add("fn__none"));
        const gridRect = getTableGridRect(state.table);
        const viewportRect = this.getTableGridViewportRect(state.table, gridRect);
        const contentRect = (this.protyle.contentElement || this.protyle.element).getBoundingClientRect();
        if (this.touch) {
            this.renderTouchResize(state, gridRect, viewportRect, contentRect, [addRowButton, addColumnButton, addBothButton]);
        } else {
            const mode = state.mode === "row" ? "add-row" : state.mode === "column" ? "add-column" : "add-both";
            this.renderDesktopAddControls(this.getDesktopAddControls(state.table, gridRect, viewportRect, contentRect), mode, true);
        }
        this.resizeLabel.textContent = `${state.targetRows} × ${state.targetColumns}`;
        this.resizeLabel.style.left = `${Math.round(state.pointerX + 12)}px`;
        this.resizeLabel.style.top = `${Math.round(state.pointerY + 12)}px`;
        this.resizeLabel.classList.remove("fn__none");
    }

    private renderTouchResize(state: IResizeState, gridRect: ITableControlRect, viewportRect: ITableControlRect,
                              contentRect: ITableControlRect, [addRowButton, addColumnButton, addBothButton]: HTMLButtonElement[]) {
        const tableViewportRect = this.getTableViewportRect(state.table);
        const addRowEdge = this.getTableAddRowEdge(state.table);
        const controlSize = TABLE_TOUCH_ADD_CONTROL_THICKNESS;
        const addColumnEdge = this.getTableAddColumnControlEdge(state.table, gridRect.right, viewportRect.right,
            Math.min(contentRect.right, window.innerWidth), controlSize);
        const rowControlCenter = getTableResizeControlCenter(addRowEdge, contentRect.top, contentRect.bottom,
            controlSize, TABLE_ADD_CONTROL_GAP);
        const columnControlVisible = viewportRect.width > 0 && viewportRect.height > 0 &&
            addColumnEdge >= viewportRect.left;
        if (addRowButton && (state.mode === "row" || state.mode === "both")) {
            addRowButton.classList.remove("fn__none");
            addRowButton.classList.add("protyle-table-control__add--active");
            addRowButton.style.width = `${Math.max(0, tableViewportRect.width)}px`;
            addRowButton.style.height = `${controlSize}px`;
            this.setPosition(addRowButton, tableViewportRect.left + tableViewportRect.width / 2, rowControlCenter);
        }
        if (addColumnButton && (state.mode === "column" || state.mode === "both") && columnControlVisible) {
            addColumnButton.classList.remove("fn__none");
            addColumnButton.classList.add("protyle-table-control__add--active");
            addColumnButton.style.width = `${controlSize}px`;
            addColumnButton.style.height = `${Math.max(0, tableViewportRect.height)}px`;
            this.setPosition(addColumnButton,
                addColumnEdge + TABLE_ADD_CONTROL_GAP + controlSize / 2,
                tableViewportRect.top + tableViewportRect.height / 2);
        }
        if (addBothButton && state.mode === "both" && columnControlVisible) {
            addBothButton.classList.remove("fn__none");
            addBothButton.classList.add("protyle-table-control__add--active");
            addBothButton.style.width = `${controlSize}px`;
            addBothButton.style.height = `${controlSize}px`;
            this.setPosition(addBothButton,
                addColumnEdge + TABLE_ADD_CONTROL_GAP + controlSize / 2,
                rowControlCenter);
        }
    }

    private clearPinnedTableFrame(action: HTMLElement) {
        ["--b3-table-frame-left", "--b3-table-frame-top", "--b3-table-frame-width",
            "--b3-table-frame-height", "--b3-table-frame-clip"].forEach(name => action.style.removeProperty(name));
    }

    private renderPinnedTableFrames() {
        const actions = new Set<HTMLElement>();
        const resizeTargets = new Set<HTMLElement>();
        this.wysiwygElement.querySelectorAll(scrollableTableSelector).forEach(node => {
            const table = node.querySelector<HTMLTableElement>(":scope > div:first-child > table");
            if (!table) {
                return;
            }
            const viewport = table.parentElement;
            applyTableHeight(node, viewport);
            if (table.closest(".protyle-custom, .mindmap-view__preview-block")) {
                return;
            }
            resizeTargets.add(table);
            resizeTargets.add(viewport);
            if (node.getAttribute("custom-pinthead") !== "true") {
                return;
            }
            const action = table.nextElementSibling as HTMLElement;
            if (!action?.classList.contains("protyle-action__table")) {
                return;
            }
            actions.add(action);
            const tableRect = table.getBoundingClientRect();
            const actionRect = action.getBoundingClientRect();
            const viewportRect = viewport.getBoundingClientRect();
            const scaleX = tableRect.width / (table.offsetWidth || tableRect.width) || 1;
            const scaleY = tableRect.height / (table.offsetHeight || tableRect.height) || 1;
            const left = (tableRect.left - actionRect.left) / scaleX + table.clientLeft;
            const top = (tableRect.top - actionRect.top) / scaleY + table.clientTop;
            const width = table.clientWidth;
            const height = table.clientHeight;
            // 按绘制比例将滚动视口内沿换算为相对遮罩的坐标。
            const viewportLeft = (viewportRect.left - tableRect.left) / scaleX + viewport.clientLeft - table.clientLeft;
            const viewportTop = (viewportRect.top - tableRect.top) / scaleY + viewport.clientTop - table.clientTop;
            const clip = [viewportTop, width - viewportLeft - viewport.clientWidth,
                height - viewportTop - viewport.clientHeight, viewportLeft];
            action.style.setProperty("--b3-table-frame-left", `${left}px`);
            action.style.setProperty("--b3-table-frame-top", `${top}px`);
            action.style.setProperty("--b3-table-frame-width", `${width}px`);
            action.style.setProperty("--b3-table-frame-height", `${height}px`);
            action.style.setProperty("--b3-table-frame-clip", `inset(${clip.map(inset => `${Math.max(0, inset)}px`).join(" ")})`);
        });
        this.pinnedTableActions.forEach(action => {
            if (!actions.has(action)) {
                this.clearPinnedTableFrame(action);
            }
        });
        this.pinnedTableResizeTargets.forEach(target => {
            if (!resizeTargets.has(target)) {
                this.pinnedTableResizeObserver.unobserve(target);
            }
        });
        resizeTargets.forEach(target => {
            if (!this.pinnedTableResizeTargets.has(target)) {
                this.pinnedTableResizeObserver.observe(target);
            }
        });
        this.pinnedTableActions = actions;
        this.pinnedTableResizeTargets = resizeTargets;
    }

    private renderRowBoundary(visible: boolean) {
        const boundary = this.rowBoundary;
        this.rowResizeHandle.classList.add("fn__none");
        if (!visible || this.touch || this.protyle.disabled || !boundary?.row.isConnected || this.dragState || this.resizeState) {
            return;
        }
        const table = boundary.cell.closest("table");
        const viewport = this.getTableGridViewportRect(table);
        const rect = boundary.row.getBoundingClientRect();
        if (rect.bottom <= viewport.top || rect.bottom > viewport.bottom + 1 || viewport.right <= viewport.left) {
            return;
        }
        this.setPosition(this.rowResizeHandle, (viewport.left + viewport.right) / 2, rect.bottom);
        this.rowResizeHandle.style.width = `${viewport.right - viewport.left}px`;
        this.rowResizeHandle.classList.remove("fn__none");
    }

    private renderTableHeightResizeHandle(table: HTMLTableElement, visible: boolean) {
        if (!visible || !table?.isConnected) {
            return;
        }
        if (this.dragState || this.resizeState) {
            return;
        }
        const edge = this.getTableHeightResizeEdge(table);
        if (!edge) {
            return;
        }
        this.tableHeightResizeTable = table;
        const scrollbarTop = this.touch ? undefined : getTableHorizontalScrollbarTop(table.parentElement);
        const handle = this.tableHeightResizeHandle;
        handle.classList.toggle("protyle-table-control__table-height--scrollbar", scrollbarTop !== undefined);
        // 缩放后按物理像素对齐表格底边，避免取整到 CSS 像素时短线上下偏移。
        const ratio = window.devicePixelRatio || 1;
        const top = scrollbarTop === undefined ? Math.round(edge.bottom * ratio) / ratio : Math.floor(scrollbarTop);
        handle.style.left = `${Math.round(edge.left + edge.width / 2)}px`;
        handle.style.top = `${top}px`;
        handle.classList.remove("fn__none");
    }

    private render() {
        this.tableHeightResizeHandle.classList.add("fn__none");
        this.tableHeightResizeTable = undefined;
        this.renderPinnedTableFrames();
        const hoverCell = this.hoverCell?.isConnected ? this.hoverCell : undefined;
        const addingAtEdge = !this.touch && !!hoverCell && !!this.hoverType && this.hoverType !== "cell";
        if (this.dimensionDragging || (!addingAtEdge && this.dimensionHoverTimer === undefined)) {
            this.renderDimensionGuide();
        } else if (addingAtEdge) {
            this.dimensionGuide.classList.add("fn__none");
        }
        if (this.dimensionDragging) {
            return;
        }
        this.renderRowBoundary(!addingAtEdge);
        this.touch?.render();
        if (this.resizeState?.dragging && this.resizeState.table.isConnected) {
            this.renderResize();
            return;
        }
        const caretCell = this.caretCell?.isConnected ? this.caretCell : undefined;
        const selectionCell = this.selection?.mode !== "cell" && this.selection?.activeCell?.isConnected ?
            this.selection.activeCell : undefined;
        const cell = hoverCell || caretCell || selectionCell;
        const node = getTableNode(cell);
        const table = cell?.closest("table") as HTMLTableElement;
        const visible = !!cell && !!node && !!table && !this.protyle.disabled;
        this.renderTableHeightResizeHandle(table, visible && !addingAtEdge);
        [this.rowHandle, this.columnHandle, this.cellHandle, this.addRowButton, this.addColumnButton,
            this.addBothButton].forEach(item => {
            item.classList.add("fn__none");
            item.classList.remove("protyle-table-control__add--active");
        });
        if (!this.columnResizeCleanup && !this.rowResizeCleanup && !this.tableHeightResizeCleanup) {
            this.resizeLabel.classList.add("fn__none");
        }
        if (visible && !this.touch) {
            const gridRect = getTableGridRect(table);
            const viewportRect = this.getTableGridViewportRect(table, gridRect);
            const cached = this.gridCache.get(table);
            const grid = this.selection?.table === table && this.selectionGrid ? this.selectionGrid : cached.grid;
            const cellInfo = grid === cached.grid ? cached.cells.get(cell) : grid.cellInfos.find(item => item.cell === cell);
            const rowIndex = cellInfo?.row;
            const rowRect = typeof rowIndex === "number" ? cell.parentElement.getBoundingClientRect() : undefined;
            const visibleRowRect = rowRect ? intersectRects(rowRect, viewportRect) : undefined;
            const columnIndex = cellInfo?.col;
            const columnRect = typeof columnIndex === "number" ?
                this.getColumnRect(table, grid, columnIndex) : undefined;
            const visibleColumnRect = columnRect ? intersectRects(columnRect, viewportRect) : undefined;
            // 虚拟窗口的跨列占位行不属于合并单元格，操作前会恢复完整网格。
            const merged = !table.hasAttribute(TABLE_VIRTUAL_ID) &&
                (grid === cached.grid ? cached.merged : grid.cellInfos.some(info => info.rowspan > 1 || info.colspan > 1));
            this.rowHandle.classList.toggle("protyle-table-control__handle--drag-disabled", merged ||
                (this.selection?.table === table && this.selection.mode === "row" &&
                    this.selection.indexes.size > 1 && this.selection.indexes.has(0)));
            this.columnHandle.classList.toggle("protyle-table-control__handle--drag-disabled", merged);
            if (hoverCell && this.hoverType === "cell" && cellInfo?.col === 0 &&
                visibleRowRect?.width > 0 && visibleRowRect.height > 0) {
                this.rowHandle.classList.remove("fn__none");
                this.rowHandle.style.width = `${TABLE_HANDLE_THICKNESS}px`;
                this.rowHandle.style.height = `${visibleRowRect.height}px`;
                this.setPosition(this.rowHandle, viewportRect.left,
                    visibleRowRect.top + visibleRowRect.height / 2);
            }
            if (hoverCell && this.hoverType === "cell" && cellInfo?.row === 0 &&
                visibleColumnRect?.width > 0 && viewportRect.height > 0) {
                this.columnHandle.classList.remove("fn__none");
                this.columnHandle.style.width = `${visibleColumnRect.width}px`;
                this.columnHandle.style.height = `${TABLE_HANDLE_THICKNESS}px`;
                this.setPosition(this.columnHandle, visibleColumnRect.left + visibleColumnRect.width / 2,
                    viewportRect.top);
            }
            if (this.hoverType === "add-row" || this.hoverType === "add-column" || this.hoverType === "add-both") {
                const contentRect = (this.protyle.contentElement || this.protyle.element).getBoundingClientRect();
                this.renderDesktopAddControls(this.getDesktopAddControls(table, gridRect, viewportRect, contentRect),
                    this.hoverType);
            }
        }
        if (!addingAtEdge && !this.touch && !this.dragState && !this.selection &&
            caretCell && getTableNode(caretCell) && !this.protyle.disabled) {
            const table = caretCell.closest("table") as HTMLTableElement;
            const viewportRect = table ? this.getTableGridViewportRect(table) : undefined;
            if (viewportRect) {
                this.positionCellHandle(caretCell.getBoundingClientRect(), viewportRect);
            }
        }
        this.selectionElementIndex = 0;
        this.selectionElements.forEach(item => item.classList.add("fn__none"));
        if (!this.selection?.node.isConnected) {
            this.selection = undefined;
            this.selectionGrid = undefined;
            this.selectedCells = [];
            return;
        }
        const selectionGridRect = getTableGridRect(this.selection.table);
        const selectionViewportRect = intersectRects(
            this.getTableViewportRect(this.selection.table), selectionGridRect);
        if (this.selection.mode === "row") {
            const rows = Array.from(this.selection.table.rows);
            getIndexGroups(this.selection.indexes).forEach(group => {
                const startRect = rows[group.start]?.getBoundingClientRect();
                const endRect = rows[group.end]?.getBoundingClientRect();
                if (startRect && endRect) {
                    this.appendSelectionRect({
                        left: selectionGridRect.left,
                        top: startRect.top,
                        right: selectionGridRect.right,
                        bottom: endRect.bottom,
                        width: selectionGridRect.width,
                        height: endRect.bottom - startRect.top,
                    }, selectionViewportRect, selectionGridRect);
                }
            });
        } else if (this.selection.mode === "column") {
            const grid = this.selectionGrid || buildTableGrid(this.selection.table);
            getIndexGroups(this.selection.indexes).forEach(group => {
                const startRect = this.getColumnRect(this.selection.table, grid, group.start);
                const endRect = this.getColumnRect(this.selection.table, grid, group.end);
                if (startRect && endRect) {
                    const left = Math.min(startRect.left, endRect.left);
                    const right = Math.max(startRect.right, endRect.right);
                    this.appendSelectionRect({
                        left,
                        top: selectionGridRect.top,
                        right,
                        bottom: selectionGridRect.bottom,
                        width: right - left,
                        height: selectionGridRect.height,
                    }, selectionViewportRect, selectionGridRect);
                }
            });
        } else if (this.isRectangle()) {
            const cells = this.hasVirtualCellSelection() ?
                [this.selection.anchor as HTMLTableCellElement, this.selection.activeCell] : this.getSelectedCells();
            const rects = cells.map(item => item.getBoundingClientRect());
            if (rects.length > 0) {
                const left = Math.min(...rects.map(rect => rect.left));
                const top = Math.min(...rects.map(rect => rect.top));
                const right = Math.max(...rects.map(rect => rect.right));
                const bottom = Math.max(...rects.map(rect => rect.bottom));
                const rect = {left, top, right, bottom, width: right - left, height: bottom - top};
                this.appendSelectionRect(rect, selectionViewportRect, selectionGridRect);
                if (!this.touch && !this.dragState) {
                    this.positionCellHandle(rect, selectionViewportRect);
                }
            }
        } else {
            this.getSelectedCells().forEach(item => {
                this.appendSelectionRect(item.getBoundingClientRect(), selectionViewportRect, selectionGridRect);
            });
            if (!this.touch && !this.dragState && this.selection.mode === "cell") {
                this.positionCellHandle(this.selection.activeCell.getBoundingClientRect(), selectionViewportRect);
            }
        }
    }

    private openMenu(x: number, y: number, target?: Element) {
        toggleMenu({
            target: target,
            toggle: Boolean(target),
            build: (_menu, session) => {
                if (!this.selection) {
                    return;
                }
                const menu = window.siyuan.menus.menu;

                menu.element.setAttribute("data-name", `table-${this.selection.mode}`);
                const merged = buildTableGrid(this.selection.table).cellInfos.some(info => info.rowspan > 1 || info.colspan > 1);
                const mergedSelection = this.selection.mode !== "cell" && merged;
                const rectangle = this.selection.mode !== "cell" || this.isRectangle();
                if (this.touch) {
                    menu.append(new MenuItem({
                        id: "tableSelectAll",
                        icon: "iconSelectAll",
                        label: window.siyuan.languages.selectAll,
                        click: () => {
                            const grid = buildTableGrid(this.selection.table);
                            this.selectCellRange(grid.grid[0][0], grid.grid[grid.rowCount - 1][grid.columnCount - 1]);
                        },
                    }).element);
                }
                menu.append(new MenuItem({
                    icon: "iconCopy",
                    label: window.siyuan.languages.copy,
                    disabled: !rectangle,
                    accelerator: rectangle ? undefined : window.siyuan.languages.tableRectangleSelectionRequired,
                    click: () => this.execClipboardCommand("copy"),
                }).element);
                if (this.selection.mode === "cell" && rectangle && this.getSelectedCells().length > 1) {
                    menu.append(new MenuItem({
                        id: "copyRichText",
                        label: window.siyuan.languages.copyRichText,
                        accelerator: window.siyuan.config.keymap.editor.general.copyRichText.custom,
                        click: () => this.copySelectionAsRichText(),
                    }).element);
                    menu.append(new MenuItem({
                        id: "copyPlainText",
                        label: window.siyuan.languages.copyPlainText,
                        click: () => {
                            const content = this.getSelectionClipboardContent();
                            if (content) {
                                copyPlainText(content.text);
                            }
                        },
                    }).element);
                }
                if (!this.protyle.disabled && this.selection.mode !== "cell") {
                    menu.append(new MenuItem({
                        icon: "iconCopy",
                        label: window.siyuan.languages.duplicateCopy,
                        disabled: merged,
                        action: merged ? "iconInfo" : undefined,
                        actionLabel: merged ? window.siyuan.languages.splitMergedCellTip : undefined,
                        click: () => this.duplicateRowsOrColumns(),
                    }).element);
                }
                menu.append(new MenuItem({
                    icon: "iconCut",
                    label: window.siyuan.languages.cut,
                    disabled: this.protyle.disabled || !rectangle || mergedSelection,
                    accelerator: !rectangle ? window.siyuan.languages.tableRectangleSelectionRequired : undefined,
                    action: mergedSelection ? "iconInfo" : undefined,
                    actionLabel: mergedSelection ? window.siyuan.languages.splitMergedCellTip : undefined,
                    click: () => this.execClipboardCommand("cut"),
                }).element);
                if (!this.protyle.disabled && this.selection.mode === "cell") {
                    menu.append(new MenuItem({
                        icon: "iconPaste",
                        label: window.siyuan.languages.paste,
                        click: () => this.paste(),
                    }).element);
                    menu.append(new MenuItem({
                        icon: "iconClear",
                        label: window.siyuan.languages.clear,
                        warning: true,
                        click: () => this.clearCells(),
                    }).element);
                }
                if (!this.protyle.disabled) {
                    menu.append(new MenuItem({type: "separator"}).element);
                    this.appendInsertMenus();
                    if (this.selection.mode !== "cell") {
                        if (this.selection.indexes.size === 1 && this.selection.indexes.has(0)) {
                            const headerType = this.selection.mode === "row" ? "row" : "column";
                            menu.append(new MenuItem({
                                id: headerType === "row" ? "tableHeaderRow" : "tableHeaderColumn",
                                label: headerType === "row" ? window.siyuan.languages.tableHeaderRow :
                                    window.siyuan.languages.tableHeaderColumn,
                                checked: isTableHeaderEnabled(this.selection.node, headerType),
                                click: () => toggleTableHeader(this.protyle, this.selection.node, headerType),
                            }).element);
                        }
                        if (this.selection.mode === "column") {
                            const columns = this.getSelectedColumns();
                            const fitWidth = isTableFitWidth(this.selection.node);
                            menu.append(new MenuItem({
                                id: "autoFitColWidth",
                                icon: "iconWidth",
                                label: window.siyuan.languages.autoFitColWidth,
                                disabled: fitWidth,
                                click: () => this.setSelectedColumnWidth(),
                            }).element);
                            menu.append(new MenuItem({
                                id: "distributeSelectedColWidths",
                                icon: "iconScale",
                                label: window.siyuan.languages.distributeSelectedColWidths,
                                disabled: fitWidth || columns.length < 2,
                                click: () => this.distributeSelectedColumnWidths(),
                            }).element);
                            menu.append(new MenuItem({
                                id: "useDefaultWidth",
                                label: window.siyuan.languages.useDefaultWidth,
                                disabled: fitWidth || columns.length === 0 || columns.every(column =>
                                    isDefaultTableColumnWidth(column.style.width, column.style.minWidth)),
                                click: () => this.setSelectedColumnWidth(TABLE_DEFAULT_COLUMN_WIDTH),
                            }).element);
                        } else {
                            const node = this.selection.node;
                            const rows = Array.from(this.selection.indexes).map(index => this.selection.table.rows[index]);
                            menu.append(new MenuItem({
                                id: "autoFitRowHeight",
                                label: window.siyuan.languages.autoFitRowHeight,
                                disabled: rows.every(row => !row.style.height),
                                click: () => {
                                    if (this.protyle.disabled || !node.isConnected || rows.some(row => !row.isConnected)) {
                                        return;
                                    }
                                    const oldHTML = node.outerHTML;
                                    rows.forEach(row => {
                                        row.style.removeProperty("height");
                                        if (!row.getAttribute("style")) {
                                            row.removeAttribute("style");
                                        }
                                    });
                                    updateTransaction(this.protyle, node, oldHTML);
                                    this.scheduleRender();
                                },
                            }).element);
                        }
                        menu.append(new MenuItem({type: "separator"}).element);
                    }
                    menu.append(new MenuItem({
                        icon: "iconFont",
                        label: window.siyuan.languages.fontStyle,
                        submenu: getTableCellTextStyleMenus(this.protyle, this.getSelectedCells(), () => this.scheduleRender()),
                    }).element);
                    menu.append(new MenuItem({
                        icon: "iconTheme",
                        label: window.siyuan.languages.colorPrimary,
                        submenu: this.getBackgroundMenus(),
                    }).element);
                    if (this.selection.mode === "cell") {
                        this.appendCellMenus(rectangle);
                    } else {
                        this.appendAlignmentMenu();
                        menu.append(new MenuItem({type: "separator"}).element);
                        menu.append(new MenuItem({
                            icon: "iconClear",
                            label: window.siyuan.languages.clear,
                            warning: true,
                            click: () => this.clearCells(),
                        }).element);
                        menu.append(new MenuItem({
                            icon: "iconTrashcan",
                            label: this.selection.mode === "row" ? window.siyuan.languages["delete-row"] :
                                window.siyuan.languages["delete-column"],
                            click: () => this.deleteSelection(false),
                        }).element);
                    }
                }
                session.show(() => this.touch ? menu.fullscreen() : menu.popup({x, y}));

            },
        });
    }

    private appendInsertMenus() {
        const selection = this.selection;
        const indexes = Array.from(selection.indexes).sort((a, b) => a - b);
        const grid = this.selectionGrid || buildTableGrid(selection.table);
        if (this.selection.mode === "row") {
            const above = indexes[0];
            const below = indexes[indexes.length - 1] + 1;
            const canInsertAbove = this.canInsertAtBoundary(grid, "row", above);
            const canInsertBelow = this.canInsertAtBoundary(grid, "row", below);
            if (above < (selection.table.tHead?.rows.length || 0)) {
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "insertTableHeaderRow",
                    icon: "iconBefore",
                    label: window.siyuan.languages.insertTableHeaderRow,
                    disabled: !canInsertAbove,
                    click: () => this.insertRowAt(selection.node, selection.table, above, 1, true),
                }).element);
            }
            this.appendInsertMenu("iconBefore", window.siyuan.languages.insertRowBefore, canInsertAbove, count => {
                this.insertRowAt(selection.node, selection.table, above, count);
            });
            this.appendInsertMenu("iconAfter", window.siyuan.languages.insertRowAfter, canInsertBelow, count => {
                this.insertRowAt(selection.node, selection.table, below, count);
            });
        } else if (this.selection.mode === "column") {
            const left = indexes[0];
            const right = indexes[indexes.length - 1] + 1;
            const canInsertLeft = this.canInsertAtBoundary(grid, "column", left);
            const canInsertRight = this.canInsertAtBoundary(grid, "column", right);
            this.appendInsertMenu("iconInsertLeft", window.siyuan.languages.insertColumnLeft1, canInsertLeft,
                count => {
                    this.insertColumnAt(selection.node, selection.table, left, count);
                });
            this.appendInsertMenu("iconInsertRight", window.siyuan.languages.insertColumnRight1, canInsertRight,
                count => {
                    this.insertColumnAt(selection.node, selection.table, right, count);
                });
        }
    }

    private appendInsertMenu(icon: string, label: string, canInsert: boolean, insert: (count: number) => void) {
        const inputHTML = `<span class="fn__space"></span><input type="number" step="1" min="1" value="1" placeholder="${window.siyuan.languages.enterKey}" class="b3-text-field b3-text-field--size"><span class="fn__space"></span>`;
        window.siyuan.menus.menu.append(new MenuItem({
            icon,
            label: `<div class="fn__flex" style="align-items: center;">${label.replace("${x}", inputHTML)}</div>`,
            disabled: !canInsert,
            action: canInsert ? undefined : "iconInfo",
            actionLabel: canInsert ? undefined : window.siyuan.languages.splitMergedCellTip,
            bind: element => {
                const inputElement = element.querySelector("input") as HTMLInputElement;
                const runInsert = () => {
                    insert(Math.max(1, parseInt(inputElement.value) || 1));
                    window.siyuan.menus.menu.remove();
                };
                element.addEventListener("click", () => {
                    if (document.activeElement !== inputElement) {
                        runInsert();
                    }
                });
                inputElement.addEventListener("keydown", event => {
                    if (!event.isComposing && event.key === "Enter") {
                        runInsert();
                    }
                });
            },
        }).element);
    }

    private canInsertAtBoundary(grid: ITableGrid, mode: "row" | "column", index: number) {
        return !grid.cellInfos.some(info => {
            const start = mode === "row" ? info.row : info.col;
            const span = mode === "row" ? info.rowspan : info.colspan;
            return start < index && start + span > index;
        });
    }

    private getTableHTMLWithCaret(node: HTMLElement) {
        const marker = document.createElement("wbr");
        getEditorRange(node).insertNode(marker);
        const html = node.outerHTML;
        marker.remove();
        return html;
    }

    private insertRowAt(node: HTMLElement, table: HTMLTableElement, index: number, count = 1, header = false) {
        const grid = buildTableGrid(table);
        if (!this.canInsertAtBoundary(grid, "row", index)) {
            return;
        }
        count = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
        const oldHTML = this.getTableHTMLWithCaret(node);
        const headRowCount = table.tHead?.rows.length || 0;
        const tag = index < headRowCount || index === 0 ? "th" : "td";
        const sourceRow = Math.min(index, Math.max(0, grid.rowCount - 1));
        const rows: HTMLTableRowElement[] = [];
        for (let rowIndex = 0; rowIndex < count; rowIndex++) {
            const row = document.createElement("tr");
            for (let column = 0; column < grid.columnCount; column++) {
                const cell = document.createElement(tag);
                const source = grid.grid[sourceRow]?.[column];
                const align = source?.style.textAlign || source?.getAttribute("align");
                if (align) {
                    cell.style.textAlign = align;
                }
                row.append(cell);
            }
            rows.push(row);
        }
        const reference = table.rows[index];
        if (reference) {
            reference.before(...rows);
        } else {
            (table.tBodies[0] || table.createTBody()).append(...rows);
        }
        if (index === 0) {
            normalizeTableSections(table, header ? undefined : 1);
        }
        if (rows[0]?.cells[0]) {
            const range = document.createRange();
            range.selectNodeContents(rows[0].cells[0]);
            range.collapse(true);
            focusByRange(range);
        }
        updateTransaction(this.protyle, node, oldHTML);
        this.clear();
    }

    private insertColumnAt(node: HTMLElement, table: HTMLTableElement, index: number, count = 1) {
        const grid = buildTableGrid(table);
        if (!this.canInsertAtBoundary(grid, "column", index)) {
            return;
        }
        count = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
        const oldHTML = this.getTableHTMLWithCaret(node);
        let focusCell: HTMLTableCellElement;
        Array.from(table.rows).forEach(row => {
            const reference = row.cells[index];
            for (let columnIndex = 0; columnIndex < count; columnIndex++) {
                const cell = document.createElement(row.parentElement.tagName === "THEAD" ? "th" : "td");
                if (reference) {
                    reference.before(cell);
                } else {
                    row.append(cell);
                }
                if (!focusCell) {
                    focusCell = cell;
                }
            }
        });
        const colgroup = table.querySelector(":scope > colgroup");
        if (colgroup) {
            const reference = colgroup.children[index];
            for (let columnIndex = 0; columnIndex < count; columnIndex++) {
                const column = document.createElement("col");
                column.style.minWidth = "60px";
                if (reference) {
                    reference.before(column);
                } else {
                    colgroup.append(column);
                }
            }
        }
        if (focusCell) {
            const range = document.createRange();
            range.selectNodeContents(focusCell);
            range.collapse(true);
            focusByRange(range);
        }
        updateTransaction(this.protyle, node, oldHTML);
        this.clear();
    }

    private execClipboardCommand(command: "copy" | "cut") {
        if (this.touch) {
            void this.writeTouchClipboard(command === "cut");
            return;
        }
        if (!this.selection?.activeCell.isConnected) {
            return;
        }
        const range = getEditorRange(this.selection.activeCell);
        range.selectNodeContents(this.selection.activeCell);
        range.collapse(true);
        focusByRange(range);
        document.execCommand(command);
    }

    private copySelectionAsRichText() {
        if (this.touch) {
            void this.writeTouchClipboard(false, true);
            return;
        }
        const cells = this.getSelectedCells();
        const first = cells[0];
        const last = cells[cells.length - 1];
        if (!first || !last) {
            return;
        }
        const range = document.createRange();
        range.setStart(first, 0);
        range.setEnd(last, last.childNodes.length);
        focusByRange(range);
        this.bypassClipboardEvent = true;
        try {
            this.protyle.wysiwyg.copyRichText();
        } finally {
            this.bypassClipboardEvent = false;
            getSelection()?.removeAllRanges();
        }
    }

    private async paste() {
        if (!this.selection?.activeCell.isConnected) {
            return;
        }
        const cell = this.getSelectedCells()[0] || this.selection.activeCell;
        const selection = this.selection;
        const cells = this.getSelectedCells();
        const oldHTML = selection.node.outerHTML;
        const range = getEditorRange(cell);
        range.selectNodeContents(cell);
        range.collapse(true);
        focusByRange(range);
        if (!this.touch && document.queryCommandSupported("paste")) {
            document.execCommand("paste");
        } else {
            try {
                const text = await readClipboard();
                if (this.touch && (!cell.isConnected || this.protyle.disabled || this.selection !== selection ||
                    selection.node.outerHTML !== oldHTML || !this.hasSameSelectedCells(cells))) {
                    return;
                }
                if (this.touch) {
                    focusByRange(range);
                }
                paste(this.protyle, Object.assign(text, {target: cell}));
            } catch (error) {
                console.log(error);
            }
        }
    }

    private async writeTouchClipboard(cut = false, richText = false) {
        const selection = this.selection;
        const content = this.getSelectionClipboardContent();
        if (!selection || !content || cut && (this.protyle.disabled || !this.canMutateSelection())) {
            return;
        }
        const oldHTML = selection.node.outerHTML;
        const cells = this.getSelectedCells();
        const rich = buildBlockDOMClipboardRichData(this.protyle.lute, content.textSiyuan);
        const result = await writeClipboardData({textPlain: content.text, textHTML: rich.textHTML,
            textSiyuan: richText ? undefined : rich.textSiyuan}, {fallbackToPlainText: !cut});
        if (result.status === "failed") {
            showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
            return;
        }
        // 等待剪贴板授权期间选区或内容可能变化，只有原始快照仍有效时才执行剪切。
        if (cut && this.selection === selection && selection.node.isConnected &&
            selection.node.outerHTML === oldHTML && !this.protyle.disabled && this.hasSameSelectedCells(cells)) {
            this.deleteSelection(true);
        }
    }

    private hasSameSelectedCells(cells: HTMLTableCellElement[]) {
        const current = this.getSelectedCells();
        return cells.length === current.length && cells.every((cell, index) => cell === current[index]);
    }

    private appendCellMenus(rectangle: boolean) {
        const cells = this.getSelectedCells();
        this.appendAlignmentMenu();
        const cellSelection = getTableCellSelectionIndexes(this.selection.table, cells);
        if (cellSelection.rowIndexes.length > 0 || cellSelection.columnIndexes.length > 0) {
            window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
        }
        if (cellSelection.rowIndexes.length > 0) {
            window.siyuan.menus.menu.append(new MenuItem({
                icon: "iconTrashcan",
                label: window.siyuan.languages["delete-row"],
                click: () => {
                    if (deleteTableRows(this.protyle, this.selection.node, cellSelection.rowIndexes)) {
                        this.clear();
                    }
                },
            }).element);
        }
        if (cellSelection.columnIndexes.length > 0) {
            window.siyuan.menus.menu.append(new MenuItem({
                icon: "iconTrashcan",
                label: window.siyuan.languages["delete-column"],
                click: () => {
                    if (deleteTableColumns(this.protyle, this.selection.node, cellSelection.columnIndexes)) {
                        this.clear();
                    }
                },
            }).element);
        }
        const mergedCell = cells.length === 1 && (cells[0].rowSpan > 1 || cells[0].colSpan > 1);
        if (mergedCell || cells.length > 1) {
            const mergeDisabledReason = !mergedCell && !rectangle ?
                window.siyuan.languages.tableRectangleSelectionRequired : undefined;
            window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
            window.siyuan.menus.menu.append(new MenuItem({
                icon: mergedCell ? "iconTableCellsSplit" : "iconTableCellsMerge",
                label: mergedCell ? window.siyuan.languages.cancelMerged : window.siyuan.languages.mergeCell,
                disabled: !!mergeDisabledReason,
                action: mergeDisabledReason ? "iconInfo" : undefined,
                actionLabel: mergeDisabledReason,
                click: () => mergedCell ? this.splitCell(cells[0]) : this.mergeCells(),
            }).element);
        }
    }

    private appendAlignmentMenu() {
        window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "alignment",
            icon: "iconAlignSettings",
            label: window.siyuan.languages.alignment,
            type: "submenu",
            submenu: getTableCellAlignmentMenus(this.getSelectedCells(),
                (property, value) => this.setCellStyle(property, value)),
        }).element);
    }

    private getBackgroundMenus(): IMenu[] {
        return getTableCellBackgroundMenus(this.getSelectedCells(), color => this.setCellStyle("background-color", color));
    }

    private setCellStyle(property: string, value: string) {
        if (this.protyle.disabled || !this.selection) {
            return;
        }
        setTableCellStyle(this.protyle, this.selection.node, this.getSelectedCells(), property, value);
        this.scheduleRender();
    }

    private setSelectedColumnWidth(minWidth?: number) {
        if (this.protyle.disabled || !this.selection || this.selection.mode !== "column" || isTableFitWidth(this.selection.node)) {
            return;
        }
        const oldHTML = this.selection.node.outerHTML;
        this.getSelectedColumns().forEach(column => {
            column.style.removeProperty("width");
            if (minWidth === undefined) {
                column.style.removeProperty("min-width");
            } else {
                column.style.minWidth = `${minWidth}px`;
            }
            if (!column.getAttribute("style")) {
                column.removeAttribute("style");
            }
        });
        if (this.selection.node.outerHTML !== oldHTML) {
            updateTransaction(this.protyle, this.selection.node, oldHTML);
        }
        this.scheduleRender();
    }

    private distributeSelectedColumnWidths() {
        if (this.protyle.disabled || !this.selection || this.selection.mode !== "column" || isTableFitWidth(this.selection.node)) {
            return;
        }
        const columns = this.getSelectedColumns();
        if (columns.length < 2) {
            return;
        }
        const grid = this.selectionGrid || buildTableGrid(this.selection.table);
        const widths = Array.from(this.selection.indexes).sort((a, b) => a - b).map(index =>
            this.getColumnRect(this.selection.table, grid, index)?.width || TABLE_DEFAULT_COLUMN_WIDTH);
        const width = getDistributedTableColumnWidth(widths);
        const oldHTML = this.selection.node.outerHTML;
        columns.forEach(column => {
            column.style.width = `${width}px`;
            column.style.removeProperty("min-width");
        });
        if (this.selection.node.outerHTML !== oldHTML) {
            updateTransaction(this.protyle, this.selection.node, oldHTML);
        }
        this.scheduleRender();
    }

    private getSelectedColumns() {
        if (!this.selection || this.selection.mode !== "column") {
            return [];
        }
        const columns = this.selection.table.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col");
        return Array.from(this.selection.indexes).sort((a, b) => a - b)
            .map(index => columns[index]).filter((column): column is HTMLTableColElement => !!column);
    }

    private clearCells() {
        if (this.protyle.disabled || !this.selection) {
            return;
        }
        const oldHTML = this.selection.node.outerHTML;
        // 框选没有浏览器文本选区，使用活动单元格记录撤销和重做的光标位置。
        const getFocusContext = () => {
            const range = document.createRange();
            range.selectNodeContents(this.selection.activeCell);
            range.collapse(false);
            return getUndoFocusContext(this.wysiwygElement, range, true);
        };
        const undoContext = getFocusContext();
        this.getSelectedCells().forEach(clearTableCellContent);
        if (oldHTML === this.selection.node.outerHTML) {
            return;
        }
        updateTransaction(this.protyle, this.selection.node, oldHTML, undoContext, {
            doOperations: [],
            undoOperations: [],
            context: getFocusContext(),
        });
        this.scheduleRender();
    }

    private canMutateSelection() {
        if (!this.selection) {
            return false;
        }
        if (this.selection.mode === "cell") {
            return this.isRectangle();
        }
        return !buildTableGrid(this.selection.table).cellInfos.some(info => info.rowspan > 1 || info.colspan > 1);
    }

    private deleteSelection(clearOnly: boolean) {
        if (this.protyle.disabled || !this.selection || (this.selection.mode === "cell" && !this.isRectangle())) {
            return;
        }
        if (clearOnly && this.selection.mode === "cell") {
            this.clearCells();
            return;
        }
        if (clearOnly && this.selection.mode !== "cell") {
            this.deleteRowsOrColumns();
            return;
        }
        if (this.selection.mode === "cell") {
            this.clearCells();
        } else {
            this.deleteRowsOrColumns();
        }
    }

    private deleteRowsOrColumns() {
        const selection = this.selection;
        if (selection.mode === "row") {
            deleteTableRows(this.protyle, selection.node, Array.from(selection.indexes));
        } else {
            deleteTableColumns(this.protyle, selection.node, Array.from(selection.indexes));
        }
        this.clear();
    }

    private duplicateRowsOrColumns() {
        if (this.protyle.disabled || !this.selection || this.selection.mode === "cell" || !this.canMutateSelection()) {
            return;
        }
        const selection = this.selection;
        const selected = Array.from(selection.indexes).sort((a, b) => a - b);
        const oldHTML = selection.node.outerHTML;
        if (selection.mode === "row") {
            const rows = Array.from(selection.table.rows);
            const headRowCount = selection.table.tHead?.rows.length || 1;
            const clones = selected.map(index => rows[index]?.cloneNode(true) as HTMLTableRowElement).filter(Boolean);
            const lastIndex = selected[selected.length - 1];
            const tag = lastIndex < headRowCount - 1 ? "th" : "td";
            clones.forEach(row => Array.from(row.cells).forEach(cell => replaceTableCellTag(cell, tag)));
            if (lastIndex === headRowCount - 1) {
                const body = selection.table.tBodies[0] || selection.table.createTBody();
                clones.slice().reverse().forEach(row => {
                    body.insertAdjacentElement("afterbegin", row);
                });
                selection.indexes = new Set(getRangeIndexes(headRowCount, headRowCount + clones.length - 1));
            } else {
                let lastRow = rows[lastIndex];
                clones.forEach(row => {
                    lastRow.insertAdjacentElement("afterend", row);
                    lastRow = row;
                });
                selection.indexes = new Set(getRangeIndexes(lastIndex + 1, lastIndex + clones.length));
            }
        } else {
            Array.from(selection.table.rows).forEach(row => {
                const cells = Array.from(row.cells);
                let lastCell = cells[selected[selected.length - 1]];
                selected.map(index => cells[index]?.cloneNode(true) as HTMLTableCellElement).filter(Boolean)
                    .forEach(cell => {
                        lastCell.insertAdjacentElement("afterend", cell);
                        lastCell = cell;
                    });
            });
            const columns = Array.from(selection.table.querySelectorAll("col"));
            if (columns.length > 0) {
                let lastColumn = columns[selected[selected.length - 1]];
                selected.map(index => columns[index]?.cloneNode(true) as HTMLTableColElement).filter(Boolean)
                    .forEach(column => {
                        lastColumn.insertAdjacentElement("afterend", column);
                        lastColumn = column;
                    });
            }
            const start = selected[selected.length - 1] + 1;
            selection.indexes = new Set(getRangeIndexes(start, start + selected.length - 1));
        }
        updateTransaction(this.protyle, selection.node, oldHTML);
        this.updateSelectedCells();
        const activeCell = this.selectedCells[0];
        if (activeCell) {
            selection.activeCell = activeCell;
            this.hoverCell = activeCell;
        }
        this.scheduleRender();
    }

    private mergeCells() {
        if (this.protyle.disabled || !this.selection || !this.isRectangle()) {
            return;
        }
        const grid = buildTableGrid(this.selection.table);
        const infos = grid.cellInfos.filter(info => this.selection.cells.has(info.cell))
            .sort((a, b) => a.row - b.row || a.col - b.col);
        if (infos.length < 2) {
            return;
        }
        const rowStart = Math.min(...infos.map(info => info.row));
        const rowEnd = Math.max(...infos.map(info => info.row + info.rowspan - 1));
        const colStart = Math.min(...infos.map(info => info.col));
        const colEnd = Math.max(...infos.map(info => info.col + info.colspan - 1));
        const oldHTML = this.selection.node.outerHTML;
        const first = infos[0].cell;
        mergeTableCellContents(infos.map(info => info.cell));
        infos.slice(1).forEach(info => {
            info.cell.classList.add("fn__none");
        });
        first.rowSpan = rowEnd - rowStart + 1;
        first.colSpan = colEnd - colStart + 1;
        normalizeTableSections(this.selection.table);
        updateTransaction(this.protyle, this.selection.node, oldHTML);
        renderTableCellRichElements(first);
        this.selection.cells = new Set([first]);
        this.selection.anchor = first;
        this.selection.activeCell = first;
        this.hoverCell = first;
        this.updateSelectedCells();
        this.scheduleRender();
    }

    public splitCell(cell: HTMLTableCellElement) {
        if (this.protyle.disabled || this.touch && !finishTableCellEditing(cell) ||
            !this.wysiwygElement.contains(cell) || !this.selectCellRange(cell, cell)) {
            return;
        }
        const oldHTML = this.selection.node.outerHTML;
        const info = splitTableCell(cell);
        if (!info) {
            return;
        }
        updateTransaction(this.protyle, this.selection.node, oldHTML);
        const updatedGrid = buildTableGrid(this.selection.table);
        const activeCell = updatedGrid.grid[info.row]?.[info.col];
        if (activeCell) {
            this.selection.cells = new Set([activeCell]);
            this.selection.activeCell = activeCell;
            this.hoverCell = activeCell;
        }
        this.updateSelectedCells(updatedGrid);
        this.scheduleRender();
    }

    private isTableCellEmpty(cell: HTMLTableCellElement) {
        return isTableCellContentEmpty(getTextWithoutSemanticMarkers(cell),
            !!cell.querySelector(TABLE_NON_TEXT_CONTENT_SELECTOR));
    }

    private getResizeLimits(grid: ITableGrid) {
        let minRows = 1;
        let minColumns = 1;
        const invalidRowCounts = new Set<number>();
        const invalidColumnCounts = new Set<number>();
        grid.cellInfos.forEach(info => {
            if (!this.isTableCellEmpty(info.cell)) {
                minRows = Math.max(minRows, info.row + info.rowspan);
                minColumns = Math.max(minColumns, info.col + info.colspan);
            }
            for (let count = info.row + 1; count < info.row + info.rowspan; count++) {
                invalidRowCounts.add(count);
            }
            for (let count = info.col + 1; count < info.col + info.colspan; count++) {
                invalidColumnCounts.add(count);
            }
        });
        return {minRows, minColumns, invalidRowCounts, invalidColumnCounts};
    }

    private startResize(event: PointerEvent, type: TableAddControlType) {
        const node = getTableNode(this.hoverCell);
        const table = node?.querySelector("table") as HTMLTableElement;
        if (!node || !table) {
            return;
        }
        this.cancelResize();
        const grid = buildTableGrid(table);
        if (grid.rowCount === 0 || grid.columnCount === 0) {
            return;
        }
        this.clearDimensionFeedback();
        const limits = this.getResizeLimits(grid);
        const rowSizes = Array.from(table.rows).map(row => row.getBoundingClientRect().height);
        const columnSizes = Array.from({length: grid.columnCount}, (_, index) =>
            this.getColumnRect(table, grid, index)?.width || TABLE_DEFAULT_COLUMN_WIDTH);
        const positiveRowSizes = rowSizes.filter(size => size > 0);
        const state: IResizeState = {
            mode: type === "add-row" ? "row" : type === "add-column" ? "column" : "both",
            node,
            table,
            tableHTML: table.innerHTML,
            oldHTML: this.getTableHTMLWithCaret(node),
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            pointerX: event.clientX,
            pointerY: event.clientY,
            startRows: grid.rowCount,
            startColumns: grid.columnCount,
            targetRows: grid.rowCount,
            targetColumns: grid.columnCount,
            minRows: limits.minRows,
            minColumns: limits.minColumns,
            invalidRowCounts: limits.invalidRowCounts,
            invalidColumnCounts: limits.invalidColumnCounts,
            rowSizes,
            columnSizes,
            addedRowSize: positiveRowSizes.length > 0 ? Math.min(...positiveRowSizes) :
                TABLE_ADD_CONTROL_THICKNESS,
            addedColumnSize: TABLE_DEFAULT_COLUMN_WIDTH,
            dragging: false,
        };
        this.resizeState = state;
        this.selection = undefined;
        this.selectionGrid = undefined;
        this.selectedCells = [];
        this.selectionElements.forEach(item => item.classList.add("fn__none"));
        getSelection()?.removeAllRanges();
        const move = (moveEvent: PointerEvent) => this.handleResizeMove(moveEvent);
        const up = (upEvent: PointerEvent) => {
            if (upEvent.pointerId !== state.pointerId) {
                return;
            }
            state.cleanup?.();
            this.finishResize(upEvent, type);
        };
        const cancel = (cancelEvent: PointerEvent) => {
            if (cancelEvent.pointerId !== state.pointerId) {
                return;
            }
            this.cancelResize();
        };
        state.cleanup = () => {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", up);
            document.removeEventListener("pointercancel", cancel);
            window.removeEventListener("blur", blur);
        };
        const blur = () => this.cancelResize();
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", up);
        document.addEventListener("pointercancel", cancel);
        window.addEventListener("blur", blur);
    }

    private handleResizeMove(event: PointerEvent) {
        const state = this.resizeState;
        if (!state || event.pointerId !== state.pointerId) {
            return;
        }
        const deltaX = event.clientX - state.startX;
        const deltaY = event.clientY - state.startY;
        const threshold = this.touch && event.pointerType === "touch" ? 10 : TABLE_RESIZE_DRAG_THRESHOLD;
        if (!state.dragging && Math.hypot(deltaX, deltaY) < threshold) {
            return;
        }
        event.preventDefault();
        state.dragging = true;
        state.pointerX = event.clientX;
        state.pointerY = event.clientY;
        let targetRows = state.startRows;
        let targetColumns = state.startColumns;
        if (state.mode === "row" || state.mode === "both") {
            const requestedRows = getTableResizeCount(state.startRows, deltaY, state.addedRowSize, state.rowSizes);
            targetRows = constrainTableResizeCount(requestedRows, state.startRows, state.minRows,
                state.invalidRowCounts);
        }
        if (state.mode === "column" || state.mode === "both") {
            const requestedColumns = getTableResizeCount(state.startColumns, deltaX, state.addedColumnSize,
                state.columnSizes);
            targetColumns = constrainTableResizeCount(requestedColumns, state.startColumns, state.minColumns,
                state.invalidColumnCounts);
        }
        if (targetRows !== state.targetRows || targetColumns !== state.targetColumns) {
            state.table.innerHTML = state.tableHTML;
            this.resizeTable(state.table, targetRows, targetColumns);
            state.targetRows = targetRows;
            state.targetColumns = targetColumns;
            this.hoverCell = state.table.querySelector("th, td");
        }
        this.scheduleRender();
    }

    private finishResize(event: PointerEvent, type: TableAddControlType) {
        const state = this.resizeState;
        if (!state) {
            return;
        }
        state.cleanup?.();
        if (!state.dragging) {
            this.resizeState = undefined;
            if (this.touch && !this.protyle.disabled && state.node.isConnected) {
                this.addAtEnd(type);
            }
            this.scheduleRender();
            return;
        }
        const cell = this.getResizeFocusCell(state);
        if (cell) {
            const range = document.createRange();
            range.selectNodeContents(cell);
            range.collapse(true);
            focusByRange(range);
            this.hoverCell = cell;
        }
        updateTransaction(this.protyle, state.node, state.oldHTML);
        if (state.targetColumns > state.startColumns) {
            state.table.parentElement.scrollLeft = state.table.parentElement.scrollWidth;
        }
        this.suppressAddClick = true;
        setTimeout(() => {
            this.suppressAddClick = false;
        });
        this.resizeState = undefined;
        this.resizeLabel.classList.add("fn__none");
        this.scheduleRender();
        event.preventDefault();
    }

    private cancelResize() {
        const state = this.resizeState;
        if (!state) {
            return;
        }
        state.cleanup?.();
        if (state.dragging && state.table.isConnected) {
            state.table.innerHTML = state.tableHTML;
            this.hoverCell = state.table.querySelector("th, td");
        }
        this.resizeState = undefined;
        this.resizeLabel.classList.add("fn__none");
        this.scheduleRender();
    }

    private resizeTable(table: HTMLTableElement, targetRows: number, targetColumns: number) {
        let grid = buildTableGrid(table);
        if (targetRows < grid.rowCount) {
            Array.from(table.rows).slice(targetRows).forEach(row => row.remove());
        }
        grid = buildTableGrid(table);
        if (targetColumns < grid.columnCount) {
            const cells = new Set(grid.cellInfos.filter(info => info.col >= targetColumns).map(info => info.cell));
            Array.from(table.rows).forEach(row => {
                Array.from(row.cells).forEach((cell, index) => {
                    if (cells.has(cell) || (cell.classList.contains("fn__none") && index >= targetColumns)) {
                        cell.remove();
                    }
                });
            });
            Array.from(table.querySelectorAll(":scope > colgroup > col")).slice(targetColumns)
                .forEach(column => column.remove());
        }
        grid = buildTableGrid(table);
        if (targetColumns > grid.columnCount) {
            const count = targetColumns - grid.columnCount;
            Array.from(table.rows).forEach(row => {
                const tag = row.parentElement.tagName === "THEAD" ? "th" : "td";
                for (let index = 0; index < count; index++) {
                    row.append(document.createElement(tag));
                }
            });
            const colgroup = table.querySelector(":scope > colgroup");
            if (colgroup) {
                for (let index = 0; index < count; index++) {
                    const column = document.createElement("col");
                    column.style.minWidth = `${TABLE_DEFAULT_COLUMN_WIDTH}px`;
                    colgroup.append(column);
                }
            }
        }
        grid = buildTableGrid(table);
        if (targetRows > grid.rowCount) {
            const body = table.tBodies[0] || table.createTBody();
            const sourceRow = Math.max(0, grid.rowCount - 1);
            const rows: HTMLTableRowElement[] = [];
            for (let rowIndex = grid.rowCount; rowIndex < targetRows; rowIndex++) {
                const row = document.createElement("tr");
                for (let columnIndex = 0; columnIndex < targetColumns; columnIndex++) {
                    const cell = document.createElement("td");
                    const source = grid.grid[sourceRow]?.[columnIndex];
                    const align = source?.style.textAlign || source?.getAttribute("align");
                    if (align) {
                        cell.style.textAlign = align;
                    }
                    row.append(cell);
                }
                rows.push(row);
            }
            body.append(...rows);
        }
    }

    private getResizeFocusCell(state: IResizeState) {
        const grid = buildTableGrid(state.table);
        if (state.mode === "row") {
            const row = state.targetRows > state.startRows ? state.startRows : state.targetRows - 1;
            return grid.grid[row]?.find(cell => cell);
        }
        if (state.mode === "column") {
            const column = state.targetColumns > state.startColumns ? state.startColumns :
                state.targetColumns - 1;
            return grid.grid[0]?.[column];
        }
        return grid.grid[state.targetRows - 1]?.[state.targetColumns - 1];
    }

    private addAtEnd(type: TableAddControlType) {
        const node = getTableNode(this.hoverCell);
        if (!node) {
            return;
        }
        const table = node.querySelector("table") as HTMLTableElement;
        const grid = buildTableGrid(table);
        if (type === "add-row") {
            this.insertRowAt(node, table, grid.rowCount);
        } else if (type === "add-column") {
            this.insertColumnAt(node, table, grid.columnCount);
        } else {
            const oldHTML = this.getTableHTMLWithCaret(node);
            this.resizeTable(table, grid.rowCount + 1, grid.columnCount + 1);
            const updatedGrid = buildTableGrid(table);
            const cell = updatedGrid.grid[updatedGrid.rowCount - 1]?.[updatedGrid.columnCount - 1];
            if (cell) {
                const range = document.createRange();
                range.selectNodeContents(cell);
                range.collapse(true);
                focusByRange(range);
            }
            updateTransaction(this.protyle, node, oldHTML);
            this.clear();
        }
        if (type !== "add-row") {
            table.parentElement.scrollLeft = table.parentElement.scrollWidth;
        }
    }

    private handleDragMove(event: PointerEvent) {
        if (!this.dragState || !this.selection) {
            return;
        }
        if (!this.dragState.dragging &&
            Math.hypot(event.clientX - this.dragState.startX, event.clientY - this.dragState.startY) < 4) {
            return;
        }
        this.dragState.dragging = true;
        const preview = this.updateDragPreview(event);
        if (!preview) {
            return;
        }
        const {position, viewportRect, edge} = preview;
        const grid = this.selectionGrid || buildTableGrid(this.selection.table);
        if (edge) {
            const target = edge === "start" ? 0 :
                (this.dragState.mode === "row" ? grid.rowCount : grid.columnCount);
            if (!this.getMoveTarget(target)) {
                this.dragState.target = -1;
                this.dropIndicator.classList.add("fn__none");
                return;
            }
            this.dragState.target = target;
            this.dropIndicator.classList.remove("fn__none");
            if (this.dragState.mode === "row") {
                this.dropIndicator.classList.add("protyle-table-control__drop--row");
                this.dropIndicator.classList.remove("protyle-table-control__drop--column");
                this.dropIndicator.style.left = `${viewportRect.left}px`;
                this.dropIndicator.style.top = `${edge === "start" ? viewportRect.top : viewportRect.bottom}px`;
                this.dropIndicator.style.width = `${viewportRect.width}px`;
                this.dropIndicator.style.height = "2px";
            } else {
                this.dropIndicator.classList.add("protyle-table-control__drop--column");
                this.dropIndicator.classList.remove("protyle-table-control__drop--row");
                this.dropIndicator.style.left = `${edge === "start" ? viewportRect.left : viewportRect.right}px`;
                this.dropIndicator.style.top = `${viewportRect.top}px`;
                this.dropIndicator.style.width = "2px";
                this.dropIndicator.style.height = `${viewportRect.height}px`;
            }
            return;
        }
        let cell: HTMLTableCellElement;
        if (this.dragState.mode === "row") {
            const rowIndex = Array.from(this.selection.table.rows).findIndex(row => {
                const rect = intersectRects(row.getBoundingClientRect(), viewportRect);
                return rect.height > 0 && position >= rect.top && position <= rect.bottom;
            });
            cell = grid.grid[rowIndex]?.find(item => item);
        } else {
            cell = grid.grid[0]?.find(item => {
                if (!item) {
                    return false;
                }
                const rect = intersectRects(item.getBoundingClientRect(), viewportRect);
                return rect.width > 0 && position >= rect.left && position <= rect.right;
            });
        }
        if (!cell) {
            this.dragState.target = -1;
            this.dropIndicator.classList.add("fn__none");
            return;
        }
        const info = this.dragState.cellInfos.get(cell);
        if (!info) {
            return;
        }
        const rect = this.dragState.mode === "row" ? cell.parentElement.getBoundingClientRect() : cell.getBoundingClientRect();
        const visibleRect = intersectRects(rect, viewportRect);
        if (visibleRect.width === 0 || visibleRect.height === 0) {
            this.dragState.target = -1;
            this.dropIndicator.classList.add("fn__none");
            return;
        }
        const after = this.dragState.mode === "row" ? position > rect.top + rect.height / 2 :
            position > rect.left + rect.width / 2;
        const target = (this.dragState.mode === "row" ? info.row : info.col) + (after ? 1 : 0);
        if (!this.getMoveTarget(target)) {
            this.dragState.target = -1;
            this.dropIndicator.classList.add("fn__none");
            return;
        }
        this.dragState.target = target;
        this.dropIndicator.classList.remove("fn__none");
        if (this.dragState.mode === "row") {
            this.dropIndicator.classList.add("protyle-table-control__drop--row");
            this.dropIndicator.classList.remove("protyle-table-control__drop--column");
            this.dropIndicator.style.left = `${visibleRect.left}px`;
            this.dropIndicator.style.top = `${after ? Math.min(rect.bottom, viewportRect.bottom) :
                Math.max(rect.top, viewportRect.top)}px`;
            this.dropIndicator.style.width = `${visibleRect.width}px`;
            this.dropIndicator.style.height = "2px";
        } else {
            this.dropIndicator.classList.add("protyle-table-control__drop--column");
            this.dropIndicator.classList.remove("protyle-table-control__drop--row");
            this.dropIndicator.style.left = `${after ? Math.min(rect.right, viewportRect.right) :
                Math.max(rect.left, viewportRect.left)}px`;
            this.dropIndicator.style.top = `${viewportRect.top}px`;
            this.dropIndicator.style.width = "2px";
            this.dropIndicator.style.height = `${viewportRect.height}px`;
        }
    }

    private updateDragPreview(event: PointerEvent) {
        const state = this.dragState;
        if (!state || !this.selection) {
            return;
        }
        const viewportRect = this.getTableGridViewportRect(this.selection.table);
        const start = state.mode === "column" ? viewportRect.left : viewportRect.top;
        const end = state.mode === "column" ? viewportRect.right : viewportRect.bottom;
        const minCenter = start + state.handleSize / 2;
        const maxCenter = end - state.handleSize / 2;
        const pointerOffset = state.mode === "column" ? event.clientX - state.startX : event.clientY - state.startY;
        const targetCenter = state.handleCenter + pointerOffset;
        const center = minCenter <= maxCenter ? Math.min(Math.max(targetCenter, minCenter), maxCenter) :
            (start + end) / 2;
        const edge = getTableDragEdge(targetCenter, minCenter, maxCenter);
        const offset = Math.round(center - state.handleCenter);
        const offsetX = state.mode === "column" ? offset : 0;
        const offsetY = state.mode === "row" ? offset : 0;
        const translate = `${offsetX}px ${offsetY}px`;
        const handle = state.mode === "row" ? this.rowHandle : this.columnHandle;
        handle.style.translate = translate;
        this.cellHandle.classList.add("fn__none");
        return {
            position: state.handleCenter + offset,
            viewportRect,
            edge,
        };
    }

    private clearDragPreview() {
        this.rowHandle.style.removeProperty("translate");
        this.columnHandle.style.removeProperty("translate");
    }

    private getMoveTarget(target: number) {
        if (!this.selection || this.selection.mode === "cell") {
            return;
        }
        const selected = Array.from(this.selection.indexes).sort((a, b) => a - b);
        if (this.selection.mode === "row" && selected.length > 1 && (selected.includes(0) || target === 0)) {
            return;
        }
        const adjustedTarget = target - selected.filter(index => index < target).length;
        const itemCount = this.selection.mode === "row" ? this.selection.table.rows.length :
            this.selection.table.rows[0]?.cells.length || 0;
        const indexes = Array.from({length: itemCount}, (_, index) => index);
        const moving = indexes.filter(index => selected.includes(index));
        const remaining = indexes.filter(index => !selected.includes(index));
        remaining.splice(Math.max(0, adjustedTarget), 0, ...moving);
        if (remaining.every((index, position) => index === position)) {
            return;
        }
        return {selected, adjustedTarget};
    }

    private handleDragEnd(event: PointerEvent) {
        if (!this.dragState) {
            return;
        }
        const state = this.dragState;
        this.clearDragPreview();
        this.dropIndicator.classList.add("fn__none");
        if (state.dragging && state.target >= 0) {
            this.moveSelection(state.target);
            event.preventDefault();
        }
        setTimeout(() => {
            this.dragState = undefined;
        });
    }

    private moveSelection(target: number) {
        const moveTarget = this.getMoveTarget(target);
        if (!moveTarget || !this.selection) {
            return;
        }
        const {selected, adjustedTarget} = moveTarget;
        const oldHTML = this.selection.node.outerHTML;
        if (this.selection.mode === "row") {
            const headRowCount = this.selection.table.tHead?.rows.length || 1;
            const rows = Array.from(this.selection.table.rows);
            const moving = selected.map(index => rows[index]).filter(Boolean);
            const remaining = rows.filter((row, index) => !selected.includes(index));
            remaining.splice(Math.max(0, adjustedTarget), 0, ...moving);
            const head = this.selection.table.tHead || this.selection.table.createTHead();
            const body = this.selection.table.tBodies[0] || this.selection.table.createTBody();
            head.innerHTML = "";
            body.innerHTML = "";
            remaining.forEach((row, index) => {
                Array.from(row.cells).forEach(cell => replaceTableCellTag(cell, index < headRowCount ? "th" : "td"));
                (index < headRowCount ? head : body).append(row);
            });
            const start = Math.max(0, adjustedTarget);
            this.selection.indexes = new Set(getRangeIndexes(start, start + moving.length - 1));
            this.selection.activeCell = remaining[start].cells[0];
            this.hoverCell = this.selection.activeCell;
        } else {
            Array.from(this.selection.table.rows).forEach(row => {
                const cells = Array.from(row.cells);
                const moving = selected.map(index => cells[index]).filter(Boolean);
                const remaining = cells.filter((cell, index) => !selected.includes(index));
                remaining.splice(Math.max(0, adjustedTarget), 0, ...moving);
                remaining.forEach(cell => row.append(cell));
            });
            const columns = Array.from(this.selection.table.querySelectorAll("col"));
            if (columns.length > 0) {
                const moving = selected.map(index => columns[index]).filter(Boolean);
                const remaining = columns.filter((column, index) => !selected.includes(index));
                remaining.splice(Math.max(0, adjustedTarget), 0, ...moving);
                remaining.forEach(column => column.parentElement.append(column));
            }
            this.selection.indexes = new Set(getRangeIndexes(adjustedTarget, adjustedTarget + selected.length - 1));
        }
        updateTransaction(this.protyle, this.selection.node, oldHTML);
        this.updateSelectedCells();
        this.scheduleRender();
    }

    private getSelectionClipboardContent() {
        if (!this.selection) {
            return;
        }
        let html = "";
        if (this.selection.mode === "cell") {
            if (!this.isRectangle()) {
                return false;
            }
            const grid = buildTableGrid(this.selection.table);
            const infos = grid.cellInfos.filter(info => this.selection.cells.has(info.cell));
            const rowStart = Math.min(...infos.map(info => info.row));
            const rowEnd = Math.max(...infos.map(info => info.row + info.rowspan - 1));
            const colStart = Math.min(...infos.map(info => info.col));
            const colEnd = Math.max(...infos.map(info => info.col + info.colspan - 1));
            html = getTableRangeHTML(this.selection.table, grid.grid[rowStart][colStart], grid.grid[rowEnd][colEnd]);
        } else {
            html = this.getCompressedTableHTML();
        }
        if (!html) {
            return;
        }
        const container = document.createElement("div");
        container.innerHTML = html;
        const rows = Array.from(container.querySelectorAll("tr"));
        const text = rows.map(row => Array.from(row.querySelectorAll("th, td")).filter(cell =>
            !cell.classList.contains("fn__none")).map(cell => getTableCellPlainText(cell)).join("\t")).join("\n");
        const textSiyuan = getTableClipboardBlockDOM(html);
        const textHTML = `<!--data-siyuan='${encodeBase64(textSiyuan)}'-->${removeZWJ(textSiyuan)}`;
        return {text, textSiyuan, textHTML};
    }

    private writeClipboard(event: ClipboardEvent) {
        if (!event.clipboardData) {
            return false;
        }
        const content = this.getSelectionClipboardContent();
        if (!content) {
            return false;
        }
        event.clipboardData.setData("text/plain", content.text);
        event.clipboardData.setData("text/siyuan", content.textSiyuan);
        event.clipboardData.setData("text/html", content.textHTML);
        return true;
    }

    private getCompressedTableHTML() {
        const selection = this.selection;
        if (!selection) {
            return "";
        }
        const grid = buildTableGrid(selection.table);
        const rows = selection.mode === "row" ? Array.from(selection.indexes).sort((a, b) => a - b) :
            getRangeIndexes(0, grid.rowCount - 1);
        const columns = selection.mode === "column" ? Array.from(selection.indexes).sort((a, b) => a - b) :
            getRangeIndexes(0, grid.columnCount - 1);
        if (rows.length === 0 || columns.length === 0) {
            return "";
        }
        const rowMap = new Map(rows.map((row, index) => [row, index]));
        const columnMap = new Map(columns.map((column, index) => [column, index]));
        type OutputCell = {
            cell: HTMLTableCellElement;
            row: number;
            column: number;
            rowspan: number;
            colspan: number;
        };
        const outputCells: OutputCell[] = [];
        grid.cellInfos.forEach(info => {
            const selectedRows = rows.filter(row => row >= info.row && row < info.row + info.rowspan);
            const selectedColumns = columns.filter(column => column >= info.col && column < info.col + info.colspan);
            if (selectedRows.length === 0 || selectedColumns.length === 0) {
                return;
            }
            const row = rowMap.get(selectedRows[0]);
            const column = columnMap.get(selectedColumns[0]);
            if (row === undefined || column === undefined) {
                return;
            }
            const cell = info.cell.cloneNode(true) as HTMLTableCellElement;
            cell.classList.remove("fn__none");
            if (selectedRows.length > 1) {
                cell.setAttribute("rowspan", String(selectedRows.length));
            } else {
                cell.removeAttribute("rowspan");
            }
            if (selectedColumns.length > 1) {
                cell.setAttribute("colspan", String(selectedColumns.length));
            } else {
                cell.removeAttribute("colspan");
            }
            outputCells.push({
                cell,
                row,
                column,
                rowspan: selectedRows.length,
                colspan: selectedColumns.length,
            });
        });
        if (outputCells.length === 0) {
            return "";
        }
        const outputGrid: (OutputCell | undefined)[][] = Array.from({length: rows.length},
            () => new Array(columns.length));
        const coveredSlots: boolean[][] = Array.from({length: rows.length},
            () => new Array(columns.length).fill(false));
        outputCells.sort((a, b) => a.row - b.row || a.column - b.column);
        outputCells.forEach(item => {
            outputGrid[item.row][item.column] = item;
            for (let row = item.row; row < item.row + item.rowspan; row++) {
                for (let column = item.column; column < item.column + item.colspan; column++) {
                    if (row !== item.row || column !== item.column) {
                        coveredSlots[row][column] = true;
                    }
                }
            }
        });
        let headRowCount = Math.max(1, rows.filter(row => grid.sectionOfRow[row] === "thead").length);
        let previousHeadRowCount = 0;
        while (headRowCount !== previousHeadRowCount) {
            previousHeadRowCount = headRowCount;
            outputCells.forEach(item => {
                if (item.row < headRowCount) {
                    headRowCount = Math.max(headRowCount, item.row + item.rowspan);
                }
            });
        }
        headRowCount = Math.min(headRowCount, rows.length);
        const sourceColumns = Array.from(selection.table.querySelectorAll(":scope > colgroup > col"));
        let html = "<table><colgroup>";
        columns.forEach(column => {
            html += sourceColumns[column]?.outerHTML || "<col style=\"min-width: 60px;\">";
        });
        html += "</colgroup>";
        let section = "";
        rows.forEach((_, row) => {
            const nextSection = row < headRowCount ? "thead" : "tbody";
            if (section !== nextSection) {
                if (section) {
                    html += `</${section}>`;
                }
                html += `<${nextSection}>`;
                section = nextSection;
            }
            html += getTableRowOpeningHTML(selection.table.rows[rows[row]]);
            for (let column = 0; column < columns.length; column++) {
                const item = outputGrid[row][column];
                const tag = nextSection === "thead" ? "th" : "td";
                if (item) {
                    html += replaceTableCellTag(item.cell, tag).outerHTML;
                } else if (coveredSlots[row][column]) {
                    html += `<${tag} class="fn__none"></${tag}>`;
                } else {
                    html += `<${tag}></${tag}>`;
                }
            }
            html += "</tr>";
        });
        if (section) {
            html += `</${section}>`;
        }
        return `${html}</table>`;
    }
}
