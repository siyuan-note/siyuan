import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

test("runtime info reports effective customization settings without disclosing names", () => {
    const source = readFileSync("src/config/tabs/aboutTab.ts", "utf8");
    const snippet = source.slice(source.indexOf("const runtimeCustomizationInfo ="), source.indexOf("const mountAboutVersionSlot ="));
    const config = {snippet: {enabledCSS: true, enabledJS: false}, bazaar: {petalDisabled: false}};
    const app = {plugins: [{name: "private-plugin"}]};
    const dataset = {themeMode: "light", lightTheme: "daylight", darkTheme: "private-theme"};
    const capabilities = {plugins: true, customAppearance: true};
    const styles = ["private-css"];
    const scripts: string[] = [];
    const head = {querySelectorAll: (selector: string) => selector === 'style[id^="snippetCSS"]' ? styles : scripts};
    const info = runInNewContext(transpileModule(snippet + "\nruntimeCustomizationInfo;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config, ws: {app}}}, document: {head, documentElement: {dataset}},
        getHostCapabilities: () => capabilities,
    });
    assert.deepEqual([...info()], ["Code snippets: CSS enabled (1 loaded), JS disabled (0 loaded)", "Plugins: enabled (1 loaded)", "Theme: default (light)"]);
    dataset.themeMode = "dark";
    config.snippet.enabledJS = true;
    styles.length = 0;
    scripts.push("private-js");
    config.bazaar.petalDisabled = true;
    app.plugins.length = 0;
    assert.deepEqual([...info()], ["Code snippets: CSS enabled (0 loaded), JS enabled (1 loaded)", "Plugins: disabled (0 loaded)", "Theme: custom (dark)"]);
    dataset.darkTheme = "midnight";
    scripts.length = 0;
    config.bazaar.petalDisabled = false;
    capabilities.plugins = capabilities.customAppearance = false;
    assert.deepEqual([...info()], ["Code snippets: CSS disabled (0 loaded), JS disabled (0 loaded)", "Plugins: disabled (0 loaded)", "Theme: default (dark)"]);
});

test("About offers a safe mode restart only when owning a local kernel outside safe mode", () => {
    const source = readFileSync("src/config/tabs/aboutTab.ts", "utf8");
    const snippet = source.slice(source.indexOf("const registerAboutVersionGroup ="), source.indexOf("const genAboutVersionHtml ="));
    const system = {isMicrosoftStore: true, safeMode: false};
    const capabilities = {ownsKernel: false};
    const sent: string[] = [];
    const languages = {restartInSafeModeTip: "Safe mode description"};
    const register = runInNewContext(transpileModule(snippet + "\nregisterAboutVersionGroup;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config: {system, appearance: {lang: "en"}}, languages}},
        getHostCapabilities: () => capabilities, genAboutVersionHtml() {}, mountAboutVersionSlot() {},
        Constants: {SIYUAN_CMD: "cmd"}, ipcRenderer: {send: (_channel: string, data: unknown) => sent.push(JSON.stringify(data))},
    });
    const buttons: string[] = [];
    const tab = {group: () => ({
        slot() {},
        button: ({id, desc, afterMount}: {id: string; desc: string; afterMount: (root: unknown) => void}) => {
            assert.equal(desc, languages.restartInSafeModeTip);
            buttons.push(id);
            afterMount({querySelector: (selector: string) => selector === "#" + id && {
                addEventListener: (event: string, callback: () => void) => {
                    if (event === "click") callback();
                },
            }});
        },
    })};
    register(tab);
    capabilities.ownsKernel = true;
    system.safeMode = true;
    register(tab);
    assert.deepEqual(buttons, []);
    system.safeMode = false;
    register(tab);
    assert.deepEqual(buttons, ["restartInSafeMode"]);
    assert.deepEqual(sent, [JSON.stringify({cmd: "restartInSafeMode", lang: "en"})]);
});
