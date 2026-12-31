import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const compiled = transpileModule(readFileSync("src/dialog/exitRequest.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const fixture = (mobile = false) => {
    let resolve: (value: unknown) => void;
    let reject: (error: Error) => void;
    let expire: () => void;
    const requests: unknown[][] = [];
    const activeProgress = new Set(["otherProgress"]);
    const inputListeners = new Map<string, (event: Event) => void>();
    const timers = new Map<number, () => void>();
    const actions = new Map<string, () => void>();
    const dialogs: {destroyed: boolean, content: {innerHTML: string}, buttons: {click?: () => void}[]}[] = [];
    const exports: any = {};
    runInNewContext(compiled, {
        exports,
        AbortController,
        document: {querySelector: (): null => null},
        window: {siyuan: {languages: {exitWaiting: "Saving",
            exitWaitFailed: "Exit could not be confirmed", close: "Close", cancel: "Cancel", retry: "Retry",
            skipExitSync: "Skip sync and exit", skipExitSyncTip: "Unsynced changes remain on this device"}},
            setTimeout: (callback: () => void, timeout: number) => {
                assert.equal(timeout, 12000);
                timers.set(1, callback);
                return 1;
            },
            clearTimeout: (timer: number) => timers.delete(timer),
            addEventListener: (type: string, listener: (event: Event) => void) => inputListeners.set(type, listener),
            removeEventListener: (type: string) => inputListeners.delete(type)},
        console: {warn: () => {}},
        require: (name: string) => {
            if (name === "../util/functions") return {isMobile: () => mobile};
            if (name === "./progress") return {progressLoading: (data: {code: number}, id: string,
                                                               action?: Parameters<typeof import("./progress").progressLoading>[2]) => {
                if (data.code === 2) { activeProgress.delete(id); actions.delete(id); }
                else {
                    assert.equal(data.code, 1);
                    activeProgress.add(id);
                }
                if (action) {
                    assert.equal(action.label, "Skip sync and exit");
                    assert.match(action.description, /Unsynced/);
                    assert.equal(action.dismissOnClick, true);
                    actions.set(id, action.callback);
                }
            }};
            if (name === "../util/escape") return {escapeHtml: (value: string) => value};
            if (name === "../util/hostCapabilities") return {sanitizeKernelHTML: (value: string) => value};
            if (name === "../util/fetch") return {fetchSyncPost: (...args: unknown[]) => {
                requests.push(args);
                return new Promise((done, fail) => {
                    resolve = done; reject = fail;
                    (args[4] as AbortSignal)?.addEventListener("abort", () => fail(new Error("Aborted")), {once: true});
                });
            }};
            if (name === "../util/fetchTimeout") return {withFetchTimeout: (request: (signal: AbortSignal) => Promise<unknown>,
                                                                          signal: AbortSignal, timeout: number) => {
                assert.equal(timeout, 600000);
                return Promise.race([request(signal), new Promise((_done, fail) => {
                    expire = () => fail(new Error("Timeout"));
                })]);
            }};
            if (name === "./adaptiveDialog") return {AdaptiveDialog: class {
                state = {
                    destroyed: false,
                    buttons: [0, 1].map(() => ({
                        click: undefined as () => void,
                        addEventListener(name: string, callback: () => void) {
                            assert.equal(name, "click");
                            this.click = callback;
                        },
                        focus: () => {},
                    })),
                    content: {innerHTML: "", querySelectorAll: () => this.state.buttons},
                };
                element = {querySelectorAll: () => this.state.buttons};
                constructor(options: {content: string, disableClose: boolean}) {
                    assert.equal(options.disableClose, true);
                    this.state.content.innerHTML = options.content;
                    dialogs.push(this.state);
                }
                focusWhenReady(target: () => {focus: () => void}) { target().focus(); }
                destroy() { this.state.destroyed = true; }
            }};
            throw new Error(name);
        },
    });
    return {request: exports.requestSystemExit as (options: unknown, response: (value: any) => void) => Promise<void>,
        requests, dialogs, activeProgress, inputListeners, timers, actions,
        resolve: (value: unknown) => resolve(value), reject: (error: Error) => reject(error),
        expire: () => expire()};
};

test("mobile exit failure retains an explicit cancel action while desktop retains Close", async () => {
    for (const mobile of [false, true]) {
        const state = fixture(mobile);
        const pending = state.request({force: false}, () => {});
        await Promise.resolve();
        state.reject(new Error("Exit failed"));
        await pending;
        assert.match(state.dialogs[0].content.innerHTML, mobile ? />Cancel</ : />Close</);
        state.dialogs[0].buttons[0].click();
        assert.equal(state.dialogs[0].destroyed, true);
    }
});

test("slow exit retains endless progress and delivers success, sync failure and update confirmation", async () => {
    for (const code of [0, 1, 2]) {
        const state = fixture();
        const responses: unknown[] = [];
        const options = {force: false, setCurrentWorkspace: true};
        const pending = state.request(options, response => responses.push(response));
        assert.equal(state.request(options, () => assert.fail("duplicate exit")), pending);
        await Promise.resolve();
        assert.equal(state.dialogs.length, 0);
        assert.ok(state.activeProgress.has("exitProgress"));
        assert.equal(state.inputListeners.size, 4);
        assert.deepEqual(responses, []);
        const response = {code, msg: "", data: {installPkgPath: "update.dmg"}};
        state.resolve(response);
        await pending;
        assert.deepEqual([...state.activeProgress], ["otherProgress"]);
        assert.equal(state.inputListeners.size, 0);
        assert.deepEqual(responses, [response]);
        assert.equal(state.requests[0][0], "/api/system/exit");
        assert.equal(state.requests[0][1], options);
        assert.equal(state.requests[0][3], false);
    }
});

test("slow exit offers a choice without automatically skipping synchronization", async () => {
    const state = fixture();
    const pending = state.request({force: false, setCurrentWorkspace: true}, () => {});
    assert.equal(state.actions.size, 0);
    state.timers.get(1)();
    assert.equal(state.requests.length, 1);
    const skip = state.actions.get("exitProgress");
    assert.equal((state.requests[0][4] as AbortSignal).aborted, false);
    state.resolve({code: 0});
    await pending;
    assert.equal(state.actions.size, 0);
    assert.equal(state.timers.size, 0);
    skip();
    assert.equal((state.requests[0][4] as AbortSignal).aborted, false);
    assert.equal(state.requests.length, 1);
});

test("one click cancels synchronization and waits for safe force cleanup", async () => {
    const state = fixture();
    const responses: unknown[] = [];
    const pending = state.request({force: false, setCurrentWorkspace: false}, value => responses.push(value));
    state.timers.get(1)();
    const blocked = (key: string, repeat = false) => {
        let prevented = false;
        state.inputListeners.get("keydown")({type: "keydown", key, repeat,
            target: {closest: () => true}, preventDefault: () => { prevented = true; }} as unknown as Event);
        return prevented;
    };
    assert.equal(blocked("Tab"), true, "Tab moved focus under the exit overlay");
    assert.equal(blocked("Enter", true), true, "a held Enter key could skip sync");
    assert.equal(blocked("Enter"), false);
    const skip = state.actions.get("exitProgress");
    skip();
    assert.equal((state.requests[0][4] as AbortSignal).aborted, true);
    skip();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.requests.length, 2);
    assert.equal((state.requests[1][1] as {force: boolean}).force, true);
    assert.equal((state.requests[1][1] as {setCurrentWorkspace: boolean}).setCurrentWorkspace, false);
    assert.equal((state.requests[1][1] as {execInstallPkg: number}).execInstallPkg, 1);
    assert.deepEqual(responses, []);
    assert.ok(state.activeProgress.has("exitProgress"));
    assert.equal(state.inputListeners.size, 4);
    state.resolve({code: 0});
    await pending;
    assert.equal(responses.length, 1);
    assert.equal(state.dialogs.length, 0);
    assert.equal(state.inputListeners.size, 0);
});

test("skip racing a successful exit does not start a second request", async () => {
    const state = fixture();
    const responses: unknown[] = [];
    const pending = state.request({force: false}, value => responses.push(value));
    state.timers.get(1)();
    state.resolve({code: 0});
    state.actions.get("exitProgress")();
    await pending;
    assert.equal(state.requests.length, 1);
    assert.deepEqual(responses, [{code: 0}]);
});

test("failed force cleanup stays open and retries the chosen force exit", async () => {
    const state = fixture();
    const pending = state.request({force: false, setCurrentWorkspace: true}, () => {});
    state.timers.get(1)();
    state.actions.get("exitProgress")();
    await new Promise(resolve => setImmediate(resolve));
    state.reject(new Error("kernel unavailable"));
    await pending;
    assert.equal(state.dialogs.length, 1);
    state.dialogs[0].buttons[1].click();
    assert.equal((state.requests[2][1] as {force: boolean}).force, true);
    assert.equal(state.timers.size, 0);
    state.resolve({code: 0});
    await state.request({}, () => assert.fail("duplicate retry"));
});

test("network failure, timeout and invalid responses preserve the host and allow retry", async () => {
    for (const failure of ["network", "timeout", "response"]) {
        const state = fixture();
        const responses: unknown[] = [];
        const pending = state.request({force: false, setCurrentWorkspace: true}, value => responses.push(value));
        if (failure === "network") state.reject(new Error("offline"));
        else if (failure === "timeout") state.expire();
        else state.resolve({code: -1});
        await pending;
        assert.deepEqual([...state.activeProgress], ["otherProgress"]);
        assert.equal(state.inputListeners.size, 0);
        assert.equal(state.dialogs[0].destroyed, false);
        assert.match(state.dialogs[0].content.innerHTML, /Exit could not be confirmed/);
        assert.deepEqual(responses, []);
        state.dialogs[0].buttons[1].click();
        assert.equal(state.requests.length, 2);
        assert.equal(state.dialogs[0].destroyed, true);
        assert.ok(state.activeProgress.has("exitProgress"));
        state.resolve({code: 0});
        await state.request({}, () => assert.fail("duplicate retry"));
        assert.equal(responses.length, 1);
    }
});
