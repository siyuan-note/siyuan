import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {buildFlashcardV2TagAssignmentGroups, getFlashcardV2TagSelection} from "./flashcardV2State";

test("source tag editing loads the selected source's direct tags and ignores a closed or read-only editor", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const script = source.slice(source.indexOf("const openFlashcardV2SourceTags ="), source.indexOf("const renderFlashcardInheritedTags ="));
    const config = {readonly: false};
    const requests: string[] = [];
    const opened: unknown[][] = [];
    let current = true;
    let receive: (response: unknown) => void;
    const open = runInNewContext(transpileModule(script + "\nopenFlashcardV2SourceTags;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config}},
        fetchPost: (url: string, body: {query: {root: {field: string, value: string}}}, callback: typeof receive) => {
            assert.equal(url, "/api/flashcard/queryCards");
            assert.equal(body.query.root.field, "sourceID");
            requests.push(body.query.root.value);
            receive = callback;
        },
        openFlashcardV2Tags: (...args: unknown[]) => opened.push(args),
    });
    const data = {cards: [{sourceStatus: "active", cardTagIDs: ["card-only"], sourceTagIDs: ["shared"]}]};
    open("source-a", () => current);
    receive({data});
    assert.deepEqual(opened[0].slice(0, 3), ["source", "source-a", ["shared"]]);
    const canOpen = opened[0][6] as () => boolean;
    assert.equal(canOpen(), true);
    open("source-b", () => current);
    current = false;
    receive({data});
    assert.equal(canOpen(), false);
    current = true;
    config.readonly = true;
    assert.equal(canOpen(), false);
    open("source-c", () => current);
    assert.deepEqual(requests, ["source-a", "source-b"]);
    assert.equal(opened.length, 1);
});

test("review opens the shared tag editor for the current card, including an empty tag selection", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const queryCurrentCardTags =");
    const end = source.indexOf("const setCurrentDue =", start);
    const script = source.slice(start, end).replace('import("./flashcardV2")', "loadTagEditor()");
    const card = {id: "card-a", sourceID: "source-a"};
    const element = {isConnected: true, dataset: {}};
    const calls: unknown[][] = [];
    let receive: (value: unknown) => void;
    runInNewContext(transpileModule(script + "\nqueryCurrentCardTags();", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        queue: [{card}], index: 0, renderGeneration: 1, sessionFinished: false, dialog: {element},
        fetchPost: (_url: string, _query: unknown, callback: typeof receive) => { receive = callback; },
        loadTagEditor: async () => ({
            openFlashcardV2Tags: (...args: unknown[]) => calls.push(args),
        }),
    });
    receive({data: {cards: [{cardTagIDs: [], sourceTagIDs: ["inherited"]}]}});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].slice(0, 3), ["card", card.id, []]);
    assert.deepEqual(calls[0][5], ["inherited"]);
    const canOpen = calls[0][6] as () => boolean;
    assert.equal(canOpen(), true);
    element.isConnected = false;
    assert.equal(canOpen(), false);
});

test("tag definitions stay usable when deleting a tag refreshes the management view", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf('if (type === "tagDefinitions")');
    const end = source.indexOf('if (type === "group")', start);
    const script = source.slice(start, end);
    const config = {readonly: false};
    const element = {isConnected: true, dataset: {dialogClosing: "false"}};
    const target = {isConnected: true};
    const listener = new AbortController();
    let canOpen: () => boolean;
    let onClose: (deletedTagIDs: Set<string>) => void;
    let nextFilters: {tagIDs: string[]};
    runInNewContext(transpileModule(`(() => {${script}})();`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        type: "tagDefinitions", target, listenerOptions: {signal: listener.signal},
        window: {siyuan: {config}}, dialog: {element},
        selection: ["first", "second", "third"], filters: {},
        owner: {}, reviewSetID: "", name: "", grouped: false,
        openFlashcardV2Tags: (_type: string, _ids: string[], _tags: string[], close: typeof onClose,
            _assignments: undefined, _inherited: undefined, canOpenDialog: typeof canOpen) => {
            onClose = close;
            canOpen = canOpenDialog;
        },
        saveFlashcardManagementFilters: (_owner: object, filters: typeof nextFilters) => { nextFilters = filters; },
        openFlashcardV2ReviewSetCards() {},
        reloadPage() {},
    });
    assert.equal(canOpen(), true);
    target.isConnected = false;
    listener.abort();
    assert.equal(canOpen(), true);
    onClose(new Set(["first", "second"]));
    assert.deepEqual(Array.from(nextFilters.tagIDs), ["third"]);
    config.readonly = true;
    assert.equal(canOpen(), false);
    config.readonly = false;
    element.dataset.dialogClosing = "true";
    assert.equal(canOpen(), false);
});

const flush = () => new Promise(resolve => setImmediate(resolve));

const openTags = (target: "card" | "source", ids: string | string[]) => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const script = source.slice(source.indexOf("const openFlashcardV2Tags ="), source.indexOf("const openFlashcardV2FlagDefinitions ="));
    const handlers = new Map<string, (event?: unknown) => void>();
    const nodes = new Map<string, any>();
    const node = (key: string): any => {
        if (!nodes.has(key)) {
            const classes = new Set<string>();
            nodes.set(key, {value: "", disabled: false, innerHTML: "",
                addEventListener: (type: string, handler: (event?: unknown) => void) => handlers.set(`${key}:${type}`, handler),
                focus() {}, querySelectorAll: (): HTMLButtonElement[] => [],
                classList: {add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name),
                    contains: (name: string) => classes.has(name)}});
        }
        return nodes.get(key);
    };
    const attrs = new Map<string, string>();
    let options: any;
    let childClose: () => void;
    let refreshes = 0;
    const requests: Array<{tagIDs: string[], targetType: string, operationID: string}> = [];
    let errors = 0;
    let release: () => void;
    let creationRequest: unknown;
    let creationCallback: (value: unknown) => void;
    let assignmentRelease: (success: boolean) => void;
    let operation = 0;
    const buttons = [node("close"), node("submit")];
    const element = {isConnected: true,
        getAttribute: (key: string) => attrs.get(key), setAttribute: (key: string, value: string) => attrs.set(key, value),
        removeAttribute: (key: string) => attrs.delete(key),
        querySelector: (selector: string) => selector === "[data-inherited-tags]" ? null : node(selector),
        querySelectorAll: (selector: string) => selector.includes(".b3-dialog__action") ? buttons :
            selector === "input, select, button" ? [...nodes.values()] : []};
    const state = {
        Dialog: class {element = element; constructor(value: unknown) {options = value;} destroy() {
            if (options.beforeClose()) {element.isConnected = false; options.destroyCallback();}
        }},
        fetchPost: (url: string, payload: typeof requests[number], callback: (value: unknown) => void) => {
            if (url.endsWith("listEntities")) {callback({data: {entities: [{entityID: "old", payload: {id: "old", name: "Old"}}]}}); return Promise.resolve();}
            if (url.endsWith("saveTag")) {
                creationRequest = payload;
                creationCallback = callback;
                return new Promise<void>(resolve => {release = resolve;});
            }
            assert.equal(url, "/api/flashcard/setTagAssignments");
            requests.push(payload);
            return new Promise<void>(resolve => {
                assignmentRelease = (success) => {
                    if (success) {callback({});}
                    resolve();
                };
            });
        },
        openFlashcardV2TagEditor: (_revision: unknown, _tags: unknown, _saved: unknown, close: () => void) => {childClose = close;},
        genUUID: () => String(++operation),
        buildFlashcardV2TagAssignmentGroups, getFlashcardV2TagSelection,
        flashcardV2ManagementBatchSize: 200,
        submitFlashcardV2Form: async (_element: unknown, save: () => Promise<boolean>) => {
            attrs.set("aria-busy", "true");
            try {await save();} finally {attrs.delete("aria-busy");}
        },
        createFlashcardV2Operation: () => () => ({operationID: "same", changedAt: 1}),
        readFlashcardV2Revision: (value: unknown) => value, isFlashcardTag() {},
        flashcardTagParentOptions: () => "", renderFlashcardTagChoices: () => "", renderFlashcardSelectedTags: () => "",
        escapeAttr: (value: string) => value, isMobile: () => false,
        flashcardV2DisclosureIcon: "",
        window: {siyuan: {languages: {close: "Close", retry: "Retry", confirm: "Confirm"}}}, showMessage() {errors++;},
        target, ids,
        callback: () => {refreshes++;},
    };
    const save = readFileSync("src/card/flashcardV2TagSave.ts", "utf8");
    runInNewContext(transpileModule(`${save.slice(save.indexOf("class FlashcardV2TagSave"))}\n${script}\nopenFlashcardV2Tags(target, ids, [], callback);`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, state);
    const edit = () => handlers.get("[data-tag-list]:click")({target: {closest: (selector: string) =>
        selector.includes("editTag") ? {dataset: {type: "editTag"}} : {dataset: {id: "old"}}}});
    return {
        element, attrs, options, node, edit, requests,
        get childClose() {return childClose;},
        get creationRequest() {return creationRequest;},
        get creationCallback() {return creationCallback;},
        get refreshes() {return refreshes;},
        get errors() {return errors;},
        search: (value: string) => {
            node("[data-tag-search]").value = value;
            handlers.get("[data-tag-search]:input")();
        },
        parent: (value: string) => {
            node('[data-type="createTagParent"]').value = value;
            handlers.get('[data-type="createTagParent"]:change')();
        },
        create: () => handlers.get('[data-type="createTag"]:click')(),
        finishCreation: () => release(),
        finishSave: (success = true) => assignmentRelease(success),
        close: () => handlers.get("close:click")(),
        submit: () => handlers.get("submit:click")(),
        change: (value: string, checked = true) => handlers.get("[data-tag-list]:change")({target: {
            type: "checkbox", value, checked, setAttribute() {},
        }}),
        remove: (id: string) => handlers.get("[data-selected-tags]:click")({target: {closest: () => ({dataset: {removeTag: id}})}}),
    };
};

test("single card saves immediately, coalesces rapid changes and finishes before closing", async () => {
    const editor = openTags("card", "a");
    assert.match(editor.options.content, />Close</);
    assert.doesNotMatch(editor.options.content, />Confirm</);
    editor.change("old");
    assert.deepEqual(editor.requests[0].tagIDs, ["old"]);
    editor.change("next");
    editor.remove("old");
    assert.equal(editor.requests.length, 1);
    assert.equal(editor.options.beforeClose(), false);
    editor.finishSave();
    await flush();
    assert.deepEqual(editor.requests[1].tagIDs, ["next"]);
    assert.equal(editor.element.isConnected, true);
    editor.finishSave();
    await flush();
    assert.equal(editor.element.isConnected, false);
    assert.equal(editor.refreshes, 1);
});

test("new source tags save automatically and failed assignments can be retried", async () => {
    const editor = openTags("source", "a");
    editor.search("new");
    editor.create();
    editor.creationCallback({data: {entityID: "same", payload: {id: "same", name: "new"}}});
    editor.finishCreation();
    await flush();
    assert.deepEqual(editor.requests[0].tagIDs, ["same"]);
    assert.equal(editor.requests[0].targetType, "source");
    editor.close();
    editor.finishSave(false);
    await flush();
    assert.equal(editor.errors, 1);
    assert.equal(editor.node("submit").classList.contains("fn__none"), false);
    assert.equal(editor.element.isConnected, true);
    editor.submit();
    assert.equal(editor.node("submit").classList.contains("fn__none"), true);
    assert.deepEqual(editor.requests[1], editor.requests[0]);
    editor.finishSave();
    await flush();
    assert.equal(editor.element.isConnected, true);
    editor.change("same", false);
    assert.deepEqual(editor.requests[2].tagIDs, []);
    editor.finishSave();
    await flush();
    editor.close();
    assert.equal(editor.refreshes, 1);
});

test("batch tags require confirmation and serialize creation, editing and assignment saves", async () => {
    const editor = openTags("card", ["a", "b"]);
    const {edit, attrs, submit, close, create, element, node, requests} = editor;
    assert.match(editor.options.content, />Confirm</);
    edit();
    assert.equal(attrs.get("aria-busy"), "true");
    submit();
    assert.equal(element.isConnected, true);
    assert.equal(requests.length, 0);
    const childClose = editor.childClose;
    childClose();
    assert.equal(attrs.has("aria-busy"), false);
    editor.search("new");
    create();
    assert.equal(attrs.get("aria-busy"), "true");
    edit();
    assert.equal(editor.childClose, childClose);
    submit();
    close();
    assert.equal(element.isConnected, true);
    editor.finishCreation(); // 服务端可能已提交，但响应丢失。
    await flush();
    assert.equal(attrs.has("aria-busy"), false);
    editor.change("old");
    assert.equal(requests.length, 0);
    submit();
    assert.equal(requests.length, 1);
    assert.equal(attrs.get("aria-busy"), "true");
    const creationCallback = editor.creationCallback;
    edit();
    create();
    editor.change("next");
    submit();
    assert.equal(editor.childClose, childClose);
    assert.equal(editor.creationCallback, creationCallback);
    assert.equal(requests.length, 1);
    editor.finishSave(false);
    await flush();
    create();
    const before = node("[data-tag-list]").innerHTML;
    let lateRenders = 0;
    Object.defineProperty(node("[data-tag-list]"), "innerHTML", {
        get: () => before, set: () => {lateRenders++;},
    });
    element.isConnected = false; // 外部销毁绕过普通关闭守卫。
    editor.options.destroyCallback();
    editor.creationCallback({data: {entityID: "late", payload: {id: "late"}}});
    editor.finishCreation();
    await flush();
    assert.equal(node("[data-tag-list]").innerHTML, before);
    assert.equal(lateRenders, 0);
    assert.equal(editor.refreshes, 1);
    assert.equal(requests.length, 1);
});

test("tag creation uses the search value and checks siblings when the parent changes", async () => {
    const editor = openTags("card", "a");
    assert.doesNotMatch(editor.options.content, /data-tag-name|<details/);
    const button = editor.node('[data-type="createTag"]');
    for (const query of ["  ", " old ", "ＯＬＤ"]) {
        editor.search(query);
        assert.equal(button.disabled, true);
        editor.create();
        assert.equal(editor.creationCallback, undefined);
    }
    editor.search("Ol");
    assert.equal(button.disabled, false);
    editor.search(" Old ");
    editor.parent("old");
    assert.equal(button.disabled, false);
    editor.create();
    assert.deepEqual(structuredClone(editor.creationRequest), {
        operationID: "same", tagID: "same", parentID: "old", name: "Old", updatedAt: 1,
    });
    editor.creationCallback({data: {entityID: "same", payload: {id: "same", name: "Old", parentID: "old"}}});
    editor.finishCreation();
    await flush();
    assert.equal(editor.node("[data-tag-search]").value, "");
    assert.equal(button.disabled, true);
    assert.deepEqual(editor.requests[0].tagIDs, ["same"]);
    editor.finishSave();
    await flush();
    editor.search("Old");
    assert.equal(button.disabled, true);
});
