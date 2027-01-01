import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {escapeHtml} from "../util/escape";
import {getFlashcardV2TagSelection} from "./flashcardV2State";

const harness = (reviewSetID = "", mobile = false, targets = ["a", "b"], conflicts = new Set<string>(), deleted = new Set<string>(), removed = new Set<string>(),
    pending = new Set<string>()) => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const flashcardSourceSelection =");
    const end = source.indexOf('management.addEventListener("contextmenu"', start);
    const busyStart = source.indexOf("const isBatchPending =");
    const busy = source.slice(busyStart, source.indexOf("const refreshSelection =", busyStart));
    const form = readFileSync("src/card/flashcardV2Form.ts", "utf8");
    const operation = form.slice(form.indexOf("export const createFlashcardV2Operation"),
        form.indexOf("// 展开错误字段")).replace("export const", "const");
    let serial = 0;
    let refreshed = 0;
    let errors = 0;
    const requests: Array<{payload: Record<string, unknown>, complete: (saved: boolean, msg?: string, data?: unknown) => void}> = [];
    const messages: string[] = [];
    const confirms: Array<{accept: () => void, cancel: () => void; title?: string; text?: string; isDelete?: boolean}> = [];
    const owner: {
        view: {resetSelectionAnchor: () => void}, batchPending?: symbol, batchProgress?: string,
        membershipSubmission?: {pending: boolean}, refreshBatch?: () => void,
    } = {view: {resetSelectionAnchor() {}}};
    const element = {isConnected: true, dataset: {dialogClosing: "false"}};
    const signal = {aborted: false};
    const selectedCardIDs = new Set(targets);
    const commands = new Map<string, () => void>();
    const items = new Map<string, IMenu>();
    const forms: Array<[string, string[]]> = [];
    const formOpened = (name: string, ids: string[]) => forms.push([name, Array.from(ids)]);
    const lang = {...JSON.parse(readFileSync("appearance/langs/en.json", "utf8")),
        resetCardTip: "Reset ${x}", flashcardSaveFailed: "failed", removeCard: "Remove flashcard", selected: "Selected"};
    let presentation = "";
    const context = {
        openFlashcardV2Preview: (ids: string[], index: number, options: {onPendingChange: () => void}) => {
            assert.equal(index, 0);
            assert.equal(options.onPendingChange, context.reloadPage);
            formOpened("pending", ids);
        },
        refreshFlashcardV2Badges() {}, visibleCards: new Map(),
        reviewSetID, isMobile: () => mobile, flagDefinitions: [{flag: 2, name: "Blue"}],
        managementOptions: {presets: [{id: "preset", name: "Custom preset"}]},
        flashcardV2FlagMenuItems: (_current: number, _definitions: unknown, select: (flag: number) => void) =>
            Array.from({length: 8}, (_, flag) => ({label: "flag-" + flag, icon: "iconFlag", click: () => select(flag)})),
        priorityLabel: (value: string) => value,
        getFlashcardV2TagSelection,
        openFlashcardV2Tags: (_type: string, ids: string[]) => formOpened("tags", ids),
        openFlashcardV2Due: (ids: string[]) => formOpened("due", ids),
        openFlashcardV2Membership: (ids: string[]) => formOpened("membership", ids),
        removeMembership: (ids: string[]) => formOpened("exclude", ids),
        toggleMenu: ({build}: {build: (menu: unknown, session: {show: (display: () => void) => void}) => void}) =>
            build(null, {show: display => display()}),
        Menu: class {
            element = {classList: {add() {}}};
            addItem(item: IMenu) {
                items.set(item.label, item);
                if (item.submenu) { item.submenu.forEach(child => this.addItem(child)); }
                else if (item.click) { commands.set(item.label, () => item.click(null, null)); }
            }
            addSeparator() {}
            fullscreen() { presentation = "mobile"; }
            open() { presentation = "desktop"; }
        },
        owner, dialog: {element}, listenerOptions: {signal}, selectedCardIDs,
        selectedManagementCards: () => targets.filter(id => selectedCardIDs.has(id)).map(id => ({
            sourceStatus: removed.has(id) ? "deleted" : "active",
            card: {id, editLater: pending.has(id) ? {} : undefined, sourceID: id.split("/")[0], generationStatus: deleted.has(id) ? "deleted" : "active"}, hasUnresolvedConflict: conflicts.has(id),
        })),
        flashcardV2ManagementBatchSize: 200,
        lang,
        genUUID: () => `operation-${++serial}`, Date, Symbol, escapeHtml,
        window: {siyuan: {languages: lang, config: {readonly: false}}},
        reloadPage: () => { refreshed++; }, showMessage: (message: string) => { errors++; messages.push(message); },
        confirmDialog: ({confirm, cancel, title, text, isDelete}: {confirm: () => void; cancel: () => void;
            title?: string; text?: string; isDelete?: boolean}) => {
            confirms.push({accept: confirm, cancel, title, text, isDelete});
        },
        withFetchTimeout: (request: () => Promise<unknown>, _signal: unknown, timeout: number) => {
            assert.equal(timeout, 30000);
            return request();
        },
        fetchSyncPost: (_url: string, payload: Record<string, unknown>, _headers: unknown, process: boolean) => new Promise((resolve) => {
            assert.equal(process, false);
            requests.push({payload, complete: (saved: boolean, msg = "", data?: unknown) => resolve({code: saved ? 0 : -1, msg, data})});
        }),
    };
    const removalText = source.slice(source.indexOf("const flashcardRemovalText ="), source.indexOf("export const confirmFlashcardV2RemovalByRoots ="));
    const script = transpileModule([operation, busy, removalText, source.slice(start, end), "({openBatchMenu, openCardMenu});"].join("\n"),
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const {openBatchMenu, openCardMenu} = runInNewContext(script, context);
    const target = {getBoundingClientRect: () => ({left: 0, bottom: 0})};
    openBatchMenu(target);
    const openCard = (id: string, generationStatus = "active") => {
        items.clear();
        commands.clear();
        context.visibleCards.set(id, {card: {id, generationStatus}, reviewState: {}, hasUnresolvedConflict: conflicts.has(id)});
        openCardMenu(target, {dataset: {id}, querySelector: (): null => null});
    };
    const apply = (label = "flag-2") => {
        const click = commands.get(label);
        assert.ok(click, label);
        click();
    };
    return {apply, openCard, config: context.window.siyuan.config, lang, items, forms, presentation, owner, requests, confirms, element, signal, selectedCardIDs, messages,
        refreshed: () => refreshed, errors: () => errors};
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("only an entirely pending, conflict-free selection opens the editing queue in selection order", () => {
    const targets = ["b", "a"];
    const pending = new Set(targets);
    for (const mobile of [false, true]) {
        const h = harness("", mobile, targets, undefined, undefined, undefined, pending);
        h.apply(h.lang.flashcardEditInSequence);
        assert.deepEqual(h.forms, [["pending", targets]]);
        assert.equal(h.requests.length, 0);
        h.config.readonly = true;
        h.apply(h.lang.flashcardEditInSequence);
        assert.equal(h.forms.length, 1);
    }
    for (const h of [
        harness("", false, targets, undefined, undefined, undefined, new Set(["a"])),
        harness("", false, targets, new Set(["a"]), undefined, undefined, pending),
        harness("", false, targets, undefined, new Set(["b"]), undefined, pending),
    ]) {
        assert.ok(!h.items.has(h.lang.flashcardEditInSequence));
    }
});

test("matching cards are updated in bounded batches and conflicted cards are skipped", async () => {
    const ids = Array.from({length: 203}, (_, index) => "card-" + index);
    const h = harness("", false, ids, new Set([ids[0], ids[201]]));
    h.apply(h.lang.flashcardReviewSuspend);
    assert.deepEqual(Array.from(h.requests[0].payload.cardIDs as string[]), ids.slice(1, 201));
    assert.match(h.messages[0], /201.*2/);
    h.requests[0].complete(true);
    await tick();
    assert.deepEqual(Array.from(h.requests[1].payload.cardIDs as string[]), [ids[202]]);
    assert.notEqual(h.requests[0].payload.operationID, h.requests[1].payload.operationID);
    h.requests[1].complete(true);
    await tick();
    assert.equal(h.refreshed(), 1);
});

test("batch menu shows the prototype icons and a short pause label with its explanation", async () => {
    for (const mobile of [false, true]) {
        const {items, lang, apply, requests} = harness("", mobile);
        for (const [label, icon] of [[lang.flashcardTag, "iconTag"], [lang.flashcardEditLater, "iconClock"],
            [lang.flashcardReviewSet, "iconDeck"], [lang.flashcardReviewState, "iconPause"], [lang.setDueTime, "iconCalendar"],
            [lang.flashcardFlag, "iconFlag"], [lang.flashcardPreset, "iconSettings"], [lang.flashcardPriority, "iconUp"],
            [lang.removeCard, "iconTrashcan"], [lang.cancel, "iconClose"]]) {
            assert.equal(items.get(label)?.icon, icon, label);
        }
        const pause = items.get(lang.flashcardReviewSuspend);
        assert.equal(pause?.icon, "iconPause");
        assert.equal(items.has(lang.flashcardSuspendUntilResumed), false);
        const details = {title: ""};
        assert.ok(pause?.bind);
        pause.bind(details as HTMLElement);
        assert.equal(details.title, lang.flashcardSuspendUntilResumed);
        apply(lang.flashcardReviewSuspend);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].payload.action, "suspend");
        requests[0].complete(true);
        await tick();
    }
});

const documentRemoval = () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const action = source.slice(source.indexOf("const flashcardRemovalText ="),
        source.indexOf("export const openFlashcardV2NotebookReviewOptions ="));
    const script = transpileModule(action.replaceAll("export const", "const") + "\nconfirmFlashcardV2RemovalByRoots;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const item = (id: string, sourceBlockID: string, hasUnresolvedConflict?: boolean) => ({
        card: {id, generationStatus: "active"}, sourceStatus: "active", sourceBlockID, hasUnresolvedConflict,
        reviewState: {stateRevisionID: `revision-${id}`},
    });
    const preview = [Array.from({length: 200}, (_, index) => item(`card-${index}`, "removed-block", false)),
        [item("conflict", "other-block", true), item("same-block-conflict", "kept-block", true), item("removable", "kept-block", false)]];
    const searches: Array<{query: unknown, options: {includeInactive: boolean, offset: number}}> = [];
    const changes: unknown[] = [];
    const badges: boolean[] = [];
    const messages: string[] = [];
    const dialogs: Array<{isDelete: boolean; text: string; confirm: () => Promise<boolean>}> = [];
    const config = {readonly: false};
    const lang = {...JSON.parse(readFileSync("appearance/langs/en.json", "utf8")), flashcardSessionSkipped: "Skipped",
        flashcardConflictTip: "Resolve conflicts", flashcardSaveFailed: "Save failed", flashcardLoadFailed: "Load failed",
        emptyContent: "Empty"};
    let fail = true;
    const start = runInNewContext(script, {
        window: {siyuan: {languages: lang, config}}, escapeHtml, genUUID: () => "operation-id",
        ensureFlashcardV2: (ready: () => void) => ready(),
        withFetchTimeout: (request: () => Promise<unknown>) => request(),
        showMessage: (message: string) => messages.push(message),
        refreshFlashcardV2Badges: () => badges.push(true),
        confirmDialog: (dialog: typeof dialogs[number]) => dialogs.push(dialog),
        fetchSyncPost: async (url: string, payload: typeof searches[number]) => {
            if (url === "/api/flashcard/queryCards") {
                searches.push(payload);
                const {includeInactive, offset} = payload.options;
                const cards = includeInactive ? preview[offset / 200] || [] : [item("same-block-conflict", "kept-block", true)];
                return {code: 0, data: {cards}};
            }
            assert.equal(url, "/api/flashcard/manageCards");
            changes.push(JSON.parse(JSON.stringify(payload)));
            return fail ? {code: -1, msg: "<conflict>"} : {code: 0};
        },
    }) as (ids: string[]) => void;
    return {start, item, config, preview, searches, changes, badges, messages, dialogs, succeed: () => { fail = false; }};
};

test("document removal previews all pages and retries only the confirmed cards", async () => {
    const h = documentRemoval();
    const roots = ["parent", "peer", "parent", ""];
    h.start(roots);
    roots.push("child");
    await tick();
    assert.deepEqual(h.searches.map(request => request.options.offset), [0, 200]);
    assert.equal(JSON.stringify(h.searches[0].query), JSON.stringify({version: 1, root: {operator: "and", children: [
        {operator: "predicate", field: "rootID", comparator: "in", value: ["parent", "peer"]},
        {operator: "predicate", field: "generationStatus", comparator: "notEqual", value: "deleted"},
    ]}}));
    assert.equal(h.changes.length, 0);
    assert.equal(h.dialogs.length, 1);
    const [dialog] = h.dialogs;
    assert.equal(dialog.isDelete, true);
    assert.match(dialog.text, /Remove 201 flashcards\?.+Skipped 2/);
    h.config.readonly = true;
    assert.equal(await dialog.confirm(), false);
    assert.equal(h.changes.length, 0);
    h.config.readonly = false;
    assert.equal(await dialog.confirm(), false);
    assert.deepEqual(h.messages, ["&lt;conflict>"]);
    assert.equal(h.badges.length, 0);
    h.succeed();
    assert.equal(await dialog.confirm(), true);
    await tick();
    assert.deepEqual(h.changes[1], h.changes[0]);
    assert.deepEqual(h.changes[1], {operationID: "operation-id", action: "remove",
        changedAt: (h.changes[0] as {changedAt: number}).changedAt,
        cardIDs: [...h.preview[0].map(item => item.card.id), "removable"],
        expectedStateRevisions: Object.fromEntries([...h.preview[0], h.preview[1][2]]
            .map(item => [item.card.id, item.reviewState.stateRevisionID]))});
    assert.deepEqual(h.badges, [true]);
});

test("document removal does not confirm empty scopes or incomplete conflict information", async () => {
    const h = documentRemoval();
    h.start([]);
    assert.equal(h.searches.length, 0);
    for (const [cards, message] of [
        [[], "Empty"], [[h.item("unknown", "block")], "Load failed"],
        [[h.item("conflict", "block", true)], "Resolve conflicts"],
    ] as const) {
        h.preview[0] = [...cards];
        h.start(["doc"]);
        await tick();
        assert.equal(h.messages.at(-1), message);
        assert.equal(h.dialogs.length, 0);
        assert.equal(h.changes.length, 0);
    }
});

test("batch clicks serialize, failed payload retries identity and preserves selection", async () => {
    const h = harness();
    h.apply(); h.apply();
    assert.equal(h.requests.length, 1);
    assert.ok(h.owner.batchPending);
    h.requests[0].complete(false);
    await tick();
    assert.equal(h.owner.batchPending, undefined);
    assert.deepEqual([...h.selectedCardIDs], ["a", "b"]);
    assert.equal(h.errors(), 1);
    h.apply();
    assert.deepEqual(h.requests[1].payload, h.requests[0].payload);
    h.requests[1].complete(true);
    await tick();
    assert.equal(h.refreshed(), 1);
    h.apply();
    assert.notEqual(h.requests[2].payload.operationID, h.requests[1].payload.operationID);
    h.requests[2].complete(true);
    await tick();
});

test("reset confirmation owns lock, cancel releases, repeated accept submits once", async () => {
    const h = harness();
    h.apply(h.lang.reset); h.apply(h.lang.reset);
    assert.equal(h.confirms.length, 1);
    assert.equal(h.requests.length, 0);
    h.confirms[0].cancel();
    assert.equal(h.owner.batchPending, undefined);
    assert.equal(h.errors(), 0);
    h.apply(h.lang.reset);
    h.confirms[1].accept(); h.confirms[1].accept();
    assert.equal(h.requests.length, 1);
    h.confirms[0].cancel();
    assert.ok(h.owner.batchPending, "old cancel must not unlock a new attempt");
    h.requests[0].complete(true);
    await tick();
    assert.equal(h.owner.batchPending, undefined);
});

test("closed or replaced management does not submit old confirmation or revive on response", async () => {
    for (const aborted of [false, true]) {
        const h = harness();
        h.apply(h.lang.reset);
        if (aborted) { h.signal.aborted = true; } else { h.element.dataset.dialogClosing = "true"; }
        h.confirms[0].accept();
        await tick();
        assert.equal(h.requests.length, 0);
        assert.equal(h.owner.batchPending, undefined);
    }
    for (const saved of [false, true]) {
        const h = harness();
        h.apply();
        h.element.isConnected = false;
        h.requests[0].complete(saved);
        await tick();
        assert.equal(h.refreshed(), 0);
        assert.equal(h.errors(), 0);
    }
});

test("desktop and mobile menu choices open configuration for just the checked cards", () => {
    for (const mobile of [false, true]) {
        const h = harness("", mobile);
        assert.equal(h.presentation, mobile ? "mobile" : "desktop");
        h.selectedCardIDs.delete("a");
        h.apply(h.lang.flashcardTag);
        h.apply(h.lang.setDueTime);
        h.apply(h.lang.flashcardReviewSet);
        assert.deepEqual(h.forms, [["tags", ["b"]], ["due", ["b"]], ["membership", ["b"]]]);
        assert.equal(h.requests.length, 0);
        const deck = harness("deck", mobile);
        deck.apply(deck.lang.remove);
        assert.deepEqual(deck.forms, [["exclude", ["a", "b"]]]);
    }
});

test("pending membership, empty selection and a replaced page prevent menu commands", () => {
    const h = harness();
    h.owner.membershipSubmission = {pending: true};
    h.apply();
    h.apply(h.lang.setDueTime);
    h.owner.membershipSubmission.pending = false;
    h.selectedCardIDs.clear();
    h.apply();
    h.selectedCardIDs.add("b");
    h.signal.aborted = true;
    h.apply(h.lang.reset);
    h.apply(h.lang.setDueTime);
    h.apply(h.lang.cancel);
    assert.deepEqual([...h.selectedCardIDs], ["b"]);
    assert.equal(h.requests.length, 0);
    assert.equal(h.forms.length, 0);
    assert.equal(h.confirms.length, 0);
});

test("marking selected cards for later editing uses the same atomic batch submission", async () => {
    const h = harness();
    h.selectedCardIDs.delete("b");
    h.apply(h.lang.flashcardEditLater);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.action, "editLater");
    assert.deepEqual(Array.from(h.requests[0].payload.cardIDs as string[]), ["a"]);
    h.requests[0].complete(true);
    await tick();
    assert.equal(h.refreshed(), 1);
});

test("right-click leaves mobile, pending batches and non-card targets alone", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf('management.addEventListener("contextmenu"');
    const end = source.indexOf('management.addEventListener("keydown"', start);
    const snippet = transpileModule(source.slice(start, end), {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    let rightClick: (input: unknown) => void;
    let prevented = 0;
    let pending = false;
    let mobile = true;
    const unexpected = () => { throw new Error("Unexpected card selection or menu"); };
    runInNewContext(snippet, {
        isBatchPending: () => pending, listenerOptions: {}, isMobile: () => mobile, selectedCardIDs: new Set(["selected"]),
        management: {addEventListener: (_type: string, handler: typeof rightClick) => { rightClick = handler; }},
        openBatchMenu: unexpected, openCardMenu: unexpected, refreshSelection: unexpected,
    });
    const event = (id?: string) => ({target: {closest: () => id && {dataset: {id}, querySelector: () => ({})}}, clientX: 10, clientY: 20,
        preventDefault: () => { prevented++; }, stopPropagation() {}});
    rightClick(event("selected"));
    mobile = false;
    pending = true;
    rightClick(event("selected"));
    pending = false;
    rightClick(event());
    assert.equal(prevented, 0);
});

test("a page rebind keeps the owner lock then refreshes the latest live page on success", async () => {
    const h = harness();
    let latestControls = 0;
    h.apply();
    h.signal.aborted = true;
    h.owner.refreshBatch = () => { latestControls++; };
    h.apply();
    assert.equal(h.requests.length, 1);
    h.requests[0].complete(true);
    await tick();
    assert.equal(h.refreshed(), 1);
    assert.equal(latestControls, 1);
    assert.equal(h.owner.batchPending, undefined);
});

test("changing selected cards after failure creates a different operation", async () => {
    const h = harness();
    h.apply();
    h.requests[0].complete(false);
    await tick();
    h.selectedCardIDs.delete("b");
    h.apply();
    assert.notEqual(h.requests[0].payload.operationID, h.requests[1].payload.operationID);
    assert.deepEqual(Array.from(h.requests[1].payload.cardIDs as string[]), ["a"]);
    h.requests[1].complete(true);
    await tick();
});

test("server failure displays its specific message once and escapes markup", async () => {
    const h = harness();
    h.apply();
    h.requests[0].complete(false, "Invalid <preset>");
    await tick();
    assert.deepEqual(h.messages, [escapeHtml("Invalid <preset>")]);
    assert.equal(h.owner.batchPending, undefined);
});

test("single-card removal targets only the menu card and keeps source removal separate", async () => {
    for (const mobile of [false, true]) {
        const h = harness("deck", mobile);
        h.openCard("other");
        const label = h.lang.flashcardReviewRemoveCard;
        assert.ok(h.items.has(h.lang.flashcardRemoveSource));
        assert.equal(h.items.get(label).icon, "iconTrashcan");
        h.apply(label);
        assert.equal(h.confirms[0].title, label);
        assert.equal(h.confirms[0].text, h.lang.flashcardReviewRemoveTip);
        assert.equal(h.confirms[0].isDelete, true);
        h.confirms[0].cancel();
        assert.equal(h.requests.length, 0);
        h.apply(label);
        h.confirms[1].accept();
        h.confirms[1].accept();
        assert.equal(h.requests.length, 1);
        assert.equal(h.requests[0].payload.action, "remove");
        assert.deepEqual(Array.from(h.requests[0].payload.cardIDs as string[]), ["other"]);
        h.requests[0].complete(true);
        await tick();
        assert.equal(h.refreshed(), 1);
        assert.deepEqual([...h.selectedCardIDs], ["a", "b"]);
    }
});

test("single-card removal respects deletion, conflicts, read-only mode and stale confirmations", () => {
    const h = harness("", false, [], new Set(["conflict"]));
    const label = h.lang.flashcardReviewRemoveCard;
    h.openCard("deleted", "deleted");
    assert.ok(!h.items.has(label));
    h.openCard("conflict");
    assert.equal(h.items.get(label).disabled, true);
    h.openCard("active");
    h.apply(label);
    h.config.readonly = true;
    h.confirms[0].accept();
    h.openCard("active");
    assert.equal(h.items.get(label).disabled, true);
    h.config.readonly = false;
    h.openCard("active");
    h.apply(label);
    h.signal.aborted = true;
    h.confirms[1].accept();
    assert.equal(h.requests.length, 0);
    assert.equal(h.owner.batchPending, undefined);
});

test("batch removal counts only cards without conflicts", () => {
    const h = harness("", false, ["a", "b", "c"], new Set(["b"]));
    h.apply(h.lang.removeCard);
    assert.equal(h.confirms[0].text, `Remove 2 flashcards?<br>${h.lang.flashcardReviewRemoveTip}`);
});

test("removing cards asks for confirmation and only submits the checked card IDs", async () => {
    const h = harness();
    h.selectedCardIDs.delete("b");
    h.apply(h.lang.removeCard);
    assert.equal(h.requests.length, 0);
    assert.equal(h.confirms[0].title, "Remove flashcard");
    assert.equal(h.confirms[0].text, `Remove 1 flashcard?<br>${h.lang.flashcardReviewRemoveTip}`);
    assert.equal(h.confirms[0].isDelete, true);
    h.confirms[0].cancel();
    assert.equal(h.requests.length, 0);
    h.apply(h.lang.removeCard);
    h.confirms[1].accept();
    assert.equal(h.requests[0].payload.action, "remove");
    assert.deepEqual(Array.from(h.requests[0].payload.cardIDs as string[]), ["a"]);
    h.requests[0].complete(true);
    await tick();
    assert.equal(h.refreshed(), 1);
});

test("already deleted cards have no batch removal action on desktop and mobile", () => {
    const ids = Array.from({length: 1138}, (_, index) => "deleted-" + index);
    for (const mobile of [false, true]) {
        const h = harness("", mobile, ids, new Set(), new Set(ids));
        assert.equal(h.items.has(h.lang.removeCard), false);
        assert.equal(h.items.has(h.lang.flashcardPurgeSource), false);
    }
});

test("batch removal skips deleted cards before counting and reports progress for each request", async () => {
    const deleted = Array.from({length: 1000}, (_, index) => "deleted-" + index);
    const active = Array.from({length: 201}, (_, index) => "active-" + index);
    const h = harness("", false, [...deleted, ...active], new Set(), new Set(deleted));
    h.apply(h.lang.removeCard);
    assert.equal(h.confirms[0].text, `Remove 201 flashcards?<br>${h.lang.flashcardReviewRemoveTip}` +
        `<br>${h.lang.flashcardDeletedCards} · ${h.lang.flashcardSessionSkipped} 1000`);
    h.confirms[0].accept();
    assert.equal(h.owner.batchProgress, `${h.lang.loading} 0/201`);
    assert.deepEqual(Array.from(h.requests[0].payload.cardIDs as string[]), active.slice(0, 200));
    h.requests[0].complete(true);
    await tick();
    assert.equal(h.owner.batchProgress, `${h.lang.loading} 200/201`);
    assert.deepEqual(Array.from(h.requests[1].payload.cardIDs as string[]), active.slice(200));
    h.requests[1].complete(false);
    await tick();
    assert.equal(h.owner.batchProgress, undefined);
    assert.equal(h.owner.batchPending, undefined);
    assert.match(h.messages[0], /200\/201/);
});

test("source batches preview unselected siblings, skip conflicting sources and use source status", async () => {
    for (const mobile of [false, true]) {
        const h = harness("", mobile, ["a/1", "a/2", "b", "c/1", "c/2"], new Set(["c/2"]),
            new Set(["a/1", "a/2", "b"]), new Set(["b"]));
        h.apply(h.lang.flashcardBatchRemoveSources);
        h.apply(h.lang.flashcardBatchRemoveSources);
        assert.equal(h.requests.length, 1);
        assert.equal(h.requests[0].payload.action, "previewDelete");
        assert.deepEqual(Array.from(h.requests[0].payload.sourceIDs as string[]), ["a"]);
        h.requests[0].complete(true, "", {sourceCount: 1, preview: {token: "a", cardCount: 4, reviewCount: 27}});
        await tick();
        assert.match(h.confirms[0].text, /sources \(1\).*cards \(4\).*records \(27\)/);
        assert.ok(h.confirms[0].text.includes(h.lang.flashcardSessionSkipped + " 2"));
        h.confirms[0].cancel();
        await tick();
        assert.equal(h.selectedCardIDs.size, 5);
        h.apply(h.lang.flashcardBatchPurgeSources);
        assert.equal(h.requests[1].payload.action, "previewPurge");
        assert.deepEqual(Array.from(h.requests[1].payload.sourceIDs as string[]), ["b"]);
        h.requests[1].complete(true, "", {sourceCount: 1, preview: {token: "b", cardCount: 2, reviewCount: 3}});
        await tick();
        assert.match(h.confirms[1].text, /cannot be undone/);
        h.config.readonly = true;
        h.confirms[1].accept();
        await tick();
        assert.equal(h.requests.length, 2);
        assert.equal(h.owner.batchPending, undefined);
    }
});

test("source batches preview the entire selection before confirming and stop on a failed chunk", async () => {
    const ids = Array.from({length: 1138}, (_, i) => "gone-" + i);
    const h = harness("", false, ids, new Set(), new Set(ids), new Set(ids));
    assert.equal(h.items.has(h.lang.flashcardBatchRemoveSources), false);
    h.apply(h.lang.flashcardBatchPurgeSources);
    for (let i = 0; i < 12; i++) {
        const count = i === 11 ? 38 : 100;
        assert.equal(h.confirms.length, 0);
        assert.equal(h.requests[i].payload.action, "previewPurge");
        assert.deepEqual(Array.from(h.requests[i].payload.sourceIDs as string[]), ids.slice(i * 100, i * 100 + count));
        h.requests[i].complete(true, "", {sourceCount: count, preview: {token: "token-" + i, cardCount: count, reviewCount: 1}});
        await tick();
    }
    assert.match(h.confirms[0].text, /records \(12\)/);
    h.confirms[0].accept();
    h.confirms[0].accept();
    await tick();
    assert.equal(h.requests[12].payload.token, "token-0");
    assert.equal(h.requests[12].payload.action, "purge");
    h.requests[12].complete(true, "", {sourceCount: 100});
    await tick();
    assert.equal(h.requests[13].payload.token, "token-1");
    h.requests[13].complete(false, "conflict");
    await tick();
    assert.equal(h.requests.length, 14);
    assert.equal(h.refreshed(), 1);
    assert.equal(h.owner.batchPending, undefined);
    assert.match(h.messages[0], /100\/1138.*conflict/);
});

test("a changed selection or a failed preview never opens the source confirmation", async () => {
    const h = harness();
    h.apply(h.lang.flashcardBatchRemoveSources);
    h.selectedCardIDs.delete("a");
    h.requests[0].complete(true, "", {sourceCount: 2, preview: {token: "ab", cardCount: 2, reviewCount: 0}});
    await tick();
    assert.equal(h.confirms.length, 0);
    assert.equal(h.owner.batchPending, undefined);
    h.apply(h.lang.flashcardBatchRemoveSources);
    h.requests[1].complete(false, "conflict");
    await tick();
    assert.equal(h.confirms.length, 0);
    assert.equal(h.owner.batchPending, undefined);
    assert.equal(h.messages[0], "conflict");
});
