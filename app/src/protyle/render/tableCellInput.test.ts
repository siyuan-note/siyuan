import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, getNameOfDeclaration, isCallExpression, isClassDeclaration, isVariableStatement, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (source: string, queueSource: string, editorSource: string, menuSource: string,
                            transactionSource: string, copyPlainSource: string, gutterSource: string, mouseDownSource: string,
                            commandSource: string, columnResizeSource: string, protyleCSS: string) => {
    const check: typeof assert = require("node:assert/strict");
    const noop = () => {};
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const changes: {doOperations: IOperation[], undoOperations: IOperation[]}[] = [];
    const fragmentOwners = new WeakSet<IProtyle>();
    let mobile = true;
    const enteredCells: Element[] = [];
    const runtimeErrors: string[] = [];
    window.addEventListener("error", event => runtimeErrors.push(event.message));
    let gutterHidden = false;
    const gutterRenderTarget = new Function("hideElements", gutterSource + "\nreturn render;")(
        () => { gutterHidden = true; });
    const focusByRange = (range: Range) => {
        getSelection().removeAllRanges();
        getSelection().addRange(range);
    };
    Object.assign(window, {siyuan: {
        config: {editor: {markdown: {}}, keymap: {editor: {table: new Proxy({}, {get: () => ({custom: ""})}),
            general: {undo: {custom: "Ctrl+Z"}, redo: {custom: "Ctrl+Y"}}}}},
        storage: {}, languages: new Proxy({}, {get: () => "${x}"}), menus: {menu: {remove: noop}},
    }});
    const dependencies = {
        Constants: {ZWSP: "\u200b", ATTRIBUTE_EDITING: "data-editing"},
        dayjs: () => ({format: () => "20260924120000"}), isMobile: () => mobile, isIOSDevice: () => mobile,
        normalizeSemanticInlineElements: noop, removeEmptySemanticInlineElement: noop, restoreFlashcardV2Badges: noop,
        renderImageActions: noop,
        getSemanticMarkerPrefixLengthForNode: () => 0, getTextWithoutSemanticMarkers: (node: Node) => node.textContent,
        turnIntoTaskList: () => false, headingTurnIntoList: () => false, isProtyleListItemFirstParagraph: () => false,
        matchHotKey: (binding: {custom?: string}, event: KeyboardEvent) => !!binding?.custom &&
            binding.custom === event.key && event.ctrlKey && !event.altKey && !event.shiftKey && !event.isComposing,
        isNotCtrl: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey,
        mathRender: noop, highlightRender: noop, renderBlockDirection: noop, hideElements: (names: string[], protyle?: IProtyle) => {
            if (names.includes("gutter")) {
                gutterHidden = true;
            }
            if (names.includes("toolbar")) protyle?.toolbar?.element?.classList.add("fn__none");
            if (names.includes("util")) protyle?.toolbar?.subElement?.classList.add("fn__none");
        }, scrollCenter: noop, focusByRange,
        transaction: (_owner: IProtyle, doOperations: IOperation[], undoOperations: IOperation[]) => {
            changes.push({doOperations, undoOperations});
        },
        updateTransaction: (owner: IProtyle, block: Element, oldHTML: string) => {
            if (fragmentOwners.has(owner)) {
                return;
            }
            changes.push({
                doOperations: [{action: "update", id: block.getAttribute("data-node-id"), data: api.cleanTableCellRichHTML(block.outerHTML)}],
                undoOperations: [{action: "update", id: block.getAttribute("data-node-id"), data: api.cleanTableCellRichHTML(oldHTML)}],
            });
            owner.wysiwyg.lastHTMLs[block.getAttribute("data-node-id")] = api.cleanTableCellRichHTML(block.outerHTML);
        },
    };
    const api = new Function(...Object.keys(dependencies), source + "\nreturn {input, insertRow, insertRowAbove, insertColumn, " +
        "getAgentLute, configureAVRichTextLute, getTableCellEditorLute, getAVRichTextLute, getTableCellInputLute, " +
        "getTableCellRichBlockDOM, serializeTableCellRich, cleanTableCellRichHTML, renderTableCellRich, renderTableCellRichElements, buildTableGrid, " +
        "setTableCellRich, getTableCellInlineHTML, getTableCellPlainText, getSelectionOffset, focusByOffset, getTableBlockHTML, updateTableCellEditingValue, fixTable, isNativeTextSelectionHandleTouch, " +
        "updateTableCellContentLayout, captureRichCellSelection, captureRichCellSelectionAtPoint, restoreRichCellSelection, setTableCellRichEventTarget, " +
        "LargeTableVirtualizer, getTableVirtualCellIndex, getTableVirtualRowIndex, restoreTableVirtualizationDOM, finishTableCellEditing, TABLE_DEFAULT_COLUMN_WIDTH, " +
        "hasClosestBlock, hasClosestByClassName, hasClosestByTag, isInEmbedBlock, getEmbedChildOperationContext, " +
        "setTableCellRichContext, setTaskListItemMarker, nextTaskListMarker};")(...Object.values(dependencies)) as
        typeof import("../wysiwyg/input") & typeof import("../util/table") & typeof import("./setLute") &
        typeof import("./av/richText") & typeof import("./av/richTextValue") & typeof import("../util/tableCellRichLute") &
        typeof import("../util/tableCellRich") & typeof import("../util/selection") & typeof import("../util/tableVirtualizationDOM") &
        typeof import("../util/tableCellRichContext") &
        typeof import("../wysiwyg/tableVirtualization") & typeof import("../util/tableCellRichContext") & typeof import("../util/tableCellRichSelection") &
        typeof import("../util/hasClosest") & typeof import("../wysiwyg/getBlock") & typeof import("../wysiwyg/list") &
        typeof import("../wysiwyg/taskListMarker") & typeof import("../wysiwyg/nativeTextMenu") & typeof import("../util/tableColumnWidth") &
        typeof import("./tableCellRich");
    const lute = api.configureAVRichTextLute(api.getAgentLute({emojiSite: "/emojis", emojis: {},
        headingAnchor: false, listStyle: false, paragraphBeginningSpace: true, sanitize: true}));
    const Queue = new Function(queueSource + "\nreturn InputQueue;")() as new () => {
        scheduleInput: (callback: () => void | Promise<void>, delay?: number, replace?: boolean) => void,
        flushPendingInput: () => Promise<void>,
    };
    {
        const queue = new Queue();
        const calls: string[] = [];
        queue.scheduleInput(() => { calls.push("replaced"); }, 1000);
        queue.scheduleInput(async () => {
            calls.push("input");
            await tick();
            queue.scheduleInput(() => { calls.push("followup"); }, 1000);
        }, 1000);
        await queue.flushPendingInput();
        check.deepEqual(calls, ["input", "followup"]);
        await tick();
        check.deepEqual(calls, ["input", "followup"], "flushed timers must not run twice");
        queue.scheduleInput(() => { throw new Error("input failed"); });
        await check.rejects(queue.flushPendingInput(), /input failed/);
        await queue.flushPendingInput();
    }
    const fixture = () => {
        const element = document.createElement("div");
        const wysiwyg = document.createElement("div");
        wysiwyg.className = "protyle-wysiwyg";
        wysiwyg.contentEditable = "true";
        wysiwyg.innerHTML = lute.Md2BlockDOM("| **Hello** | Keep | |\n| --- | --- | --- |\n| | | |\n| | | |");
        element.appendChild(wysiwyg);
        document.body.appendChild(element);
        const table = wysiwyg.firstElementChild as HTMLElement;
        const queue = Object.assign(new Queue(), {element: wysiwyg, lastHTMLs: {[table.dataset.nodeId]: table.outerHTML}});
        const owner = {element, wysiwyg: queue, lute, contentElement: wysiwyg, options: {typewriterMode: false},
            hint: {render: noop}, toolbar: {},
            block: {rootID: "root"}, disabled: false} as unknown as IProtyle;
        const range = document.createRange();
        range.selectNodeContents(table.querySelector("th"));
        range.collapse(false);
        focusByRange(range);
        changes.length = 0;
        return {owner, queue, element, wysiwyg, table, range};
    };
    let tableExitTarget: HTMLElement;
    let adjacentCell: HTMLTableCellElement;
    const caretScrolls: {owner: IProtyle, direction: string}[] = [];
    let serializations = 0;
    let cellRuntime: {lute: Lute, restoreLuteMarkdownSyntax: (lute: Lute) => void};
    const editorDependencies = {
        ...dependencies, ...api, TABLE_CELL_INLINE_ATTRIBUTE: "data-sy-table-cell-inline",
        scheduleCaretScroll: (owner: IProtyle, direction: string) => caretScrolls.push({owner, direction}),
        serializeTableCellRich: (html: string) => {
            serializations++;
            return api.serializeTableCellRich(html);
        },
        TABLE_CELL_RICH_ATTRIBUTE: "data-sy-table-cell-rich", filterTableCellSlashMenuItems: (items: IHintData[]) => items,
        hintRef: noop, hintTag: noop, registerBuiltinSlashHint: (callback: unknown) => callback,
        getDefaultToolbar: (): string[] => [], updateOutlineCurrentBlock: noop,
        setMobileToolbarUndo: noop, setTableCellRichContext: noop, bindTableCellRichDrag: noop,
        bindLiteCodeActions: noop, highlightRender: noop, renderTableCellRichElements: noop,
        isTableCellCaretAtBoundary: () => true,
        getAdjacentRichTableCell: () => adjacentCell,
        focusEditableAtGoalX: (element: Element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            range.collapse(true);
            focusByRange(range);
            return true;
        },
        getCaretGoalX: () => 80,
        leaveRichTableCell: () => {
            if (!tableExitTarget) {
                return false;
            }
            const range = document.createRange();
            range.selectNodeContents(tableExitTarget);
            range.collapse(true);
            focusByRange(range);
            return true;
        },
        imgMenu: (protyle: IProtyle, _range: Range, image: HTMLElement) => {
            check.equal(image.closest(".protyle-wysiwyg"), image.closest(".table__cell-editor").querySelector(".protyle-wysiwyg"));
            check.ok(protyle !== tableImageOwner, "the menu must use the cell editor's transaction context");
            image.querySelector("img").setAttribute("src", "assets/changed.png");
            image.querySelector("img").setAttribute("data-src", "assets/changed.png");
            image.dispatchEvent(new Event("input", {bubbles: true}));
            imageMenus++;
        },
        getUndoFocusContext: (_element: Element, range: Range) => {
            const table = (range.startContainer as Element).closest('[data-type="NodeTable"]');
            return {undoFocusId: table.getAttribute("data-node-id"), undoFocusIndex: "0", undoFocusStart: "0", undoFocusEnd: "0"};
        },
        showMessage: (message: string) => { throw new Error(message); },
        mountProtyleLiteFragment: (host: HTMLElement, options: {
            initialBlockHTML: string, onChange: () => void, runtimeCapabilities: typeof cellRuntime,
        }) => {
            cellRuntime = options.runtimeCapabilities;
            // 保留会被 Lute 误读为正文的界面，验证输入任务与实际挂载边界的交接。
            host.innerHTML = '<div class="protyle-content"><div class="protyle-wysiwyg"></div></div>' +
                '<div class="protyle-preview">DesktopTabletMobile</div>' +
                '<div class="protyle-toolbar"><svg><use href="#iconBold"></use></svg>Font family Font Size</div>' +
                "<style>.protyle-content::highlight(search-mark-regression) {color: red;}</style>";
            const wysiwyg = host.querySelector<HTMLElement>(".protyle-wysiwyg");
            // 片段初始化先测量空编辑器，再填入正文；自动列宽会在测量时重新分配。
            host.style.setProperty("--b3-width-protyle", host.clientWidth + "px");
            wysiwyg.innerHTML = options.initialBlockHTML;
            wysiwyg.addEventListener("keydown", event => {
                if (event.key === "Enter") {
                    enteredCells.push(host.closest("th, td"));
                    event.preventDefault();
                }
            });
            const hidden = document.createElement("div");
            hidden.className = "fn__none";
            const toolbar = host.querySelector<HTMLElement>(".protyle-toolbar");
            toolbar.classList.add("fn__none");
            const subElement = document.createElement("div");
            subElement.className = "protyle-util fn__none";
            subElement.innerHTML = "<textarea></textarea>";
            host.append(subElement);
            api.updateTableCellContentLayout(host, options.initialBlockHTML);
            wysiwyg.addEventListener("input", () => options.onChange());
            const protyle = {block: {}, options: {action: []},
                toolbar: {element: toolbar, subElement}, undo: {clear: noop}} as unknown as IProtyle;
            fragmentOwners.add(protyle);
            return {
                wysiwyg, hintElement: hidden,
                protyle,
                getBlockHTML: () => wysiwyg.innerHTML, destroy: noop,
                focus: (toEnd = false) => {
                    const editables = wysiwyg.querySelectorAll<HTMLElement>('[contenteditable="true"]');
                    const editable = toEnd ? editables[editables.length - 1] : editables[0];
                    editable.focus();
                    const range = document.createRange();
                    range.selectNodeContents(editable);
                    range.collapse(!toEnd);
                    focusByRange(range);
                },
            };
        },
    };
    let snapshotParses = 0;
    const transactionDependencies = {...dependencies, ...api,
        TABLE_VIRTUAL_ID: "data-sy-table-virtual-id",
        cleanListMindmapHTML: (html: string) => html, cleanHeadingNumberHTML: (html: string) => html,
        cleanBlockSelectionModeHTML: (html: string) => html,
        getVisibleFoldHeadingHTML: (html: string) => { snapshotParses++; return html; },
        getEmbedChildOperationContext: api.getEmbedChildOperationContext,
        isInEmbedBlock: api.isInEmbedBlock,
        captureBlockSelectionModeState: noop, restoreBlockSelectionModeState: noop,
        disposeCustomBlocksInElement: noop, processRender: noop, highlightRender: noop,
        focusRestoredBlockSelectionMode: noop, syncTrackedRanges: noop, queueTransactionBatch: noop,
    };
    delete transactionDependencies.updateTransaction;
    const transactionAPI = new Function(...Object.keys(transactionDependencies),
        transactionSource + "\nreturn {updateTransaction, promiseTransaction};")(...Object.values(transactionDependencies));
    editorDependencies.updateTransaction = transactionAPI.updateTransaction;
    const {openTableCellRichEditor: open, enterTableCellRichEditor: enterCell} = new Function(...Object.keys(editorDependencies),
        editorSource + "\nreturn {openTableCellRichEditor, enterTableCellRichEditor};")(
        ...Object.values(editorDependencies)) as typeof import("./tableCellRichEditor");
    const noUI = (html: string) => check.doesNotMatch(html, /DesktopTabletMobile|Font family|Font Size|search-mark-regression|table__cell-editor/);
    const operationHTML = (operation: IOperation) => {
        check.ok(typeof operation.data === "string");
        noUI(operation.data);
        return operation.data;
    };
    const finish = async (element: HTMLElement) => {
        element.remove();
        await tick();
    };

    for (const text of ["---", "___", "***", "----", "before\n\n---"]) {
        const {owner, element, table, range} = fixture();
        const cell = table.querySelector("td");
        const host = document.createElement("div");
        host.className = "protyle-wysiwyg table__cell-editor";
        host.innerHTML = api.getTableCellRichBlockDOM(cell);
        cell.replaceChildren(host);
        const block = host.firstElementChild as HTMLElement;
        const editable = block.querySelector('[contenteditable="true"]');
        const cellEditor = {...owner, element: host, lute: api.getTableCellEditorLute(lute)};
        Object.assign(cellEditor.wysiwyg, {element: host, lastHTMLs: {[block.dataset.nodeId]: block.outerHTML}});
        api.setTableCellRichContext(cellEditor, {owner, cell, finish: noop});
        editable.textContent = text;
        range.selectNodeContents(editable);
        range.collapse(false);
        focusByRange(range);
        await api.input(cellEditor, block, range, true, new InputEvent("input", {inputType: "insertText"}));
        check.equal(host.querySelector('[data-type="NodeThematicBreak"]'), null, text);
        api.updateTableCellEditingValue(cell, api.serializeTableCellRich(host.innerHTML));
        host.remove();
        api.renderTableCellRich(cell);
        check.equal(api.getTableCellPlainText(cell), text);
        await finish(element);
    }

    for (const platform of [false, true]) {
        mobile = platform;
        for (const tag of ["th", "td"] as const) {
            const {owner, element, table} = fixture();
            owner.lute.PutEmojis({"1/b3log": "/emojis/1/b3log.png"});
            const cell = table.querySelector(tag);
            if (tag === "td") {
                api.setTableCellRich(cell, "First\n\nSecond");
            }
            await open(owner, cell);
            const editor = cell.querySelector(".protyle-wysiwyg");
            const selector = 'img.emoji[src="/emojis/1/b3log.png"]';
            const inserted = document.createElement("div");
            inserted.innerHTML = cellRuntime.lute.SpinBlockDOM(":1/b3log: ");
            check.ok(inserted.querySelector(selector), "the emoji picker resolves a custom alias in " + tag);
            cellRuntime.restoreLuteMarkdownSyntax(cellRuntime.lute);
            editor.querySelector('[contenteditable="true"]').append(inserted.querySelector(selector), "😀");
            editor.innerHTML = cellRuntime.lute.SpinBlockDOM(editor.innerHTML);
            editor.dispatchEvent(new Event("input", {bubbles: true}));
            check.equal(changes.length, 1);
            const saved = document.createElement("div");
            saved.innerHTML = operationHTML(changes[0].doOperations[0]);
            api.renderTableCellRichElements(saved);
            check.ok(saved.querySelector(tag).querySelector(selector), "the saved cell displays the emoji");
            await open(owner, table.querySelector("th:last-child"));
            await open(owner, cell);
            check.equal(cell.querySelectorAll(selector).length, 1);
            check.ok(cell.textContent.includes("😀"));
            check.ok(cell.textContent.includes(tag === "th" ? "Hello" : "Second"));
            check.ok(api.getAVRichTextLute().SpinBlockDOM(":1/b3log: ").includes(":1/b3log:"));
            await finish(element);
        }
        for (const nesting of [0, 1, 2]) {
            const {owner, element, table} = fixture();
            const tabs: HTMLElement[] = [];
            for (let depth = 0; depth < nesting; depth++) {
                const tab = document.createElement("div");
                tab.className = "tab-item";
                tab.dataset.tabsHidden = "false";
                tab.style.isolation = "isolate";
                table.before(tab);
                tab.append(table);
                tabs.push(tab);
            }
            await open(owner, table.querySelector("th"));
            const host = table.querySelector<HTMLElement>(".table__cell-editor");
            const toolbar = element.querySelector<HTMLElement>(".protyle-toolbar");
            const util = (platform ? document.body : element).querySelector<HTMLElement>(".protyle-util");
            check.equal(toolbar.parentElement, platform ? host : element);
            check.equal(util.parentElement, platform ? document.body : element);
            let bubbled = 0;
            element.addEventListener("pointerdown", () => { bubbled++; });
            toolbar.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
            check.equal(host.isConnected, true, "toolbar pointerdown retains the active cell");
            check.equal(bubbled, 0, "toolbar events must not enter the owning document editor");
            if (!platform) {
                const control = document.createElement("div");
                control.className = "protyle-table-control";
                control.style.cssText = "position:fixed;z-index:4;left:20px;top:20px;width:100px;height:100px";
                element.append(control);
                for (const overlay of [toolbar, util]) {
                    overlay.style.cssText = "position:fixed;z-index:7;left:20px;top:20px;width:100px;height:100px";
                    check.ok(overlay.contains(document.elementFromPoint(30, 30)),
                        `cell overlays cover table controls: ${nesting} ${overlay.className} ${window.innerWidth}x${window.innerHeight} ${document.elementFromPoint(30, 30)?.outerHTML}`);
                    overlay.style.display = "none";
                }
                util.style.display = "block";
                const input = util.querySelector("textarea");
                input.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
                input.focus();
                check.equal(document.activeElement, input);
                check.equal(host.isConnected, true, "format input remains in the active editor");
                input.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
                document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
                check.equal(host.isConnected, true, "overlay composition delays finishing");
                input.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
                await tick();
                check.equal(host.isConnected, false, "composition completion releases a pending finish");
                await open(owner, table.querySelector("th"));
                let undoCalls = 0;
                owner.undo = {undo: () => { undoCalls++; }} as unknown as IProtyle["undo"];
                const undoInput = element.querySelector(".protyle-util textarea");
                const undo = new KeyboardEvent("keydown", {key: "Ctrl+Z", ctrlKey: true, bubbles: true, cancelable: true});
                undoInput.dispatchEvent(undo);
                check.equal(undo.defaultPrevented, true, "overlay undo is consumed by the cell editor");
                check.equal(undoCalls, 1, "overlay undo executes exactly once in the owner document");
                check.equal(table.querySelector(".table__cell-editor"), null);
                await open(owner, table.querySelector("th"));
            }
            if (tabs.length) {
                const hiddenUtil = (platform ? document.body : element).querySelector<HTMLElement>(".protyle-util");
                const hiddenInput = hiddenUtil.querySelector("textarea");
                if (!platform) {
                    hiddenUtil.classList.remove("fn__none");
                    hiddenInput.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
                }
                tabs[0].dataset.tabsHidden = "true";
                await tick();
                if (!platform) {
                    check.equal(hiddenUtil.classList.contains("fn__none"), true, "hidden tabs dismiss overlays during composition");
                    check.ok(table.querySelector(".table__cell-editor"), "composition is retained until it finishes");
                    hiddenInput.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
                    await tick();
                }
                check.equal(table.querySelector(".table__cell-editor"), null, "hiding an ancestor tab ends cell editing");
            }
            await finish(element);
            check.equal(util.isConnected, false, "detached overlays are released on finish");
            check.equal(document.querySelector(".protyle-util"), null, "no overlay survives closing its document");
        }
        const {owner, element, table} = fixture();
        const layout = document.createElement("div");
        element.before(layout);
        layout.append(element);
        await open(owner, table.querySelector("th"));
        const util = (platform ? document.body : element).querySelector<HTMLElement>(".protyle-util");
        layout.remove();
        await tick();
        check.equal(util.isConnected, false, "removing a document layout releases its overlays");
        check.equal(document.querySelector(".protyle-util"), null);
    }

    for (const platform of [false, true]) {
        mobile = platform;
        for (const rich of [false, true]) {
            const {owner, element, table} = fixture();
            const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>("th, td"));
            if (rich) {
                cells.forEach(cell => api.setTableCellRich(cell, "**First**\n\nSecond"));
            }
            const before = api.cleanTableCellRichHTML(table.outerHTML);
            serializations = 0;
            for (const cell of cells) {
                await open(owner, cell);
            }
            check.equal(serializations, 0, "entering and switching unchanged cells skips Markdown serialization");
            check.equal(changes.length, 0, "navigation must not create document transactions");
            check.equal(api.cleanTableCellRichHTML(table.outerHTML), before, "navigation preserves stored cell content");
            const editable = cells[cells.length - 1].querySelector<HTMLElement>('[contenteditable="true"]');
            editable.textContent = "Edited";
            // A synchronous switch must save changes even before the MutationObserver callback runs.
            await open(owner, cells[0]);
            check.equal(changes.length, 1, "switching captures edits without depending on a dirty flag");
            check.equal(serializations, 2, "only the original and changed content need serialization");
            check.match(operationHTML(changes[0].doOperations[0]), /Edited/);
            await finish(element);
        }
    }
    mobile = true;

    const generalKeymap = window.siyuan.config.keymap.editor.general;
    window.siyuan.config.keymap.editor.general = {...generalKeymap,
        alignLeft: {custom: "l"}, alignCenter: {custom: "e"}, alignRight: {custom: "r"},
        undo: {custom: "z"}, redo: {custom: "y"},
    };
    for (const isMobile of [false, true]) {
        mobile = isMobile;
        for (const rich of [false, true]) {
            for (const rowIndex of [0, 1]) {
                for (const [key, alignment] of [["l", "left"], ["e", "center"], ["r", "right"]]) {
                    const {owner, element, table} = fixture();
                    const currentTable = table.querySelector("table");
                    const cell = currentTable.rows[rowIndex].cells[1];
                    if (rich) {
                        api.setTableCellRich(cell, "first\n\nsecond");
                    } else {
                        cell.textContent = "second";
                    }
                    await open(owner, cell);
                    let host = cell.querySelector<HTMLElement>(".table__cell-editor");
                    const editables = host.querySelectorAll<HTMLElement>('[contenteditable="true"]');
                    const editable = editables[editables.length - 1];
                    api.focusByOffset(editable, 1, 4);
                    const selection = api.captureRichCellSelection(host, getSelection());
                    const errors: string[] = [];
                    const onError = (error: ErrorEvent) => errors.push(error.error?.stack || error.message);
                    window.addEventListener("error", onError);
                    const event = new KeyboardEvent("keydown", {key, ctrlKey: true, bubbles: true, cancelable: true});
                    editable.dispatchEvent(event);
                    await tick();
                    window.removeEventListener("error", onError);
                    check.deepEqual(errors, []);
                    check.equal(event.defaultPrevented, true, "alignment is consumed before the inner paragraph handles it");
                    check.equal(changes.length, 1, "alignment creates one outer table transaction");
                    host = cell.querySelector<HTMLElement>(".table__cell-editor");
                    check.ok(host?.contains(getSelection().anchorNode), "alignment keeps the cell editor active");
                    check.deepEqual(api.captureRichCellSelection(host, getSelection()), selection, "alignment preserves the text selection");
                    const assertAlignment = (node: Element, expected: string) => {
                        Array.from(node.querySelector("table").rows).forEach(row => {
                            Array.from(row.cells).forEach((item, column) => {
                                check.equal(item.style.textAlign, column === 1 ? expected : "", "only the current column is aligned");
                            });
                        });
                    };
                    assertAlignment(table, alignment);
                    const change = changes[0];
                    const replay = (operation: IOperation, expected: string) => {
                        const saved = document.createElement("div");
                        saved.innerHTML = lute.SpinBlockDOM(operationHTML(operation));
                        assertAlignment(saved, expected);
                        saved.querySelectorAll("wbr").forEach(marker => marker.remove());
                        table.innerHTML = saved.firstElementChild.innerHTML;
                    };
                    owner.undo = {
                        add: noop, clear: noop,
                        undo: () => replay(change.undoOperations[0], ""),
                        redo: () => replay(change.doOperations[0], alignment),
                    };
                    host.dispatchEvent(new KeyboardEvent("keydown", {key: "z", ctrlKey: true, bubbles: true, cancelable: true}));
                    assertAlignment(table, "");
                    await open(owner, table.querySelector("table").rows[rowIndex].cells[1]);
                    host = table.querySelector<HTMLElement>(".table__cell-editor");
                    host.dispatchEvent(new KeyboardEvent("keydown", {key: "y", ctrlKey: true, bubbles: true, cancelable: true}));
                    assertAlignment(table, alignment);
                    const restoredCell = table.querySelector("table").rows[rowIndex].cells[1];
                    await open(owner, restoredCell);
                    host = restoredCell.querySelector<HTMLElement>(".table__cell-editor");
                    host.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}));
                    check.equal(restoredCell.querySelector(".table__cell-editor"), null);
                    assertAlignment(table, alignment);
                    check.equal(api.getTableCellRichBlockDOM(restoredCell).includes("second"), true, "leaving and reopening preserve the cell content");
                    check.equal(changes.length, 1, "reopening and leaving do not add content transactions");
                    await finish(element);
                }
            }
        }
        {
            const {owner, element, table} = fixture();
            const cell = table.querySelector("td");
            await open(owner, cell);
            const host = cell.querySelector<HTMLElement>(".table__cell-editor");
            const editable = host.querySelector<HTMLElement>('[contenteditable="true"]');
            editable.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
            editable.textContent = "pending composition";
            const composing = new KeyboardEvent("keydown", {key: "e", ctrlKey: true, bubbles: true, cancelable: true});
            editable.dispatchEvent(composing);
            check.equal(composing.defaultPrevented, false, "unfinished composition is not handed to the outer table");
            check.equal(cell.contains(host), true);
            check.equal(changes.length, 0);
            editable.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
            await tick();
            check.equal(changes.length, 1, "pending cell input reaches the transaction before alignment");
            editable.textContent = "pending before alignment";
            api.focusByOffset(editable, 4, 4);
            editable.dispatchEvent(new KeyboardEvent("keydown", {key: "e", ctrlKey: true, bubbles: true, cancelable: true}));
            await tick();
            check.equal(changes.length, 3, "pending content is committed before the alignment transaction");
            const saved = document.createElement("div");
            saved.innerHTML = operationHTML(changes[2].doOperations[0]);
            check.equal(saved.querySelector("td").textContent, "pending before alignment");
            check.equal(saved.querySelector<HTMLElement>("td").style.textAlign, "center");
            saved.innerHTML = operationHTML(changes[2].undoOperations[0]);
            check.equal(saved.querySelector("td").textContent, "pending before alignment", "undoing alignment retains the latest content");
            check.equal(saved.querySelector<HTMLElement>("td").style.textAlign, "");
            await finish(element);
        }
    }
    window.siyuan.config.keymap.editor.general = generalKeymap;
    mobile = true;

    for (const rich of [false, true]) {
        const {owner, element, table} = fixture();
        const cell = table.querySelector("th");
        if (rich) {
            api.setTableCellRich(cell, "first\n\nsecond");
        }
        await open(owner, cell);
        const host = cell.querySelector<HTMLElement>(".table__cell-editor");
        const blocks = Array.from(host.querySelectorAll<HTMLElement>("[data-node-id]"));
        check.ok(blocks.length > 0);
        const child = blocks[0];
        const range = document.createRange();
        range.selectNodeContents(child.querySelector('[contenteditable="true"]'));
        focusByRange(range);
        check.equal(api.hasClosestBlock(range.startContainer), child, "local editing retains the fragment identity");
        check.equal(api.hasClosestBlock(range.startContainer, true), table, "document commands resolve the table identity");
        const writes: {ids: string[], type: string}[] = [];
        const duplicated: Element[][] = [];
        const general = window.siyuan.config.keymap.editor.general;
        const bindings = new Proxy({}, {get: (_target, key) => key});
        window.siyuan.config.keymap.editor.general = bindings;
        window.siyuan.config.keymap.general = bindings;
        const commandDependencies = {...api,
            matchHotKey: (binding: string, event: KeyboardEvent) => binding === event.key,
            getEditorRange: () => getSelection().getRangeAt(0),
            getBlockElementsByRange: () => blocks,
            getAllEditor: () => [{protyle: owner}], getActiveTab: noop,
            documentKeydown: () => false, handleDocumentBoundaryHotkey: () => false,
            cloneCommandRange: (range: Range) => range?.cloneRange(),
            getDockElement: noop, resolveCommandFocus: () => "editor", getFrontend: () => "desktop",
            createCommandContextSnapshot: (value: unknown) => value,
            copyTextByType: (ids: string[], type: string) => writes.push({ids, type}),
            getContentByInlineHTML: (range: Range, callback: (text: string) => void) => callback(range.toString()),
            writeText: (text: string) => writes.push({ids: [text], type: "text"}),
            duplicateBlock: (elements: Element[]) => duplicated.push(elements),
        };
        const commands = new Function(...Object.keys(commandDependencies), commandSource +
            "\nreturn {commonHotkey, editKeydown, captureCommandContext, hasCommandEditorTarget};")(...Object.values(commandDependencies));
        const event = (key: string) => ({key, target: child, preventDefault: noop, stopPropagation: noop});
        for (const [key, type] of [["copyID", "id"], ["copyProtocol", "protocol"],
            ["copyProtocolInMd", "protocolMd"], ["copyBlockEmbed", "blockEmbed"]]) {
            writes.length = 0;
            commands.commonHotkey(owner, event(key), child);
            check.deepEqual(writes, [{ids: [table.dataset.nodeId], type}]);
        }
        writes.length = 0;
        check.equal(commands.editKeydown({}, event("copyBlockRef")), true);
        check.deepEqual(writes, [{ids: [`((${table.dataset.nodeId} "${range.toString().trim()}"))`], type: "text"}]);
        range.collapse(true);
        writes.length = 0;
        commands.editKeydown({}, event("copyBlockRef"));
        check.deepEqual(writes, [{ids: [table.dataset.nodeId], type: "ref"}]);
        blocks.forEach(block => block.classList.add("protyle-wysiwyg--select"));
        writes.length = 0;
        commands.editKeydown({}, event("copyBlockRef"));
        check.deepEqual(writes, [{ids: [table.dataset.nodeId], type: "ref"}], "selected cell fragments are deduplicated");
        commands.editKeydown({}, event("duplicate"));
        check.deepEqual(duplicated, [[table]]);
        const context = commands.captureCommandContext({app: {}, source: "commandPanel", protyle: owner, range});
        check.equal(context.block.id, table.dataset.nodeId);
        check.deepEqual(context.selectedBlocks.map((block: {id: string}) => block.id), [table.dataset.nodeId]);
        check.equal(commands.hasCommandEditorTarget(context), true, "normalized cell selections retain a valid command target");
        window.siyuan.config.keymap.editor.general = general;
        await finish(element);
    }

    const protyleStyle = document.createElement("style");
    protyleStyle.textContent = protyleCSS + "\n.fn__none { display: none !important; }";
    document.head.append(protyleStyle);
    for (const isMobile of [false, true]) {
        mobile = isMobile;
        for (const marker of [" ", "X"]) {
            for (const switchCell of [false, true]) {
                const {owner, element, table, wysiwyg} = fixture();
                element.classList.add("protyle");
                const cell = table.querySelectorAll("td")[1];
                api.setTableCellRich(cell, `- [ ] First\n  - [${marker}] Nested\n- [ ] Last`);
                api.renderTableCellRichElements(cell);
                const action = cell.querySelectorAll(".protyle-action--task")[1];
                const checkboxPoint = () => {
                    const bounds = action.getBoundingClientRect();
                    const x = bounds.left + bounds.width / 2;
                    const y = bounds.top + bounds.height / 2;
                    return {x, y, target: document.elementFromPoint(x, y)};
                };
                wysiwyg.dataset.readonly = "true";
                check.notEqual(checkboxPoint().target?.closest(".protyle-action--task"), action,
                    "the read-only preview ignores clicks on the checkbox");
                wysiwyg.dataset.readonly = "false";
                if (switchCell) {
                    await open(owner, table.querySelector("th"));
                } else {
                    const outside = document.createElement("button");
                    element.append(outside);
                    outside.focus();
                }
                const point = checkboxPoint();
                check.equal(point.target?.closest(".protyle-action--task"), action, "the click reaches the preview checkbox");
                await open(owner, cell, undefined, point);
                const tasks = cell.querySelectorAll('[data-type="NodeListItem"][data-subtype="t"]');
                check.deepEqual(Array.from(tasks, task => task.getAttribute("data-task") ?? " "),
                    [" ", marker === " " ? "X" : " ", " "], "the first click toggles only the nested task");
                check.equal(changes.length, 1, "one click creates one outer table transaction");
                const saved = document.createElement("div");
                saved.innerHTML = operationHTML(changes[0].doOperations[0]);
                const before = document.createElement("div");
                before.innerHTML = operationHTML(changes[0].undoOperations[0]);
                const completed = (table: Element) => {
                    const content = document.createElement("div");
                    content.innerHTML = api.getTableCellRichBlockDOM(table.querySelectorAll("td")[1]);
                    return Array.from(content.querySelectorAll('[data-type="NodeListItem"][data-subtype="t"]'),
                        task => task.classList.contains("protyle-task--done"));
                };
                check.deepEqual(completed(saved), [false, marker === " ", false], "the saved table retains the toggled state");
                check.deepEqual(completed(before), [false, marker === "X", false], "undo retains the original task state");
                await finish(element);
            }
        }
    }
    mobile = true;
    protyleStyle.remove();

    for (const index of [0, 1]) {
        const {owner, element, table} = fixture();
        const cell = table.querySelectorAll("th")[index];
        const rendered: Element[] = [];
        owner.gutter = {render: (protyle: IProtyle, block: Element, target: Element) => {
            check.equal(protyle, owner);
            rendered.push(gutterRenderTarget(protyle, block, target));
        }} as IProtyle["gutter"];
        gutterHidden = false;
        await open(owner, cell);
        check.equal(rendered.at(-1), table, "opening a cell retains the owning table gutter");
        check.equal(gutterHidden, false);
        const host = cell.querySelector<HTMLElement>(".table__cell-editor");
        const child = host.querySelector<HTMLElement>("[data-node-id]");
        for (const type of ["mouseover", "pointerover"]) {
            rendered.length = 0;
            child.dispatchEvent(new Event(type, {bubbles: true}));
            check.equal(gutterHidden, false, `${type} must not hide the owning table gutter`);
            check.equal(rendered.at(-1), table, `${type} restores the owning table gutter`);
        }
        check.equal(gutterRenderTarget(owner, child, child), table, "cell fragments cannot expose their own block menu");
        await finish(element);
    }

    // 执行外层编辑器的完整鼠标监听器，区分单元格点击与真正的跨单元格拖选。
    for (const editEmbedded of [false, true]) {
        const {owner, element, wysiwyg, table} = fixture();
        const embed = document.createElement("div");
        embed.className = "protyle-wysiwyg__embed";
        embed.dataset.id = table.dataset.nodeId;
        embed.dataset.allowChildOperation = "true";
        embed.innerHTML = table.outerHTML;
        const embedBlock = document.createElement("div");
        embedBlock.dataset.type = "NodeBlockQueryEmbed";
        embedBlock.dataset.nodeId = "embed";
        embedBlock.appendChild(embed);
        wysiwyg.appendChild(embedBlock);
        const embedded = embed.querySelector<HTMLElement>('[data-type="NodeTable"]');
        const source = editEmbedded ? embedded : table;
        const other = editEmbedded ? table : embedded;
        const range = document.createRange();
        range.selectNodeContents(other.querySelector("th"));
        range.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        source.querySelector<HTMLElement>("col").style.width = "180px";
        source.setAttribute("data-editing", "true");
        transactionAPI.promiseTransaction({protyle: owner, doOperations: [{
            action: "update", id: source.dataset.nodeId, data: api.getTableBlockHTML(source),
        }]});
        check.ok(source.isConnected, "column resizing preserves the explicitly edited occurrence");
        check.equal(source.querySelector<HTMLElement>("col").style.width, "180px");
        check.equal(other.isConnected, false, "a stale text selection must not prevent the other occurrence from refreshing");
        check.equal(wysiwyg.querySelectorAll('[data-type="NodeTable"] col[style*="180px"]').length, 2,
            "source and embedded column widths synchronize in both directions");
        element.remove();
    }

    for (const platform of [false, true]) {
        mobile = platform;
        for (const scrollLeft of [0, 350, 550]) {
            const {owner, element, table} = fixture();
            element.style.width = "320px";
            const scroller = table.firstElementChild as HTMLElement;
            scroller.style.cssText = "width:300px;overflow-x:auto";
            const grid = table.querySelector("table");
            grid.style.cssText = "width:1200px;table-layout:fixed";
            grid.querySelectorAll("col").forEach(column => column.style.width = "400px");
            const cell = grid.rows[1].cells[scrollLeft === 0 ? 0 : 1];
            cell.textContent = "Visible caret position ".repeat(10);
            cell.style.whiteSpace = "nowrap";
            scroller.scrollLeft = scrollLeft;
            const viewport = scroller.getBoundingClientRect();
            const bounds = cell.getBoundingClientRect();
            const point = {x: (Math.max(viewport.left, bounds.left) + Math.min(viewport.right, bounds.right)) / 2,
                y: bounds.top + bounds.height / 2};
            const range = document.caretRangeFromPoint(point.x, point.y);
            check.ok(range && cell.contains(range.startContainer), "the fixture clicks visible cell text");
            await open(owner, cell, undefined, point);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            check.equal(scroller.scrollLeft, scrollLeft, "clicking visible text keeps the table's horizontal viewport");
            check.ok(cell.querySelector(".table__cell-editor").contains(getSelection().anchorNode),
                "the cell editor receives the clicked caret");
            const caret = getSelection().getRangeAt(0).getBoundingClientRect();
            check.ok(caret.left >= viewport.left && caret.right <= viewport.right, "the restored caret remains visible");
            await finish(element);
        }
    }

    for (const platform of [false, true]) {
        mobile = platform;
        for (const column of [0, 1, 2]) {
            const {owner, element, table} = fixture();
            element.style.width = "840px";
            const scroller = table.firstElementChild as HTMLElement;
            // 给横向滚动条留出空间，让最后一行的文字也能被点击。
            scroller.style.cssText = "width:800px;overflow-x:auto;padding-bottom:24px";
            const grid = table.querySelector("table");
            grid.style.tableLayout = "auto";
            grid.style.width = "";
            grid.querySelectorAll("col").forEach(col => col.style.cssText = "min-width:60px");
            Array.from(grid.rows).forEach((row, index) => Array.from(row.cells).forEach((cell, col) => {
                cell.textContent = index === col ? "1".repeat(62) : "";
            }));
            if (column > 0) {
                await open(owner, grid.rows[column - 1].cells[column - 1]);
            }
            scroller.scrollLeft = column === 2 ? scroller.scrollWidth - scroller.clientWidth : 0;
            const before = scroller.scrollLeft;
            const cell = grid.rows[column].cells[column];
            const viewport = scroller.getBoundingClientRect();
            const bounds = cell.getBoundingClientRect();
            const point = {x: (Math.max(viewport.left, bounds.left) + Math.min(viewport.right, bounds.right)) / 2,
                y: bounds.top + bounds.height / 2};
            const range = document.caretRangeFromPoint(point.x, point.y);
            check.ok(range && cell.contains(range.startContainer), "the sample clicks visible text in an automatic-width column");
            focusByRange(range);
            await open(owner, cell, undefined, point);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            check.equal(scroller.scrollLeft, before,
                `automatic-width table keeps its viewport when opening column ${column} (mobile=${platform})`);
            check.ok(cell.querySelector(".table__cell-editor").contains(getSelection().anchorNode));
            const caret = getSelection().getRangeAt(0).getBoundingClientRect();
            check.ok(caret.left >= viewport.left && caret.right <= viewport.right, "the sample's clicked caret stays visible");
            await finish(element);
        }
    }

    for (const mobile of [false, true]) {
        const {owner, element, wysiwyg, table} = fixture();
        const absent = () => false;
        const services = {
            ...dependencies, buildTableGrid: api.buildTableGrid,
            isMobile: () => mobile, isPhablet: absent, isHiddenTabContent: absent,
            getAVTemplateInteractiveElement: absent, getAVSelectionRoot: absent, isAVDragSelectSupported: absent,
            shouldFoldEmbeddedListByAlt: absent, shouldOpenListItemAttr: absent, isTableLikeView: absent,
            isOnlyMeta: absent, repairHiddenTabSelection: noop, clearSelect: noop,
            countBlockWord: noop, hideAllElements: noop, globalClickHideMenu: noop,
            dragOverScroll: noop, stopScrollAnimation: noop,
            updateTransaction: (protyle: IProtyle, node: Element, oldHTML: string) => {
                const before = changes.length;
                transactionAPI.updateTransaction(protyle, node, oldHTML);
                check.equal(changes.length, before + 1, "resizing submits the changed table snapshot");
                transactionAPI.promiseTransaction({protyle, doOperations: changes.at(-1).doOperations});
            },
        };
        element.style.cssText = "width:640px;height:480px";
        wysiwyg.style.cssText = "padding:20px 64px;box-sizing:border-box";
        table.querySelectorAll<HTMLElement>("th, td").forEach(cell => {
            cell.style.cssText = "width:100px;height:40px";
        });
        owner.options.render = {breadcrumb: false};
        owner.selectElement = document.createElement("div");
        owner.toolbar.isMultiSelectMode = absent;
        const selectedRanges: HTMLTableCellElement[][] = [];
        const resizeServices = {...services, finishTableCellEditing: api.finishTableCellEditing,
            restoreTableVirtualizationDOM: api.restoreTableVirtualizationDOM, TABLE_DEFAULT_COLUMN_WIDTH: api.TABLE_DEFAULT_COLUMN_WIDTH};
        const resizeColumn = new Function(...Object.keys(resizeServices), "getTableNode", columnResizeSource +
            "\nreturn ColumnResizeController.prototype.startColumnResize;")(...Object.values(resizeServices),
            (cell: HTMLTableCellElement) => cell?.closest('[data-type="NodeTable"]'));
        owner.wysiwyg.tableControl = {protyle: owner, wysiwygElement: wysiwyg, touch: mobile ? {} : undefined,
            startColumnResize: resizeColumn, clearCellSelection: noop, blurTouchEditor: noop,
            showDimensionFeedback: noop, clearDimensionFeedback: noop, scheduleRender: noop,
            getColumnRect: (table: HTMLTableElement, _grid: unknown, index: number) =>
                table.querySelectorAll("col")[index].getBoundingClientRect(),
            setHidden: noop, clear: noop, hasTouchSelection: absent, selectCellRange: (...cells: HTMLTableCellElement[]) => {
            selectedRanges.push(cells);
            return true;
        }} as unknown as IProtyle["wysiwyg"]["tableControl"];
        new Function("protyle", "services", `const {${Object.keys(services).join(",")}} = services;\n` + mouseDownSource)
            .call(owner.wysiwyg, owner, services);
        const errors: string[] = [];
        const collectError = (event: ErrorEvent) => errors.push(event.message);
        window.addEventListener("error", collectError);
        const mouse = (target: HTMLElement, type: string) => {
            const rect = target.getBoundingClientRect();
            target.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, button: 0,
                clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}));
            check.deepEqual(errors, []);
        };
        const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>("th, td"));
        for (const index of [0, 1, 3, 4, 0]) {
            gutterHidden = false;
            getSelection().removeAllRanges();
            mouse(cells[index], "mousedown");
            check.equal(gutterHidden, false, "pressing a cell preserves the table gutter");
            mouse(cells[index], "mousemove");
            check.equal(gutterHidden, false, "movement within the pressed cell preserves the table gutter");
            mouse(cells[index], "mouseup");
            check.equal(gutterHidden, false, "releasing a cell preserves the table gutter");
            await open(owner, cells[index]);
            check.equal(gutterHidden, false, "opening the next cell does not interrupt the table gutter");
        }
        getSelection().removeAllRanges();
        mouse(cells[1], "mousedown");
        mouse(cells[4], "mousemove");
        check.equal(gutterHidden, true, "cross-cell selection still hides the gutter");
        check.ok(table.querySelector(".table__select").getAttribute("style"));
        mouse(cells[4], "mouseup");
        check.deepEqual(selectedRanges, [[cells[1], cells[4]]]);
        check.equal(wysiwyg.classList.contains("fn__pointer-none"), false);
        for (const [embeddedSource, allowChildOperation] of [[false, false], [true, false], [false, true], [true, true]]) {
            const sourceTable = wysiwyg.querySelector<HTMLElement>('[data-type="NodeTable"]');
            sourceTable.querySelectorAll("th, td").forEach(cell => {cell.textContent = "";});
            sourceTable.setAttribute("colgroup", Array.from(sourceTable.querySelectorAll("col"))
                .map(column => column.getAttribute("style") || "").join("|"));
            const embedBlock = document.createElement("div");
            embedBlock.dataset.type = "NodeBlockQueryEmbed";
            embedBlock.dataset.nodeId = "embed";
            embedBlock.innerHTML = `<div class="protyle-wysiwyg__embed" data-id="${sourceTable.dataset.nodeId}" data-allow-child-operation="${allowChildOperation}">${sourceTable.outerHTML}</div>`;
            wysiwyg.appendChild(embedBlock);
            const embeddedTable = embedBlock.querySelector<HTMLElement>('[data-type="NodeTable"]');
            const source = embeddedSource ? embeddedTable : sourceTable;
            // 在原块旁插入嵌入块后，未修改的副本可能带有上一笔事务遗留的编辑标记。
            (embeddedSource ? sourceTable : embeddedTable).setAttribute("data-editing", "true");
            const handle = source.querySelector<HTMLElement>(".table__resize");
            const beforeResizeChanges = changes.length;
            const beforeWidth = source.querySelector<HTMLElement>("col").style.width;
            const resizeX = handle.getBoundingClientRect().left + handle.getBoundingClientRect().width / 2 + 80;
            handle.dataset.colIndex = "0";
            mouse(handle, "mousedown");
            document.dispatchEvent(new MouseEvent("mousemove", {bubbles: true, clientX: resizeX, clientY: 120}));
            document.dispatchEvent(new MouseEvent("mouseup", {bubbles: true, clientX: resizeX, clientY: 120}));
            check.deepEqual(errors, []);
            check.equal(changes.length, beforeResizeChanges + 1, "the complete mouse gesture submits one resize transaction");
            const copies = Array.from(wysiwyg.querySelectorAll<HTMLElement>('[data-type="NodeTable"] col:first-child'));
            check.equal(copies.length, 2);
            check.notEqual(copies[0].style.width, beforeWidth, "the gesture changes the rendered column width");
            check.equal(copies[0].style.width, copies[1].style.width, "full mouse resize synchronizes source and embed widths");
            embedBlock.remove();
        }
        window.removeEventListener("error", collectError);
        await finish(element);
    }

    {
        const {element, table} = fixture();
        const cells = Array.from(table.querySelectorAll("th"));
        api.setTableCellRich(cells[0], "first\n\nsecond");
        cells[1].innerHTML = "third<br>fourth";
        let copied = "";
        new Function("selectedCellElements", "getTableCellPlainText", "copyPlainText", copyPlainSource)(
            cells.slice(0, 2), api.getTableCellPlainText, (text: string) => { copied = text; });
        check.equal(copied, "first\n\nsecond\tthird\nfourth", "the cell menu copies paragraph boundaries and ordinary soft breaks");
        await finish(element);
    }

    // 未挂载的单元格等待外层输入完成后处理回车，表格替换后仍定位到当前单元格。
    for (const replaceTable of [false, true]) {
        const {owner, queue, element, table} = fixture();
        const cell = table.querySelector("th");
        let release: () => void;
        queue.scheduleInput(async () => {
            await new Promise<void>(resolve => { release = resolve; });
            if (replaceTable) {
                table.replaceWith(table.cloneNode(true));
            }
        });
        enteredCells.length = 0;
        const entering = enterCell(owner, cell);
        check.equal(enteredCells.length, 0);
        release();
        await entering;
        const current = owner.wysiwyg.element.querySelector("th");
        check.deepEqual(enteredCells, [current]);
        check.ok(current.querySelector(".table__cell-editor"));
        await finish(element);
    }
    {
        const {owner, queue, element, table} = fixture();
        const releases: Array<() => void> = [];
        queue.flushPendingInput = () => new Promise<void>(resolve => { releases.push(resolve); });
        enteredCells.length = 0;
        const entering = enterCell(owner, table.querySelector("th"));
        const switching = open(owner, table.querySelectorAll("th")[1]);
        releases[0]();
        await entering;
        releases[1]();
        await switching;
        check.equal(enteredCells.length, 0, "a cancelled Enter must not edit another cell");
        await finish(element);
    }

    // 系统选区手柄可落在内嵌编辑器外的单元格留白中，按下时不能关闭编辑器。
    for (const endpoint of ["start", "end"]) {
        const {owner, element, table} = fixture();
        const cell = table.querySelector("th");
        await open(owner, cell);
        const host = cell.querySelector(".table__cell-editor");
        const editable = host.querySelector('[contenteditable="true"]');
        const range = document.createRange();
        range.selectNodeContents(editable);
        focusByRange(range);
        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
        const rect = endpoint === "start" ? rects[0] : rects[rects.length - 1];
        const pointer = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerType: "touch",
            clientX: endpoint === "start" ? rect.left : rect.right,
            clientY: endpoint === "start" ? rect.top - 5 : rect.bottom + 5});
        cell.dispatchEvent(pointer);
        check.equal(host.isConnected, true, `${endpoint} handle outside the inner editor retains its host`);
        check.equal(pointer.defaultPrevented, false, "the native handle gesture remains available");
        check.equal(getSelection().toString(), "Hello");
        element.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, pointerType: "touch",
            clientX: rect.right + 100, clientY: rect.bottom + 100}));
        check.equal(host.isConnected, false, "an ordinary outside tap still closes the cell editor");
        await finish(element);
    }

    let tableImageOwner: IProtyle;
    let imageMenus = 0;
    {
        const {owner, queue, element, table} = fixture();
        const first = table.querySelector("th");
        const next = first.nextElementSibling as HTMLTableCellElement;
        await open(owner, first);
        const oldHost = first.querySelector(".table__cell-editor");
        const focused = document.activeElement;
        check.ok(oldHost.contains(focused));
        focused.textContent = "Saved before switching";
        focused.dispatchEvent(new Event("input", {bubbles: true}));
        const flush = queue.flushPendingInput.bind(queue);
        let focusLost = false;
        queue.flushPendingInput = async () => {
            focusLost ||= document.activeElement === document.body;
            await flush();
        };
        const pointer = new PointerEvent("pointerdown", {bubbles: true, cancelable: true});
        next.dispatchEvent(pointer);
        check.equal(document.activeElement, focused, "pressing another cell retains the current input focus");
        await open(owner, next);
        check.equal(focusLost, false, "cell handoff never leaves the document without an editing focus");
        check.ok(next.contains(document.activeElement));
        check.equal(oldHost.isConnected, false);
        check.match(api.getTableCellRichBlockDOM(first), /Saved before switching/);
        changes.forEach(change => change.doOperations.forEach(operationHTML));
        const third = next.nextElementSibling as HTMLTableCellElement;
        const releases: Array<() => void> = [];
        queue.flushPendingInput = async () => {
            await new Promise<void>(resolve => { releases.push(resolve); });
            focusLost ||= document.activeElement === document.body;
        };
        const obsolete = open(owner, first);
        const latest = open(owner, third);
        releases[0]();
        await obsolete;
        check.ok(next.contains(document.activeElement), "a cancelled switch retains focus while the latest switch waits");
        releases[1]();
        await latest;
        check.equal(focusLost, false, "rapid switches keep focus until the latest cell is ready");
        check.ok(third.contains(document.activeElement));
        await finish(element);
    }
    for (const rich of [false, true]) {
        const {owner, element, table} = fixture();
        const cell = table.querySelector("th");
        if (rich) {
            api.setTableCellRich(cell, "![first](assets/first.png)\n\n![second](assets/second.png)");
            cell.querySelector(".table__cell-rich").innerHTML = api.getTableCellRichBlockDOM(cell);
        } else {
            cell.innerHTML = lute.Md2BlockDOM("![first](assets/first.png)");
            cell.innerHTML = cell.querySelector('[contenteditable="true"]').innerHTML;
        }
        const images = cell.querySelectorAll<HTMLElement>('.img[data-type="img"]');
        const image = images[images.length - 1];
        const action = image.querySelector(".protyle-action");
        check.ok(action);
        tableImageOwner = owner;
        const previous = imageMenus;
        await open(owner, cell, undefined, {x: 10, y: 20, target: action});
        check.equal(imageMenus, previous + 1, "one click opens the selected image menu");
        check.equal(cell.querySelectorAll("img")[images.length - 1].getAttribute("src"), "assets/changed.png");
        check.ok(changes.length > 0);
        const saved = document.createElement("div");
        saved.innerHTML = operationHTML(changes[changes.length - 1].doOperations[0]);
        check.match(api.getTableCellRichBlockDOM(saved.querySelector("th")), /assets\/changed\.png/);
        await finish(element);
    }

    {
        const {owner, element, wysiwyg, table} = fixture();
        snapshotParses = 0;
        await open(owner, table.querySelector("th"));
        const host = table.querySelector(".table__cell-editor");
        const operation = {action: "update", id: table.dataset.nodeId, data: api.getTableBlockHTML(table)};
        transactionAPI.promiseTransaction({protyle: owner, doOperations: [operation]});
        check.equal(snapshotParses, 0, "saving the active block without embedded copies never parses its complete HTML");
        const copy = table.cloneNode(true) as HTMLElement;
        copy.querySelector("th").textContent = "stale";
        wysiwyg.appendChild(copy);
        const embed = document.createElement("div");
        embed.className = "protyle-wysiwyg__embed";
        embed.dataset.id = table.dataset.nodeId;
        embed.innerHTML = `<div data-node-id="${table.dataset.nodeId}">stale embedded table</div>`;
        wysiwyg.appendChild(embed);
        const unrelated = document.createElement("div");
        unrelated.className = "protyle-wysiwyg__embed";
        unrelated.dataset.id = "other";
        unrelated.innerHTML = '<div data-node-id="other">Keep unrelated</div>';
        wysiwyg.appendChild(unrelated);
        transactionAPI.promiseTransaction({protyle: owner, doOperations: [operation]});
        check.equal(copy.isConnected, false, "another visible copy receives the complete snapshot");
        check.equal(embed.querySelector("th").textContent, "Hello", "embedded copies still synchronize");
        check.equal(unrelated.textContent, "Keep unrelated");
        check.equal(snapshotParses, 4, "one shared lookup snapshot serves all embedded copies");
        check.ok(host.isConnected && host.contains(getSelection().anchorNode), "local synchronization preserves the current editor");
        await finish(element);
    }

    for (const mobile of [false, true]) {
        const {owner, element, wysiwyg, table} = fixture();
        element.style.cssText = "height:240px;width:640px;overflow:auto";
        table.querySelector("tbody").innerHTML = Array.from({length: 600}, (_, row) =>
            `<tr style="height:28px"><td>Row ${row}</td><td>Value ${row}</td><td>Keep ${row}</td></tr>`).join("");
        const actualTable = table.querySelector("table");
        const target = actualTable.rows[401].cells[1];
        const lastRow = actualTable.rows[600];
        element.scrollTop = target.offsetTop - 40;
        const virtualizer = new api.LargeTableVirtualizer(element, wysiwyg, element, () => false, !mobile);
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 30))));
        await frame();
        const bounded = (phase = "input") => {
            check.ok(actualTable.rows.length < 180,
                `cell editing keeps offscreen rows detached (${phase}): ${actualTable.rows.length}, ${actualTable.outerHTML.slice(0, 400)}`);
            check.equal(lastRow.isConnected, false);
        };
        bounded("before opening");
        check.ok(target.isConnected);
        await open(owner, target);
        await frame();
        bounded("after opening");
        const host = target.querySelector<HTMLElement>(".table__cell-editor");
        const editable = host.querySelector<HTMLElement>('[contenteditable="true"]');
        const focus = () => {
            const range = document.createRange();
            range.selectNodeContents(editable);
            range.collapse(false);
            focusByRange(range);
        };
        const input = async (text: string) => {
            editable.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, inputType: "insertText", data: text}));
            editable.textContent += text;
            focus();
            editable.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data: text}));
            await frame();
            bounded();
            check.ok(host.contains(getSelection().anchorNode), "saving preserves the native caret");
        };
        const readCell = (operation: IOperation, expected: string) => {
            const html = operationHTML(operation);
            check.doesNotMatch(html, /data-sy-table-virtual|data-sy-table-cell-inline/);
            const snapshot = document.createElement("div");
            snapshot.innerHTML = html;
            const rows = snapshot.querySelector("table").rows;
            check.equal(rows.length, 601);
            check.equal(rows[401].cells[1].textContent, expected);
            check.equal(rows[600].cells[2].textContent, "Keep 599");
            check.equal(operation.context.undoFocusTableCell, (401 * 3 + 1).toString());
            return snapshot;
        };
        focus();
        await input(" A");
        check.equal(changes.length, 1, "the first edit is submitted immediately");
        const firstSnapshot = operationHTML(changes[0].doOperations[0]);
        readCell(changes[0].undoOperations[0], "Value 400");
        readCell(changes[0].doOperations[0], "Value 400 A");
        await input(" B");
        check.equal(changes.length, 2, "successive edits retain separate transactions");
        readCell(changes[1].undoOperations[0], "Value 400 A");
        readCell(changes[1].doOperations[0], "Value 400 A B");
        check.equal(operationHTML(changes[0].doOperations[0]), firstSnapshot, "later edits do not mutate earlier snapshots");
        editable.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        await input("中文");
        check.equal(changes.length, 2, "IME intermediate text is not committed");
        editable.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true, data: "中文"}));
        await frame();
        bounded();
        check.equal(changes.length, 3, "IME completion is committed once");
        readCell(changes[2].doOperations[0], "Value 400 A B中文");
        const selection = JSON.parse(changes[2].doOperations[0].context.undoFocusTableSelection);
        check.equal(selection.start, editable.textContent.length);
        const replay = readCell(changes[2].undoOperations[0], "Value 400 A B");
        const previousCell = replay.querySelector("table").rows[401].cells[1];
        previousCell.innerHTML = api.getTableCellRichBlockDOM(previousCell);
        document.body.appendChild(replay);
        check.ok(api.restoreRichCellSelection(previousCell, JSON.parse(changes[2].undoOperations[0].context.undoFocusTableSelection)));
        check.equal(getSelection().anchorOffset, "Value 400 A B".length, "undo restores the previous caret offset");
        replay.remove();
        focus();
        const range = document.createRange();
        range.selectNodeContents(editable);
        focusByRange(range);
        document.dispatchEvent(new Event("selectionchange"));
        for (const type of ["copy", "cut", "paste"]) {
            editable.dispatchEvent(new Event(type, {bubbles: true}));
            bounded();
        }
        focus();
        editable.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "a"}));
        bounded();
        // 多块内容切换回完整表格，事务仍包含全部行和最后一次内联内容。
        editable.parentElement.insertAdjacentHTML("afterend", '<div data-type="NodeParagraph"><div contenteditable="true">Second paragraph</div></div>');
        editable.dispatchEvent(new Event("input", {bubbles: true}));
        check.equal(actualTable.rows.length, 601);
        readCell(changes[3].undoOperations[0], "Value 400 A B中文");
        check.ok(operationHTML(changes[3].doOperations[0]).includes("data-sy-table-cell-rich"));
        virtualizer.destroy();
        await finish(element);
    }

    for (const count of [1, 5]) {
        for (const running of [false, true]) {
            for (const text of ["", "**pending**"]) {
                const {owner, queue, element, wysiwyg, table, range} = fixture();
                api.setTableCellRich(table.querySelectorAll("th")[2], "- [x] Done");
                api.renderTableCellRichElements(table);
                api.insertRow(owner, range, table.querySelector("th"), table, count);
                const inserted = table.querySelector("td");
                inserted.textContent = text;
                range.selectNodeContents(inserted);
                range.collapse(false);
                focusByRange(range);
                let release: () => void;
                const gate = new Promise<void>(resolve => { release = resolve; });
                queue.scheduleInput(async () => {
                    if (running) {
                        await gate;
                    }
                    await api.input(owner, table, range, true, new InputEvent("input", {inputType: "insertParagraph"}));
                });
                if (running) {
                    await tick();
                }
                const opening = open(owner, inserted);
                if (running) {
                    await tick();
                    check.equal(table.querySelector(".table__cell-editor"), null,
                        "an input callback waiting for asynchronous work still owns the outer table");
                }
                release();
                await opening;
                await tick();
                changes.forEach(change => [...change.doOperations, ...change.undoOperations].forEach(operationHTML));
                const current = wysiwyg.querySelector("table");
                check.equal(current.rows.length, count + 3);
                check.equal(current.rows[0].cells[0].textContent, "Hello");
                check.ok(current.rows[0].cells[0].querySelector('[data-type="strong"]'));
                check.ok(current.rows[0].cells[2].hasAttribute("data-sy-table-cell-rich"));
                check.ok(current.rows[0].cells[2].querySelector('.li[data-subtype="t"] > .protyle-action--task'),
                    "input that replaces the table restores the existing task list preview");
                const host = current.rows[1].cells[0].querySelector(".table__cell-editor");
                check.ok(host?.isConnected, "pending input finishes before mounting, including after table replacement");
                check.equal(host.querySelector(".protyle-wysiwyg").textContent.replace(/\u200b/g, ""), text ? "pending" : "");
                check.ok(host.contains(getSelection().anchorNode), "the caret stays in the new cell editor");
                check.equal(changes.length, 2, "insertion and pending input each reach the transaction boundary");
                const stored = document.createElement("div");
                stored.innerHTML = operationHTML(changes[1].doOperations[0]);
                check.equal(stored.querySelector("td").textContent.replace(/\u200b/g, ""), text ? "pending" : "");
                check.equal(stored.querySelectorAll("tr").length, count + 3);
                stored.innerHTML = operationHTML(changes[0].undoOperations[0]);
                check.equal(stored.querySelectorAll("tr").length, 3, "undo restores the original row count");
                stored.innerHTML = operationHTML(changes[0].doOperations[0]);
                check.equal(stored.querySelectorAll("tr").length, count + 3, "redo restores the inserted empty rows");
                check.equal(stored.querySelector("td").textContent, "");
                await finish(element);
            }
        }
    }

    {
        const {owner, queue, element, wysiwyg, table, range} = fixture();
        const embed = document.createElement("div");
        embed.className = "protyle-wysiwyg__embed";
        embed.innerHTML = table.outerHTML;
        wysiwyg.prepend(embed);
        const cell = table.querySelector("td");
        cell.textContent = "**pending**";
        range.selectNodeContents(cell);
        range.collapse(false);
        focusByRange(range);
        queue.scheduleInput(() => api.input(owner, table, range));
        await open(owner, cell);
        check.equal(table.isConnected, false, "Markdown input replaces the table DOM");
        check.equal(embed.querySelector(".table__cell-editor"), null, "an embedded copy must not receive the cell editor");
        check.ok(wysiwyg.lastElementChild.querySelector("td .table__cell-editor"));
        await finish(element);
    }

    // 同一轮异步输入期间的多次打开请求只采用最后一次目标。
    {
        const {owner, queue, element, table} = fixture();
        let release: () => void;
        queue.scheduleInput(() => new Promise<void>(resolve => { release = resolve; }));
        const cells = table.querySelectorAll("td");
        const first = open(owner, cells[0]);
        const second = open(owner, cells[1]);
        check.equal(table.querySelector(".table__cell-editor"), null);
        release();
        await Promise.all([first, second]);
        check.equal(cells[0].querySelector(".table__cell-editor"), null);
        check.ok(cells[1].querySelector(".table__cell-editor"));
        await finish(element);
    }
    for (const key of ["ArrowUp", "ArrowDown"]) {
        const {owner, element, table} = fixture();
        const cells = table.querySelectorAll("td");
        await open(owner, cells[0]);
        adjacentCell = cells[1];
        caretScrolls.length = 0;
        cells[0].querySelector(".table__cell-editor").dispatchEvent(
            new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
        await tick();
        check.ok(cells[1].querySelector(".table__cell-editor"));
        check.equal(caretScrolls.length, 1);
        check.ok(fragmentOwners.has(caretScrolls[0].owner));
        check.equal(caretScrolls[0].direction, key === "ArrowUp" ? "up" : "down");
        adjacentCell = undefined;
        await finish(element);
    }
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
        const {owner, element, table, wysiwyg} = fixture();
        const cell = table.querySelector("td");
        await open(owner, cell);
        const host = cell.querySelector<HTMLElement>(".table__cell-editor");
        caretScrolls.length = 0;
        host.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
        check.ok(cell.querySelector(".table__cell-editor"), "no adjacent region keeps editing active");
        check.equal(caretScrolls.length, 0);
        tableExitTarget = document.createElement("div");
        tableExitTarget.contentEditable = "true";
        tableExitTarget.textContent = "Outside";
        wysiwyg.appendChild(tableExitTarget);
        const input = host.querySelector<HTMLElement>('[contenteditable="true"]');
        input.textContent = "Saved before leaving";
        input.dispatchEvent(new Event("input", {bubbles: true}));
        host.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
        check.equal(cell.querySelector(".table__cell-editor"), null);
        check.ok(cell.textContent.includes("Saved before leaving"));
        check.ok(tableExitTarget.contains(getSelection().anchorNode));
        check.ok(tableExitTarget.contains(owner.toolbar.range.startContainer));
        check.deepEqual(caretScrolls, key === "ArrowUp" || key === "ArrowDown" ?
            [{owner, direction: key === "ArrowUp" ? "up" : "down"}] : []);
        tableExitTarget = undefined;
        await finish(element);
    }
    for (const invalidate of ["disabled", "removed"]) {
        const {owner, queue, element, table} = fixture();
        let release: () => void;
        queue.scheduleInput(() => new Promise<void>(resolve => { release = resolve; }));
        const cell = table.querySelector("td");
        const opening = open(owner, cell);
        if (invalidate === "disabled") {
            owner.disabled = true;
        } else {
            cell.remove();
        }
        release();
        await opening;
        check.equal(table.querySelector(".table__cell-editor"), null);
        await finish(element);
    }

    for (const count of [1, 5]) {
        for (const id of ["insertRowAbove", "insertRowBelow", "insertColumnLeft", "insertColumnRight"]) {
            const {owner, element, table, range} = fixture();
            const menuDependencies = {...api, protyle: owner, range, nodeElement: table,
                cellElement: table.querySelector("th"), nextHasNone: false, nextHasRowSpan: false, nextHasColSpan: false,
                colIsPure: true, previousColIsPure: true, nextColIsPure: true};
            const menus = new Function(...Object.keys(menuDependencies), menuSource + "\nreturn insertMenus;")(
                ...Object.values(menuDependencies)) as IMenu[];
            const item = menus.find(menu => menu.id === id);
            const menu = document.createElement("div");
            menu.innerHTML = item.label;
            document.body.appendChild(menu);
            const field = menu.querySelector("input");
            field.value = count.toString();
            field.focus();
            item.bind(menu);
            let bubbled = 0;
            menu.addEventListener("keydown", () => { bubbled++; });
            let removed = 0;
            window.siyuan.menus.menu.remove = () => { removed++; menu.remove(); };
            const composition = new KeyboardEvent("keydown", {key: "Enter", isComposing: true, bubbles: true, cancelable: true});
            field.dispatchEvent(composition);
            check.equal(changes.length, 0);
            check.equal(composition.defaultPrevented, false);
            bubbled = 0;
            const enter = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true});
            field.dispatchEvent(enter);
            check.deepEqual(runtimeErrors, [], id);
            check.equal(enter.defaultPrevented, true, id);
            check.equal(bubbled, 0, id);
            check.equal(removed, 1, "table insert Enter removes its menu once");
            check.equal(changes.length, 1, "Enter inserts exactly once");
            check.equal(table.querySelectorAll("tr").length, id.startsWith("insertRow") ? count + 3 : 3);
            check.equal(table.querySelector("tr").cells.length, id.startsWith("insertColumn") ? count + 3 : 3);
            operationHTML(changes[0].doOperations[0]);
            await finish(element);
        }
    }
    return "Table cell input handoff cases passed";
};

test("table cell editors preserve input, viewport and alignment, and consume table menu Enter", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const read = (file: string) => readFileSync(path.join(__dirname, file), "utf8");
    const compile = (source: string) => transpileModule(source.replace(/^import [\s\S]*?;\r?\n/gm, "")
        .replace(/^export (?:type )?\{[\s\S]*?\}(?: from "[^"]+")?;\r?\n/gm, "")
        .replace(/^export /gm, ""), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const selection = createSourceFile("selection.ts", read("../util/selection.ts") + "\n" + read("../util/selectionOffsets.ts"));
    const selectionSource = selection.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(declaration =>
            ["focusByWbr", "focusByOffset", "getSelectionOffset", "selectIsEditor", "searchNode", "setLastNodeRange", "getDOMOffset", "createRangeByOffsets"]
                .includes(declaration.name.getText(selection))))
        .map(statement => statement.getText(selection)).join("\n");
    const list = createSourceFile("list.ts", read("../wysiwyg/list.ts"));
    const taskSource = list.statements.filter(isVariableStatement).filter(statement =>
        statement.declarationList.declarations.some(declaration =>
            declaration.name.getText(list) === "setTaskListItemMarker"))
        .map(statement => statement.getText(list)).join("\n");
    const tableHeight = createSourceFile("tableHeight.ts", read("../util/tableHeight.ts"));
    const scrollTableRow = tableHeight.statements.filter(isVariableStatement).find(statement =>
        statement.declarationList.declarations.some(declaration => declaration.name.getText(tableHeight) === "scrollTableRowIntoView"));
    assert.ok(scrollTableRow);
    const source = ["../util/longTextWrap.ts", "../util/inlineElementBoundary.ts", "../toolbar/fontFamilyCore.ts",
        "../../util/escape.ts", "../util/tableVirtualizationDOM.ts", "setLute.ts", "../wysiwyg/codeBlockUtil.ts", "av/richTextValue.ts", "av/richText.ts",
        "../wysiwyg/taskListMarker.ts", "../util/tableCellRichLute.ts", "../util/tableCellRichValue.ts", "../util/tableCellRich.ts",
        "../util/tableCellRichContext.ts", "../util/tableCellRichSelection.ts", "../util/tableColumnWidth.ts",
        "../util/tableSelection.ts", "../util/tableRowHeight.ts", "../wysiwyg/tableVirtualization.ts",
        "../util/hasClosest.ts", "../wysiwyg/getBlock.ts", "../util/table.ts", "../wysiwyg/blockquote.ts",
        "../util/tagReference.ts", "../wysiwyg/input.ts", "../wysiwyg/nativeTextMenu.ts", "tableCellRich.ts"]
        .map(file => compile(read(file))).join("\n") + "\n" + compile(selectionSource) + "\n" + compile(taskSource) +
        "\n" + compile(scrollTableRow.getText(tableHeight));
    const wysiwyg = createSourceFile("wysiwyg.ts", read("../wysiwyg/index.ts"));
    const tableControl = createSourceFile("tableControl.ts", read("../util/tableControl.ts"));
    const columnResize = tableControl.statements.find(isClassDeclaration).members.find(member =>
        getNameOfDeclaration(member)?.getText(tableControl) === "startColumnResize");
    const isTableFitWidth = tableControl.statements.filter(isVariableStatement).find(statement =>
        statement.declarationList.declarations.some(declaration => declaration.name.getText(tableControl) === "isTableFitWidth"));
    assert.ok(columnResize && isTableFitWidth);
    const columnResizeSource = compile(isTableFitWidth.getText(tableControl) +
        "\nclass ColumnResizeController {" + columnResize.getText(tableControl) + "}");
    const members = wysiwyg.statements.find(isClassDeclaration).members.filter(member =>
        ["inputTimeout", "pendingInputTimeouts", "runningInputTasks", "scheduleInput", "runInput", "flushPendingInput"]
            .includes(getNameOfDeclaration(member)?.getText(wysiwyg)));
    const queue = compile("class InputQueue {" + members.map(member => member.getText(wysiwyg)).join("\n") + "}");
    const menu = read("../../menus/protyle.ts");
    const menuStart = menu.indexOf("const insertMenus = [];", menu.indexOf("export const tableMenu"));
    const menuSource = compile(menu.substring(menuStart, menu.indexOf("menus.push(...insertMenus);", menuStart)));
    const transactionFile = createSourceFile("transaction.ts", read("../wysiwyg/transaction.ts"));
    const transactionSource = compile(transactionFile.statements.filter(isVariableStatement).filter(statement =>
        statement.declarationList.declarations.some(declaration =>
            ["BULK_BLOCK_THRESHOLD", "hasLocalParagraphBatch", "collectTransactionAVRoots", "updateTransaction", "promiseTransaction"]
                .includes(declaration.name.getText(transactionFile))))
        .map(statement => statement.getText(transactionFile)).join("\n"));
    const commandSource = [["../wysiwyg/commonHotkey.ts", "commonHotkey"],
        ["../../boot/globalEvent/keydown.ts", "editKeydown"], ["../../command/context.ts", "getBlockContext"],
        ["../../command/context.ts", "captureCommandContext"], ["../../command/contextTargets.ts", "getCommandBlocks"],
        ["../../command/contextTargets.ts", "hasCommandEditorTarget"]].map(([file, name]) => {
        const parsed = createSourceFile(file, read(file));
        return compile(parsed.statements.filter(isVariableStatement).filter(statement =>
            statement.declarationList.declarations.some(declaration => declaration.name.getText(parsed) === name))
            .map(statement => statement.getText(parsed)).join("\n"));
    }).join("\n");
    const wysiwygSource = read("../wysiwyg/index.ts");
    const copyEnd = wysiwygSource.indexOf("copyPlainText(textPlain.slice(0, -1));") + "copyPlainText(textPlain.slice(0, -1));".length;
    const copyStart = wysiwygSource.lastIndexOf('let textPlain = "";', copyEnd);
    const copyPlainSource = compile(wysiwygSource.substring(copyStart, copyEnd));
    const gutterFile = createSourceFile("gutter.ts", read("../gutter/index.ts"));
    const gutterClass = gutterFile.statements.find(node => isClassDeclaration(node) && node.name.text === "Gutter");
    assert.ok(isClassDeclaration(gutterClass));
    const gutterRender = gutterClass.members.find(member => getNameOfDeclaration(member)?.getText(gutterFile) === "render");
    const gutterText = gutterRender.getText(gutterFile);
    const gutterStart = gutterText.indexOf("const cellFragment");
    const gutterEnd = gutterText.indexOf("// https://github.com/siyuan-note/siyuan/issues/4659", gutterStart);
    assert.ok(gutterStart >= 0 && gutterEnd > gutterStart);
    const gutterSource = compile("function render(protyle, element, target) {" +
        gutterText.substring(gutterStart, gutterEnd) + "return element; }");
    let mouseDownBinding: import("../../testSupport/typescript.mjs").CallExpression;
    const findMouseDown = (node: import("../../testSupport/typescript.mjs").Node) => {
        if (isCallExpression(node) && node.expression.getText(wysiwyg) === "this.element.addEventListener" &&
            node.arguments[0]?.getText(wysiwyg) === '"mousedown"' && node.arguments.length === 2) {
            assert.equal(mouseDownBinding, undefined);
            mouseDownBinding = node;
        }
        node.forEachChild(findMouseDown);
    };
    findMouseDown(wysiwyg);
    assert.ok(mouseDownBinding);
    const mouseDownSource = ["../util/hasClosest.ts", "../wysiwyg/getBlock.ts", "../wysiwyg/blockDragSelect.ts",
        "../util/tableSelection.ts", "../util/tableVirtualizationDOM.ts"]
        .map(file => compile(read(file))).join("\n") + "\n" +
        "const {getBlockSelectionModeElement, clearBlockSelectionMode} = (() => {" +
        compile(read("../wysiwyg/blockSelection.ts")) +
        "return {getBlockSelectionModeElement, clearBlockSelectionMode};})();\n" + compile(mouseDownBinding.getText(wysiwyg));
    const protyleCSS = require("sass").compile(path.resolve(__dirname, "../../assets/scss/protyle/_protyle.scss")).css;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-table-cell-input-test-"));
    const script = path.join(temporary, "run.cjs");
    const lutePath = path.resolve(__dirname, "../../../stage/protyle/js/lute/lute.min.js");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, width: 1000, height: 800, webPreferences: {
        nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false,
    }});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        await win.webContents.executeJavaScript(require("node:fs").readFileSync(${JSON.stringify(lutePath)}, "utf8"));
        console.log(await win.webContents.executeJavaScript(${JSON.stringify("const __name = value => value; (" +
        browserCases.toString() + ")(" + [source, queue, compile(read("tableCellRichEditor.ts")), menuSource, transactionSource, copyPlainSource, gutterSource, mouseDownSource, commandSource, columnResizeSource, protyleCSS]
            .map(value => JSON.stringify(value)).join(",") + ")")}));
        win.destroy();
        app.exit(0);
    } catch (error) {
        console.error(error);
        win.destroy();
        app.exit(1);
    }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, timeout: 40000, windowsHide: true});
        assert.match(result.stdout, /Table cell input handoff cases passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) &&
            path.basename(temporary).startsWith("siyuan-table-cell-input-test-")) {
            rmSync(temporary, {recursive: true, force: true});
        }
    }
});
