import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const compiled = transpileModule(readFileSync("src/layout/status.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const createStatus = (pendingTransactions = Promise.resolve()) => {
    const timers = new Map<number, () => void>();
    const requests: {url: string, data: Record<string, unknown>, callback: (response: unknown) => void}[] = [];
    let timerID = 0;
    const exports = {} as {
        countBlockWord: (ids: string[], context?: unknown, clearCache?: boolean) => void;
        countSelectWord: (range: {toString: () => string}, context?: unknown) => void;
        renderStatusbarCounter: (stat: unknown) => void;
    };
    const rendered: unknown[] = [];
    runInNewContext(compiled, {
        exports,
        require: () => ({
            Constants: {TIMEOUT_COUNT: 100},
            waitForPendingTransactions: () => pendingTransactions,
            fetchPost: (url: string, data: Record<string, unknown>, callback: (response: unknown) => void) => {
                requests.push({url, data, callback});
            },
        }),
        AbortController,
        clearTimeout: (id: number) => timers.delete(id),
        window: {
            setTimeout: (callback: () => void) => {
                timers.set(++timerID, callback);
                return timerID;
            },
        },
        document: {getElementById: () => ({classList: {contains: () => false}})},
        getSelection: () => ({rangeCount: 0}),
    });
    exports.renderStatusbarCounter = stat => rendered.push(stat);
    return {
        ...exports,
        requests,
        rendered,
        flush: () => {
            const callbacks = Array.from(timers.values());
            timers.clear();
            return Promise.all(callbacks.map(callback => callback()));
        },
    };
};

test("document counters ignore statistics returned after the editor switched documents", async () => {
    const status = createStatus();
    const protyle = {block: {rootID: "first"}, notebookId: "box"};
    status.countBlockWord([], protyle);
    await status.flush();
    assert.equal(status.requests[0].data.notebook, "box");
    assert.equal(status.requests[0].data.includeLocations, undefined);
    protyle.block.rootID = "second";
    status.requests[0].callback({code: 0, data: {stat: {imageCount: 2}}});
    assert.deepEqual(status.rendered, []);
});

test("only document counters list occurrences and jump to their source blocks", async () => {
    const exports = {} as typeof import("./status");
    let click: () => void;
    let pending: Promise<void>;
    const items: {label: string, click: () => void}[] = [];
    const jumps: {id: string, notebookId: string}[] = [];
    const counter = {
        innerHTML: "",
        querySelectorAll: () => [{
            dataset: {stat: "ref"}, isConnected: true, getBoundingClientRect: () => ({}),
            addEventListener: (_type: string, listener: () => void) => click = listener,
        }],
    };
    const menu = {element: {dataset: {name: ""}, lastElementChild: {append: () => {}}}, popup: () => {}};
    const siyuan = {languages: {refCount: "Refs", imgCount: "Images"}, isPublish: false};
    runInNewContext(compiled, {
        exports, window: {siyuan},
        document: {querySelector: () => counter, createDocumentFragment: () => ({append: (item: typeof items[number]) => items.push(item)})},
        require: () => ({
            Constants: {}, waitForPendingTransactions: async () => {},
            escapeHtml: (text: string) => text.replace("<", "&lt;"),
            MenuItem: class {
                constructor(public element: unknown) {}
            },
            toggleMenu: ({build}: {build: (menu: unknown, session: unknown) => Promise<void>}) => {
                pending = build(menu, {isCurrent: () => true, show: (cb: () => void) => cb()});
            },
            fetchSyncPost: async (url: string, data: {id: string, notebook: string, includeLocations: boolean}) => {
                assert.equal(url, "/api/block/getTreeStat");
                assert.deepEqual({...data}, {id: "doc", notebook: "box", includeLocations: true});
                return {code: 0, data: {locations: [
                    {blockID: "source1", text: "<test>", kind: "ref"},
                    {blockID: "source2", text: "image", kind: "image"},
                    {blockID: "source3", text: "<test>", kind: "ref"},
                ]}};
            },
            openFileById: (options: typeof jumps[number]) => jumps.push(options),
        }),
    });
    const stat = {refCount: 2, imageCount: 1, runeCount: 1, wordCount: 1, linkCount: 0, blockCount: 3};
    const editor = {block: {rootID: "doc"}, notebookId: "box"} as IProtyle;
    exports.renderStatusbarCounter(stat);
    assert.doesNotMatch(counter.innerHTML, /data-stat/);
    siyuan.isPublish = true;
    exports.renderStatusbarCounter(stat, undefined, undefined, editor);
    assert.doesNotMatch(counter.innerHTML, /data-stat/);
    siyuan.isPublish = false;
    exports.renderStatusbarCounter(stat, undefined, undefined, editor);
    assert.match(counter.innerHTML, /data-stat="image"/);
    assert.match(counter.innerHTML, /data-stat="ref"/);
    click();
    await pending;
    assert.equal(menu.element.dataset.name, "status-locations");
    assert.deepEqual(items.map(item => item.label), ["&lt;test>", "&lt;test>"]);
    items[1].click();
    assert.equal(jumps[0].id, "source3");
    assert.equal(jumps[0].notebookId, "box");
});

test("lite selection and deletion statistics never query temporary block IDs", () => {
    const status = createStatus();
    const lite = {lite: true, block: {}};
    status.countBlockWord(["temporary-block"], lite);
    status.flush();
    status.countBlockWord([], lite);
    status.countBlockWord(["restored-block"], lite, true);
    status.countSelectWord({toString: () => "draft"}, lite);
    status.flush();
    assert.equal(status.requests.length, 0);
});

test("normal editor block and text statistics remain available", async () => {
    const status = createStatus();
    const protyle = {lite: false, block: {rootID: "document"}};
    status.countBlockWord(["block"], protyle);
    await status.flush();
    assert.equal(status.requests[0].url, "/api/block/getBlocksWordCount");
    assert.deepEqual(status.requests[0].data.ids, ["block"]);
    const stat = {wordCount: 1};
    status.requests[0].callback({code: 0, data: {stat}});
    assert.deepEqual(status.rendered, [stat]);
    status.countSelectWord({toString: () => "selected text"}, protyle);
    status.flush();
    assert.equal(status.requests[1].url, "/api/block/getContentWordCount");
    assert.equal(status.requests[1].data.content, "selected text");
});

test("statistics wait for pending block creation and discard a superseded selection", async () => {
    let commit: () => void;
    const status = createStatus(new Promise<void>(resolve => commit = resolve));
    const protyle = {lite: false, block: {rootID: "document"}};
    status.countBlockWord(["first-copy"], protyle);
    const first = status.flush();
    status.countBlockWord(["second-copy"], protyle);
    const second = status.flush();
    assert.equal(status.requests.length, 0);
    commit();
    await Promise.all([first, second]);
    assert.equal(status.requests.length, 1);
    assert.deepEqual(status.requests[0].data.ids, ["second-copy"]);
});

test("statistics abandon a document switched while its transaction is pending", async () => {
    let commit: () => void;
    const status = createStatus(new Promise<void>(resolve => commit = resolve));
    const protyle = {lite: false, block: {rootID: "document"}};
    status.countBlockWord([], protyle);
    const pending = status.flush();
    protyle.block.rootID = "another-document";
    commit();
    await pending;
    assert.equal(status.requests.length, 0);
});

test("failed statistics responses do not render and document statistics can retry", () => {
    const status = createStatus();
    status.countBlockWord(["missing"]);
    status.flush();
    assert.doesNotThrow(() => status.requests[0].callback({code: -1, data: null}));
    status.countBlockWord([], "document");
    status.flush();
    assert.doesNotThrow(() => status.requests[1].callback({code: -1, data: null}));
    status.countBlockWord([], "document");
    status.flush();
    assert.equal(status.requests[2].url, "/api/block/getTreeStat");
    status.requests[2].callback({code: 0, data: {stat: {}, containsEmbed: true}});
    assert.equal(status.requests[3].data.includeEmbed, true);
    assert.doesNotThrow(() => status.requests[3].callback({code: -1, data: null}));
    assert.equal(status.rendered.length, 1);
});
