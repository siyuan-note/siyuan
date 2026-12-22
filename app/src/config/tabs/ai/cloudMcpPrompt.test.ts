import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const loadPrompts = () => {
    const exported = {} as {onCloudMcpChanged: (id?: string) => Promise<void>};
    const buttons = new Map<string, () => Promise<void>>();
    const updates: string[] = [];
    const messages: string[] = [];
    const dialogs: Dialog[] = [];
    const pending = ["first", "second", "expired"].map((id, index) =>
        ({app: "<Agent>", id, time: Date.now() + (index === 2 ? -1 : 60000)}));
    let expire: () => void;
    const state = {subscribed: true, failed: false, refreshes: 0};
    const siyuan = {
        config: {readonly: false}, user: {userId: "alice"},
        languages: {cloudMCPRequest: "Allow ${app}?", cloudMCPLocalClient: "unverified local client", cloudMCPTools: "full access", cloudMCPLimits: "limits", agentConfirmReject: "deny", mcpAuthorize: "accept"},
    };
    class Dialog {
        element = {
            dataset: {dialogClosing: false},
            querySelectorAll: () => ["accept", "deny"].map(action => ({
                dataset: {action},
                addEventListener: (_name: string, handler: () => Promise<void>) => buttons.set(action, handler),
            })),
        };
        constructor(public options: {content: string, destroyCallback: () => void}) {
            dialogs.push(this);
        }
        busy = false;
        async runPending(task: () => Promise<boolean>) {
            if (this.busy) {
                return;
            }
            this.busy = true;
            if (await task()) {
                this.destroy();
            }
            this.busy = false;
        }
        destroy() {
            if (!this.element.dataset.dialogClosing) {
                this.element.dataset.dialogClosing = true;
                this.options.destroyCallback();
            }
        }
    }
    const clientHtml = {};
    const escapeHtmlTextAndAttr = (value: string) => value.replaceAll("<", "&lt;");
    runInNewContext(transpileModule(readFileSync("src/config/tabs/ai/cloudMcp.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {exports: clientHtml, window: {siyuan}, require: () => ({escapeHtmlTextAndAttr})});
    runInNewContext(transpileModule(readFileSync("src/config/tabs/ai/cloudMcpPrompt.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {
        exports: exported, document: {},
        window: {
            siyuan, clearTimeout: () => {}, setTimeout: (callback: () => void) => { expire = callback; },
            addEventListener: () => {}, removeEventListener: () => {},
        },
        require: () => ({
            ...clientHtml, AdaptiveDialog: Dialog, isMobile: () => false, canUseCloudMcp: () => state.subscribed,
            refreshCloudMcp: () => { state.refreshes++; },
            escapeHtmlTextAndAttr,
            showMessage: (message: string) => messages.push(message),
            fetchSyncPost: async (url: string, data: {action: string, id: string}) => {
                if (url === "/api/mcp/getCloud") {
                    return {code: 0, data: {pending, enabled: true, state: "online"}};
                }
                assert.equal(url, "/api/mcp/updateCloud");
                updates.push(data.action + " " + data.id);
                return state.failed ? {code: 1, msg: "retry"} : {code: 0};
            },
        }),
    });
    return {notify: exported.onCloudMcpChanged, pending, state, dialogs, updates, messages, siyuan,
        click: (action: string) => buttons.get(action)(), expire: () => expire()};
};

test("cloud MCP only prompts the selected window and ignores dismissal and expired requests", async () => {
    const ui = loadPrompts();
    await ui.notify();
    await ui.notify("expired");
    assert.equal(ui.dialogs.length, 0);
    await Promise.all([ui.notify("first"), ui.notify("first")]);
    assert.equal(ui.dialogs.length, 1);
    assert.match(ui.dialogs[0].options.content, /Allow &lt;Agent>\?/);
    assert.match(ui.dialogs[0].options.content, /full access<\/div>[\s\S]*>limits<\/div>/);
    assert.match(ui.dialogs[0].options.content, /b3-button--remove" data-action="deny"/);
    ui.dialogs[0].destroy();
    await ui.notify();
    assert.equal(ui.dialogs.length, 1);
    assert.equal(ui.state.refreshes, 5);
    assert.deepEqual(ui.updates, []);
    assert.equal(ui.pending[0].id, "first");
});

test("cloud MCP queues requests and only submits an explicit choice once", async () => {
    const ui = loadPrompts();
    await ui.notify("first");
    await ui.notify("second");
    assert.equal(ui.dialogs.length, 1);
    await Promise.all([ui.click("accept"), ui.click("deny")]);
    assert.equal(ui.dialogs.length, 2);
    ui.state.failed = true;
    await ui.click("deny");
    assert.deepEqual(ui.messages, ["retry"]);
    assert.equal(ui.dialogs[1].element.dataset.dialogClosing, false);
    ui.state.failed = false;
    await ui.click("deny");
    assert.deepEqual(ui.updates, ["accept first", "deny second", "deny second"]);
    assert.equal(ui.dialogs[1].element.dataset.dialogClosing, true);
});

test("cloud MCP closes stale prompts without granting access", async () => {
    const ui = loadPrompts();
    ui.siyuan.config.readonly = true;
    await ui.notify("first");
    ui.siyuan.config.readonly = false;
    ui.state.subscribed = false;
    await ui.notify("first");
    assert.equal(ui.dialogs.length, 0);
    ui.state.subscribed = true;
    await ui.notify("first");
    ui.pending.shift();
    await ui.notify();
    assert.equal(ui.dialogs[0].element.dataset.dialogClosing, true);
    await ui.notify("second");
    ui.expire();
    assert.equal(ui.dialogs[1].element.dataset.dialogClosing, true);
    await ui.notify("second");
    ui.siyuan.user.userId = "bob";
    await ui.click("accept");
    assert.deepEqual(ui.updates, []);
});

test("local MCP prompts pair a built-in logo with the actual callback host and an identity warning", async () => {
    const ui = loadPrompts();
    ui.pending[0].app = "OpenCode · 127.0.0.1:19876";
    await ui.notify("first");
    const html = ui.dialogs[0].options.content;
    assert.match(html, /opencode\.svg/);
    assert.match(html, /Allow OpenCode\?/);
    assert.match(html, /127\.0\.0\.1:19876/);
    assert.match(html, /unverified local client/);
});
