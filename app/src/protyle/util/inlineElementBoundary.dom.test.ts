import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (sources: Record<string, string>, entrySource: string, selectionSource: string,
                            siblingSource: string, escapeSource: string) => {
    const check: typeof assert = require("node:assert/strict");
    const {ipcRenderer} = require("electron");
    const modules: Record<string, {exports: any}> = {};
    const load = (name: string) => {
        if (modules[name]) {
            return modules[name].exports;
        }
        const module = {exports: {}};
        modules[name] = module;
        new Function("require", "module", "exports", sources[name])((dependency: string) => {
            const parts = name.split("/");
            parts.pop();
            dependency.split("/").forEach(part => {
                if (part === "..") {
                    parts.pop();
                } else if (part !== ".") {
                    parts.push(part);
                }
            });
            return load(parts.join("/"));
        }, module, module.exports);
        return module.exports;
    };
    const marker: typeof import("./inlineElementMarker") = load("util/inlineElementMarker");
    const boundary: typeof import("./inlineElementBoundary") = load("util/inlineElementBoundary");
    const Constants = {ZWSP: "\u200b", WORD_JOINER: "\u2060", ATTRIBUTE_EDITING: "data-editing"};
    const siblings = new Function(siblingSource + "return {hasPreviousSibling, hasNextSibling};")();
    const focusByRange = (range: Range) => {
        getSelection().removeAllRanges();
        getSelection().addRange(range);
    };
    const selectionDeps = {Constants, ...marker, ...siblings, focusByRange,
        selectIsEditor: (element: Element, range: Range) => element.contains(range.startContainer)};
    const selection = new Function(...Object.keys(selectionDeps), selectionSource +
        "return {getSelectionOffset, focusByWbr};")(...Object.values(selectionDeps));
    const lute = boundary.protectLuteInlineElementBoundaries(Lute.New());
    lute.SetTextMark(true);
    lute.SetTag(true);
    lute.SetSup(true);
    lute.SetSub(true);
    lute.SetKramdownIAL(true);
    lute.SetProtyleWYSIWYG(true);
    lute.SetSpin(true);
    const paragraph = (html: string) => `<div data-type="NodeParagraph" class="p" data-node-id="${Lute.NewNodeID()}">` +
        `<div contenteditable="true">${html}</div><div class="protyle-attr" contenteditable="false"></div></div>`;
    const dependencies = {
        Constants, ...marker, ...boundary, ...selection, ...siblings,
        BLOCK_SELECTION_CLASS: "protyle-wysiwyg--select", getBlockSelectionModeElement: (): undefined => undefined,
        hasClosestByClassName: (element: Element, name: string) => element.closest("." + name),
        hasClosestByAttribute: (node: Node, name: string, value: string) =>
            (node.nodeType === 1 ? node as Element : node.parentElement).closest(`[${name}~="${value}"]`),
        getEmbedChildOperationContext: (): undefined => undefined, isNotEditBlock: () => false,
        getContenteditableElement: (element: Element) => element.querySelector('[contenteditable="true"]'),
        canEnterCodeBlock: () => false, getParentBlock: (element: Element) => element.parentElement,
        getPreviousBlockSibling: (element: Element) => element.previousElementSibling,
        getUndoFocusContext: () => ({}), activateTrackedRangeInsertion() {},
        genEmptyElement: (_plain: boolean, withWbr: boolean) => {
            const element = document.createElement("div");
            element.innerHTML = paragraph(withWbr ? "<wbr>" : "");
            return element.firstElementChild;
        },
        genEmptyBlock: (_plain: boolean, withWbr: boolean) => paragraph(withWbr ? "<wbr>" : ""),
        isEmptyListItemBlock: () => false, shouldCreateListItemChildOnEnter: () => false,
        getFocusedParentOrderedList: async () => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return document.createElement("div");
        },
        getFocusedOrderedListInsertOperations: (): {doOperations: IOperation[], undoOperations: IOperation[]} =>
            ({doOperations: [], undoOperations: []}),
        updateListOrder() {}, blockRender() {}, processRender() {}, updateTransaction() {},
        restoreFlashcardV2Badges() {}, renderImageActions() {},
        hasCodeBlockFence: () => false, transaction() {}, mathRender() {}, scrollCenter() {},
    };
    const {enter, softEnter} = new Function(...Object.keys(dependencies), entrySource +
        "return {enter, softEnter};")(...Object.values(dependencies));
    Object.assign(window, {siyuan: {config: {editor: {markdown: {}}}}});

    const escapeInline = new Function(...Object.keys(dependencies), escapeSource +
        "return Editor.prototype.escapeInline;")(...Object.values(dependencies));
    for (const prefix of ["", "first\n", "first<br>"]) {
        const editor = document.createElement("div");
        editor.style.whiteSpace = "pre-wrap";
        editor.innerHTML = paragraph(prefix + '<span data-type="a" data-href="https://example.org">link</span>');
        document.body.append(editor);
        const link = editor.querySelector("span");
        const content = link.parentElement;
        content.addEventListener("input", (event: InputEvent) => {
            escapeInline({toolbar: {getCurrentType: () => ["a"]}}, getSelection().getRangeAt(0), event);
        });
        content.focus();
        getSelection().collapse(link.firstChild, 0);
        await ipcRenderer.invoke("type-text", "x");
        await ipcRenderer.invoke("type-text", "y");
        check.equal(link.textContent, "link", JSON.stringify(prefix));
        check.equal(content.textContent, prefix.replace("<br>", "") + "xylink");
        check.equal(link.contains(getSelection().anchorNode), false);
        check.equal(link.dataset.href, "https://example.org");
        getSelection().collapse(link.firstChild, 2);
        await ipcRenderer.invoke("type-text", "z");
        check.equal(link.textContent, "liznk");
        editor.remove();
    }
    for (const [prefix, type, outside] of [["first\n", "a strong", true], ["first ", "a", false],
        ["first\n", "strong", false]] as const) {
        const content = document.createElement("div");
        content.innerHTML = prefix + '<span data-type="' + type + '">A&amp;Blabel</span>';
        const span = content.querySelector("span");
        const range = document.createRange();
        range.setStart(span.firstChild, 3);
        escapeInline({toolbar: {getCurrentType: () => type.split(" ")}}, range, {data: "A&B"});
        check.equal(span.textContent, outside ? "label" : "A&Blabel");
        check.equal(content.textContent, prefix + "A&Blabel");
    }

    for (const types of [["sup", "sub"], ["sub", "sup"], ["strong sup", "em sub"], ["code", "kbd"], ["tag", "code"]]) {
        const editor = document.createElement("div");
        editor.contentEditable = "true";
        editor.innerHTML = paragraph(`22<span data-type="${types[0]}">2</span><span data-type="${types[1]}">3</span>`);
        document.body.append(editor);
        marker.normalizeSemanticInlineElements(editor);
        const [first, second] = Array.from(editor.querySelectorAll<HTMLElement>("span[data-type]"));
        const shared = first.nextSibling;
        const range = document.createRange();
        range.setStart(second.firstChild, marker.getSemanticInternalMarkerPrefixLength(second.textContent));
        range.collapse(true);
        check.equal(marker.moveCaretAcrossSemanticMarker(range, "left"), true);
        check.equal(range.startContainer, shared);
        check.equal(range.startOffset, 1, `${types.join("/")}: shared boundary uses normal caret metrics`);
        check.equal(marker.moveCaretAcrossSemanticMarker(range, "left"), true);
        check.equal(first.contains(range.startContainer), true);
        check.equal(range.startOffset, first.textContent.length);
        check.equal(marker.moveCaretAcrossSemanticMarker(range, "right"), true);
        check.equal(range.startContainer, shared);
        check.equal(range.startOffset, 1);
        check.equal(marker.moveCaretAcrossSemanticMarker(range, "right"), true);
        check.equal(second.contains(range.startContainer), true);
        check.equal(marker.moveCaretForSemanticDelete(range, false), true);
        check.equal(range.startContainer, shared);
        check.equal(range.startOffset, 1);
        editor.remove();
    }

    const style = document.createElement("style");
    style.textContent = '[data-type~="sup"]{vertical-align:super;font-size:.8em}' +
        '[data-type~="sub"]{vertical-align:sub;font-size:.8em}';
    document.head.append(style);
    for (const type of ["sup", "sub", "strong sup", "em sub", "code", "kbd", "tag"]) {
        const editor = document.createElement("div");
        editor.contentEditable = "true";
        editor.style.fontSize = "24px";
        editor.innerHTML = paragraph(`22<span data-type="${type}">23</span>`);
        document.body.append(editor);
        marker.normalizeSemanticInlineElements(editor);
        editor.addEventListener("click", (event: MouseEvent) => {
            const range = getSelection().getRangeAt(0);
            if (marker.normalizeSemanticCaretAfterClick(range, event.clientX)) {
                focusByRange(range);
            }
        });
        const inline = editor.querySelector<HTMLElement>("span[data-type]");
        const bounds = inline.getBoundingClientRect();
        editor.focus();
        await ipcRenderer.invoke("click-point", {x: Math.ceil(bounds.right + 40),
            y: Math.round(editor.getBoundingClientRect().top + editor.getBoundingClientRect().height / 2)});
        const range = getSelection().getRangeAt(0);
        check.equal(range.startContainer, inline.nextSibling, `${type}: click after the final inline`);
        check.equal(range.startOffset, 1, `${type}: click uses the trailing boundary's normal text metrics`);
        await ipcRenderer.invoke("type-text", "x");
        check.equal(marker.getSemanticInlineVisibleText(inline), "23");
        check.equal(marker.getTextWithoutSemanticMarkers(editor).replace(/\u200b/g, ""), "2223x");
        range.setStart(inline.firstChild, inline.textContent.length);
        range.collapse(true);
        check.equal(marker.normalizeSemanticCaretAfterClick(range, bounds.right - 1), false,
            "clicks inside the text keep its format");
        range.selectNodeContents(inline);
        check.equal(marker.normalizeSemanticCaretAfterClick(range, bounds.right + 40), false,
            "text selections remain unchanged");
        range.setStart(inline.nextSibling, 0);
        range.collapse(true);
        check.equal(marker.normalizeSemanticCaretAfterClick(range, bounds.right + 40), true);
        check.equal(range.startOffset, 1);
        range.setStartAfter(inline);
        range.collapse(true);
        check.equal(marker.normalizeSemanticCaretAfterClick(range, bounds.right + 40), true);
        check.equal(range.startContainer, inline.nextSibling);
        check.equal(range.startOffset, 1);
        editor.remove();
    }
    style.remove();

    for (const type of ["sup", "sub", "strong sup", "em sub"]) {
        for (const direction of ["left", "right"] as const) {
            for (const action of ["type", "paste"]) {
                const editor = document.createElement("div");
                editor.className = "protyle-wysiwyg";
                editor.contentEditable = "true";
                editor.innerHTML = paragraph(`<span data-type="${type}">2</span>`);
                document.body.append(editor);
                marker.normalizeSemanticInlineElements(editor);
                const inline = editor.querySelector<HTMLElement>("span[data-type]");
                const range = document.createRange();
                range.setStart(inline.firstChild, direction === "left" ?
                    marker.getSemanticInternalMarkerPrefixLength(inline.textContent) : inline.textContent.length);
                range.collapse(true);
                check.equal(marker.moveCaretAcrossSemanticMarker(range, direction), true);
                check.equal(inline.contains(range.startContainer), false);
                check.equal(marker.moveCaretAcrossSemanticMarker(range, direction === "left" ? "right" : "left"), true);
                check.equal(inline.contains(range.startContainer), true);
                check.equal(marker.moveCaretAcrossSemanticMarker(range, direction), true);
                editor.focus();
                focusByRange(range);
                const before = lute.SpinBlockDOM(editor.innerHTML);
                editor.addEventListener("beforeinput", () =>
                    boundary.prepareInlineElementBoundaryMutation(getSelection().getRangeAt(0)));
                editor.addEventListener("input", () => marker.normalizeSemanticInlineElements(editor));
                if (action === "type") {
                    await ipcRenderer.invoke("type-text", "x");
                } else {
                    document.execCommand("insertHTML", false, "pasted");
                }
                const inserted = action === "type" ? "x" : "pasted";
                const expected = direction === "left" ? inserted + "2" : "2" + inserted;
                check.equal(marker.getSemanticInlineVisibleText(inline), "2", `${type}/${direction}/${action}`);
                check.equal(inline.contains(getSelection().anchorNode), false);
                const after = lute.SpinBlockDOM(editor.innerHTML);
                for (const [html, text] of [[before, "2"], [after, expected], [before, "2"], [after, expected]]) {
                    editor.innerHTML = html;
                    marker.normalizeSemanticInlineElements(editor);
                    check.equal(marker.getTextWithoutSemanticMarkers(editor).replace(/\u200b/g, ""), text);
                    check.equal(lute.BlockDOM2StdMd(editor.innerHTML).includes("\u2060"), false);
                    check.equal(lute.BlockDOM2HTML(editor.innerHTML).includes("\u2060"), false);
                }
                editor.remove();
            }
        }
    }

    for (const type of ["code", "kbd", "tag", "sup", "sub", "strong sup", "em sub"]) {
        for (const action of ["text", "enter", "soft-enter"]) {
            for (const location of ["text", "parent", "wbr", "selected"]) {
                if (action === "soft-enter" && location === "selected") {
                    continue;
                }
                const editor = document.createElement("div");
                editor.className = "protyle-wysiwyg";
                editor.contentEditable = "true";
                editor.innerHTML = paragraph(`<span data-type="${type}">one</span>`);
                document.body.append(editor);
                const block = editor.firstElementChild;
                const content = block.firstElementChild;
                marker.normalizeSemanticInlineElements(content);
                const inline = content.querySelector("span");
                const range = document.createRange();
                if (location === "selected") {
                    range.selectNode(inline);
                } else {
                    if (location === "wbr") {
                        inline.before(document.createElement("wbr"));
                    }
                    if (location === "text") {
                        range.setStart(content.firstChild, 1);
                    } else {
                        range.setStartBefore(inline);
                    }
                    range.collapse(true);
                }
                editor.focus();
                focusByRange(range);
                if (action === "text") {
                    editor.addEventListener("beforeinput", () =>
                        boundary.prepareInlineElementBoundaryMutation(getSelection().getRangeAt(0)));
                    editor.addEventListener("input", () => marker.normalizeSemanticInlineElements(editor));
                    await ipcRenderer.invoke("type-text", "x");
                    check.equal(marker.getTextWithoutSemanticMarkers(content).replace(/\u200b/g, ""),
                        location === "selected" ? "x" : "xone", `${type}/${action}/${location}`);
                } else if (action === "enter") {
                    await enter(block, range, {wysiwyg: {element: editor}, lute});
                    const firstContent = editor.querySelector('[contenteditable="true"]');
                    check.equal(firstContent.textContent, "", `${type}/${action}/${location}`);
                    check.equal(marker.getTextWithoutSemanticMarkers(editor).replace(/\u200b/g, ""),
                        location === "selected" ? "" : "one");
                    for (const [text, blockType] of [["- item", "NodeList"], ["> quote", "NodeBlockquote"]]) {
                        check.ok(lute.SpinBlockDOM(paragraph(firstContent.textContent + text)).includes(`data-type="${blockType}"`));
                    }
                } else {
                    check.equal(softEnter(range, block, {wysiwyg: {element: editor}, lute}), true);
                    check.equal(editor.children.length, 1);
                    check.equal(marker.getTextWithoutSemanticMarkers(content).replace(/\u200b/g, ""), "one");
                }
                editor.remove();
            }
        }
    }
    // 聚焦有序列表会异步读取父列表，等待期间恢复的显示边界仍需在分割前清理。
    for (const focused of [false, true]) {
        const editor = document.createElement("div");
        editor.className = "protyle-wysiwyg";
        editor.contentEditable = "true";
        editor.innerHTML = lute.Md2BlockDOM("1. `one`");
        if (focused) {
            const item = editor.querySelector('[data-type="NodeListItem"]');
            editor.replaceChildren(item);
        }
        document.body.append(editor);
        marker.normalizeSemanticInlineElements(editor);
        const block = editor.querySelector('[data-type="NodeParagraph"]');
        const range = document.createRange();
        range.selectNode(block.querySelector("span"));
        focusByRange(range);
        await enter(block, range, {wysiwyg: {element: editor}, lute});
        const contents = editor.querySelectorAll('[contenteditable="true"]');
        check.equal(contents.length, 2);
        contents.forEach(content => check.equal(content.textContent, ""));
        editor.remove();
    }
    const authored = document.createElement("div");
    authored.textContent = "before\u2060after";
    const range = document.createRange();
    range.selectNodeContents(authored);
    boundary.prepareInlineElementBoundaryMutation(range);
    check.equal(authored.textContent, "before\u2060after");
    return "Inline boundary mutation cases passed";
};

test("clicks, arrows, input, paste and line breaks preserve semantic inline boundary ownership", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const compile = (text: string) => transpileModule(text, {
        compilerOptions: {target: ScriptTarget.ES2021, module: ModuleKind.CommonJS},
    }).outputText;
    const read = (name: string) => readFileSync(path.join(__dirname, "..", name + ".ts"), "utf8");
    const extract = (file: string, names: string[]) => {
        const source = createSourceFile(file, read(file));
        return compile(names.map(name => {
            const declaration = source.statements.filter(isVariableStatement).flatMap(statement =>
                Array.from(statement.declarationList.declarations)).find(item => item.name.getText(source) === name);
            return `const ${name} = ${declaration.initializer.getText(source)};`;
        }).join("\n"));
    };
    const sources = Object.fromEntries(["wysiwyg/compositionInput", "util/longTextWrap", "util/inlineElementBoundary",
        "util/inlineElementMarker"].map(name => [name, compile(read(name))]));
    const wysiwyg = createSourceFile("index.ts", read("wysiwyg/index"));
    const escapeInline = wysiwyg.statements.filter(isClassDeclaration).find(item => item.name?.text === "WYSIWYG")
        .members.find(item => getNameOfDeclaration(item)?.getText(wysiwyg) === "escapeInline").getText(wysiwyg);
    const args = [sources, extract("wysiwyg/enter", ["enter", "softEnter", "listEnter", "removeEmptyNode"]) +
        extract("wysiwyg/list", ["genListItemElement"]),
        (extract("util/selectionOffsets", ["getSelectionOffset"]) +
        extract("util/selection", ["focusByWbr"])),
        extract("wysiwyg/getBlock", ["hasPreviousSibling", "hasNextSibling"]), compile("class Editor {" + escapeInline + "}")];
    const source = `const __name = value => value; (${browserCases.toString()})(${args.map(value => JSON.stringify(value)).join(",")})`;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-inline-boundary-test-"));
    const script = path.join(temporary, "run.cjs");
    const lutePath = path.resolve(__dirname, "../../../stage/protyle/js/lute/lute.min.js");
    writeFileSync(script, `const {app, BrowserWindow, ipcMain} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    ipcMain.handle("type-text", async (_event, keyCode) => {
        win.webContents.sendInputEvent({type: "char", keyCode});
        await new Promise(resolve => setTimeout(resolve, 20));
    });
    ipcMain.handle("click-point", async (_event, point) => {
        win.webContents.sendInputEvent({type: "mouseDown", button: "left", clickCount: 1, ...point});
        win.webContents.sendInputEvent({type: "mouseUp", button: "left", clickCount: 1, ...point});
        await new Promise(resolve => setTimeout(resolve, 30));
    });
    try {
        await win.loadURL("about:blank");
        await win.webContents.executeJavaScript(require("node:fs").readFileSync(${JSON.stringify(lutePath)}, "utf8"));
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(source)}));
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
        assert.match(result.stdout, /Inline boundary mutation cases passed/);
    } finally {
        assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
        assert.ok(path.basename(temporary).startsWith("siyuan-inline-boundary-test-"));
        rmSync(temporary, {recursive: true, force: true});
    }
});
