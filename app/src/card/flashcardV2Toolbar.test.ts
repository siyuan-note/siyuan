import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const start = source.indexOf("let flashcardReviewPickerPending =");
const end = source.indexOf("export const openFlashcardV2ReviewSets =", start);
const loadDecks = source.slice(source.indexOf("const loadFlashcardDeckRevisions ="), source.indexOf("const renderReviewSet ="));
const compiled = transpileModule(loadDecks + source.slice(start, end).replaceAll("export const", "const") +
    "\n({openFlashcardV2ReviewPicker, openFlashcardV2ToolbarMenu});", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
type OpeningMode = "choose" | "preferredOrChoose" | "preferredOrAll" | "all";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

const launcher = (preferredReviewSetID?: string) => {
    let lists = 0;
    let preferenceLookups = 0;
    let dialogs = 0;
    let resolveList: () => void;
    let close: () => void;
    const sessions: [string, string][] = [];
    const config = {flashcard: {preferredReviewSetID}};
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const testState = runInNewContext(compiled, {
        window: {siyuan: {config, languages, dialogs: []}},
        isMobile: () => false,
        ensureFlashcardV2: (callback: () => void) => callback(),
        readFlashcardV2Revision: (value: unknown) => value,
        getFlashcardDeckDisplayName: (payload: {name: string}) => payload.name,
        isFlashcardReviewSet: () => true, sortFlashcardDecks: (items: unknown[]) => items,
        availableFlashcardV2ReviewResume: (): undefined => undefined,
        flashcardDeckSearch: () => "",
        bindFlashcardDeckSearch() {},
        escapeHtml: String,
        flashcardV2ReviewOptionsHTML: () => "",
        flashcardV2StudyOrderHTML: () => "",
        bindFlashcardV2ReviewOptions: () => () => ({}),
        fetchSyncPost: async (url: string, payload: {entityID?: string}) => {
            if (url === "/api/flashcard/listEntities") {
                lists++;
                await new Promise<void>(resolve => { resolveList = resolve; });
                return {code: 0, data: {entities: [] as never[]}};
            }
            assert.equal(url, "/api/flashcard/getEntity");
            preferenceLookups++;
            const found = payload.entityID === "preferred";
            return {code: 0, data: {found, revision: found ?
                {entityID: "preferred", payload: {name: "Chosen deck", defaultReviewMode: "reinforcement"}} : null}};
        },
        openFlashcardV2ReviewSession: (_app: unknown, id: string, _name: string, options: {reviewMode: string}) => {
            sessions.push([id, options.reviewMode]);
        },
        Dialog: class {
            element = {isConnected: true, querySelectorAll: (): never[] => [], querySelector: () => ({}), addEventListener() {}};
            constructor(options: {destroyCallback: () => void; title: string; titleIcon: string}) {
                assert.equal(options.title, languages.flashcardChooseDeck);
                assert.equal(options.titleIcon, "iconDeckCheck");
                dialogs++;
                close = () => { this.element.isConnected = false; options.destroyCallback(); };
            }
        },
    }) as {openFlashcardV2ReviewPicker: (app: object, mode?: OpeningMode) => void};
    return {sessions, show: (mode: OpeningMode = "preferredOrChoose") => testState.openFlashcardV2ReviewPicker({}, mode),
        listCount: () => lists, preferenceCount: () => preferenceLookups, dialogCount: () => dialogs, finishList: () => resolveList(), close: () => close()};
};

test("toolbar opens a valid preferred deck using the deck's review mode", async () => {
    const h = launcher("preferred");
    h.show();
    h.show();
    await tick();
    assert.deepEqual(h.sessions, [["preferred", "reinforcement"]]);
    assert.equal(h.listCount(), 0);
});

test("unavailable or bypassed preference uses a single picker for concurrent clicks", async () => {
    for (const [preferred, usePreferred] of [[undefined, "preferredOrChoose"], ["missing", "preferredOrChoose"], ["preferred", "choose"]] as const) {
        const h = launcher(preferred);
        h.show(usePreferred);
        h.show(usePreferred);
        await tick();
        assert.equal(h.listCount(), 1);
        h.finishList();
        await tick();
        h.show(usePreferred);
        assert.equal(h.dialogCount(), 1);
        assert.equal(h.listCount(), 1);
        assert.deepEqual(h.sessions, []);
        h.close();
        h.show(usePreferred);
        await tick();
        assert.equal(h.listCount(), 2);
    }
});

test("explicit all-card review opens the workspace without resolving the preferred deck or showing the picker", async () => {
    const h = launcher("preferred");
    h.show("all");
    await tick();
    assert.deepEqual(h.sessions, [["", "normal"]]);
    assert.equal(h.listCount(), 0);
    assert.equal(h.preferenceCount(), 0);
    assert.equal(h.dialogCount(), 0);
});

test("global review uses a valid preferred deck and falls back to all cards without showing the picker", async () => {
    for (const [preferred, expected] of [["preferred", ["preferred", "reinforcement"]],
        [undefined, ["", "normal"]], ["missing", ["", "normal"]]] as const) {
        const h = launcher(preferred);
        h.show("preferredOrAll");
        h.show("preferredOrAll");
        await tick();
        assert.deepEqual(h.sessions, [expected]);
        assert.equal(h.listCount(), 0);
        assert.equal(h.dialogCount(), 0);
    }
});

test("moving decks preserves preferences and restores the order for revisions and deck options", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const reorder = readFileSync("src/card/flashcardV2Reorder.ts", "utf8");
    const program = reorder.slice(reorder.indexOf("const selector =")).replace("export const", "const") +
        source.slice(source.indexOf("const sortFlashcardDecks ="), source.indexOf("const editableReviewSetPredicates:")) +
        source.slice(source.indexOf("const showFlashcardV2ReviewSets ="), end);
    const result = await runBrowserCase(async data => {
        const storage = {card: {fullscreen: true}};
        const writes: unknown[] = [];
        const entities = ["a", "b", "c"].map(entityID => ({entityID, payload: {name: entityID}}));
        const handlers = {
            window: {siyuan: {storage, config: {}, languages: JSON.parse(data.lang)}},
            Constants: {LOCAL_FLASHCARD: "card"},
            setStorageVal: (_key: string, value: unknown) => writes.push(value),
            isMobile: () => false,
            escapeHtml: String, escapeAttr: String,
            readFlashcardV2Revision: (item: unknown) => item,
            isFlashcardReviewSet: () => true,
            getFlashcardDeckDisplayName: (deck: {name: string}) => deck.name,
            fetchSyncPost: async () => ({code: 0, data: {entities}}),
            fetchPost() {},
            Dialog: class {
                element = document.createElement("div");
                constructor({content}: {content: string}) {
                    this.element.innerHTML = content;
                    document.body.replaceChildren(this.element);
                }
            },
        };
        const {show, sort} = new Function(...Object.keys(handlers), data.script)(...Object.values(handlers));
        await show();
        const input = document.querySelector<HTMLInputElement>('input[type="search"]');
        const search = (text: string) => {
            input.value = text;
            input.dispatchEvent(new Event("input"));
            return [document.querySelector<HTMLButtonElement>('[data-type="create"]').disabled,
                document.querySelectorAll("[data-deck-name]:not(.fn__none)").length,
                document.querySelector("[data-deck-empty]").classList.contains("fn__none")];
        };
        const handle = (id: string) =>
            document.querySelector<HTMLButtonElement>(`[data-id="${id}"] [data-type="reorder"]`);
        const move = (id: string, key: string) => handle(id).dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
        const results = [search(" B ")];
        if (!handle("b").disabled) { throw new Error("Filtered decks can be reordered"); }
        move("b", "Home");
        results.push(search("new"), search(""));
        move("a", "ArrowUp");
        move("c", "ArrowDown");
        move("b", "Home");
        const focused = (document.activeElement as HTMLElement).dataset.type;
        move("a", "End");
        const order = () => [...document.querySelectorAll<HTMLElement>("[data-id]")].map(item => item.dataset.id);
        const moved = order();
        entities[1].payload.name = "Renamed";
        await show();
        return JSON.stringify({results, writes, focused, moved, reopened: order(),
            options: sort([{id: "a"}, {id: "new"}, {id: "b"}])});
    }, {
        lang: readFileSync("appearance/langs/en.json", "utf8"),
        script: transpileModule(program + "\nreturn {show: showFlashcardV2ReviewSets, sort: sortFlashcardDecks};",
            {compilerOptions: {target: ScriptTarget.ES2021}}).outputText,
    }, "", {width: 360, show: false});
    assert.deepEqual(JSON.parse(result), {
        results: [[true, 1, true], [false, 0, false], [true, 3, true]],
        writes: [{fullscreen: true, deckOrder: ["b", "a", "c"]}, {fullscreen: true, deckOrder: ["b", "c", "a"]}],
        focused: "reorder", moved: ["b", "c", "a"], reopened: ["b", "c", "a"],
        options: [{id: "new"}, {id: "b"}, {id: "a"}],
    });
});

test("deck deletion confirms only visible selections and retries only unfinished revisions", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const program = source.slice(source.indexOf("const filterFlashcardDecks ="), source.indexOf("const editableReviewSetPredicates:")) +
        source.slice(source.indexOf("const showFlashcardV2ReviewSets ="), end);
    const result = await runBrowserCase(async data => {
        const entities = ["a", "b", "c"].map(entityID => ({
            entityID, revisionID: entityID + "1", payload: {name: entityID === "c" ? "Other" : "Import " + entityID},
        }));
        const requests: string[] = [];
        const confirmation = {element: document.createElement("div")};
        let confirm: (dialog: typeof confirmation) => Promise<boolean>;
        let resume = true;
        const handlers = {
            window: {siyuan: {config: {readonly: false}, languages: JSON.parse(data.lang)}},
            bindFlashcardReorder: () => () => {}, sortFlashcardDecks: (items: unknown[]) => items,
            isMobile: () => false, escapeHtml: String, escapeAttr: String, genUUID: () => "operation",
            isFlashcardReviewSet: () => true, readFlashcardV2Revision: (item: unknown) => item,
            getFlashcardDeckDisplayName: (deck: {name: string}) => deck.name,
            availableFlashcardV2ReviewResume: () => resume ? {reviewSetID: "b"} : undefined,
            abandonFlashcardV2ReviewResume: async () => true,
            clearFlashcardV2ReviewResume: () => { resume = false; },
            fetchSyncPost: async () => ({code: 0, data: {entities}}),
            fetchPost: async (url: string, body: {reviewSetID: string, expectedRevisionID: string}, done: () => void) => {
                if (url !== "/api/flashcard/deleteReviewSet") { return; }
                requests.push(body.reviewSetID + ":" + body.expectedRevisionID);
                if (requests.length !== 2) { done(); }
            },
            confirmDialog: (options: {text: string, confirm: typeof confirm}) => {
                confirmation.element.innerHTML = options.text;
                confirm = options.confirm;
            },
            Dialog: class {
                element = document.createElement("div");
                constructor({content}: {content: string}) {
                    this.element.innerHTML = content;
                    document.body.replaceChildren(this.element);
                }
            },
        };
        const show = new Function(...Object.keys(handlers), data.script)(...Object.values(handlers));
        await show();
        const all = document.querySelector<HTMLInputElement>('[data-type="selectAllDecks"]');
        const search = document.querySelector<HTMLInputElement>('input[type="search"]');
        const remove = document.querySelector<HTMLButtonElement>('[data-type="deleteDecks"]');
        const filter = (value: string) => {
            search.value = value;
            search.dispatchEvent(new Event("input"));
        };
        all.click();
        filter("missing");
        if (!remove.disabled || !all.disabled) { throw new Error("Empty results allow deletion"); }
        filter("Import");
        all.click();
        filter("");
        if (!all.indeterminate) { throw new Error("Hidden deck still selected"); }
        remove.click();
        const names = () => [...confirmation.element.querySelectorAll("li")].map(item => item.textContent);
        const before = names();
        const first = await confirm(confirmation);
        const pending = names();
        const second = await confirm(confirmation);
        const left = [...document.querySelectorAll<HTMLElement>("[data-deck-name]")].map(item => item.dataset.deckName);
        const disabled = remove.disabled;
        handlers.window.siyuan.config.readonly = true;
        await show();
        return JSON.stringify({before, first, pending, second, requests, left, disabled, resume,
            readonly: !document.querySelector('[data-type="deckChoice"], [data-type="deleteDecks"]')});
    }, {
        lang: readFileSync("appearance/langs/en.json", "utf8"),
        script: transpileModule(program + "\nreturn showFlashcardV2ReviewSets;", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText,
    }, "", {show: false});
    assert.deepEqual(JSON.parse(result), {
        before: ["Import a", "Import b"], first: false, pending: ["Import b"], second: true,
        requests: ["a:a1", "b:b1", "b:b1"], left: ["Other"], disabled: true, resume: false, readonly: true,
    });
});

test("deck management shows healthy counts and refreshes only the deck whose conflict was resolved", async () => {
    const renderStart = source.indexOf("const filterFlashcardDecks =");
    const renderEnd = source.indexOf("const editableReviewSetPredicates:");
    const managementStart = source.indexOf("const showFlashcardV2ReviewSets =");
    const management = transpileModule(source.slice(renderStart, renderEnd) + source.slice(managementStart, end) +
        "\nshowFlashcardV2ReviewSets;", {compilerOptions: {target: ScriptTarget.ES2022}}).outputText;
    const deck = (entityID: string, name: string) => ({entityID, revisionID: name, payload: {name}});
    const rows = ["healthy", "conflicted"].map(id => ({dataset: {id}, contains: () => false, querySelector: (): null => null, outerHTML: ""}));
    const summaryRequests: string[][] = [];
    let click: (event: {target: object}) => void;
    let resolve: () => void;
    let resolved = false;
    const show = runInNewContext(management, {
        bindFlashcardReorder: () => () => {},
        window: {siyuan: {config: {}, languages: JSON.parse(readFileSync("appearance/langs/en.json", "utf8"))}},
        document: {activeElement: null},
        isMobile: () => false,
        escapeHtml: (value: string) => value,
        escapeAttr: (value: string) => value,
        readFlashcardV2Revision: (value: unknown) => value,
        getFlashcardDeckDisplayName: (payload: {name: string}) => payload.name,
        isFlashcardReviewSet: () => true, sortFlashcardDecks: (items: unknown[]) => items,
        Dialog: class {
            element = {isConnected: true, querySelectorAll: (selector: string) => selector === "[data-deck-name]" ? [] : rows,
                querySelector: () => ({value: "", addEventListener() {}, querySelectorAll: (): HTMLElement[] => [], classList: {toggle() {}}}),
                addEventListener: (_event: string, listener: typeof click) => { click = listener; }};
        },
        fetchSyncPost: async () => ({code: 0, data: {entities: [deck("healthy", "Healthy"), deck("conflicted", "Conflicted")]}}),
        fetchPost: (url: string, params: {reviewSetIDs?: string[]; entityID?: string}, callback: (r: object) => void) => {
            if (url === "/api/flashcard/getEntity") {
                assert.equal(params.entityID, "conflicted");
                callback({data: {found: true, revision: deck("conflicted", "Merged")}});
            } else {
                assert.equal(url, "/api/flashcard/summarizeReviewSets");
                summaryRequests.push([...params.reviewSetIDs]);
                callback({data: {summaries: resolved ? {conflicted: {cards: 14, due: 5}} : {healthy: {cards: 9, due: 3}}}});
            }
            return Promise.resolve();
        },
        openFlashcardV2Conflicts: (callback: () => void, id: string) => {
            assert.equal(id, "conflicted");
            resolve = () => { resolved = true; callback(); };
            return Promise.resolve();
        },
    }) as (app: object) => Promise<void>;
    await show({});
    assert.match(rows[0].outerHTML, /__meta">[^<]+ 9</);
    assert.match(rows[0].outerHTML, /__meta">[^<]+ 3</);
    assert.doesNotMatch(rows[0].outerHTML, /reviewSetConflict/);
    assert.match(rows[1].outerHTML, /data-type="reviewSetConflict"/);
    assert.doesNotMatch(rows[1].outerHTML, /data-type="review"/);
    const button = {
        disabled: false,
        closest: (selector: string) => selector === ".b3-list-item" ? rows[1] : button,
        getAttribute: () => "reviewSetConflict",
    };
    click({target: button});
    resolve();
    assert.deepEqual(summaryRequests, [["healthy", "conflicted"], ["conflicted"]]);
    assert.match(rows[1].outerHTML, /Merged/);
    assert.match(rows[1].outerHTML, /__meta">[^<]+ 14</);
    assert.match(rows[1].outerHTML, /__meta">[^<]+ 5</);
    assert.match(rows[1].outerHTML, /data-type="review"/);
    assert.doesNotMatch(rows[1].outerHTML, /reviewSetConflict/);
});

test("deck search hides only unmatched rows and keeps checked decks until cleared", {skip: !canRunBrowser}, async () => {
    const search = source.slice(source.indexOf("const filterFlashcardDecks ="), source.indexOf("const renderReviewSet ="));
    const result = await runBrowserCase(async data => {
        const root = document.body;
        root.innerHTML = '<input data-deck-search><button data-type="all"></button><button data-type="resume"></button>' +
            '<label data-deck-name="Math"><input type="checkbox" checked></label><label data-deck-name="English"></label><span data-deck-empty></span>';
        let clear: () => void;
        const bind = new Function("addClearButton", data.script)((options: {clearCB: () => void}) => { clear = options.clearCB; });
        const input = bind(root);
        const visible = () => root.querySelectorAll("[data-deck-name]:not(.fn__none)").length;
        const counts = [visible()];
        for (const query of [" GLI ", "absent"]) {
            input.value = query;
            input.dispatchEvent(new Event("input"));
            counts.push(visible());
        }
        const empty = root.querySelector("[data-deck-empty]").className;
        input.value = "";
        clear();
        return JSON.stringify([counts, empty, visible(), root.querySelectorAll(":checked").length, root.querySelectorAll("button.fn__none").length]);
    }, {script: transpileModule(search + "\nreturn bindFlashcardDeckSearch;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText}, "", {show: false});
    assert.deepEqual(JSON.parse(result), [[2, 1, 0], "", 2, 1, 0]);
});

test("deck search includes decks beyond the first page", async () => {
    const offsets: number[] = [];
    const read = runInNewContext(transpileModule(loadDecks + "\nloadFlashcardDeckRevisions;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        fetchSyncPost: async (_url: string, {options}: {options: {limit: number; offset: number}}) => {
            offsets.push(options.offset);
            const entities = Array.from({length: options.offset ? 1 : options.limit}, (_, i) => options.offset + i);
            return {code: 0, data: {entities}};
        },
        readFlashcardV2Revision: Number, isFlashcardReviewSet() {}, sortFlashcardDecks: (items: number[]) => items,
    });
    let total = 0;
    await read((decks: number[]) => { total = decks.length; });
    assert.equal(total, 1001);
    assert.deepEqual(offsets, [0, 1000]);
});
