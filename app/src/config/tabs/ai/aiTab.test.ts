import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../../../testSupport/typescript.mjs";

test("shared AI settings place long-term memory last, immediately after rerank", () => {
    const groups: string[] = [];
    const group = new Proxy({}, {get: () => () => {}});
    const tab = {group: (id: string) => { groups.push(id); return group; }};
    const languages = new Proxy({}, {get: (_target, key) => String(key)});
    const requireStub = (name: string): object => {
        if (name === "../../../protyle/util/compatibility") {
            return {isDisabledFeature: () => false};
        }
        if (name === "./aiMemory" || name === "./aiWeb") {
            const exported = {};
            const source = name === "./aiMemory" ? "src/config/tabs/ai/aiMemory.ts" : "src/config/tabs/ai/aiWeb.ts";
            runInNewContext(transpileModule(readFileSync(source, "utf8"), {
                compilerOptions: {module: ModuleKind.CommonJS},
            }).outputText, {
                exports: exported,
                window: {siyuan: {languages, config: {ai: {web: {}}}}},
                require: requireStub,
            });
            return exported;
        }
        return new Proxy({}, {get: () => (): unknown[] => []});
    };
    const config = {system: {container: "std"}};
    const exported = {} as {registerAiTab: (tab: unknown) => void};
    runInNewContext(transpileModule(readFileSync("src/config/tabs/ai/aiTab.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS},
    }).outputText, {exports: exported, window: {siyuan: {languages, config}}, require: requireStub});
    exported.registerAiTab(tab);
    assert.deepEqual(groups, [
        "providers", "editing", "agent", "web", "decision", "skills", "imageGeneration",
        "mcp", "cloudMcp", "mcpOAuth", "embedding", "rerank", "memory",
    ]);
    for (const container of ["docker", "android", "ios", "harmony"]) {
        groups.length = 0;
        config.system.container = container;
        exported.registerAiTab(tab);
        assert.equal(groups.includes("cloudMcp"), container === "docker");
    }
});

test("restricted AI settings keep the fixed provider's API key and the account-gated wallet", async () => {
    const provider = {id: "deepseek-preview", displayName: "DeepSeek", baseURL: "https://api.deepseek.com",
        apiKey: "", models: [{name: "deepseek-flash"}]};
    const saved: {path: string; value: unknown}[] = [];
    const groups: string[] = [];
    const controls: {desc: string; mode: string; save: (value: string) => Promise<void>}[] = [];
    const slots: {key: string; html: () => string}[] = [];
    const exported = {} as {registerAiTab: (tab: unknown) => void};
    const source = readFileSync("src/config/tabs/ai/aiTab.ts", "utf8");
    runInNewContext(transpileModule(source, {compilerOptions: {module: ModuleKind.CommonJS}}).outputText, {
        exports: exported,
        window: {siyuan: {config: {ai: {providers: [provider]}}, languages: {apiProvider: "Provider", apiKey: "API Key"}}},
        require: (name: string) => {
            if (name === "../../../protyle/util/compatibility") {
                return {isDisabledFeature: (feature: string) => feature === "ai-unrestricted-providers"};
            }
            if (name === "./aiRuntime") {
                return {aiConfigApi: {patch: (path: string, value: unknown) => {
                    saved.push({path, value});
                    return Promise.resolve();
                }}};
            }
            if (name === "./aiUi") {
                return {getModelPickerKeywords: (): string[] => []};
            }
            if (name === "./aiMemory") {
                return {registerAiMemoryGroup: (_tab: unknown, builtinOnly: boolean) => assert.equal(builtinOnly, true)};
            }
            return {};
        },
    });
    exported.registerAiTab({group: (id: string) => {
        groups.push(id);
        return {
            textBlock: (_id: string, control: typeof controls[0]) => controls.push(control),
            slot: (slot: typeof slots[0]) => slots.push(slot),
        };
    }});
    assert.deepEqual(groups, ["providers", "editing", "agent"]);
    assert.deepEqual(slots.map(slot => slot.key), ["builtinAI", "editingModelPicker", "agentModelPicker"]);
    assert.match(slots[0].html(), /data-builtin-ai-wallet><\/div>/);
    assert.equal(controls.length, 1);
    assert.equal(controls[0].mode, "input-password");
    assert.match(controls[0].desc, /deepseek-flash.*https:\/\/api\.deepseek\.com/);
    await controls[0].save("test-input");
    assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{
        path: "providers", value: [{...provider, apiKey: "test-input"}],
    }]);
});

test("Cloud MCP settings separate requests, approved apps and access history", () => {
    const languages = new Proxy({}, {get: (_target, key) => String(key)});
    const config = {readonly: false};
    const siyuan = {languages, config, user: {userSiYuanSubscriptionStatus: 0, userSiYuanProExpireTime: -1, userSiYuanOneTimePayStatus: 0}};
    const exported = {} as {canUseCloudMcp: () => boolean, cloudMcpHtml: (status: object, expanded?: boolean) => string};
    runInNewContext(transpileModule(readFileSync("src/config/tabs/ai/cloudMcp.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS},
    }).outputText, {
        exports: exported, window: {siyuan},
        require: () => ({escapeHtmlTextAndAttr: (value: string) => value.replaceAll("<", "&lt;")}),
    });
    const status = {
        enabled: true, state: "online", endpoint: "https://cloud.example/apis/siyuan/mcp",
        pending: [{app: "<pending>", id: "flow"}], grants: [{app: "Claude", id: "grant"}],
        history: [{app: "ChatGPT", method: "POST", time: 1000}],
    };
    const html = exported.cloudMcpHtml(status);
    assert.match(html, /mcpStatusConnected/);
    assert.match(html, /b3-button--remove" data-action="deny"/);
    assert.match(html, /b3-button--outline" data-action="accept"/);
    assert.match(html, /data-action="accept" data-id="flow"/);
    assert.match(html, /data-action="revoke" data-id="grant"/);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /ChatGPT · POST/);
    const expanded = exported.cloudMcpHtml(status, true);
    assert.match(expanded, /aria-expanded="true"/);
    assert.match(expanded, /b3-list-item__arrow--open/);
    assert.match(expanded, /ChatGPT · POST/);
    assert.doesNotMatch(html, /<pending>/);
    assert.match(html, /mcp-clients\/claude\.svg/);
    assert.match(expanded, /mcp-clients\/openai\.svg/);
    assert.doesNotMatch(html, /cloudMCPLocalClient/);
    for (const [app, icon] of [["千问办公", "qwen"], ["豆包工作", "doubao"], ["WorkBuddy", "workbuddy"]]) {
        const local = exported.cloudMcpHtml({...status, pending: [{app: app + " · [::1]:4000", id: "flow"}]});
        assert.ok(local.includes("/stage/images/mcp-clients/" + icon + ".svg"));
        assert.match(local, /cloudMCPLocalClient/);
    }
    const unknown = exported.cloudMcpHtml({state: "online", pending: [{app: "unknown.example", id: "test"}]});
    assert.match(unknown, /unknown\.example/);
    assert.doesNotMatch(unknown, /<img|cloudMCPLocalClient/);
    assert.match(html, /cloudMCPEnable/);
    assert.match(html, /cloudMCPPrivacy/);
    assert.match(html, /cloudMCPTools<\/div><div class="b3-label__text">cloudMCPLimits/);
    for (const state of ["login", "subscription"]) {
        assert.equal(exported.cloudMcpHtml({state, enabled: false}), "");
    }
    assert.ok(exported.canUseCloudMcp());
    siyuan.user.userSiYuanProExpireTime = Date.now() + 60000;
    assert.ok(exported.canUseCloudMcp());
    siyuan.user.userSiYuanProExpireTime = Date.now() - 1;
    assert.equal(exported.canUseCloudMcp(), false);
    siyuan.user = {userSiYuanSubscriptionStatus: -1, userSiYuanProExpireTime: -1, userSiYuanOneTimePayStatus: 1};
    assert.equal(exported.canUseCloudMcp(), false);
    siyuan.user = null;
    assert.equal(exported.canUseCloudMcp(), false);
    config.readonly = true;
    const readonly = exported.cloudMcpHtml(status);
    assert.match(readonly, /data-action="accept"[^>]*disabled/);
    assert.doesNotMatch(readonly, /data-action="(?:deny|revoke)"[^>]*disabled/);
    assert.doesNotMatch(readonly, /type="checkbox"[^>]*disabled/);
    assert.match(exported.cloudMcpHtml({...status, enabled: false}), /type="checkbox"[^>]*disabled/);
});
