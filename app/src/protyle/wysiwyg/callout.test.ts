import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (sources: string[], luteSource: string, styles: string[]) => {
    const check: typeof assert = require("node:assert/strict");
    new Function(luteSource)();
    const lute = Lute.New();
    lute.SetKramdownIAL(true);
    lute.SetProtyleWYSIWYG(true);
    lute.SetCallout(true);
    Object.assign(window, {siyuan: {languages: {callout: "Callout", custom: "Custom", type: "Type"},
        config: {editor: {spellcheck: false, markdown: {}}, keymap: {editor: {insert: {}}}}}});
    const root = document.createElement("div");
    root.dataset.nodeId = "document";
    root.classList.add("protyle-wysiwyg");
    document.body.append(root);
    const protyle = {lute, wysiwyg: {element: root}, block: {showAll: false}, disabled: false} as unknown as IProtyle;
    let transactions: Array<{doOperations: IOperation[], undoOperations: IOperation[]}> = [];
    let inputOptions: Parameters<typeof import("../../dialog/inputDialog").openInputDialog>[0];
    let destroyed = false;
    let pending: Promise<boolean>;
    let pendingBusy = false;
    let failTransaction = false;
    let delayTransaction = false;
    let releaseTransaction: () => void;
    let selectedBlocks: HTMLElement[] = [];
    let rangeBlocks: HTMLElement[] = [];
    const dialog = {runPending: (task: () => Promise<boolean>) => {
        if (pendingBusy || destroyed) return Promise.resolve(false);
        pendingBusy = true;
        pending = task().then(success => { if (success) dialog.destroy(); return success; })
            .finally(() => { pendingBusy = false; });
        void pending.catch(() => {});
        return pending;
    }, invalidate: () => dialog.destroy(), destroy: () => {
        destroyed = true;
        inputOptions.destroyCallback?.();
    }} as Parameters<typeof inputOptions.onConfirm>[1];
    const identity = (html: string) => html;
    const dependencies = {
        Constants: {ATTRIBUTE_EDITING: "data-editing", ZWSP: "\u200b"},
        transaction: (_protyle: IProtyle, doOperations: IOperation[], undoOperations: IOperation[],
                      options?: {awaitResponse?: boolean}) => {
            transactions.push({doOperations, undoOperations});
            if (options?.awaitResponse) {
                if (failTransaction) return Promise.reject(new Error("save failed"));
                if (delayTransaction) return new Promise<void>(resolve => { releaseTransaction = resolve; });
            }
        },
        getContenteditableElement: (element: Element) => element.querySelector('[contenteditable="true"]'),
        isListMindmapListConversion: () => false,
        getPreviousBlockSibling: (element: Element) => element.previousElementSibling,
        getEmbedChildOperationParentID: (): undefined => undefined,
        getParentBlock: (element: Element) => element.parentElement.classList.contains("callout-content") ?
            element.parentElement.parentElement : element.parentElement,
        getNextBlockSibling: (element: Element) => element.nextElementSibling,
        getBlockOperationElements: () => [...selectedBlocks],
        getBlockElementsByRange: () => rangeBlocks,
        getUndoFocusContext: (_editor: Element, range: Range) => {
            if (range?.startContainer instanceof Element && range.startContainer.classList.contains("callout-title")) {
                return {undoFocusId: range.startContainer.closest<HTMLElement>("[data-node-id]").dataset.nodeId,
                    undoFocusStart: "0", undoFocusEnd: String(range.toString().length), undoFocusCalloutTitle: "true"};
            }
        },
        restoreFocusContext: () => {},
        isInEmbedBlock: (element: Element) => !!element.closest('[data-type="NodeBlockQueryEmbed"]'),
        setFold: () => ({}),
        unfoldListHeadings: (): IOperation[] => [],
        focusBlock: () => {}, hideElements: () => {},
        isTabsListConversion: () => false,
        convertListMindmapToList: (): undefined => undefined,
        cleanListMindmapHTML: identity,
        cleanHeadingNumberHTML: identity,
        cleanTableCellRichHTML: identity,
        cleanBlockSelectionModeHTML: identity,
        disposeCustomBlocksInElement: () => {},
        focusByWbr: () => root.querySelector("wbr")?.remove(),
        getEditorRange: () => document.createRange(),
        blockRender: () => {}, processRender: () => {}, highlightRender: () => {}, avRender: () => {},
        openInputDialog: (options: typeof inputOptions) => {
            inputOptions = options;
            destroyed = false;
            return dialog;
        },
        focusByRange: (range: Range) => {
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
        },
    };
    const emptyBlock = {} as typeof import("./emptyTextBlock");
    new Function("exports", "require", sources[10])(emptyBlock, () => dependencies);
    const presets = {} as typeof import("./calloutType");
    new Function("exports", sources[1])(presets);
    const conversions = new Function(...Object.keys(dependencies), "isEmptyParagraph", "CALLOUT_PRESETS", sources[0] +
        "\nreturn {turnsOneInto, turnsIntoOneTransaction, turnsIntoGroupsTransaction, insertEmptyCallout};")(
        ...Object.values(dependencies), emptyBlock.isEmptyParagraph, presets.CALLOUT_PRESETS);
    const callouts = {} as typeof import("./callout");
    new Function("exports", "require", sources[2])(callouts, () => ({...dependencies, ...conversions, ...presets}));
    const shortcuts = {} as typeof import("./calloutShortcut");
    new Function("exports", "require", sources[4])(shortcuts, () => ({...dependencies, ...conversions, ...callouts}));
    const menu = new Function("CALLOUT_PRESETS", "updateCalloutType", "updateCustomCalloutType",
        sources[3] + "\nreturn new CalloutMenu();")(presets.CALLOUT_PRESETS,
        callouts.updateCalloutType, callouts.updateCustomCalloutType) as {
        calloutTypeMenus: (protyle: IProtyle, elements: HTMLElement[]) => IMenu[];
    };
    const menus = () => menu.calloutTypeMenus(protyle, [root.firstElementChild as HTMLElement]);
    const setup = (markdown = "> # heading\n>\n> alpha\n>\n> - item\n>\n> > inner quote\n") => {
        transactions = [];
        protyle.disabled = false;
        root.innerHTML = lute.Md2BlockDOM(markdown);
        const block = root.firstElementChild as HTMLElement;
        block.setAttribute("custom-test", "kept");
        block.setAttribute("name", "sample");
        block.setAttribute("fold", "1");
        return block;
    };
    const ids = (element: Element) => [element, ...element.querySelectorAll("[data-node-id]")]
        .map(item => item.getAttribute("data-node-id"));
    const update = (operation: IOperation) => {
        check.equal(operation.action, "update");
        root.innerHTML = operation.data as string;
        root.querySelectorAll("wbr").forEach(item => item.remove());
        return root.firstElementChild as HTMLElement;
    };

    // 每种预设都直接转换引述块，内容和属性在一次撤销、重做后仍完整。
    for (const preset of presets.CALLOUT_PRESETS) {
        const source = setup();
        const originalIDs = ids(source);
        const originalHTML = source.outerHTML;
        const items = menus();
        check.deepEqual(items.map(item => item.id), [...presets.CALLOUT_PRESETS.map(item => item.id), "calloutCustom"]);
        check.ok(items.every(item => !item.current));
        items.find(item => item.id === preset.id).click(null, null);
        await Promise.resolve();
        const converted = root.firstElementChild as HTMLElement;
        check.equal(converted.dataset.type, "NodeCallout");
        check.equal(converted.dataset.subtype, preset.type);
        check.equal(converted.querySelector(".callout-title").textContent, preset.title);
        check.equal(converted.querySelector(".callout-icon").textContent, preset.icon);
        check.deepEqual(ids(converted), originalIDs);
        check.equal(converted.getAttribute("custom-test"), "kept");
        check.equal(converted.getAttribute("name"), "sample");
        check.equal(converted.getAttribute("fold"), "1");
        check.match(converted.textContent, /heading.*alpha.*item.*inner quote/s);
        check.equal(transactions.length, 1);
        const {doOperations, undoOperations} = transactions[0];
        check.equal(doOperations.length, 1);
        check.equal(undoOperations.length, 1);
        check.equal(doOperations[0].id, originalIDs[0]);
        check.equal(undoOperations[0].id, originalIDs[0]);
        const restored = update(undoOperations[0]);
        restored.querySelector("wbr")?.remove();
        check.equal(restored.outerHTML, originalHTML);
        check.equal(update(doOperations[0]).outerHTML, converted.outerHTML.replace(' data-editing="true"', ""));
    }

    // 空白引述块转换后选中预设标题，重做时恢复选区，原段落及其引用不变。
    for (const type of [...presets.CALLOUT_PRESETS.map(item => item.id), "calloutCustom"]) {
        const preset = presets.CALLOUT_PRESETS.find(item => item.id === type);
        const title = preset?.title || "";
        const quote = setup("> \u200b\n");
        quote.removeAttribute("fold");
        const paragraph = quote.querySelector<HTMLElement>('[data-type="NodeParagraph"]');
        paragraph.setAttribute("custom-note", "keep");
        const originalIDs = ids(quote);
        const original = quote.outerHTML;
        menus().find(item => item.id === type).click(null, null);
        if (type === "calloutCustom") {
            inputOptions.onConfirm("CUSTOM", dialog);
            await pending;
        }
        check.equal(transactions.length, 1);
        const {doOperations, undoOperations} = transactions[0];
        check.equal(doOperations.length, 1);
        check.equal(undoOperations.length, 1);
        check.equal(String(doOperations[0].data).includes("<wbr>"), !preset);
        const converted = root.firstElementChild as HTMLElement;
        check.equal(converted.dataset.subtype, preset?.type || "CUSTOM");
        check.equal(converted.querySelector(".callout-title").textContent, title);
        if (preset) {
            check.equal(window.getSelection().toString(), title);
            check.equal(window.getSelection().anchorNode, converted.querySelector(".callout-title"));
            check.deepEqual(doOperations[0].context, {undoFocusId: originalIDs[0], undoFocusStart: "0",
                undoFocusEnd: String(title.length), undoFocusCalloutTitle: "true"});
        }
        check.equal(converted.getAttribute("custom-test"), "kept");
        check.deepEqual(ids(converted), originalIDs);
        check.equal(converted.querySelector(".callout-content > div").getAttribute("custom-note"), "keep");
        const restored = update(undoOperations[0]);
        check.equal(restored.outerHTML, original);
        const redone = update(doOperations[0]);
        check.deepEqual(ids(redone), originalIDs);
        check.equal(redone.querySelector(".callout-title").textContent, title);
        check.equal(redone.querySelector(".callout-content > div").getAttribute("custom-note"), "keep");
    }

    // 自定义输入确认前不修改原块，空值和取消也不产生事务。
    const source = setup();
    const originalHTML = source.outerHTML;
    menus().find(item => item.id === "calloutCustom").click(null, null);
    check.equal(inputOptions.value, "");
    inputOptions.onConfirm("   ", dialog);
    check.equal(destroyed, false);
    check.equal(root.firstElementChild, source);
    check.equal(source.outerHTML, originalHTML);
    check.equal(transactions.length, 0);
    dialog.destroy();
    check.equal(root.firstElementChild, source);
    check.equal(source.outerHTML, originalHTML);
    menus().find(item => item.id === "calloutCustom").click(null, null);
    const customType = 'CUSTOM <type> " &';
    inputOptions.onConfirm(`  ${customType}  `, dialog);
    await pending;
    check.equal(destroyed, true);
    check.equal((root.firstElementChild as HTMLElement).dataset.subtype, customType);
    check.equal(root.querySelector(".callout-title").textContent, "Note");
    check.equal(transactions.length, 1);
    check.equal((update(transactions[0].undoOperations[0])).dataset.type, "NodeBlockquote");

    // 弹窗期间原块被移除或编辑器变为只读时不再执行转换。
    for (const stale of ["removed", "disabled"]) {
        const block = setup();
        menus().find(item => item.id === "calloutCustom").click(null, null);
        if (stale === "removed") {
            block.remove();
        } else {
            protyle.disabled = true;
        }
        inputOptions.onConfirm("CUSTOM", dialog);
        await pending;
        check.equal(transactions.length, 0);
        check.equal(block.dataset.type, "NodeBlockquote");
    }

    // 已有提示块仍保留用户自定义的标题，自定义类型也保留现有图标。
    setup("> [!TIP] My title\n> content\n");
    check.equal(menus().find(item => item.id === "calloutTip").current, true);
    menus().find(item => item.id === "calloutWarning").click(null, null);
    check.equal(root.querySelector(".callout-title").textContent, "My title");
    const icon = root.querySelector(".callout-icon").textContent;
    menus().find(item => item.id === "calloutCustom").click(null, null);
    check.equal(inputOptions.value, "WARNING");
    inputOptions.onConfirm("CUSTOM", dialog);
    await pending;
    check.equal(root.querySelector(".callout-title").textContent, "My title");
    check.equal(root.querySelector(".callout-icon").textContent, icon);
    check.equal((root.firstElementChild as HTMLElement).dataset.subtype, "CUSTOM");

    for (const markdown of ["> [!NOTE]\n> content\n", "> content\n"]) {
        const source = setup(markdown);
        const originalHTML = source.outerHTML;
        menus().find(item => item.id === "calloutCustom").click(null, null);
        failTransaction = true;
        inputOptions.onConfirm("RETRY", dialog);
        await check.rejects(pending, /save failed/);
        check.equal(destroyed, false);
        check.equal(source.outerHTML, originalHTML, "failed saves preserve the source, including quote conversion");
        failTransaction = false;
        delayTransaction = true;
        inputOptions.onConfirm("RETRY", dialog);
        inputOptions.onConfirm("RETRY", dialog);
        check.equal(transactions.length, 2, "one failed attempt and one pending retry");
        check.equal(destroyed, false);
        check.equal(source.dataset.type, markdown.includes("[!NOTE]") ? "NodeCallout" : "NodeBlockquote");
        check.notEqual(source.dataset.subtype, "RETRY");
        releaseTransaction();
        await pending;
        check.equal(destroyed, true);
        check.equal((root.firstElementChild as HTMLElement).dataset.subtype, "RETRY");
        delayTransaction = false;
    }

    const replacedQuote = setup("> replacement\n");
    menus().find(item => item.id === "calloutCustom").click(null, null);
    delayTransaction = true;
    inputOptions.onConfirm("REPLACED", dialog);
    const acknowledged = document.createElement("template");
    acknowledged.innerHTML = transactions[0].doOperations[0].data as string;
    replacedQuote.replaceWith(acknowledged.content.firstElementChild);
    releaseTransaction();
    await pending;
    check.equal(destroyed, true, "an acknowledged replacement closes without touching its detached source");
    check.equal((root.firstElementChild as HTMLElement).dataset.subtype, "REPLACED");
    check.equal(root.childElementCount, 1);
    delayTransaction = false;

    const shortcut = async (preset: typeof presets.CALLOUT_PRESETS[number], target: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(target.querySelector('[contenteditable="true"]') || target);
        range.collapse(true);
        await shortcuts.handleCalloutShortcut(protyle, target, range, preset);
    };
    for (const preset of presets.CALLOUT_PRESETS) {
        // 转换保留原块 ID，类型、标题和图标在同一次事务内生成。
        setup("text\n");
        const paragraph = root.firstElementChild as HTMLElement;
        paragraph.removeAttribute("fold");
        const id = paragraph.dataset.nodeId;
        await shortcut(preset, paragraph);
        const callout = root.firstElementChild as HTMLElement;
        check.equal(callout.dataset.subtype, preset.type);
        check.equal(callout.querySelector(".callout-icon").textContent, preset.icon);
        check.equal(callout.querySelector(".callout-title").textContent, preset.title);
        check.equal(callout.querySelector(".callout-content").firstElementChild.getAttribute("data-node-id"), id);
        check.equal(transactions.length, 1);
        check.equal(transactions[0].undoOperations.at(-1).action, "delete");
        transactions = [];
        await shortcut(preset, paragraph);
        check.equal(root.firstElementChild.getAttribute("data-type"), "NodeParagraph");
        check.ok(root.querySelector(`[data-node-id="${id}"]`));
        check.equal(transactions.length, 1);

        // 多子块和折叠子块沿用引述块的插入规则，插入锚点指向提示块而非内容包装元素。
        for (const folded of [false, true]) {
            const block = setup(`> [!${preset.type}]\n> first\n${folded ? "" : ">\n> second\n"}`);
            block.removeAttribute("fold");
            const child = block.querySelector<HTMLElement>(".callout-content > [data-node-id]");
            if (folded) {
                child.setAttribute("fold", "1");
            }
            await shortcut(preset, child);
            check.equal(transactions.length, 1);
            check.equal(transactions[0].doOperations[0].action, "insert");
            check.equal(transactions[0].doOperations[0].parentID, block.dataset.nodeId);
            check.equal(child.nextElementSibling.getAttribute("data-subtype"), preset.type);
            check.equal(child.nextElementSibling.querySelector(".callout-content").childElementCount, 0);
            check.equal(child.nextElementSibling.querySelector(".callout-title").textContent, preset.title);
            check.equal(window.getSelection().toString(), preset.title);
            check.equal(transactions[0].doOperations[0].context.undoFocusId, child.nextElementSibling.getAttribute("data-node-id"));
        }
    }
    const existing = setup("> [!NOTE] Custom title\n> content\n");
    existing.removeAttribute("fold");
    await shortcut(presets.CALLOUT_PRESETS[1], existing.querySelector(".callout-content > [data-node-id]"));
    check.equal(existing.dataset.subtype, "TIP");
    check.equal(existing.querySelector(".callout-title").textContent, "Custom title");
    check.equal(transactions.length, 1);

    setup("first\n\nsecond\n");
    selectedBlocks = Array.from(root.children) as HTMLElement[];
    await shortcut(presets.CALLOUT_PRESETS[2], selectedBlocks[0]);
    check.equal(transactions.length, 1);
    check.equal(root.firstElementChild.getAttribute("data-subtype"), "IMPORTANT");
    check.equal(root.querySelector(".callout-content").childElementCount, 2);
    selectedBlocks = [];

    setup("first\n\n> second\n");
    rangeBlocks = [root.firstElementChild as HTMLElement, root.querySelector(".bq > [data-node-id]")];
    const crossRange = document.createRange();
    crossRange.setStart(rangeBlocks[0].firstElementChild.firstChild, 0);
    crossRange.setEnd(rangeBlocks[1].firstElementChild.firstChild, 3);
    await shortcuts.handleCalloutShortcut(protyle, rangeBlocks[0], crossRange, presets.CALLOUT_PRESETS[3]);
    check.equal(transactions.length, 1);
    check.equal(root.querySelectorAll('[data-subtype="WARNING"]').length, 2);
    rangeBlocks = [];

    const editorRange = document.createRange();
    let focused: Element;
    const enterDependencies = {
        ...dependencies,
        focusBlock: (block: Element) => { focused = block; },
        getEditorRange: () => editorRange,
        getUndoFocusContext: () => ({
            undoFocusId: (editorRange.startContainer as HTMLElement).parentElement.dataset.nodeId,
        }),
        focusByWbr: (element: HTMLElement) => {
            const marker = element.querySelector("wbr");
            editorRange.setStartBefore(marker);
            editorRange.collapse(true);
            marker.remove();
        },
        canEnterCodeBlock: () => false,
        getTextWithoutSemanticMarkers: (element: Element) => element.textContent,
        getBlockSelectionModeElement: (): undefined => undefined,
        hasClosestByClassName: (): undefined => undefined,
        getEmbedChildOperationContext: (): undefined => undefined,
        isNotEditBlock: () => false,
        prepareInlineElementBoundaryMutation: () => {},
        getSelectionOffset: () => ({start: 0, end: 0}),
        activateTrackedRangeInsertion: () => {},
        scrollCenter: () => {},
        isMobile: () => false,
    };
    const enterHelpers = new Function(...Object.keys(enterDependencies), sources[5] +
        "\nreturn {genEmptyElement, insertEmptyBlock, getTopEmptyElement, deleteBlock};")(...Object.values(enterDependencies));
    const editor = {} as typeof import("./enter");
    new Function("exports", "require", sources[6])(editor, () => ({...enterDependencies, ...enterHelpers}));

    for (const hasBody of [false, true]) {
        const block = setup("> [!TIP] Custom title\n> body\n");
        block.removeAttribute("fold");
        const content = block.querySelector(".callout-content");
        if (!hasBody) content.replaceChildren();
        const empty = enterHelpers.genEmptyElement(false, false) as HTMLElement;
        content.append(empty);
        const emptyID = empty.dataset.nodeId;
        editorRange.selectNodeContents(empty.firstElementChild);
        editorRange.collapse(true);

        check.equal(await editor.enter(empty, editorRange, protyle), true);
        check.equal(transactions.length, 1);
        const {doOperations, undoOperations} = transactions[0];
        const following = block.nextElementSibling as HTMLElement;
        check.equal(block.querySelector(".callout-title").textContent, "Custom title");
        check.equal(content.childElementCount, 1);
        check.equal(following.dataset.type, "NodeParagraph");
        check.equal(editorRange.startContainer, following.firstElementChild);
        check.equal(doOperations.at(-1).previousID, block.dataset.nodeId);
        check.equal(doOperations.at(-1).id, following.dataset.nodeId);
        check.equal(undoOperations[0].id, following.dataset.nodeId);
        if (hasBody) {
            check.equal(doOperations[0].action, "delete");
            check.equal(doOperations[0].id, emptyID);
            check.equal(undoOperations[1].id, emptyID);
            check.equal(undoOperations[1].previousID, content.firstElementChild.getAttribute("data-node-id"));
        } else {
            check.equal(content.firstElementChild, empty);
            check.notEqual(following.dataset.nodeId, emptyID);
            check.deepEqual(doOperations.map(item => item.action), ["insert"]);
            check.deepEqual(undoOperations.map(item => item.action), ["delete"]);
            check.equal(undoOperations[0].context.undoFocusId, emptyID);
        }
    }
    const actions = {} as typeof import("./calloutActions");
    const fold = {} as typeof import("../util/blockFold");
    const focus = {} as typeof import("../util/focusFold");
    new Function("exports", sources[9])(focus);
    new Function("exports", "require", sources[8])(fold, () => ({...dependencies, ...focus,
        hasViewFoldContext: () => false, clearSelect() {}, preventScroll() {}, scrollCenter() {}}));
    new Function("exports", "require", sources[7])(actions, () => ({...dependencies, ...fold}));
    let selecting = false;
    Object.assign(protyle, {options: {}, toolbar: {isMultiSelectMode: () => selecting}});
    Object.assign(window.siyuan.languages, {collapse: "Collapse", expand: "Expand"});
    const outer = setup("> [!NOTE] Outer\n> Text\n>\n> > [!TIP] Nested\n> > Child\n");
    outer.removeAttribute("fold");
    const child = outer.querySelector<HTMLElement>(".callout");
    const original = lute.BlockDOM2StdMd(root.innerHTML);
    const dispose = actions.bindCalloutActions(protyle, root);
    const arrow = child.querySelector<HTMLButtonElement>('[data-callout-action="fold"]');
    check.deepEqual(Array.from(arrow.parentElement.querySelectorAll("button")), [arrow]);
    check.equal(lute.BlockDOM2StdMd(root.innerHTML), original, "controls stay out of Markdown");
    check.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /data-callout-action/);
    check.equal(arrow.getAttribute("aria-expanded"), "true");
    check.equal(arrow.getAttribute("aria-label"), "Collapse");
    getSelection().removeAllRanges();
    selecting = true;
    arrow.click();
    check.equal(transactions.length, 0);
    selecting = false;
    arrow.click();
    await Promise.resolve();
    check.equal(arrow.getAttribute("aria-expanded"), "false");
    check.equal(arrow.getAttribute("aria-label"), "Expand");
    check.equal(outer.hasAttribute("fold"), false);
    const style = document.head.appendChild(document.createElement("style"));
    const nested = document.body.appendChild(document.createElement("div"));
    nested.className = "protyle-wysiwyg";
    nested.innerHTML = lute.Md2BlockDOM("> [!IMPORTANT] Outer\n> > [!NOTE] Inner\n> > > [!WARNING] Nested\n");
    nested.style.setProperty("--b3-callout-important", "purple");
    nested.style.setProperty("--b3-callout-note", "blue");
    nested.style.setProperty("--b3-callout-warning", "orange");
    const blocks = nested.querySelectorAll(".callout");
    check.equal(blocks.length, 3);
    for (const css of styles) {
        style.textContent = css + "\nbutton[data-callout-action] { transition: none; }";
        for (const block of blocks) {
            const title = block.querySelector(":scope > .callout-info > .callout-title");
            check.equal(getComputedStyle(title).color, getComputedStyle(block, "::before").backgroundColor,
                `${title.textContent} title matches its own callout border`);
        }
        check.equal(getComputedStyle(arrow).opacity, "1", "collapsed callouts always show the arrow");
        const outerArrow = outer.querySelector<HTMLButtonElement>('[data-callout-action="fold"]');
        const outerTitle = outer.querySelector(".callout-title");
        const left = outerTitle.getBoundingClientRect().left;
        check.equal(getComputedStyle(outerArrow).opacity, "1", "mobile callouts keep the arrow visible without hover");
        outerArrow.focus();
        check.equal(outerTitle.getBoundingClientRect().left, left);
        outerArrow.blur();
        for (const width of [320, 720]) {
            root.style.width = width + "px";
            root.style.fontSize = width === 320 ? "24px" : "16px";
            const header = arrow.parentElement;
            const title = header.querySelector(".callout-title");
            title.textContent = "Nested callout with a long title";
            const bounds = header.getBoundingClientRect();
            check.equal(getComputedStyle(child.querySelector(".callout-content")).display, "none");
            check.equal(getComputedStyle(child).opacity, "1");
            let right = bounds.left;
            for (const item of header.children) {
                const rect = item.getBoundingClientRect();
                check.ok(rect.width > 0 && rect.left >= right && rect.right <= bounds.right, "header items fit without overlap");
                check.ok(Math.abs(rect.top + rect.height / 2 - bounds.top - bounds.height / 2) < 1, "centered header items");
                right = rect.right;
            }
            check.equal(header.querySelector(".callout-icon").getBoundingClientRect().left, bounds.left, "no blank space before the icon");
            check.equal(arrow.getBoundingClientRect().left - title.getBoundingClientRect().right, 4);
            check.equal(arrow.getBoundingClientRect().right, bounds.right);
        }
    }
    nested.remove();
    check.equal(transactions[0].doOperations[0].id, child.dataset.nodeId);
    check.equal(transactions[0].undoOperations[0].data, JSON.stringify({fold: ""}));
    child.removeAttribute("fold");
    await Promise.resolve();
    check.equal(arrow.getAttribute("aria-label"), "Collapse", "undoing a fold updates the action");
    child.setAttribute("fold", "1");
    await Promise.resolve();
    check.equal(arrow.getAttribute("aria-label"), "Expand");
    Object.assign(protyle.block, {id: child.dataset.nodeId, rootID: "doc", showAll: true});
    await focus.applyFocusFold(protyle);
    check.equal(arrow.getAttribute("aria-expanded"), "true");
    check.equal(arrow.getAttribute("aria-label"), "Collapse");
    check.equal(arrow.parentElement.querySelectorAll("button").length, 1, "focus keeps only the fold arrow");
    protyle.block.showAll = false;
    await focus.applyFocusFold(protyle);
    check.equal(child.getAttribute("fold"), "1");
    check.equal(arrow.getAttribute("aria-label"), "Expand");
    check.equal(transactions.length, 1, "temporary expansion must not write to the document");
    root.innerHTML = root.innerHTML + '<div class="tab-item"><div class="callout-info"></div></div>';
    await Promise.resolve();
    check.equal(root.querySelectorAll("button[data-callout-action]").length, 2);
    root.querySelector<HTMLButtonElement>('.callout .callout [data-callout-action="fold"]').click();
    check.equal(transactions.length, 2, "restored buttons handle a click once");
    const compact = setup("> [!tip] Title only");
    compact.removeAttribute("fold");
    const body = compact.querySelector(".callout-content");
    const title = compact.querySelector(".callout-title");
    editorRange.selectNodeContents(title);
    editorRange.collapse(false);
    await Promise.resolve();
    check.equal(body.childElementCount, 0);
    check.equal(compact.querySelector("button"), null);
    check.equal(lute.BlockDOM2StdMd(compact.outerHTML).trim().split("\n").length, 1);
    const titleActions = {} as typeof import("./callout");
    new Function("exports", "require", sources[2])(titleActions, () => ({...enterDependencies, ...enterHelpers}));
    titleActions.enterCalloutBody(protyle, compact);
    await Promise.resolve();
    check.equal(body.childElementCount, 1);
    check.equal(editorRange.startContainer, body.firstElementChild.firstElementChild);
    check.equal(transactions[0].doOperations[0].parentID, compact.dataset.nodeId);
    check.equal(transactions[0].undoOperations[0].action, "delete");
    check.ok(compact.querySelector('[data-callout-action="fold"]'));
    titleActions.enterCalloutBody(protyle, compact);
    check.equal(body.childElementCount, 1);
    // 另一窗口回放删除最后一个正文块的事务时也应保留标题。
    enterHelpers.deleteBlock([body.firstElementChild], body.firstElementChild.getAttribute("data-node-id"), protyle, false);
    await Promise.resolve();
    check.ok(root.contains(compact));
    check.equal(body.childElementCount, 0);
    check.equal(compact.querySelector("button"), null);
    titleActions.enterCalloutBody(protyle, compact);
    focused = undefined;
    enterHelpers.deleteBlock([body.firstElementChild], body.firstElementChild.getAttribute("data-node-id"), protyle, true);
    check.equal(focused, compact);
    dispose();
    return "Callout editor cases passed";
};

test("callout conversion, paragraph exit, folding and focus preserve content and undo", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const source = createSourceFile("transaction.ts", readFileSync(path.join(__dirname, "transaction.ts"), "utf8"));
    const conversionSource = source.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(item => ["turnsOneInto", "updateTransaction", "turnsIntoOneTransaction",
            "turnsIntoGroupsTransaction", "insertEmptyQuoteBlock", "insertEmptyCallout", "selectNewCalloutTitle"].includes(item.name.getText(source))))
        .map(statement => statement.getText(source).replace(/^export /, "")).join("\n");
    const gutter = createSourceFile("index.ts", readFileSync(path.join(__dirname, "../gutter/index.ts"), "utf8"));
    const menuSource = gutter.statements.filter(isClassDeclaration).find(item => item.name?.text === "Gutter")
        .members.find(item => getNameOfDeclaration(item)?.getText(gutter) === "calloutTypeMenus").getText(gutter);
    const readDeclarations = (file: string, names: string[]) => {
        const parsed = createSourceFile(file, readFileSync(path.join(__dirname, file), "utf8"));
        return parsed.statements.filter(statement => isVariableStatement(statement) &&
            statement.declarationList.declarations.some(item => names.includes(item.name.getText(parsed))))
            .map(statement => statement.getText(parsed).replace(/^export /, "")).join("\n");
    };
    const enterHelpersSource = readDeclarations("../../block/util.ts", ["genEmptyElement", "insertEmptyBlock"]) + "\n" +
        readDeclarations("getBlock.ts", ["getTopEmptyElement", "getTopAloneElement"]) + "\n" +
        readDeclarations("transaction.ts", ["deleteBlock", "refreshSbs"]);
    const sources = [conversionSource, readFileSync(path.join(__dirname, "calloutType.ts"), "utf8"),
        readFileSync(path.join(__dirname, "callout.ts"), "utf8"), `class CalloutMenu { ${menuSource} }`,
        readFileSync(path.join(__dirname, "calloutShortcut.ts"), "utf8"), enterHelpersSource,
        readFileSync(path.join(__dirname, "enter.ts"), "utf8"), readFileSync(path.join(__dirname, "calloutActions.ts"), "utf8"),
        readFileSync(path.join(__dirname, "../util/blockFold.ts"), "utf8"), readFileSync(path.join(__dirname, "../util/focusFold.ts"), "utf8"),
        readFileSync(path.join(__dirname, "emptyTextBlock.ts"), "utf8")]
        .map(text => transpileModule(text, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText);
    const luteSource = readFileSync("stage/protyle/js/lute/lute.min.js", "utf8");
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-callout-test-"));
    const script = path.join(temporary, "run.cjs");
    const sass = require("sass");
    const styles = ["base", "mobile"].map(entry => sass.compile(path.resolve(__dirname,
        `../../assets/scss/${entry}.scss`), {logger: sass.Logger.silent}).css);
    const code = "(async () => { try { const __name = value => value; return await (" + browserCases.toString() + ")(" +
        JSON.stringify(sources) + "," + JSON.stringify(luteSource) + "," + JSON.stringify(styles) +
        "); } catch (error) { return error.stack; } })()";
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(code)}));
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, windowsHide: true, timeout: 40000});
        assert.match(result.stdout, /Callout editor cases passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) &&
            path.basename(temporary).startsWith("siyuan-callout-test-")) {
            rmSync(temporary, {recursive: true, force: true});
        }
    }
});
