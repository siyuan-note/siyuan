import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("a managed stop is bounded and checks the account again before posting", async () => {
    let expire: () => void;
    const {withFetchTimeout} = loadModule<typeof import("../util/fetchTimeout")>("src/util/fetchTimeout.ts", {
        AbortController,
        DOMException,
        setTimeout: (callback: () => void, delay: number) => {
            assert.equal(delay, 1200);
            expire = callback;
            return 1;
        },
        clearTimeout: () => {},
    });
    const calls: {action: string; requestKey: string; signal: AbortSignal}[] = [];
    const owner = "0:alice:1";
    let session = owner;
    let reject = false;
    const {cancelBuiltinAIRequest} = loadModule<typeof import("./builtinPending")>("src/ai/builtinPending.ts", {
        require: () => ({
            Constants: {LOCAL_BUILTIN_AI_REQUESTS: "fixture"},
            getBuiltinAISession: () => session,
            withFetchTimeout,
            requestBuiltinAI: (action: string, {requestKey}: {requestKey: string}, signal: AbortSignal) => {
                calls.push({action, requestKey, signal});
                if (reject) return Promise.reject(new Error("cancel unavailable"));
                return new Promise<void>(() => {});
            },
        }),
    });
    const pending = cancelBuiltinAIRequest("root", owner);
    await Promise.resolve();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "cancelRequest");
    assert.equal(calls[0].requestKey, "root");
    assert.equal(calls[0].signal.aborted, false);
    expire();
    await pending;
    assert.equal(calls[0].signal.aborted, true);
    const scheduled = cancelBuiltinAIRequest("old-root", owner);
    session = "0:bob:2";
    await scheduled;
    await cancelBuiltinAIRequest("already-stale", owner);
    assert.equal(calls.length, 1);
    session = owner;
    reject = true;
    await cancelBuiltinAIRequest("rejected", owner);
    assert.equal(calls.at(-1).requestKey, "rejected");
});

test("boot recovery merges each account's Agent receipts without writing the kernel journal", async () => {
    const clientSlot = "local-builtin-ai-requests";
    const journalSlot = "local-builtin-ai-agent-requests";
    const alice = "0:alice";
    const bob = "0:bob";
    let session = alice + ":1";
    let now = 1_800_000_000_000;
    const storage: {
        [clientSlot]: Record<string, string[]>;
        [journalSlot]: Record<string, Record<string, number>>;
    } = {
        [clientSlot]: {[alice]: ["duplicate", "editor"], [bob]: ["bob-client"]},
        [journalSlot]: {
            [alice]: {
                duplicate: now - 1000, "crash-leaf": now - 1000,
                "recent-miss": now - 1000, "old-miss": now - 600001,
            },
            [bob]: {"bob-leaf": now - 1000},
        },
    };
    const bootstrap = structuredClone(storage[journalSlot]);
    const window = {siyuan: {user: {userId: "alice"}, storage}};
    const writes: string[] = [];
    const calls: string[][] = [];
    const missing = new Set(["recent-miss", "old-miss"]);
    const deferred = new Map<string, () => void>();
    class BuiltinAIError extends Error {
        constructor(readonly reason: string) { super(reason); }
    }
    const api = loadModule<typeof import("./builtinPending")>("src/ai/builtinPending.ts", {
        window,
        Date: {now: () => now},
        require: () => ({
            Constants: {LOCAL_BUILTIN_AI_REQUESTS: clientSlot, LOCAL_BUILTIN_AI_AGENT_REQUESTS: journalSlot},
            BuiltinAIError,
            getBuiltinAISession: () => session,
            setStorageVal: async (key: string) => { writes.push(key); },
            requestBuiltinAI: async (action: string, {requestKey}: {requestKey: string}) => {
                assert.equal(action, "getRequest");
                calls.push([session, requestKey]);
                if (deferred.has(requestKey)) await new Promise<void>(resolve => deferred.set(requestKey, resolve));
                if (missing.has(requestKey)) throw new BuiltinAIError("REQUEST_NOT_FOUND");
                return {terminal: true};
            },
        }),
    });
    const pending = () => [...api.getPendingBuiltinAIRequests()];
    const flush = () => new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(pending(), ["duplicate", "editor", "crash-leaf", "recent-miss", "old-miss"]);
    api.restorePendingBuiltinAIRequests();
    api.restorePendingBuiltinAIRequests();
    await flush();
    assert.deepEqual(calls.map(([, key]) => key), ["duplicate", "editor", "crash-leaf", "recent-miss", "old-miss"]);
    assert.deepEqual(pending(), ["recent-miss"]);
    assert.deepEqual(storage[journalSlot], bootstrap);
    assert.deepEqual(writes, [clientSlot, clientSlot]);
    assert.deepEqual({...storage[clientSlot]}, {[bob]: ["bob-client"]});

    await api.trackBuiltinAIRequest("new-editor");
    assert.deepEqual([...storage[clientSlot][alice]], ["new-editor"]);
    now += 600000;
    await api.lookupBuiltinAIRequest("recent-miss");
    assert.deepEqual(pending(), ["new-editor"]);
    storage[journalSlot][alice]["recent-miss"] = now - 610002;
    assert.deepEqual(pending(), ["new-editor", "recent-miss"]);
    deferred.set("recent-miss", () => {});
    const stale = api.lookupBuiltinAIRequest("recent-miss");
    storage[journalSlot][alice]["recent-miss"] = now - 601003;
    deferred.get("recent-miss")();
    await stale;
    assert.deepEqual(pending(), ["new-editor", "recent-miss"]);

    storage[journalSlot][alice]["late-terminal"] = now;
    deferred.set("late-terminal", () => {});
    const late = api.lookupBuiltinAIRequest("late-terminal");
    session = bob + ":2";
    window.siyuan.user.userId = "bob";
    assert.deepEqual(pending(), ["bob-client", "bob-leaf"]);
    api.restorePendingBuiltinAIRequests();
    deferred.get("late-terminal")();
    await late;
    await flush();
    assert.deepEqual(calls.filter(([scope]) => scope === session).map(([, key]) => key), ["bob-client", "bob-leaf"]);
    assert.deepEqual(pending(), []);
    session = alice + ":3";
    window.siyuan.user.userId = "alice";
    assert.deepEqual(pending(), ["new-editor", "recent-miss", "late-terminal"]);
    assert.ok(writes.every(key => key === clientSlot));
});

test("receipt recovery limits concurrent lookups and stops the old batch when the account changes", async () => {
    const slot = "local-builtin-ai-agent-requests";
    const alice = "0:alice";
    const bob = "0:bob";
    let session = alice + ":1";
    const calls: string[] = [];
    const finish: Array<() => void> = [];
    const window = {siyuan: {user: {userId: "alice"}, storage: {
        [slot]: {
            [alice]: Object.fromEntries(Array.from({length: 9}, (_, index) => [`alice-${index}`, Date.now()])),
            [bob]: {"bob-leaf": Date.now()},
        },
    }}};
    const {restorePendingBuiltinAIRequests} = loadModule<typeof import("./builtinPending")>("src/ai/builtinPending.ts", {
        window,
        require: () => ({
            Constants: {LOCAL_BUILTIN_AI_REQUESTS: "client", LOCAL_BUILTIN_AI_AGENT_REQUESTS: slot},
            getBuiltinAISession: () => session,
            requestBuiltinAI: async (_action: string, {requestKey}: {requestKey: string}) => {
                calls.push(requestKey);
                await new Promise<void>(resolve => finish.push(resolve));
                return {terminal: true};
            },
        }),
    });
    restorePendingBuiltinAIRequests();
    assert.deepEqual(calls, ["alice-0", "alice-1", "alice-2", "alice-3"]);
    session = bob + ":2";
    window.siyuan.user.userId = "bob";
    finish.splice(0).forEach(resolve => resolve());
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(calls.length, 4);
    restorePendingBuiltinAIRequests();
    assert.equal(calls.at(-1), "bob-leaf");
    finish.splice(0).forEach(resolve => resolve());
});
