import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const setup = () => {
    const panels: Array<{blockId: string, rootId: string, notebookId: string, app: object}> = [];
    const registered: object[] = [];
    const notebooks = [{id: "plain", closed: false, encrypted: false, unlocked: false},
        {id: "encrypted", closed: false, encrypted: true, unlocked: true}];
    const window = {siyuan: {notebooks, isPublish: false, menus: {menu: {remove() {}}}}};
    let closeGate: Promise<void>;
    class Dialog {
        element = {classList: {add() {}}, querySelector: () => ({}), setAttribute() {}, removeAttribute() {}};
        constructor(private options: {destroyCallback: () => void}) {}
        register() {}
        async close() {
            if (closeGate) await closeGate;
            this.options.destroyCallback();
        }
    }
    class Panel {
        editors: object[] = [];
        constructor(options: typeof panels[number]) { panels.push(options); }
        destroy() {}
    }
    const modules = {
        "./MobileEditorDialog": {getMobileEditorDialog: () => Dialog},
        "../../layout/dock/BacklinkContent": {BacklinkContent: Panel},
        "./keyboardToolbar": {activeBlur() {}},
        "./backlinkPanels": {registerMobileBacklinkPanel: (panel: object) => {
            registered.push(panel);
            return () => registered.splice(registered.indexOf(panel), 1);
        }},
        "./secondaryEditors": {clearActiveMobileSecondaryEditor() {}, flushMobileSecondaryEditor: async () => {}},
        "./bindBottomSheetDialog": {bindBottomSheetDialog: () => () => {}},
    };
    const api = {} as typeof import("./openBacklinks");
    runInNewContext(transpileModule(readFileSync("src/mobile/util/openBacklinks.ts", "utf8"), {
        compilerOptions: {target: ScriptTarget.ES2022, module: ModuleKind.CommonJS},
    }).outputText, {window, console, exports: api, require: (name: keyof typeof modules) => modules[name]});
    return {api, panels, registered, notebooks, window, gate: (promise: Promise<void>) => { closeGate = promise; }};
};

test("document tree opens the requested document with no active editor", async () => {
    const state = setup();
    const app = {} as Parameters<typeof state.api.openMobileDocumentBacklinks>[0];
    await state.api.openMobileDocumentBacklinks(app, "tree-doc", "plain");
    assert.equal(state.panels.length, 1);
    assert.equal(state.panels[0].blockId, "tree-doc");
    assert.equal(state.panels[0].rootId, "tree-doc");
    assert.equal(state.panels[0].notebookId, "plain");
    assert.equal(state.panels[0].app, app);
    await state.api.openMobileDocumentBacklinks(app, "private-doc", "encrypted");
    assert.equal(state.panels[1].notebookId, "encrypted");
    assert.equal(state.registered.length, 1);
});

test("document tree waits for previous panel closure and rechecks encrypted notebook access", async () => {
    const state = setup();
    const app = {} as Parameters<typeof state.api.openMobileDocumentBacklinks>[0];
    await state.api.openMobileDocumentBacklinks(app, "first", "plain");
    let resume: () => void;
    state.gate(new Promise<void>(resolve => { resume = resolve; }));
    const opening = state.api.openMobileDocumentBacklinks(app, "private-doc", "encrypted");
    state.notebooks[1].unlocked = false;
    resume();
    await opening;
    assert.equal(state.panels.length, 1);
    assert.equal(state.registered.length, 0);
    state.window.siyuan.isPublish = true;
    await state.api.openMobileDocumentBacklinks(app, "unavailable", "plain");
    assert.equal(state.panels.length, 1);
});

test("existing block and tag backlink callers retain their target and availability checks", async () => {
    const state = setup();
    const app = {} as Parameters<typeof state.api.openMobileDocumentBacklinks>[0];
    const editor = {app, block: {rootID: "editor-doc"}, notebookId: "plain", element: {isConnected: true}} as unknown as IProtyle;
    await state.api.openMobileBacklinks(editor, "editor-block");
    assert.equal(state.panels[0].rootId, "editor-doc");
    assert.equal(state.panels[0].notebookId, "plain");
    await state.api.openMobileBacklinks(undefined, "tag:example", undefined, app);
    assert.equal(state.panels[1].rootId, "tag:example");
    assert.equal(state.panels[1].notebookId, "");
    await state.api.openMobileBacklinks(undefined, "editor-block", undefined, app);
    assert.equal(state.panels.length, 2);
});
