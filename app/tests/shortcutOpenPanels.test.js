const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const ts = require("typescript");
const {parse} = require("ifdef-loader/preprocessor");
const {loadMenuToggle} = require("./menu-toggle-fixture.cjs");

const sourceFile = file => ts.createSourceFile(file, readFileSync(path.join(__dirname, "../src", file), "utf8"),
    ts.ScriptTarget.Latest, true);
const find = (source, predicate) => {
    let result;
    const visit = node => {
        if (!result && predicate(node)) {
            result = node;
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    assert.ok(result);
    return result;
};
const arrow = (source, name) => find(source, node => ts.isVariableDeclaration(node) &&
    node.name.getText(source) === name).initializer;
const evaluate = (text, scope) => {
    const exports = {};
    runInNewContext(ts.transpileModule(text, {compilerOptions: {module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022}}).outputText, {exports, ...scope});
    return exports;
};
// 运行入口的实际重复打开分支，在首次打开的渲染和请求之前终止。
const prefix = (source, fn, marker, scope) => {
    const end = fn.body.statements.findIndex(node => node.getText(source).startsWith(marker));
    assert.ok(end >= 0);
    return evaluate(`exports.subject = async function(${fn.parameters.map(node => node.getText(source)).join(",")}) {
        ${fn.body.statements.slice(0, end).map(node => node.getText(source)).join("\n")}
        throw new Error("An existing panel must not be rendered again");
    };`, scope).subject;
};
const hiddenElement = (hidden = true) => ({classList: {contains: () => hidden}});
const ownedPrefix = (source, fn, scope) => {
    const build = find(fn, node => ts.isPropertyAssignment(node) && node.name.getText(source) === "build").initializer.body;
    const body = fn.body.getText(source);
    const start = build.getStart(source) - fn.body.getStart(source);
    const end = build.end - fn.body.getStart(source);
    const guarded = body.slice(0, start) + '{throw new Error("An existing panel must not be rendered again");}' + body.slice(end);
    return evaluate(`exports.subject = async function(${fn.parameters.map(node => node.getText(source)).join(",")}) ${guarded}`,
        {...scope, ...loadMenuToggle(scope)}).subject;
};

for (const [file, name, marker, args] of [
    ["business/openRecentDocs.ts", "openRecentDocs", "const sortBy", openOnly => [openOnly]],
    ["history/history.ts", "openHistory", "const localHistory", openOnly => [{}, "doc", openOnly]],
    ["card/openCard.ts", "openCardByData", "let lastRange", openOnly => [{}, {}, "doc", "id", "title", openOnly]],
]) {
    test(`${name} retains the open panel for shortcuts and toggles for mouse entry`, async () => {
        let closes = 0;
        const element = {...hiddenElement(false), getAttribute: () => "panel", querySelector: () => ({})};
        const item = {element, destroy: () => closes++};
        const window = {siyuan: {config: {}, dialogs: [item], menus: {menu: {element, remove: () => closes++}}}};
        const source = sourceFile(file);
        const subject = prefix(source, arrow(source, name), marker, {window,
            Constants: {DIALOG_RECENTDOCS: "panel", DIALOG_OPENCARD: "panel"},
            hideElements: () => closes++});
        await subject(...args(true));
        assert.equal(closes, 0);
        await subject(...args(false));
        assert.equal(closes, 1);
    });
}

test("mainMenu retains the open panel for shortcuts and toggles for its mouse anchor", async () => {
    let closes = 0;
    const anchor = {closest: () => null, setAttribute() {}};
    const window = {siyuan: {menus: {menu: {data: anchor,
        element: {...hiddenElement(false), getAttribute: () => "panel"}, remove: () => closes++}}}};
    const source = sourceFile("menus/mainMenu.ts");
    const subject = ownedPrefix(source, arrow(source, "mainMenu"), {window, Constants: {MENU_BAR_MAIN_MENU: "panel"}});
    await subject({}, {}, true, anchor);
    assert.equal(closes, 0);
    await subject({}, {}, false, anchor);
    assert.equal(closes, 1);
});

test("tab list and inline appearance retain their existing shortcut panel", async () => {
    let closes = 0;
    const source = sourceFile("layout/Wnd.ts");
    const method = find(source, node => ts.isMethodDeclaration(node) && node.name.getText(source) === "renderTabList");
    const anchor = {closest: () => null, setAttribute() {}};
    const subject = ownedPrefix(source, method, {
        window: {siyuan: {menus: {menu: {data: anchor, element: {...hiddenElement(false), getAttribute: () => "tabs"},
            remove: () => closes++}}}}, Constants: {MENU_TAB_LIST: "tabs"},
    });
    const wnd = {headersElement: {children: [{}]}};
    await subject.call(wnd, anchor, true);
    assert.equal(closes, 0);
    await subject.call(wnd, anchor, false);
    assert.equal(closes, 1);
    const font = sourceFile("protyle/toolbar/Font.ts");
    const binding = find(font, node => ts.isCallExpression(node) &&
        node.expression.getText(font) === "this.element.addEventListener" && node.arguments[0]?.text === "click");
    const subElement = {dataset: {subElementSource: "selection"}, classList: {contains: () => false, add() {}}};
    const click = prefix(font, binding.arguments[1], "closeSubElement(protyle.toolbar);", {
        protyle: {toolbar: {subElement}}, SELECTION_TOOLBAR_SUB_ELEMENT_SOURCE: "selection", CustomEvent,
        closeSubElement: () => closes++, focusByRange() {},
    });
    await click(new CustomEvent("click", {detail: {openOnly: true}}));
    assert.equal(closes, 1);
    await click(new Event("click"));
    assert.equal(closes, 2);
});

test("native shortcut sources open panels without toggling while menu commands retain their behavior", async () => {
    const source = sourceFile("command/nativeRuntime.ts");
    const calls = [];
    const subject = prefix(source, arrow(source, "executeLegacyNativeCommand"), "const isFileFocus", {
        DATABASE_ROW_COMMANDS: ["previousDatabaseRow", "nextDatabaseRow"],
        globalCommand: (...args) => {calls.push(args); return true;},
    });
    for (const commandSource of ["shortcut", "editorShortcut", "fileTreeShortcut", "dockShortcut", "globalShortcut", "keymap", "menu", "api", "commandPanel"]) {
        await subject("recentDocs", {app: {}, source: commandSource});
        assert.equal(calls.at(-1)[3], !["menu", "api", "commandPanel"].includes(commandSource));
    }
    const dispatches = [];
    const handlers = Object.fromEntries(["mainMenu", "openRecentDocs", "openHistory", "openCard", "resumePreviousFlashcardReview"]
        .map(name => [name, (...args) => dispatches.push({name, args})]));
    const compiled = parse(sourceFile("boot/globalEvent/command/global.ts").text,
        {MOBILE: false, BROWSER: true}, false, true);
    const {globalCommand} = evaluate(compiled, {require: () => new Proxy(handlers, {get: (target, key) =>
        key === "Constants" ? {MENU_BAR_MAIN_MENU: "barMainMenu"} : target[key] || (() => false)}),
    document: {getElementById: id => {
        assert.equal(id, "barMainMenu");
        return {getBoundingClientRect: () => ({})};
    }}});
    const app = {};
    assert.equal(globalCommand("flashcardResumePreviousReview", app), true);
    assert.deepEqual(dispatches.pop(), {name: "resumePreviousFlashcardReview", args: [app]});
    for (const command of ["mainMenu", "recentDocs", "dataHistory", "riffCard"]) {
        assert.equal(globalCommand(command, {}, undefined, true), true);
        const call = dispatches.at(-1);
        assert.equal(call.name === "mainMenu" ? call.args[2] : call.args.at(-1), true);
    }
});

test("Global recent and flashcard shortcuts keep their existing dialogs open", async () => {
    const keymap = evaluate(sourceFile("util/keymapBindings.ts").text, {});
    const shortcut = evaluate(sourceFile("util/shortcut.ts").text, {require: () => keymap});
    const Constants = {DIALOG_RECENTDOCS: "recent", DIALOG_OPENCARD: "card", KEYCODELIST: {69: "E", 48: "0"}};
    const {matchHotKey} = evaluate(sourceFile("protyle/util/hotKey.ts").text, {
        require: name => name.endsWith("shortcut") ? shortcut : name.endsWith("keymapBindings") ? keymap : name.endsWith("constants") ? {Constants} : {
            isMac: () => false, isInIOS: () => false, isNotCtrl: event => !event.ctrlKey && !event.metaKey,
            isOnlyMeta: event => event.ctrlKey && !event.metaKey,
        },
    });
    const source = sourceFile("boot/globalEvent/keydown.ts");
    const resumeBranch = find(source, node => ts.isIfStatement(node) &&
        node.expression.getText(source).includes("keymap.general.flashcardResumePreviousReview, event"));
    const resume = {custom: "⌥⇧0"};
    let resumed = 0;
    const press = evaluate(`exports.subject = function(event, isTabWindow) {${resumeBranch.getText(source)}};`, {
        app: {}, window: {siyuan: {config: {keymap: {general: {flashcardResumePreviousReview: resume}}}}},
        matchHotKey, resumePreviousFlashcardReview: () => resumed++,
    }).subject;
    for (const [repeat, detached] of [[false, false], [true, false], [false, true]]) {
        const event = {key: "0", keyCode: 48, ctrlKey: false, metaKey: false, altKey: true, shiftKey: true,
            repeat, defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}};
        press(event, detached);
        assert.equal(event.defaultPrevented, !detached);
        assert.equal(resumed, 1);
    }
    const spacedRepetition = find(source, node => ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(decl => decl.name.getText(source) === "spacedRepetition"));
    const findShortcutBranch = command => find(source, node => ts.isIfStatement(node) &&
        node.expression.getText(source).includes(`keymap.general.${command}, event`));
    for (const [command, key, eventFlags, dialogKey, isV2] of [
        ["recentDocs", "⌘E", {key: "e", keyCode: 69, ctrlKey: true}, "recent", false],
        ["riffCard", "⌥0", {key: "0", keyCode: 48, altKey: true}, "card", false],
        ["riffCard", "⌥0", {key: "0", keyCode: 48, altKey: true}, "card", true],
        ["flashcardReviewAll", "⌥⇧0", {key: "0", keyCode: 48, altKey: true, shiftKey: true}, "card", false],
        ["flashcardReviewAll", "⌥⇧0", {key: "0", keyCode: 48, altKey: true, shiftKey: true}, "card", true],
    ]) {
        const branch = command === "recentDocs" ? findShortcutBranch(command).getText(source) :
            `${spacedRepetition.getText(source)}${findShortcutBranch("flashcardReviewAll").getText(source)}`;
        let closes = 0;
        let blurs = 0;
        const pending = [];
        const window = {siyuan: {config: {keymap: {general: {
            riffCard: {custom: ""}, flashcardReviewAll: {custom: ""}, [command]: {custom: key},
        }}},
            dialogs: [{element: {getAttribute: name => name === "data-key" ? dialogKey : null,
                hasAttribute: name => isV2 && name === "data-flashcard-v2-review"},
                destroy: () => closes++}]}};
        const recentSource = sourceFile("business/openRecentDocs.ts");
        const recent = prefix(recentSource, arrow(recentSource, "openRecentDocs"), "const sortBy", {
            window, Constants, hideElements: () => closes++,
        });
        const cardSource = sourceFile("card/openCard.ts");
        const {openCard, openAllFlashcards} = evaluate(`
            const hasOpenFlashcardDialog = ${arrow(cardSource, "hasOpenFlashcardDialog").getText(cardSource)};
            const openWorkspaceReview = ${arrow(cardSource, "openWorkspaceReview").getText(cardSource)};
            exports.openCard = ${arrow(cardSource, "openCard").getText(cardSource)};
            exports.openAllFlashcards = ${arrow(cardSource, "openAllFlashcards").getText(cardSource)};`, {
            window, Constants, fetchPost: () => assert.fail("An existing flashcard review must not start another request"),
        });
        let openedBy;
        const handler = evaluate(`exports.subject = function(event) {${branch}};`, {
            app: {}, window, Constants, isTabWindow: false, matchHotKey,
            document: {activeElement: {blur: () => blurs++}},
            openCard: (...args) => {openedBy = "riffCard"; openCard(...args);},
            openAllFlashcards: (...args) => {openedBy = "flashcardReviewAll"; openAllFlashcards(...args);},
            openRecentDocs: (...args) => pending.push(recent(...args)),
        }).subject;
        for (const repeat of [false, true]) {
            openedBy = undefined;
            const event = {ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
                repeat, ...eventFlags, preventDefault() {this.defaultPrevented = true;}};
            handler(event);
            await Promise.all(pending);
            if (command !== "recentDocs") assert.equal(openedBy, command);
            assert.equal(event.defaultPrevented, true);
            assert.equal(closes, 0);
            assert.equal(blurs, 0);
            assert.equal(window.siyuan.dialogs.length, 1);
        }
        if (isV2) {
            window.siyuan.dialogs[0].element.getAttribute = () => null;
            if (command === "riffCard") openCard({}, false, true);
            else openAllFlashcards({}, true);
        }
    }
});
