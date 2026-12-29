import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {escapeHtml, escapeAttr} from "../util/escape";

const compile = (source: string) => transpileModule(source, {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;
const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const readiness = source.slice(source.indexOf("interface IFlashcardV2Readiness"), source.indexOf("const renderReviewSet ="));
const preview = source.slice(source.indexOf("export const openFlashcardV2AnkiPreview ="), source.indexOf("const statisticsItem ="));
const forms = readFileSync("src/card/flashcardV2Form.ts", "utf8");
const operation = forms.slice(forms.indexOf("export const createFlashcardV2Operation ="),
    forms.indexOf("export const reportFlashcardV2Field =")).replace("export const", "const");
const flush = async () => { for (let i = 0; i < 16; i++) { await Promise.resolve(); } };

const setup = async (previewData: unknown = {noteTypes: [], decks: [], unsupported: []},
    selection?: {folder: boolean, names: string[], mobile?: boolean}) => {
    let uuid = 0;
    const createFlashcardV2Operation = runInNewContext(compile(`${operation}\ncreateFlashcardV2Operation;`), {
        genUUID: () => `operation-${++uuid}`,
    });
    const helpers = {} as {createFlashcardV2AnkiImportState: typeof import("./flashcardV2AnkiImport").createFlashcardV2AnkiImportState};
    runInNewContext(compile(readFileSync("src/card/flashcardV2AnkiImport.ts", "utf8")), {
        exports: helpers, require: () => ({createFlashcardV2Operation}),
    });
    let fileChange: () => void;
    const files = selection ? selection.names.map(path => ({name: path.split("/").pop(), webkitRelativePath: path})) : [{name: "fixture.apkg"}];
    const rows = files.map(() => ({textContent: "", classList: {toggle() {}}}));
    const progress = {textContent: ""};
    const requests: Array<{url: string, data: Record<string, unknown>, signal?: AbortSignal, timeout?: number,
        success: (response: unknown) => void, failure?: (response: unknown) => void, settle: () => void}> = [];
    const confirmations: Array<{yes: () => void, no: () => void}> = [];
    const messages: string[] = [];
    const dialogs: Array<{clicks: Array<() => void>, buttons: Array<{disabled: boolean, textContent: string}>,
        target: {value: string, disabled: boolean}, content: string, close: () => void}> = [];
    const exports = {} as {openFlashcardV2AnkiPreview: () => void};
    runInNewContext(compile(`${readiness}\n${preview}`), {
        exports, withFlashcardLoading: <T>(request: Promise<T>) => request, genUUID: () => `operation-${++uuid}`, createFlashcardV2AnkiImportState: helpers.createFlashcardV2AnkiImportState,
        document: {createElement: () => ({files, ...(selection ? {webkitdirectory: false} : {}), type: "", accept: "",
            addEventListener: (_event: string, cb: () => void) => { fileChange = cb; }, click() {}})},
        window: {siyuan: {notebooks: [{id: "notebook", name: "Notebook"}],
            languages: new Proxy({}, {get: (_, key) => String(key)})}},
        ContractFormData: class {constructor(value: unknown) { Object.assign(this, value); }},
        Dialog: class {
            readonly element: {isConnected: boolean, dataset: Record<string, string>, querySelectorAll: (selector: string) => unknown[], querySelector: (selector: string) => unknown};
            constructor(private options: {beforeClose?: () => boolean, content: string}) {
                const clicks: Array<() => void> = [];
                const buttons = [0, 1].map(index => ({disabled: false, textContent: index === 0 ? "cancel" : "import",
                    remove() {}, addEventListener: (_event: string, cb: () => void) => { clicks[index] = cb; }}));
                const target = {value: "notebook", disabled: false};
                this.element = {isConnected: true, dataset: {}, querySelectorAll: selector => selector.includes("status") ? rows : buttons,
                    querySelector: selector => selector.includes("progress") ? progress : target};
                dialogs.push({clicks, buttons, target, content: options.content, close: () => this.destroy()});
            }
            destroy() {
                if (this.options.beforeClose?.() === false) { return; }
                this.element.dataset.dialogClosing = "true";
                this.element.isConnected = false;
            }
        },
        confirmDialog: ({confirm, cancel}: {confirm: () => void, cancel: () => void}) => confirmations.push({yes: confirm, no: cancel}),
        isMobile: () => selection?.mobile || false, statisticsItem: () => "", escapeHtml,
        escapeAttr, showMessage: (message: string) => messages.push(message),
        fetchSyncPost: (url: string, data: Record<string, unknown>) => new Promise((resolve, reject) => {
            requests.push({url, data, success: resolve, failure: reject, settle() {}});
        }),
        fetchPost: (url: string, data: Record<string, unknown>, success: (response: unknown) => void,
            _headers?: unknown, failure?: (response: unknown) => void, signal?: AbortSignal, timeout?: number) =>
            new Promise<void>(settle => { requests.push({url, data, success, failure, signal, timeout, settle}); }),
    });
    const respond = async (index: number, data?: unknown, networkFailure = false) => {
        const request = requests[index];
        if (networkFailure) { request.failure?.({code: 400, msg: "Request timed out"}); }
        else if (data !== undefined) { request.success({code: 0, data}); }
        request.settle();
        await flush();
    };
    exports.openFlashcardV2AnkiPreview();
    if (selection) {
        dialogs.shift().clicks[selection.folder ? 1 : 0]();
    }
    fileChange();
    if (!selection) { await respond(0, previewData); }
    return {requests, dialogs, confirmations, messages, respond, rows, progress,
        imports: () => requests.filter(request => request.url.endsWith("importAnkiPackage"))};
};

test("Anki preview accepts the real HTTP shape with a null unsupported list", async () => {
    const h = await setup({noteCount: 1, cardCount: 1, reviewCount: 1, mediaCount: 1,
        noteTypes: [{id: 100, name: "Synthetic Basic", noteCount: 1, conversion: "declarative"}],
        decks: [{id: 1, name: "Synthetic Arithmetic", cardCount: 1}], unsupported: null});
    assert.equal(h.dialogs.length, 1);
    assert.match(h.dialogs[0].content, /Synthetic Basic/);
    assert.match(h.dialogs[0].content, /Synthetic Arithmetic/);
    assert.doesNotMatch(h.dialogs[0].content, /class="ft__error"/);
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Active"});
    assert.equal(h.imports().length, 1);
});

test("Anki preview retains and escapes nonempty compatibility warnings", async () => {
    const h = await setup({noteTypes: [], decks: [], unsupported: ['<script>alert("qa")</script>&', "second warning"]});
    const content = h.dialogs[0].content;
    assert.match(content, /class="ft__error"/);
    assert.match(content, /&lt;script>alert\("qa"\)&lt;\/script>&amp;<br>second warning/);
    assert.doesNotMatch(content, /<script>/);
});

test("Anki preview accepts an empty HTTP collection with null note types and decks", async () => {
    const h = await setup({collectionCrt: 1700000000, schemaVersion: 11, collectionEntry: "collection.anki2",
        noteCount: 0, cardCount: 0, reviewCount: 0, mediaCount: 0,
        noteTypes: null, decks: null, unsupported: null});
    assert.equal(h.dialogs.length, 1);
    assert.doesNotMatch(h.dialogs[0].content, /class="ft__error"/);
    assert.match(h.dialogs[0].content, /data-type="notebook"/);
    assert.match(h.dialogs[0].content, /data-type="import"/);
    assert.equal(h.dialogs[0].buttons[1].disabled, false);
});

test("Anki integration locks during readiness and rejects a second click", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    h.dialogs[0].clicks[1]();
    assert.equal(h.requests.length, 2);
    assert.equal(h.dialogs[0].buttons[1].disabled, true);
    assert.equal(h.dialogs[0].target.disabled, true);
    await h.respond(1, {state: "Active"});
    assert.equal(h.imports().length, 1);
    assert.equal(h.dialogs[0].buttons[0].textContent, "close");
});

test("Anki integration closing during readiness never sends import", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    h.dialogs[0].close();
    await h.respond(1, {state: "Active"});
    assert.equal(h.imports().length, 0);
});

test("Anki readiness timeout releases controls and permits retry", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    assert.equal(h.requests[1].timeout, 30000);
    await h.respond(1, undefined, true);
    assert.equal(h.dialogs[0].buttons[1].disabled, false);
    assert.equal(h.dialogs[0].target.disabled, false);
    assert.deepEqual(h.messages, ["flashcardSaveFailed"]);
    h.dialogs[0].clicks[1]();
    assert.equal(h.requests.length, 3);
});

test("Anki readiness business errors release controls at every readiness endpoint", async () => {
    for (const stage of ["status", "preview", "activation"]) {
        const h = await setup();
        h.dialogs[0].clicks[1]();
        if (stage !== "status") {
            await h.respond(1, {state: "Prepared"});
        }
        if (stage === "activation") {
            await h.respond(2, {report: {Complete: true}, migrationID: "migration", recordDigest: "digest"});
            h.confirmations[0].yes();
        }
        await h.respond(h.requests.length - 1);
        assert.equal(h.dialogs[0].buttons[1].disabled, false, stage);
        assert.equal(h.dialogs[0].target.disabled, false, stage);
        assert.equal(h.imports().length, 0);
    }
});

test("Anki migration cancellation and incomplete preview release controls", async () => {
    for (const complete of [false, true]) {
        const h = await setup();
        h.dialogs[0].clicks[1]();
        await h.respond(1, {state: "Prepared"});
        await h.respond(2, {report: {Complete: complete}, migrationID: "migration", recordDigest: "digest"});
        if (complete) {
            assert.equal(h.dialogs[0].buttons[1].disabled, true);
            h.confirmations[0].no();
            assert.equal(h.messages.length, 0);
        }
        assert.equal(h.dialogs[0].buttons[1].disabled, false);
        assert.equal(h.imports().length, 0);
    }
});

test("Anki import failure retries the same payload using its original operation identity", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Active"});
    const first = h.imports()[0].data.operationID;
    await h.respond(2);
    assert.equal(h.dialogs[0].buttons[1].disabled, false);
    assert.equal(h.dialogs[0].buttons[0].textContent, "cancel");
    h.dialogs[0].clicks[1]();
    await h.respond(3, {state: "Active"});
    assert.equal(h.imports()[1].data.operationID, first);
});

test("Anki completion after closing neither aborts the write nor opens a late result dialog", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Active"});
    assert.equal(h.imports()[0].signal, undefined);
    h.dialogs[0].clicks[0]();
    await h.respond(2, {});
    assert.equal(h.dialogs.length, 1);
});

test("Anki late migration confirmation cannot activate or import after the preview closes", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Prepared"});
    await h.respond(2, {report: {Complete: true}, migrationID: "migration", recordDigest: "digest"});
    h.dialogs[0].close();
    h.confirmations[0].yes();
    assert.equal(h.requests.length, 3);
    assert.equal(h.imports().length, 0);
});

test("Anki successful import opens one result when the preview is still open", async () => {
    const h = await setup();
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Active"});
    await h.respond(2, {});
    assert.equal(h.dialogs.length, 2);
    h.dialogs[0].clicks[1]();
    assert.equal(h.imports().length, 1);
});

test("Anki network failures are visible only while the preview remains open", async () => {
    for (const closing of [false, true]) {
        const h = await setup();
        h.dialogs[0].clicks[1]();
        await h.respond(1, {state: "Active"});
        if (closing) { h.dialogs[0].close(); }
        await h.respond(2, undefined, true);
        assert.deepEqual(h.messages, closing ? [] : ["flashcardSaveFailed"]);
        assert.equal(h.dialogs.length, 1);
        if (!closing) {
            assert.equal(h.dialogs[0].buttons[1].disabled, false);
            assert.equal(h.dialogs[0].buttons[0].textContent, "cancel");
        }
    }
});

test("Anki folder previews only packages and retries only failed writes with the same ID", async () => {
    const h = await setup(undefined, {folder: true, names: ["dir/c.apkg", "dir/a.APKG", "dir/x.zip", "dir/b/<b>.apkg"]});
    const dialog = h.dialogs[0];
    assert.match(dialog.content, /dir\/b\/&lt;b>/);
    assert.doesNotMatch(dialog.content, /x.zip/);
    assert.equal(h.requests.length, 1);
    await h.respond(0, {cardCount: 1, unsupported: ["warning"]});
    assert.match(h.rows[0].textContent, /warning/);
    await h.respond(1, undefined, true);
    await h.respond(2, {cardCount: 2});
    assert.equal(h.rows[1].textContent, "flashcardLoadFailed");
    dialog.clicks[1]();
    dialog.clicks[1]();
    await h.respond(3, {state: "Active"});
    assert.equal(h.imports().length, 1);
    assert.equal(h.requests[4].data.preserveMissing, "true");
    assert.equal(h.requests[4].data.notebookID, "notebook");
    await h.respond(4, {cards: 1});
    await h.respond(5, undefined, true);
    assert.notEqual(h.requests[4].data.operationID, h.requests[5].data.operationID);
    assert.equal(dialog.buttons[1].textContent, "retry");
    assert.equal(dialog.target.disabled, true);
    dialog.clicks[1]();
    await h.respond(6, {state: "Active"});
    assert.equal(h.requests[7].data.operationID, h.requests[5].data.operationID);
    await h.respond(7, {cards: 2});
    assert.equal(h.progress.textContent, "imported 2 / 3");
    assert.equal(h.imports().length, 3);
});

test("Anki folder with one package preserves missing sources and an empty selection uploads nothing", async () => {
    const empty = await setup(undefined, {folder: true, names: ["folder/file.txt"]});
    assert.equal(empty.requests.length, 0);
    assert.equal(empty.messages.length, 1);
    const h = await setup(undefined, {folder: true, names: ["folder/file.apkg"]});
    await h.respond(0, {cardCount: 1});
    h.dialogs[0].clicks[1]();
    await h.respond(1, {state: "Active"});
    assert.equal(h.imports()[0].data.preserveMissing, "true");
    await h.respond(2, {cards: 1});
});

test("closing a mobile multi-file import stops subsequent previews and writes", async () => {
    for (const stage of ["preview", "readiness", "import"]) {
        const h = await setup(undefined, {mobile: true, folder: false, names: ["a.apkg", "b.apkg"]});
        const dialog = h.dialogs[0];
        if (stage === "preview") {
            dialog.close();
            await h.respond(0, {cardCount: 1});
            assert.equal(h.requests.length, 1);
            continue;
        }
        await h.respond(0, {cardCount: 1});
        await h.respond(1, {cardCount: 2});
        dialog.clicks[1]();
        if (stage === "readiness") { dialog.close(); }
        await h.respond(2, {state: "Active"});
        if (stage === "import") {
            dialog.close();
            await h.respond(3, {cards: 1});
        }
        assert.equal(h.imports().length, stage === "import" ? 1 : 0);
    }
});
