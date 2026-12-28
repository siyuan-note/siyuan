import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";
import type {AgentComposerData} from "./AgentComposer";
import {findAgentUserEntryIndex} from "./AgentHistory";
import {AgentMessageQueue} from "./AgentMessageQueue";

const source = createSourceFile("AgentChat.ts", readFileSync("src/layout/dock/agent/AgentChat.ts", "utf8"));
const declaration = source.statements.find(item => isClassDeclaration(item) && item.name?.text === "AgentChat");
assert.ok(declaration && isClassDeclaration(declaration));
const methods = ["sendMessage", "sendQueuedMessage", "continueEditorTask"].map(name => {
    const method = declaration.members.find(item => getNameOfDeclaration(item)?.getText(source) === name);
    assert.ok(method);
    return method.getText(source);
});
const compiled = transpileModule(`class Chat { ${methods.join("\n")} } globalThis.Chat = Chat;`, {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText;

class SessionRevisionConflict extends Error {}

const createChat = () => {
    const events: string[] = [];
    const sent: string[] = [];
    const context: any = {
        window: {siyuan: {languages: {aiEdit: "AI Edit", agentContinueTask: "Continue where you left off"}, config: {appearance: {lang: "en_US"}}}},
        findAgentUserEntryIndex,
        listCapabilityManifests: (): [] => [],
        isBuiltinAIModelID: (id: string) => id?.startsWith("builtin:"),
        getBuiltinAISelectionScope: () => "0:current:1:1",
        quotePreview: (text: string) => text,
        SessionStore: {newSessionId: () => "entry", getRevision: () => 1},
        SessionRevisionConflict,
        fetchAgentSSE: async (text: string) => { events.push("send"); sent.push(text); },
    };
    runInNewContext(compiled, context);
    const chat = Object.assign(new context.Chat(), {
        composer: {
            isUploading: () => false,
            getSendData: (): AgentComposerData => ({text: "Message", blockHTML: "<p>Message</p>", references: []}),
            clear: () => events.push("clear"),
            pushHistory: () => {},
        },
        composerResize: {reset: () => events.push("reset")},
        captureEditorContext: (): undefined => undefined,
        isCurrentSessionRunning: () => false,
        sessionId: "session",
        queuedMessages: new AgentMessageQueue(),
        sessionRuns: {get: (): undefined => undefined},
        updateSendButtonState: () => {},
        modelOptions: [{id: "model"}],
        prepareForNewTurn: async () => true,
        setStreaming: () => {},
        clearThinking: () => {},
        getSelectedModel: () => "model",
        entries: [],
        messagesContainer: {innerHTML: ""},
        appendUserMessage: () => {},
        rebuildNavMarkers: () => {},
        tryGenerateTitle: () => {},
        saveSession: async () => {},
        runController: {
            begin: () => ({sessionID: "session", controller: new AbortController()}),
            finish: async () => events.push("finish"),
        },
    });
    return {chat, events, sent, context};
};

test("explicit editor handoff seeds a new session once and allows insertion without sending another request", async () => {
    const {chat, context, sent} = createChat();
    const saved: import("./SessionStore").AgentSession[] = [];
    context.SessionStore.save = async (session: import("./SessionStore").AgentSession) => { saved.push(session); };
    chat.editorInsertions = new Map();
    chat.composer.focus = () => {};
    chat.switchSession = async () => {};
    const insert = (content: string) => content === "revision";
    assert.equal(await chat.continueEditorTask("new", "Polish: draft", "result", insert), false);
    chat.switchSession = async (id: string) => { chat.sessionId = id; };
    assert.equal(await chat.continueEditorTask("new", "Polish: draft", "result", insert), true);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].entries[0].content, "Polish: draft");
    assert.equal(saved[0].entries[1].type, "assistant");
    assert.equal(saved[0].entries[1].content, "result");
    assert.equal(chat.editorInsertions.get("new")("revision"), true);
    assert.deepEqual(sent, []);
});

test("sending a new message resets composer height after clearing and before starting the response", async () => {
    const {chat, events, sent} = createChat();
    await chat.sendMessage();
    assert.deepEqual(events, ["clear", "reset", "send", "finish"]);
    assert.deepEqual(sent, ["Message"]);
    assert.equal(chat.entries[0].content, "Message");
});

test("a paid model bound to a previous account session cannot send or clear a draft", async () => {
    const {chat, events, sent} = createChat();
    chat.getSelectedModel = () => "builtin:deepseek/deepseek-flash";
    chat.builtinSelectionSession = "0:other:0";
    await chat.sendMessage();
    assert.deepEqual(events, []);
    assert.deepEqual(sent, []);
});

test("an Agent Stop pending on the previous run keeps the next draft unsent", async () => {
    const {chat, events, sent} = createChat();
    const controller = new AbortController();
    controller.abort(new DOMException("agent-user-stop", "AbortError"));
    chat.sessionRuns.get = () => ({controller, sessionID: "session"});
    await chat.sendMessage();
    assert.deepEqual(events, []);
    assert.deepEqual(sent, []);
    assert.equal(chat.queuedMessages.get("session").length, 0);
});

test("rejected sends preserve the current draft and its manually selected height", async () => {
    const cases = [
        (chat: any) => { chat.composer.isUploading = () => true; },
        (chat: any) => { chat.composer.getSendData = (): AgentComposerData => ({text: "", blockHTML: "", references: []}); },
        (chat: any) => { chat.isCurrentSessionRunning = () => true; },
        (chat: any) => { chat.modelOptions = []; },
        (chat: any) => { chat.prepareForNewTurn = async () => false; },
    ];
    for (const configure of cases) {
        const {chat, events, sent} = createChat();
        configure(chat);
        await chat.sendMessage();
        assert.deepEqual(events, []);
        assert.deepEqual(sent, []);
        assert.equal(chat.entries.length, 0);
    }
});

test("a send rejected by a revision conflict preserves both the failed message and any newer draft", async () => {
    for (const newerDraft of [false, true]) {
        const {chat, sent} = createChat();
        let draft = chat.composer.getSendData();
        const original = draft;
        const conflict = new SessionRevisionConflict("agent session revision conflict");
        chat.composer.getSendData = () => draft;
        chat.composer.clear = () => { draft = {text: "", blockHTML: "", references: []}; };
        chat.composer.setData = (value: AgentComposerData) => { draft = value; };
        chat.runController.discard = () => {};
        chat.rollbackUserEntry = () => { chat.entries = []; };
        chat.saveSession = async () => {
            if (newerDraft) draft = {text: "Newer draft", blockHTML: "", references: []};
            throw conflict;
        };
        let recovered: unknown;
        chat.reloadFromDisk = async (_force: boolean, error: unknown) => { recovered = error; };
        await chat.sendMessage();
        assert.equal(recovered, conflict);
        assert.deepEqual(sent, []);
        assert.equal(chat.entries.length, 0);
        if (newerDraft) {
            assert.equal(draft.text, "Newer draft");
            assert.equal(chat.queuedMessages.get("session")[0].data, original);
            assert.equal(chat.queuedMessages.isPaused("session"), true);
        } else {
            assert.equal(draft, original);
        }
    }
});

test("local desktop and mobile runs queue messages without starting another request", async () => {
    for (const mobile of [false, true]) {
        const {chat, events, sent} = createChat();
        chat.host = {mobile};
        chat.isCurrentSessionRunning = () => true;
        chat.sessionRuns.get = () => ({sessionID: "session"});
        const editorContext = {documentID: "document", selectedBlockIDs: ["block"]};
        chat.captureEditorContext = () => editorContext;
        await chat.sendMessage();
        assert.deepEqual(events, ["clear", "reset"]);
        assert.deepEqual(sent, []);
        assert.equal(chat.entries.length, 0);
        const queued = chat.queuedMessages.get("session");
        assert.equal(queued.length, 1);
        assert.equal(queued[0].data.text, "Message");
        assert.equal(queued[0].data.blockHTML, "<p>Message</p>");
        assert.equal(queued[0].editorContext, editorContext);
    }
});

test("sending a queued snapshot preserves a new composer draft", async () => {
    const {chat, events, sent} = createChat();
    chat.queuedMessages.add("session", {
        id: "queued", sessionID: "session",
        data: {text: "Queued message", blockHTML: "<p>Queued</p>", references: [{id: "block", title: "Block"}]},
    });
    await chat.sendQueuedMessage();
    assert.deepEqual(events, ["send", "finish"]);
    assert.deepEqual(sent, ["Queued message"]);
    assert.equal(chat.queuedMessages.get("session").length, 0);
    assert.equal(chat.composer.getSendData().text, "Message");
    assert.equal(chat.entries[0].references[0].id, "block");
});

test("queued sends wait for the local stream and never send into another session", async () => {
    const {chat, sent} = createChat();
    const message: {id: string; sessionID: string; data: AgentComposerData} = {
        id: "queued", sessionID: "session", data: {text: "Queued", blockHTML: "", references: []},
    };
    chat.queuedMessages.add("session", message);
    chat.isCurrentSessionRunning = () => true;
    await chat.sendQueuedMessage();
    assert.deepEqual(sent, []);
    chat.isCurrentSessionRunning = () => false;
    chat.prepareForNewTurn = async () => { chat.sessionId = "other"; return true; };
    await chat.sendQueuedMessage();
    assert.deepEqual(sent, []);
    assert.equal(chat.queuedMessages.get("session")[0], message);
});

test("canceling a queued message during preparation prevents its request", async () => {
    const {chat, sent} = createChat();
    chat.queuedMessages.add("session", {id: "queued", sessionID: "session",
        data: {text: "Queued", blockHTML: "", references: []}});
    chat.prepareForNewTurn = async () => { chat.queuedMessages.remove("session", "queued"); return true; };
    await chat.sendQueuedMessage();
    assert.deepEqual(sent, []);
    assert.equal(chat.entries.length, 0);
});

test("a failed queued-message save preserves its position for manual retry", async () => {
    const {chat, sent} = createChat();
    const first: {id: string; sessionID: string; data: AgentComposerData} = {
        id: "first", sessionID: "session", data: {text: "First", blockHTML: "", references: []},
    };
    chat.queuedMessages.add("session", first);
    chat.queuedMessages.add("session", {id: "second", sessionID: "session", data: {text: "Second", blockHTML: "", references: []}});
    chat.saveSession = async () => { throw new Error("save failed"); };
    chat.runController.discard = () => {};
    chat.rollbackUserEntry = () => {};
    chat.reloadFromDisk = async () => {};
    await chat.sendQueuedMessage();
    assert.deepEqual(sent, []);
    assert.deepEqual(chat.queuedMessages.get("session").map((message: {id: string}) => message.id), ["first", "second"]);
});

test("overlapping send attempts cannot duplicate a message during preparation", async () => {
    const {chat, sent} = createChat();
    let resolve: (prepared: boolean) => void;
    chat.prepareForNewTurn = () => new Promise<boolean>(done => { resolve = done; });
    const first = chat.sendMessage();
    await chat.sendMessage();
    resolve(true);
    await first;
    assert.deepEqual(sent, ["Message"]);
});

test("paused queues require explicit resumption and do not run another session's messages", async () => {
    const {chat, sent} = createChat();
    chat.queuedMessages.add("session", {id: "queued", sessionID: "session",
        data: {text: "Queued", blockHTML: "", references: []}});
    chat.queuedMessages.pause("session");
    await chat.sendQueuedMessage();
    assert.deepEqual(sent, []);
    chat.sessionId = "other";
    await chat.sendQueuedMessage(true);
    assert.deepEqual(sent, []);
    chat.sessionId = "session";
    await chat.sendQueuedMessage(true);
    assert.deepEqual(sent, ["Queued"]);
});

test("draft edits made while preparing a turn remain in the composer", async () => {
    const {chat, events, sent} = createChat();
    chat.prepareForNewTurn = async () => {
        chat.composer.getSendData = (): AgentComposerData => ({text: "Next draft", blockHTML: "<p>Next</p>", references: []});
        return true;
    };
    await chat.sendMessage();
    assert.deepEqual(sent, ["Message"]);
    assert.deepEqual(events, ["send", "finish"]);
    assert.equal(chat.composer.getSendData().text, "Next draft");
});

test("a view change or a queue pause during preparation cancels dispatch", async () => {
    for (const changeView of [false, true]) {
        const {chat, sent} = createChat();
        chat.queuedMessages.add("session", {id: "queued", sessionID: "session",
            data: {text: "Queued", blockHTML: "", references: []}});
        chat.prepareForNewTurn = async () => {
            if (changeView) chat.sessionViewChange = Promise.resolve();
            else chat.queuedMessages.pause("session");
            return true;
        };
        await chat.sendQueuedMessage();
        assert.deepEqual(sent, []);
        assert.equal(chat.queuedMessages.get("session").length, 1);
    }
});

test("destroying the chat prevents queued work from starting after the active response", async () => {
    const {chat, sent} = createChat();
    chat.queuedMessages.add("session", {id: "queued", sessionID: "session",
        data: {text: "Queued", blockHTML: "", references: []}});
    chat.destroyed = true;
    await chat.sendQueuedMessage(true);
    await chat.sendMessage();
    assert.deepEqual(sent, []);
});

test("an initial save failure pauses messages queued while that save was pending", async () => {
    const {chat, sent} = createChat();
    let running = false;
    let failSave: () => void;
    let markStarted: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    chat.setStreaming = (value: boolean) => { running = value; };
    chat.isCurrentSessionRunning = () => running;
    chat.sessionRuns.get = () => running ? {sessionID: "session"} : undefined;
    chat.saveSession = () => {
        markStarted();
        return new Promise<void>((_resolve, reject) => {
            failSave = () => reject(new Error("save failed"));
        });
    };
    chat.runController.discard = () => { running = false; };
    chat.rollbackUserEntry = () => {};
    chat.reloadFromDisk = async () => {};
    const sending = chat.sendMessage();
    await started;
    await chat.sendMessage();
    failSave();
    await sending;
    assert.deepEqual(sent, []);
    assert.equal(chat.queuedMessages.get("session").length, 1);
    assert.equal(chat.queuedMessages.isPaused("session"), true);
});

test("continuing an interrupted task appends one turn and preserves tools, draft and paused queue", async () => {
    const {chat, sent, events} = createChat();
    const error = {canContinue: true, userEntryID: "original"};
    chat.sessionErrors = new Map([["session", error]]);
    const original = {id: "original", type: "user", content: "Original"};
    const result = {id: "tool", type: "assistant", toolCalls: [{name: "notebook", result: "List"}]};
    chat.entries = [original, result];
    chat.queuedMessages.add("session", {id: "paused"});
    chat.queuedMessages.pause("session");
    chat.composer.getSendData = () => assert.fail("must not read the draft");
    chat.captureEditorContext = () => assert.fail("must not capture a different document");
    await Promise.all([chat.sendMessage(undefined, error), chat.sendMessage(undefined, error)]);
    assert.deepEqual(sent, ["Continue where you left off"]);
    assert.deepEqual(events, ["send", "finish"]);
    assert.equal(chat.entries[0], original);
    assert.equal(chat.entries[1], result);
    assert.equal(chat.entries[2].content, sent[0]);
    assert.equal(chat.entries[2].references, undefined);
    assert.equal(chat.queuedMessages.isPaused("session"), true);
    assert.equal(chat.queuedMessages.get("session")[0].id, "paused");
});

test("a stale or running session cannot continue an earlier failure", async () => {
    const {chat, sent} = createChat();
    const error = {canContinue: true, userEntryID: "original"};
    chat.entries = [{id: "original", type: "user", content: "Original"}];
    chat.sessionErrors = new Map([["session", error]]);
    await chat.sendMessage(undefined, {...error});
    chat.isCurrentSessionRunning = () => true;
    await chat.sendMessage(undefined, error);
    chat.isCurrentSessionRunning = () => false;
    chat.prepareForNewTurn = async () => {
        chat.entries.push({id: "new", type: "user", content: "Other"});
        return true;
    };
    await chat.sendMessage(undefined, error);
    assert.deepEqual(sent, []);
    assert.equal(chat.queuedMessages.get("session").length, 0);
});
