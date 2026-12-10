import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";

class Picker {
    dataset: Record<string, string> = {};
    value = "";
    disabled = false;
    isConnected = true;
    handlers = new Map<string, () => void>();
    addEventListener(name: string, listener: () => void) { this.handlers.set(name, listener); }
    getBoundingClientRect() { return {left: 0, bottom: 24, height: 24, width: 100}; }
}

test("shared Agent and editor pickers keep existing selections and load a cold paid catalogue", async () => {
    for (const group of ["editing", "agent"] as const) {
        const paid = {id: "builtin:deepseek/deepseek-flash", label: "SiYuan DeepSeek Flash", capabilities: {text: true}};
        const warm = group === "agent";
        let loaded = warm;
        let refreshes = 0;
        let selected = warm ? "custom-model" : "";
        let publish: () => void;
        const refresh = new Promise<void>(resolve => { publish = resolve; });
        const rows: {label: string; current?: boolean; click?: () => void}[] = [];
        const element = new Picker();
        const window = {siyuan: {
            config: {ai: {providers: warm ? [
                {id: "custom", enabled: true, displayName: "Custom", models: [
                    {id: "custom-model", name: "Private model", enabled: true},
                ]},
            ] : []}},
            languages: {noModelConfigured: "Choose model", aiBuiltinProvider: "SiYuan DeepSeek"},
        }};
        const {mountGroupedModelPicker} = loadModule<typeof import("./aiProviderUi")>("src/config/tabs/ai/aiProviderUi.ts", {
            window, HTMLInputElement: Picker,
            require: () => ({
                getBuiltinAISession: () => "0:alice:1",
                refreshBuiltinAIAccount: async () => { refreshes++; await refresh; loaded = true; },
                getBuiltinAIModels: () => loaded ? [paid] : [],
                getBuiltinAISelectionScope: () => "bound-account",
                isBuiltinAIModelID: (id: string) => id.startsWith("builtin:"),
                escapeHtmlTextAndAttr: (value: string) => value,
                Menu: class {
                    element = {style: {}};
                    addItem(item: typeof rows[number]) { rows.push(item); }
                    addSeparator() {}
                    open() {}
                },
                toggleMenu: ({build}: {build: (menu: unknown, session: {show: (action: () => void) => void}) => void}) =>
                    build(undefined, {show: action => { action(); }}),
            }),
        });
        const root = {querySelector: () => element} as unknown as HTMLElement;
        mountGroupedModelPicker(root, group, {getSelectedModelId: () => selected, onSelect: id => { selected = id; }});
        assert.equal(element.disabled, !warm);
        if (warm) {
            element.handlers.get("click")();
            assert.ok(rows.some(row => row.label === paid.label));
            assert.ok(rows.some(row => row.label === "Private model" && row.current));
        }
        publish();
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(element.disabled, false);
        assert.equal(element.dataset.modelId, warm ? "custom-model" : "");
        rows.length = 0;
        element.handlers.get("click")();
        assert.ok(refreshes >= 2, "opening a menu refreshes the verified catalogue");
        const builtin = rows.find(row => row.label === paid.label);
        assert.ok(builtin);
        assert.equal(builtin.current, false);
        builtin.click();
        assert.equal(selected, paid.id);
        assert.equal(element.dataset.modelId, paid.id);
    }
});
