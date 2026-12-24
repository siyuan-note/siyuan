import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {parseFragment, type DefaultTreeAdapterMap} from "parse5";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {escapeHtml} from "../util/escape";

const compiled = transpileModule(readFileSync("src/config/encryptedAssets.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

type Child = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

const isElement = (node: Child): node is Element => "tagName" in node;

// 与浏览器一致的片段解析：属性名大小写、实体解码后再断言，避免只比较转义后的字符串。
const parseRows = (html: string) => parseFragment(html).childNodes.filter(isElement)
    .filter(row => row.tagName === "li")
    .map(row => row.childNodes.filter(isElement));

const attribute = (attributes: Element["attrs"], name: string) =>
    attributes.find(attr => attr.name === name)?.value;

class Control {
    disabled = false;
    inert = false;
    dataset: Record<string, string> = {};
    classes = new Set<string>();
    classList = {
        add: (name: string) => this.classes.add(name),
        remove: (name: string) => this.classes.delete(name),
    };
    listeners = new Map<string, (event?: unknown) => unknown>();
    rows: Array<{row: Control, preview: Control}> = [];
    previewButton?: Control;
    attributes = new Map<string, string>();
    html = "";
    set innerHTML(html: string) {
        this.html = html;
        this.rows = Array.from(html.matchAll(/data-index="(\d+)"/g), match => {
            const row = new Control();
            row.dataset.index = match[1];
            const preview = new Control();
            preview.setAttribute("aria-pressed", "false");
            row.previewButton = preview;
            return {row, preview};
        });
    }
    querySelector(selector: string) {
        if (selector === ".b3-list-item--focus") {
            return this.rows.find(item => item.row.classes.has("b3-list-item--focus"))?.row;
        }
        return this.previewButton;
    }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    replaceChildren() { this.innerHTML = ""; }
    addEventListener(name: string, handler: (event?: unknown) => unknown) { this.listeners.set(name, handler); }
    dispatch(name: string, event?: unknown) { return this.listeners.get(name)?.(event); }
}

const fixtures = [
    {item: "assets/a.png", name: "<private name>.png"},
    {item: "assets/b.png", name: "private-b.png"},
    {item: "assets/c.png", name: '资料 "终稿" & <附图>.png'},
    {item: "assets/d.png", name: 'report.png" autofocus onfocus="void 0" x=".png'},
].map(({item, name}) => ({item, name, path: `${item}?box=secret`}));

const setup = (mobile = false) => {
    const controls = Object.fromEntries(["list", "delete-all", "preview"]
        .map(key => [key, new Control()]));
    const pending: Promise<unknown>[] = [];
    const requests: Array<{url: string, data: {notebook: string, paths?: string[]}}> = [];
    const confirmations: Array<{confirm: () => void, text: string, isDelete: boolean}> = [];
    const clipboard: string[] = [];
    let current: {element: {isConnected: boolean, dataset: Record<string, string>}, destroy: () => void};
    let response = {code: 0, data: fixtures, msg: ""};
    let releaseScan: (() => void) | undefined;
    let delay = false;
    let maintenanceFailure = false;
    let previewClears = 0;
    const previews: string[][] = [];
    const siyuan = {config: {readonly: false}, notebooks: [{id: "secret", encrypted: true, closed: false}],
        languages: {loading: "Loading", emptyContent: "Empty", clearAll: "Confirm cleanup", copy: "Copy",
            delete: "Delete", deleteAll: "Delete all"}};
    const exports = {} as typeof import("./encryptedAssets");
    const dependencies = {
        AdaptiveDialog: class {
            element = {isConnected: true, dataset: {} as Record<string, string>,
                querySelector: (selector: string) => controls[selector.match(/data-type="([^"]+)"/)[1]]};
            constructor(private options: {destroyCallback: () => void}) {
                current = {element: this.element, destroy: () => this.destroy()};
            }
            destroy() {
                this.element.dataset.dialogClosing = "true";
                this.element.isConnected = false;
                this.options.destroyCallback();
            }
        },
        AssetPreview: class {
            clear() { previewClears++; }
            show(...args: string[]) { previews.push(args); }
        },
        fetchSyncPost: async (url: string, data: typeof requests[number]["data"]) => {
            requests.push({url, data});
            if (delay) {
                await new Promise<void>(resolve => { releaseScan = resolve; });
            }
            return response;
        },
        confirmDialog: (options: typeof confirmations[number]) => {
            confirmations.push(options);
            return {};
        },
        showMessage: () => {},
        trackNotebookHistoryDialog: () => {},
        forgetNotebookHistoryDialog: () => {},
        escapeHtml,
        writeText: (text: string) => clipboard.push(text),
        getNotebookName: () => "Private notebook",
        isMobile: () => mobile,
        runSettingsMaintenance: (action: () => Promise<unknown>) => {
            const task = maintenanceFailure ? Promise.resolve() : action();
            pending.push(task);
            return task;
        },
    };
    runInNewContext(compiled, {exports, require: () => dependencies,
        window: {siyuan}});
    return {
        controls, requests, confirmations, clipboard, previews, siyuan,
        canClean: () => exports.canCleanEncryptedNotebookAssets("secret"),
        open: () => exports.openEncryptedAssetsCleanup("secret"),
        clickRow: (index: number, action?: string) => {
            const row = controls.list.rows[index].row;
            controls.list.dispatch("click", {target: {closest: (selector: string) => selector === "[data-index]"
                ? row : {dataset: {type: action}}}});
        },
        settle: async () => { await Promise.all(pending); await new Promise(resolve => setImmediate(resolve)); },
        close: () => current.destroy(),
        delay: () => { delay = true; },
        release: () => { delay = false; releaseScan?.(); },
        fail: () => { response = {code: -1, data: [], msg: "Scan failed"}; },
        failMaintenance: (fail: boolean) => { maintenanceFailure = fail; },
        previewClears: () => previewClears,
    };
};

for (const mobile of [false, true]) {
    test(`${mobile ? "mobile" : "desktop"} cleanup previews, copies the resource address, and confirms individual deletion`, async () => {
        const state = setup(mobile);
        state.open();
        await state.settle();
        assert.equal(state.requests.length, 1);
        assert.equal(state.requests[0].data.notebook, "secret");
        const rows = parseRows(state.controls.list.html);
        assert.equal(rows.length, fixtures.length);
        rows.forEach((buttons, index) => {
            assert.deepEqual(buttons.map(button => button.tagName), ["button", "button", "button"]);
            assert.deepEqual(buttons[0].attrs.map(attr => attr.name).sort(), ["aria-pressed", "class", "type"]);
            assert.equal(buttons[0].childNodes.map(node => "value" in node ? node.value : "").join(""), fixtures[index].name);
            assert.equal(attribute(buttons[1].attrs, "aria-label"), "Copy");
            assert.equal(attribute(buttons[2].attrs, "aria-label"), "Delete");
        });
        assert.ok(state.controls.list.html.includes("&lt;private name>.png"));
        assert.equal(state.controls["delete-all"].disabled, false);
        state.clickRow(2);
        assert.deepEqual(state.previews.at(-1), ["assets/c.png?box=secret"]);
        assert.equal(state.controls.list.rows[2].preview.attributes.get("aria-pressed"), "true");
        state.clickRow(2, "copy");
        assert.deepEqual(state.clipboard, ["assets/c.png?box=secret"]);
        assert.equal(state.controls.list.rows[2].preview.attributes.get("aria-pressed"), "true");
        state.clickRow(2);
        assert.equal(state.controls.list.rows[2].preview.attributes.get("aria-pressed"), "false");
        assert.equal(state.controls.preview.classes.has("fn__none"), true);
        state.clickRow(1, "delete");
        assert.equal(state.requests.length, 1);
        assert.equal(state.confirmations.length, 1);
        assert.equal(state.confirmations[0].text, "Delete <b>private-b.png</b>");
        assert.equal(state.confirmations[0].isDelete, true);
        state.confirmations[0].confirm();
        await state.settle();
        const deletion = state.requests.find(request => request.url.endsWith("removeUnusedEncryptedBoxAssets"));
        assert.deepEqual(JSON.parse(JSON.stringify(deletion.data)), {notebook: "secret", paths: ["assets/b.png"]});
        assert.equal(state.requests.filter(request => request.url.endsWith("getUnusedEncryptedBoxAssets")).length, 2);
        state.close();
        assert.ok(state.previewClears() >= 2);
        assert.equal(state.controls.list.html, "");
    });
}

test("maintenance preparation failure releases cleanup controls and permits retry", async () => {
    const state = setup();
    state.open();
    await state.settle();
    state.controls["delete-all"].dispatch("click");
    assert.equal(state.confirmations[0].text, "Confirm cleanup");
    state.failMaintenance(true);
    state.confirmations[0].confirm();
    await state.settle();
    assert.equal(state.requests.some(request => request.url.endsWith("removeUnusedEncryptedBoxAssets")), false);
    assert.equal(state.controls["delete-all"].disabled, false);
    state.failMaintenance(false);
    state.controls["delete-all"].dispatch("click");
    state.confirmations[1].confirm();
    await state.settle();
    assert.equal(state.requests.filter(request => request.url.endsWith("removeUnusedEncryptedBoxAssets")).length, 1);
    const deletion = state.requests.find(request => request.url.endsWith("removeUnusedEncryptedBoxAssets"));
    assert.deepEqual(Array.from(deletion.data.paths), fixtures.map(fixture => fixture.item));
    assert.equal(state.controls["delete-all"].disabled, false);
});

test("closing during a scan prevents publishing late decrypted filenames", async () => {
    const state = setup();
    state.delay();
    state.open();
    state.close();
    state.release();
    await state.settle();
    assert.equal(state.controls.list.html, "");
    assert.equal(state.requests.length, 1);
});

test("a failed scan disables deletion", async () => {
    const state = setup();
    state.fail();
    state.open();
    await state.settle();
    assert.match(state.controls.list.html, /Scan failed/);
    assert.equal(state.controls["delete-all"].disabled, true);
    state.controls["delete-all"].dispatch("click");
    assert.equal(state.confirmations.length, 0);
});

test("a confirmation cannot delete after the notebook dialog closes", async () => {
    const state = setup();
    state.open();
    await state.settle();
    state.controls["delete-all"].dispatch("click");
    state.close();
    state.confirmations[0].confirm();
    await state.settle();
    assert.equal(state.requests.length, 1);
});

test("a confirmation cannot delete after the notebook locks", async () => {
    const state = setup();
    state.open();
    await state.settle();
    state.clickRow(0, "delete");
    state.siyuan.notebooks[0].closed = true;
    state.confirmations[0].confirm();
    assert.equal(state.requests.length, 1);
});

test("cleanup is available only for an unlocked encrypted notebook in a writable workspace", () => {
    const state = setup();
    assert.equal(state.canClean(), true);
    state.siyuan.notebooks[0].closed = true;
    assert.equal(state.canClean(), false);
    state.open();
    assert.equal(state.requests.length, 0);
    state.siyuan.notebooks[0].closed = false;
    state.siyuan.notebooks[0].encrypted = false;
    assert.equal(state.canClean(), false);
    state.siyuan.notebooks[0].encrypted = true;
    state.siyuan.config.readonly = true;
    assert.equal(state.canClean(), false);
});
