import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {browserSources, runBrowserCase} from "../datePicker/test/browser";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import type {AgentQuote} from "../layout/dock/agent/agentQuote";

const {parse} = require("ifdef-loader/preprocessor");

test("the desktop code menu quotes just the selected source, with the same offsets on mobile", async () => {
    const compile = (file: string, mobile = false) => transpileModule(parse(readFileSync(file, "utf8"), {MOBILE: mobile, BROWSER: false}, false, true), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
    }).outputText;
    const result = await runBrowserCase(async modules => {
        document.body.innerHTML = '<main><div class="code-block" data-type="NodeCodeBlock" data-node-id="code">' +
            '<div class="hljs"><div contenteditable="false">1 2 3</div><div contenteditable="true">before\n' +
            '<span class="hljs-keyword">    if</span> (a &lt; b) {\n\trun();\n}\nafter</div></div></div><p>next</p></main>';
        const root = document.querySelector("main");
        const block = root.firstElementChild;
        const code = block.firstElementChild.lastElementChild;
        const range = document.createRange();
        range.setStart(code.querySelector("span").firstChild, 0);
        range.setEnd(code.lastChild, code.lastChild.textContent.indexOf("\nafter"));
        const items: IMenu[] = [];
        const quotes: AgentQuote[] = [];
        const chat = {insertBlockMentions() {}, insertQuote: (quote: AgentQuote) => quotes.push(quote)};
        const menu = {element: document.createElement("div"), remove: () => items.length = 0, append: (item: IMenu) => items.push(item)};
        const config = {readonly: false, keymap: {editor: {general: {copyPlainText: {}, copyRichText: {}}}}};
        window.siyuan = {menus: {menu}, config, languages: {agentQuote: "Quote"}} as unknown as typeof window.siyuan;
        const editor = {block: {rootID: "doc"}, wysiwyg: {element: root}, disabled: false};
        let encrypted = false;
        const deps = {
            Constants: {ZWSP: "\u200b"}, MenuItem: class {constructor(public element: IMenu) {}},
            isMobile: () => false, isEncryptedBox: () => encrypted, isDisabledFeature: () => false,
            hasClosestBlock: () => block, hasClosestByTag: (): null => null, hasClosestByClassName: (): null => null,
            isInEmbedBlock: () => false, isHiddenTabContent: () => false, getTableCellRichContext: (): null => null,
            emitOpenMenu: (): IMenu[] => [], getDockByType: () => ({data: {agentChat: chat}, isFloating: () => false, toggleModel() {}}),
            openMobileAgent: () => chat,
        };
        const load = (source: string) => new Function("exports", "require", source + ";return exports;")({}, () => deps);
        for (const name of ["block", "offsets", "selection"]) Object.assign(deps, load(modules[name]));
        const desktop = load(modules.desktop);
        let restored = "";
        Object.assign(deps, desktop, {
            getEditorRange: () => range,
            openFileById: ({afterOpen}: {afterOpen: (model: unknown) => void}) => afterOpen({editor: {protyle: editor}}),
            focusByRange: (selection: Range) => restored = selection.toString(),
        });
        const {contentMenu} = load(modules.menu);
        const open = () => {
            contentMenu(editor, block);
            return items.find(item => item.id === "agentQuote");
        };
        const mobile = load(modules.mobile);
        const action = open();
        const original = range.cloneRange();
        range.collapse(true);
        await action.click(menu.element, new MouseEvent("click"));
        await mobile.quoteEditorSelection(editor, original);
        await desktop.openQuotedSelection({}, quotes[0]);
        const hidden = [!open()];
        range.setEnd(original.endContainer, original.endOffset);
        encrypted = true;
        hidden.push(!open());
        encrypted = false;
        config.readonly = true;
        hidden.push(!open());
        config.readonly = false;
        range.setEnd(root.lastElementChild.firstChild, 1);
        hidden.push(!open());
        return JSON.stringify({quotes, hidden, restored});
    }, {
        ...browserSources({block: "src/protyle/wysiwyg/getBlock.ts", offsets: "src/protyle/util/selectionOffsets.ts",
            selection: "src/protyle/util/selection.ts"}),
        menu: compile("src/menus/protyle.ts"),
        desktop: compile("src/ai/editorAgent.ts"),
        mobile: compile("src/ai/editorAgent.ts", true),
    }, "", {show: false});
    const text = "    if (a < b) {\n\trun();\n}";
    const expected = {text, source: {kind: "selection", id: "code", endID: "code", start: 7, end: 7 + text.length}};
    assert.deepEqual(JSON.parse(result), {quotes: [expected, expected], hidden: [true, true, true, true], restored: text});
});

test("editor quotes reveal a floating agent once and report hidden insertions or failed attempts", async () => {
    const methods = {} as typeof import("./editorAgent");
    const events: unknown[] = [];
    let active = true;
    let panelVisible = true;
    let canInsert = true;
    let dockAvailable = true;
    let count = 0;
    const dock = {
        data: {agentChat: {
            insertBlockMentions() {},
            async insertQuote(quote: AgentQuote, inBackground: boolean) {
                events.push([quote.text, inBackground]);
                if (quote.text === "formatted") events.push(quote.markdown);
                if (canInsert) return ++count;
            },
        }},
        isFloating: () => true,
        isPanelVisible: () => panelVisible,
        layout: {element: {style: {opacity: "0"}}},
        showDock() {
            events.push("reveal");
            this.layout.element.style.opacity = "1";
        },
        toggleModel() {
            active = true;
            panelVisible = true;
            this.showDock();
        },
    };
    const source = parse(readFileSync("src/ai/editorAgent.ts", "utf8"), {MOBILE: false}, false, true);
    runInNewContext(transpileModule(source, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
    }).outputText, {
        exports: methods,
        document: {querySelector: () => active},
        window: {siyuan: {config: {}, languages: {agentQuoteAdded: "Quotes: ${count}",
            agentQuoteReadFailed: "Could not read the selection", agentQuoteInsertFailed: "Could not insert into the composer"}}},
        require: (name: string) => ({
            "../layout/tabUtil": {getDockByType: () => dockAvailable ? dock : undefined},
            "../dialog/message": {showMessage: (message: string) => events.push(message)},
            "../protyle/util/compatibility": {isDisabledFeature: () => false},
            "../util/pathName": {isEncryptedBox: () => false},
            "./selectionMarkdown": {rangeMarkdown: (_lute: unknown, range: Range) =>
                range.toString() === "formatted" ? "~~formatted~~" : range.toString()},
            "../protyle/util/selection": {getBlockRanges: (_element: unknown, range: Range) => [{
                range, blockElement: {dataset: {nodeId: "source"}},
                editableElement: {matches: () => false}, start: 0, end: range.toString().length,
            }]},
        })[name] || {},
    });
    const editor = {app: {}, block: {rootID: "source"}, wysiwyg: {element: {}}} as IProtyle;
    const quote = (text: string, target = editor) =>
        methods.quoteEditorSelection(target, {toString: () => text} as Range);

    await quote("first");
    await quote("visible");
    await quote("formatted");
    dock.layout.element.style.opacity = "0";
    await quote("hover-hidden");
    active = false;
    panelVisible = false;
    await quote("closed");
    await quote("first in another editor", {...editor});
    canInsert = false;
    await quote("insertion failed");
    dockAvailable = false;
    await quote("dock unavailable");
    await methods.quoteEditorSelection(editor, {collapsed: true} as Range);
    assert.deepEqual(events, [
        "reveal", ["first", false], ["visible", false], ["formatted", false], "~~formatted~~",
        ["hover-hidden", true], "Quotes: 4", ["closed", true], "Quotes: 5",
        "reveal", ["first in another editor", false],
        ["insertion failed", false], "Could not insert into the composer", "Could not read the selection",
    ]);
});
