import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
const compile = (text: string) => transpileModule(text, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;

test("session outline opens one foreground source editor and refreshes on return without ending the session", () => {
    const start = source.indexOf("let outlineSourceOpen = false;");
    const end = source.indexOf("releaseOpening();", start);
    let navigate: (id: string) => void;
    let close: () => void;
    const opened: unknown[][] = [];
    let refreshes = 0;
    let editing = false;
    const context = {
        app: {}, dialog: {element: {isConnected: true, dataset: {dialogClosing: "false"}}},
        sessionFinished: false, requestPending: false, renderPending: false,
        inlineEditing: () => editing,
        mobile: false,
        bindWorkspaceReviewOutline: (_app: unknown, _surface: unknown, _mobile: boolean, callback: (id: string) => void) => { navigate = callback; },
        openFlashcardV2SourceEditor: (_app: unknown, id: string, callback: () => void, locate: boolean) => {
            opened.push([id, locate]); close = callback;
        },
        refreshCurrent: () => { refreshes++; },
    };
    runInNewContext(compile(source.slice(start, end)), context);
    editing = true;
    navigate("editing");
    assert.equal(opened.length, 0);
    editing = false;
    navigate("heading"); navigate("heading");
    assert.deepEqual(opened, [["heading", true]]);
    close();
    assert.equal(refreshes, 1);
    navigate("second");
    assert.equal(opened.length, 2);
    close();
    for (const key of ["sessionFinished", "requestPending", "renderPending"] as const) {
        context[key] = true;
        navigate("blocked");
        assert.equal(opened.length, 2);
        context[key] = false;
    }
    for (const closing of [false, true]) {
        navigate("returning");
        const before: number = refreshes;
        context.dialog.element.isConnected = closing;
        context.dialog.element.dataset.dialogClosing = String(closing);
        close();
        assert.equal(refreshes, before);
        const count: number = opened.length;
        navigate("closed");
        assert.equal(opened.length, count);
        context.dialog.element.isConnected = true;
        context.dialog.element.dataset.dialogClosing = "false";
    }
});

test("source editor opens distinct blocks in card order, saves them on close and scrolls only for outline navigation", async () => {
    const start = source.indexOf("export const openFlashcardV2SourceEditor =");
    const end = source.indexOf("export const openFlashcardV2ReviewSession", start);
    const script = compile(source.slice(start, end).replace("export const", "const") + "\nopenFlashcardV2SourceEditor;");
    let dialogOptions: {content: string, beforeClose: () => boolean, destroyCallback: () => void};
    let protyleOptions: {blockId: string, action: string[]};
    let destroyed = 0;
    let returned = 0;
    const mounted: string[] = [];
    const flushed: string[] = [];
    let failSave = false;
    const open = runInNewContext(script, {
        window: {siyuan: {languages: {edit: "Edit", contentBlock: "Block", flashcardCardSource: "Source", flashcardManagementAnswer: "Answer"}}},
        isMobile: () => false,
        escapeHtml: (value: string) => value.replaceAll("<", "&lt;"), registerEditorSave: () => ({dispose() {}}), showMessage() {},
        bindFlashcardV2EditorSaveKey: () => () => {},
        flushSecondaryEditorSave: async (editor: {id: string}) => {
            if (failSave) { throw new Error("save failed"); }
            flushed.push(editor.id);
        },
        Constants: {CB_GET_ALL: "all", CB_GET_FOCUS: "focus", CB_GET_SCROLL: "scroll"},
        Dialog: class {
            element = {dataset: {}, querySelectorAll: () => Array.from(dialogOptions.content.matchAll(/card__v2-source-editor-body/g), () => ({}))};
            constructor(options: typeof dialogOptions) { dialogOptions = options; }
            destroy() { if (dialogOptions.beforeClose()) { dialogOptions.destroyCallback(); } }
        },
        Protyle: class {
            id: string;
            constructor(_app: unknown, _element: unknown, options: typeof protyleOptions) {
                protyleOptions = options;
                this.id = options.blockId;
                mounted.push(this.id);
            }
            isUploading() { return false; }
            resize() {}
            destroy() { destroyed++; }
        },
    }) as typeof import("./flashcardV2Session").openFlashcardV2SourceEditor;
    open(null, "ordinary", () => { returned++; });
    assert.deepEqual(Array.from(protyleOptions.action), ["all"]);
    dialogOptions.destroyCallback();
    open(null, "heading", () => { returned++; }, true);
    assert.equal(protyleOptions.blockId, "heading");
    assert.deepEqual(Array.from(protyleOptions.action), ["all", "focus", "scroll"]);
    dialogOptions.destroyCallback();
    assert.equal(destroyed, 2);
    assert.equal(returned, 2);
    const ref = (id: string, sort: number) => ({entityType: "block" as const, entityID: id, role: "back", sort});
    open(null, "q", () => { returned++; }, false, {references: [ref("a", 2), ref("q", 1), ref("a", 3)]});
    assert.match(dialogOptions.content, />Answer 2</);
    assert.deepEqual(mounted.slice(2), ["q", "a"]);
    failSave = true;
    dialogOptions.beforeClose();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(destroyed, 2);
    failSave = false;
    dialogOptions.beforeClose();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(flushed, ["q", "a"]);
    assert.equal(returned, 3);
    assert.equal(destroyed, 4);

    open(null, "note", () => {}, false, {
        references: [
            {...ref("note", 0), role: "container"},
            {...ref("word", 1), role: "field", fieldID: "f1"},
            {...ref("missing", 2), role: "field", fieldID: "f2"},
        ],
        schema: {fields: [{id: "f1", name: "Word <audio>"}]},
    });
    assert.deepEqual(mounted.slice(-3), ["note", "word", "missing"]);
    assert.match(dialogOptions.content, />Source<.*>Word &lt;audio><.*>Block 3</);
    assert.doesNotMatch(dialogOptions.content, /undefined/);
});
