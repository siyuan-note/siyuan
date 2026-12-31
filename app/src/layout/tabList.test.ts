import {readFileSync} from "node:fs";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {escapeHtml, escapeHtmlTextAndAttr} from "../util/escape";
import * as ts from "../testSupport/typescript.mjs";
const {loadMenuToggle} = require("../../tests/menu-toggle-fixture.cjs");

const source = ts.transpileModule(readFileSync(join(__dirname, "Wnd.ts"), "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText;

const fixture = (closeAction = false, iconSrc?: string) => {
    const document = {activeElement: undefined as any};
    class Element {
        classes = new Set<string>();
        classList = {
            add: (...names: string[]) => names.forEach(name => this.classes.add(name)),
            contains: (name: string) => this.classes.has(name),
        };
        isConnected = true;
        focus() { document.activeElement = this; }
        scrollIntoView() { /* 模拟菜单项滚动，不依赖浏览器布局。 */ }
    }
    const original = new Element();
    original.focus();
    const items: Array<{element: Element, options: any, click?: (event: any) => void}> = [];
    let menuName: string;
    let popupCount = 0;
    let switched: unknown;
    let closeResult: boolean | Promise<boolean> = false;
    const removedRows: number[] = [];
    const previews: unknown[] = [];
    const menuElement = Object.assign(new Element(), {
        getAttribute: () => menuName,
        setAttribute: (_name: string, value: string) => { menuName = value; },
        contains: (element: unknown) => items.some(item => item.element === element),
        querySelector: (selector: string) => items.find(item =>
            selector === ".b3-menu__item" || item.options.current)?.element,
    });
    menuElement.classes.add("fn__none");
    const menu = {
        data: undefined as Element,
        element: menuElement,
        removeCB: undefined as (() => void) | undefined,
        remove: () => {
            menu.data = undefined;
            menu.removeCB?.();
            menu.removeCB = undefined;
            items.length = 0;
            menuName = undefined;
            menuElement.classes.add("fn__none");
        },
        append: () => {},
        popup: () => {
            popupCount++;
            menuElement.classes.delete("fn__none");
        },
    };
    const header = (title: string, active: boolean) => ({
        getAttribute: () => title,
        querySelector: (selector: string) => selector === ".item__text" ? {textContent: title} :
            selector === ".item__icon" && iconSrc ? {firstElementChild: {tagName: "IMG", getAttribute: () => iconSrc}} : null,
        classList: {contains: () => active},
    });
    const headers = [header("first", false), header("second", true)];
    const anchor = {closest: (): null => null, setAttribute: () => {},
        getBoundingClientRect: () => ({left: 10, top: 20, width: 30, height: 40})};
    const exports: any = {};
    const dependencies: Record<string, object> = {
        "../menus/menuToggle": loadMenuToggle({window: {siyuan: {menus: {menu}}}}),
        "../constants": {Constants: {MENU_TAB_LIST: "tab-list"}},
        "../util/escape": {escapeHtml, escapeHtmlTextAndAttr},
        "../emoji/fileTreeIcon": {getFileTreeIconHTML: () => ""},
        "../protyle/util/hasClosest": {hasClosestByClassName: () => closeAction},
        "../util/setPosition": {setPosition() {}},
        "../protyle/header/documentTitlePreview": {copyDocumentTitlePreview: (source: unknown, target: unknown) => previews.push({source, target})},
        "../menus/Menu": {MenuItem: class {
            element = new Element();
            constructor(options: any) {
                const item = {element: this.element, options, click: undefined as ((event: any) => void) | undefined};
                items.push(item);
                const index = items.length - 1;
                options.bind({querySelector: () => this.element,
                    addEventListener: (_type: string, callback: typeof item.click) => { item.click = callback; },
                    get isConnected() { return !removedRows.includes(index); },
                    previousElementSibling: index > 0 ? {} : null,
                    nextElementSibling: index === 0 ? {} : null,
                    remove: () => removedRows.push(index)});
            }
        }},
    };
    runInNewContext(source, {
        exports, document, HTMLElement: Element,
        window: {siyuan: {menus: {menu}}},
        require: (name: string) => dependencies[name] || {},
    });
    const wnd = Object.create(exports.Wnd.prototype);
    wnd.headersElement = {children: headers, parentElement: {querySelector: () => anchor}};
    wnd.switchTab = (tab: unknown) => { switched = tab; new Element().focus(); };
    wnd.showHeading = () => {};
    wnd.removeTab = () => closeResult;
    return {wnd, menu, items, original, document, headers, anchor, previews,
        removedRows, setCloseResult: (value: boolean | Promise<boolean>) => { closeResult = value; },
        popupCount: () => popupCount, switched: () => switched};
};

describe("tab switcher keyboard entry", () => {
    it("preserves document icon addresses in a single image attribute", () => {
        const f = fixture(false, 'assets/a&b"<1>.png');
        f.wnd.renderTabList(f.anchor);
        assert.equal(f.items[0].options.iconHTML, '<img src="assets/a&amp;b&quot;&lt;1&gt;.png" class="b3-menu__icon">');
    });

    it("opens the current pane in header order and focuses its selected tab", () => {
        const f = fixture();
        f.wnd.renderTabList(undefined, true);
        assert.deepEqual(f.items.map(item => item.options.label), ["first", "second"]);
        assert.equal(f.document.activeElement, f.items[1].element);
        assert.equal(f.previews.length, 2, "each menu label can reuse its corresponding tab preview");
        assert.equal(f.items[1].element.classList.contains("b3-menu__item--current"), true);
        f.menu.remove();
        assert.equal(f.document.activeElement, f.original);
    });

    it("keeps a shortcut-opened menu visible without reopening it", () => {
        const f = fixture();
        f.wnd.renderTabList(undefined, true);
        const selected = f.items[1].element;
        f.wnd.renderTabList(undefined, true);
        assert.equal(f.popupCount(), 1);
        assert.equal(f.menu.element.classList.contains("fn__none"), false);
        assert.equal(f.document.activeElement, selected);
    });

    it("closes an open menu when its mouse anchor is toggled", () => {
        const f = fixture();
        f.wnd.renderTabList(undefined, true);
        f.wnd.renderTabList(f.anchor);
        assert.equal(f.popupCount(), 1);
        assert.equal(f.menu.element.classList.contains("fn__none"), true);
        assert.equal(f.document.activeElement, f.original);
    });

    it("does not restore the old editor after switching tabs", () => {
        const f = fixture();
        f.wnd.renderTabList(undefined, true);
        f.items[0].click({target: {}, preventDefault: () => {}, stopPropagation: () => {}});
        assert.equal(f.switched(), f.headers[0]);
        assert.notEqual(f.document.activeElement, f.original);
    });

    it("preserves mouse focus and ignores empty panes or missing anchors", () => {
        const f = fixture();
        f.wnd.renderTabList(f.anchor);
        assert.equal(f.document.activeElement, f.original);
        f.menu.remove();
        f.headers.length = 0;
        f.wnd.renderTabList(undefined, true);
        assert.equal(f.popupCount(), 1);
        f.wnd.headersElement.parentElement.querySelector = (): null => null;
        f.wnd.renderTabList(undefined, true);
        assert.equal(f.popupCount(), 1);
    });
});

describe("tab switcher close acknowledgement", () => {
    const click = (f: ReturnType<typeof fixture>) =>
        f.items[0].click({target: {}, preventDefault() {}, stopPropagation() {}});

    it("keeps a row when upload blocks closing and removes it after synchronous success", () => {
        const f = fixture(true);
        f.wnd.renderTabList(f.anchor);
        click(f);
        assert.deepEqual(f.removedRows, []);
        f.setCloseResult(true);
        click(f);
        assert.deepEqual(f.removedRows, [0]);
    });

    for (const success of [true, false]) {
        it(`waits for persistence and handles asynchronous ${success ? "success" : "failure"}`, async () => {
            const f = fixture(true);
            let finish: (value: boolean) => void;
            f.setCloseResult(new Promise(resolve => { finish = resolve; }));
            f.wnd.renderTabList(f.anchor);
            click(f);
            assert.deepEqual(f.removedRows, []);
            finish(success);
            await new Promise<void>(resolve => setImmediate(resolve));
            assert.deepEqual(f.removedRows, success ? [0] : []);
        });
    }

    it("ignores late success after the menu is replaced", async () => {
        const f = fixture(true);
        let finish: (value: boolean) => void;
        f.setCloseResult(new Promise(resolve => { finish = resolve; }));
        f.wnd.renderTabList(f.anchor);
        click(f);
        f.menu.remove();
        f.wnd.renderTabList(f.anchor);
        finish(true);
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.deepEqual(f.removedRows, []);
        assert.equal(f.items.length, 2);
    });

    it("repeated clicks on a pending close remove the row only once", async () => {
        const f = fixture(true);
        let finish: (value: boolean) => void;
        f.setCloseResult(new Promise(resolve => { finish = resolve; }));
        f.wnd.renderTabList(f.anchor);
        click(f);
        click(f);
        finish(true);
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.deepEqual(f.removedRows, [0]);
        assert.equal(f.menu.element.classList.contains("fn__none"), false);
    });
});
