import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {mock, test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isCallExpression, ModuleKind, ScriptTarget, transpileModule, type Node} from "../testSupport/typescript.mjs";

const harness = (id: string, buried = false) => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const file = createSourceFile("session.ts", source);
    let action = "";
    const find = (node: Node) => {
        if (isCallExpression(node) && node.expression.getText(file) === "menu.addItem" &&
            node.arguments[0]?.getText(file).includes('id: "' + id + '"')) {
            action = node.getText(file);
            return;
        }
        node.forEachChild(find);
    };
    find(file);
    assert.ok(action, id);
    const helpers = source.slice(source.indexOf("const runCurrentCardAction ="), source.indexOf("const setCurrentDue ="));
    const script = transpileModule(helpers + action, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    let item: {icon?: string, accelerator?: string, label: string, click: () => void | Promise<void>};
    let confirm: () => void | Promise<boolean>;
    let query: (response: unknown) => void;
    let queryData: {query: {root: {field: string, value: string}}, options: {includeConflicts: boolean}};
    let message = "";
    let notice = "";
    const mutations: Array<{ids: string[], action: string}> = [];
    const history: string[] = [];
    const current = {card: {id: "card", sourceID: "source"}, reviewState: {buriedUntil: buried ? Date.now() + 86400000 : 0, suspended: false}};
    const recordMutation = (ids: string[], action: string) => mutations.push({ids, action});
    const management = readFileSync("src/card/flashcardV2.ts", "utf8");
    const purge = management.slice(management.indexOf("const confirmFlashcardSourcePurge ="),
        management.indexOf("const addPurgeSourceAction ="));
    const purgeRequests: Array<{action: string, sourceID: string, expectedRevision?: string, purgeToken?: string}> = [];
    const state = {
        Constants: {ZWSP: "\u200b"}, managementLifecycle: new AbortController(), renderGeneration: 1, reviewDisposed: false, sourceBlockID: "block",
        initialNewCardIDs: new Set(["card", "sibling", "other"]), deferredCardIDs: ["sibling", "other"],
        invalidateUndo: mock.fn(), weakCards: {restore: mock.fn()}, updateUndoButton: mock.fn(), nextCard: mock.fn(),
        trackReviewWrite: (write: Promise<boolean>) => write, genUUID: () => "op", refreshFlashcardV2Badges: mock.fn(),
        failPurge: false, purgeRequests,
        fetchSyncPost: async (url: string, data: typeof purgeRequests[number]) => {
            assert.equal(url, "/api/flashcard/manageSourceLifecycle");
            purgeRequests.push(data);
            if (data.action === "previewPurgeActive") {
                return {code: 0, data: {sourceRevision: {revisionID: "rev"}, purgePreview: {token: "token", cardCount: 3, reviewCount: 7}}};
            }
            assert.equal(data.action, "purgeActive");
            return {code: state.failPurge ? -1 : 0};
        },
        current, queue: [current] as Array<{card: {id: string, sourceID: string}}>, index: 0, sessionFinished: false, requestPending: false,
        suspendLabel: "Suspend", buried, buryLabel: buried ? "Unbury" : "Bury",
        dialog: {element: {isConnected: true, dataset: {}, querySelector: () => ({innerText: "Current\n prompt\u200b"})}},
        lang: {flashcardReviewHistory: "Review history", flashcardReviewRemoveCard: "Remove card", selected: "Selected"},
        canUseReviewActions: () => !state.requestPending && !state.sessionFinished,
        require: (path: string) => {
            assert.equal(path, "./flashcardV2");
            return {confirmFlashcardSourcePurge: runInNewContext(transpileModule(purge + "\nconfirmFlashcardSourcePurge;", {
                compilerOptions: {target: ScriptTarget.ES2021},
            }).outputText, state), confirmFlashcardSourceRemoval: (id: string, saved: () => void, _signal: unknown, canRemove: () => boolean) => {
                assert.equal(id, "source");
                confirm = () => { if (canRemove()) { saved(); } };
            }};
        },
        notifyFlashcardV2ReviewChange: (type: string) => history.push(type),
        skipManagedSessionCards: (ids: string[], action: string) => mutations.push({ids, action}),
        reviewActionTip: () => ({}), nextLocalDay: () => 86400000,
        setCurrentDue: mock.fn(() => true),
        outline: {toggle: mock.fn(() => true)},
        escapeHtml: (value: string) => value,
        showMessage: (value: string) => { notice = value; },
        openFlashcardV2CardHistory: (id: string) => history.push(id),
        window: {siyuan: {config: {readonly: false, keymap: {general: {
            flashcardBuryCurrent: {custom: "⌥1"}, flashcardSuspendCurrent: {custom: "⌥2"},
            flashcardResetCurrent: {custom: "⌥3"}, flashcardRemoveCurrent: {custom: "⌥4"},
        }}}, languages: {flashcardPurgeSource: "Purge source",
            flashcardPurgeSourceTip: "Cards ${cards}, reviews ${reviews}", reset: "Reset", resetCardTip: "Reset ${x}", flashcardReviewRemoveCard: "Remove card", selected: "Selected",
            flashcardSuspendSource: "Suspend source", flashcardSourceActionCounts: "Process ${affected}, skip ${skipped} due to conflicts",
            flashcardLoadFailed: "Load failed", emptyContent: "Empty"}}},
        menu: {addItem: (value: typeof item) => { item = value; }},
        confirmDialog: (options: {text: string, confirm: () => void}) => {
            message = options.text;
            confirm = options.confirm;
        },
        manageAndSkip: recordMutation,
        manageWithoutSkipping: recordMutation,
        fetchPost: (_url: string, payload: typeof queryData, callback: typeof query) => {
            queryData = payload; query = callback; return Promise.resolve();
        },
    };
    runInNewContext(script, state);
    return {state, mutations, history, item: () => item, click: () => item.click(), confirm: () => confirm(), message: () => message,
        notice: () => notice, queryData: () => queryData,
        query: (ids: string[], conflicted: string[] = [], unknown: string[] = []) => query({data: {cards: ids.map(id => ({
            card: {id, generationStatus: id === "deleted" ? "deleted" : "active"},
            hasUnresolvedConflict: unknown.includes(id) ? undefined : conflicted.includes(id),
        }))}})};
};

test("returning from management restores undo and discards history for excluded cards", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const undo = source.slice(source.indexOf("const updateUndoButton ="), source.indexOf("const canUseReviewActions ="));
    const sync = source.slice(source.indexOf("const syncAfterManagement ="), source.indexOf("const openManagement ="));
    const script = transpileModule(undo + sync + "syncAfterManagement();", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const excluded of [false, true]) {
        const reviewed = {card: {id: "graded"}, sessionCard: {status: "reviewed"}, reviewState: {stateRevisionID: "graded-rev"}};
        const current = {card: {id: "next"}, sessionCard: {status: "queued"}, reviewState: {stateRevisionID: "next-rev"}};
        const undoButton = {disabled: true};
        const reviewHistory: {cardID: string, affectedSiblingIDs: string[]}[] = [{cardID: "graded", affectedSiblingIDs: []}];
        await runInNewContext(script, {
            queue: [reviewed, current], index: 1, undoButton, reviewHistory, requestPending: false,
            managementVisited: true, closeManagementActivity: undefined, retryManagedSkip: undefined,
            reviewDisposed: false, sessionFinished: false, reveals: 0, transferredAnswer: undefined,
            canUseReviewActions: () => true, window: {siyuan: {config: {readonly: false}}},
            answerInputs: (): never[] => [], sessionID: "study", managementLifecycle: new AbortController(),
            flashcardV2ReviewDay: () => ({}), fetchSyncPost: async () => ({
                code: 0, data: {cards: [{...reviewed, undoBlocked: excluded}, current]},
            }),
            refreshFlashcardV2Queue: (): void => {}, notifyDailyLimit: (): void => {}, renderCurrent: (): void => {},
            console, AbortController,
        });
        assert.equal(undoButton.disabled, excluded);
        assert.equal(reviewHistory.length, excluded ? 0 : 1);
    }
});

test("deck edits preserve the revealed answer or advance if the current card leaves the session", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const sync = source.slice(source.indexOf("const syncAfterManagement ="), source.indexOf("const openManagement ="));
    const js = transpileModule(sync + "syncAfterManagement();", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const skipped of [false, true]) {
        const card = {card: {id: "card"}, sessionCard: {status: "queued"}, reviewState: {stateRevisionID: "rev"}};
        const queue = [card];
        const nextCard = mock.fn();
        const renderCurrent = mock.fn();
        const context: Record<string, unknown> = {
            queue, index: 0, renderCurrent, nextCard, managementVisited: true, closeManagementActivity: undefined,
            requestPending: false, reviewDisposed: false, reveals: 1, transferredAnswer: undefined,
            canUseReviewActions: () => true, updateUndoButton() {}, notifyDailyLimit() {}, invalidateUndo() {},
            answerInputs: () => [{value: "answer", checked: true}], sessionID: "study", managementLifecycle: new AbortController(),
            flashcardV2ReviewDay: () => ({}), fetchSyncPost: async () => ({
                code: 0, data: {cards: [{...card, sessionCard: {status: skipped ? "skipped" : "queued"}}]},
            }),
            refreshFlashcardV2Queue: (items: typeof queue, refreshed: typeof queue) => { items[0] = refreshed[0]; },
        };
        await runInNewContext(js, context);
        assert.equal(nextCard.mock.callCount(), skipped ? 1 : 0);
        assert.equal(renderCurrent.mock.callCount(), skipped ? 0 : 1);
        assert.equal(JSON.stringify(context.transferredAnswer), skipped ? undefined :
            JSON.stringify({reveals: 1, values: [{value: "answer", checked: true}]}));
        assert.equal(context.requestPending, false);
    }
});

test("review bury and unbury share the clock icon and keep their respective actions", () => {
    for (const buried of [false, true]) {
        const h = harness("flashcardV2Bury", buried);
        assert.equal(h.item().icon, "iconClock");
        assert.equal(h.item().label, buried ? "Unbury" : "Bury");
        h.click();
        assert.equal(h.mutations[0].action, buried ? "unbury" : "bury");
        assert.deepEqual(Array.from(h.mutations[0].ids), ["card"]);
    }
});

test("review menu displays the current card shortcuts and guards pending or read-only actions", () => {
    for (const [index, id] of ["Bury", "Suspend", "Reset", "RemoveCard"].entries()) {
        const h = harness("flashcardV2" + id);
        assert.equal(h.item().accelerator, "⌥" + (index + 1));
        h.state.requestPending = true;
        h.click();
        h.state.requestPending = false;
        h.state.window.siyuan.config.readonly = true;
        h.click();
        assert.equal(h.message(), "");
        assert.deepEqual(h.mutations, []);
    }
    const h = harness("flashcardV2Suspend");
    h.click();
    h.state.current.reviewState.suspended = true;
    h.click();
    assert.deepEqual(h.mutations.map(item => item.action), ["suspend", "resume"]);
});

test("opening the due date dialog closes the scheduling menu even when the shortcut handler returns true", () => {
    const h = harness("flashcardV2SetDue");
    assert.equal(h.click(), undefined);
    assert.equal(h.state.setCurrentDue.mock.callCount(), 1);
});

test("toggling the outline closes the review menu on success", () => {
    const h = harness("flashcardV2WorkspaceOutline");
    assert.equal(h.click(), undefined);
    assert.equal(h.state.outline.toggle.mock.callCount(), 1);
});

test("review reset requires confirmation and refuses a stale card or ended session", () => {
    for (const stale of [false, true]) {
        const h = harness("flashcardV2Reset");
        h.click();
        assert.equal(h.message(), "Reset 1");
        assert.equal(h.mutations.length, 0);
        if (stale) { h.state.sessionFinished = true; }
        h.confirm();
        assert.equal(h.mutations.length, stale ? 0 : 1);
    }
    const h = harness("flashcardV2Reset");
    h.click();
    h.state.queue = [{card: {id: "another", sourceID: "source"}}];
    h.confirm();
    assert.equal(h.mutations.length, 0);
});

test("review history opens only the card that owns the current menu", () => {
    const h = harness("flashcardV2ReviewHistory");
    h.click();
    assert.deepEqual(h.history, ["card"]);
    h.state.queue = [{card: {id: "another", sourceID: "source"}}];
    h.click();
    assert.deepEqual(h.history, ["card"]);
});

test("removing a card requires confirmation and affects only that card", () => {
    const h = harness("flashcardV2RemoveCard");
    h.click();
    assert.equal(h.message(), "Selected 1");
    assert.equal(h.mutations.length, 0);
    h.confirm();
    assert.deepEqual(Array.from(h.mutations[0].ids), ["card"]);
    assert.equal(h.mutations[0].action, "remove");

    const stale = harness("flashcardV2RemoveCard");
    stale.click();
    stale.state.queue = [{card: {id: "another", sourceID: "source"}}];
    stale.confirm();
    assert.equal(stale.mutations.length, 0);
});

test("purging during review confirms the full scope and advances without writing deleted session cards", async () => {
    const h = harness("flashcardV2PurgeSource");
    const {state} = h;
    state.queue.push({card: {id: "sibling", sourceID: "source"}}, {card: {id: "other", sourceID: "different"}});
    await h.click();
    assert.match(h.message(), /Current prompt.*Cards 3, reviews 7/);
    assert.deepEqual(state.purgeRequests.map(r => r.action), ["previewPurgeActive"]);
    assert.equal(state.nextCard.mock.callCount(), 0);
    state.failPurge = true;
    assert.equal(await h.confirm(), false);
    assert.equal(state.requestPending, false);
    assert.equal(state.queue.length, 3);
    assert.equal(state.invalidateUndo.mock.callCount(), 0);
    state.failPurge = false;
    assert.equal(await h.confirm(), true);
    const submitted = state.purgeRequests[2];
    assert.equal(submitted.sourceID, "source");
    assert.equal(submitted.expectedRevision, "rev");
    assert.equal(submitted.purgeToken, "token");
    assert.equal(state.nextCard.mock.callCount(), 1);
    assert.deepEqual(h.history, ["flashcard-review-card-removed"]);
    assert.equal(h.mutations.length, 0);
    assert.deepEqual(Array.from(state.queue, item => item.card.id), ["other"]);
    assert.deepEqual(state.deferredCardIDs, ["other"]);
    assert.deepEqual([...state.initialNewCardIDs], ["other"]);
    assert.deepEqual(Array.from(state.invalidateUndo.mock.calls[0].arguments[0]), ["card", "sibling"]);
    assert.deepEqual(state.weakCards.restore.mock.calls.map(call => call.arguments[0]), ["card", "sibling"]);
});

test("a stale, closed or read-only review cannot confirm permanent deletion", async () => {
    for (const change of ["readonly", "closed", "rendered", "moved"]) {
        const h = harness("flashcardV2PurgeSource");
        await h.click();
        if (change === "readonly") { h.state.window.siyuan.config.readonly = true; }
        if (change === "closed") { h.state.managementLifecycle.abort(); }
        if (change === "rendered") { h.state.renderGeneration++; }
        if (change === "moved") { h.state.index++; }
        assert.equal(await h.confirm(), false);
        assert.equal(h.state.purgeRequests.length, 1);
        assert.equal(h.state.nextCard.mock.callCount(), 0);
    }
});

test("confirmed source removal skips only that source in the active queue", async () => {
    const h = harness("flashcardV2RemoveSource");
    h.state.queue.push({card: {id: "sibling", sourceID: "source"}}, {card: {id: "other", sourceID: "different"}});
    await h.click();
    assert.equal(h.mutations.length, 0);
    h.state.window.siyuan.config.readonly = true;
    h.confirm();
    assert.equal(h.mutations.length, 0);
    h.state.window.siyuan.config.readonly = false;
    h.state.index = 2;
    h.confirm();
    assert.equal(h.mutations.length, 0);
    h.state.index = 0;
    h.confirm();
    assert.deepEqual(h.history, ["flashcard-review-card-removed"]);
    assert.equal(h.mutations[0].action, "sourceRemoved");
    assert.deepEqual(Array.from(h.mutations[0].ids), ["card", "sibling"]);
});

for (const [id, action] of [["BurySource", "bury"], ["SuspendSource", "suspend"], ["ResetSource", "reset"], ["RemoveSourceCards", "remove"]]) {
    test("source " + action + " confirms the number of remaining cards across decks", () => {
        const h = harness("flashcardV2" + id);
        h.click();
        assert.equal(h.queryData().query.root.field, "sourceID");
        assert.equal(h.queryData().query.root.value, "source");
        assert.equal(h.queryData().options.includeConflicts, true);
        h.query(["card", "sibling-outside-current-deck", "conflicted", "deleted"], ["conflicted", "deleted"]);
        assert.equal(h.message(), "Process 2, skip 1 due to conflicts");
        assert.equal(h.mutations.length, 0);
        h.confirm();
        assert.deepEqual(Array.from(h.mutations[0].ids), ["card", "sibling-outside-current-deck"]);
        assert.equal(h.mutations[0].action, action);
    });
}

test("source actions explain when every card is skipped and refuse unknown conflict status", () => {
    const h = harness("flashcardV2ResetSource");
    h.click();
    h.query(["card", "sibling"], ["card", "sibling"]);
    assert.equal(h.notice(), "Process 0, skip 2 due to conflicts");
    assert.equal(h.message(), "");
    h.click();
    h.query(["card"], [], ["card"]);
    assert.equal(h.notice(), "Load failed");
    assert.equal(h.message(), "");
    assert.deepEqual(h.mutations, []);
});

test("source actions respect read-only mode before lookup and confirmation", () => {
    const h = harness("flashcardV2RemoveSourceCards");
    h.state.window.siyuan.config.readonly = true;
    h.click();
    assert.equal(h.queryData(), undefined);
    h.state.window.siyuan.config.readonly = false;
    h.click();
    h.query(["card"]);
    h.state.window.siyuan.config.readonly = true;
    h.confirm();
    assert.equal(h.mutations.length, 0);
});

test("late source lookup cannot act after switching cards or closing the session", () => {
    const h = harness("flashcardV2SuspendSource");
    h.click();
    h.state.dialog.element.isConnected = false;
    h.query(["card"]);
    assert.equal(h.message(), "");
    assert.equal(h.state.requestPending, false);
    assert.equal(h.mutations.length, 0);
    const stale = harness("flashcardV2SuspendSource");
    stale.click();
    stale.query(["card"]);
    stale.state.queue = [{card: {id: "another", sourceID: "source"}}];
    stale.confirm();
    assert.equal(stale.mutations.length, 0);
});

test("review action hints open explanations without passing the click to the menu action", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const reviewActionTip =");
    const end = source.indexOf("const openPendingEditList =", start);
    const script = transpileModule(source.slice(start, end) + '\nreviewActionTip("Skip", "Only this session");', {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    for (const mobile of [false, true]) {
        let click: (event: {preventDefault(): void; stopPropagation(): void}) => void;
        let close: () => void;
        let prevented = false;
        let stopped = false;
        let dismissed = false;
        const messages: string[] = [];
        const icon = {addEventListener: (type: string, callback: typeof click) => {
            assert.equal(type, "click");
            click = callback;
        }};
        const options = runInNewContext(script, {
            isMobile: () => mobile, escapeHtml: (value: string) => value,
            window: {siyuan: {languages: {close: "Close"}}},
            showTooltip: (text: string, target: unknown) => {
                assert.equal(target, icon);
                messages.push(text);
            },
            AdaptiveDialog: class {
                element = {querySelector: () => ({addEventListener: (_type: string, callback: typeof close) => { close = callback; }})};
                constructor({title, content}: {title: string, content: string}) {
                    assert.equal(title, "Skip");
                    assert.match(content, /Close/);
                    messages.push(content.match(/>Only this session</)[0].slice(1, -1));
                }
                destroy() { dismissed = true; }
            },
        }) as IMenu;
        assert.equal(options.action, "iconInfo");
        assert.equal(options.actionLabel, "Only this session");
        options.bind({
            setAttribute: (attribute: string, value: string) => {
                assert.equal(attribute, "aria-description");
                assert.equal(value, "Only this session");
            },
            querySelector: () => icon,
        } as unknown as HTMLElement);
        click({preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; }});
        assert.deepEqual(messages, ["Only this session"]);
        assert.equal(prevented, true);
        assert.equal(stopped, true);
        if (mobile) {
            close();
            assert.equal(dismissed, true);
        }
    }
});
