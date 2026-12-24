import * as assert from "node:assert/strict";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compileModule, evaluateModule} from "../testSupport/loadModule";
import {navigationSource} from "../testSupport/navigationHistory";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import * as owner from "./customTabOwner";

const historyCode = transpileModule(navigationSource().replace(/^export /gm, "") +
    "\nglobalThis.history = {goBack, goForward, hasBackHistory, pushBack, writeTabHistory};",
    {compilerOptions: {target: ScriptTarget.ES2022}}).outputText;
const pluginCode = compileModule("src/plugin/index.ts");
const tabCode = compileModule("src/plugin/tabHistory.ts");

const setup = () => {
    const visits: string[] = [];
    const failures: unknown[] = [];
    const app = {plugins: [] as any[]};
    const stacks: IBackStack[] = [];
    const window = {siyuan: {layout: {centerLayout: {}}, backStack: stacks}};
    class Tab {
        headElement = {isConnected: true};
        panelElement = {isConnected: true, addEventListener() {}};
        parent = {switchTab: () => visits.push(this.id)};
        model: any;
        constructor(public id: string) {}
    }
    class Custom {
        constructor(options: any) {
            Object.assign(this, options, {element: options.tab.panelElement});
            options.init.call(this, this);
        }
    }
    const tabs = new Map<string, Tab>();
    const tabHistory = evaluateModule<typeof import("./tabHistory")>(tabCode, {
        window, console: {error: (...args: unknown[]) => failures.push(args)},
        require: () => ({...owner, Tab, getActiveTab: () => tabs.get(visits.at(-1)), getInstanceById: (id: string) => tabs.get(id)}),
    });
    const context: any = {
        ...tabHistory, window,
        document: {contains: () => true, querySelector: (): null => null},
        Constants: {SIZE_UNDO: 64}, readingPositions: new WeakMap(), saveBackScroll() {},
        getContenteditableElement: (element: unknown) => element, getSelectionOffset: () => ({start: 0, end: 0}),
        focusStack: async (_app: unknown, entry: IBackStack) => { visits.push(entry.id); return true; },
    };
    runInNewContext(historyCode, context);
    const {Plugin} = evaluateModule<typeof import("./index")>(pluginCode, {
        window, require: () => ({...owner, ...tabHistory, ...context.history, Custom, isSettingsWindow: () => false}),
    });
    const plugin = (name: string) => {
        const instance = Object.assign(Object.create(Plugin.prototype), {name, app, models: {}});
        app.plugins.push(instance);
        return instance;
    };
    const primary = plugin("primary");
    const other = plugin("other");
    const open = (id: string, restore?: (this: any, state: any, direction: string) => void, init: (custom: any) => void = () => {}) => {
        const tab = new Tab(id);
        tabs.set(id, tab);
        const factory = primary.addTab({type: "search", onHistoryRestore: restore, init});
        tab.model = factory({tab, data: {}});
        return tab;
    };
    const doc = (id: string) => context.history.pushBack({model: {}, element: {}, block: {rootID: id}}, undefined, {
        getAttribute: () => id, classList: {contains: () => false},
    });
    const push = (tabId: string, state: unknown) => primary.pushNavigationHistory({tabId, state});
    const replace = (tabId: string, state: unknown) => primary.replaceNavigationHistory({tabId, state});
    const back = () => context.history.goBack(app);
    const forward = () => context.history.goForward(app);
    return {primary, other, open, push, replace, back, forward, doc, visits, failures, stacks,
        disable: () => tabHistory.deactivateTabHistory(primary), hasBack: context.history.hasBackHistory};
};

test("document and plugin routes share navigation, with isolated snapshots and replace after back", async () => {
    const {open, doc, push, replace, visits, back, forward, hasBack} = setup();
    doc("A");
    const seen: string[] = [];
    const tab = open("P", function (state, direction) {
        assert.equal(this, tab.model);
        assert.equal(visits.at(-1), "P");
        seen.push(direction + ":" + state.query + ":" + state.scroll.y);
        state.scroll.y = -1;
    }, custom => assert.equal(push(custom.tab.id, {query: "first", scroll: {y: 1}}), true));
    assert.equal(push("P", {query: "second", scroll: {y: 2}}), true);
    const state = {query: "second", scroll: {y: 3}};
    assert.equal(replace("P", state), true);
    state.scroll.y = 99;
    doc("B");
    assert.equal(replace("P", null), false);
    assert.deepEqual(seen, []);
    await back();
    await back();
    assert.equal(replace("P", {query: "first", scroll: {y: 4}}), true);
    await back();
    assert.equal(hasBack(), false);
    await forward();
    await forward();
    await forward();
    assert.deepEqual(visits, ["P", "P", "A", "P", "P", "B"]);
    assert.deepEqual(seen, ["back:second:3", "back:first:1", "forward:first:4", "forward:second:3"]);
});

test("same-type tabs are instance scoped, only valid pushes discard forward history", async () => {
    const {open, doc, push, replace, visits, back, forward, other} = setup();
    open("P");
    open("Q");
    push("P", "p");
    push("Q", "q");
    doc("B");
    await back();
    assert.equal(other.pushNavigationHistory({tabId: "P", state: null}), false);
    assert.equal(replace("P", "bad"), false);
    const circular = {};
    Object.assign(circular, {loop: circular});
    for (const state of [undefined, NaN, 1n, {f() {}}, circular]) {
        assert.equal(push("P", state), false);
    }
    await forward();
    await back();
    assert.equal(push("P", "new"), true);
    await forward();
    await back();
    await back();
    assert.deepEqual(visits, ["Q", "B", "Q", "Q", "P"]);
});

for (const reason of ["close", "disable", "reuse", "reject"]) {
    test("unavailable or failed plugin records are skipped in both directions: " + reason, async () => {
        const {open, doc, push, visits, failures, back, forward, disable} = setup();
        doc("A");
        const tab = open("P", async () => { throw new Error("failed"); });
        push("P", "route");
        doc("B");
        if (reason === "close") tab.headElement.isConnected = false;
        if (reason === "disable") disable();
        if (reason === "reuse") open("P");
        await back();
        await forward();
        assert.deepEqual(visits, reason === "reject" ? ["P", "A", "B"] : ["A", "B"]);
        assert.equal(failures.length, reason === "reject" ? 1 : 0);
    });
}

test("async restore blocks recursive writes and navigation, a new document supersedes the pending result", async () => {
    const {open, doc, push, replace, visits, back, forward, stacks} = setup();
    let finish: () => void;
    const pending = new Promise<void>(resolve => finish = resolve);
    doc("A");
    const writes: boolean[] = [];
    open("P", async () => {
        writes.push(push("P", null));
        await pending;
        writes.push(replace("P", null), push("P", "late"));
    });
    push("P", "route");
    doc("B");
    const restoring = back();
    await back();
    await forward();
    assert.deepEqual(visits, ["P"]);
    doc("C");
    finish();
    await restoring;
    assert.deepEqual(writes, [false, false, false]);
    assert.deepEqual(stacks.map(item => item.id), ["A", "P", "B", "C"]);
    await back();
    assert.deepEqual(visits, ["P", "B"]);
});

test("history limits, disabled current entries and end-of-history navigation", async () => {
    const {open, push, back, forward, hasBack, visits, stacks, disable} = setup();
    open("P");
    for (let i = 0; i < 70; i++) push("P", i);
    assert.equal(stacks.length, 64);
    assert.equal(hasBack(), true);
    disable();
    assert.equal(hasBack(), false);
    assert.equal(push("P", null), false);
    await back();
    await forward();
    assert.deepEqual(visits, []);
});

test("a failed final target reactivates the previous live tab", async () => {
    const {open, push, back, visits, hasBack} = setup();
    open("P", () => { throw new Error("cannot restore"); });
    open("Q");
    push("P", "p");
    push("Q", "q");
    visits.push("Q");
    await back();
    assert.deepEqual(visits, ["Q", "P", "Q"]);
    assert.equal(hasBack(), false);
});

test("disabling a plugin while restoring releases navigation to other documents", async () => {
    const {open, doc, push, back, forward, visits, disable} = setup();
    doc("A");
    let finish: () => void;
    open("P", () => new Promise<void>(resolve => finish = resolve));
    push("P", "pending");
    doc("B");
    const pending = back();
    disable();
    await back();
    finish();
    await pending;
    await forward();
    assert.deepEqual(visits, ["P", "A", "B"]);
});

test("leaving during an async restore without recording the new tab preserves history", async () => {
    const {open, doc, push, back, visits, stacks} = setup();
    let finish: () => void;
    open("P", () => new Promise<void>(resolve => finish = resolve));
    const other = open("Q");
    doc("A");
    push("P", "pending");
    doc("B");
    const pending = back();
    other.parent.switchTab();
    finish();
    await pending;
    assert.deepEqual(visits, ["P", "Q"]);
    assert.deepEqual(stacks.map(item => item.id), ["A", "P", "B"]);
});
