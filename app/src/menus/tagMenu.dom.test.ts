import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compileString} from "sass";
import {createSourceFile, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const browserCases = async (sources: Record<string, string>, tagSource: string, focusSource: string, css: string) => {
    const check: typeof assert = require("node:assert/strict");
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
    const marker: typeof import("../protyle/util/inlineElementMarker") = load("protyle/util/inlineElementMarker");
    const boundary: typeof import("../protyle/util/inlineElementBoundary") = load("protyle/util/inlineElementBoundary");
    const Constants = {WORD_JOINER: "\u2060", ZWSP: "\u200b", MENU_INLINE_TAG: "tag", ATTRIBUTE_MENU_KEYMAP: "data-keymap"};
    const focusByRange = (range: Range) => {
        getSelection().removeAllRanges();
        getSelection().addRange(range);
    };
    const focusByWbr = new Function("Constants", "getSemanticMarkerPrefixLengthForNode", "hasPreviousSibling",
        "focusByRange", focusSource + "\nreturn focusByWbr;")(Constants, marker.getSemanticMarkerPrefixLengthForNode,
        (element: Element) => element.previousSibling, focusByRange);
    const lute = boundary.protectLuteInlineElementBoundaries(Lute.New());
    lute.SetTextMark(true);
    lute.SetTag(true);
    lute.SetKramdownIAL(true);
    lute.SetSpin(true);
    lute.SetProtyleWYSIWYG(true);
    const paragraph = (html: string) => '<div data-type="NodeParagraph" data-node-id="20261002180000-abcdefg" class="p">' +
        `<div contenteditable="true">${html}</div><div class="protyle-attr" contenteditable="false"></div></div>`;

    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const createMenu = () => {
        const menuElement = document.createElement("div");
        document.body.replaceChildren(menuElement);
        const options = new Map<string, IMenu>();
        const menu = {element: menuElement, removeCB: undefined as (() => void), remove() {
            const callback = this.removeCB;
            this.removeCB = undefined;
            callback?.();
        },
            append: (element: Element) => menuElement.append(element), fullscreen() {}, popup() {}};
        const keys = ["openBy", "refTab", "insertRight", "insertBottom", "backlinks", "graphView"];
        const general = Object.fromEntries(keys.map(name => [name, {custom: ""}]));
        const languages = {tag: "Tag", convertToRegularTag: "Convert to regular tag"};
        Object.assign(window, {siyuan: {menus: {menu}, languages, config: {keymap: {editor: {general}}}}});
        class MenuItem {
            element: HTMLElement;
            constructor(option: IMenu) {
                options.set(option.id || option.label, option);
                this.element = document.createElement("div");
                this.element.innerHTML = option.label || "";
                option.bind?.(this.element);
            }
        }
        return {menuElement, options, menu, MenuItem};
    };
    for (const mobile of [false, true]) {
        const {menuElement, options, menu, MenuItem} = createMenu();
        const editor = document.createElement("div");
        editor.className = "editor";
        document.body.append(editor);
        const id = "20261002180001-abcdefg";
        const ref = `<span data-type="strong block-ref" data-id="${id}" data-subtype="s">Alias</span>`;
        editor.innerHTML = paragraph(ref + ", " + ref);
        const block = editor.firstElementChild;
        const current = block.querySelector("span");
        const neighbor = current.nextElementSibling.outerHTML;
        const before = block.outerHTML;
        const title = "Research & <Notes>";
        const data = {rootID: id, rootTitle: title, rootTitleEmpty: false, box: "target"};
        let requests = 0;
        const transactions: string[] = [];
        let restoreAnchor: (response: {data: string}) => void;
        const dependencies = {
            Constants, MenuItem, focusByRange, ...marker,
            fetchPost(_url: string, _params: unknown, callback: typeof restoreAnchor) {
                restoreAnchor = callback;
            },
            sanitizeKernelHTML: (text: string) => text,
            hasClosestBlock: () => block, hasTopClosestByClassName: (): null => null,
            isMobile: () => mobile, isEncryptedBox: (box: string) => box === "encrypted",
            updateHotkeyTip: (value: string) => value, hideElements() {}, emitOpenMenu() {},
            dayjs: () => ({format: () => "20261002180000"}),
            fetchSyncPost: async (url: string, params: {id: string}) => {
                check.equal(url, "/api/block/getBlockInfo");
                check.deepEqual(params, {id});
                requests++;
                return {code: 0, data};
            },
            updateTransaction(_protyle: IProtyle, element: Element, oldHTML: string) {
                check.equal(oldHTML, before);
                transactions.push(boundary.restoreInlineElementBoundaryHTML(element.outerHTML));
            },
        };
        const refMenu = new Function(...Object.keys(dependencies), sources[mobile ? "mobileRef" : "desktopRef"] +
            "\nreturn refMenu;")(...Object.values(dependencies));
        const protyle = {notebookId: "source", wysiwyg: {element: editor}, element: editor, toolbar: {range: document.createRange()}};
        refMenu(protyle, current);
        check.equal(requests, 0);
        const input = menuElement.querySelector("input");
        if (mobile) {
            input.value = "";
            input.dispatchEvent(new Event("input"));
        }
        const turnInto = options.get("turnInto");
        const conversion = async () => (await turnInto.loadSubmenu()).find(item => item.id === "tagReference");
        data.rootID = "parent";
        check.equal(await conversion(), undefined, "a paragraph has the same document title");
        data.rootID = id;
        data.box = "encrypted";
        check.equal(await conversion(), undefined);
        data.box = "target";
        data.rootTitleEmpty = true;
        check.equal(await conversion(), undefined);
        data.rootTitleEmpty = false;
        const action = await conversion();
        check.ok(action);
        current.dataset.id = "other";
        action.click(null, null);
        check.equal(current.dataset.type, "strong block-ref");
        current.dataset.id = id;
        action.click(null, null);
        menu.remove();
        restoreAnchor?.({data: "Truncated..."});
        check.equal(transactions.length, 1);
        check.equal(current.nextElementSibling.outerHTML, neighbor);
        check.equal(getComputedStyle(current, "::before").content, '"#"');
        const saved = document.createElement("template");
        saved.innerHTML = lute.SpinBlockDOM(transactions[0]);
        for (const root of [block, saved.content]) {
            const tags = root.querySelectorAll<HTMLElement>('[data-type~="tag"]');
            check.equal(tags.length, 1);
            check.ok(tags[0].matches('[data-type~="strong"][data-type~="block-ref"]'));
            check.equal(tags[0].dataset.id, id);
            check.equal(tags[0].dataset.subtype, "d");
            check.equal(marker.getSemanticInlineVisibleText(tags[0]), title);
            check.equal(root.querySelectorAll('[data-type~="block-ref"]').length, 2);
        }
        refMenu(protyle, current);
        check.equal(options.get("turnInto").loadSubmenu, undefined);
        menu.remove();
        protyle.notebookId = "encrypted";
        refMenu(protyle, block.querySelectorAll("span")[1]);
        check.equal(options.get("turnInto").loadSubmenu, undefined);
        menu.remove();
    }
    for (const type of ["tag", "block-ref", "pre-block-ref"]) {
        const reference = type !== "tag";
        const refAction = type === "block-ref" ? "ref" : "preBlockRef";
        const cases = ["turnIntoText", "copy", "cut", "rename"].map(operation => ({operation, surrounding: "", strong: true}));
        cases.push({operation: "turnIntoText", surrounding: "", strong: false});
        if (reference) {
            for (const operation of ["convertToRegularTag", refAction, "remove"]) {
                cases.push({operation, surrounding: "", strong: true});
            }
        } else {
            for (const operation of ["clear", "remove"]) {
                for (const surrounding of ["", "before\u2060", '<span data-type="code">neighbor</span>']) {
                    cases.push({operation, surrounding, strong: false});
                }
            }
        }
        for (const {operation, surrounding, strong} of cases) {
            const {menuElement, options, menu, MenuItem} = createMenu();
            const editor = document.createElement("div");
            editor.contentEditable = "true";
            editor.className = "editor";
            const attrs = type === "block-ref" ? 'data-id="20261002180001-abcdefg"' :
                'data-target="example" data-notebook="box" data-kind="document" data-candidates="2" data-pre-ref-count="3"';
            const mark = `<span data-type="${strong ? "strong " : ""}tag${reference ? " " + type : ""}"` +
                (reference ? ` data-subtype="d" ${attrs}` : "") + ">example</span>";
            editor.innerHTML = paragraph(mark + (reference ? ", " + mark : surrounding));
            document.body.append(editor);
            const block = editor.firstElementChild;
            const content = block.firstElementChild;
            marker.normalizeSemanticInlineElements(content);
            const tag = content.querySelector<HTMLElement>('[data-type~="tag"]');
            check.equal(getComputedStyle(tag, "::before").content, '"#"');
            check.equal(getComputedStyle(tag).borderBottomWidth, "0px");
            check.ok(tag.hasAttribute("data-inline-boundary"));
            const before = block.outerHTML;
            let transaction = "";
            let transactionCount = 0;
            let invoked = "";
            const dependencies = {
                Constants, MenuItem, focusByWbr, focusByRange,
                appendTagNavigation(_app: unknown, label: string) {
                    check.equal(label, "example");
                    for (const id of ["search", "backlinks"]) menu.append(new MenuItem({id}).element);
                },
                refMenu() { invoked = "ref"; },
                openPreBlockRef() { invoked = "preBlockRef"; },
                renameTag(label: string) { invoked = "rename:" + label; },
                document: {
                    createRange: () => document.createRange(),
                    execCommand(action: string) {
                        invoked = action;
                        const selection = getSelection().getRangeAt(0).cloneContents();
                        check.equal(selection.childNodes.length, 1);
                        check.equal(selection.firstElementChild.outerHTML, tag.outerHTML);
                    },
                },
                ...marker,
                hasClosestBlock: (element: Element) => element.closest('[data-type="NodeParagraph"]'),
                hideElements() {}, dayjs: () => ({format: () => "20261002180000"}),
                toggleMenu({build}: {build: (value: typeof menu) => void}) { build(menu); },
                updateTransaction(_protyle: IProtyle, element: Element, oldHTML: string) {
                    check.equal(oldHTML, before);
                    transactionCount++;
                    check.equal(element.querySelector("wbr"), null, "caret is positioned before confirmation");
                    transaction = boundary.restoreInlineElementBoundaryHTML(element.outerHTML);
                    menu.remove();
                },
                emitOpenMenu() {}, hasTopClosestByClassName: (): null => null,
            };
            const {tagMenu, tagReferenceMenu} = new Function(...Object.keys(dependencies), tagSource + "\nreturn {tagMenu, tagReferenceMenu};")(
                ...Object.values(dependencies));
            const range = document.createRange();
            range.selectNodeContents(tag);
            const protyle = {disabled: false, wysiwyg: {element: editor}, element: editor, contentElement: {scrollTop: 120}, toolbar: {range}};
            const other = reference && content.lastElementChild.outerHTML;
            if (reference) {
                protyle.disabled = true;
                tagReferenceMenu(protyle, tag, {x: 0, y: 0});
                check.deepEqual([...options.keys()], ["search", "backlinks"]);
                options.clear();
                protyle.disabled = false;
                tagReferenceMenu(protyle, tag, {x: 0, y: 0});
            } else {
                tagMenu(protyle, tag);
            }
            check.equal(menuElement.dataset.name, Constants.MENU_INLINE_TAG);
            check.deepEqual([...options.keys()], [
                ...(reference ? [] : ["tag", "separator_1"]), "search", "backlinks", ...(reference ? [refAction] : []),
                "rename", "separator_2", ...(reference ? ["convertToRegularTag"] : []), "turnIntoText", "copy", "cut", "remove",
            ]);
            if (operation === "clear") {
                menuElement.querySelector("input").value = "";
                menu.remove();
            } else {
                options.get(operation).click(undefined, undefined);
            }
            if (reference) check.equal(content.lastElementChild.outerHTML, other);
            if (["rename", "copy", "cut", refAction].includes(operation)) {
                check.equal(invoked, operation === "rename" ? "rename:example" : operation);
                check.equal(transactionCount, 0);
                check.equal(block.outerHTML, before);
                continue;
            }
            check.equal(transactionCount, 1, "closing the menu submits the change once");
            const template = document.createElement("template");
            template.innerHTML = lute.SpinBlockDOM(transaction);
            const savedContent = template.content.querySelector('[contenteditable="true"]');
            if (operation === "convertToRegularTag" || operation === "turnIntoText") {
                const keepTag = operation === "convertToRegularTag";
                for (const root of [content, savedContent]) {
                    check.equal(root.querySelectorAll('[data-type~="tag"]').length, Number(reference) + Number(keepTag));
                    check.equal(root.textContent.replace(/[\u200b\u2060]/g, ""), reference ? "example, example" : "example");
                    if (strong) {
                        const first = root.querySelector<HTMLElement>('[data-type~="strong"]');
                        check.equal(first.matches('[data-type~="tag"]'), keepTag);
                        check.equal(marker.getSemanticInlineVisibleText(first), "example");
                        check.equal(first.matches("[data-id],[data-subtype],[data-target],[data-notebook],[data-kind],[data-candidates],[data-pre-ref-count]"), false);
                    }
                }
                check.equal(tag.hasAttribute("data-inline-boundary"), keepTag);
                continue;
            }
            if (reference) {
                check.equal(savedContent.querySelectorAll(`[data-type~="${type}"]`).length, 1);
                check.equal(savedContent.textContent.replace(/[\u200b\u2060]/g, ""), ", example");
                continue;
            }
            check.equal(content.querySelector('[data-type="tag"]'), null);
            check.equal(range.collapsed, true);
            check.ok(content.contains(range.startContainer));
            if (surrounding === "") {
                check.equal(content.textContent, "", operation);
                check.equal(savedContent.textContent, "", operation);
                for (const [input, type] of [["- item", "NodeList"], ["> quote", "NodeBlockquote"]]) {
                    check.ok(lute.SpinBlockDOM(paragraph(savedContent.textContent + input)).includes(`data-type="${type}"`));
                }
            } else if (surrounding.startsWith("before")) {
                check.equal(content.textContent, "before\u2060");
                check.equal(savedContent.textContent, "before\u2060");
            } else {
                check.equal(marker.getSemanticInlineVisibleText(content.querySelector("span")), "neighbor");
                check.equal(savedContent.querySelector("span").getAttribute("data-type"), "code");
                check.equal(savedContent.textContent.replace(/[\u200b\u2060]/g, ""), "neighbor");
            }
        }
    }
    document.body.replaceChildren();
    return "Tag menu cases passed";
};

const renameCases = async (source: string, css: string) => {
    const check: typeof assert = require("node:assert/strict");
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    Object.assign(window.siyuan.languages, {countingTagDocuments: "Counting...", renameTagDocuments: "Renaming ${x} documents", retry: "Retry"});
    const element = document.createElement("div");
    document.body.append(element);
    const api = {} as typeof import("../util/noRelyPCFunction");
    const replies = [{code: -1}, {code: 0, data: {documents: 2, targetIDs: ["a", "b"]}}];
    const dependencies: Record<string, unknown> = {
        "../constants": {Constants: {DIALOG_RENAMETAG: "rename"}},
        "../dialog/inputDialog": {openInputDialog: ({extraContent}: {extraContent: string}) => {
            element.innerHTML = '<input data-dialog-input style="display:block">' + extraContent + "<button data-input-confirm>OK</button>";
            return {element};
        }},
        "./fetch": {fetchSyncPost: async () => replies.shift()},
    };
    new Function("exports", "require", source)(api, (id: string) => dependencies[id] || {});
    api.renameTag("Topic");
    const status = element.querySelector<HTMLElement>("[data-tag-preview]");
    const confirm = element.querySelector<HTMLButtonElement>("[data-input-confirm]");
    const input = element.querySelector("input");
    const spinner = status.querySelector(".b3-loading").getBoundingClientRect();
    const row = status.getBoundingClientRect();
    check.ok(confirm.disabled);
    check.ok(row.top > input.getBoundingClientRect().bottom);
    check.ok(Math.abs(spinner.top + spinner.height / 2 - row.top - row.height / 2) < 1);
    check.ok(parseFloat(getComputedStyle(status).columnGap) > 0);
    await new Promise(resolve => setTimeout(resolve, 0));
    check.ok(confirm.disabled);
    status.querySelector("button").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    check.equal(status.innerText, "Renaming 2 documents");
    check.equal(confirm.disabled, false);
    const list = element.querySelector<HTMLElement>(".b3-list--background");
    list.classList.remove("fn__none");
    list.innerHTML = "<div>Topic</div>".repeat(50);
    check.ok(list.scrollHeight > list.clientHeight);
    check.ok(list.getBoundingClientRect().bottom <= confirm.getBoundingClientRect().top);
};

test("tag and document reference menus convert individual marks, preserve formatting and keep rename controls accessible", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const compile = (text: string) => transpileModule(text, {
        compilerOptions: {target: ScriptTarget.ES2021, module: ModuleKind.CommonJS},
    }).outputText;
    const read = (name: string) => readFileSync(path.join(__dirname, "..", name + ".ts"), "utf8");
    const extract = (file: string, name: string, text = read(file)) => {
        const source = createSourceFile(file, text);
        const declaration = source.statements.filter(isVariableStatement).flatMap(statement =>
            Array.from(statement.declarationList.declarations)).find(item => item.name.getText(source) === name);
        return compile(`const ${name} = ${declaration.initializer.getText(source)};`);
    };
    const sources = Object.fromEntries(["protyle/wysiwyg/compositionInput", "protyle/util/longTextWrap",
        "protyle/util/inlineElementBoundary", "protyle/util/inlineElementMarker"].map(name => [name, compile(read(name))]));
    const {parse} = require("ifdef-loader/preprocessor");
    for (const mobile of [false, true]) {
        sources[mobile ? "mobileRef" : "desktopRef"] = extract("menus/protyle", "refMenu",
            parse(read("menus/protyle"), {MOBILE: mobile, BROWSER: false}, false, true, "protyle.ts"));
    }
    const tagSource = extract("menus/protyle", "tagMenu") + extract("menus/protyle", "tagReferenceMenu") +
        extract("menus/protyle", "appendTagActions") + extract("protyle/toolbar/util", "removeInlineType") +
        extract("protyle/util/tagReference", "clearTagReference");
    const inlineCSS = compileString('@use "protyle/inline"; .editor { @include inline.interactive-marks; }', {
        loadPaths: [path.resolve(__dirname, "../assets/scss")],
    }).css;
    const source = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(sources)}, ` +
        `${JSON.stringify(tagSource)}, ${JSON.stringify(extract("protyle/util/selection", "focusByWbr"))}, ${JSON.stringify(inlineCSS)})`;
    const css = compileString('@use "component/list"; @use "component/loading"; @use "util/function";', {
        loadPaths: [path.resolve(__dirname, "../assets/scss")],
    }).css;
    const renameSource = `(${renameCases.toString()})(${JSON.stringify(compile(read("util/noRelyPCFunction")))}, ${JSON.stringify(css)})`;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-tag-menu-test-"));
    const script = path.join(temporary, "run.cjs");
    const lutePath = path.resolve(__dirname, "../../stage/protyle/js/lute/lute.min.js");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    try {
        await win.loadURL("about:blank");
        await win.webContents.executeJavaScript(require("node:fs").readFileSync(${JSON.stringify(lutePath)}, "utf8"));
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(source)}));
        await win.webContents.executeJavaScript(${JSON.stringify(renameSource)});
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
        assert.match(result.stdout, /Tag menu cases passed/);
    } finally {
        assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
        assert.ok(path.basename(temporary).startsWith("siyuan-tag-menu-test-"));
        rmSync(temporary, {recursive: true, force: true});
    }
});
