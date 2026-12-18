import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {transpileModule, ScriptTarget} from "../../testSupport/typescript.mjs";

test("restoring a layout with an empty right dock registers the agent panel", () => {
    const source = readFileSync(join(__dirname, "../util.ts"), "utf8");
    const start = source.indexOf("const DOCK_KEYS =");
    const end = source.indexOf("const removedTabs", start);
    const compiled = transpileModule(source.slice(start, end), {
        compilerOptions: {target: ScriptTarget.ES2020},
    }).outputText;
    const agent = {type: "agentChat", hotkeyLangId: "agentChat"};
    const layout = {layout: {children: [{children: [{}, {}, {}]}]}, rightDock: undefined as Dock | undefined};
    class Dock {
        constructor(readonly options: {data: Config.IUILayoutDock}) {
        }
    }
    const restore = new Function("Constants", "window", "isDisabledFeature", "Dock", "adjustDockPadding",
        "applyDockEntryVisibility", compiled + "return JSONToDock;")(
        {SIYUAN_EMPTY_LAYOUT: {right: {data: [[agent]]}}},
        {siyuan: {layout, languages: {agentChat: "Agent"}}},
        () => false, Dock, () => {}, () => {});
    const right: Config.IUILayoutDock = {pin: false, data: []};
    const savedLayout = {
        left: {data: [[{type: "graph"}]]},
        right,
        bottom: {data: [[{type: "backlink"}]]},
    };
    restore(savedLayout);
    assert.deepEqual(layout.rightDock?.options.data, {pin: false, data: [[{...agent, title: "Agent"}]]});
    assert.deepEqual(savedLayout.left.data, [[{type: "graph"}]]);
    assert.deepEqual(savedLayout.bottom.data, [[{type: "backlink"}]]);
});

test("publishing removes unavailable docks without skipping adjacent titles", () => {
    const source = readFileSync(join(__dirname, "../util.ts"), "utf8");
    const start = source.indexOf("const initInternalDock =");
    const end = source.indexOf("const JSONToDock =", start);
    const compiled = transpileModule(source.slice(start, end), {
        compilerOptions: {target: ScriptTarget.ES2020},
    }).outputText;
    const languages = {graphView: "Graph View", globalGraph: "Global Graph", bookmark: "Bookmarks"};
    for (const isPublish of [true, false]) {
        const init = new Function("window", "isDisabledFeature", compiled + "return initInternalDock;")(
            {siyuan: {isPublish, languages}}, () => !isPublish);
        const docks = [
            {type: "agentChat", hotkeyLangId: "agentChat"},
            ...(isPublish ? [{type: "inbox", hotkeyLangId: "inbox"}] : []),
            {type: "graph", hotkeyLangId: "graphView"},
            {type: "globalGraph", hotkeyLangId: "globalGraph"},
            {type: "bookmark", hotkeyLangId: "bookmark"},
        ];
        init(docks);
        assert.deepEqual(docks.map(item => item.type), ["graph", "globalGraph", "bookmark"]);
        assert.deepEqual(docks.map(item => (item as {title?: string}).title), Object.values(languages));
    }
});
