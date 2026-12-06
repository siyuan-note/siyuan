import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("model detection requires approval and queries the same billing receipt after a lost response", async () => {
    class BuiltinAIError extends Error {}
    const modelId = "builtin:deepseek/deepseek-flash";
    const models = [{id: modelId, providerKey: "deepseek", modelKey: "deepseek-flash", label: "siyuan-dsf"}];
    const receipt = {terminal: true, billingState: "SETTLED"};
    const visited: string[] = [];
    const window = Object.assign(new EventTarget(), {siyuan: {languages: {
        testConnection: "Test connection", aiBuiltinModelTestScope: "Charges are based on actual usage",
        aiBuiltinAgreeTest: "Agree and test",
    }}});
    let prompt: import("../dialog/confirmDialog").IConfirmDialogOptions;
    const {BuiltinAISendCancelled, prepareBuiltinAISend} = loadModule<typeof import("./builtinDisclosure")>("src/ai/builtinDisclosure.ts", {
        window,
        require: () => ({
            BuiltinAIError,
            CLOUD_USER_CHANGED_EVENT: "account-changed",
            getBuiltinAISession: () => "0:alice:1",
            getBuiltinAIModels: () => models,
            genUUID: () => "stable-receipt",
            escapeHtmlTextAndAttr: (text: string) => text,
            requestBuiltinAI: async (action: string, input: {scene: string}) => {
                assert.equal(action, "prepare");
                assert.equal(input.scene, "modelTest");
                return {snapshotId: "reviewed-prompt", previewText: "Reply with OK.", expiresAt: Date.now() + 60000};
            },
            confirmDialog: (options: typeof prompt) => { prompt = options; },
        }),
    });
    const {testBuiltinAIModel} = loadModule<typeof import("./builtinModelTest")>("src/ai/builtinModelTest.ts", {
        AbortController,
        window,
        require: () => ({
            BuiltinAISendCancelled,
            CLOUD_USER_CHANGED_EVENT: "account-changed",
            getBuiltinAISession: () => "0:alice:1",
            getBuiltinAIModels: () => models,
            prepareBuiltinAISend,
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
    const cancelled = testBuiltinAIModel(modelId);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prompt.title, "Test connection");
    assert.equal(prompt.confirmLabel, "Agree and test");
    assert.match(prompt.text, /actual usage/);
    assert.doesNotMatch(prompt.text, /Reply with OK/);
    prompt.cancel(undefined);
    await assert.rejects(cancelled, BuiltinAISendCancelled);
    assert.deepEqual(visited, []);
    const confirmed = testBuiltinAIModel(modelId);
    await new Promise(resolve => setImmediate(resolve));
    prompt.confirm();
    assert.equal(await confirmed, receipt);
    assert.deepEqual(visited, ["track stable-receipt", "/api/ai/testModel", "lookup stable-receipt"]);
});
