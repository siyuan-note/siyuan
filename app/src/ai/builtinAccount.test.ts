import * as assert from "node:assert/strict";
import {test} from "node:test";
import {CLOUD_USER_CHANGED_EVENT, createCloudUserRefresh} from "../config/tabs/cloudUser";
import {loadModule} from "../testSupport/loadModule";

const setup = () => {
    const window = Object.assign(new EventTarget(), {
        siyuan: {user: {userId: "alice"}, config: {cloudRegion: 0}},
    });
    const document = Object.assign(new EventTarget(), {hidden: false});
    let now = 0;
    let session = 0;
    const requests: Array<{userId: string; respond: (balance: string) => void}> = [];
    const api = loadModule<typeof import("./builtinAccount")>("src/ai/builtinAccount.ts", {
        window, document,
        require: (name: string) => {
            switch (name) {
                case "../config/tabs/cloudUser": return {
                    CLOUD_USER_CHANGED_EVENT,
                    getCloudUserSession: () => session,
                    createCloudUserRefresh: <T>(request: (key: string) => Promise<T>, _now: () => number, cooldownMs: number) =>
                        createCloudUserRefresh(request, () => now, cooldownMs),
                };
                case "../util/fetchTimeout": return {withFetchTimeout: (fetch: (signal: AbortSignal) => unknown) =>
                    fetch(new AbortController().signal)};
                case "../util/fetchWithAppId": return {fetchWithAppId: (url: string) => {
                    assert.equal(url, "/api/ai/builtin/getAccount");
                    return new Promise(resolve => requests.push({
                        userId: window.siyuan.user.userId,
                        respond: (availableUnits) => resolve({
                            ok: true,
                            json: async () => ({code: 0, data: {accountStatus: 1, availableUnits}}),
                        }),
                    }));
                }};
            }
            throw new Error(name);
        },
    });
    return {
        api, window, document, requests,
        setTime: (value: number) => { now = value; },
        switchUser: (userId: string) => {
            window.siyuan.user = {userId};
            session++;
            window.dispatchEvent(new Event(CLOUD_USER_CHANGED_EVENT));
        },
    };
};

test("foreground events and model discovery share a five-minute account refresh cooldown", async () => {
    const {api, document, window, requests, setTime} = setup();
    const stop = api.subscribeBuiltinAIAccount(() => {});
    const first = api.refreshBuiltinAIAccount(false);
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
    assert.equal(requests.length, 1);
    requests[0].respond("100");
    await first;

    setTime(299_999);
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await api.refreshBuiltinAIAccount(false);
    assert.equal(requests.length, 1);
    assert.equal(api.getBuiltinAIAccount()?.account?.availableUnits, "100");

    setTime(300_000);
    document.dispatchEvent(new Event("visibilitychange"));
    const automatic = api.refreshBuiltinAIAccount(false);
    await Promise.resolve();
    assert.equal(requests.length, 2);
    requests[1].respond("90");
    await automatic;

    const manual = api.refreshBuiltinAIAccount();
    await Promise.resolve();
    assert.equal(requests.length, 3);
    requests[2].respond("80");
    await manual;
    assert.equal(api.getBuiltinAIAccount()?.account?.availableUnits, "80");
    stop();
});

test("returning from payment and changing accounts bypass the account cooldown", async () => {
    const {api, document, window, requests, switchUser} = setup();
    const first = api.refreshBuiltinAIAccount(false);
    const stop = api.subscribeBuiltinAIAccount(() => {});
    await Promise.resolve();
    requests[0].respond("100");
    await first;

    api.markBuiltinAIRechargeOpened();
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    assert.equal(requests.length, 1);
    document.hidden = false;
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
    assert.equal(requests.length, 2);
    const beforeSwitch = api.refreshBuiltinAIAccount(false);

    switchUser("bob");
    const afterSwitch = api.refreshBuiltinAIAccount(false);
    await Promise.resolve();
    assert.equal(api.getBuiltinAIAccount()?.account, undefined);
    assert.deepEqual(requests.map(request => request.userId), ["alice", "alice", "bob"]);
    requests[2].respond("20");
    await afterSwitch;
    requests[1].respond("120");
    await beforeSwitch;
    assert.equal(api.getBuiltinAIAccount()?.account?.availableUnits, "20");
    stop();
});
