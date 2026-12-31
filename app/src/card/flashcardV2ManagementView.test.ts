import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {FlashcardV2ManagementView} from "./flashcardV2ManagementView";
import {countFlashcardManagementPage, fillFlashcardDeckCell, flashcardManagementColumns, flashcardManagementTitle, normalizeFlashcardManagementColumns, normalizeFlashcardManagementSort, renderFlashcardManagementTagTree} from "./flashcardV2ManagementLayout";
import {escapeAttr, escapeHtml} from "../util/escape";

const surface = (inside = true) => {
    let focused = "";
    const list = {scrollTop: 140, focus: () => { focused = "list"; }};
    const row = {dataset: {id: "card-a"}};
    const action = {dataset: {type: "suspend"}, closest: () => row,
        matches: () => false, focus: () => { focused = "suspend"; }};
    const element = {ownerDocument: {activeElement: action}, contains: () => inside,
        querySelector: () => list, querySelectorAll: () => [action]};
    return {element: element as unknown as HTMLElement, list, focused: () => focused};
};

test("pending edits restores the saved filters and scroll position once", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("export const openFlashcardV2Management ="),
        source.indexOf("export const openFlashcardV2ManagementByNotebook =")).replaceAll("export const", "const");
    let global: unknown[];
    const pending: unknown[][] = [];
    const resume = {
        reviewSetID: "deck", filters: {editLater: "true", content: "draft"}, grouped: true,
        sort: {sortBy: "due", sortDescending: true}, loadedPages: 3, scroll: {top: 320, left: 95},
    };
    runInNewContext(transpileModule(`${snippet}
        let pendingEditsReturn;
        openFlashcardV2Management();
        openFlashcardV2PendingEdits();
        pendingEditsReturn = resume;
        openFlashcardV2PendingEdits();
        openFlashcardV2PendingEdits();
    `, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {
            languages: {manage: "Manage", flashcardManageCards: "Manage flashcards", flashcardPendingEdits: "Pending edits"},
            storage: {flashcard: {managementSort: {sortBy: "createdAt", sortDescending: false}}},
        }},
        Constants: {LOCAL_FLASHCARD: "flashcard"},
        normalizeFlashcardManagementSort,
        ensureFlashcardV2: (callback: () => void) => callback(),
        openFlashcardManagement: (...values: unknown[]) => { global = values; },
        FlashcardV2ManagementView,
        openFlashcardV2ReviewSetCards: (...values: unknown[]) => pending.push(values),
        resume,
    });
    assert.deepEqual(global, ["", "Manage flashcards", "global"]);
    const [first, restored, next] = pending;
    assert.equal(first[1], "Manage flashcards");
    assert.equal((first[3] as {editLater: string}).editLater, "true");
    assert.equal(first[5], false);
    assert.deepEqual((first[6] as {sort?: unknown}).sort, {sortBy: "createdAt", sortDescending: false});
    assert.equal(restored[0], resume.reviewSetID);
    assert.equal(restored[3], resume.filters);
    assert.equal(restored[5], true);
    const owner = restored[6] as {view: FlashcardV2ManagementView; sort: typeof resume.sort; loadedPages: number};
    assert.equal(owner.sort, resume.sort);
    assert.equal(owner.loadedPages, 3);
    const ui = surface();
    owner.view.restore(ui.element);
    assert.equal(ui.list.scrollTop, resume.scroll.top);
    assert.equal(ui.element.querySelector<HTMLElement>(".card__v2-management-list").scrollLeft, resume.scroll.left);
    assert.equal(next[0], "");
    assert.equal((next[3] as {content?: string}).content, undefined);
});

test("a pending edits tab restores the transferred list and a saved tab starts with the pending filter", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const mountSource = source.slice(source.indexOf("export const mountFlashcardManagement ="),
        source.indexOf("const openFlashcardManagementTab ="));
    const viewSource = source.slice(source.indexOf("const openFlashcardPendingEditsView ="),
        source.indexOf("export const openFlashcardV2PendingEdits ="));
    const transfer = {
        reviewSetID: "deck", name: "Pending edits", layout: "gallery",
        pendingEdits: {filters: {editLater: "true", content: "draft"}, grouped: true, sort: {sortBy: "due", sortDescending: true},
            loadedPages: 3, scroll: {top: 320, left: 95}},
    };
    const controller = new AbortController();
    const mount = {signal: controller.signal};
    const calls: unknown[][] = [];
    runInNewContext(transpileModule(`${mountSource.replace("export const", "const")}\n${viewSource}
        mountFlashcardManagement(transfer, mount);
        mountFlashcardManagement({...transfer, pendingEdits: true}, mount);
    `, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText, {
        transfer, mount, FlashcardV2ManagementView, normalizeFlashcardManagementSort,
        ensureFlashcardV2: (callback: () => void) => callback(),
        window: {siyuan: {storage: {}}}, Constants: {LOCAL_FLASHCARD: "flashcard"},
        openFlashcardV2ReviewSetCards: (...args: unknown[]) => calls.push(args),
    });
    const [transferred, restored] = calls;
    assert.equal(transferred[0], "deck");
    assert.equal(transferred[3], transfer.pendingEdits.filters);
    assert.equal(transferred[5], true);
    const owner = transferred[6] as {view: FlashcardV2ManagementView; loadedPages: number; layout: string; mount: unknown; sort: unknown};
    assert.equal(owner.mount, mount);
    assert.equal(owner.layout, "gallery");
    assert.equal(owner.loadedPages, 3);
    assert.equal(owner.sort, transfer.pendingEdits.sort);
    const ui = surface();
    owner.view.restore(ui.element);
    assert.equal(ui.list.scrollTop, 320);
    assert.equal((restored[3] as {editLater: string}).editLater, "true");
    assert.equal(restored[5], false);
    const current = owner.view.request();
    controller.abort();
    assert.equal(current(), false);
});

test("management starts ungrouped and saves explicit grouping choices without changing other layout state", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const openFlashcardV2ReviewSetCards =");
    const body = source.indexOf("    const isCurrent = owner.view.request", start);
    const toggle = source.indexOf('if (type === "group")', body);
    const nextHandler = source.indexOf('if (type === "selectPage")', toggle);
    const save = source.indexOf("const saveLayout =", body);
    const script = transpileModule(`${source.slice(start, body)}
            return grouped;
        };
        ${source.slice(save, source.indexOf("const changeSort =", save))}
        const toggleGrouping = (target: HTMLInputElement, reviewContext?: object) => {
            const type = "group";
            const owner = {view: new FlashcardV2ManagementView(), reviewContext};
            const reviewSetID = "", name = "Manage", filters = {}, managementOptions = undefined;
            ${source.slice(toggle, nextHandler)}
        };
        [openFlashcardV2ReviewSetCards, toggleGrouping];`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const storage: Record<string, {fullscreen: boolean, groupBySource?: boolean}> = {card: {fullscreen: true}};
    const writes: boolean[] = [];
    const [open, toggleGrouping] = runInNewContext(script, {
        FlashcardV2ManagementView, Constants: {LOCAL_FLASHCARD: "card"}, window: {siyuan: {storage}},
        setStorageVal: (key: string, value: typeof storage.card) => {
            assert.equal(key, "card");
            assert.equal(value, storage.card);
            assert.equal(value.fullscreen, true);
            writes.push(value.groupBySource);
        },
    });
    assert.equal(open("", "Manage"), false);
    toggleGrouping({checked: true});
    assert.equal(open("", "Manage"), true);
    toggleGrouping({checked: false});
    assert.equal(open("", "Manage"), false);
    toggleGrouping({checked: true}, {queueOrder: true});
    assert.equal(open("", "Manage"), false);
    assert.deepEqual(writes, [true, false]);
});

test("new requests invalidate older responses and closure permanently prevents revival", () => {
    const view = new FlashcardV2ManagementView();
    const first = view.request();
    assert.ok(first());
    const retry = view.request();
    assert.equal(first(), false);
    assert.ok(retry());
    const listener = view.bind();
    view.close();
    assert.ok(listener.signal.aborted);
    assert.equal(retry(), false);
    assert.equal(view.request()(), false);
});

test("rebinding replaces old listeners while failed requests leave the current page interactive", () => {
    const view = new FlashcardV2ManagementView();
    const first = view.bind();
    view.request();
    view.request();
    assert.equal(first.signal.aborted, false);
    const second = view.bind();
    assert.ok(first.signal.aborted);
    assert.equal(second.signal.aborted, false);
});

test("an older mutation refreshes the latest navigation intent, including after a failed request", () => {
    const view = new FlashcardV2ManagementView();
    const calls: string[] = [];
    view.request(() => calls.push("old-page"));
    const finishOldMutation = () => view.refresh();
    view.request(() => calls.push("new-page-and-filter"));
    finishOldMutation();
    view.refresh();
    assert.deepEqual(calls, ["new-page-and-filter", "new-page-and-filter"]);
    view.setRefresh(() => calls.push("preserve-rendered-page"));
    const oldListener = view.bind();
    view.bind();
    assert.ok(oldListener.signal.aborted);
    finishOldMutation();
    assert.equal(calls.at(-1), "preserve-rendered-page");
    view.close();
    view.refresh();
    assert.equal(calls.length, 3);
});

test("same-page refresh preserves surviving selections, scroll and the exact card action", () => {
    const view = new FlashcardV2ManagementView();
    const ui = surface();
    view.selected.add("card-a");
    view.selected.add("removed");
    view.capture(ui.element, true);
    view.reconcile(["card-a", "card-b"]);
    ui.list.scrollTop = 0;
    view.restore(ui.element);
    assert.deepEqual([...view.selected], ["card-a"]);
    assert.equal(ui.list.scrollTop, 140);
    assert.equal(ui.focused(), "suspend");
});

test("changing filters clears selection and returns to the top", () => {
    const view = new FlashcardV2ManagementView();
    const ui = surface();
    view.selected.add("card-a");
    view.capture(ui.element, false);
    view.restore(ui.element);
    assert.equal(view.selected.size, 0);
    assert.equal(ui.list.scrollTop, 0);
    assert.equal(ui.focused(), "list");
});

test("opening review queue management loads the current card ahead of the first page", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const open = source.slice(source.indexOf("export const openFlashcardReviewManagement ="),
        source.indexOf("const openFlashcardManagement =")).replace(/^export /, "");
    const start = source.lastIndexOf("void (async () => {", source.indexOf("const pagesToRestore ="));
    const page = source.slice(start, source.indexOf("\n};", start)).replace("void (async", "return (async");
    const compileSnippet = (code: string) => transpileModule(code, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    let input: {offset: number; filters: {context: unknown}; owner: unknown; preserve: boolean} | undefined;
    const openManagement = new Function("FlashcardV2ManagementView", "window", "openFlashcardV2ReviewSetCards",
        compileSnippet(open) + "return openFlashcardReviewManagement;")(
        FlashcardV2ManagementView, {siyuan: {languages: {flashcardManageCards: "Manage"}}},
        (_id: string, _name: string, offset: number, filters: {context: unknown}, _options: unknown, _grouped: boolean,
            owner: unknown, preserve: boolean) => { input = {offset, filters, owner, preserve}; });
    const load = new Function("offset", "owner", "preserve", "isCurrent", "options", "listQuery", "orderedCardIDs", "queryPage",
        "fetchSyncPost", "renderCards", "const filters = {}; " + compileSnippet(page));
    openManagement({cardID: "current", sourceID: "source", queue: true, queueCardIDs: ["first", "current"]});
    assert.ok(input);
    assert.equal(input.preserve, false);
    const first = {card: {id: "first"}};
    const current = {card: {id: "current"}};
    let rendered: unknown[];
    await load(input.offset, input.owner, input.preserve, () => true, {}, {root: input.filters.context}, undefined,
        async () => ({cards: [first], nextOffset: 1, total: 2}),
        async (endpoint: string, request: {query: {root: {children: {value: unknown}[]}}}) => {
            assert.equal(endpoint, "/api/flashcard/queryCards");
            assert.equal(request.query.root.children[0].value, "current");
            assert.deepEqual(request.query.root.children[1], input.filters.context);
            return {code: 0, data: {cards: [current]}};
        },
        (cards: unknown[], nextOffset: number, total: number) => { rendered = [cards, nextOffset, total]; });
    assert.deepEqual(rendered, [[current, first], 1, 2]);
    const orderedCards = ["current", "first", "second"];
    openManagement({cardID: "current", sourceID: "source", queue: true, queueOrder: true, queueCardIDs: orderedCards});
    await load(input.offset, input.owner, input.preserve, () => true, {}, undefined, orderedCards,
        async () => ({cards: [first], nextOffset: 1, total: 2}),
        () => assert.fail("a card filtered out of the queue should not be fetched again"),
        (cards: unknown[], nextOffset: number, total: number) => { rendered = [cards, nextOffset, total]; });
    assert.deepEqual(rendered, [[first], 1, 2]);
});

test("shift selection follows the loaded order in both directions and stops at a changed filter", () => {
    const view = new FlashcardV2ManagementView();
    const order = ["a", "c", "b", "d", "e"];
    view.selectCard("a", true, []);
    view.selectCard("d", true, []);
    view.selectCard("c", true, order);
    assert.deepEqual([...view.selected].sort(), ["a", "b", "c", "d"]);
    view.selectCard("b", false, order);
    assert.deepEqual([...view.selected].sort(), ["a", "c"]);
    view.capture(surface().element, false);
    view.selectCard("e", true, order);
    assert.deepEqual([...view.selected], ["e"]);
});

test("refresh does not steal focus from another dialog", () => {
    const view = new FlashcardV2ManagementView();
    const ui = surface(false);
    view.capture(ui.element, true);
    view.restore(ui.element);
    assert.equal(ui.focused(), "");
});

test("review set batches stay scoped, resolve one title per source, and advance by the query unit", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const queryPage = async");
    const end = source.indexOf("const renderCards =", start);
    const script = transpileModule(source.slice(start, end) + "\nqueryPage;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const members = ["first", "second"].map(id => ({card: {id, sourceID: "shared"}}));
    const summary = {sourceBlockID: "block", sourceTitle: "Title"};
    const listQuery = {version: 1, root: {operator: "predicate", field: "generationStatus", comparator: "notEqual", value: "deleted"}};
    for (const cardTotal of [2, 0, undefined]) {
        const requests: boolean[] = [];
        const queryPage = runInNewContext(script, {
            reviewSetID: "review-set", listQuery, options: {now: 1000}, grouped: true,
            flashcardV2ManagementPageSize: 50, sort: undefined,
            fetchSyncPost: async (route: string, {options}: {options: {groupBySource?: boolean}}) => {
                assert.equal(route, "/api/flashcard/previewReviewSet");
                requests.push(!!options.groupBySource);
                return {code: 0, data: options.groupBySource ? {
                    total: cardTotal === 0 ? 0 : 1, cardTotal,
                    cards: cardTotal === 0 ? [] : members.map(card => ({...card, ...summary})),
                } : {total: 2}};
            },
        });
        const result = await queryPage(0);
        assert.equal(result.total, cardTotal ?? 2);
        assert.equal(result.nextOffset, undefined);
        assert.deepEqual(requests, cardTotal === undefined ? [true, false] : [true]);
    }
    for (const grouped of [false, true]) {
        for (const empty of [true, false]) {
            const requests: string[] = [];
            const page = {cardIDs: empty ? null : ["first", "second"],
                cards: empty ? undefined : members, total: empty ? 50 : 53};
            const queryPage = runInNewContext(script, {
                reviewSetID: "review-set", listQuery, options: {now: 1000}, grouped,
                flashcardV2ManagementPageSize: 50, sort: grouped ? undefined : {sortBy: "due", sortDescending: true},
                fetchSyncPost: async (route: string, payload: {reviewSetID?: string; query: {root: {value: string[]}};
                    options: {offset: number; groupBySource?: boolean; sortBy?: string}}) => {
                    requests.push(route);
                    if (route === "/api/flashcard/previewReviewSet") {
                        assert.equal(payload.reviewSetID, "review-set");
                        assert.equal(payload.query, listQuery);
                        assert.equal(payload.options.groupBySource, grouped);
                        assert.equal(payload.options.offset, 50);
                        assert.equal(payload.options.sortBy, grouped ? undefined : "due");
                        return {code: 0, data: structuredClone(page)};
                    }
                    assert.equal(payload.options.sortBy, undefined);
                    assert.deepEqual(Array.from(payload.query.root.value), ["second"]);
                    return {code: 0, data: {cards: [{...members[1], ...summary}]}};
                },
            });
            const result = await queryPage(50);
            assert.deepEqual(requests, empty ? ["/api/flashcard/previewReviewSet"] :
                ["/api/flashcard/previewReviewSet", "/api/flashcard/queryCards"]);
            assert.deepEqual(Array.from(result.cards), empty ? [] : members.map(card => ({...card, ...summary})));
            assert.equal(result.nextOffset, empty ? undefined : grouped ? 51 : 52);
        }
    }
});

test("management reuses its dialog and groups batch commands in the menu", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const management = source.slice(source.indexOf("const openFlashcardV2ReviewSetCards ="),
        source.indexOf("export const openFlashcardV2Management ="));
    const studyStart = management.indexOf('if (type === "study")');
    const studyEnd = management.indexOf('if (type === "managementLoadMore"', studyStart);
    assert.ok(studyStart >= 0 && studyEnd > studyStart);
    const openTabStart = management.indexOf('if (type === "managementTab" || type === "cleanup")');
    const openTabEnd = management.indexOf('if (type === "managementLayout")', openTabStart);
    assert.ok(openTabStart > 0 && openTabEnd > openTabStart && openTabEnd < studyStart);
    const openSourceStart = management.indexOf("const openPendingSourceInEditor =");
    const openSourceEnd = management.indexOf("const sidebarCounts =", openSourceStart);
    assert.ok(openSourceStart > 0 && openSourceEnd > openSourceStart && openSourceEnd < openTabStart);
    const openPendingSource = management.slice(openSourceStart, openSourceEnd);
    assert.match(openPendingSource, /const action: TProtyleAction\[\] = \[Constants\.CB_GET_FOCUS, Constants\.CB_GET_CONTEXT\]/);
    assert.doesNotMatch(openPendingSource, /Constants\.CB_GET_(?:ROOT)?SCROLL/);
    // 打开编辑器时仅关闭独立弹窗，普通刷新继续复用管理界面。
    assert.match(openPendingSource, /else if \(!owner\.mount\) \{[\s\S]*?dialog\.destroy\(\)/);
    const drawerOpen = management.indexOf('if (drawerCard && type === "drawerOriginal")');
    const drawerEnd = management.indexOf('if ((type === "preview"', drawerOpen);
    assert.doesNotMatch(management.slice(0, openSourceStart) + management.slice(openSourceEnd, openTabStart) +
        management.slice(openTabEnd, drawerOpen) + management.slice(drawerEnd, studyStart) + management.slice(studyEnd),
        /dialog\.destroy\(\)/);
    assert.match(management, /owner\.dialog\.element\.querySelector\("\.card__v2-management"\)\.outerHTML = content/);
    assert.match(management, /if \(!isCurrent\(\)\) \{ return; \}/);
    const reload = management.slice(management.indexOf("const reloadPage ="),
        management.indexOf("const selectMatching =", management.indexOf("const reloadPage =")));
    assert.match(reload, /owner\.view\.refresh\(\)/);
    assert.doesNotMatch(reload, /signal\.aborted/);
    assert.doesNotMatch(management, /<select data-type="batchAction"/);
    assert.match(management, /label: lang\.flashcardReviewState, icon: "iconPause", submenu:/);
    assert.match(management, /label: lang\.flashcardPreset, icon: "iconSettings", submenu:/);
    assert.match(management, /if \(action === "reset"\) \{\s*confirmDialog\(\{\s*titleIcon: "iconRestore",\s*title: window\.siyuan\.languages\.reset,/);
});

test("batch reset waits for confirmation and only submits selected cards in the loaded list", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const applyBatchAction =");
    const end = source.indexOf("const openBatchMenu =", start);
    const script = transpileModule(`${source.slice(start, end)}\napplyBatchAction("reset");`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    let confirm: () => void;
    const requests: unknown[] = [];
    runInNewContext(script, {
        isBatchPending: () => false,
        owner: {}, listenerOptions: {signal: {aborted: false}},
        dialog: {element: {isConnected: true, dataset: {}}},
        createFlashcardV2Operation: () => () => ({operationID: "operation", changedAt: 1000}),
        selectedManagementCards: () => [{card: {id: "selected"}}],
        flashcardV2ManagementBatchSize: 200,
        window: {siyuan: {languages: {reset: "Reset", resetCardTip: "Reset ${x}"}}},
        genUUID: () => "operation", reloadPage: (): void => {},
        confirmDialog: (options: {text: string, confirm: () => void}) => {
            assert.equal(options.text, "Reset 1");
            confirm = options.confirm;
        },
        withFetchTimeout: (request: () => Promise<unknown>) => request(),
        fetchSyncPost: async (_url: string, payload: unknown) => { requests.push(payload); return {code: 0}; },
    });
    assert.equal(requests.length, 0);
    assert.ok(confirm);
    confirm();
    assert.equal(requests.length, 1);
    const request = requests[0] as {cardIDs: string[], action: string};
    assert.deepEqual(Array.from(request.cardIDs), ["selected"]);
    assert.equal(request.action, "reset");
});

test("management exposes desktop actions and puts flag and tag settings beside their filters", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf('<div class="card__v2-management-tools">');
    const tools = source.slice(start, source.indexOf('<label class="card__manage-search', start));
    const lang = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    for (const reviewSetID of ["", "deck"]) {
        for (const policyScope of [undefined, {type: "document"}]) {
            const html = runInNewContext("`" + tools + "`", {window: {siyuan: {languages: lang}}, lang,
                filters: {}, filterCount: 0, reviewSetID, policyScope, owner: {}, escapeHtml, escapeAttr: escapeHtml,
                availableFlashcardV2ReviewResume: () => false});
            const buttons = [...html.matchAll(/<button[^>]*data-type="([^"]+)"[^>]*>/g)];
            const visible = buttons.filter(([tag]) => !tag.includes("fn__none")).map(([, type]) => type);
            assert.ok(visible.includes("cleanup") && visible.includes("conflicts") && visible.includes("managementMore"));
            assert.match(html, new RegExp(`data-type="cleanup"[^>]*aria-label="${escapeAttr(lang.flashcardCleanup)}"[^>]*>${escapeHtml(lang.invalid)}</button>`));
            for (const [type, tip] of [["cleanup", lang.flashcardCleanupScanTip], ["conflicts", lang.flashcardConflictTip]]) {
                const action = buttons.find(([, buttonType]) => buttonType === type)[0];
                assert.ok(action.includes(`title="${escapeAttr(tip)}"`));
                assert.ok(action.includes(`aria-description="${escapeAttr(tip)}"`));
            }
            assert.equal(visible.includes("saveReviewSet"), !reviewSetID);
            assert.equal(visible.includes("scopePolicy"), !!policyScope);
            assert.ok(!visible.includes("batchMenu"));
            assert.doesNotMatch(html, /deckSettings|flagDefinitions|tagDefinitions/);
            assert.doesNotMatch(html, /data-type="batchApply"/);
            assert.doesNotMatch(html, /managementTab/);
        }
    }
    assert.match(source, /if \(\(owner\.filterKey \|\| owner\.pendingEdits\) && !isMobile\(\)\)[\s\S]*?header\.insertAdjacentHTML\("afterend", [\s\S]*?data-type="managementTab"[^>]*aria-label="\$\{escapeAttr\(lang\.openInNewTab\)\}"[^>]*>\s*<svg/);
    const aside = source.indexOf('<aside class="card__manage-sidebar">');
    const sidebar = source.slice(aside, source.indexOf("</aside>", aside));
    assert.deepEqual([...sidebar.matchAll(/\$\{section\("([^"]+)"/g)].map(match => match[1]), ["decks", "status", "flags", "tags"]);
    assert.match(sidebar, /section\("decks"[^\n]*type: "deckSettings"/);
    assert.match(sidebar, /section\("flags"[\s\S]*?type: "flagDefinitions"/);
    assert.match(sidebar, /section\("tags"[^\n]*type: "tagDefinitions"/);
});

test("deck settings stay visible while toggling and scrolling the four filter sections", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const section = source.slice(source.indexOf("const section = (key: string, title:"), source.indexOf("const content = `<div class=\"b3-dialog__content fn__flex-column card__v2-management"));
    const binding = source.slice(source.indexOf('const sidebar = management.querySelector<HTMLElement>(".card__manage-sidebar")'),
        source.indexOf("let listWasHidden ="));
    const styles = (entry: string) => compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (data, desktopCSS) => {
        const style = document.head.appendChild(document.createElement("style"));
        const management = document.body.appendChild(document.createElement("div"));
        management.className = "card__v2-management fn__flex-column";
        management.style.height = "260px";
        const lang = JSON.parse(data.languages);
        const bind = new Function("management", "lang", "window", "escapeAttr", "escapeHtml", data.script);
        const identity = (text: string) => text;
        for (const width of [1080, 375, 320]) {
            style.textContent = (width > 720 ? desktopCSS : data.mobileCSS) + (width === 375 ? data.dark : data.light);
            management.style.fontSize = width === 320 ? "20px" : "";
            management.style.width = width + "px";
            bind(management, lang, {siyuan: {config: {readonly: false}}}, identity, identity);
            const sidebar = management.querySelector<HTMLElement>(".card__manage-sidebar");
            const groups = sidebar.querySelector<HTMLElement>(".card__manage-sections");
            const parent = sidebar.querySelector<HTMLButtonElement>("[data-groups-toggle]");
            const gear = sidebar.querySelector<HTMLButtonElement>('[data-type="deckSettings"]');
            const toggle = sidebar.querySelector<HTMLButtonElement>("[data-section-toggle-all]");
            const sections = [...sidebar.querySelectorAll<HTMLButtonElement>("[data-section-toggle]")];
            const check = (count: number) => {
                const panels = [...sidebar.querySelectorAll<HTMLElement>("[data-section-panel]")];
                const visible = panels.filter(panel => !panel.hidden);
                if (visible.length !== count || sections.some((button, i) => button.getAttribute("aria-expanded") !== String(!panels[i].hidden)) ||
                    toggle.querySelector("use").href.baseVal !== (count === 4 ? "#iconContract" : "#iconExpand") ||
                    toggle.getAttribute("aria-label") !== (count === 4 ? lang.foldAll : lang.expandAll)) {
                    throw Error("Unexpected section state at " + width);
                }
                if (visible.some((panel, i) => i && panel.offsetTop < visible[i - 1].offsetTop + visible[i - 1].offsetHeight)) {
                    throw Error("Overlapping panels");
                }
            };
            if (width < 720) {
                check(0);
                sections[0].click();
                sections[1].click();
                check(1);
                toggle.click();
            }
            check(4);
            groups.scrollTop = groups.scrollHeight;
            const bounds = sidebar.getBoundingClientRect();
            const listBottom = Math.min(bounds.bottom, groups.getBoundingClientRect().bottom);
            if (listBottom - sections[0].parentElement.getBoundingClientRect().bottom < 28) {
                throw Error("No space for sidebar items below the sticky deck header at " + width +
                    ": " + groups.clientHeight + "px for groups, " + gear.offsetHeight + "px for the gear");
            }
            for (const button of [gear, toggle, sidebar.querySelector<HTMLButtonElement>('[data-section-search="decks"]')]) {
                const rect = button.getBoundingClientRect();
                if (!groups.scrollTop || !rect.width || rect.top < bounds.top || rect.bottom > bounds.bottom ||
                    rect.right > bounds.right || getComputedStyle(button).opacity === "0") {
                    throw Error("Hidden sidebar action at " + width);
                }
            }
            toggle.click();
            check(0);
            toggle.click();
            check(4);
            sections[2].click();
            check(3);
            parent.click();
            if (groups.offsetHeight || parent.getAttribute("aria-expanded") !== "false" ||
                !sidebar.querySelector("label").offsetHeight || groups.contains(toggle)) {
                throw Error("Folding groups should leave the global toggle and source grouping visible");
            }
            parent.click();
            check(3);
            if (sections[2].getAttribute("aria-expanded") !== "false" || parent.getAttribute("aria-expanded") !== "true") {
                throw Error("Folding lost the individual section states");
            }
            parent.click();
            toggle.click();
            check(4);
            if (!groups.offsetHeight) { throw Error("Expand all did not open the group"); }
            bind(management, lang, {siyuan: {config: {readonly: true}}}, identity, identity);
            if (management.querySelector('[data-type="deckSettings"]') || !management.querySelector("[data-section-toggle-all]")) {
                throw Error("Unexpected read-only controls");
            }
            const readonlyGroups = management.querySelector<HTMLElement>(".card__manage-sections");
            const layout = {} as typeof import("./flashcardV2ManagementLayout");
            new Function("exports", "require", data.layout)(layout, () => ({escapeAttr: identity, escapeHtml: identity}));
            const tags = readonlyGroups.querySelector<HTMLElement>('[data-section-panel="tags"]');
            tags.lastElementChild.innerHTML = layout.renderFlashcardManagementTagTree([
                {id: "a", name: "Science"}, {id: "b", name: "Botany", parentID: "a"}, {id: "c", name: "Physics", parentID: "a"},
            ], [], new Set(), "Tags");
            const expanded = new Set<string>();
            const refresh = layout.bindFlashcardSidebarSearch(readonlyGroups, expanded, lang.close, new AbortController().signal);
            const search = (key: string, query: string) => {
                readonlyGroups.querySelector<HTMLButtonElement>(`[data-section-search="${key}"]`).click();
                const input = readonlyGroups.querySelector<HTMLInputElement>(`[data-section-panel="${key}"] input`);
                if (document.activeElement !== input || !input.offsetHeight || readonlyGroups.scrollWidth > readonlyGroups.clientWidth) {
                    throw Error("Search field not usable at " + width);
                }
                input.value = query;
                input.dispatchEvent(new Event("input"));
                return input;
            };
            const deckInput = search("decks", " GEO ");
            const results = deckInput.parentElement.lastElementChild;
            results.innerHTML = '<button data-deck-id="1" title="Geography"></button><button data-deck-id="2" title="Biology"></button>';
            refresh();
            if (!results.firstElementChild.clientWidth || results.lastElementChild.clientWidth) { throw Error("Late deck load ignored query"); }
            deckInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
            if (deckInput.offsetHeight || deckInput.value || !results.lastElementChild.clientWidth) { throw Error("Deck search did not reset"); }
            const tagInput = search("tags", "bot");
            const branch = tags.querySelector("details");
            await new Promise(resolve => setTimeout(resolve, 10));
            if (!branch.open || expanded.size || !tags.querySelector('[data-tag-id="b"]').clientWidth ||
                tags.querySelector('[data-tag-id="c"]').clientWidth) { throw Error("Incorrect filtered tag path"); }
            tagInput.value = "missing";
            tagInput.dispatchEvent(new Event("input"));
            if (!tags.querySelector<HTMLElement>('[role="status"]').offsetHeight) { throw Error("Missing empty state"); }
            readonlyGroups.querySelector<HTMLButtonElement>('[data-section-search="tags"]').click();
            if (branch.open || tagInput.value || tagInput.offsetHeight || expanded.size) { throw Error("Tag tree did not reset"); }
        }
        return "ok";
    }, {
        script: transpileModule(`
            const owner = {collapsedSections: new Set()};
            const listenerOptions = {};
            const sidebarID = "test";
            ${section}
            const html = ["decks", "status", "flags", "tags"].map(key => section(key, key, "<div style='height:150px'></div>",
                key === "status" ? undefined : {type: key === "decks" ? "deckSettings" : key, label: key},
                key === "decks" || key === "tags" ? "Search " + key : undefined)).join("");
            management.innerHTML = '<div class="card__manage-workspace"><aside class="card__manage-sidebar">' + groupsHeader +
                '<div class="card__manage-sections" id="test">' + html + '</div><label class="card__v2-checkbox"><input type="checkbox"><span>' +
                lang.flashcardGroupBySource + '</span></label></aside></div>';
            ${binding}
            updateSections();
        `, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText,
        ...browserSources({layout: "src/card/flashcardV2ManagementLayout.ts"}),
        languages: readFileSync("appearance/langs/en.json", "utf8"),
        mobileCSS: styles("mobile"),
        dark: readFileSync("appearance/themes/midnight/theme.css", "utf8"),
        light: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
    }, styles("base"), {show: false, width: 1200, height: 320});
    assert.equal(result.trim(), "ok");
});

test("status and flag filters keep their counts visible across sidebar layouts", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const script = source.slice(source.indexOf("const managementStateFilters ="), source.indexOf("const flashcardManagementQuery ="));
    const languages = JSON.parse(readFileSync("appearance/langs/zh-CN.json", "utf8"));
    const buttons = runInNewContext(transpileModule(script + '\nmanagementStateShortcuts({reviewState: "review", suspended: "true"});', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {window: {siyuan: {languages}}, escapeAttr, escapeHtml, FLASHCARD_LEECH_TAG_ID: "leech"});
    const styles = (entry: string) => compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (data, desktopCSS) => {
        const style = document.head.appendChild(document.createElement("style"));
        const view = document.body.appendChild(document.createElement("div"));
        view.className = "card__v2-management";
        view.innerHTML = '<div class="card__manage-workspace"><aside class="card__manage-sidebar">' +
            '<div class="card__manage-sections" data-stack-sections><div data-section-panel="status">' +
            '<div class="card__manage-statuses">' + data.buttons + '</div></div><div class="card__manage-flags">' +
            '<button type="button" class="b3-button b3-button--text" data-type="managementFlagFilter"><svg></svg><span>旗标</span><small></small></button>'.repeat(8) +
            "</div></div></aside></div>";
        const buttons = Array.from(view.querySelectorAll<HTMLButtonElement>('[data-type="stateShortcut"]'));
        const flags = Array.from(view.querySelectorAll<HTMLButtonElement>('[data-type="managementFlagFilter"]'));
        view.querySelectorAll("small").forEach(count => count.textContent = "≥1,234");
        for (const width of [1180, 375, 320]) {
            style.textContent = width < 720 ? data.mobileCSS : desktopCSS;
            view.style.width = width + "px";
            const columns = width < 720 ? 2 : 1;
            const rects = buttons.map(button => button.getBoundingClientRect());
            if (width >= 720 && (getComputedStyle(buttons[0], "::before").content === "none" ||
                Math.abs(buttons[0].querySelector("span").getBoundingClientRect().left -
                    buttons[1].querySelector("span").getBoundingClientRect().left) > 1)) {
                throw new Error("All status is missing its marker or is out of line");
            }
            for (const [i, rect] of rects.entries()) {
                const count = buttons[i].querySelector("small").getBoundingClientRect();
                const firstCount = buttons[i % columns].querySelector("small").getBoundingClientRect();
                if (!rect.width || !rect.height || rect.top !== rects[i - i % columns].top || rect.left !== rects[i % columns].left ||
                    i >= columns && rect.top < rects[i - columns].bottom || buttons[i].scrollWidth > buttons[i].clientWidth + 1 ||
                    Math.abs(count.right - firstCount.right) > 1 || count.right > rect.right) {
                    throw new Error("Misaligned status at width " + width + ", index " + i);
                }
            }
        }
        style.textContent = desktopCSS;
        document.documentElement.dataset.uiDensity = "compact";
        for (const width of [740, 1180]) {
            view.style.width = width + "px";
            for (const [items, columns, selector] of [[buttons, 3, "span"], [flags, 4, "svg"]] as const) {
                const rects = items.map(button => button.getBoundingClientRect());
                for (const [i, rect] of rects.entries()) {
                    const label = items[i].querySelector(selector).getBoundingClientRect();
                    const count = items[i].querySelector("small");
                    const countRect = count.getBoundingClientRect();
                    if (rect.top !== rects[i - i % columns].top || rect.left !== rects[i % columns].left ||
                        i >= columns && rect.top < rects[i - columns].bottom || !countRect.height || countRect.top < label.bottom ||
                        count.scrollWidth > count.clientWidth + 1 || Math.abs((countRect.left + countRect.right - rect.left - rect.right) / 2) > 1) {
                        throw new Error(`Misaligned compact ${selector} count at ${width}px, index ${i}, count width ${count.clientWidth}/${count.scrollWidth}`);
                    }
                }
            }
        }
        return JSON.stringify(buttons.map(button => [button.querySelector("span").textContent, button.dataset.filterKey,
            button.dataset.filterValue, button.getAttribute("aria-pressed")]));
    }, {buttons, mobileCSS: styles("mobile")}, styles("base"));
    assert.deepEqual(JSON.parse(result.trim()), [
        ["全部", "", "", "false"], ["新卡", "reviewState", "new", "false"], ["旧卡", "reviewState", "review", "true"],
        ["学习", "reviewState", "learning", "false"], ["重学", "reviewState", "relearning", "false"], ["疑难", "leech", "true", "false"],
        ["待编辑", "editLater", "true", "false"], ["已搁置", "buried", "true", "false"], ["已暂停", "suspended", "true", "true"],
        [languages.flashcardDueToday, "today", "due", "false"],
        [languages.flashcardStatisticsTodayReviewed, "today", "reviewed", "false"],
    ]);
});

test("sidebar counts accumulate across pages and match independent status and effective tag filters", () => {
    const counts = new Map<string, number>();
    const thresholds = new Map([["suspend-only", 1], ["disabled", 0]]);
    const now = new Date(2026, 11, 7, 12).getTime();
    countFlashcardManagementPage(counts, [{card: {flag: 3, generationStatus: "active", editLater: {}},
        reviewState: {state: "review", suspended: true, buriedUntil: now + 3, lapses: 1, due: now, lastReview: now - 10},
        effectivePriority: "learning", effectivePresetID: "suspend-only", effectiveTagIDs: ["tag-a", "tag-a"]}], now, thresholds);
    countFlashcardManagementPage(counts, [{card: {flag: 0, generationStatus: "active"},
        reviewState: {state: "new", suspended: false, buriedUntil: now, lapses: 20, due: now},
        effectivePriority: "unset", effectivePresetID: "disabled", effectiveTagIDs: ["tag-a", "tag-b", "leech"]}], now, thresholds);
    assert.equal(counts.get("status:all"), 2);
    for (const state of ["review", "new", "suspended", "buried", "editLater", "leech", "due", "reviewed"]) {
        assert.equal(counts.get("status:" + state), 1);
    }
    assert.equal(counts.get("flag:0"), 1);
    assert.equal(counts.get("flag:3"), 1);
    assert.equal(counts.get("tag:tag-a"), 2);
    assert.equal(counts.get("tag:tag-b"), 1);
    assert.equal(counts.get("tag:leech"), 1);
});


test("management titles identify the document or deck without interpreting replacement tokens in names", () => {
    const lang = {flashcardManageDocumentTitle: "Manage flashcards in document: ${name}",
        flashcardManageDeckTitle: "Manage flashcards in deck: ${name}"};
    const name = "A & B <$&>";
    assert.equal(flashcardManagementTitle(name, "document", lang), "Manage flashcards in document: " + name);
    assert.equal(flashcardManagementTitle(name, "deck", lang), "Manage flashcards in deck: " + name);
    assert.equal(flashcardManagementTitle("Manage flashcards", undefined, lang), "Manage flashcards");
    assert.equal(flashcardManagementTitle("Manage flashcards", "notebook", lang), "Manage flashcards");
});

test("notebook entry keeps its initial scope but uses the stable management title", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("export const openFlashcardV2ManagementByNotebook ="),
        source.indexOf("export const openFlashcardV2ManagementByBlocks =")).replace("export const", "const");
    let args: unknown[];
    runInNewContext(transpileModule(`${snippet}\nopenFlashcardV2ManagementByNotebook("notebook-a");`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {languages: {manage: "Manage", flashcardManageCards: "Manage flashcards"}}},
        ensureFlashcardV2: (callback: () => void) => callback(),
        openFlashcardManagement: (...values: unknown[]) => { args = values; },
    });
    assert.equal(args[1], "Manage flashcards");
    assert.equal((args[3] as {notebookID: string}).notebookID, "notebook-a");
    assert.equal(args[2], "notebook:notebook-a");
});

test("management restores filters per entry and clearing them keeps the fixed scope", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const filterCount = source.slice(source.indexOf("const flashcardManagementFilterCount ="),
        source.indexOf("const openFlashcardV2ReviewSetEditor ="));
    const helpers = source.slice(source.indexOf("const openFlashcardManagement ="), source.indexOf("export const mountFlashcardManagement =")) +
        source.slice(source.indexOf("const saveFlashcardManagementFilters ="), source.indexOf("const openFlashcardV2ReviewSetCards ="));
    const storage = {flashcards: {groupBySource: true, managementSort: {sortBy: "createdAt", sortDescending: true}, managementFilters: {
        global: {flag: "2", deckIDs: ["a", "b"]},
        "notebook:fixed": {content: "find me", notebookID: "other"},
    }}};
    let filters: Record<string, unknown>;
    let owner: unknown;
    const [open, save] = runInNewContext(transpileModule(
        filterCount + helpers + "\n[openFlashcardManagement, saveFlashcardManagementFilters];", {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText, {
        window: {siyuan: {storage, config: {flashcard: {managementOpenMode: 0}}}},
        isMobile: () => false,
        Constants: {LOCAL_FLASHCARD: "flashcards"},
        normalizeFlashcardManagementSort,
        FlashcardV2ManagementView,
        setStorageVal: (key: keyof typeof storage, value: typeof storage.flashcards) => assert.equal(storage[key], value),
        openFlashcardV2ReviewSetCards: (_id: string, _name: string, _offset: number, value: typeof filters,
            _options: unknown, _grouped: unknown, currentOwner: unknown) => { filters = value; owner = currentOwner; },
    });
    open("", "Manage", "notebook:fixed", {notebookID: "fixed"});
    assert.equal(filters.content, "find me");
    assert.equal(filters.notebookID, "fixed");
    save(owner, {notebookID: "fixed"});
    assert.equal(storage.flashcards.managementFilters["notebook:fixed"], undefined);
    assert.equal(storage.flashcards.managementFilters.global.flag, "2");
    assert.equal(storage.flashcards.groupBySource, true);
    open("", "Manage", "global");
    assert.deepEqual(filters.deckIDs, ["a", "b"]);
    open("c", "Deck", "global");
    assert.equal(filters.deckIDs, undefined);
    assert.deepEqual(storage.flashcards.managementFilters.global.deckIDs, ["a", "b"]);
    open("", "Manage", "notebook:fixed", {notebookID: "fixed"});
    assert.deepEqual((owner as {sort?: unknown}).sort, {sortBy: "createdAt", sortDescending: true});
    assert.equal(filters.content, undefined);
    assert.equal(filters.notebookID, "fixed");
});

test("management opens directly in the chosen container and only queries cards after mounting", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const helpers = source.slice(source.indexOf("const openFlashcardManagement ="), source.indexOf("const openFlashcardManagementTab ="))
        .replace("export const", "const");
    const flashcard = {managementOpenMode: 1, openMode: 0};
    let mobile = false;
    let available = true;
    const tabs: unknown[] = [];
    const views: unknown[][] = [];
    const [open, mount] = runInNewContext(transpileModule(helpers + "\n[openFlashcardManagement, mountFlashcardManagement];", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config: {flashcard}, languages: {flashcardManageDocumentTitle: "Manage ${name}"}, storage: {}}},
        Constants: {LOCAL_FLASHCARD: "flashcards"}, isMobile: () => mobile, flashcardManagementTitle,
        ensureFlashcardV2: (callback: () => void) => callback(), FlashcardV2ManagementView, normalizeFlashcardManagementSort,
        openFlashcardManagementTab: async (data: unknown) => { tabs.push(data); return available; },
        openFlashcardV2ReviewSetCards: (...args: unknown[]) => views.push(args),
    });
    const scope = {context: {value: "doc"}};
    const scopeSwitch = {documentID: "doc"};
    await open("", "Notes", "roots:doc", scope, undefined, undefined, scopeSwitch);
    assert.equal(tabs.length, 1);
    assert.equal(views.length, 0);
    const host = {signal: new AbortController().signal};
    mount(tabs[0], host);
    assert.equal(tabs.length, 1);
    assert.equal(views.length, 1);
    assert.equal((views[0][3] as typeof scope).context, scope.context);
    const owner = views[0][6] as {mount: unknown; filterKey: string; scopeSwitch: unknown};
    assert.equal(owner.mount, host);
    assert.equal(owner.filterKey, "roots:doc");
    assert.equal(owner.scopeSwitch, scopeSwitch);

    available = false;
    await open("", "Manage", "global");
    assert.equal(tabs.length, 2);
    assert.equal(views.length, 2);
    mobile = true;
    await open("", "Manage", "global");
    mobile = false;
    flashcard.managementOpenMode = 0;
    flashcard.openMode = 1;
    await open("", "Manage", "global");
    assert.equal(tabs.length, 2);
    assert.equal(views.length, 4);
});

test("the source preview ignores a superseded request and a response after the management page closes", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("let sourcePreviewRequest = 0");
    const end = source.indexOf("const loadGroupNumbers =", start);
    const script = transpileModule(source.slice(start, end) + "\nshowSourcePreview;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const controller = new AbortController();
    const requests: Array<{id: string; complete: (dom: string) => void}> = [];
    let sanitized = "";
    const body = {
        textContent: "",
        childElementCount: 0,
        set innerHTML(value: string) {
            this.textContent = value;
            this.childElementCount = value ? 1 : 0;
        },
    };
    const open = runInNewContext(script, {
        sourcePreview: {classList: {remove: () => {}}, querySelector: () => ({textContent: ""})}, sourcePreviewBody: body,
        sourceDetails: {innerHTML: ""}, management: {dataset: {}}, owner: {showAnswer: true}, escapeHtml, reviewStateLabel: () => "Review",
        lang: {loading: "Loading", flashcardInheritedPreset: "Inherit: ${name}", default: "Default"},
        managementOptions: {presets: []}, tagNames: new Map(),
        deck: {querySelectorAll: (): never[] => []}, loadFlashcardManagementText() {},
        listenerOptions: {signal: controller.signal},
        window: {siyuan: {languages: {loading: "Loading", emptyContent: "Empty"}},
            DOMPurify: {sanitize: (value: string) => { sanitized = value; return value; }}},
        fetchPost: (url: string, {id}: {id: string}, callback: (response: {data: {dom: string}}) => void) => {
            if (url !== "/api/block/getBlockDOM") { return Promise.resolve(); }
            return new Promise<void>(resolve => requests.push({id, complete: dom => { callback({data: {dom}}); resolve(); }}));
        },
    });
    const card = (id: string) => ({card: {id}, sourceBlockID: id,
        reviewState: {due: 0, scheduledDays: 0, reps: 0, difficulty: 0, stability: 0, lapses: 0}});
    open(card("first"));
    open(card("second"));
    requests[0].complete("out of date");
    requests[1].complete("current");
    await Promise.resolve();
    assert.equal(body.textContent, "current");
    assert.equal(sanitized, "current");

    open(card("third"));
    controller.abort();
    requests[2].complete("after close");
    await Promise.resolve();
    assert.equal(body.textContent, "Loading");
    assert.equal(sanitized, "current");
});

const managementRenderers = () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const script = source.slice(source.indexOf("const managedCardMetrics ="),
        source.indexOf("export const confirmFlashcardSourceRemoval =")) +
        source.slice(source.indexOf("const renderManagedCard ="), source.indexOf("const setFlashcardV2ReviewSetMembership ="));
    return runInNewContext(transpileModule(script + "\n[managedCardHeader, renderManagedCards];", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {languages: JSON.parse(readFileSync("appearance/langs/en.json", "utf8"))}},
        escapeAttr: (value: string) => value,
        escapeHtml: (value: string) => value,
        flashcardManagementColumns,
        Constants: {ZWSP: "\u200b"},
        flashcardV2SourceTypeLabels: () => ({qa: "Q&A", "image-occlusion": "Image occlusion"}),
        managementReviewStateLabel: () => "New",
        flashcardV2FlagLabel: () => "Red",
        flashcardV2FlagIcon: () => "iconFlagFilled",
        flashcardFlagStyle: () => "",
    });
};

test("saved management sorting accepts creation time in both directions", () => {
    for (const sortDescending of [true, false]) {
        const sort = {sortBy: "createdAt", sortDescending};
        assert.deepEqual(normalizeFlashcardManagementSort(JSON.parse(JSON.stringify(sort))), sort);
    }
    for (const invalid of [undefined, null, {sortBy: "tags", sortDescending: false}, {sortBy: "createdAt", sortDescending: "true"}]) {
        assert.equal(normalizeFlashcardManagementSort(invalid), undefined);
    }
});

test("grouped and ungrouped management use the same columns with sorting in the ungrouped view", () => {
    const [renderHeader, renderCards] = managementRenderers();
    const result = {
        card: {id: "card-a", sourceID: "source-a", variantKey: "forward", flag: 1},
        sourceType: "qa", sourceTitle: "Source text", effectivePriority: "unset",
        reviewState: {due: 0, reps: 2, scheduledDays: 3, difficulty: 4, stability: 5},
        cardTagIDs: ["tag-a"],
    };
    const tagNames = new Map([["tag-a", "Anatomy"]]);
    const grouped = renderCards([result], true, "", new Set(), [], tagNames);
    const ungrouped = renderCards([result], false, "", new Set(), [], tagNames);
    assert.match(grouped, /card__v2-managed-source" data-source-id="source-a"[\s\S]*data-type="sourceMore"[\s\S]*data-id="card-a"/);
    assert.doesNotMatch(ungrouped, /data-source-id=/);
    for (const rows of [grouped, ungrouped]) {
        assert.doesNotMatch(rows, /data-card-parent/);
        assert.match(rows, /data-management-cell="front"[\s\S]*data-card-front[\s\S]*data-card-back/);
        assert.match(rows, /data-management-cell="due">—<\/span>[\s\S]*data-management-cell="reps">2<\/span>[\s\S]*data-management-cell="interval">3<\/span>[\s\S]*data-management-cell="difficulty">4<\/span>[\s\S]*data-management-cell="stability">5<\/span>/);
        assert.match(rows, /data-management-cell="deck">—/);
        assert.match(rows, /data-management-cell="tags" title="Anatomy"><span>Anatomy<\/span><\/span>/);
    }
    const sort = {sortBy: "due", sortDescending: true};
    const columns = normalizeFlashcardManagementColumns(undefined);
    for (const header of [renderHeader(true, undefined, columns), renderHeader(false, sort, columns)]) {
        assert.match(header, /b3-list-item--header card__v2-managed-header/);
        assert.match(header, /data-management-column="front"/);
        assert.match(header, /data-management-column="deck"/);
        assert.doesNotMatch(header, /data-management-column="(?:parent|back)"/);
        assert.match(header, /data-resize-column[^>]+aria-keyshortcuts=/);
    }
    assert.doesNotMatch(renderHeader(true, undefined, columns), /data-type="sortColumn"/);
    const sortableHeader = renderHeader(false, sort, columns);
    assert.match(sortableHeader, /data-sort-key="due"[^>]*aria-pressed="true"[^>]*><span>Due time<\/span><svg aria-hidden="true"/);
    assert.doesNotMatch(sortableHeader, /b3-button--wrap/);
});

test("management table and card grid share visible results and one incremental loader", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const css = readFileSync("src/assets/scss/business/_flashcard-management.scss", "utf8");
    assert.match(source, /renderFlashcardManagementTagTree\(managementOptions.tags/);
    assert.match(source, /pageEnd\.before\(fragment.content\)/);
    assert.match(source, /pageObserver\.observe\(pageEnd\)/);
    assert.doesNotMatch(source, /data-type="page(?:Previous|Next)"/);
    assert.match(css, /grid-template-columns: var\(--flashcard-management-columns\)/);
    assert.match(css, /position: sticky;\s*inset-block-start: 0/);
    assert.match(css, /\[data-card-layout="gallery"\][\s\S]*min-block-size: 148px/);
});

test("deck cells show all resolved names as text and retain the full title at narrow widths", () => {
    const cell = {title: "", textContent: ""} as HTMLElement;
    const names = new Map([["a", "Anatomy"], ["b", "<Biology>"]]);
    fillFlashcardDeckCell(cell, ["b", "removed", "a"], names);
    assert.equal(cell.textContent, "<Biology> · Anatomy");
    assert.equal(cell.title, cell.textContent);
    fillFlashcardDeckCell(cell, undefined, names);
    assert.equal(cell.textContent, "—");
    assert.equal(cell.title, "");
    assert.deepEqual(normalizeFlashcardManagementColumns([{key: "deck", width: 172}])[0], {key: "deck", width: 172});
});

test("column settings restore known keys, clamp widths, and retain new columns", () => {
    const columns = normalizeFlashcardManagementColumns([
        {key: "tags", width: 999}, {key: "flag", width: 1}, {key: "tags", width: 80},
        {key: "parent", width: 135}, {key: "back", width: 120}, {key: "foreign", width: 120}, {key: "front", width: "200"}, null,
    ]);
    assert.deepEqual(columns.slice(0, 3), [{key: "tags", width: 640}, {key: "flag", width: 40},
        {key: "front", width: undefined}]);
    assert.deepEqual(new Set(columns.map(({key}) => key)), new Set(flashcardManagementColumns.map(({key}) => key)));
    assert.deepEqual(normalizeFlashcardManagementColumns([{key: "front", width: 40}])[0], {key: "front", width: 220});
    assert.deepEqual(normalizeFlashcardManagementColumns([{key: "front", width: 350}])[0], {key: "front", width: 350});
});

test("tag tree opens selected ancestors and includes orphaned or cyclic legacy tags once", () => {
    const html = renderFlashcardManagementTagTree([
        {id: "parent", name: "Parent"}, {id: "middle", name: "Middle", parentID: "parent"},
        {id: "child", name: "Child", parentID: "middle"}, {id: "missing", name: "Detached", parentID: "absent"},
        {id: "a", name: "A", parentID: "b"}, {id: "b", name: "B", parentID: "a"},
    ], ["child"], new Set(), "Tags");
    assert.match(html, /data-management-tag="parent" open[\s\S]*data-management-tag="middle" open/);
    assert.match(html, /data-tag-id="child" aria-pressed="true"/);
    assert.match(html, /xlink:href="#iconTag"/);
    for (const id of ["parent", "middle", "child", "missing", "a", "b"]) {
        assert.equal(html.split('data-tag-id="' + id + '"').length, 2);
    }
});

test("column dividers stay visible and double-click resets only the resized column", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const [renderHeader] = managementRenderers();
    const header = renderHeader(false, undefined, normalizeFlashcardManagementColumns(undefined));
    const output = await runBrowserCase(async (data, css) => {
        document.head.appendChild(document.createElement("style")).textContent = css + data.theme;
        const management = document.body.appendChild(document.createElement("div"));
        management.className = "card__v2-management";
        management.dataset.cardLayout = "table";
        management.innerHTML = '<ul class="b3-list card__v2-management-list">' + data.header + "</ul>";
        const list = management.querySelector("ul");
        const layout = {} as typeof import("./flashcardV2ManagementLayout");
        new Function("exports", "require", data.layout)(layout, () => ({}));
        const columns = layout.normalizeFlashcardManagementColumns([{key: "deck", width: 160}, {key: "front", width: 300}]);
        let saves = 0;
        layout.bindFlashcardManagementColumns(list, columns, () => saves++, new AbortController().signal);
        const grip = list.querySelector<HTMLButtonElement>('[data-management-column="deck"] [data-resize-column]');
        const divider = getComputedStyle(grip, "::before");
        if (parseFloat(divider.width) < 1 || parseFloat(divider.height) < 1 || divider.backgroundColor === "rgba(0, 0, 0, 0)") {
            throw Error("Missing column divider at rest");
        }
        for (const direction of ["ltr", "rtl"]) {
            management.dir = direction;
            const rect = grip.getBoundingClientRect();
            for (const x of [rect.left + 1, rect.right - 1]) {
                if (rect.width < 12 || document.elementFromPoint(x, rect.top + rect.height / 2) !== grip) {
                    throw Error("Clipped resize handle in " + direction);
                }
            }
        }
        grip.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowLeft"}));
        if (columns[0].width !== 168) { throw Error("Unexpected RTL resize"); }
        grip.dispatchEvent(new MouseEvent("dblclick"));
        grip.dispatchEvent(new MouseEvent("dblclick"));
        return JSON.stringify([columns[0].width, columns[1].width, saves]);
    }, {header, theme: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
        ...browserSources({layout: "src/card/flashcardV2ManagementLayout.ts"})},
    compile("src/assets/scss/base.scss", {logger: Logger.silent}).css, {show: false, width: 1280});
    assert.deepEqual(JSON.parse(output), [null, 300, 2]);
});

test("desktop right click opens the card or batch menu and keeps checked rows in sync", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const selection = source.slice(source.indexOf("const refreshSelection ="),
        source.indexOf("owner.refreshBatch ="));
    const contextMenu = source.slice(source.indexOf('management.addEventListener("contextmenu"'),
        source.indexOf('management.addEventListener("keydown"'));
    const script = transpileModule(selection + contextMenu + "return refreshSelection;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const output = await runBrowserCase(async data => {
        const management = document.body.appendChild(document.createElement("div"));
        management.innerHTML = '<button data-type="batchMenu"></button><button data-type="selectMatching"></button><ul><li><input type="checkbox" data-type="selectPage"></li>' +
            ["a", "b", "c"].map(id => '<li class="card__v2-managed-card" data-id="' + id +
                '"><input type="checkbox" data-type="selectCard"><button data-type="more"></button></li>').join("") + "</ul>";
        const list = management.querySelector("ul");
        const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-id]"));
        const selectedCardIDs = new Set(["a", "b"]);
        const opened: string[] = [];
        const open = (menu: string, position: {x: number; y: number}) => opened.push([menu, position.x, position.y].join(":"));
        const refresh = new Function("management", "list", "cards", "selectedCardIDs", "dialog", "lang",
            "isMobile", "isBatchPending", "openBatchMenu", "openCardMenu", "listenerOptions", "owner", "nextOffset", data.script)(
            management, list, cards.map(element => ({card: {id: element.dataset.id}})), selectedCardIDs, {element: management}, {manage: "Manage"},
            () => false, () => false, (_target: HTMLElement, position: {x: number; y: number}) => open("batch", position),
            (_target: HTMLElement, row: HTMLElement, position: {x: number; y: number}) => open(row.dataset.id, position), {}, {}, undefined);
        refresh();
        for (const index of [0, 2, 2]) {
            const card = cards[index];
            card.querySelector("button").dispatchEvent(new MouseEvent("contextmenu", {
                bubbles: true, cancelable: true, clientX: 42, clientY: 70,
            }));
        }
        const selected = cards.filter(card => card.hasAttribute("data-selected")).map(card => card.dataset.id);
        const checked = cards.filter(card => card.querySelector("input").checked).map(card => card.dataset.id);
        const page = list.querySelector<HTMLInputElement>("[data-type=selectPage]");
        return JSON.stringify({opened, selected, checked, page: page.indeterminate,
            toolbar: management.querySelector("[data-type=batchMenu]").textContent});
    }, {script});
    assert.deepEqual(JSON.parse(output), {
        opened: ["batch:42:70", "c:42:70", "c:42:70"], selected: ["c"], checked: ["c"], page: true, toolbar: "Manage (1)",
    });
});

test("management gallery reserves its footer and the table keeps status badges in their column", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const [renderHeader, renderCards] = managementRenderers();
    const header = renderHeader(false, {sortBy: "reps", sortDescending: false}, normalizeFlashcardManagementColumns(undefined));
    const state = {state: "review", suspended: true, due: Date.now(), reps: 2, scheduledDays: 3};
    const base = {card: {id: "qa", sourceID: "a", variantKey: "forward"}, sourceType: "qa",
        sourceTitle: "A long question about spaced repetition ".repeat(8), reviewState: state, effectivePriority: "unset"};
    const rows = renderCards([base, {...base, card: {...base.card, id: "image"}, sourceType: "image-occlusion",
        sourceTitle: "\u200b"}], false);
    const styles = (name: string) => compile("src/assets/scss/" + name + ".scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (data, desktopCSS) => {
        const style = document.head.appendChild(document.createElement("style"));
        const dialog = document.body.appendChild(document.createElement("div"));
        dialog.className = "card__dashboard-dialog";
        const management = dialog.appendChild(document.createElement("div"));
        management.className = "card__v2-management";
        management.style.height = "500px";
        management.innerHTML = '<div class="card__manage-results"><ul class="b3-list fn__flex-1 card__v2-management-list">' +
            data.header + data.rows.repeat(12) + "</ul></div>";
        management.querySelector<HTMLElement>("ul").style.height = "360px";
        const row = management.querySelector<HTMLElement>('[data-id="qa"]');
        row.querySelector("[data-card-back]").textContent = "A long answer with explanations. ".repeat(14);
        const bounds = (selector: string) => row.querySelector(selector).getBoundingClientRect();
        if (management.querySelector('[data-id="image"] [data-card-front]').textContent !== "Image occlusion") {
            throw new Error("Image-only card has no readable title before its image loads");
        }
        for (const width of [380, 1280]) {
            style.textContent = width < 720 ? data.mobileCSS : desktopCSS;
            management.style.width = width + "px";
            management.dataset.cardLayout = "gallery";
            const answer = bounds("[data-card-back]");
            const status = bounds('[data-management-cell="status"]');
            const due = bounds('[data-management-cell="due"]');
            if (!answer.height || !status.height || !due.height || answer.bottom > Math.min(status.top, due.top) + 1 ||
                status.right > due.left + 1 || due.bottom > row.getBoundingClientRect().bottom) {
                throw new Error("Question, answer or footer overlaps at " + width);
            }
        }
        management.dataset.cardLayout = "table";
        management.style.width = "380px";
        style.textContent = data.mobileCSS;
        for (const fontSize of ["", "24px"]) {
            row.style.fontSize = fontSize;
            const checkbox = bounds('[data-type="selectCard"]');
            const prompt = bounds("[data-card-front]");
            const answer = bounds("[data-card-back]");
            if (Math.abs((checkbox.top + checkbox.bottom - prompt.top - prompt.bottom) / 2) > 1 ||
                !answer.height || answer.top < prompt.bottom) {
                throw new Error("Narrow table checkbox is not centered on the prompt");
            }
        }
        row.style.fontSize = "";
        management.style.width = "1280px";
        style.textContent = desktopCSS;
        management.style.setProperty("--flashcard-management-columns", "38px 42px 1fr 78px 64px 80px 70px 90px 98px repeat(4, 64px) 72px");
        ["flag", "front", "deck", "status", "due", "kind", "priority", "reps", "interval", "difficulty", "stability", "tags"].forEach((key, i) =>
            management.style.setProperty("--flashcard-column-" + key, String(i + 2)));
        management.style.setProperty("--flashcard-management-width", "820px");
        row.getBoundingClientRect();
        const due = bounds('[data-management-cell="due"]');
        for (const badge of row.querySelectorAll(".card__v2-managed-badge")) {
            if (badge.getBoundingClientRect().right > due.left) { throw new Error("Status extends into the due date"); }
        }
        const header = management.querySelector(".card__v2-managed-header");
        const captionMiddle = (selector: string) => {
            const bounds = header.querySelector(selector).getBoundingClientRect();
            return (bounds.top + bounds.bottom) / 2;
        };
        if (Math.abs(captionMiddle('[data-management-cell="front"] > span') -
            captionMiddle('[data-sort-key="reps"] > span')) > 1) {
            throw new Error("Sortable and plain header captions are not vertically aligned");
        }
        const emptyAnswer = management.querySelector('[data-id="image"] [data-card-back]');
        management.dataset.answerVisible = "true";
        if (!bounds("[data-card-back]").height || emptyAnswer.getBoundingClientRect().height) {
            throw new Error("Only cards with answer summaries should display an answer");
        }
        management.dataset.answerVisible = "false";
        if (bounds("[data-card-back]").height || emptyAnswer.getBoundingClientRect().height) {
            throw new Error("The answer switch did not hide the summary");
        }
        for (const key of ["deck", "kind", "priority", "due", "reps", "interval", "difficulty", "stability"]) {
            const selector = '[data-management-cell="' + key + '"]';
            const cell = bounds(selector);
            const heading = header.querySelector(selector).getBoundingClientRect();
            if (Math.abs(heading.left - cell.left) > 1 || Math.abs(heading.right - cell.right) > 1) {
                throw new Error("Header and data cell do not align for " + key);
            }
        }
        const center = (node: Node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const rect = range.getBoundingClientRect();
            return (rect.left + rect.right) / 2;
        };
        const reps = header.querySelector('[data-sort-key="reps"] > span');
        const value = row.querySelector('[data-management-cell="reps"]').firstChild;
        if (reps.scrollWidth > reps.clientWidth || Math.abs(center(reps) - center(value)) > 1) {
            throw new Error(`Misaligned numeric header: label ${center(reps)}, value ${center(value)}, width ${reps.clientWidth}/${reps.scrollWidth}`);
        }
        const statusTitle = header.querySelector('[data-management-column="status"] > span');
        const kind = row.querySelector("[data-card-kind]");
        const sortIcon = header.querySelector('[data-sort-key="reps"] > svg');
        const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const tracks = management.style.getPropertyValue("--flashcard-management-columns");
        for (const width of [44, 160]) {
            management.style.setProperty("--flashcard-management-columns",
                `38px 42px 1fr 78px ${width}px 80px ${width}px 90px ${width}px repeat(4, 64px) 72px`);
            await settle();
            for (const text of [statusTitle, reps, kind]) {
                const style = getComputedStyle(text);
                if (style.textOverflow !== "clip" || (style.maskImage !== "none") !== (width === 44)) {
                    throw Error("Unexpected overflow fade for " + text.textContent + " at " + width);
                }
            }
            if (getComputedStyle(sortIcon).maskImage !== "none" || !sortIcon.getBoundingClientRect().width) {
                throw Error("Column text fade affected the sort icon");
            }
        }
        management.style.setProperty("--flashcard-management-columns", tracks);
        management.style.width = "790px";
        const list = management.querySelector("ul");
        list.style.overflow = "auto";
        row.setAttribute("data-selected", "");
        const actions = row.querySelector<HTMLElement>(".card__manage-row-actions");
        const drawer = dialog.appendChild(document.createElement("aside"));
        drawer.className = "card__v2-management-source-preview";
        drawer.style.height = "180px";
        drawer.style.width = "300px";
        drawer.style.setProperty("--b3-font-size", "14px");
        drawer.style.setProperty("--b3-font-size-editor", "36px");
        drawer.innerHTML = '<header class="card__manage-drawer-header">Source preview</header>' +
            '<div class="card__manage-drawer-scroll"><div class="card__manage-drawer-details">' +
            ("<p>Prompt, answer and history</p>".repeat(12)) + "</div><div data-card-source-preview-body>" +
            ("<p>Original content</p>".repeat(12)) + '</div></div><div class="card__manage-drawer-actions">' +
            ["Open", "Suspend", "Set due time", "More"].map(label => '<button class="b3-button">' + label + "</button>").join("") +
            "</div>";
        const drawerActions = drawer.querySelector<HTMLElement>(".card__manage-drawer-actions");
        for (const [surface, editor, expected] of [["#f6f6f6", "#fff", "rgb(246, 246, 246)"],
            ["#2c2c2c", "#1e1e1e", "rgb(44, 44, 44)"]]) {
            dialog.style.setProperty("--b3-theme-surface", surface);
            dialog.style.setProperty("--b3-theme-background", editor);
            if (getComputedStyle(actions).backgroundColor !== expected) {
                throw new Error("Pinned actions use a different surface than the dialog");
            }
            const footer = getComputedStyle(drawerActions);
            if (footer.backgroundColor !== expected || footer.flexShrink !== "0") {
                throw new Error("Source preview actions should stay pinned and match the dialog surface");
            }
        }
        const scroll = drawer.querySelector<HTMLElement>(".card__manage-drawer-scroll");
        const original = scroll.querySelector<HTMLElement>("[data-card-source-preview-body]");
        for (const css of [desktopCSS, data.mobileCSS]) {
            style.textContent = css;
            if (scroll.clientHeight >= scroll.scrollHeight || getComputedStyle(original).fontSize !== "14px") {
                throw new Error("The long details must scroll and use the compact preview font");
            }
            scroll.scrollTop = scroll.scrollHeight;
            const footer = drawerActions.getBoundingClientRect();
            if (footer.top < scroll.getBoundingClientRect().bottom || footer.bottom > drawer.getBoundingClientRect().bottom + 1 ||
                [...drawerActions.children].some(button => button.getBoundingClientRect().bottom > footer.bottom + 1)) {
                throw new Error("Details must keep the full action row visible after scrolling");
            }
        }
        style.textContent = desktopCSS;
        const controls = actions.querySelectorAll("button");
        if (controls.length !== 3 || list.scrollWidth <= list.clientWidth) {
            throw new Error("Expected three visible controls on a horizontally scrollable table");
        }
        for (const direction of ["ltr", "rtl"]) {
            management.dir = direction;
            for (const fraction of [0, 0.5, 1]) {
                list.scrollLeft = (direction === "ltr" ? 1 : -1) * fraction * (list.scrollWidth - list.clientWidth);
                const start = list.getBoundingClientRect().left + list.clientLeft;
                const end = start + list.clientWidth;
                for (const control of controls) {
                    const {left, right, width} = control.getBoundingClientRect();
                    if (!width || left < start - 1 || right > end + 1) {
                        throw new Error(`Clipped row control in ${direction} at ${fraction}: ${left} to ${right}, viewport ${start} to ${end}`);
                    }
                }
            }
        }
        return "Layout verified";
    }, {header, rows, mobileCSS: styles("mobile")}, styles("base"));
    assert.match(result, /Layout verified/);
});

test("image occlusion previews use the matching source image and retain its notebook query", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const sources = browserSources({preview: "src/card/flashcardV2ManagementText.ts", url: "src/util/imageURL.ts",
        ordered: "src/card/flashcardV2OrderedSummary.ts", title: "src/protyle/render/imageTitle.ts", pathName: "src/util/pathName.ts"});
    const output = await runBrowserCase(async data => {
        const local = "assets/Atlas-20261201080000-abcd123.png";
        const external = "https://example.invalid/image.png";
        const dom = '<img src="/' + local + '?box=other" alt="Other"><img src="/' + local + '" data-src="' +
            local + '?box=notebook" alt="\u200b">' +
            '<img src="' + external + '" data-title="Remote diagram">';
        const dependencies: Record<string, unknown> = {
            "../constants": {Constants: {ZWSP: "\u200b"}},
            "./flashcardV2Render": {readFlashcardV2RenderModel: (model: unknown) => model, selectFlashcardV2References: (): unknown[] => []},
            "../util/fetch": {fetchSyncPost: async (route: string, args: {cardID?: string, ids?: string[]}) => {
                if (route.endsWith("getRenderModel")) {
                    return {code: 0, data: {source: {sourceType: "image-occlusion",
                        generationConfig: {assetID: args.cardID === "external" ? external : local + "?box=notebook"}}, references: [] as unknown[], template: {}}};
                }
                if (args.ids?.length !== 1 || args.ids[0] !== "source") { throw new Error("Missing source block request"); }
                return {code: 0, data: {source: dom}};
            }},
        };
        const load = (source: string) => {
            const exports = {};
            new Function("exports", "require", source)(exports, (name: string) => dependencies[name] || {});
            return exports;
        };
        const pathModule = {exports: {}};
        new Function("module", data.path)(pathModule);
        dependencies.path = pathModule.exports;
        dependencies["../util/pathName"] = load(data.pathName);
        dependencies["../util/imageURL"] = load(data.url);
        dependencies["../protyle/render/imageTitle"] = load(data.title);
        dependencies["./flashcardV2OrderedSummary"] = load(data.ordered);
        const {loadFlashcardManagementText} = load(data.preview) as typeof import("./flashcardV2ManagementText");
        const results: Record<string, {front?: string, thumbnail?: string}> = {};
        await loadFlashcardManagementText(["local", "external"].map(id => ({card: {id}, sourceBlockID: "source"})),
            new AbortController().signal, (id, text) => { results[id] = text; });
        return JSON.stringify(results);
    }, {...sources, path: readFileSync(require.resolve("path-browserify"), "utf8")});
    const result = JSON.parse(output.trim());
    assert.equal(result.local.front, "Atlas");
    assert.equal(result.local.thumbnail, "assets/Atlas-20261201080000-abcd123.png?box=notebook&style=thumb");
    assert.equal(result.external.front, "Remote diagram");
    assert.equal(result.external.thumbnail, undefined);
});

test("management document cards use the title for the question and the body for the answer", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const sources = browserSources({preview: "src/card/flashcardV2ManagementText.ts", render: "src/card/flashcardV2Render.ts",
        contract: "src/card/flashcardV2Contract.ts", ordered: "src/card/flashcardV2OrderedSummary.ts"});
    const output = await runBrowserCase(async data => {
        const fixtures = [
            {id: "doc", title: "Plain title", content: '<div data-node-id="paragraph-a">Document body</div>'},
            {id: "rich", title: "  Rich & linked <title>  ", content: '<div data-node-id="paragraph-b">Long body ' + "x".repeat(170) + "</div>"},
            {id: "paragraph", title: "Indexed paragraph text", content: '<div data-node-id="paragraph">Live paragraph text</div>'},
            {id: "untitled", title: "\u200b ", content: '<div data-node-id="paragraph-c">Untitled body</div>'},
            {id: "custom", title: "Custom source title", content: '<div data-node-id="paragraph-d">Template content</div>'},
        ];
        const byID = new Map(fixtures.map(fixture => [fixture.id, fixture]));
        const requests: string[] = [];
        const dependencies: Record<string, object> = {
            "../constants": {Constants: {ZWSP: "\u200b"}},
            "../util/escape": {escapeAttr: String},
            "../util/fetch": {fetchSyncPost: async (route: string, args: {cardID?: string, ids?: string[]}) => {
                requests.push(route);
                switch (route) {
                    case "/api/flashcard/getRenderModel": {
                        const id = args.cardID;
                        return {code: 0, data: {
                            card: {id, variantKey: "legacy-quick"},
                            source: {sourceType: id === "custom" ? "qa" : "block"},
                            schema: {builtinType: id === "custom" ? "qa" : "block-flashcard", fields: [] as unknown[]},
                            template: {frontSpec: {type: "block"}, backSpec: {type: "block"}},
                            references: [{entityType: "block", entityID: id, fieldID: "content", role: "content", sort: 0}],
                        }};
                    }
                    case "/api/block/getBlockDOMs":
                        return {code: 0, data: Object.fromEntries(args.ids.map(id => [id, byID.get(id).content]))};
                    case "/api/block/getBlockBreadcrumb":
                        return {code: 0, data: [{name: "Notebook"}, {name: "Parent document"}, {name: "Source"}]};
                    default:
                        throw new Error("Unexpected request " + route);
                }
            }},
        };
        const load = (source: string) => {
            const exports = {};
            new Function("exports", "require", source)(exports, (name: string) => dependencies[name] || {});
            return exports;
        };
        dependencies["./flashcardV2Contract"] = load(data.contract);
        dependencies["./flashcardV2Render"] = load(data.render);
        dependencies["./flashcardV2OrderedSummary"] = load(data.ordered);
        const {loadFlashcardManagementText} = load(data.preview) as typeof import("./flashcardV2ManagementText");
        const cards = fixtures.map(({id, title}) => ({card: {id}, sourceBlockID: id, sourceTitle: title}));
        const rows: Record<string, {front?: string, back?: string}> = {};
        const details: Record<string, {front?: string, back?: string, parent?: string}> = {};
        await loadFlashcardManagementText(cards, new AbortController().signal, (id, text) => { rows[id] = text; });
        await loadFlashcardManagementText(cards.slice(0, 2), new AbortController().signal, (id, text) => { details[id] = text; }, true);
        return JSON.stringify({rows, details, requests});
    }, sources, "", {show: false});
    const {rows, details, requests} = JSON.parse(output.trim());
    assert.deepEqual(rows, {
        doc: {front: "Plain title", back: "Document body"},
        rich: {front: "Rich & linked <title>", back: "Long body " + "x".repeat(150) + "..."},
        paragraph: {front: "Live paragraph text", back: ""},
        untitled: {front: "Untitled body", back: ""},
        custom: {front: "Template content", back: ""},
    });
    assert.deepEqual(details, {
        doc: {...rows.doc, parent: "Parent document"},
        rich: {...rows.rich, parent: "Parent document"},
    });
    assert.equal(requests.length, 16);
    assert.equal(requests.filter((url: string) => url === "/api/block/getBlockBreadcrumb").length, 2);
});

test("Anki management summaries follow the card template instead of note field order", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const sources = browserSources({preview: "src/card/flashcardV2ManagementText.ts", render: "src/card/flashcardV2Render.ts",
        contract: "src/card/flashcardV2Contract.ts", ordered: "src/card/flashcardV2OrderedSummary.ts"});
    const output = await runBrowserCase(async data => {
        new Function("exports", "module", data.purify)(undefined, undefined);
        const names = ["word", "first", "last", "middle", "empty"];
        const model = {
            card: {id: "test", variantKey: "anki-card:1", variantData: {ord: 0}}, source: {sourceType: "anki"},
            schema: {fields: names.map(id => ({id, name: id}))},
            references: names.map((id, sort) => ({fieldID: id, entityID: id, entityType: "block", sort, role: "field"})),
            template: {
                frontSpec: {type: "anki", fieldIDs: ["word"], markup: "{{word}}"},
                backSpec: {type: "anki", fieldIDs: names, markup: "{{FrontSide}}<hr>{{first}} {{#empty}}skip{{/empty}}{{middle}} {{last}}"},
            },
        };
        const blocks = new Map([["word", "Question"], ["first", "A"], ["middle", "B"], ["last", "C"], ["empty", ""]]);
        const dependencies: Record<string, unknown> = {
            "../constants": {Constants: {ZWSP: "\u200b"}},
            "../util/escape": {escapeAttr: String},
            "../util/fetch": {fetchSyncPost: async (route: string, args: {ids: string[]}) => ({code: 0,
                data: route.endsWith("getRenderModel") ? model : Object.fromEntries(args.ids.map(id => [id, blocks.get(id)]))})},
        };
        const load = (source: string) => {
            const exports = {};
            new Function("exports", "require", source)(exports, (name: string) => dependencies[name] || {});
            return exports;
        };
        dependencies["./flashcardV2Contract"] = load(data.contract);
        dependencies["./flashcardV2Render"] = load(data.render);
        dependencies["./flashcardV2OrderedSummary"] = load(data.ordered);
        const {loadFlashcardManagementText} = load(data.preview) as typeof import("./flashcardV2ManagementText");
        const results: string[][] = [];
        const summarize = () => loadFlashcardManagementText([{card: model.card}], new AbortController().signal, (_, text) => {
            results.push([text.front, text.back]);
        });
        await summarize();
        blocks.set("word", "One {{c1::two::hint}}");
        model.template.frontSpec.markup = "{{cloze:word}}";
        model.template.backSpec.markup = "{{cloze:word}}";
        await summarize();
        return JSON.stringify(results);
    }, {...sources, purify: readFileSync("stage/protyle/js/protyle-html.js", "utf8")}, "", {show: false});
    assert.deepEqual(JSON.parse(output.trim()), [["Question", "A B C"], ["One hint", "One two"]]);
});
