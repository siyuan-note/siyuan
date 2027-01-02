import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

test("shared window state restores controls and macOS spacing after fullscreen and maximization", () => {
    const code = transpileModule(readFileSync("src/boot/windowControls.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const classes = new Set<string>();
    const spacing: number[] = [];
    const dependencies = {Constants: {LOCAL_ZOOM: "zoom"}, setToolbarLeftMac: (zoom: number) => spacing.push(zoom)};
    const exports = {} as {applyWindowState: (command: string) => void};
    runInNewContext(code, {exports, require: () => dependencies, window: {siyuan: {storage: {zoom: 0.8}}},
        document: {body: {classList: {add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name),
            toggle: (name: string, active: boolean) => active ? classes.add(name) : classes.delete(name)}}}});
    exports.applyWindowState("blur");
    assert.equal(classes.has("body--blur"), true);
    exports.applyWindowState("focus");
    assert.equal(classes.has("body--blur"), false);
    exports.applyWindowState("maximize");
    assert.equal(classes.has("body--maximize"), true);
    exports.applyWindowState("unmaximize");
    assert.equal(classes.has("body--maximize"), false);
    exports.applyWindowState("enter-full-screen");
    assert.equal(classes.has("body--fullscreen"), true);
    exports.applyWindowState("leave-full-screen");
    assert.equal(classes.has("body--fullscreen"), false);
    assert.deepEqual(spacing, [0.8, 0.8]);
});

// 用最小的容器桩模拟按钮移动：querySelector 只按 id 查找，append 会把元素从原容器移出。
interface IStubItem {
    id: string;
    parent?: IStubContainer;
    remove: () => void;
    classes: Set<string>;
    classList: {add: (name: string) => void};
}

interface IStubToolbar {
    classes: Set<string>;
    classList: {toggle: (name: string, force?: boolean) => boolean};
}

interface IStubContainer {
    children: IStubItem[];
    toolbar?: IStubToolbar;
    closest: (selector: string) => IStubToolbar | null;
    querySelector: (selector: string) => IStubItem | undefined;
    append: (item: IStubItem) => void;
}

const createContainer = (ids: string[] = [], withToolbar = false): IStubContainer => {
    const toolbarClasses = new Set<string>();
    const toolbar: IStubToolbar | undefined = withToolbar ? {
        classes: toolbarClasses,
        classList: {
            toggle: (name: string, force?: boolean) => {
                const active = force === undefined ? !toolbarClasses.has(name) : force;
                if (active) toolbarClasses.add(name);
                else toolbarClasses.delete(name);
                return active;
            },
        },
    } : undefined;
    const container: IStubContainer = {
        children: [],
        toolbar,
        closest: (selector: string) => selector === ".toolbar" ? (toolbar || null) : null,
        querySelector: (selector: string) => container.children.find(item => "#" + item.id === selector),
        append: (item: IStubItem) => {
            item.remove();
            item.parent = container;
            container.children.push(item);
        },
    };
    ids.forEach(id => {
        const classes = new Set<string>();
        const item: IStubItem = {id, parent: undefined, classes, classList: {add: (name: string) => classes.add(name)},
            remove: () => {
                if (item.parent) item.parent.children = item.parent.children.filter(child => child !== item);
                item.parent = undefined;
            }};
        container.append(item);
    });
    return container;
};

const loadPlacement = () => {
    const code = transpileModule(readFileSync("src/boot/windowControls.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const exports = {} as typeof import("./windowControls");
    runInNewContext(code, {exports, require: () => ({Constants: {}})});
    return exports;
};

test("window buttons follow the desktop layout on both sides of the title bar", () => {
    const {placeWindowButtons, normalizeWindowButtonLayout} = loadPlacement();
    const ids = ["minWindow", "maxWindow", "restoreWindow", "closeWindow"];
    const order = (container: IStubContainer) => container.children.map(item => item.id);

    const right = createContainer(ids, true);
    const left = createContainer();
    placeWindowButtons(right as unknown as HTMLElement, {left: ["close", "minimize", "maximize"], right: []},
        () => left as unknown as HTMLElement);
    assert.deepEqual(order(left), ["closeWindow", "minWindow", "maxWindow", "restoreWindow"]);
    const marked = (container: IStubContainer, name: string) => container.children.filter(item => item.classes.has(name)).map(item => item.id);
    assert.deepEqual(marked(left, "toolbar__item--kde-start"), ["closeWindow"]);
    assert.deepEqual(marked(left, "toolbar__item--kde-end"), []);
    assert.deepEqual(order(right), []);
    assert.equal(right.toolbar.classes.has("toolbar--no-right-controls"), true);

    // 布局中缺少的按钮被移除，左侧没有按钮时不创建左侧容器。
    const onlyRight = createContainer(ids, true);
    let created = 0;
    placeWindowButtons(onlyRight as unknown as HTMLElement, {left: [], right: ["maximize", "close"]}, () => {
        created++;
        return createContainer() as unknown as HTMLElement;
    });
    assert.equal(created, 0);
    assert.deepEqual(order(onlyRight), ["maxWindow", "restoreWindow", "closeWindow"]);
    assert.deepEqual(marked(onlyRight, "toolbar__item--kde-end"), ["closeWindow"]);
    assert.equal(onlyRight.toolbar.classes.has("toolbar--no-right-controls"), false);

    // 无左侧容器时左侧按钮按原顺序排在右侧按钮之前。
    const fallback = createContainer(ids, true);
    placeWindowButtons(fallback as unknown as HTMLElement, {left: ["close"], right: ["minimize", "maximize"]});
    assert.deepEqual(order(fallback), ["closeWindow", "minWindow", "maxWindow", "restoreWindow"]);
    // 最大化与还原成对标记，切换显示后外侧边距不变。
    assert.deepEqual(marked(fallback, "toolbar__item--kde-end"), ["maxWindow", "restoreWindow"]);
    assert.deepEqual(marked(fallback, "toolbar__item--kde-start"), []);
    assert.equal(fallback.toolbar.classes.has("toolbar--no-right-controls"), false);

    const fallbackLeftOnly = createContainer(ids, true);
    placeWindowButtons(fallbackLeftOnly as unknown as HTMLElement, {left: ["close"], right: []});
    assert.deepEqual(order(fallbackLeftOnly), ["closeWindow"]);
    assert.equal(fallbackLeftOnly.toolbar.classes.has("toolbar--no-right-controls"), false);

    // 左右均无窗口按钮时，工具栏仍恢复右侧留白。
    const empty = createContainer(ids, true);
    placeWindowButtons(empty as unknown as HTMLElement, {left: [], right: []}, () => createContainer() as unknown as HTMLElement);
    assert.deepEqual(order(empty), []);
    assert.equal(empty.toolbar.classes.has("toolbar--no-right-controls"), true);

    assert.equal(normalizeWindowButtonLayout(undefined), undefined);
    assert.equal(normalizeWindowButtonLayout({}), undefined);
    assert.equal(normalizeWindowButtonLayout({left: [], right: "close"}), undefined);
    assert.equal(normalizeWindowButtonLayout({left: ["unknown"], right: []}), undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeWindowButtonLayout({left: [], right: []}))), {left: [], right: []});
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeWindowButtonLayout({left: ["close", "close", "menu"], right: []}))),
        {left: ["close"], right: []});
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeWindowButtonLayout({left: ["close"], right: ["minimize", "close"]}))),
        {left: ["close"], right: ["minimize"]});
});

test("KDE buttons use inline Breeze glyphs instead of the default window control styles", () => {
    const {applyKdeWindowButtonStyle} = loadPlacement();
    const items = ["minWindow", "maxWindow", "restoreWindow", "closeWindow"].map(id => {
        const classes = new Set(["toolbar__item", id === "closeWindow" ? "toolbar__item--close" : "toolbar__item--win"]);
        return {id, innerHTML: "", classes, classList: {
            add: (...names: string[]) => names.forEach(name => classes.add(name)),
            remove: (...names: string[]) => names.forEach(name => classes.delete(name)),
        }};
    });
    const container = {querySelector: (selector: string) => items.find(item => "#" + item.id === selector)};
    applyKdeWindowButtonStyle(container as unknown as HTMLElement);
    items.forEach(item => {
        assert.equal(item.classes.has("toolbar__item--kde"), true);
        assert.equal(item.classes.has("toolbar__item--win") || item.classes.has("toolbar__item--close"), false);
        assert.match(item.innerHTML, /<circle class="toolbar__kde-bg"[^>]*><\/circle><path class="toolbar__kde-glyph" d="M[^"]+">/);
    });
    assert.equal(items[3].classes.has("toolbar__item--kde-close"), true);
    assert.equal(items[0].classes.has("toolbar__item--kde-close"), false);
});

test("the outermost KDE button is as far from the side edge as from the top edge", () => {
    const {getKdeEdgeSpacing} = loadPlacement();
    // 按钮直径 18px 且垂直居中，顶部间距为 (高度 - 18) / 2。
    assert.equal(getKdeEdgeSpacing(32), 7);
    assert.equal(getKdeEdgeSpacing(42), 12);
    assert.equal(getKdeEdgeSpacing(28), 5);
    assert.equal(getKdeEdgeSpacing(10), 0);
});
