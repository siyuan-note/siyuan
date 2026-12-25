import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isCallExpression, isIdentifier, ModuleKind, transpileModule, type Node as TSNode} from "../../../testSupport/typescript.mjs";

const fixture = (models: Array<{name: string}> = []) => {
    const source = createSourceFile("aiProviderUi.ts", readFileSync("src/config/tabs/ai/aiProviderUi.ts", "utf8"));
    let callback: string;
    const visit = (node: TSNode) => {
        if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === "mountChatGPTAccount") {
            callback = node.arguments[2].getText(source);
        }
        node.forEachChild(visit);
    };
    visit(source);
    assert.ok(callback);
    const calls: string[] = [];
    const exports = {} as {update: (ready: boolean, refreshModels: boolean) => void};
    const context = {
        exports, draft: {models}, modelsContainer: {}, fetchingModels: false, chatGPTAccountReady: false,
        availableModels: ["previous-account-model"], availableModelDisplayNames: {previous: "Previous"},
        availableModelContextLengths: {previous: 100}, hasFetchedModels: true,
        updateModelActionButtons: () => {}, renderDraftModels: () => {}, fetchModels: () => calls.push("fetch"),
    };
    runInNewContext(transpileModule("exports.update = " + callback + ";", {compilerOptions: {module: ModuleKind.CommonJS}}).outputText, context);
    return {update: exports.update, context, calls};
};

test("opening account settings does not fetch models, even when the draft is empty", () => {
    for (const models of [[], [{name: "saved-model"}]]) {
        const f = fixture(models);
        f.update(true, false);
        f.update(true, false);
        assert.equal(f.calls.length, 0);
        assert.equal(f.context.draft.models, models);
    }
});

test("a newly authorized account fetches models and clears the previous catalog", () => {
    const f = fixture();
    f.update(true, true);
    assert.equal(f.calls.length, 1);
    assert.equal(f.context.availableModels.length, 0);
    assert.equal(Object.keys(f.context.availableModelDisplayNames).length, 0);
    assert.equal(Object.keys(f.context.availableModelContextLengths).length, 0);
    assert.equal(f.context.hasFetchedModels, false);
});

test("switching to an unauthorized account clears suggestions without fetching", () => {
    const f = fixture();
    f.update(false, true);
    assert.equal(f.calls.length, 0);
    assert.equal(f.context.availableModels.length, 0);
    assert.equal(f.context.chatGPTAccountReady, false);
});

test("account updates do not start a second model request while one is in progress", () => {
    const f = fixture();
    f.context.fetchingModels = true;
    f.update(true, true);
    assert.equal(f.calls.length, 0);
});

test("refreshing a ChatGPT model updates the window without changing its compaction threshold", () => {
    const source = createSourceFile("aiProviderUi.ts", readFileSync("src/config/tabs/ai/aiProviderUi.ts", "utf8"));
    let callback: string;
    const visit = (node: TSNode) => {
        if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === "fetchPost" &&
            node.arguments[0].getText(source) === '"/api/ai/listModels"') {
            callback = node.arguments[2].getText(source);
        }
        node.forEachChild(visit);
    };
    visit(source);
    assert.ok(callback);
    const models = [{name: "paper", contextLength: 200000, compactionThreshold: 180000}, {name: "other"}];
    const context = {
        draft: {authType: "chatgpt", models, accountID: "current"}, view: {isConnected: true}, requestedAccountID: "current",
        availableModels: [] as string[], availableModelDisplayNames: {}, availableModelContextLengths: {} as Record<string, number>,
        getAvailableModelContextLength: (name: string): number => context.availableModelContextLengths[name],
        modelsContainer: {}, renderDraftModels: () => {}, showMessage: () => {},
        window: {siyuan: {languages: {fetchAvailableModelsSuccess: "OK"}}},
        response: {code: 0, data: {models: ["paper", "other"], contextLengths: {paper: 1000000}}},
    };
    runInNewContext(transpileModule("(" + callback + ")(response);", {compilerOptions: {module: ModuleKind.CommonJS}}).outputText, context);
    assert.deepEqual(models, [{name: "paper", contextLength: 1000000, compactionThreshold: 180000}, {name: "other"}]);
});
