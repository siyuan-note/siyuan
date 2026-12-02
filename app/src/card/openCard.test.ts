import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "typescript";
import * as flashcardMode from "./flashcardMode";
import {loadModule} from "../testSupport/loadModule";
const {loadMenuToggle} = require("../../tests/menu-toggle-fixture.cjs");

const classList = () => {
    const values = new Set<string>();
    return {add: (...names: string[]) => names.forEach(name => values.add(name)),
        remove: (...names: string[]) => names.forEach(name => values.delete(name)), contains: (name: string) => values.has(name)};
};

test("document review uses the flashcard title and keeps its document filter", () => {
    const calls: unknown[][] = [];
    const {openCardByScope} = loadModule<typeof import("./openCard")>("src/card/openCard.ts", {
        require: () => ({
            fetchPost: (_url: string, _data: unknown, callback: (response: unknown) => void) =>
                callback({data: {state: "Active"}}),
            openFlashcardV2ReviewSession: (...args: unknown[]) => calls.push(args),
            flashcardV2LocationQuery: (field: string, value: string) => ({field, value}),
        }),
        window: {siyuan: {config: {}, languages: {riffCard: "Flashcards"}}},
    });
    const app = {} as Parameters<typeof openCardByScope>[0];
    openCardByScope(app, "doc", "doc-id", "Some document");
    openCardByScope(app, "notebook", "box-id", "Some notebook");
    assert.deepEqual(JSON.parse(JSON.stringify(calls.map(call => call.slice(1)))), [
        ["", "Flashcards", {reviewMode: "normal", query: {field: "rootID", value: "doc-id"}}],
        ["", "Some notebook", {reviewMode: "normal", query: {field: "notebookID", value: "box-id"}}],
    ]);
});

const globalReviewFixture = (migration = "Active") => {
    const requests: string[] = [];
    const lookups: {resolve: (response: unknown) => void, reject: (error: Error) => void}[] = [];
    const reviews: unknown[][] = [];
    const cleared: string[] = [];
    const messages: string[] = [];
    const dialogs: {element: {getAttribute: () => string, hasAttribute: () => boolean}}[] = [];
    const checkpoint = {sessionID: "previous", reviewSetID: "saved-deck", name: "Saved deck",
        options: {reviewMode: "reinforcement", includePaused: true}};
    let saved: typeof checkpoint | undefined = checkpoint;
    const {openCard} = loadModule<typeof import("./openCard")>("src/card/openCard.ts", {
        require: () => ({
            Constants: {DIALOG_OPENCARD: "review"},
            fetchPost: (url: string, _data: unknown, callback: (response: unknown) => void) => {
                requests.push(url);
                if (url === "/api/flashcard/getMigrationStatus") { callback({data: {state: migration}}); }
            },
            fetchSyncPost: (url: string, request: {entityType: string, entityID: string}) => {
                assert.equal(url, "/api/flashcard/getEntity");
                assert.equal(request.entityType, "studySession");
                assert.equal(request.entityID, saved.sessionID);
                return new Promise((resolve, reject) => lookups.push({resolve, reject}));
            },
            openFlashcardV2ReviewSession: (_app: unknown, ...args: unknown[]) => reviews.push(JSON.parse(JSON.stringify(args))),
            openFlashcardV2ReviewPicker: (_app: unknown, preferred: boolean) => reviews.push(["picker", preferred]),
            availableFlashcardV2ReviewResume: () => saved,
            isFlashcardV2Object: (value: unknown) => !!value && typeof value === "object" && !Array.isArray(value),
            clearFlashcardV2ReviewResume: (id: string) => {
                cleared.push(id);
                if (saved?.sessionID === id) { saved = undefined; }
            },
            showMessage: (message: string) => messages.push(message),
        }),
        console: {error() {}},
        window: {siyuan: {config: {}, dialogs, languages: {riffCard: "Flashcards", flashcardLoadFailed: "Failed"}}},
    });
    const app = {} as Parameters<typeof openCard>[0];
    return {requests, lookups, reviews, cleared, messages, dialogs, checkpoint,
        open: (picker?: boolean, openOnly?: boolean) => openCard(app, picker, openOnly),
        setSaved: (next?: typeof checkpoint) => { saved = next; }};
};

const flushGlobalReview = () => new Promise<void>(resolve => setImmediate(resolve));
const freshGlobalReview = ["", "Flashcards", {reviewMode: "normal"}];
const activeGlobalReview = {code: 0, data: {found: true, revision: {payload: {status: "active"}}}};

test("menu and shortcut resume the saved global-entry review with its original scope and options", async () => {
    for (const openOnly of [false, true]) {
        const fixture = globalReviewFixture();
        fixture.open(false, openOnly);
        fixture.lookups[0].resolve(activeGlobalReview);
        await flushGlobalReview();
        assert.deepEqual(fixture.reviews, [["saved-deck", "Saved deck",
            {reviewMode: "reinforcement", includePaused: true, resumeSessionID: "previous"}]]);
        assert.deepEqual(fixture.cleared, []);
    }
});

test("global review starts fresh with no checkpoint or a confirmed inactive session", async () => {
    const withoutCheckpoint = globalReviewFixture();
    withoutCheckpoint.setSaved();
    withoutCheckpoint.open();
    assert.deepEqual(withoutCheckpoint.reviews, [freshGlobalReview]);
    assert.deepEqual(withoutCheckpoint.lookups, []);

    for (const data of [{found: false}, {found: true, revision: {deleted: true}},
        {found: true, revision: {payload: {status: "completed"}}}, {found: true, revision: {payload: {status: "abandoned"}}}]) {
        const fixture = globalReviewFixture();
        fixture.open();
        fixture.lookups[0].resolve({code: 0, data});
        await flushGlobalReview();
        assert.deepEqual(fixture.reviews, [freshGlobalReview]);
        assert.deepEqual(fixture.cleared, ["previous"]);
    }
});

test("global review keeps its checkpoint on API and network failures and can retry", async () => {
    const fixture = globalReviewFixture();
    fixture.open();
    fixture.lookups[0].resolve({code: -1, data: null});
    await flushGlobalReview();
    fixture.open();
    fixture.lookups[1].reject(new Error("Unavailable"));
    await flushGlobalReview();
    fixture.open();
    fixture.lookups[2].resolve({code: 0, data: {found: true, revision: {payload: "unexpected"}}});
    await flushGlobalReview();
    assert.deepEqual(fixture.reviews, []);
    assert.deepEqual(fixture.cleared, []);
    assert.deepEqual(fixture.messages, ["Failed", "Failed"]);
    fixture.open();
    fixture.lookups[3].resolve(activeGlobalReview);
    await flushGlobalReview();
    assert.equal(fixture.reviews.length, 1);
});

test("global review deduplicates pending lookups and ignores obsolete checkpoints", async () => {
    const fixture = globalReviewFixture();
    fixture.open();
    fixture.open(false, true);
    assert.equal(fixture.lookups.length, 1);
    fixture.setSaved({...fixture.checkpoint, sessionID: "newer"});
    fixture.lookups[0].resolve({code: 0, data: {found: false}});
    await flushGlobalReview();
    assert.deepEqual(fixture.reviews, []);
    assert.deepEqual(fixture.cleared, []);
    fixture.open();
    fixture.lookups[1].resolve(activeGlobalReview);
    await flushGlobalReview();
    assert.deepEqual(fixture.reviews, [["saved-deck", "Saved deck",
        {reviewMode: "reinforcement", includePaused: true, resumeSessionID: "newer"}]]);
});

test("open-only review does not open after an existing dialog appears during the lookup", async () => {
    const fixture = globalReviewFixture();
    fixture.open(false, true);
    fixture.dialogs.push({element: {getAttribute: () => "review", hasAttribute: () => false}});
    fixture.lookups[0].resolve(activeGlobalReview);
    await flushGlobalReview();
    assert.deepEqual(fixture.reviews, []);
});

test("the preferred-deck picker and legacy review use their respective entry points", () => {
    const picker = globalReviewFixture();
    picker.open(true);
    assert.deepEqual(picker.reviews, [["picker", true]]);
    assert.deepEqual(picker.lookups, []);
    const legacy = globalReviewFixture("Legacy");
    legacy.open();
    assert.deepEqual(legacy.requests, ["/api/flashcard/getMigrationStatus", "/api/riff/getRiffDueCards"]);
    assert.deepEqual(legacy.lookups, []);
    assert.deepEqual(legacy.reviews, []);
});

test("flashcard review opens the mobile drawer at full height with a close guard", async () => {
    type DialogOptions = ConstructorParameters<typeof import("../dialog/adaptiveDialog").AdaptiveDialog>[0];
    let options: DialogOptions;
    const stopped = new Error("Captured dialog options");
    const guard = () => false;
    const dependencies = new Proxy({
        AdaptiveDialog: class {constructor(value: DialogOptions) {options = value; throw stopped;}},
        createMobileSecondaryEditorCloseGuard: () => guard,
        isMobile: () => true,
        Constants: {DIALOG_OPENCARD: "card"},
    }, {get: (target, key) => key in target ? Reflect.get(target, key) : () => {}});
    const {openCardByData} = loadModule<typeof import("./openCard")>("src/card/openCard.ts", {
        require: () => dependencies,
        getSelection: () => ({rangeCount: 0}),
        window: {siyuan: {dialogs: [], languages: {}}},
    });
    await assert.rejects(openCardByData({plugins: []} as unknown as Parameters<typeof openCardByData>[0],
        {cards: []} as unknown as ICardData, "all"), error => error === stopped);
    assert.equal(options.mobileSheet.initiallyExpanded, true);
    assert.equal(options.mobileSheet.beforeClose, guard);
});

const createReview = async () => {
    let now = 100;
    const requests: Array<{url: string, payload: Record<string, unknown>, callback: (response: unknown) => void, resolve: () => void}> = [];
    const menuItems = new Map<string, IMenu>();
    const removals: Array<{resolve: () => void, reject: (error: Error) => void}> = [];
    let confirmDue: (value: string, dialog: unknown) => void;
    const renders: Array<{afterCB: () => void, beforeAVRender: () => void, isValid: () => boolean}> = [];
    let click: (event: unknown) => void;
    const button = {setAttribute: () => {}, removeAttribute: () => {}, previousElementSibling: {textContent: ""}};
    const actions = [0, 1].map(() => ({classList: classList(), firstElementChild: button,
        querySelector: () => button, querySelectorAll: () => [button, button, button, button, button, button]}));
    const element = {isConnected: true, classList: classList(), setAttribute: () => {}, firstChild: {addEventListener: (_name: string, callback: typeof click) => { click = callback; }},
        querySelectorAll: () => actions, querySelector: (selector: string) => selector === '[data-type="filter"]' ? {getAttribute: (name: string) => name === "data-id" ? "" : "all"} : {innerHTML: ""}};
    element.classList.add("protyle");
    const protyle = {element, block: {id: "block"}, wysiwyg: {element: {querySelector: (): null => null}, renderCustom: () => {}}};
    const constants = {LOCAL_FLASHCARD: "card", CB_GET_ALL: "all", SIZE_GET_MAX: 100, DIALOG_OPENCARD: "card", QUICK_DECK_ID: "deck"};
    const menuToggle = loadMenuToggle({window: {siyuan: {menus: {menu: {
        element: {classList: {contains: () => true}}, remove() {},
    }}}}});
    const dependencies = new Proxy({Constants: constants, Protyle: class {protyle = protyle;},
        fetchPost: (url: string, payload: Record<string, unknown>, callback: (response: unknown) => void) => new Promise<void>(resolve => { requests.push({url, payload, callback, resolve}); }),
        fetchSyncPost: (url: string, payload: Record<string, unknown>) => new Promise(resolve => {
            requests.push({url, payload, callback: resolve, resolve: () => {}});
        }),
        transaction: () => new Promise<void>((resolve, reject) => removals.push({resolve, reject})),
        ...loadModule<typeof import("./pendingAction")>("src/card/pendingAction.ts", {require: (name: string) =>
            name === "../util/functions" ? {isMobile: () => false} : {}}),
        Menu: class {addItem(item: IMenu) {menuItems.set(item.id, item);} addSeparator() {} fullscreen() {} open() {}},
        hasClosestByAttribute: (target: {type: string}, _name: string, value: string) => target.type === value ? target : null,
        openInputDialog: (options: {onConfirm: typeof confirmDue}) => { confirmDue = options.onConfirm; },
        onGet: (options: typeof renders[number]) => renders.push(options), hasFlashcardAnswer: () => true,
        forEachPluginSubscriber: () => {},
    }, {get: (target, key) => key in target ? Reflect.get(target, key) : () => {}});
    const exports: Record<string, unknown> = {};
    runInNewContext(transpileModule(readFileSync(__dirname + "/openCard.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {exports, performance: {now: () => now}, require: (specifier: string) => {
        if (specifier.endsWith("menuToggle")) return menuToggle;
        if (specifier === "./flashcardMode") return {...flashcardMode, hasFlashcardAnswer: () => true};
        if (specifier === "./fetchDueCards") return loadModule("src/card/fetchDueCards.ts", {
            require: () => ({fetchPost: dependencies.fetchPost, fetchSyncPost: dependencies.fetchSyncPost}),
        });
        if (specifier === "dayjs") return () => ({format: () => "date", add: () => ({isValid: () => true, year: () => 2026, format: () => "20261015000000"})});
        return dependencies;
    }, window: {siyuan: {storage: {card: {}}, config: {flashcard: {}}, languages: new Proxy({_time: {"1m": "%s min", "1d": "%s day"}}, {get: (target, key) => key in target ? Reflect.get(target, key) : String(key)})}}});
    const bind = exports.bindCardEvent as typeof import("./openCard").bindCardEvent;
    const card = {cardID: "old", blockID: "block", deckID: "deck", state: 1, nextDues: {1: "1", 2: "2", 3: "3", 4: "4"}};
    await bind({app: {plugins: []} as unknown as Parameters<typeof bind>[0]["app"], element: element as unknown as Element,
        cardsData: {cards: [card]} as unknown as ICardData, cardType: "all"});
    const press = (detail: string) => click({detail, target: {}, preventDefault: () => {}, stopPropagation: () => {}});
    return {requests, actions, press, menuItems, removals, setTime: (value: number) => { now = value; },
        more: () => click({detail: 0, target: {type: "more", closest: (): null => null, setAttribute() {},
            getBoundingClientRect: () => ({})}, preventDefault: () => {}, stopPropagation: () => {}}),
        confirmDue: () => confirmDue("7", {element: {querySelector: () => ({})}}),
        complete: async () => {
        requests[0].callback({code: 0, data: {ial: {}}});
        await new Promise(resolve => setImmediate(resolve));
        requests[1].callback({code: 0, data: {id: "block", rootID: "block"}});
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(renders[0].isValid(), true);
        renders[0].beforeAVRender();
        renders[0].afterCB();
        await new Promise(resolve => setImmediate(resolve));
    }};
};

test("loading flashcards ignore reveal, rating, skip and previous keys before rendering completes", async () => {
    const h = await createReview();
    for (const key of [" ", "enter", "1", "2", "3", "4", "0", "p"]) h.press(key);
    assert.equal(h.requests.filter(request => request.url.includes("RiffCard")).length, 0);
    await h.complete();
    h.press("3");
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 0);
    h.press(" ");
    assert.equal(h.actions[1].classList.contains("fn__none"), false);
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 0);
    h.press(" ");
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 1);
});

test("legacy review submits elapsed time while skips submit zero", async () => {
    const h = await createReview();
    await h.complete();
    h.setTime(1350);
    h.press(" ");
    h.press("3");
    assert.equal(h.requests.at(-1).url, "/api/riff/reviewRiffCard");
    assert.equal(h.requests.at(-1).payload.durationMS, 1250);
    h.press("0");
    assert.equal(h.requests.at(-1).url, "/api/riff/skipReviewRiffCard");
    assert.equal(h.requests.at(-1).payload.durationMS, 0);
});

test("reset review synchronizes the rebuilt card ID before rating, skipping or setting due time", async () => {
    const h = await createReview();
    await h.complete();
    h.press(" ");
    h.more();
    h.menuItems.get("reset").click({} as HTMLElement, {} as MouseEvent);
    const reset = h.requests.at(-1);
    h.press("3");
    assert.equal(h.requests.at(-1), reset);
    reset.callback({code: 0});
    reset.resolve();
    const refresh = h.requests.at(-1);
    assert.ok(refresh.url.endsWith("getRiffCardsByBlockIDs"));
    h.press("3");
    assert.equal(h.requests.at(-1), refresh);
    refresh.callback({data: {blocks: [{id: "block", riffCardID: "new"}]}});
    refresh.resolve();
    await new Promise(resolve => setImmediate(resolve));
    h.press("3");
    assert.equal(h.requests.at(-1).payload.cardID, "new");
    h.press("0");
    assert.equal(h.requests.at(-1).payload.cardID, "new");
    h.more();
    h.menuItems.get("setDueTime").click({} as HTMLElement, {} as MouseEvent);
    h.confirmDue();
    assert.deepEqual(JSON.parse(JSON.stringify(h.requests.at(-1).payload.cardDues)), [{id: "new", due: "20261015000000"}]);
});

test("failed identity refresh retries on the next action and never submits the stale card ID", async () => {
    const h = await createReview();
    await h.complete();
    h.press(" ");
    h.more();
    h.menuItems.get("reset").click({} as HTMLElement, {} as MouseEvent);
    const reset = h.requests.at(-1);
    reset.callback({code: 0});
    reset.resolve();
    h.requests.at(-1).resolve();
    await new Promise(resolve => setImmediate(resolve));
    h.press("3");
    const retry = h.requests.at(-1);
    assert.ok(retry.url.endsWith("getRiffCardsByBlockIDs"));
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 0);
    retry.callback({data: {blocks: [{id: "block", riffCardID: "recovered"}]}});
    retry.resolve();
    await new Promise(resolve => setImmediate(resolve));
    h.press("3");
    assert.equal(h.requests.at(-1).payload.cardID, "recovered");
});

test("failed due-time and removal requests preserve the current review card", async () => {
    const h = await createReview();
    await h.complete();
    h.press(" ");
    h.more();
    h.menuItems.get("setDueTime").click({} as HTMLElement, {} as MouseEvent);
    const due = h.confirmDue();
    h.requests.at(-1).callback({code: -1});
    await due;
    h.press("3");
    assert.equal(h.requests.at(-1).url, "/api/riff/reviewRiffCard");
    assert.equal(h.requests.at(-1).payload.cardID, "old");
    h.more();
    h.menuItems.get("removeRiffCard").click({} as HTMLElement, {} as MouseEvent);
    h.removals[0].reject(new Error("remove failed"));
    await new Promise(resolve => setImmediate(resolve));
    h.press("0");
    assert.equal(h.requests.at(-1).url, "/api/riff/skipReviewRiffCard");
    assert.equal(h.requests.at(-1).payload.cardID, "old");
});

test("a successful removal retries failed navigation without removing or rating the card twice", async () => {
    const h = await createReview();
    await h.complete();
    h.more();
    h.menuItems.get("removeRiffCard").click({} as HTMLElement, {} as MouseEvent);
    h.removals[0].resolve();
    await new Promise(resolve => setImmediate(resolve));
    const query = h.requests.at(-1);
    assert.equal(query.url, "/api/riff/getRiffDueCards");
    query.callback({code: -1});
    await new Promise(resolve => setImmediate(resolve));
    h.press("3");
    assert.equal(h.requests.at(-1).url, query.url);
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 0);
    assert.equal(h.removals.length, 1);
});

test("rating acknowledgement is retained when loading the next round fails", async () => {
    const h = await createReview();
    await h.complete();
    h.press(" ");
    h.press("3");
    h.requests.at(-1).callback({code: 0});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.requests.at(-1).url, "/api/riff/getRiffDueCards");
    h.requests.at(-1).callback({code: -1});
    await new Promise(resolve => setImmediate(resolve));
    h.press("3");
    assert.equal(h.requests.at(-1).url, "/api/riff/getRiffDueCards");
    assert.equal(h.requests.filter(request => request.url.endsWith("reviewRiffCard")).length, 1);
});
