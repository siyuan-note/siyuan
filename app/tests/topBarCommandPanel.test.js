const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const ts = require("../src/testSupport/typescript.mts");

const transpile = file => ts.transpileModule(readFileSync(path.join(__dirname, "../src", file), "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;

const topBarSource = transpile("layout/topBar.ts");
const menuToggleSource = transpile("menus/menuToggle.ts");
const escapeSource = transpile("util/escape.ts");
const english = JSON.parse(readFileSync(path.join(__dirname, "../appearance/langs/en.json"), "utf8"));

const fixture = (flashcardHotkey = "Alt+0") => {
    let menuVisible = false;
    let dialogOpen = false;
    const opened = [];
    const mainMenuTargets = [];
    const flashcardActions = [];
    const menuItems = [];
    const menu = {
        data: undefined,
        element: {
            classList: {contains: name => name === "fn__none" && !menuVisible},
            setAttribute() {},
        },
        append: item => menuItems.push(item),
        remove() {
            menuVisible = false;
            menu.data = undefined;
        },
        popup() {
            menuVisible = true;
        },
        closeSheet() {
        },
    };
    // 桌面端命令面板是独立对话框：已打开时销毁，未打开时先清理共享菜单再创建。
    const commandPanel = () => {
        if (dialogOpen) {
            dialogOpen = false;
            return;
        }
        menu.remove();
        dialogOpen = true;
        opened.push(menu.data);
    };
    const listeners = {};
    const barSync = {addEventListener() {}, setAttribute() {}};
    const toolbar = {
        set innerHTML(value) {
            this.html = value;
        },
        get innerHTML() {
            return this.html || "";
        },
        addEventListener(type, handler) {
            listeners[type] = handler;
        },
        querySelector: selector => selector === "#barSync" ? barSync : null,
        classList: {contains: () => true},
    };
    const entries = new Map();
    const entry = id => {
        // 真实界面上同一个按钮在多次点击间是同一个元素，开关状态依赖这一身份。
        if (!entries.has(id)) {
            entries.set(id, {
                id,
                closest: selector => selector === "#" + id ? entries.get(id) : null,
                getBoundingClientRect: () => ({}),
                getAttribute: name => name === "data-hideids" && id === "barMore" ? "barRiffCard" :
                    toolbar.innerHTML.match(new RegExp(`id="${id}"[^>]+aria-label="([^"]*)"`))?.[1],
                querySelector: selector => selector === "use" ? {getAttribute: () => "#iconRiffCard"} : null,
                setAttribute() {},
                classList: {contains: () => false},
                parentElement: toolbar,
            });
        }
        return entries.get(id);
    };
    const document = {
        getElementById: id => id === "toolbar" ? toolbar : id === "barRiffCard" ? entry(id) : null,
        body: {classList: {add() {}, remove() {}, toggle() {}}},
        querySelector: () => null,
        addEventListener() {},
    };
    const window = {
        siyuan: {
            config: {
                readonly: false,
                sync: {stat: ""},
                appearance: {mode: 0, modeOS: 0, hideToolbar: false},
                keymap: {general: new Proxy({riffCard: {custom: flashcardHotkey}}, {get: (target, key) => target[key] || {custom: ""}})},
            },
            languages: new Proxy(english, {get: (target, key) => target[key] || ""}),
            storage: {},
            menus: {menu},
        },
        addEventListener() {},
        setTimeout: () => 0,
        clearTimeout() {},
    };
    const toggleExports = {};
    runInNewContext(menuToggleSource, {exports: toggleExports, window});
    const escapeExports = {};
    runInNewContext(escapeSource, {exports: escapeExports});
    const base = {
        ...toggleExports,
        ...escapeExports,
        commandPanel,
        Constants: {LOCAL_ZOOM: "local-zoom", SIZE_ZOOM: [], SIYUAN_TOPBAR_CONTEXT_MENU: "topbar",
            MENU_BAR_MAIN_MENU: "barMainMenu"},
        mainMenu: (_app, _rect, _openOnly, target) => mainMenuTargets.push(target.id),
        openCard: (_app, usePreferred) => flashcardActions.push(["review", usePreferred]),
        openFlashcardV2ToolbarMenu: (_app, target) => flashcardActions.push(["menu", target.id]),
        isInMobileApp: () => false,
        isBrowser: () => false,
        isWindow: () => false,
        updateHotkeyTip: value => value,
        getWorkspaceName: () => "SiYuan",
        ipcRenderer: {on() {}, send() {}},
        webFrame: {},
        MenuItem: class {
            constructor(options) {
                this.element = options;
            }
        },
    };
    // 顶栏还依赖大量与本用例无关的模块，未列出的导入统一降级为空实现。
    const dependency = () => new Proxy(base, {
        get: (target, key) => key in target ? target[key] : () => {},
    });
    const exports = {};
    runInNewContext(topBarSource, {
        exports,
        require: dependency,
        window,
        document,
        HTMLElement: Object,
        setTimeout: () => 0,
        clearTimeout() {},
        console,
    });
    exports.initBar({});
    return {
        menu,
        opened,
        markup: toolbar.innerHTML,
        mainMenuTargets,
        menuItems,
        flashcardActions,
        contextMenu: id => listeners.contextmenu({target: entry(id), preventDefault() {}, stopPropagation() {}}),
        click: id => listeners.click({target: entry(id), detail: 1, stopPropagation() {}}),
        closePanel: () => {
            dialogOpen = false;
        },
        isPanelOpen: () => dialogOpen,
    };
};

test("the desktop main menu button opens the menu with the shared identifier", () => {
    const f = fixture();
    assert.match(f.markup, /id="barMainMenu"/);
    f.click("barMainMenu");
    assert.deepEqual(f.mainMenuTargets, ["barMainMenu"]);
});

test("the flashcard button describes both clicks and keeps the short overflow label", () => {
    const f = fixture();
    assert.match(f.markup, /id="barRiffCard"[^>]+aria-label="Flashcards Alt\+0 \(Left-click to review or choose a deck\. Right-click to open the menu\)"/);
    assert.match(fixture("").markup, /id="barRiffCard"[^>]+aria-label="Flashcards \(Left-click/);
    f.click("barRiffCard");
    f.contextMenu("barRiffCard");
    assert.deepEqual(f.flashcardActions, [["review", true], ["menu", "barRiffCard"]]);
    f.click("barMore");
    assert.equal(f.menuItems[0].label, "Flashcard Alt+0");
});

test("the command panel button reopens after the panel is closed elsewhere", () => {
    const f = fixture();
    f.click("barCommand");
    assert.equal(f.opened.length, 1);
    assert.equal(f.isPanelOpen(), true);
    f.closePanel();
    f.click("barCommand");
    assert.equal(f.opened.length, 2);
    assert.equal(f.isPanelOpen(), true);
});

test("the command panel button closes the open panel without rebuilding it", () => {
    const f = fixture();
    f.click("barCommand");
    f.click("barCommand");
    assert.equal(f.opened.length, 1);
    assert.equal(f.isPanelOpen(), false);
    f.click("barCommand");
    assert.equal(f.opened.length, 2);
});
