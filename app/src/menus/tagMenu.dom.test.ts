import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compileString} from "sass";
import {createSourceFile, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const browserCases = (sources: Record<string, string>, tagSource: string, focusSource: string, css: string) => {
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
    for (const operation of ["clear", "remove", "block-ref", "pre-block-ref"]) {
        for (const surrounding of ["", "before\u2060", '<span data-type="code">neighbor</span>']) {
            const menuElement = document.createElement("div");
            document.body.append(menuElement);
            const options = new Map<string, IMenu>();
            const menu = {element: menuElement, removeCB: undefined as (() => void), remove() {
                const callback = this.removeCB;
                this.removeCB = undefined;
                callback?.();
            },
                append: (element: Element) => menuElement.append(element), fullscreen() {}, popup() {}};
            Object.assign(window, {siyuan: {menus: {menu}, languages: {tag: "Tag", convertToRegularTag: "Convert to regular tag"}}});
            class MenuItem {
                element: HTMLElement;
                constructor(option: IMenu) {
                    options.set(option.id || option.label, option);
                    this.element = document.createElement("div");
                    this.element.innerHTML = option.label || "";
                    option.bind?.(this.element);
                }
            }
            const editor = document.createElement("div");
            editor.contentEditable = "true";
            editor.className = "editor";
            const convert = operation.endsWith("-ref");
            const attrs = operation === "block-ref" ? 'data-id="20261002180001-abcdefg"' :
                'data-target="example" data-notebook="box" data-kind="document" data-candidates="2" data-pre-ref-count="3"';
            const reference = `<span data-type="strong tag ${operation}" data-subtype="d" ${attrs}>example</span>`;
            editor.innerHTML = paragraph(convert ? reference + " / " + reference : '<span data-type="tag">example</span>' + surrounding);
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
            const dependencies = {
                Constants, MenuItem, focusByWbr, focusByRange, appendTagNavigation() {},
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
            if (convert) {
                const other = content.lastElementChild.outerHTML;
                const protyle = {disabled: true, wysiwyg: {element: editor}};
                const label = window.siyuan.languages.convertToRegularTag;
                tagReferenceMenu(protyle, tag, {x: 0, y: 0});
                check.ok(!options.has(label));
                protyle.disabled = false;
                tagReferenceMenu(protyle, tag, {x: 0, y: 0});
                options.get(label).click(undefined, undefined);
                check.equal(transactionCount, 1);
                check.equal(tag.dataset.type, "strong tag");
                check.equal(marker.getSemanticInlineVisibleText(tag), "example");
                check.ok(tag.hasAttribute("data-inline-boundary"));
                check.equal(tag.matches("[data-id],[data-subtype],[data-target],[data-notebook],[data-kind],[data-candidates],[data-pre-ref-count]"), false);
                check.equal(content.lastElementChild.outerHTML, other);
                const saved = document.createElement("template");
                saved.innerHTML = lute.SpinBlockDOM(transaction);
                const first = saved.content.querySelector<HTMLElement>('[data-type~="tag"]');
                check.ok(first.matches('[data-type~="strong"]:not([data-type~="block-ref"], [data-type~="pre-block-ref"])'));
                check.equal(marker.getSemanticInlineVisibleText(first), "example");
                editor.remove();
                menuElement.remove();
                break;
            }
            tagMenu({element: editor, contentElement: {scrollTop: 120}, toolbar: {range}}, tag);
            if (operation === "clear") {
                menuElement.querySelector("input").value = "";
                menu.remove();
            } else {
                options.get("remove").click(undefined, undefined);
            }
            check.equal(transactionCount, 1, "closing the menu submits the deletion once");
            check.equal(content.querySelector('[data-type="tag"]'), null);
            check.equal(range.collapsed, true);
            check.ok(content.contains(range.startContainer));
            const template = document.createElement("template");
            template.innerHTML = lute.SpinBlockDOM(transaction);
            const savedContent = template.content.querySelector('[contenteditable="true"]');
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
            editor.remove();
            menuElement.remove();
        }
    }
    return "Tag deletion cases passed";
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

test("tag menu preserves adjacent content on deletion and conversion and keeps rename controls accessible", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const compile = (text: string) => transpileModule(text, {
        compilerOptions: {target: ScriptTarget.ES2021, module: ModuleKind.CommonJS},
    }).outputText;
    const read = (name: string) => readFileSync(path.join(__dirname, "..", name + ".ts"), "utf8");
    const extract = (file: string, name: string) => {
        const source = createSourceFile(file, read(file));
        const declaration = source.statements.filter(isVariableStatement).flatMap(statement =>
            Array.from(statement.declarationList.declarations)).find(item => item.name.getText(source) === name);
        return compile(`const ${name} = ${declaration.initializer.getText(source)};`);
    };
    const sources = Object.fromEntries(["protyle/wysiwyg/compositionInput", "protyle/util/longTextWrap",
        "protyle/util/inlineElementBoundary", "protyle/util/inlineElementMarker"].map(name => [name, compile(read(name))]));
    const tagSource = extract("menus/protyle", "tagMenu") + extract("menus/protyle", "tagReferenceMenu") +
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
        assert.match(result.stdout, /Tag deletion cases passed/);
    } finally {
        assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
        assert.ok(path.basename(temporary).startsWith("siyuan-tag-menu-test-"));
        rmSync(temporary, {recursive: true, force: true});
    }
});
