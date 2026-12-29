import {AgentRunController} from "./AgentRunController";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";
import {AgentSessionRuns} from "./AgentSessionRuns";
import {AgentMessageQueue} from "./AgentMessageQueue";
import type {AgentPermissionMode, AgentSession, SessionIndexItem} from "./SessionStore";

const compiled = transpileModule(readFileSync("src/layout/dock/agent/AgentChat.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

class SessionRevisionConflict extends Error {}
class AgentHttpError extends Error {
    status = 409;
}

const Constants = {LOCAL_AGENT_PERMISSION_MODE: "local-agent-permission-mode"};

const createChat = (load: (id: string) => Promise<AgentSession>, storage: Record<string, unknown> = {},
    setPermission = async (_id: string, mode: AgentPermissionMode) => mode) => {
    const exports = {} as {AgentChat: {prototype: object}};
    const writes: {key: string; value: unknown}[] = [];
    const watched: string[] = [];
    const network = {failedSubscriptions: 0};
    const errors: string[] = [];
    const stops: {path: string; body: Record<string, unknown>}[] = [];
    let finishWatch: () => void;
    const modelWrites: {scene: string; model: string}[] = [];
    let nextSession = 0;
    const account = {session: "alice:1", defaultModel: ""};
    const messages: string[] = [];
    const store = {
        load, setPermission, init: async (): Promise<SessionIndexItem[]> => [],
        newSessionId: () => `new-${++nextSession}`,
        list: async () => ({sessions: [] as {id: string}[]}),
        removeMany: async (ids: string[]) => ({deleted: ids, running: [] as string[], failed: [] as string[]}),
    };
    runInNewContext(compiled, {
        exports,
        DOMException,
        AbortSignal,
        require: () => ({AgentRunController, AgentHttpError, Constants, AGENT_USER_STOP: "agent-user-stop", Model: class {},
            watchAgentRun: (run: {operationID: string; disconnected?: boolean}) => {
                watched.push(run.operationID);
                if (network.failedSubscriptions > 0) {
                    network.failedSubscriptions--;
                    run.disconnected = true;
                    return Promise.resolve();
                }
                return new Promise<void>(resolve => { finishWatch = resolve; });
            },
            fetchWithAppId: (path: string, request: RequestInit) => {
                stops.push({path, body: JSON.parse(String(request.body))});
                return Response.json({code: 0});
            },
            SessionStore: store, showMessage: (message: string) => messages.push(message),
            setStorageVal: (key: string, value: unknown) => writes.push({key, value}), SessionRevisionConflict,
            getBuiltinAISession: () => account.session,
            getBuiltinAIDefault: () => account.defaultModel,
            saveDefaultAIModel: (scene: string, model: string) => { modelWrites.push({scene, model}); },
            getBuiltinAISelectionScope: () => account.session,
            isBuiltinAIModelID: (id?: string) => Boolean(id?.startsWith("builtin:")),
            getBuiltinAIModels: () => account.defaultModel ? [
                {id: account.defaultModel, label: "SiYuan DeepSeek", capabilities: {text: true}},
            ] : [],
            getUsableAgentModels: () => [{id: "model", name: "Self-configured"}],
            getAgentDefaultModelID: () => "model",
            clearAgentInteractionNotifications: () => {}}),
        window: {
            siyuan: {languages: {agentRunUnconfirmed: "unconfirmed", agentSessionDeleteResult: "${deleted}/${busy}/${failed}"}, storage, config: {ai: {}}},
            setTimeout: (callback: () => void) => { queueMicrotask(callback); return 1; },
            clearTimeout: (): void => undefined,
        },
        document: {hasFocus: () => true},
        console,
    });
    const chat = Object.create(exports.AgentChat.prototype);
    const classList = {add: (): void => undefined, remove: (): void => undefined, toggle: (): void => undefined};
    const attributes = new Set<string>();
    Object.assign(chat, {
        sessionId: "second",
        sessionViewChange: Promise.resolve(),
        notificationDrafts: new Map(),
        sessionRuns: new AgentSessionRuns(),
        sessionErrors: new Map(),
        queuedMessages: new AgentMessageQueue(),
        notifiedSessions: new Set(),
        isStreaming: true,
        runRefreshDelay: 500,
        appendError: (message: string) => errors.push(message),
        mirrorLocked: false,
        pendingRecoverySessionIDs: new Set(),
        disconnectedRuns: new Map(),
        recoveryInFlightSessionIDs: new Set(),
        recoveryCommitTurnIDs: new Map(),
        pendingSessionTitles: new Map(),
        scrollBottomBySession: new Map(),
        host: {},
        messagesContainer: {
            classList,
            scrollTop: 0,
            addEventListener: (): undefined => undefined,
            removeEventListener: (): undefined => undefined,
            querySelectorAll: (): Element[] => [],
        },
        titleElement: {},
        sendBtn: {
            classList,
            setAttribute: (name: string) => attributes.add(name),
            removeAttribute: (name: string) => attributes.delete(name),
        },
        stopBtn: {classList},
        composerHost: {classList},
        modelOptions: [{id: "model"}],
        selectedModel: "model",
        entries: [],
        defaultTitle: "Agent",
        buildEntriesFromSession: (session: AgentSession) => session.entries || [],
        hasComposerInput: () => true,
        isScrolledToBottom: () => true,
    });
    for (const method of ["destroyEditingComposer", "flushTokenUpdate", "cancelTokenUpdate",
        "updateHostRunStatus", "prepareRunViewForDetach", "captureRunView", "captureRunViewState", "renderLoadedSession",
        "rebuildNavMarkers", "scrollToBottom", "removeMirrorPlaceholder", "showMirrorPlaceholder",
        "applyPermissionMode", "applySessionModelIfValid", "updateTokenDisplay", "finishActiveThinking",
        "clearThinking", "observeStickTarget", "flushThinkingStep"]) {
        chat[method] = (): void => undefined;
    }
    return {chat, account, attributes, storage, writes, modelWrites, store, messages, watched, stops, errors, network, finishWatch: () => finishWatch()};
};

test("navigation can leave a conflicted session while other save failures still block it", async () => {
    const {chat} = createChat(async () => null);
    chat.saveSession = async () => { throw new SessionRevisionConflict("revision changed"); };
    await chat.saveSessionBeforeNavigation();
    chat.saveSession = async () => { throw new Error("network unavailable"); };
    await assert.rejects(chat.saveSessionBeforeNavigation(), /network unavailable/);
});

const session = (overrides: Partial<AgentSession> = {}): AgentSession => ({
    id: "first",
    title: "First",
    entries: [{id: "snapshot", type: "snapshot", snapshotID: "snapshot-id"}],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
});

const createPermissionChat = (storage?: Record<string, unknown>,
    setPermission?: (id: string, mode: AgentPermissionMode) => Promise<AgentPermissionMode>) => {
    const fixture = createChat(async id => session({id, permissionMode: "confirm"}), storage, setPermission);
    delete fixture.chat.applyPermissionMode;
    Object.assign(fixture.chat, {
        isStreaming: false,
        permissionButton: {disabled: false, querySelector: (): null => null, setAttribute: () => {}},
        refreshModelOptions: () => {},
        showWelcome: () => {},
        saveSessionBeforeNavigation: async () => {},
    });
    return fixture;
};

test("welcome and new sessions reuse the last approval mode selected in the menu", async () => {
    const f = createPermissionChat();
    await f.chat.initSessions();
    assert.equal(f.chat.permissionMode, "confirm");
    await f.chat.changePermissionMode("allowSession");
    assert.deepEqual(f.writes, [{key: Constants.LOCAL_AGENT_PERMISSION_MODE, value: "allowSession"}]);

    const restarted = createPermissionChat(f.storage);
    await restarted.chat.initSessions();
    assert.equal(restarted.chat.permissionMode, "allowSession");
    await restarted.chat.performSwitchSession("saved");
    assert.equal(restarted.chat.permissionMode, "confirm");
    await restarted.chat.performCreateSession();
    assert.equal(restarted.chat.permissionMode, "allowSession");
    assert.deepEqual(restarted.writes, []);
});

test("session-only approval does not become the approval mode for new sessions", async () => {
    const f = createPermissionChat({[Constants.LOCAL_AGENT_PERMISSION_MODE]: "confirm"});
    f.chat.applyPermissionMode("allowSession");
    await f.chat.performCreateSession();
    assert.equal(f.chat.permissionMode, "confirm");
    assert.deepEqual(f.writes, []);
});

test("new Agent sessions scope a paid default to the current account and historic sessions require selecting it again", async () => {
    const f = createPermissionChat();
    const model = "builtin:deepseek/deepseek-flash";
    f.account.defaultModel = model;
    delete f.chat.refreshModelOptions;
    f.chat.updateModelLabel = () => {};
    await f.chat.initSessions();
    assert.equal(f.chat.selectedModel, model);
    await f.chat.performSwitchSession("saved");
    assert.equal(f.chat.selectedModel, "model");
    assert.equal(f.chat.availableModels().defaultID, "model");
    await f.chat.performCreateSession();
    assert.equal(f.chat.selectedModel, model);
    f.account.session = "bob:2";
    f.chat.refreshModelOptions(true);
    assert.equal(f.chat.selectedModel, "model");
});

test("a late paid catalogue refresh preserves the model explicitly picked in the current Agent view", async () => {
    const f = createPermissionChat();
    delete f.chat.refreshModelOptions;
    f.chat.updateModelLabel = () => {};
    f.chat.checkStreamingMarkdownChanged = () => {};
    f.chat.messagesContainer.querySelector = (): null => null;
    await f.chat.initSessions();
    f.chat.modelPickedForView = true;
    f.account.defaultModel = "builtin:deepseek/deepseek-flash";
    f.chat.checkConfigChanged();
    assert.equal(f.chat.selectedModel, "model");
    assert.equal(f.chat.availableModels().defaultID, f.account.defaultModel);
});

test("the Agent remembers explicit choices and restores the saved model once the startup account is available", async () => {
    const f = createPermissionChat();
    const model = "builtin:deepseek/deepseek-flash";
    f.account.session = "";
    delete f.chat.refreshModelOptions;
    f.chat.updateModelLabel = () => {};
    f.chat.checkStreamingMarkdownChanged = () => {};
    f.chat.messagesContainer.querySelector = (): null => null;
    await f.chat.initSessions();
    assert.equal(f.chat.selectedModel, "model");
    f.account.session = "alice:1";
    f.account.defaultModel = model;
    f.chat.checkConfigChanged();
    assert.equal(f.chat.selectedModel, model);
    assert.deepEqual(f.modelWrites, []);
    f.chat.chooseModel("model");
    assert.deepEqual(f.modelWrites, [{scene: "agent", model: "model"}]);
});

test("an existing session remembers the selected mode after the kernel accepts it", async () => {
    let confirmChange: (mode: AgentPermissionMode) => void;
    const f = createPermissionChat({[Constants.LOCAL_AGENT_PERMISSION_MODE]: "allowSession"}, async (id, mode) => {
        assert.equal(id, "second");
        assert.equal(mode, "confirm");
        return new Promise(resolve => {confirmChange = resolve;});
    });
    f.chat.entries = session().entries;
    f.chat.applyPermissionMode("allowSession");
    const changed = f.chat.changePermissionMode("confirm");
    assert.equal(f.chat.permissionButton.disabled, true);
    assert.deepEqual(f.writes, []);
    confirmChange("confirm");
    await changed;
    assert.equal(f.chat.permissionButton.disabled, false);
    assert.equal(f.chat.permissionMode, "confirm");
    assert.deepEqual(f.writes, [{key: Constants.LOCAL_AGENT_PERMISSION_MODE, value: "confirm"}]);
});

test("a completed local run restores regenerate controls after the final stream event", async () => {
    const {chat} = createChat(async () => session());
    chat.sessionId = "first";
    let hidden = false;
    const button = {classList: {toggle: (name: string, value: boolean) => {
        assert.equal(name, "fn__none");
        hidden = value;
    }}};
    chat.messagesContainer.querySelectorAll = (selector: string) => selector === ".agent-chat__regenerate" ? [button] : [];
    const run = chat.sessionRuns.begin("first");
    chat.abortController = run.controller;
    chat.setStreaming(true);
    assert.equal(hidden, true);

    chat.setStreaming(false);
    assert.equal(hidden, true);
    await chat.runController.finish(run);

    assert.equal(chat.isCurrentSessionRunning(), false);
    assert.equal(hidden, false);
});

test("only normal foreground completion attempts to continue its message queue", async () => {
    for (const normal of [false, true]) {
        const {chat} = createChat(async () => session());
        let sends = 0;
        chat.sendQueuedMessage = async () => { sends++; };
        const run = chat.sessionRuns.begin("second");
        run.finishedNormally = normal;
        await chat.runController.finish(run);
        assert.equal(sends, normal ? 1 : 0);
    }
    const {chat} = createChat(async () => session());
    let sends = 0;
    chat.sendQueuedMessage = async () => { sends++; };
    const run = chat.sessionRuns.begin("first");
    run.finishedNormally = true;
    await chat.runController.finish(run);
    assert.equal(sends, 0);
});

test("notification navigation preserves rich drafts and unfinished user-message edits per session", async () => {
    const {chat} = createChat(async id => session({id}));
    const original = {text: "First draft", blockHTML: "<p>First draft</p>", references: [{id: "block", title: "Block"}]};
    const edit = {text: "Edited message", blockHTML: "<p>Edited</p>", references: [] as {id: string; title: string}[]};
    let data = original;
    Object.assign(chat, {
        sessionId: "first", isStreaming: false, currentTurnID: "", preserveNotificationDrafts: true,
        notificationDrafts: new Map(), editingUserEntryID: "user", editingComposer: {getSendData: () => edit},
        composer: {getSendData: () => data, setData: (value: typeof original) => { data = value; },
            clearHistory: () => {}, restoreHistory: () => {}, isUploading: () => false},
        saveSession: async () => {},
        destroyEditingComposer: () => { chat.editingComposer = null; chat.editingUserEntryID = ""; },
        restorePendingEditDraft: () => {},
    });
    await chat.performSwitchSession("second");
    assert.equal(data.text, "");
    data = {text: "Second draft", blockHTML: "<p>Second</p>", references: []};
    await chat.performSwitchSession("first");
    assert.equal(data, original);
    assert.equal(chat.pendingEditDraft.entryID, "user");
    assert.equal(chat.pendingEditDraft.data, edit);
    await chat.performSwitchSession("second");
    assert.equal(data.text, "Second draft");
});

test("batch deletion keeps busy and failed drafts and leaves the current queue running", async () => {
    const {chat, store, messages} = createChat(async () => null);
    chat.queuedMessages.add("second", {id: "pending"});
    for (const id of ["first", "second", "failed", "remote"]) {
        chat.notificationDrafts.set(id, {});
    }
    store.removeMany = async ids => {
        assert.deepEqual(Array.from(ids), ["first", "failed", "remote"]);
        return {deleted: ["first"], running: ["remote"], failed: ["failed"]};
    };
    await chat.deleteSessions(["first", "second", "failed", "remote"]);
    assert.equal(chat.sessionId, "second");
    assert.equal(chat.queuedMessages.isPaused("second"), false);
    assert.deepEqual(Array.from(chat.notificationDrafts.keys()), ["second", "failed", "remote"]);
    assert.deepEqual(messages, ["1/2/1"]);
});

test("a successful batch resets the deleted view once before switching to a survivor", async () => {
    for (const survivor of ["third", ""]) {
        const {chat, store} = createChat(async () => null);
        chat.isStreaming = false;
        chat.entries = [{id: "old"}];
        chat.showWelcome = () => {};
        store.list = async () => ({sessions: survivor ? [{id: survivor}] : []});
        chat.performSwitchSession = async (id: string) => {
            assert.equal(chat.entries.length, 0);
            assert.equal(chat.sessionId, "new-1");
            chat.sessionId = id;
        };
        await chat.deleteSessions(["second", "first"]);
        assert.equal(chat.sessionId, survivor || "new-1");
        assert.equal(chat.entries.length, 0);
    }
});

test("a remote batch refreshes once and resets only a deleted current view", () => {
    const {chat} = createChat(async () => null);
    chat.isStreaming = false;
    let refreshes = 0;
    let resets = 0;
    chat.sessionPanel = {refresh: () => { refreshes++; }};
    chat.handleCurrentSessionDeleted = () => { resets++; };
    chat.onWsMessage({cmd: "agentSessionChanged", data: {action: "delete", sessionIDs: ["first"]}});
    assert.equal(resets, 0);
    chat.onWsMessage({cmd: "agentSessionChanged", data: {action: "delete", sessionIDs: ["second", "third"]}});
    assert.equal(resets, 1);
    assert.equal(refreshes, 2);
});

test("session pin notifications refresh the list without disturbing conversations or drafts", () => {
    const {chat} = createChat(async () => { throw new Error("pinning must not reload the conversation"); });
    let refreshes = 0;
    chat.sessionPanel = {refresh: () => { refreshes++; }};
    chat.reloadFromDisk = () => { throw new Error("pinning must not redraw the conversation"); };
    for (const streaming of [false, true]) {
        chat.isStreaming = streaming;
        chat.onWsMessage({cmd: "agentSessionChanged", data: {sessionID: "second", action: "pin"}});
        chat.onWsMessage({cmd: "agentSessionChanged", data: {sessionID: "first", action: "pin"}});
    }
    assert.equal(refreshes, 4);
});

test("a background turn ending during a session switch releases the stale mirror lock after recovery", async () => {
    let loads = 0;
    let commits = 0;
    const {chat, attributes} = createChat(async () => {
        loads++;
        if (loads === 1) {
            await chat.runController.finish(firstRun);
            return session({agentRunning: true});
        }
        return session({recoveryTurnID: "first-turn", recoveryState: "finished"});
    });
    const firstRun = chat.sessionRuns.begin("first");
    firstRun.turnID = "first-turn";
    chat.sessionRuns.detach("first");
    const secondRun = chat.sessionRuns.begin("second");
    chat.abortController = secondRun.controller;
    chat.saveSession = async (): Promise<null> => { commits++; return null; };
    let recovery: Promise<void>;
    const recover = chat.recoverInterruptedTurn.bind(chat);
    chat.recoverInterruptedTurn = (...args: unknown[]) => {
        recovery = recover(...args);
        return recovery;
    };

    await chat.performSwitchSession("first");
    await recovery;

    assert.equal(commits, 1);
    assert.equal(chat.pendingRecoverySessionIDs.has("first"), false);
    assert.equal(chat.mirrorLocked, false);
    assert.equal(chat.isCurrentSessionRunning(), false);
    assert.equal(attributes.has("disabled"), false);
    assert.equal(await chat.prepareForNewTurn(), true);
    assert.equal(chat.sessionRuns.get("second"), secondRun);
    assert.equal(secondRun.controller.signal.aborted, false);
});

test("recovery unlocks a completed session whose turn was already committed", async () => {
    const {chat, attributes} = createChat(async () => session());
    chat.sessionId = "first";
    chat.isStreaming = false;
    chat.mirrorLocked = true;
    chat.currentTurnID = "first-turn";
    chat.updateSendButtonState();
    assert.equal(attributes.has("disabled"), true);

    await chat.recoverInterruptedTurn("first", "first-turn");

    assert.equal(chat.mirrorLocked, false);
    assert.equal(chat.currentTurnID, "");
    assert.equal(attributes.has("disabled"), false);
});

test("authoritative reload keeps another instance's active session locked", async () => {
    const {chat, attributes} = createChat(async () => session({agentRunning: true}));
    chat.sessionId = "first";
    chat.isStreaming = false;
    chat.mirrorLocked = true;
    chat.updateSendButtonState();

    await chat.reloadFromDisk(true);

    assert.equal(chat.mirrorLocked, true);
    assert.equal(chat.isCurrentSessionRunning(), true);
    assert.equal(attributes.has("disabled"), true);
});

test("a completed background turn does not change the foreground stream or its controller", async () => {
    const {chat} = createChat(async () => session());
    const firstRun = chat.sessionRuns.begin("first");
    chat.sessionRuns.detach("first");
    const secondRun = chat.sessionRuns.begin("second");
    chat.abortController = secondRun.controller;
    chat.currentThinkingReasoningContent = "second session reasoning";

    await chat.runController.handleEvent(firstRun, {type: "snapshot", snapshotID: "snapshot-id"});
    await chat.runController.handleEvent(firstRun, {type: "done", turnID: "first-turn"});

    await chat.runController.finish(firstRun);

    assert.equal(chat.isStreaming, true);
    assert.equal(chat.abortController, secondRun.controller);
    assert.equal(secondRun.controller.signal.aborted, false);
    assert.equal(chat.sessionRuns.resolveStatus("second"), "running");
    assert.equal(chat.currentThinkingReasoningContent, "second session reasoning");
    assert.deepEqual(firstRun.pendingEvents.map((event: {type: string}) => event.type), ["snapshot", "done"]);
});

test("a local stream uses its own run instead of acquiring a mirror lock", () => {
    const {chat} = createChat(async () => session());
    chat.sessionId = "first";
    const run = chat.sessionRuns.begin("first");
    chat.abortController = run.controller;

    chat.updateMetaFromSession(session({agentRunning: true}));

    assert.equal(chat.mirrorLocked, false);
    assert.equal(chat.isStreaming, true);
    assert.equal(chat.abortController, run.controller);
});

test("a late recovery read cannot unlock or commit a different foreground session", async () => {
    const {chat} = createChat(async () => {
        chat.sessionId = "second";
        chat.mirrorLocked = true;
        return session({recoveryTurnID: "first-turn", recoveryState: "finished"});
    });
    chat.sessionId = "first";
    chat.isStreaming = false;
    chat.saveSession = async () => assert.fail("the recovery must not save another session");

    await chat.recoverInterruptedTurn("first", "first-turn");

    assert.equal(chat.mirrorLocked, true);
    assert.equal(chat.pendingRecoverySessionIDs.has("first"), true);
});

test("stop preserves the visible partial reply until the backend completes recovery", async () => {
    let loads = 0;
    const {chat} = createChat(async () => { loads++; return session({agentRunning: true}); });
    Object.assign(chat, {
        sessionId: "first", currentContent: "Visible partial", fullContent: "Visible partial",
        currentAIElement: {}, currentAssistantEntryId: "partial", currentRoundID: "round",
        currentToolCalls: [], currentTurnID: "turn",
        recoverInterruptedTurn: async () => {},
    });
    await chat.stopGeneration();
    assert.equal(loads, 0);
    assert.equal(chat.entries[0].content, "Visible partial");
    assert.equal(chat.pendingRecoverySessionIDs.has("first"), true);
    chat.renderLoadedSession = () => assert.fail("running checkpoint must not replace the visible partial reply");
    await chat.reloadFromDisk(true);
    assert.equal(loads, 1);
    assert.equal(chat.entries[0].content, "Visible partial");
});

test("recovery waits for finalization before reloading or committing", async () => {
    let loads = 0;
    const {chat} = createChat(async () => {
        loads++;
        return session({agentRunning: loads < 3, recoveryTurnID: "turn", recoveryState: "interrupted"});
    });
    chat.sessionId = "first";
    chat.currentTurnID = "turn";
    chat.isStreaming = false;
    let reloads = 0;
    let commits = 0;
    chat.reloadFromDisk = async () => {
        assert.equal(loads, 3);
        reloads++;
        chat.recoveryCommitTurnIDs.set("first", "turn");
    };
    chat.saveSession = async () => { commits++; };
    await chat.recoverInterruptedTurn("first", "turn");
    assert.equal(reloads, 1);
    assert.equal(commits, 1);
    assert.equal(chat.pendingRecoverySessionIDs.has("first"), false);
});

test("opening a hosted run subscribes once, keeps drafts local and stops the matching operation across clients", async () => {
    const {chat, watched, stops, attributes, finishWatch} = createChat(async () =>
        session({agentRunning: true, agentOperationID: "hosted"}));
    chat.sessionId = "first";
    chat.isStreaming = false;
    await chat.reloadFromDisk(true);
    await chat.reloadFromDisk(true);
    assert.deepEqual(watched, ["hosted"]);
    const run = chat.sessionRuns.get("first");
    assert.equal(chat.isStreaming, true);
    assert.equal(attributes.has("disabled"), true);
    assert.equal(chat.stopBtn.disabled, false);
    await Promise.all([chat.stopGeneration(), chat.stopGeneration()]);
    assert.equal(chat.stopBtn.disabled, true);
    assert.deepEqual(stops, [{path: "/api/ai/agent/stopRun", body: {sessionID: "first", operationID: "hosted"}}]);
    assert.equal(run.controller.signal.aborted, false);
    finishWatch();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(chat.sessionRuns.get("first"), undefined);
});

test("a disconnected sender reloads the committed result without saving its incomplete view", async () => {
    const {chat, attributes} = createChat(async () => session({lastCommittedTurnID: "turn"}));
    chat.sessionId = "first";
    chat.saveSession = () => assert.fail("no client commit on disconnect");
    const run = chat.sessionRuns.begin("first");
    run.operationID = "hosted";
    run.disconnected = true;
    chat.currentTurnID = "turn";
    await chat.runController.finish(run);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(chat.mirrorLocked, false);
    assert.equal(chat.currentTurnID, "");
    assert.equal(attributes.has("disabled"), false);
});

test("switching or opening a session before reconnect never saves a truncated regeneration", async () => {
    for (const action of ["switch", "create"]) {
        const {chat} = createChat(async id => session({id}));
        chat.sessionId = "first";
        chat.entries = [{id: "user", type: "user", content: "edited"}];
        chat.scheduleRunRefresh = () => {};
        chat.refreshModelOptions = () => {};
        chat.showWelcome = () => {};
        chat.saveSessionBeforeNavigation = () => assert.fail("must not save the truncated view");
        const run = chat.sessionRuns.begin("first");
        run.operationID = "submitted";
        run.disconnected = true;
        await chat.runController.finish(run);
        assert.equal(chat.pendingRecoverySessionIDs.has("first"), true);
        assert.equal(await chat.saveSession(), null);
        if (action === "switch") {
            await chat.performSwitchSession("second");
        } else {
            await chat.performCreateSession();
        }
        assert.notEqual(chat.sessionId, "first");
        assert.equal(chat.mirrorLocked, false);
    }
});

test("a rejected sender releases its local run before subscribing to the other client", async () => {
    const {chat, watched, finishWatch} = createChat(async () =>
        session({agentRunning: true, agentOperationID: "other"}));
    chat.sessionId = "first";
    const run = chat.sessionRuns.begin("first");
    await chat.handleSessionRunError(run, new AgentHttpError("busy"));
    await chat.runController.finish(run);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(watched, ["other"]);
    assert.equal(chat.isStreaming, true);
    assert.equal(chat.sessionRuns.get("first").watching, true);
    finishWatch();
});

test("a failed subscription and a failed refresh retry only the live operation", async () => {
    let loads = 0;
    const {chat, watched, network, finishWatch} = createChat(async () =>
        ++loads === 2 ? null : session({agentRunning: true, agentOperationID: "other"}));
    chat.sessionId = "first";
    chat.isStreaming = false;
    network.failedSubscriptions = 1;
    await chat.reloadFromDisk(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(watched, ["other", "other"]);
    assert.equal(chat.isStreaming, true);
    assert.equal(chat.pendingRecoverySessionIDs.has("first"), false);
    finishWatch();
});

test("a lost submission is reported only when no matching operation was committed", async () => {
    for (const committed of [undefined, "other", "sent"]) {
        const {chat, errors} = createChat(async () => session({lastAgentOperationID: committed}));
        chat.sessionId = "first";
        const draft = {entryID: "user", data: {text: "edited", blockHTML: "", references: [{id: "block", title: "Block"}]}};
        chat.pendingEditDraft = draft;
        let restores = 0;
        chat.restorePendingEditDraft = () => { restores++; };
        const run = chat.sessionRuns.begin("first");
        run.operationID = "sent";
        run.disconnected = true;
        await chat.runController.finish(run);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(errors, committed === "sent" ? [] : ["unconfirmed"]);
        assert.equal(restores, committed === "sent" ? 0 : 1);
        assert.equal(chat.pendingEditDraft, committed === "sent" ? null : draft);
        assert.equal(chat.pendingRecoverySessionIDs.size, 0);
        assert.equal(chat.isCurrentSessionRunning(), false);
    }
});
