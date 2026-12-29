import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

test("card creation offers block cards and preserves the question-answer handler", () => {
    const source = readFileSync("src/card/makeCard.ts", "utf8");
    const snippet = source.slice(source.indexOf("const flashcardCreationMenuItems"),
        source.indexOf("export const flashcardCreationMenu"));
    const code = transpileModule(snippet + "\nflashcardCreationMenuItems(ids);", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const ids of [[], ["a"], ["a", "b"], ["a", "b", "c"]]) {
        const calls: string[][] = [];
        const blockCards: string[][] = [];
        const actions: IMenu[] = runInNewContext(code, {
            ids, window: {siyuan: {languages: {flashcardQA: "Question and answer"}}},
            openFlashcardV2BasicSource: (blockIDs: string[]) => { calls.push(blockIDs); },
            createBlockFlashcards: (blockIDs: string[]) => { blockCards.push(blockIDs); },
        });
        assert.deepEqual(Array.from(actions, item => item.id), ["quickMakeCard", "basic", "advanced"]);
        assert.equal(actions[0].ignore, ids.length === 0);
        if (!actions[0].ignore) {
            actions[0].click(null, null);
            assert.equal(blockCards[0], ids);
        }
        const basic = actions.find(item => item.id === "basic");
        assert.equal(basic.ignore, ids.length < 2);
        assert.equal(actions.find(item => item.id === "advanced").ignore, ids.length === 0);
        if (!basic.ignore) {
            assert.equal(basic.label, "Question and answer");
            basic.click(null, null);
            assert.equal(calls[0], ids);
        }
    }
});

test("block flashcards put creation, management and removal in one menu without changing their scope", () => {
    const source = readFileSync("src/card/makeCard.ts", "utf8");
    const code = transpileModule(source.slice(source.indexOf("const flashcardCreationMenuItems"),
        source.indexOf("export const openFlashcardCreationMenu")).replaceAll("export const", "const") +
        "\nflashcardBlockMenu(ids, block);", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const single of [true, false]) {
        const ids = single ? ["a"] : ["a", "b"];
        const block = single ? {app: {}, type: "NodeParagraph"} : undefined;
        const calls: unknown[][] = [];
        const record = (...args: unknown[]) => { calls.push(args); };
        const menu: IMenu = runInNewContext(code, {
            ids, block, window: {siyuan: {languages: {riffCard: "Flashcards", flashcardManageSelectedBlocks: "Selected"}}},
            openFlashcardV2BlockScope: record, openFlashcardV2ManagementByBlocks: record, confirmFlashcardV2RemovalByBlocks: record,
        });
        assert.equal(menu.id, "riffCard");
        assert.equal(menu.label, "Flashcards");
        const items = Array.from(menu.submenu).filter(item => !item.ignore);
        assert.deepEqual(items.map(item => item.id), ["quickMakeCard", ...(single ? [] : ["basic"]), "advanced", "separator_manage",
            ...(single ? ["flashcardReviewSubtree", "flashcardManageSubtree"] : ["flashcardManageSelectedBlocks"]), "separator_remove", "removeCard"]);
        for (const item of items.filter(item => item.id.startsWith("flashcard") || item.id === "removeCard")) {
            item.click(null, null);
        }
        assert.deepEqual(calls, single ? [[block.app, "a", block.type, "review"], [block.app, "a", block.type, "manage"], [ids]] :
            [[ids, "Selected"], [ids]]);
    }
});

test("quick creation toggles card sources and reports removal or empty content", () => {
    const source = readFileSync("src/card/makeCard.ts", "utf8");
    const snippet = source.slice(source.indexOf("const createBlockFlashcards"), source.indexOf("const flashcardCreationMenuItems"));
    const compiled = transpileModule(snippet + '\ncreateBlockFlashcards(["block"]); createBlockFlashcards(["block"]); createBlockFlashcards(["block"]);', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const state of ["Legacy", "Active"]) {
        const actions: unknown[] = [];
        const messages: string[] = [];
        const badgeStates: boolean[] = [];
        const changes = [
            {action: "created", cardIDs: ["card"], markedBlockIDs: ["block"]},
            {action: "removed", cardIDs: ["card"], markedBlockIDs: ["block"]},
            {action: "created", cardIDs: [], markedBlockIDs: []},
        ];
        runInNewContext(compiled, {
            Constants: {QUICK_DECK_ID: "built-in"}, genUUID: () => "operation",
            withFlashcardLoading: (request: unknown) => request,
            markFlashcardV2SourceBlock: (id: string, marked: boolean) => {
                assert.equal(id, "block");
                badgeStates.push(marked);
            },
            window: {siyuan: {languages: {quickMakeCardCanceled: "Removed", quickMakeCardEmpty: "Empty"}}},
            showMessage: (message: string) => messages.push(message),
            transaction: (_protyle: unknown, ops: {action: string}[]) => actions.push(ops[0].action),
            fetchPost: (url: string, data: {toggle?: boolean}, completed: (response: unknown) => void) => {
                if (url !== "/api/flashcard/getMigrationStatus") {
                    assert.equal(url, "/api/flashcard/createQuickSources");
                    actions.push(data.toggle);
                    completed({data: changes.shift()});
                } else {
                    completed({data: {state}});
                }
            },
        });
        assert.deepEqual(actions, state === "Legacy" ? ["addFlashcards", "addFlashcards", "addFlashcards"] : [true, true, true]);
        assert.deepEqual(messages, state === "Legacy" ? [] : ["Removed", "Empty"]);
        assert.deepEqual(badgeStates, state === "Legacy" ? [] : [true, true, false]);
    }
});

test("the creation shortcut highlights the block card and waits for confirmation", () => {
    const source = readFileSync("src/card/makeCard.ts", "utf8");
    const definition = source.slice(source.indexOf("export const openFlashcardCreationMenu =")).replace("export const", "const");
    const items: IMenu[] = [];
    const selected: string[] = [];
    const menu = {
        addItem: (item: IMenu) => {
            items.push(item);
            return {classList: {add: (name: string) => selected.push(item.id + ":" + name)}};
        },
        popup: (position: IPosition) => {
            assert.equal(position.x, 16);
            assert.equal(position.y, 40);
        },
    };
    const action = () => { throw new Error("opening the menu must not create a card"); };
    runInNewContext(transpileModule(definition + '\nopenFlashcardCreationMenu(["block"], {left: 16, bottom: 40});', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        flashcardCreationMenuItems: () => [{id: "quickMakeCard", click: action}, {id: "advanced", click: action}],
        toggleMenu: ({build}: {build: (menu: unknown, session: unknown) => void}) =>
            build(menu, {show: (render: () => void) => render(), isCurrent: () => true}),
    });
    assert.equal(items.length, 2);
    assert.deepEqual(selected, ["quickMakeCard:b3-menu__item--current"]);
});

test("basic source dialog uses the entry title without changing direction defaults or submitted value", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const basic = source.slice(source.indexOf("export const openFlashcardV2BasicSource ="),
        source.indexOf("interface IFlashcardV2AdvancedGenerationConfig"));
    const start = basic.indexOf("title:");
    const title = basic.slice(start, basic.indexOf("width:", start));
    assert.equal(runInNewContext(`({${title}}).title`, {
        window: {siyuan: {languages: {flashcardQA: "Question and answer", riffCard: "Flashcards"}}},
    }), "Question and answer");
    const select = basic.slice(basic.indexOf('<select data-type="direction"'), basic.indexOf("</select>"));
    assert.deepEqual([...select.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]),
        ["forward", "reverse", "bidirectional", "closed"]);
    assert.doesNotMatch(select, /\sselected/);
    const extraction = basic.slice(basic.indexOf("const direction ="), basic.indexOf("const operation =", basic.indexOf("const direction =")));
    for (const direction of ["forward", "reverse", "bidirectional", "closed"]) {
        const payload = runInNewContext(transpileModule(extraction + "\npayload;", {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText, {dialog: {element: {querySelector: () => ({value: direction})}},
            sourceID: "source", blockIDs: ["question", "answer"], reviewSets: {selectedOptions: []}});
        assert.equal(payload.direction, direction);
    }
});

test("source badge uses its own card source for review, management and new advanced cards", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const direction = source.slice(source.indexOf("const basicSourceDirection ="), source.indexOf("const openFlashcardV2Direction ="));
    const snippet = source.slice(source.indexOf("export const getFlashcardV2BadgeMenuItems ="),
        source.indexOf("const clozeSourceSupportsInlineGroups =")).replace("export const", "const");
    const markReview = source.slice(source.indexOf("const getMarkReviewMode ="), source.indexOf("const advancedSourceTypes ="));
    const code = transpileModule(direction + markReview + snippet + "\ngetFlashcardV2BadgeMenuItems;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const items: IMenu[] = [];
    const opened: string[][] = [];
    const created: string[][] = [];
    const editedQuick: string[] = [];
    const presetsOpened: Array<[string, string, string]> = [];
    const tagSources: string[] = [];
    const deckCards: string[] = [];
    const removed: string[] = [];
    const managed: Array<{sources: string[], block?: string}> = [];
    const anchor = {isConnected: true, getBoundingClientRect: () => ({left: 5, bottom: 8})};
    const isCurrent = () => anchor.isConnected;
    const requests: string[] = [];
    type Reference = {entityType: string, entityID: string, sort: number};
    let loaded: (response: {data: {references: Reference[]}}) => void;
    let presetsLoaded: (response: {data: {entities: Array<{payload: {id: string}}>}}) => void;
    const changes: Array<{path: string, options: {direction?: string, sourceID?: string, action?: string, cardIDs?: string[]}}> = [];
    const result = (id: string, variantKey: string, generationStatus = "active", sourceBlockID = "origin") => ({
        card: {id, sourceID: "qa-source", variantKey, generationStatus}, sourceType: "qa", sourceStatus: "active",
        sourceBlockID, defaultPresetID: "default-preset", reviewState: {suspended: true},
    });
    const lang = {new: "New", configGroupAdvanced: "Advanced", flashcardPreview: "Preview", flashcardDirectionSettings: "Direction", flashcardDirectionForward: "Forward",
        flashcardDirectionReverse: "Reverse", flashcardDirectionBidirectional: "Both", flashcardResumeReview: "Resume",
        flashcardReviewSuspend: "Suspend", flashcardReviewSuspendTip: "Suspend reviewing this card until manually resumed",
        flashcardLoadFailed: "Load failed", flashcardSourcePreset: "Source preset", flashcardSourceTags: "Source tags",
        flashcardCurrentCardDecks: "Current decks", flashcardAnkiFields: "Template field settings",
        flashcardRemoveSource: "Remove source", flashcardViewInManagement: "View in management",
        flashcardViewAllInManagement: "View all in management"};
    const list = result("list-card", "forward", "active", "list");
    list.sourceType = "block";
    list.reviewState.suspended = false;
    list.card.sourceID = "list-source";
    const listQA = result("list-qa-card", "forward", "active", "list");
    listQA.card.sourceID = "list-qa-source";
    const fieldCards: string[] = [];
    const anki = (id: string, templateID: string) => {
        const data = result(id, id);
        return {...data, sourceType: "anki", card: {...data.card, templateID}};
    };
    const getItems = runInNewContext(code, {
        window: {siyuan: {languages: lang, config: {readonly: false}}, matchMedia: () => ({matches: false})},
        openFlashcardAnkiFields: (id: string) => fieldCards.push(id),
        fetchFlashcardV2Data: async (url: string, {query, cardID}: {query: {root: {field: string, value: string}}, cardID?: string}) => {
            if (url === "/api/flashcard/getRenderModel") {
                return {template: {name: cardID === "back" ? "Reverse" : "Forward"}};
            }
            assert.equal(query.root.field, "blockID");
            const blockID = query.root.value;
            requests.push(blockID);
            if (blockID === "unavailable") {
                return;
            }
            if (blockID === "anki") { return {cards: [anki("front", "one")]}; }
            if (blockID === "templates") { return {cards: [anki("front", "one"), anki("cloze", "one"), anki("back", "two")]}; }
            if (blockID === "both") { return {cards: [result("f", "forward"), result("r", "reverse")]}; }
            return {cards: blockID === "list" ? [list, listQA] :
                [result("f", "forward"), result("r", "reverse", "disabledByTemplate")]};
        },
        flashcardV2SourceTypeLabels: () => ({block: "Block", qa: "QA"}), advancedSourceTypes: [], isMobile: () => false,
        isFlashcardV2Object: (value: unknown) => !!value && typeof value === "object",
        escapeHtml: (value: string) => value, genUUID: () => "operation",
        confirmFlashcardSourceRemoval: async (source: string, _refresh: () => void, _signal: AbortSignal, current: () => boolean) => {
            if (current()) { removed.push(source); }
        },
        openFlashcardV2Preview: (ids: string[]) => opened.push(ids),
        openFlashcardManagement: (_reviewSet: string, _name: string, _key: string, scope: {context: {value: string[]}},
            _mount: unknown, _layout: unknown, toggle?: {wide: {value: string}}) =>
            managed.push({sources: [...scope.context.value], block: toggle?.wide.value}),
        openFlashcardV2CardDecks: async (id: string) => { deckCards.push(id); },
        openFlashcardV2SourceTags: (id: string, current: () => boolean) => { if (current()) { tagSources.push(id); } },
        openFlashcardV2AdvancedSourceEditor: (ids: string[]) => created.push(ids),
        openFlashcardV2ExistingQuickSource: (card: typeof list) => editedQuick.push(card.card.sourceID),
        readFlashcardV2Revision: (revision: unknown) => revision, isFlashcardPreset: () => true,
        openFlashcardV2SourcePreset: (source: string, inherited: string, presets: Array<{id: string}>) =>
            presetsOpened.push([source, inherited, presets[0].id]),
        fetchPost: (path: string, options: typeof changes[number]["options"] & {cardID?: string, entityType?: string},
                    callback?: typeof loaded | typeof presetsLoaded) => {
            if (path === "/api/flashcard/getRenderModel") {
                assert.equal(options.cardID, "f");
                loaded = callback as typeof loaded;
            } else if (path === "/api/flashcard/listEntities") {
                assert.equal(options.entityType, "schedulerPreset");
                presetsLoaded = callback as typeof presetsLoaded;
            } else {
                changes.push({path, options});
            }
        },
    });
    const fields = async (id: string, writable: boolean) => {
        const options: IMenu[] = await getItems(new Map([[id, {}]]), writable, isCurrent);
        return options.find(item => item.label === lang.flashcardAnkiFields);
    };
    assert.equal(await fields("anki", false), undefined);
    const single = await fields("anki", true);
    assert.equal(single.submenu, undefined);
    single.click(null, null);
    const multiple = await fields("templates", true);
    assert.deepEqual(Array.from(multiple.submenu, item => item.label), ["Forward", "Reverse"]);
    multiple.submenu[1].click(null, null);
    assert.deepEqual(fieldCards, ["front", "back"]);
    requests.length = 0;
    const question = new Map([["origin", {}]]);
    items.push(...await getItems(question, true, isCurrent));
    assert.deepEqual(items.map(item => item.label), ["New", "Preview", "View in management", "Direction", "Resume",
        "Source preset", "Source tags", "Current decks", "Remove source"]);
    items[1].click(null, null);
    items[2].click(null, null);
    assert.deepEqual(managed[0], {sources: ["qa-source"], block: undefined});
    items[4].click(null, null);
    assert.deepEqual([...opened[0]], ["f"]);
    assert.equal(changes[0].options.action, "resume");
    assert.deepEqual([...changes[0].options.cardIDs], ["f"]);
    assert.deepEqual(Array.from(items[3].submenu, item => [item.label, item.checked]),
        [["Forward", true], ["Reverse", false], ["Both", false]]);
    items[3].submenu[2].click(null, null);
    assert.equal(changes[1].options.sourceID, "qa-source");
    assert.equal(changes[1].options.direction, "bidirectional");
    items[5].click(null, null);
    presetsLoaded({data: {entities: [{payload: {id: "preset"}}]}});
    assert.deepEqual(presetsOpened, [["qa-source", "default-preset", "preset"]]);

    const model = {data: {references: [
        {entityType: "block", entityID: "answer-list", sort: 2},
        {entityType: "asset", entityID: "media", sort: 0},
        {entityType: "block", entityID: "origin", sort: 1},
        {entityType: "block", entityID: "origin", sort: 3},
    ]}};
    items[0].click(null, null);
    loaded(model);
    assert.deepEqual([...created[0]], ["origin", "answer-list"]);
    items[0].click(null, null);
    anchor.isConnected = false;
    loaded(model);
    assert.equal(created.length, 1);
    presetsLoaded({data: {entities: [{payload: {id: "late"}}]}});
    assert.equal(presetsOpened.length, 1);
    items[7].click(null, null);
    assert.deepEqual(deckCards, []);
    items[8].click(null, null);
    assert.deepEqual(removed, []);

    anchor.isConnected = true;
    items[7].click(null, null);
    assert.deepEqual(deckCards, ["f"]);
    const both: IMenu[] = await getItems(new Map([["both", {}]]), true, isCurrent);
    const decks = both.find(item => item.label === "Current decks");
    assert.equal(decks.click, undefined);
    assert.deepEqual(Array.from(decks.submenu, item => item.label), ["Forward", "Reverse"]);
    decks.submenu[1].click(null, null);
    assert.deepEqual(deckCards, ["f", "r"]);
    items.length = 0;
    items.push(...await getItems(question, false, isCurrent));
    assert.deepEqual(items.map(item => item.label), ["Preview", "View in management"]);

    items.length = 0;
    const related = await getItems(new Map([["answer", {}], ["origin", {}]]), true, isCurrent);
    assert.deepEqual(Array.from(related, (item: IMenu) => item.label), ["New", "Preview", "View in management", "Direction",
        "Resume", "Source preset", "Source tags", "Current decks", "Remove source"]);
    requests.length = 0;
    items.push(...await getItems(new Map([["list", {}], ["origin", {}], ["unavailable", {}]]), true, isCurrent));
    assert.deepEqual(requests, ["list", "origin", "unavailable"]);
    assert.deepEqual(items.map(item => item.label), ["1. Block", "1. QA", "2. QA", undefined, "View all in management", "Load failed"]);
    assert.equal(items.at(-1).disabled, true);
    const suspend = items[0].submenu.find(item => item.label === "Suspend");
    assert.equal(suspend.icon, "iconPause");
    const button = {} as HTMLElement;
    suspend.bind(button);
    assert.equal(button.title, lang.flashcardReviewSuspendTip);
    suspend.click(null, null);
    assert.equal(changes.at(-1).options.action, "suspend");
    assert.deepEqual([...changes.at(-1).options.cardIDs], ["list-card"]);
    items[0].submenu.find(item => item.label === "View in management").click(null, null);
    items.find(item => item.label === "View all in management").click(null, null);
    assert.deepEqual(managed.slice(1), [{sources: ["list-source"], block: "list"},
        {sources: ["list-source", "list-qa-source", "qa-source"], block: undefined}]);
    items[0].submenu.find(item => item.label === "Preview").click(null, null);
    items[0].submenu.find(item => item.label === "Advanced").click(null, null);
    assert.deepEqual(editedQuick, ["list-source"]);
    items[2].submenu.find(item => item.label === "Preview").click(null, null);
    items[0].submenu.find(item => item.label === "Source tags").click(null, null);
    items[2].submenu.find(item => item.label === "Source tags").click(null, null);
    assert.deepEqual(tagSources, ["list-source", "qa-source"]);
    items[2].submenu.find(item => item.label === "Remove source").click(null, null);
    assert.deepEqual(removed, ["qa-source"]);
    assert.deepEqual(opened.slice(1).map(ids => [...ids]), [["list-card"], ["f"]]);
});

test("flashcard migration retries reuse a timed notification and allow a completed preview with skipped records", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const code = source.slice(source.indexOf("const activateFlashcardV2 ="), source.indexOf("export const ensureFlashcardV2"));
    const messages: Array<{id: string, timeout: number}> = [];
    let cancelled = 0;
    let confirmed = 0;
    let activated = 0;
    const report = {Complete: false, InvalidCards: 1, UnmappedLogs: 0, MigratedCards: 1146};
    const activate = runInNewContext(transpileModule(code + "\nactivateFlashcardV2;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {languages: {}}},
        fetchPost: (url: string, _data: unknown, callback: (response: unknown) => void) => {
            assert.ok(url === "/api/flashcard/previewMigration" || url === "/api/flashcard/activateMigration");
            callback({data: {report}});
            return Promise.resolve();
        },
        showMessage: (_message: string, timeout: number, _type: string, id: string) => messages.push({id, timeout}),
        confirmDialog: (options: {confirm: () => void}) => { confirmed++; options.confirm(); },
    });
    const start = () => activate(() => { activated++; }, {isCurrent: () => true, cancelled: () => { cancelled++; }});
    start();
    report.MigratedCards = 1150;
    start();
    assert.equal(cancelled, 2);
    assert.equal(confirmed, 0);
    assert.equal(messages.length, 2);
    assert.ok(messages.every(message => message.id === "flashcard-migration" && message.timeout > 0));
    report.Complete = true;
    start();
    assert.equal(confirmed, 1);
    assert.equal(activated, 1);
    assert.equal(messages.length, 2);
});
