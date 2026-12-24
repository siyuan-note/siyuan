import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import type {Tab} from "./Tab";
import {setAndroidTabletTabStripGap} from "./androidTabletTabStrip";

const loadTabUtil = (headerTop: number, frontend = "desktop-window", platform = "windows") => {
    const source = readFileSync(join(__dirname, "tabUtil.ts"), "utf8");
    const code = transpileModule(source, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const created: string[] = [];
    const spacerStyle = {} as Record<string, string>;
    const toolbarDragStyle = new Map<string, string>();
    const toolbarDrag = {
        getBoundingClientRect: () => ({left: 100, right: 850}),
        style: {setProperty: (name: string, value: string) => toolbarDragStyle.set(name, value)},
    };
    const center = {
        element: {getBoundingClientRect: (): {left: number, right: number} => ({left: 0, right: 900})},
    };
    const spacer = {style: spacerStyle, parentElement: {parentElement: {style: {}}} as unknown as HTMLElement};
    (spacer as unknown as {parentElement: {clientHeight: number}}).parentElement.clientHeight = 29;
    const headerClasses = new Set<string>();
    let harmonyControls = false;
    const headerElement = {
        classList: {
            contains: (name: string) => headerClasses.has(name),
            remove: (name: string) => headerClasses.delete(name),
            toggle: (name: string, enabled: boolean) => {
                if (enabled) {
                    headerClasses.add(name);
                } else {
                    headerClasses.delete(name);
                }
                return enabled;
            },
        },
        hasAttribute: () => false,
        getBoundingClientRect: (): DOMRect => ({top: headerTop, left: 0, right: 900, width: 900}) as DOMRect,
        style: {paddingLeft: "", paddingRight: "", visibility: ""},
        lastElementChild: {style: {marginRight: ""},
            getBoundingClientRect: (): {right: number} => ({right: Math.max(780, headerElement.getBoundingClientRect().left + 79)})},
        querySelector: (selector: string): unknown => {
            created.push(selector);
            return spacer;
        },
    };
    const item = {
        headersElement: {parentElement: headerElement},
        element: {
            classList: {add: (): void => undefined, remove: (): void => undefined},
            querySelector: (): unknown => ({style: {backgroundColor: ""}}),
        },
    };
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of ["window", "document", "getComputedStyle"]) {
        saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.assign(globalThis, {
        window: {dispatchEvent() {}, siyuan: {layout: {layout: center, centerLayout: center}, config: {appearance: {hideToolbar: true}}}},
        document: {
            getElementById: () => frontend === "desktop-window" ? null : toolbarDrag,
            querySelector: () => ({getBoundingClientRect: () => ({left: 780, right: 900, width: 120})}),
            documentElement: {dataset: {frontend}, hasAttribute: (name: string) => name === "data-harmony-window-controls" && harmonyControls},
            body: {matches: (selector: string) => selector.split(", ").includes(`.body--${platform}`)},
        },
        getComputedStyle: (): {getPropertyValue: () => string} => ({getPropertyValue: (): string => "8px"}),
    });
    const exports = {} as typeof import("./tabUtil");
    const modules: Record<string, unknown> = {
        "./androidTabletTabStrip": {setAndroidTabletTabStripGap},
        "./getAll": {getAllWnds: (_layout: unknown, wnds: unknown[]) => wnds.push(item)},
        "../util/functions": {isWindow: () => frontend === "desktop-window"},
    };
    new Function("exports", "require", code)(exports, (name: string) => modules[name] || {});
    const restore = () => saved.forEach((descriptor, key) => descriptor ?
        Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    return {setTabPosition: exports.setTabPosition, spacerStyle, headerElement, spacer, created, restore, center,
        toolbarDragStyle, setHarmonyControls: (enabled: boolean) => { harmonyControls = enabled; }};
};

test("tab drag spacer stretches with the row instead of pinning a pixel height", () => {
    const f = loadTabUtil(0);
    try {
        f.setTabPosition();
        assert.equal(f.spacerStyle.alignSelf, "stretch", "the spacer fills the row height through flex stretching");
        assert.equal(f.spacerStyle.height, "",
            "a pinned pixel height cannot shrink after the interface density changes");
        assert.equal(f.spacerStyle.WebkitAppRegion, "drag");
        // 再次执行（对应界面密度、覆盖层高度变化后的重算）仍然不写死高度。
        f.setTabPosition();
        assert.equal(f.spacerStyle.height, "");
        assert.equal(f.spacerStyle.alignSelf, "stretch");
    } finally {
        f.restore();
    }
});

test("tab drag spacer releases its stretching when the header leaves the top row", () => {
    const f = loadTabUtil(40);
    try {
        f.setTabPosition();
        assert.equal(f.spacerStyle.alignSelf, "");
        assert.equal(f.spacerStyle.height, "");
        assert.equal(f.spacerStyle.WebkitAppRegion, "");
    } finally {
        f.restore();
    }
});

test("padding-only updates leave the drag spacer untouched", () => {
    const f = loadTabUtil(0);
    try {
        f.setTabPosition(true);
        assert.equal(f.created.length, 0, "padding-only layout does not resize the drag spacer");
        assert.equal(f.spacerStyle.alignSelf, undefined);
    } finally {
        f.restore();
    }
});

test("standalone tab rows reserve the actual toolbar overlap across fractional split boundaries", () => {
    const f = loadTabUtil(0);
    try {
        f.headerElement.getBoundingClientRect = () => ({top: 0, left: 450, right: 899.984375, width: 449.984375}) as DOMRect;
        f.setTabPosition(true);
        assert.equal(f.headerElement.style.paddingRight, "119.984375px");
        assert.equal(f.headerElement.lastElementChild.style.marginRight, "");
        f.headerElement.getBoundingClientRect = () => ({top: 0, left: 770, right: 900, width: 130}) as DOMRect;
        f.setTabPosition(true);
        assert.equal(f.headerElement.style.visibility, "hidden", "very narrow panes do not draw tabs over the toolbar");
        f.headerElement.getBoundingClientRect = () => ({top: 0, left: 0, right: 450, width: 450}) as DOMRect;
        f.setTabPosition(true);
        assert.equal(f.headerElement.style.paddingRight, "", "uncovered panes release the reserved space");
        assert.equal(f.headerElement.style.visibility, "");
        f.headerElement.getBoundingClientRect = () => ({top: 40, left: 450, right: 900, width: 450}) as DOMRect;
        f.setTabPosition(true);
        assert.equal(f.headerElement.style.paddingRight, "", "lower tab rows remain full width");
    } finally {
        f.restore();
    }
});

for (const platform of ["windows", "mac", "linux"]) {
    test(`Fused tabs on ${platform} reserve only the overlap with the right toolbar`, () => {
        const f = loadTabUtil(0, "desktop", platform);
        try {
            const header = f.headerElement;
            f.setTabPosition(true);
            assert.equal(f.toolbarDragStyle.get("--b3-toolbar-drag-left"), "8px");
            assert.equal(f.toolbarDragStyle.get("--b3-toolbar-drag-right"), "8px");
            assert.equal(header.lastElementChild.style.marginRight, "50px");

            for (const [paneRight, expectedWidth] of [[830, "20px"], [810, "40px"]] as const) {
                f.center.element.getBoundingClientRect = () => ({left: 0, right: paneRight});
                header.getBoundingClientRect = () => ({top: 0, left: 0, right: paneRight, width: paneRight}) as DOMRect;
                f.setTabPosition(true);
                assert.equal(f.toolbarDragStyle.get("--b3-toolbar-drag-right"), expectedWidth);
                assert.equal(header.lastElementChild.style.marginRight, "");
            }

            header.getBoundingClientRect = () => ({top: 0, left: 810, right: 900, width: 90}) as DOMRect;
            f.setTabPosition(true);
            assert.equal(header.style.visibility, "hidden");
            header.getBoundingClientRect = () => ({top: 42, left: 0, right: 900, width: 900}) as DOMRect;
            f.setTabPosition(true);
            assert.equal(header.style.visibility, "");
            assert.equal(header.lastElementChild.style.marginRight, "");
        } finally {
            f.restore();
        }
    });
}

for (const [frontend, platform] of [["browser-desktop", "windows"], ["browser-desktop", "linux"], ["desktop", "ios"]]) {
    test(`${frontend} on ${platform} uses the standard drag gap and toolbar overlap`, () => {
        const f = loadTabUtil(0, frontend, platform);
        try {
            f.setTabPosition(true);
            assert.equal(f.toolbarDragStyle.get("--b3-toolbar-drag-right"), "8px");
            assert.equal(f.headerElement.lastElementChild.style.marginRight, "50px");
        } finally {
            f.restore();
        }
    });
}

test("only fused tab headers in the Harmony native button row follow its height", () => {
    const f = loadTabUtil(0, "desktop", "harmony");
    const header = f.headerElement;
    try {
        f.setHarmonyControls(true);
        f.setTabPosition(true);
        assert.ok(header.classList.contains("layout-tab-row--harmony-controls"));
        assert.equal(header.lastElementChild.style.marginRight, "50px");

        header.getBoundingClientRect = () => ({top: 50, left: 0, right: 900, width: 900}) as DOMRect;
        f.setTabPosition(true);
        assert.equal(header.classList.contains("layout-tab-row--harmony-controls"), false);

        header.getBoundingClientRect = () => ({top: 0, left: 0, right: 900, width: 900}) as DOMRect;
        f.setHarmonyControls(false);
        f.setTabPosition(true);
        assert.equal(header.classList.contains("layout-tab-row--harmony-controls"), false);
    } finally {
        f.restore();
    }
});

for (const type of ["closeOthers", "closeAll"] as const) {
    for (const outcome of ["immediate", "pending", "blocked", "failed", "mixed"] as const) {
        test(`${type} records only successful closes when closing is ${outcome}`, async () => {
            const source = readFileSync(join(__dirname, "tabUtil.ts"), "utf8");
            const code = transpileModule(source, {
                compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
            }).outputText;
            class Editor {
                editor = {protyle: {block: {rootID: "loaded-document"}}};
            }
            const requests: {url: string, data: {rootIDs: string[]}}[] = [];
            const modules: Record<string, unknown> = {
                "../editor": {Editor},
                "../util/fetch": {fetchPost: (url: string, data: {rootIDs: string[]}) => requests.push({url, data})},
            };
            const exports = {} as typeof import("./tabUtil");
            new Function("exports", "require", code)(exports, (name: string) => modules[name] || {});
            const calls: {id: string, batch: boolean, animate: boolean}[] = [];
            const pending: (() => void)[] = [];
            let focusedID = "current";
            let switches = 0;
            const wnd = {
                children: [] as Tab[],
                removeTab(id: string, batch: boolean, animate = true): boolean | Promise<boolean> {
                    calls.push({id, batch, animate});
                    // Bound the regression: the old loop retries forever without this guard.
                    assert.ok(calls.length <= 3, "a pending or blocked tab must not be retried in the same batch");
                    if (outcome === "mixed" && id === "lazy") return Promise.resolve(false);
                    const remove = () => {
                        const index = this.children.findIndex((item: Tab) => item.id === id);
                        this.children.splice(index, 1);
                        return true;
                    };
                    if (outcome === "immediate" || outcome === "mixed") {
                        return remove();
                    } else if (outcome === "pending") {
                        return new Promise(resolve => pending.push(() => resolve(remove())));
                    } else if (outcome === "failed") {
                        return Promise.resolve(false);
                    }
                    return false;
                },
                switchTab(head: HTMLElement) {
                    switches++;
                    focusedID = this.children.find((item: Tab) => item.headElement === head)?.id;
                },
            };
            const makeTab = (id: string, pinned = false, lazy = false) => ({
                id,
                parent: wnd,
                model: lazy ? undefined : new Editor(),
                headElement: {
                    classList: {contains: (name: string) => (name === "item--pin" && pinned) ||
                        (name === "item--focus" && id === focusedID)},
                    getAttribute: () => JSON.stringify({instance: "Editor", rootId: "lazy-document"}),
                    parentElement: {querySelector: () => ({})},
                },
            }) as unknown as Tab;
            const current = makeTab("current");
            const loaded = makeTab("loaded");
            const lazy = makeTab("lazy", false, true);
            const pinned = makeTab("pinned", true);
            const hidden = {id: "without-header", parent: wnd} as unknown as Tab;
            wnd.children = [loaded, current, pinned, lazy, hidden];

            const closing = exports.closeTabByType(current, type);

            const expected = type === "closeOthers" ? ["loaded", "lazy"] : ["loaded", "current", "lazy"];
            assert.deepEqual(calls.map(call => call.id), expected);
            assert.ok(calls.every(call => call.batch && call.animate === (type === "closeAll")));
            assert.deepEqual(requests, [], "no history update before close acknowledgement");
            if (outcome !== "immediate" && outcome !== "mixed") {
                assert.equal(wnd.children.length, 5, "pending and blocked tabs remain open");
            }
            if (outcome === "pending") focusedID = "pinned";
            pending.forEach(remove => remove());
            await closing;
            assert.deepEqual(requests, outcome === "blocked" || outcome === "failed" ? [] : [{
                url: "/api/storage/batchUpdateRecentDocCloseTime",
                data: {rootIDs: outcome === "mixed" ? (type === "closeOthers" ? ["loaded-document"] :
                    ["loaded-document", "loaded-document"]) : type === "closeOthers" ?
                    ["loaded-document", "lazy-document"] : ["loaded-document", "loaded-document", "lazy-document"]},
            }]);
            assert.deepEqual(wnd.children.map(item => item.id), outcome === "blocked" || outcome === "failed" ?
                ["loaded", "current", "pinned", "lazy", "without-header"] :
                outcome === "mixed" ? (type === "closeOthers" ? ["current", "pinned", "lazy", "without-header"] :
                    ["pinned", "lazy", "without-header"]) :
                type === "closeOthers" ? ["current", "pinned", "without-header"] : ["pinned", "without-header"]);
            assert.equal(switches, type === "closeAll" && (outcome === "immediate" || outcome === "mixed") ? 1 : 0,
                "late completion must preserve a newer focus");
        });
    }
}
