import * as assert from "node:assert/strict";
import {test} from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("pausing Agent capabilities preserves filtered choices and keeps MCP exposure independent", {
    skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({
        ui: "src/config/tabs/ai/aiCapabilityUi.ts",
        policy: "src/config/tabs/ai/aiCapabilityPolicy.ts",
        escape: "src/util/escape.ts",
    });
    const result = await runBrowserCase(async (source) => {
        const writes: unknown[] = [];
        const agent = {capabilitiesDisabled: false, capabilityPolicy: {default: "allow", overrides: {second: "deny"}}};
        const languages = new Proxy({}, {get: (_, key) => String(key)});
        Object.assign(window, {siyuan: {config: {ai: {agent, mcp: {}}}, languages}});
        const capabilities = ["first", "second"].map(id => ({id, name: id, available: true, source: "native"}));
        const dependencies: Record<string, unknown> = {
            "../../../util/fetch": {fetchPost: (_url: string, _data: unknown, done: (data: unknown) => void) =>
                done({data: capabilities})},
            "../../../layout/dock/agent/frontendCapabilities": {listCapabilityManifests: (): [] => []},
            "./aiRuntime": {aiConfigApi: {patch: async (key: string, value: boolean) => {
                writes.push([key, value]);
                if (writes.length === 2) {
                    throw new Error("save failed");
                }
                agent.capabilitiesDisabled = value;
            }}},
        };
        const load = (name: string) => {
            const exports = {};
            new Function("exports", "require", source[name])(exports, (id: string) => dependencies[id]);
            return exports;
        };
        dependencies["./aiCapabilityPolicy"] = load("policy");
        dependencies["../../../util/escape"] = load("escape");
        const ui = load("ui") as typeof import("./aiCapabilityUi");
        document.body.innerHTML = '<button id="aiAgentCapabilities"></button>';
        ui.mountAgentCapabilityBlock(document.body);
        document.getElementById("aiAgentCapabilities").click();
        const toggle = document.querySelector<HTMLInputElement>("[data-type='toggleAgentCapabilities']");
        const selected = () => Array.from(document.querySelectorAll<HTMLInputElement>("[data-type='toggleAgentCapability']"),
            input => input.checked);
        const initial = selected();
        const search = document.querySelector<HTMLInputElement>("[data-type='searchAgentCapabilities']");
        search.value = "second";
        search.dispatchEvent(new Event("input"));
        const change = async () => {
            toggle.focus();
            toggle.click();
            toggle.click();
            await new Promise(resolve => setTimeout(resolve, 0));
            return [toggle.checked, toggle.hasAttribute("aria-disabled"), toggle === document.activeElement, selected()];
        };
        const paused = await change();
        document.querySelector<HTMLElement>("[data-capability-scope='mcp']").click();
        const mcp = [!!toggle.closest(".fn__none"), selected()];
        document.querySelector<HTMLElement>("[data-capability-scope='agent']").click();
        const failed = await change();
        const resumed = await change();
        return JSON.stringify({initial, paused, mcp, failed, resumed, writes});
    }, sources, "", {show: false, width: 390});
    assert.deepEqual(JSON.parse(result), {
        initial: [true, false], paused: [false, false, true, []], mcp: [true, [true]],
        failed: [false, false, true, []], resumed: [true, false, true, [false]],
        writes: [true, false, false].map(value => ["agent.capabilitiesDisabled", value]),
    });
});
