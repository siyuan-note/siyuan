import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {hasFlashcardAnswer, hideFlashcardAnswer} from "./flashcardMode";
import {renderFlashcardV2AnkiTemplate} from "./flashcardV2Render";

const createPreview = () => {
    const exports: {FlashcardV2DraftPreview?: new () => {
        invalidate: () => void,
        close: () => void,
        run: (request: () => Promise<string>, ready: (value: string) => void,
            connected: () => boolean) => Promise<void>,
    }} = {};
    runInNewContext(transpileModule(readFileSync("src/card/flashcardV2DraftPreview.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {exports});
    return new exports.FlashcardV2DraftPreview();
};

test("draft previews ignore changed input and permit a fresh retry", async () => {
    const preview = createPreview();
    const results: string[] = [];
    let release: (value: string) => void;
    const pending = preview.run(() => new Promise((resolve) => { release = resolve; }),
        (value) => results.push(value), () => true);
    preview.invalidate();
    release("old");
    await pending;
    assert.deepEqual(results, []);
    await preview.run(async () => "new", (value) => results.push(value), () => true);
    assert.deepEqual(results, ["new"]);
});

test("closing or detaching an editor cannot open a late preview", async () => {
    for (const close of [true, false]) {
        const preview = createPreview();
        let release: (value: string) => void;
        let connected = true;
        let opened = false;
        const pending = preview.run(() => new Promise((resolve) => { release = resolve; }),
            () => { opened = true; }, () => connected);
        if (close) {
            preview.close();
        } else {
            connected = false;
        }
        release("late");
        await pending;
        assert.equal(opened, false);
    }
});

test("concurrent previews coalesce and failures release the pending guard", async () => {
    const preview = createPreview();
    let reject: (error: Error) => void;
    let calls = 0;
    const pending = preview.run(() => {
        calls++;
        return new Promise((_, fail) => { reject = fail; });
    }, () => {}, () => true);
    await preview.run(async () => { calls++; return "duplicate"; }, () => {}, () => true);
    assert.equal(calls, 1);
    reject(new Error("offline"));
    await assert.rejects(pending, /offline/);
    await preview.run(async () => { calls++; return "retry"; }, () => {}, () => true);
    assert.equal(calls, 2);
});

test("editor preview calls only its read endpoint and strips mutation metadata", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8").replace(/\r\n/g, "\n");
    const start = source.indexOf("                    if (preview) {\n");
    assert.notEqual(start, -1);
    const branch = source.slice(start, source.indexOf("                    const operation = operationFor(payload);", start));
    const requests: Array<{url: string, payload: Record<string, unknown>}> = [];
    const opened: unknown[] = [];
    const state = {
        preview: true,
        previewButton: {dataset: {} as Record<string, string>, disabled: false},
        payload: {sourceID: "source", mode: "typedAnswer", blockIDs: ["a", "b"],
            expectedRevisionID: "persisted-revision", reviewSetIDs: ["set"]},
        draftPreview: createPreview(),
        dialog: {element: {isConnected: true}},
        readFlashcardV2RenderModel: (model: unknown) => model,
        fetchPost: async (url: string, payload: Record<string, unknown>, callback: (response: unknown) => void) => {
            requests.push({url, payload});
            callback({data: {models: [{card: {id: "preview-card"}}], doms: {a: "question", b: "answer"}}});
        },
        openFlashcardV2Preview: (...args: unknown[]) => opened.push(args),
        updateConfirm: () => {},
        console,
    };
    runInNewContext(transpileModule(`(() => {${branch}})()`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, state);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/api/flashcard/previewAdvancedSource");
    assert.equal(Object.hasOwn(requests[0].payload, "expectedRevisionID"), false);
    assert.equal(Object.hasOwn(requests[0].payload, "reviewSetIDs"), false);
    assert.equal(Object.hasOwn(requests[0].payload, "operationID"), false);
    assert.equal(opened.length, 1);
    assert.equal(state.previewButton.dataset.busy, undefined);
});

test("preview network failures notify only the current editor and remain retryable", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8").replace(/\r\n/g, "\n");
    const start = source.indexOf("                    if (preview) {\n");
    const branch = source.slice(start, source.indexOf("                    const operation = operationFor(payload);", start));
    for (const stale of [false, true]) {
        const preview = createPreview();
        const messages: string[] = [];
        let fail: () => void;
        let resolve: () => void;
        const state = {
            preview: true, previewButton: {dataset: {} as Record<string, string>, disabled: false},
            payload: {sourceID: "source", mode: "typedAnswer", blockIDs: ["a", "b"]},
            draftPreview: preview, dialog: {element: {isConnected: true}},
            fetchPost: (...args: unknown[]) => {
                fail = args[4] as () => void;
                return new Promise<void>(ready => { resolve = ready; });
            },
            showMessage: (message: string) => messages.push(message),
            window: {siyuan: {languages: {flashcardLoadFailed: "Please retry"}}},
            updateConfirm: () => {}, console,
        };
        runInNewContext(transpileModule(`(() => {${branch}})()`, {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText, state);
        if (stale) {
            preview.invalidate();
        }
        fail();
        resolve();
        await new Promise(ready => setImmediate(ready));
        assert.deepEqual(messages, stale ? [] : ["Please retry"]);
        assert.equal(state.previewButton.dataset.busy, undefined);
        let retried = false;
        await preview.run(async () => "retry", () => { retried = true; }, () => true);
        assert.equal(retried, true);
    }
});

test("ordered and grouped cloze previews leave mark visibility to their reveal controller", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const flashcardConfig = window.siyuan.config.flashcard;");
    const end = source.indexOf("const sourceVisible = shouldShowFlashcardRatingsImmediately(", start);
    assert.ok(start > 0 && end > start);
    const script = transpileModule(source.slice(start, end), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const [sourceType, hasController, legacyMask, mode] of [
        ["ordered", true, false], ["cloze", true, false], ["cloze", false, true], ["block", false, true],
        ["block", true, false, "reviewMarks"], ["cloze", true, false, "reviewMarks"],
    ]) {
        const classes = new Set<string>();
        runInNewContext(script, {
            window: {siyuan: {config: {flashcard: {mark: true}}}},
            model: {source: {sourceType}, card: {variantData: {mode}}}, revealController: hasController ? {} : undefined,
            hasFlashcardAnswer, hideFlashcardAnswer,
            frontElement: {querySelector: () => ({})},
            contentElement: {querySelectorAll: (): Element[] => [], classList: {add: (name: string) => classes.add(name),
                contains: (name: string) => classes.has(name),
                remove: (...names: string[]) => names.forEach(name => classes.delete(name))}},
        });
        assert.equal(classes.has("card__block--hidemark"), legacyMask, String(sourceType));
    }
});

test("draft renderer consumes its snapshot without model, block, context, or session requests", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const renderFlashcardV2Card =");
    const body = source.slice(source.indexOf("const renderFlashcardV2Tabs ="), source.indexOf("const renderSessionCard =", start));
    const previewFlashcardV2Image = () => {};
    const node = () => ({
        innerHTML: "", className: "", textContent: "",
        classList: {add() {}, remove() {}, toggle(_className: string, force: boolean) { return force; }},
        querySelector: (selector: string): {focus: () => void} => selector.startsWith(".tabs[") ? undefined : node(),
        querySelectorAll: () => [] as never[],
        appendChild() {}, insertAdjacentHTML() {}, remove() {}, replaceChildren() {}, focus() {},
        addEventListener(type: string, listener: () => void) {
            assert.equal(type, "dblclick");
            assert.equal(listener, previewFlashcardV2Image);
        },
    });
    const model = {card: {id: "draft"}, source: {sourceType: "typed-answer"}, schema: {},
        template: {frontSpec: {}, backSpec: {}, answerMode: "typed"},
        references: [{entityType: "block", entityID: "a", role: "front", sort: 0}]};
    const before = JSON.stringify(model);
    const requests: string[] = [];
    const rendered: unknown[] = [];
    const state = {
        dialog: {element: node()}, current: {cardID: "draft"},
        draft: {model, doms: {a: "snapshot"}},
        done: (value: unknown) => rendered.push(value),
        unavailable: () => { throw new Error("Unexpected unavailable"); },
        setReviewActionsEnabled() {}, setActionsVisible() {},
        createFlashcardV2TemplateStyle: (): undefined => undefined,
        selectFlashcardV2References: (references: unknown[]) => references,
        renderFlashcardV2AnkiTemplate: (): undefined => undefined,
        renderFlashcardV2Choice: (): undefined => undefined,
        renderFlashcardV2MultiLine: (): undefined => undefined,
        referenceHTML: (_references: unknown[], doms: {a: string}) => {
            assert.equal(doms.a, "snapshot");
            return doms.a;
        },
        processRender() {}, highlightRender() {}, previewFlashcardV2Image,
        destroyTabsRender() {},
        makeFlashcardV2ContentReadOnly() {},
        prepareFlashcardV2Reveal: (): undefined => undefined,
        bindFlashcardV2ImageViewport: (): undefined => undefined,
        prepareFlashcardV2TypedAnswers: (): undefined => undefined,
        prepareFlashcardV2Choice: (): undefined => undefined,
        prepareFlashcardV2Playback: () => ({activate: () => requests.push("autoplay")}),
        hasFlashcardAnswer: () => false,
        shouldShowFlashcardRatingsImmediately: () => false,
        renderFlashcardV2Context: () => requests.push("context"),
        closeFlashcardPathPanels() {},
        fetchPost: () => { requests.push("model"); return Promise.resolve(); },
        loadFlashcardV2DOMs: () => { requests.push("blocks"); return Promise.resolve(); },
        window: {siyuan: {config: {flashcard: {}}}},
        performance, structuredClone,
    };
    runInNewContext(transpileModule(`${body}\nrenderFlashcardV2Card(dialog, current, () => true, done, unavailable, {preview: true, draft});`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, state);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, []);
    assert.equal(rendered.length, 1);
    assert.equal(JSON.stringify(model), before);
});

test("only draft previews offer a back button that closes the preview without submitting", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const preview = source.slice(source.indexOf("export const openFlashcardV2Preview ="), source.indexOf("export const openFlashcardV2SourceEditor ="));
    const script = transpileModule(preview, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    for (const draft of [undefined, {models: [{}], doms: {}}]) {
        let html = "";
        let closed = 0;
        let click: (event: unknown) => void;
        const element = {
            addEventListener: (_type: string, handler: typeof click) => {click = handler;},
            querySelector: () => ({classList: {add() {}, remove() {}}}),
        };
        const exports = {} as {openFlashcardV2Preview: (ids: string[], index: number, data: unknown) => void};
        runInNewContext(script, {
            exports, window: {siyuan: {languages: {back: "Back"}, ws: {}}},
            createSessionSurface: ({content}: {content: string}) => {
                html = content;
                return {element, destroy: () => {closed++;}};
            },
            bindFlashcardSourcePath() {}, renderFlashcardV2Card() {},
        });
        exports.openFlashcardV2Preview(["card"], 0, draft);
        assert.equal(html.includes('data-type="back"'), Boolean(draft));
        click({target: {closest: () => ({dataset: {type: "back"}})}});
        assert.equal(closed, draft ? 1 : 0);
    }
});

test("revealing an Anki answer keeps the visible front and its audio only once", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const ankiFront =");
    const end = source.indexOf("const specialFront =", start);
    assert.ok(start > 0 && end > start);
    const previous = globalThis.window;
    globalThis.window = {DOMPurify: {sanitize: (html: string) => html}} as Window & typeof globalThis;
    try {
        const front = '<audio controls src="assets/question.mp3"></audio>';
        const model = {source: {sourceType: "anki"}, references: [] as unknown[], template: {
            frontSpec: {type: "anki", markup: front},
            backSpec: {type: "anki", markup: "  {{ FrontSide }}<hr>Answer"},
        }};
        const render = () => runInNewContext(source.slice(start, end) + "\nankiFront + ankiBack;",
            {model, doms: {}, renderFlashcardV2AnkiTemplate});
        assert.equal(render(), front + "  <hr>Answer");
        model.template.backSpec.markup = "Answer";
        assert.equal(render(), front + "Answer");
        model.template.backSpec.markup = "Replay: {{FrontSide}}";
        assert.equal(render(), front + "Replay: " + front);
    } finally {
        globalThis.window = previous;
    }
});

test("pending edits follow the live card, persist across navigation and advance only on completion", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const preview = source.slice(source.indexOf("export const openFlashcardV2Preview ="), source.indexOf("export const openFlashcardV2SourceEditor ="));
    const script = transpileModule(preview, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    const createNode = (selector: string) => ({
        textContent: "", disabled: false, dataset: {type: selector.split('"')[1]},
        classList: {add() {}, remove() {}, toggle() {}},
    });
    const nodes = new Map<string, ReturnType<typeof createNode>>();
    const querySelector = (selector: string) => {
        if (!nodes.has(selector)) {
            nodes.set(selector, createNode(selector));
        }
        return nodes.get(selector);
    };
    let click: (event: unknown) => void;
    const press = (name: string) => click({target: {closest: () => querySelector(`[data-type="${name}"]`)}});
    const notes = new Map([["a", "<b>note</b>"], ["b", "second"]]);
    const ids = ["a", "completed", "b"];
    const exports = {} as {openFlashcardV2Preview: typeof import("./flashcardV2Session").openFlashcardV2Preview};
    let refreshed = 0;
    const element = {isConnected: true, querySelector, addEventListener: (_type: string, handler: typeof click) => {click = handler;}};
    runInNewContext(script, {
        exports, window: {siyuan: {languages: {}, ws: {}, config: {readonly: false}}},
        createSessionSurface: ({destroyCallback}: {destroyCallback: () => void}) => ({element, destroy: destroyCallback}),
        bindFlashcardSourcePath() {}, destroyFlashcardV2Tabs() {}, closeFlashcardPathPanels() {}, setReviewActionsEnabled() {},
        renderFlashcardV2Card: (_dialog: unknown, {cardID}: {cardID: string}, current: () => boolean, done: (result: unknown) => void) => {
            assert.ok(current());
            done({sourceBlockID: cardID, playbackController: {cancel() {}},
                model: {card: {editLater: notes.has(cardID) ? {note: notes.get(cardID)} : undefined}}});
        },
        openFlashcardV2SourceEditor: (_app: unknown, id: string, close: () => void) => { assert.equal(id, "a"); close(); },
        openFlashcardV2EditLater: (id: string, saved: (value?: object) => void) => {
            if (notes.get(id) === "second") {
                notes.set(id, "changed");
                saved({note: "changed"});
            } else {
                notes.delete(id);
                saved();
            }
        },
    });
    exports.openFlashcardV2Preview(ids, 0, {onPendingChange: () => {refreshed++;}});
    const note = querySelector("[data-pending-note]");
    const count = querySelector("[data-flashcard-count]");
    assert.equal(note.textContent, "<b>note</b>");
    press("edit-source");
    assert.equal(count.textContent, "1 / 3");
    press("next");
    assert.equal(note.textContent, "second");
    assert.equal(count.textContent, "2 / 2");
    press("edit-pending");
    assert.equal(note.textContent, "changed");
    assert.equal(count.textContent, "2 / 2");
    press("previous");
    press("edit-pending");
    assert.equal(note.textContent, "changed");
    assert.equal(count.textContent, "1 / 1");
    assert.equal(refreshed, 0);
    press("edit-pending");
    assert.equal(refreshed, 1);
    assert.deepEqual(ids, ["a", "completed", "b"]);
});
