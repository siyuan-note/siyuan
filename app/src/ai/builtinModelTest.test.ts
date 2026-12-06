import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("model detection sends immediately and queries the same billing receipt after a lost response", async () => {
    const modelId = "builtin:deepseek/deepseek-flash";
    const models = [{id: modelId, providerKey: "deepseek", modelKey: "deepseek-flash", label: "siyuan-dsf"}];
    const receipt = {terminal: true, billingState: "SETTLED"};
    const visited: string[] = [];
    let confirmed = false;
    const window = Object.assign(new EventTarget(), {siyuan: {languages: {}}});
    class BuiltinAISendCancelled extends Error {}
    const {testBuiltinAIModel} = loadModule<typeof import("./builtinModelTest")>("src/ai/builtinModelTest.ts", {
        AbortController,
        window,
        require: () => ({
            BuiltinAISendCancelled,
            CLOUD_USER_CHANGED_EVENT: "account-changed",
            getBuiltinAISession: () => "0:alice:1",
            getBuiltinAIModels: () => models,
            genUUID: () => "stable-receipt",
            trackBuiltinAIRequest: async (key: string) => { visited.push("track " + key); },
            fetchWithAppId: async (path: string, init: RequestInit) => {
                assert.equal(path, "/api/ai/testModel");
                assert.deepEqual(JSON.parse(String(init.body)), {
                    model: "deepseek-flash", modelId, builtinRequestKey: "stable-receipt",
                });
                visited.push(path);
                if (confirmed) {
                    return new Response(JSON.stringify({code: 0, data: {matched: true}}));
                }
                throw new Error("response not delivered");
            },
            refreshBuiltinAIAccount: async () => {},
            lookupBuiltinAIRequest: async (key: string) => {
                visited.push("lookup " + key);
                if (confirmed) return new Promise(() => {});
                return receipt;
            },
        }),
    });
    assert.equal(await testBuiltinAIModel(modelId), true);
    assert.deepEqual(visited, ["track stable-receipt", "/api/ai/testModel", "lookup stable-receipt"]);
    confirmed = true;
    visited.length = 0;
    assert.equal(await testBuiltinAIModel(modelId), true);
    assert.deepEqual(visited, ["track stable-receipt", "/api/ai/testModel", "lookup stable-receipt"]);
});
