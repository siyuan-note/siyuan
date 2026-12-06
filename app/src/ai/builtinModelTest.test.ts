import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("model detection requires approval and queries the same billing receipt after a lost response", async () => {
    class BuiltinAISendCancelled extends Error {}
    const modelId = "builtin:deepseek/deepseek-flash";
    const receipt = {terminal: true, billingState: "SETTLED"};
    const visited: string[] = [];
    let approved = false;
    const {testBuiltinAIModel} = loadModule<typeof import("./builtinModelTest")>("src/ai/builtinModelTest.ts", {
        AbortController,
        window: new EventTarget(),
        require: () => ({
            BuiltinAISendCancelled,
            CLOUD_USER_CHANGED_EVENT: "account-changed",
            getBuiltinAISession: () => "0:alice:1",
            getBuiltinAIModels: () => [{id: modelId, modelKey: "deepseek-flash"}],
            prepareBuiltinAISend: async (scene: string, selected: string) => {
                assert.equal(scene, "modelTest");
                assert.equal(selected, modelId);
                if (!approved) throw new BuiltinAISendCancelled();
                return {snapshotId: "reviewed-prompt", builtinRequestKey: "stable-receipt"};
            },
            trackBuiltinAIRequest: async (key: string) => { visited.push("track " + key); },
            fetchWithAppId: async (path: string, init: RequestInit) => {
                assert.equal(path, "/api/ai/testModel");
                assert.deepEqual(JSON.parse(String(init.body)), {
                    model: "deepseek-flash", modelId, snapshotId: "reviewed-prompt", builtinRequestKey: "stable-receipt",
                });
                visited.push(path);
                throw new Error("response not delivered");
            },
            refreshBuiltinAIAccount: async () => {},
            lookupBuiltinAIRequest: async (key: string) => {
                visited.push("lookup " + key);
                return receipt;
            },
        }),
    });
    await assert.rejects(testBuiltinAIModel(modelId), BuiltinAISendCancelled);
    assert.deepEqual(visited, []);
    approved = true;
    assert.equal(await testBuiltinAIModel(modelId), receipt);
    assert.deepEqual(visited, ["track stable-receipt", "/api/ai/testModel", "lookup stable-receipt"]);
});
