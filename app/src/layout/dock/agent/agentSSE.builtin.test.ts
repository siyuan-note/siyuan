import * as assert from "node:assert/strict";
import {test} from "node:test";
import {ScriptTarget} from "../../../testSupport/typescript.mjs";
import {loadModule} from "../../../testSupport/loadModule";
import type {ISSEResult} from "./agentSSE";
import {AgentSessionRuns} from "./AgentSessionRuns";

test("compiled Agent stream sends the selected paid model directly and derives a title key only from a settled original request", async () => {
    const paidID = "builtin:deepseek/deepseek-flash";
    const paidSession = "0:alice:1";
    const calls: {path: string; body: Record<string, unknown>}[] = [];
    const tracked: string[] = [];
    const lookups: string[] = [];
    const events: ISSEResult[] = [];
    const errors: Error[] = [];
    let deny = false;
    let settled = true;
    class BuiltinAIError extends Error {}
    const api = loadModule<typeof import("./agentSSE")>("src/layout/dock/agent/agentSSE.ts", {
        window: new EventTarget(),
        Response,
        AbortController,
        TextDecoder,
        require: () => ({
            Constants: {SIYUAN_APPID: "fixture"},
            fetchWithAppId: async (path: string, request: RequestInit) => {
                calls.push({path, body: JSON.parse(String(request.body))});
                if (deny) return Response.json({msg: "INSUFFICIENT_FUNDS"}, {status: 409});
                return new Response('event: builtin_request\ndata: {"requestKey":"test-key","titleSnapshotId":"snapshot"}\n\n' +
                    'event: builtin_request\ndata: {"requestKey":"round-one"}\n\n' +
                    'event: builtin_request\ndata: {"requestKey":8}\n\n' +
                    'event: builtin_request\ndata: {"requestKey":"round-one"}\n\n' +
                    'event: content\ndata: {"token":"正文"}\n\n' +
                    'event: usage\ndata: {"lastPromptTokens":1250,"cachedTokens":250,"contextLimit":10000,"compactionThreshold":6000,"tokenBreakdown":{"messages":1250}}\n\n' +
                    "event: done\ndata: {}\n\n" +
                    'event: builtin_request\ndata: {"requestKey":"round-two"}', {
                    headers: {"Content-Type": "text/event-stream"},
                });
            },
            BuiltinAISendCancelled: class extends Error {},
            BuiltinAIError,
            genUUID: () => "test-key",
            isBuiltinAIModelID: (id: string) => id === paidID,
            getBuiltinAISession: () => paidSession,
            refreshBuiltinAIAccount: async () => {},
            trackBuiltinAIRequest: async (key: string) => { tracked.push(key); },
            lookupBuiltinAIRequest: async (key: string) => {
                lookups.push(key);
                return {terminal: settled, billingState: settled ? "SETTLED" : "PENDING"};
            },
            CLOUD_USER_CHANGED_EVENT: "siyuan-cloud-user-changed",
        }),
    }, ScriptTarget.ES2022);
    const send = (model: string) => api.fetchAgentSSE("原始消息", "zh_CN", [], event => { events.push(event); }, error => {
        errors.push(error);
    }, undefined, "session", model);

    assert.equal(await send("custom:deepseek-flash"), undefined);
    assert.deepEqual(calls.map(call => call.path), ["/api/ai/agent/chat"]);
    assert.deepEqual(tracked, []);
    const customUsage = events.find(event => event.type === "usage");
    assert.equal(customUsage?.lastPromptTokens, 1250);
    assert.equal(customUsage?.cachedTokens, 250);
    assert.equal(customUsage?.contextLimit, 10000);
    assert.equal(customUsage?.compactionThreshold, 6000);
    calls.length = 0;
    deny = true;
    assert.equal(await send(paidID), undefined);
    assert.deepEqual(calls.map(call => call.path), ["/api/ai/agent/chat"]);
    assert.deepEqual(tracked, []);
    assert.ok(errors[0] instanceof BuiltinAIError);
    deny = false;
    calls.length = 0;
    events.length = 0;
    const title = await send(paidID);
    assert.deepEqual(calls.map(call => call.path), ["/api/ai/agent/chat"]);
    assert.equal(calls[0].body.message, "原始消息");
    assert.equal(calls[0].body.snapshotId, undefined);
    assert.equal(calls[0].body.builtinRequestKey, "test-key");
    assert.equal(title && title.snapshotId, "snapshot");
    assert.equal(title && title.builtinRequestKey, "test-key:title");
    assert.equal(title && title.message, "原始消息");
    assert.equal(title && title.session, paidSession);
    assert.deepEqual(events.map(event => event.type), ["content", "usage", "done"]);
    assert.deepEqual(events.find(event => event.type === "usage"), customUsage);
    assert.deepEqual(tracked, ["test-key", "round-one", "round-two"]);
    assert.deepEqual(lookups, ["test-key", "test-key", "round-one", "round-two"]);
    settled = false;
    assert.equal(await send(paidID), undefined);
});

test("Agent Stop cancels the paid root before aborting the stream and discards late UI events", async () => {
    for (const mode of ["stop", "disconnect", "switch", "self"]) {
        const owner = "0:alice:1";
        const accountEvent = "siyuan-cloud-user-changed";
        let session = owner;
        let network: AbortSignal;
        let output: ReadableStreamDefaultController<Uint8Array>;
        let notifyStarted: () => void;
        let acknowledge: () => void;
        const started = new Promise<void>(resolve => { notifyStarted = resolve; });
        const cancelled = new Promise<void>(resolve => { acknowledge = resolve; });
        const cancels: string[][] = [];
        const events: string[] = [];
        const tracked: string[] = [];
        const errors: Error[] = [];
        const eventsTarget = new EventTarget();
        class BuiltinAISendCancelled extends Error {}
        class BuiltinAIError extends Error {}
        const api = loadModule<typeof import("./agentSSE")>("src/layout/dock/agent/agentSSE.ts", {
            window: eventsTarget,
            Response,
            AbortController,
            TextDecoder,
            require: () => ({
                Constants: {SIYUAN_APPID: "fixture"},
                fetchWithAppId: async (_path: string, request: RequestInit) => {
                    network = request.signal;
                    const stream = new ReadableStream<Uint8Array>({
                        start(controller) { output = controller; },
                    });
                    network.addEventListener("abort", () => output.error(network.reason));
                    notifyStarted();
                    return new Response(stream, {headers: {"Content-Type": "text/event-stream"}});
                },
                BuiltinAISendCancelled,
                BuiltinAIError,
                isBuiltinAIModelID: (id: string) => id.startsWith("builtin:"),
                getBuiltinAISession: () => session,
                refreshBuiltinAIAccount: async () => {},
                trackBuiltinAIRequest: async (key: string) => { tracked.push(key); },
                lookupBuiltinAIRequest: async () => ({terminal: true, billingState: "SETTLED"}),
                genUUID: () => "root",
                cancelBuiltinAIRequest: (key: string, scope: string) => {
                    cancels.push([key, scope]);
                    return cancelled;
                },
                CLOUD_USER_CHANGED_EVENT: accountEvent,
            }),
        });
        const caller = new AbortController();
        const model = mode === "self" ? "custom:deepseek-flash" : "builtin:deepseek/deepseek-flash";
        const running = api.fetchAgentSSE("message", "en", [], event => { events.push(event.type); },
            error => { errors.push(error); }, caller.signal, "session", model);
        await started;
        const emit = (event: string, data: string) => output.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${data}\n\n`));
        if (mode !== "self") {
            emit("builtin_request", '{"requestKey":"root"}');
            await new Promise<void>(resolve => setImmediate(resolve));
        }
        if (mode === "switch") {
            session = "0:bob:2";
            emit("builtin_request", '{"requestKey":"old-owner-round"}');
            eventsTarget.dispatchEvent(new Event(accountEvent));
        }
        const reason = mode === "disconnect" ? "network disconnected" : api.AGENT_USER_STOP;
        caller.abort(new DOMException(reason, "AbortError"));
        if (mode === "stop") {
            assert.deepEqual(cancels, [["root", owner]]);
            assert.equal(network.aborted, false);
            emit("builtin_request", '{"requestKey":"active-leaf"}');
            emit("content", '{"token":"late response"}');
            emit("done", "{}");
            await new Promise<void>(resolve => setImmediate(resolve));
            assert.deepEqual(tracked, ["root", "active-leaf"]);
            assert.equal(network.aborted, false);
        } else {
            assert.deepEqual(cancels, []);
            assert.equal(network.aborted, true);
            if (mode === "switch") assert.deepEqual(tracked, ["root"]);
        }
        acknowledge();
        assert.equal(await running, undefined);
        assert.equal(network.aborted, true);
        assert.deepEqual(events, []);
        assert.deepEqual(errors, []);
    }
});

test("a broken Agent stream reconnects by operation ID without resending the prompt or paid key", async () => {
    const requests: {path: string; body: Record<string, unknown>}[] = [];
    const events: ISSEResult[] = [];
    const errors: Error[] = [];
    const api = loadModule<typeof import("./agentSSE")>("src/layout/dock/agent/agentSSE.ts", {
        window: {setTimeout, clearTimeout},
        TextDecoder,
        require: () => ({
            Constants: {SIYUAN_APPID: "client"},
            genUUID: () => "task",
            isBuiltinAIModelID: () => false,
            BuiltinAISendCancelled: class extends Error {},
            fetchWithAppId: async (path: string, request: RequestInit) => {
                requests.push({path, body: JSON.parse(String(request.body))});
                if (requests.length === 3) return Response.json({}, {status: 409});
                const replay = 'event:turn\ndata:{"turnID":"turn"}\n\nevent:content\ndata:{"token":"first"}\n\n';
                const rest = 'event:interaction_closed\ndata:{"id":"q","status":"submitted"}\n\nevent:done\ndata:{"turnID":"turn"}\n\n';
                return new Response(replay + (requests.length === 1 ? "" : rest), {
                    headers: {"Content-Type": "text/event-stream", "X-SiYuan-Agent-Operation": "1"},
                });
            },
        }),
    }, ScriptTarget.ES2022);
    const record = (event: ISSEResult) => { events.push(event); };
    const onError = (err: Error) => { errors.push(err); };
    const sender = new AgentSessionRuns().begin("session");
    await api.fetchAgentSSE("send once", "en", [], record, onError, sender.controller.signal, sender.sessionID, "model",
        undefined, undefined, undefined, undefined, "user", 1, undefined, sender);
    assert.equal(sender.disconnected, true);
    assert.equal(requests[0].body.operationID, "task");
    events.length = 0;
    const watcher = new AgentSessionRuns().begin("session");
    watcher.operationID = sender.operationID;
    await api.watchAgentRun(watcher, record, onError);
    assert.deepEqual(events.map(event => event.type), ["turn", "content", "interaction_closed", "done"]);
    assert.equal(watcher.disconnected, undefined);
    await api.watchAgentRun(watcher, record, onError);
    assert.equal(watcher.disconnected, true);
    assert.deepEqual(requests.map(req => req.path), ["/api/ai/agent/chat", "/api/ai/agent/watchRun", "/api/ai/agent/watchRun"]);
    assert.deepEqual(requests[1].body, {sessionID: "session", operationID: "task"});
    assert.deepEqual(errors, []);
});

test("transient watch errors retain the operation without submitting a new chat", async () => {
    const run = new AgentSessionRuns().begin("session");
    run.operationID = "task";
    const api = loadModule<typeof import("./agentSSE")>("src/layout/dock/agent/agentSSE.ts", {
        require: () => ({
            Constants: {SIYUAN_APPID: "client"},
            fetchWithAppId: async (path: string) => {
                assert.equal(path, "/api/ai/agent/watchRun");
                return new Response("bad gateway", {status: 502});
            },
        }),
    }, ScriptTarget.ES2022);
    await api.watchAgentRun(run, () => assert.fail("unexpected event"), () => assert.fail("unexpected terminal failure"));
    assert.equal(run.disconnected, true);
    assert.equal(run.operationID, "task");
});

test("only a live owner can claim and dispatch a delayed browser call", async () => {
    for (const mode of ["live", "stopped", "remoteStop", "stopDuringClaim", "lostClaim", "watch", "lostSubmission"]) {
        const run = new AgentSessionRuns().begin("session");
        const requests: string[] = [];
        const events: string[] = [];
        const api = loadModule<typeof import("./agentSSE")>("src/layout/dock/agent/agentSSE.ts", {
            window: {setTimeout, clearTimeout},
            TextDecoder, AbortSignal,
            require: () => ({
                Constants: {SIYUAN_APPID: "client"},
                genUUID: () => "op",
                isBuiltinAIModelID: () => false,
                BuiltinAISendCancelled: class extends Error {},
                BuiltinAIError: class extends Error {},
                fetchWithAppId: async (path: string, request: RequestInit) => {
                    requests.push(path);
                    if (mode === "lostSubmission") throw new TypeError("offline");
                    if (path.endsWith("/claimBrowserCapability")) {
                        assert.deepEqual(JSON.parse(String(request.body)), {sessionID: "session", operationID: "op", callID: "call"});
                        if (mode === "lostClaim") throw new TypeError("offline");
                        if (mode === "stopDuringClaim") run.stopping = true;
                        return mode === "remoteStop" ? Response.json({code: -1}, {status: 409}) : Response.json({code: 0});
                    }
                    if (mode === "stopped") run.stopping = true;
                    const data = 'event:browser_capability_call\ndata:{"callID":"call","capabilityID":"demo"}\n\nevent:done\ndata:{"turnID":"turn"}\n\n';
                    return new Response(data, {headers: {"Content-Type": "text/event-stream", "X-SiYuan-Agent-Operation": "1"}});
                },
            }),
        }, ScriptTarget.ES2022);
        if (mode === "watch") run.operationID = "op";
        await api.fetchAgentSSE("send", "en", [], event => { events.push(event.type); },
            () => assert.fail("unexpected error"), run.controller.signal, run.sessionID, "model",
            undefined, undefined, undefined, undefined, "user", 1, undefined, run);
        assert.equal(requests.length, ["live", "remoteStop", "stopDuringClaim", "lostClaim"].includes(mode) ? 2 : 1);
        if (mode === "lostSubmission") {
            assert.equal(run.disconnected, true);
            assert.equal(run.operationID, "op");
            assert.deepEqual(events, []);
        } else {
            assert.deepEqual(events, mode === "live" ? ["browser_capability_call", "done"] : ["done"], mode);
        }
    }
});
