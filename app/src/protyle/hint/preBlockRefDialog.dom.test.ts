import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (code: string) => {
    const check: typeof assert = require("node:assert/strict");
    const notebook = {id: "box", name: "Notebook"};
    const candidates: {id: string, path: string}[] = [];
    const sources = ["other", "other", "current"].map(id => ({
        notebook: "box", id, rootID: id, path: "/" + id, anchor: "Budget", context: "Check Budget",
    }));
    const requests: {blockIDs: string[], id: string}[] = [];
    const mock = {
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
    const siyuan = {languages: new Proxy({}, {get: (_, key) => key}), config: {}};
    new Function("require", "exports", "window", "Lute", code)(() => mock, module, {siyuan}, {UnEscapeHTMLStr: (t: string) => t});
    const open = async () => {
        document.body.innerHTML = '<div data-node-id="current"><span data-type="pre-block-ref" data-target="Budget" data-notebook="box" data-subtype="d">Budget</span></div>';
        const span = document.querySelector("span");
        const protyle = {notebookId: "box", options: {}, block: {rootID: "current"}, wysiwyg: {element: document.body}};
        (module as typeof import("./preBlockRefDialog")).openPreBlockRef(protyle as IProtyle, span);
        await new Promise(resolve => setTimeout(resolve, 0));
        return span;
    };
    const get = (selector: string) => document.querySelector<HTMLElement>(".pre-ref " + selector);
    const span = await open();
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
    check.match(confirm.textContent, /\(2\)/);
    confirm.click();
    check.equal(requests.length, 1);
    check.equal(requests[0].id, "current");
    check.deepEqual(requests[0].blockIDs, ["other"]);
    return "Pre-reference panel passed";
};

test("pre-reference panel separates browsing, editing and explicit source selection", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const source = transpileModule(readFileSync(path.join(__dirname, "preBlockRefDialog.ts"), "utf8"), {
        compilerOptions: {target: ScriptTarget.ES2021, module: ModuleKind.CommonJS},
    }).outputText;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-pre-ref-"));
    const script = path.join(temporary, "run.cjs");
    const expression = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(source)})`;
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
