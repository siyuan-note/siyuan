import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, isImportDeclaration, isVariableStatement, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (source: string) => {
    const check = require("node:assert/strict");
    const hidden = () => Object.assign(document.createElement("div"), {className: "fn__none"});
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    root.contentEditable = "true";
    document.body.append(root);
    const calls: {nodeElement: HTMLElement, type: string}[] = [];
    const noop = (): undefined => undefined;
    window.siyuan = {config: {editor: {cursorSurroundingLines: 0}, keymap: {general: {}, editor: {
        general: {}, heading: {}, list: {}, insert: {
            list: {custom: "⌘J"}, "ordered-list": {custom: "⇧⌘J"}, check: {custom: "⌘L"},
        },
    }}}, menus: {menu: {element: hidden(), remove: noop}}} as any;
    const dependencies = {
        CALLOUT_PRESETS: new Array<import("./calloutType").ICalloutPreset>(),
        Constants: {KEYCODELIST: {27: "Escape", 38: "↑", 40: "↓", 74: "J", 76: "L"}, MENU_BLOCK_MULTI: "multi",
            CUSTOM_SY_LIST_MINDMAP: "custom-sy-list-mindmap"},
        bindVerticalNavigationReset: noop, getAVTemplateInteractiveElement: noop,
        handleDocumentBoundaryHotkey: noop,
        handleReadonlyAttributeHotkey: () => false,
        prepareVerticalNavigation: noop, avKeydown: noop, fixTable: noop, commonHotkey: noop,
        countBlockWord: noop, clearAtomicFocus: noop,
        setInsertWbrHTML: noop, getAtomicVerticalNavigationOwner: noop, revealTabsForTarget: noop,
        formatPainter: {deactivate: () => false},
        isMac: () => false,
        isInIOS: () => false,
        isProtyleListItemFragment: () => false,
        getAdjacentVisibleBlock: (element: Element, direction: string) =>
            direction === "up" ? element.previousElementSibling : element.nextElementSibling,
        hideElements: (panels: string[]) => {
            if (panels.includes("select")) {
                root.querySelectorAll(".protyle-wysiwyg--select, .protyle-wysiwyg--select-mode").forEach(element =>
                    element.classList.remove("protyle-wysiwyg--select", "protyle-wysiwyg--select-mode"));
            }
        },
        turnsOneInto: (options: any) => calls.push(options),
        turnsIntoOneTransaction: (options: any) => calls.push({nodeElement: options.selectsElement[0], type: options.type}),
    };
    const {keydown, restoreGutterRange, getEditorRange} = new Function(...Object.keys(dependencies),
        source + "; return {keydown, restoreGutterRange, getEditorRange};")(...Object.values(dependencies));
    const protyle = {wysiwyg: {element: root}, selectElement: hidden(), contentElement: root,
        toolbar: {element: hidden(), subElement: hidden(), range: undefined as Range}, hint: {element: hidden()},
        options: {render: {}, toolbar: [] as IMenuItem[]}, block: {}, scroll: {}};
    keydown(protyle, root);
    let failure: unknown;
    window.addEventListener("unhandledrejection", event => {
        event.preventDefault();
        failure = event.reason;
    });
    const press = async (key: string, keyCode: number, ctrlKey = false, shiftKey = false) => {
        const event = new KeyboardEvent("keydown", {key, keyCode, ctrlKey, shiftKey, bubbles: true, cancelable: true});
        document.activeElement.dispatchEvent(event);
        await new Promise(resolve => setTimeout(resolve, 0));
        if (failure) {
            throw failure;
        }
        return event;
    };
    root.innerHTML = '<div data-type="NodeParagraph" data-node-id="paragraph">Text</div>' +
        '<div class="av" contenteditable="false"><button data-type="av-sub-items-add"></button></div>';
    root.focus();
    getSelection().collapse(root.firstElementChild.firstChild, 0);
    const add = root.querySelector("button");
    let clicks = 0;
    add.addEventListener("click", () => clicks++);
    add.focus();
    check.ok((await press("Enter", 13)).defaultPrevented);
    check.ok((await press(" ", 32)).defaultPrevented);
    add.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", repeat: true, bubbles: true, cancelable: true}));
    check.equal(clicks, 2);
    for (const conversion of ["OL2UL", "UL2OL", "UL2TL"]) {
        root.innerHTML = '<div data-type="NodeMindmap" data-node-id="map" class="mindmap" data-subtype="u">' +
            '<div class="mindmap-view" contenteditable="false">Map</div></div>' +
            '<div data-type="NodeParagraph" data-node-id="paragraph"><div contenteditable="true">Text</div></div>';
        const mindmap = root.firstElementChild;
        const paragraph = root.lastElementChild;
        root.focus();
        getSelection().setBaseAndExtent(paragraph.firstChild.firstChild, 0, paragraph.firstChild.firstChild, 0);
        calls.length = 0;
        await press("Escape", 27);
        check.ok(paragraph.classList.contains("protyle-wysiwyg--select-mode"));
        await press("ArrowUp", 38);
        check.ok(mindmap.classList.contains("protyle-wysiwyg--select-mode"));
        check.equal(root.querySelector(".protyle-wysiwyg--select"), null);
        check.ok(paragraph.contains(getSelection().anchorNode));
        const event = await press(conversion === "UL2TL" ? "l" : "j", conversion === "UL2TL" ? 76 : 74,
            true, conversion === "UL2OL");
        check.ok(event.defaultPrevented);
        check.equal(calls.length, 1);
        check.equal(calls[0].nodeElement, mindmap);
        check.equal(calls[0].type, conversion);

        // 点击画布后通过块标选中整块，菜单恢复选区时必须把快捷键交回正文编辑器。
        root.innerHTML = '<div data-type="NodeMindmap" data-node-id="map" class="mindmap" data-subtype="u">' +
            '<div class="mindmap-view" contenteditable="false" tabindex="0">Map</div></div>';
        const selectedMap = root.firstElementChild;
        const canvas = selectedMap.firstElementChild as HTMLElement;
        canvas.addEventListener("keydown", event => event.stopPropagation());
        canvas.focus();
        getSelection().setBaseAndExtent(canvas.firstChild, 0, canvas.firstChild, 0);
        selectedMap.classList.add("protyle-wysiwyg--select");
        protyle.toolbar.range = getEditorRange(selectedMap);
        restoreGutterRange(protyle);
        check.equal(document.activeElement, root, "whole-block shortcuts retain editor focus");
        check.equal(getSelection().rangeCount, 0, "whole-block menus must not place a native caret in the canvas");
        check.equal(protyle.toolbar.range.startContainer, selectedMap);
        check.equal(protyle.toolbar.range.collapsed, true);
        check.equal(getEditorRange(root).startContainer, selectedMap, "range reads resolve the selected block");
        check.equal(getSelection().rangeCount, 0, "range reads keep the native caret empty");
        calls.length = 0;
        const clickEvent = await press(conversion === "UL2TL" ? "l" : "j", conversion === "UL2TL" ? 76 : 74,
            true, conversion === "UL2OL");
        check.ok(clickEvent.defaultPrevented);
        check.equal(calls.length, 1);
        check.equal(calls[0].nodeElement, selectedMap);
        check.equal(calls[0].type, conversion);
    }
    root.innerHTML = '<div data-type="NodeMindmap" data-node-id="map" class="mindmap protyle-wysiwyg--select">' +
        '<div class="mindmap-view" contenteditable="false">Map</div></div>' +
        '<div data-type="NodeParagraph" data-node-id="text"><div contenteditable="true">Text</div></div>';
    const text = root.lastElementChild.firstChild.firstChild;
    getSelection().setBaseAndExtent(text, 1, text, 1);
    const textRange = getEditorRange(root);
    check.equal(textRange.startContainer, text, "an existing text selection takes priority over block state");
    check.equal(textRange.startOffset, 1);
    const other = document.createElement("div");
    other.className = "protyle-wysiwyg";
    other.contentEditable = "true";
    other.innerHTML = '<div data-type="NodeParagraph" data-node-id="other"><div contenteditable="true">Other</div></div>';
    document.body.append(other);
    getSelection().removeAllRanges();
    const otherRange = getEditorRange(other);
    check.ok(other.contains(otherRange.startContainer), "range fallback stays within its editor");
    other.remove();

    // 选区超过一屏后反向收缩时，滚动跟随活动端，起点保持不变。
    root.style.cssText = "height: 180px; overflow: auto; font: 16px/30px monospace";
    root.innerHTML = Array.from({length: 20}, (_, i) =>
        `<div data-node-id="p${i}" data-type="NodeParagraph"><div contenteditable="true">Line ${i}</div></div>`).join("");
    root.focus();
    getSelection().collapse(root.children[3].firstChild.firstChild, 0);
    await press("Escape", 27);
    window.siyuan.config.editor.cursorSurroundingLines = 2;
    await press("ArrowDown", 40);
    check.equal(root.getBoundingClientRect().bottom - root.children[4].getBoundingClientRect().bottom, 60);
    for (let i = 0; i < 8; i++) {
        await press("ArrowDown", 40, false, true);
    }
    const active = () => root.querySelector("[select-end]");
    check.equal(active(), root.children[12]);
    check.equal(root.getBoundingClientRect().bottom - active().getBoundingClientRect().bottom, 60);
    for (let i = 0; i < 5; i++) {
        await press("ArrowUp", 38, false, true);
    }
    check.equal(active(), root.children[7]);
    check.equal(root.querySelector("[select-start]"), root.children[4]);
    check.equal(active().getBoundingClientRect().top - root.getBoundingClientRect().top, 60);
    window.siyuan.config.editor.cursorSurroundingLines = 0;
    for (let i = 0; i < 4; i++) {
        await press("ArrowDown", 40, false, true);
    }
    check.equal(active().getBoundingClientRect().bottom, root.getBoundingClientRect().bottom);
    return "Keyboard block selection cases passed";
};

test("keyboard block selection preserves scroll margins and routes mindmap shortcuts to the editor", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const read = (name: string) => readFileSync(path.join(__dirname, name + ".ts"), "utf8");
    const extract = (file: string, names?: string[]) => {
        const source = createSourceFile(file, read(file));
        if (names) {
            return names.map(name => {
                const declaration = source.statements.filter(isVariableStatement).flatMap(statement =>
                    Array.from(statement.declarationList.declarations)).find(item => item.name.getText(source) === name);
                return `const ${name} = ${declaration.initializer.getText(source)};`;
            }).join("\n");
        }
        return source.statements.filter(statement => !isImportDeclaration(statement))
            .map(statement => statement.getText(source).replace(/^export /, "")).join("\n");
    };
    const source = transpileModule([
        extract("../util/hasClosest"), extract("getBlock"),
        extract("../../util/keymapBindings"), extract("../../util/shortcut"),
        extract("../util/hotKey", ["matchHotKey", "matchAuxiliaryHotKey"]),
        extract("../util/compatibility", ["isNotCtrl", "isOnlyMeta"]),
        `const {BLOCK_SELECTION_CLASS, getBlockSelectionModeElement, setBlockSelectionModeElement,
            clearBlockSelectionMode, clearBlockSelection, isContinuousBlockSelection,
            getBlockOperationElements, getBlockSelectionStatusIDs} = (() => {${extract("blockSelection")}
            return {BLOCK_SELECTION_CLASS, getBlockSelectionModeElement, setBlockSelectionModeElement,
                clearBlockSelectionMode, clearBlockSelection, isContinuousBlockSelection,
                getBlockOperationElements, getBlockSelectionStatusIDs};})();`, extract("listContext"),
        (extract("../util/selectionOffsets", ["focusByRange"]) +
        extract("../util/selection", ["getEditorRange", "focusBlock", "setFirstNodeRange"])),
        extract("../gutter/index", ["restoreGutterRange"]),
        extract("caretScrollCore", ["getCaretScrollDelta"]),
        extract("caretScroll", ["getLineHeight", "scrollBlockSelectionIntoView"]),
        extract("commonHotkey", ["getStartEndElement", "upSelect", "downSelect"]),
        extract("verticalNavigation", ["focusAtomicRegion", "focusVerticalBlockSelection"]), extract("keydown"),
    ].join("\n"), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-list-shortcut-test-"));
    const script = path.join(temporary, "run.cjs");
    const expression = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(source)})`;
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false}});
    try {
        await win.loadURL("about:blank");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(expression)}));
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, timeout: 40000, windowsHide: true});
        assert.match(result.stdout, /Keyboard block selection cases passed/);
    } finally {
        assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
        assert.ok(path.basename(temporary).startsWith("siyuan-list-shortcut-test-"));
        rmSync(temporary, {recursive: true, force: true});
    }
});
