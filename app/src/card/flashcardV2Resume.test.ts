import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {selectFlashcardV2Queue} from "./flashcardV2Queue";
import type {IFlashcardV2ReviewResume} from "./flashcardV2Resume";

const compile = (source: string) => transpileModule(source, {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const resumeFixture = (persist?: (value: IFlashcardV2ReviewResume | null) => Promise<void> | undefined) => {
    const storage: Record<string, unknown> = {};
    const writes: Array<IFlashcardV2ReviewResume | null> = [];
    const api = {} as typeof import("./flashcardV2Resume");
    const dependencies = {
        "../constants": {Constants: {LOCAL_FLASHCARD_RESUME: "resume"}},
        "../protyle/util/compatibility": {setStorageVal: (_key: string, value: IFlashcardV2ReviewResume) => {
            assert.ok(value);
            writes.push(value);
            return persist?.(value);
        }},
        "../util/fetch": {fetchSyncPost: (endpoint: string, {keys}: {keys: string[]}) => {
            assert.equal(endpoint, "/api/storage/removeLocalStorageVals");
            assert.deepEqual(Array.from(keys), ["resume"]);
            writes.push(null);
            return persist?.(null);
        }},
        "./flashcardV2Queue": {selectFlashcardV2Queue},
    };
    runInNewContext(compile(readFileSync("src/card/flashcardV2Resume.ts", "utf8")), {
        window: {siyuan: {storage}}, exports: api, require: (name: keyof typeof dependencies) => dependencies[name],
    });
    return {api, storage, writes};
};

const checkpoint = (sessionID: string): IFlashcardV2ReviewResume => ({
    version: 1, sessionID, reviewSetID: "deck", name: "Deck", options: {reviewMode: "normal"}, cardID: "visible",
    initialNewCardIDs: ["visible"], deferredCardIDs: ["deferred"], ratings: [["reviewed", "good"]],
});

const flushWrites = () => new Promise<void>(resolve => setImmediate(resolve));

test("only a closed checkpoint is offered and ending a previous session preserves a newer checkpoint", async () => {
    const {api, storage, writes} = resumeFixture();
    storage.resume = {version: 2, sessionID: "unknown"};
    assert.equal(api.availableFlashcardV2ReviewResume(), undefined);
    const first = checkpoint("session-one");
    api.saveFlashcardV2ReviewResume(first);
    await flushWrites();
    const release = api.trackOpenFlashcardV2Review(first.sessionID);
    assert.equal(api.availableFlashcardV2ReviewResume(), undefined);
    release();
    assert.deepEqual(api.availableFlashcardV2ReviewResume(), first);
    const second = {...checkpoint("session-two"), reviewHistory: [
        {cardID: "first", sourceID: "source", sourceType: "qa", eventID: "event-1", affectedSiblingIDs: ["sibling"]},
        {cardID: "second", sourceID: "source", sourceType: "qa", eventID: "event-2", affectedSiblingIDs: []},
    ]};
    api.saveFlashcardV2ReviewResume(second);
    api.clearFlashcardV2ReviewResume(first.sessionID);
    assert.deepEqual(api.readFlashcardV2ReviewResume(), second);
    await flushWrites();
    api.clearFlashcardV2ReviewResume(second.sessionID);
    assert.equal(Object.hasOwn(storage, "resume"), false);
    assert.equal(api.readFlashcardV2ReviewResume(), undefined);
    await flushWrites();
    assert.deepEqual(writes, [first, second, null]);
});

test("checkpoint writes wait for an in-flight save and skip superseded values", async () => {
    let releaseWrite = () => {};
    const pending = new Promise<void>(resolve => { releaseWrite = resolve; });
    const first = checkpoint("first");
    const latest = checkpoint("latest");
    const {api, writes} = resumeFixture(value => value === first ? pending : undefined);

    api.saveFlashcardV2ReviewResume(first);
    await flushWrites();
    api.clearFlashcardV2ReviewResume(first.sessionID);
    api.saveFlashcardV2ReviewResume(latest);
    await flushWrites();
    assert.deepEqual(writes, [first]);
    releaseWrite();
    await flushWrites();
    assert.deepEqual(writes, [first, latest]);
});


test("resume follows the original queued card, then falls back around finished and removed cards", () => {
    const {api} = resumeFixture();
    const item = (id: string, status = "queued", generationStatus = "active") => ({card: {id, generationStatus},
        sessionCard: {status}});
    const queue = [
        item("already-rated", "reviewed"), item("deferred"), item("remaining"), item("visible"),
    ];
    const saved = checkpoint("session");
    assert.equal(api.selectFlashcardV2Resume(queue, 1000, saved).index, 3);
    queue[3].card.generationStatus = "deleted";
    assert.equal(api.selectFlashcardV2Resume(queue, 1000, saved).index, 2);
    queue[2].sessionCard.status = "skipped";
    assert.equal(api.selectFlashcardV2Resume(queue, 1000, saved).index, 1);
});

test("resuming a saved session verifies its status and avoids starting a replacement session", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const begin = source.indexOf("    if (resume) {\n        let found = false;");
    const end = source.indexOf("\n};", begin);
    const script = compile("(() => {\n" + source.slice(begin, end) + "\n})();");
    for (const status of ["active", "completed", undefined]) {
        const requests: string[] = [];
        const released: string[] = [];
        let ready = 0;
        runInNewContext(script, {
            withFlashcardLoading: <T>(request: Promise<T>) => request,
            resume: checkpoint("saved"), sessionID: "saved", mount: {signal: {aborted: false}, close: () => released.push("close")},
            onSessionReady: () => ready++, clearFlashcardV2ReviewResume: (id: string) => released.push(id),
            resumeReservation: () => released.push("reservation"),
            releaseOpening: () => released.push("release"), showMessage: () => released.push("message"),
            window: {siyuan: {languages: {flashcardLoadFailed: "failed"}}},
            isFlashcardV2Object: (value: unknown) => !!value && typeof value === "object",
            fetchPost: async (url: string, params: {entityID: string; entityType: string}, done: (result: object) => void) => {
                requests.push(url);
                assert.equal(params.entityID, "saved");
                assert.equal(params.entityType, "studySession");
                done({data: {found: status !== undefined, revision: {payload: {status}}}});
            },
        });
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.deepEqual(requests, ["/api/flashcard/getEntity"]);
        assert.equal(ready, status === "active" ? 1 : 0);
        assert.deepEqual(released, status === "active" ? [] : ["saved", "reservation", "release", "message", "close"]);
    }
});

test("only an inactive renderer can retire a saved session and a failure can be retried", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const begin = source.indexOf("export const abandonFlashcardV2ReviewResume");
    const end = source.indexOf("\nconst isFlashcardV2Flag", begin);
    const script = compile(source.slice(begin, end));
    const saved = checkpoint("saved");
    for (const status of ["open", "active", "completed", "failed"]) {
        const requests: string[] = [];
        const events: string[] = [];
        const api = {} as typeof import("./flashcardV2Session");
        const app = {} as Parameters<typeof api.abandonFlashcardV2ReviewResume>[0];
        runInNewContext(script, {
            exports: api,
            isFlashcardV2ReviewOpen: () => status === "open",
            trackOpenFlashcardV2Review: () => () => events.push("released"),
            isFlashcardV2Object: (value: unknown) => !!value && typeof value === "object",
            fetchSyncPost: async (url: string) => {
                requests.push(url);
                return {code: 0, data: {found: true, revision: {payload: {status: status === "completed" ? status : "active"}}}};
            },
            finishSession: async (id: string, endedStatus: string, done: () => void) => {
                requests.push(endedStatus);
                assert.equal(id, saved.sessionID);
                if (status !== "failed") { done(); }
            },
            emitFlashcardV2Lifecycle: (_app: unknown, event: string) => events.push(event),
        });

        assert.equal(await api.abandonFlashcardV2ReviewResume(app, saved), status === "active" || status === "completed");
        assert.deepEqual(requests, status === "open" ? [] : status === "completed" ?
            ["/api/flashcard/getEntity"] : ["/api/flashcard/getEntity", "abandoned"]);
        assert.deepEqual(events, status === "open" ? [] : status === "active" ?
            ["flashcard-review-session-ended", "released"] : ["released"]);
    }
});
