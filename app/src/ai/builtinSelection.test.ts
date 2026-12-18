import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../testSupport/typescript.mjs";

test("paid model defaults are restored only for the explicitly configured scene and account scope", () => {
    const modelId = "builtin:deepseek/deepseek-flash";
    const account = {
        accountStatus: 1, statusVersion: 1,
        models: [{providerKey: "deepseek", modelKey: "deepseek-flash", name: "DeepSeek Flash", capabilities: {text: true}}],
    };
    const config = {
        ai: {agent: {modelId, builtinDefault: undefined as Config.IBuiltinAIDefault}, editing: {modelId},
            memory: {modelId, builtinDefault: undefined as Config.IBuiltinAIDefault}},
        cloudRegion: 0, system: {id: "device", workspaceDir: "/workspace"},
    };
    const user = {userId: "alice"};
    let ready = true;
    const source = transpileModule(readFileSync("src/ai/builtinSelection.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS},
    }).outputText;
    const load = () => {
        const exports = {};
        runInNewContext(source, {
            exports,
            require: () => ({
                getBuiltinAIAccount: () => ready ? {session: user.userId, account} : undefined,
                isDisabledFeature: () => false,
            }),
            window: {siyuan: {config, user, languages: {aiBuiltinModelLabel: "SiYuan ${model}"}}},
        });
        return exports as typeof import("./builtinSelection");
    };
    const selection = load();
    assert.equal(selection.getBuiltinAIModels()[0].label, "siyuan-dsf");
    assert.equal(selection.getBuiltinAIModels()[0].id, modelId);
    assert.equal(selection.getBuiltinAIDefault("agent"), "");
    assert.equal(selection.getBuiltinAIDefault("editing"), "");
    assert.equal(selection.getBuiltinAIDefault("memory"), "");
    config.ai.agent.builtinDefault = JSON.parse(JSON.stringify(selection.createBuiltinAIDefault(modelId)));
    config.ai.memory.builtinDefault = JSON.parse(JSON.stringify(selection.createBuiltinAIDefault(modelId)));
    const restarted = load();
    assert.equal(restarted.getBuiltinAIDefault("agent"), modelId);
    assert.equal(restarted.getBuiltinAIDefault("editing"), "");
    assert.equal(restarted.getBuiltinAIDefault("memory"), modelId);
    ready = false;
    assert.equal(restarted.getConfiguredBuiltinAIDefault("agent")?.modelId, modelId);
    assert.equal(restarted.getBuiltinAIDefault("agent"), "");
    ready = true;
    const checkScope = (mutate: () => void, restore: () => void) => {
        mutate();
        assert.equal(restarted.getBuiltinAIDefault("agent"), "");
        assert.equal(restarted.getBuiltinAIDefault("memory"), "");
        restore();
        assert.equal(restarted.getBuiltinAIDefault("agent"), modelId);
        assert.equal(restarted.getBuiltinAIDefault("memory"), modelId);
    };
    checkScope(() => { user.userId = "bob"; }, () => { user.userId = "alice"; });
    checkScope(() => { config.cloudRegion = 1; }, () => { config.cloudRegion = 0; });
    checkScope(() => { config.system.id = "device-2"; }, () => { config.system.id = "device"; });
    checkScope(() => { config.system.workspaceDir = "/another"; }, () => { config.system.workspaceDir = "/workspace"; });
    checkScope(() => { account.accountStatus = 2; }, () => { account.accountStatus = 1; });
    checkScope(() => { account.statusVersion = 2; }, () => { account.statusVersion = 1; });
});
