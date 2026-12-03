import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "typescript";
import {escapeHtml} from "../util/escape";
import {getFlashcardV2TagSelection} from "./flashcardV2State";

const harness = (reviewSetID = "", mobile = false) => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const applyBatchAction =");
    const end = source.indexOf('management.addEventListener("contextmenu"', start);
    const busyStart = source.indexOf("const isBatchPending =");
    const busy = source.slice(busyStart, source.indexOf("const refreshSelection =", busyStart));
    const form = readFileSync("src/card/flashcardV2Form.ts", "utf8");
    const operation = form.slice(form.indexOf("export const createFlashcardV2Operation"),
        form.indexOf("// 展开错误字段")).replace("export const", "const");
    let serial = 0;
    let refreshed = 0;
    let errors = 0;
    const requests: Array<{payload: Record<string, unknown>, complete: (saved: boolean, msg?: string) => void}> = [];
    const messages: string[] = [];
    const confirms: Array<{accept: () => void, cancel: () => void; title?: string; text?: string; isDelete?: boolean}> = [];
    const owner: {batchPending?: symbol, membershipSubmission?: {pending: boolean}, refreshBatch?: () => void} = {};
    const element = {isConnected: true, dataset: {dialogClosing: "false"}};
    const signal = {aborted: false};
    const selectedCardIDs = new Set(["a", "b"]);
    const commands = new Map<string, () => void>();
    const forms: Array<[string, string[]]> = [];
    const formOpened = (name: string, ids: string[]) => forms.push([name, Array.from(ids)]);
    const lang = {...JSON.parse(readFileSync("appearance/langs/en.json", "utf8")),
        resetCardTip: "Reset ${x}", flashcardSaveFailed: "failed", removeCard: "Remove flashcard", selected: "Selected"};
    let presentation = "";
    const context = {
        reviewSetID, isMobile: () => mobile, flagDefinitions: [{flag: 2, name: "Blue"}],
        managementOptions: {presets: [{id: "preset", name: "Custom preset"}]},
        flashcardV2FlagLabel: (flag: number) => "flag-" + flag, priorityLabel: (value: string) => value,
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
                if (item.submenu) { item.submenu.forEach(child => this.addItem(child)); }
                else if (item.click) { commands.set(item.label, () => item.click(null, null)); }
            }
            addSeparator() {}
            fullscreen() { presentation = "mobile"; }
            open() { presentation = "desktop"; }
        },
        owner, dialog: {element}, listenerOptions: {signal}, selectedCardIDs,
        cards: [{card: {id: "a"}}, {card: {id: "b"}}],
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
            requests.push({payload, complete: (saved: boolean, msg = "") => resolve({code: saved ? 0 : -1, msg})});
        }),
    };
    const script = transpileModule([operation, busy, source.slice(start, end), "openBatchMenu;"].join("\n"),
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const openMenu = runInNewContext(script, context);
    openMenu({getBoundingClientRect: () => ({left: 0, bottom: 0})});
    const apply = (label = "flag-2") => {
        const click = commands.get(label);
        assert.ok(click, label);
        click();
    };
    return {apply, lang, forms, presentation, owner, requests, confirms, element, signal, selectedCardIDs, messages,
        refreshed: () => refreshed, errors: () => errors};
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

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
        h.apply(h.lang.tag);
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

test("desktop right-click opens the batch menu only on a selected card", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf('management.addEventListener("contextmenu"');
    const end = source.indexOf('management.addEventListener("keydown"', start);
    const snippet = transpileModule(source.slice(start, end), {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    let openCount = 0;
    let rightClick: (input: unknown) => void;
    let prevented = 0;
    const owner: {batchPending?: symbol} = {};
    const button = {};
    runInNewContext(snippet, {
        isBatchPending: () => Boolean(owner.batchPending), listenerOptions: {}, isMobile: () => false, selectedCardIDs: new Set(["selected"]),
        management: {addEventListener: (_type: string, handler: typeof rightClick) => { rightClick = handler; }},
        dialog: {element: {querySelector: () => button}},
        openBatchMenu: (target: object, position: {x: number, y: number}) => {
            assert.equal(target, button);
            assert.equal(position.x, 10);
            assert.equal(position.y, 20);
            openCount++;
        },
    });
    const event = (id: string) => ({target: {closest: () => ({dataset: {id}})}, clientX: 10, clientY: 20,
        preventDefault: () => { prevented++; }, stopPropagation() {}});
    rightClick(event("unselected"));
    assert.equal(prevented, 0);
    rightClick(event("selected"));
    assert.equal(prevented, 1);
    assert.equal(openCount, 1);
    owner.batchPending = Symbol();
    rightClick(event("selected"));
    assert.equal(prevented, 1);
    assert.equal(openCount, 1);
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

test("removing cards asks for confirmation and only submits the checked card IDs", async () => {
    const h = harness();
    h.selectedCardIDs.delete("b");
    h.apply(h.lang.removeCard);
    assert.equal(h.requests.length, 0);
    assert.equal(h.confirms[0].title, "Remove flashcard");
    assert.equal(h.confirms[0].text, "Selected 1");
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
