import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (code: string, groupCode: string, tagCode: string, escapeCode: string, markerCode: string) => {
    const check: typeof assert = require("node:assert/strict");
    const notebook = {id: "box", name: "Notebook"};
    const candidates: {id: string, path: string}[] = [];
    const sources = ["other", "other", "current"].map(id => ({
        notebook: "box", id, rootID: id, path: "/" + id, anchor: "Budget", context: "Check Budget",
    }));
    const requests: {blockIDs: string[], id: string, referenceKind?: string, all?: boolean}[] = [];
    let mobile = true;
    const openings: string[] = [];
    let position: {x: number, y: number, h: number};
    const menu = {
        element: document.createElement("div"),
        removeCB: undefined as (() => void) | undefined,
        append: (item: HTMLElement) => menu.element.appendChild(item),
        popup: (point: typeof position) => {
            openings.push(menu.element.textContent);
            position = point;
            document.body.appendChild(menu.element);
        },
        resetPosition: (): void => undefined,
        remove: () => {
            menu.removeCB?.();
            menu.element.replaceChildren();
            menu.element.remove();
        },
    };
    const mock = {
        isMobile: () => mobile,
        setPosition: (): void => undefined,
        toggleMenu: (options: {build: (target: typeof menu, session: {isCurrent: () => boolean, show: (render: () => void) => void}) => void}) =>
            options.build(menu, {isCurrent: () => true, show: render => render()}),
        AdaptiveDialog: class {
            element = document.createElement("div");
            constructor(options: {content: string}) {
                this.element.innerHTML = options.content;
                document.body.append(this.element);
            }
            destroy() { this.element.remove(); }
        },
        registerPreRefPanel: () => () => false,
        preRefTarget: () => ({notebook: "box", title: "Budget"}),
        preRefNotebooks: () => [notebook],
        getConfiguredEntryVisibility: () => true,
        isConfiguredCreateTargetCurrentSubDoc: async () => false,
        getNotebookName: () => notebook.name,
        hasClosestBlock: (span: HTMLElement) => span.parentElement,
        fetchSyncPost: async (url: string, request: typeof requests[number]) => {
            if (url.endsWith("resolvePreBlockRef")) requests.push(request);
            return {code: 0, data: {converted: 2, failed: 0}};
        },
        queryPreRef: async () => ({sources, candidates}),
        showPreRefConversion: (): void => undefined,
        isEncryptedBox: () => false,
        searchRef: async () => ({blocks: [
            {box: "box", id: "doc", type: "NodeDocument", refText: "Document", hPath: "Notebook/"},
            {box: "box", id: "found", type: "NodeParagraph", refText: "Label", hPath: "Notebook/Document"},
        ]}),
        stripSearchMark: (text: string) => text,
        escapeHtmlTextAndAttr: (text: string) => text,
        updateTransaction: (): void => undefined,
    };
    const module = {};
    const siyuan = {notebooks: [notebook], menus: {menu}, languages: new Proxy({}, {get: (_, key) => key}), config: {editor: {floatWindowDelay: 0}}, zIndex: 0};
    new Function("require", "exports", "window", "Lute", code)(() => mock, module, {siyuan, setTimeout: window.setTimeout.bind(window), addEventListener: window.addEventListener.bind(window)}, {UnEscapeHTMLStr: (t: string) => t});
    const open = async (hover = false, reuse = false) => {
        if (!reuse) document.body.innerHTML = '<div data-node-id="current"><span data-type="pre-block-ref" data-target="Budget" data-notebook="box" data-subtype="d">Budget</span></div>';
        const span = document.querySelector("span");
        const protyle = {notebookId: "box", options: {}, block: {rootID: "current"}, wysiwyg: {element: document.body}};
        const actions = module as typeof import("./preBlockRefDialog");
        if (hover) {
            actions.bindPreRefHover(protyle as IProtyle, span.parentElement);
            span.dispatchEvent(new PointerEvent("pointerover", {pointerType: "mouse", bubbles: true}));
        } else {
            actions.openPreBlockRef(protyle as IProtyle, span);
        }
        await new Promise(resolve => setTimeout(resolve, 0));
        return span;
    };
    const get = (selector: string) => document.querySelector<HTMLElement>(".pre-ref " + selector);
    const span = await open();
    check.ok(!menu.element.isConnected);
    check.equal(get(".pre-ref__toggle"), null);
    check.equal(span.dataset.preRefCount, "3");
    check.deepEqual(Array.from(document.querySelectorAll(".pre-ref__create button"), item => item.textContent.trim()),
        ["newFile Budget", "newSubDoc Budget", "newFileAtPath Budget"]);
    check.ok(get(".pre-ref__sources").getBoundingClientRect().height > 0);
    check.equal(get('input[type="checkbox"]:not([hidden])'), null);
    check.equal(get(".pre-ref__preview mark").textContent, "Budget");
    check.equal(get(".pre-ref__preview.popover__block").dataset.id, "other");
    check.equal(get(".pre-ref__preview.popover__block").dataset.notebookId, "box");
    get('[data-action="edit"]').click();
    check.ok(get('[data-action="save"]').hasAttribute("disabled"));
    const anchor = document.querySelector<HTMLInputElement>("[data-edit] label:last-of-type input");
    anchor.value = "My anchor";
    anchor.dispatchEvent(new Event("input"));
    get('[data-action="existing"]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const doc = get('[data-results] button.popover__block[data-id="doc"]');
    check.equal(doc.querySelector(".b3-list-item__meta").textContent, "Notebook");
    const result = get('[data-results] button.popover__block[data-id="found"]');
    check.equal(result.dataset.notebookId, "box");
    check.equal(result.querySelector(".b3-list-item__text").textContent, "Label");
    check.equal(result.querySelector(".b3-list-item__meta").textContent, "Notebook/Document");
    result.querySelector<HTMLElement>(".b3-list-item__text").click();
    check.equal(span.dataset.id, "found");
    check.equal(span.textContent, "My anchor");
    check.equal(span.dataset.subtype, "s");

    mobile = false;
    const hovered = await open(true);
    check.equal(document.querySelector(".pre-ref__counter"), null);
    check.equal(document.querySelectorAll(".pre-ref__popover .pre-ref__source").length, 2);
    hovered.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
    check.ok(document.querySelector(".pre-ref__popover"));

    let finish: () => void;
    const pending = new Promise<void>(resolve => finish = resolve);
    mock.queryPreRef = async () => {
        await pending;
        return {sources, candidates};
    };
    await open(false, true);
    check.ok(document.querySelector(".pre-ref__popover"));
    check.equal(openings.length, 0);
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
    check.equal(document.querySelector(".pre-ref__popover"), null);
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    check.equal(openings.length, 0);

    const marker = await open();
    check.equal(openings.length, 1);
    check.doesNotMatch(openings[0], /loading/);
    check.match(openings[0], /newFile Budget/);
    check.match(openings[0], /Check Budget/);
    const panel = menu.element.querySelector<HTMLElement>(".pre-ref--menu");
    check.ok(panel);
    check.ok(!panel.closest(".b3-dialog"));
    check.equal(position.x, marker.getBoundingClientRect().left);
    check.ok(position.y > marker.getBoundingClientRect().bottom);
    check.equal(marker.textContent, "Budget");
    check.equal(panel.querySelector(".pre-ref__sources").getAttribute("aria-label"), "preRefSources 3");
    check.equal(panel.querySelector(".pre-ref__count .counter").textContent, "3");
    panel.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}));
    check.equal(document.activeElement, panel.querySelector(".pre-ref__create button"));
    panel.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
    check.ok(!menu.element.isConnected);

    candidates.push({id: "current", path: "/A/Budget"}, {id: "target", path: "/B/Budget"});
    await open();
    const scope = document.querySelector<HTMLSelectElement>("section select");
    const confirm = get("section button.b3-button:not(.b3-button--text)");
    check.equal(scope.disabled, true);
    check.ok(get(".pre-ref__sources").getBoundingClientRect().height > 0);
    get('input[value="target"]').click();
    check.equal(scope.value, "current");
    check.equal(get("input[type=checkbox]:not([hidden])"), null);
    get('input[value="current"]').click();
    check.equal(scope.value, "selected");
    check.ok(confirm.hasAttribute("disabled"));
    check.equal(document.querySelectorAll("input[type=checkbox]:not([hidden])").length, 1);
    get("input[type=checkbox]:not([hidden])").click();
    check.equal(confirm.querySelector(".counter").textContent, "2");
    confirm.click();
    check.equal(requests.length, 1);
    check.equal(requests[0].id, "current");
    check.deepEqual(requests[0].blockIDs, ["other"]);
    await new Promise(resolve => setTimeout(resolve, 0));
    menu.remove();
    check.equal(requests[0].referenceKind, "block");
    Object.assign(sources[0], {tag: true});
    Object.assign(sources[2], {tag: true});
    document.body.innerHTML = '<div data-node-id="current"><span data-type="tag pre-block-ref" data-target="Budget" data-notebook="box" data-subtype="d">Budget</span></div>';
    await open(false, true);
    check.equal(get("section select"), null);
    get('input[value="target"]').click();
    const tagConfirm = get("section button.b3-button:not(.b3-button--text)");
    check.equal(tagConfirm.querySelector(".counter").textContent, "2");
    tagConfirm.click();
    check.equal(requests[1].referenceKind, "tag");
    check.equal(requests[1].all, true);
    await new Promise(resolve => setTimeout(resolve, 0));
    menu.remove();
    candidates.length = 0;
    const group = {} as typeof import("./preRefGroup");
    const search: {id: string, rootID: string}[] = [];
    const deps = {...mock, ...module,
        searchRef: async (input: typeof search[number]) => {
            search.push(input);
            return mock.searchRef();
        },
        confirmDialog: (options: {confirm: () => void}) => options.confirm(),
    };
    new Function("require", "exports", "window", groupCode)(() => deps, group, {siyuan});
    const row = document.createElement("button");
    document.body.appendChild(row);
    group.bindPreRefGroup({} as import("../../index").App, row,
        {notebook: "box", kind: "document", value: "Budget", count: 3}, new AbortController().signal);
    row.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    check.equal(get(".pre-ref__create").childElementCount, 2);
    check.equal(get(".pre-ref__count .counter").textContent, "3");
    get('button[aria-expanded="false"]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    check.equal(search[0].id, "");
    check.equal(search[0].rootID, "");
    get('button[data-id="found"]').click();
    check.equal(requests.length, 3);
    check.equal(requests[2].id, "found");
    check.deepEqual(requests[2].blockIDs, ["other", "current"]);
    const mod = {} as typeof import("../util/tagReference");
    const helpers = {};
    new Function("require", "exports", escapeCode)(() => ({}), helpers);
    new Function("require", "exports", markerCode)(() => ({}), helpers);
    const editor = {tagAsRef: true};
    new Function("require", "exports", "window", tagCode)(() => ({...helpers, isEncryptedBox: () => false}), mod, {siyuan: {config: {editor}}});
    const p = {notebookId: "box", wysiwyg: {lastHTMLs: {current: '<span data-type="tag block-ref" data-id="doc">Old</span>'}}} as unknown as IProtyle;
    const input = document.createElement("template");
    const original = document.createElement("div");
    original.dataset.nodeId = "current";
    for (const enabled of [true, false]) {
        editor.tagAsRef = enabled;
        input.innerHTML = mod.newTagHTML(p, mod.tagHintText("<mark>R</mark>&amp;D"));
        const tag = input.content.querySelector("span");
        check.equal(tag.textContent.slice(1), "R&D");
        check.equal(tag.dataset.target, enabled ? "R&D" : undefined);
    }
    input.innerHTML = '<span data-type="tag block-ref" data-id="doc">New<wbr></span>';
    check.ok(mod.retargetEditedTag(p, input.content, original));
    check.equal(input.content.querySelector("span").dataset.id, undefined);
    check.equal(input.content.querySelector("span").dataset.target, "New");
    input.innerHTML = '<span data-type="tag">Old<wbr></span>';
    check.equal(mod.retargetEditedTag(p, input.content, original), false);
    editor.tagAsRef = true;
    input.innerHTML = '<span data-type="strong tag">Styled</span><span data-type="strong"><wbr></span>';
    check.ok(mod.markClosedTag(p, input.content, original));
    check.equal(input.content.querySelector("span").dataset.type, "strong tag pre-block-ref");
    check.equal(input.content.querySelector("span").dataset.target, "Styled");
    return "Pre-reference panel passed";
};

test("pre-reference panel separates browsing, editing and explicit source selection", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const compile = (name: string) => transpileModule(readFileSync(path.join(__dirname, name), "utf8"), {
        compilerOptions: {target: ScriptTarget.ES2021, module: ModuleKind.CommonJS},
    }).outputText;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-pre-ref-"));
    const script = path.join(temporary, "run.cjs");
    const expression = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(compile("preBlockRefDialog.ts"))}, ${JSON.stringify(compile("preRefGroup.ts"))}, ${JSON.stringify(compile("../util/tagReference.ts"))}, ${JSON.stringify(compile("../../util/escape.ts"))}, ${JSON.stringify(compile("../util/inlineElementMarker.ts"))})`;
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    await win.loadURL("about:blank");
    console.log(await win.webContents.executeJavaScript(${JSON.stringify(expression)}));
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, timeout: 40000, windowsHide: true});
        assert.match(result.stdout, /Pre-reference panel passed/);
    } finally {
        assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
        assert.ok(path.basename(temporary).startsWith("siyuan-pre-ref-"));
        rmSync(temporary, {recursive: true, force: true});
    }
});
