import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as path from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../../testSupport/typescript.mjs";
import type {IAVPanelContext, IOpenAVPanelOptions} from "./types";

const createPanel = (mobile = false) => {
    const calls: string[] = [];
    const events = new Map<string, (event: unknown) => unknown>();
    const observers: Array<() => void> = [];
    const visualViewport = Object.assign(new EventTarget(), {offsetTop: 20, height: 300});
    let resizeContent: () => void;
    const positions: Array<{left: number, top: number}> = [];
    const requests: Array<{url: string, data: {ignoreRows: boolean}}> = [];
    const transactions: Array<{doOperations: IOperation[], undoOperations: IOperation[]}> = [];
    let onMenuRemove = () => {};
    let context: IAVPanelContext;
    let existing = false;
    let backTarget: HTMLElement;
    const menuClasses = new Set<string>();
    const menu = {isConnected: true, clientWidth: 100, dataset: {}, querySelector: (): null => null, contains: () => false,
        bottom: 200, getBoundingClientRect(): {bottom: number} { return {bottom: this.bottom}; },
        classList: {contains: (name: string) => menuClasses.has(name)}};
    const panel = {isConnected: true, lastElementChild: menu, parentElement: {},
        remove: () => { existing = false; panel.isConnected = false; calls.push("remove"); },
        addEventListener: (name: string, callback: (event: unknown) => unknown) => events.set(name, callback)};
    const classes = {contains: () => true};
    const options: IOpenAVPanelOptions = {type: "config", data: {fields: []} as unknown as IAV,
        protyle: {toolbar: {subElement: {classList: classes}}} as unknown as IProtyle,
        blockElement: {isConnected: true, getClientRects: () => [{}],
            getAttribute: (name: string) => name === "data-av-id" ? "av" : "block", classList: classes,
            querySelector: () => ({textContent: "", getBoundingClientRect: () => ({right: 300, bottom: 40, height: 20})})} as unknown as Element,
        destroyCallback: () => calls.push("destroy")};
    const dependencies = new Proxy({
        getAVRelationHost: (): undefined => undefined,
        getAVHostIdentity: (element: HTMLElement) => element.getAttribute("data-node-id"),
        isAVRenderData: (data: {view?: unknown}) => !!data?.view,
        getPageSize: () => ({}), getFieldsByData: (data: IAV & {fields: IAVColumn[]}) => data.fields,
        transaction: (_protyle: IProtyle, doOperations: IOperation[], undoOperations: IOperation[]) => {
            calls.push("transaction");
            transactions.push({doOperations, undoOperations});
        },
        fetchPost: (url: string, data: {ignoreRows: boolean}, callback: (response: unknown) => void) => {
            requests.push({url, data});
            callback({code: 0, data: {id: "av", viewType: "table", fields: [], view: {rows: []}}});
        },
        escapeAttr: (value: string) => value, isMobile: () => mobile,
        getMobileAVPanelBackTarget: () => backTarget,
        getAVPanelDescriptor: () => ({render: (value: IAVPanelContext) => { context = value; value.html = "panel"; return true; },
            bind: (value: IAVPanelContext) => { value.closeCB = () => calls.push("closeCB"); }}),
        dispatchAVPanelAction: (value: IAVPanelContext) => { assert.equal(value, context); calls.push("action"); return "handled"; },
        Constants: {TIMEOUT_TRANSITION: 0},
        setPosition: (_element: HTMLElement, left: number, top: number) => {
            calls.push("setPosition");
            positions.push({left, top});
        },
    }, {get: (target, key) => key in target ? Reflect.get(target, key) : () => calls.push(String(key))});
    const exports: Record<string, unknown> = {};
    const body = {insertAdjacentHTML: () => { existing = true; calls.push("insert"); }};
    const source = readFileSync(path.join(__dirname, "../openMenuPanel.ts"), "utf8");
    runInNewContext(transpileModule(source, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText, {
        exports, require: () => dependencies,
        document: {querySelector: () => existing ? panel : null, body, activeElement: body},
        window: {siyuan: {zIndex: 0, menus: {menu: {remove: () => { calls.push("menu.remove"); onMenuRemove(); }, element: {classList: classes}}}},
            innerHeight: 800, visualViewport,
            addEventListener: (name: string, callback: (event: unknown) => unknown) => {
                calls.push("resize.bind");
                events.set(name, callback);
            }, removeEventListener: () => calls.push("resize.unbind")},
        ResizeObserver: class {
            constructor(callback: () => void) { resizeContent = callback; }
            observe(element: HTMLElement) { assert.equal(element, menu); }
            disconnect() { resizeContent = undefined; }
        },
        MutationObserver: class { constructor(callback: () => void) { observers.push(callback); } observe() {} disconnect() {} },
        setTimeout: (callback: () => void) => callback(),
    });
    const open = exports.openMenuPanel as typeof import("../openMenuPanel").openMenuPanel;
    const click = (detail: unknown) => events.get("click")({detail, target: {dataset: {}, closest: (): null => null}, preventDefault: () => {}, stopPropagation: () => {}});
    return {open, options, calls, click, observers, visualViewport, menuClasses, positions, requests, transactions, resize: () => events.get("resize")({}),
        resizeList: (bottom: number) => { menu.bottom = bottom; resizeContent?.(); },
        onMenuRemove: (callback: () => void) => { onMenuRemove = callback; },
        setBackTarget: () => {
            backTarget = {dataset: {type: "go-properties"}, closest: (): null => null} as unknown as HTMLElement;
        },
        get context() { return context; }, setExisting: () => { existing = true; }};
};

for (const mobile of [false, true]) {
    for (const type of ["select", "date", "asset", "edit"] as const) {
        test(`${type} editors load metadata and only desktop selects track viewport changes (${mobile ? "mobile" : "desktop"})`, () => {
            const h = createPanel(mobile);
            h.options.type = type;
            h.options.data = undefined;
            h.options.cellElements = [{getBoundingClientRect: () => ({left: 20, bottom: 80, height: 24})} as HTMLElement];
            h.options.blockElement = {
                ...h.options.blockElement, contains: () => true,
            } as unknown as Element;
            h.open(h.options);
            assert.equal(h.requests.length, 1);
            assert.equal(h.requests[0].url, "/api/av/renderAttributeView");
            assert.equal(h.requests[0].data.ignoreRows, true);
            assert.equal(h.context.options.cellElements, h.options.cellElements);
            if (type === "select" || type === "date") {
                assert.ok(h.calls.includes(type === "select" ? "setSelectMenuPosition" : "setAVCellPanelPosition"));
            }
            const trackSelect = type === "select" && !mobile;
            assert.equal(h.calls.includes("resize.bind"), trackSelect);
            h.calls.length = 0;
            if (trackSelect) h.resize();
            h.visualViewport.dispatchEvent(new Event("resize"));
            h.visualViewport.dispatchEvent(new Event("scroll"));
            assert.deepEqual(h.calls, trackSelect ? Array(3).fill("setSelectMenuPosition") : []);
            h.calls.length = 0;
            h.resizeList(320);
            assert.deepEqual(h.calls, []);
            h.resizeList(500);
            assert.deepEqual(h.calls, trackSelect ? ["setSelectMenuPosition"] : []);
            h.context.avPanelElement.remove();
            h.observers.forEach(callback => callback());
            assert.equal(h.calls.includes("resize.unbind"), trackSelect);
            h.calls.length = 0;
            h.resizeList(500);
            h.visualViewport.dispatchEvent(new Event("resize"));
            h.visualViewport.dispatchEvent(new Event("scroll"));
            assert.deepEqual(h.calls, []);
        });
    }
}

test("window resizing uses the automation height constraint only while its panel is open", () => {
    const h = createPanel();
    h.open(h.options);
    h.calls.length = 0;
    h.menuClasses.add("av__automation-panel");
    h.resize();
    assert.deepEqual(h.calls, ["setAutomationMenuPosition"]);
    h.calls.length = 0;
    h.menuClasses.delete("av__automation-panel");
    h.resize();
    assert.deepEqual(h.calls, ["setPosition"]);
});

test("a locked switcher dispatches only view selection and closes when the editor unlocks", async () => {
    const h = createPanel(true);
    h.options.type = "switcher";
    h.options.protyle.disabled = true;
    h.open(h.options);
    h.calls.length = 0;
    for (const type of ["av-view-edit", "av-view-visibility", "av-view-hide-all", "av-view-show-all", "av-add"]) {
        await h.click(type);
    }
    assert.deepEqual(h.calls, []);
    await h.click("av-view-switch");
    assert.deepEqual(h.calls, ["action"]);
    h.options.protyle.disabled = false;
    await h.click("av-view-switch");
    assert.deepEqual(h.calls, ["action", "remove"]);
});

for (const mobile of [false, true]) {
    test(`query filter panels save without database transactions or an editor (${mobile ? "mobile" : "desktop"})`, async () => {
        const h = createPanel(mobile);
        const saved: IAVFilter[][] = [];
        h.options.type = "filters";
        h.options.protyle = undefined;
        h.options.data.id = "query-database";
        h.options.anchorElement = {getBoundingClientRect: () => ({right: 400, bottom: 50, width: 24, height: 20})} as HTMLElement;
        h.options.filterOperation = {save: filters => saved.push(filters)};
        h.open(h.options);
        await Promise.resolve();
        const filters: IAVFilter[] = [{combination: "and", filters: []}];
        h.context.saveFilters(filters, []);
        assert.equal(saved[0], filters);
        assert.equal(h.context.avID, "query-database");
        assert.ok(!h.calls.includes("transaction"));
        h.calls.length = 0;
        await h.click("close");
        assert.ok(h.calls.includes("remove"));
        assert.ok(!h.calls.includes("focusBlock"));
    });
}

for (const mobile of [false, true]) {
    for (const action of ["setAttrViewColRelationFilters", "setAttrViewColRollupFilters"] as const) {
        test(`${action} saves and clears the source field with undo (${mobile ? "mobile" : "desktop"})`, async () => {
            const h = createPanel(mobile);
            h.options.type = "filters";
            h.options.data.id = "target";
            h.options.filterOperation = {action, avID: "av", keyID: "source-field"};
            h.open(h.options);
            await Promise.resolve();
            assert.equal(h.context.data.id, "target");
            assert.equal(h.context.avID, "target");
            const filters: IAVFilter[] = [{column: "target-field", operator: "Is not empty", value: {type: "text"}}];
            h.context.saveFilters(filters, []);
            h.context.saveFilters([], filters);
            assert.equal(h.transactions.length, 2);
            for (const transaction of h.transactions) {
                for (const operation of [...transaction.doOperations, ...transaction.undoOperations]) {
                    assert.equal(operation.action, action);
                    assert.equal(operation.avID, "av");
                    assert.equal(operation.keyID, "source-field");
                    assert.equal(operation.blockID, "block");
                }
            }
            assert.equal(h.transactions[0].doOperations[0].data, filters);
            assert.equal(h.transactions[1].undoOperations[0].data, filters);
            assert.equal((h.transactions[0].undoOperations[0].data as IAVFilter[]).length, 0);
            assert.equal((h.transactions[1].doOperations[0].data as IAVFilter[]).length, 0);
        });
    }
}

test("query panels retain their anchor while loading and use a visible anchor again on resize", async () => {
    const h = createPanel();
    h.options.type = "filters";
    let rect = {right: 1500, bottom: 460, width: 24, height: 24} as DOMRect;
    h.options.anchorElement = {getBoundingClientRect: () => rect} as HTMLElement;
    h.onMenuRemove(() => { rect = {right: 0, bottom: 0, width: 0, height: 0} as DOMRect; });
    h.open(h.options);
    await Promise.resolve();
    assert.deepEqual(h.positions.at(-1), {left: 1400, top: 460});
    h.resize();
    assert.deepEqual(h.positions.at(-1), {left: 1400, top: 460});
    rect = {right: 800, bottom: 300, width: 24, height: 24} as DOMRect;
    h.resize();
    assert.deepEqual(h.positions.at(-1), {left: 700, top: 300});
});

test("query panels use the caller's captured position when a source refresh replaced the button", async () => {
    const h = createPanel();
    h.options.type = "filters";
    h.options.anchorElement = {getBoundingClientRect: () => ({right: 0, bottom: 0, width: 0, height: 0})} as HTMLElement;
    h.options.anchorRect = {right: 1500, bottom: 460, width: 24, height: 24} as DOMRect;
    h.open(h.options);
    await Promise.resolve();
    assert.deepEqual(h.positions.at(-1), {left: 1400, top: 460});
});

test("mobile back returns within a database panel and closes the root through its save callback", async () => {
    const h = createPanel(true);
    h.options.keepMenuOpen = true;
    h.open(h.options);
    h.calls.length = 0;
    h.setBackTarget();
    await h.click("back");
    assert.deepEqual(h.calls, ["action"]);
    const root = createPanel(true);
    root.options.keepMenuOpen = true;
    root.open(root.options);
    root.calls.length = 0;
    await root.click("back");
    assert.deepEqual(root.calls, ["closeCB", "remove", "focusBlock"]);
});

test("opening an existing panel destroys it without fetching or binding another panel", () => {
    const h = createPanel();
    h.setExisting();
    h.open(h.options);
    assert.deepEqual(h.calls, ["remove", "destroy"]);
});

test("reused data renders synchronously and closing releases the current callback and resize observer", async () => {
    const h = createPanel();
    h.open(h.options);
    assert.equal(h.context.data, h.options.data);
    assert.ok(h.calls.includes("resize.bind"));
    assert.ok(!h.calls.includes("fetchPost"));
    h.context.closeCB = () => h.calls.push("latest.closeCB");
    await h.click("close");
    h.observers.forEach(callback => callback());
    assert.ok(h.calls.includes("latest.closeCB"));
    assert.ok(!h.calls.includes("closeCB"));
    assert.ok(h.calls.includes("resize.unbind"));
    assert.ok(h.calls.includes("destroy"));
});

test("mobile panels share action dispatch and programmatic closing preserves a retained parent menu", async () => {
    const h = createPanel(true);
    h.options.keepMenuOpen = true;
    h.open(h.options);
    assert.ok(h.calls.includes("bindMobileAVPanel"));
    assert.ok(!h.calls.includes("resize.bind"));
    await h.click({type: "go-properties", target: {dataset: {}, closest: (): null => null}});
    assert.ok(h.calls.includes("action"));
    await h.click("close");
    assert.ok(h.calls.includes("closeCB"));
    assert.ok(!h.calls.includes("menu.remove"));
});
