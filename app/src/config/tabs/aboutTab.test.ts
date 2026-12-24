import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

test("About hides the donation button and its search keyword together on native iOS", () => {
    const source = readFileSync("src/config/tabs/aboutTab.ts", "utf8");
    const snippet = source.slice(source.indexOf("const registerAboutInfoGroup ="), source.indexOf("export const registerAboutTab ="));
    const languages = {siyuanNote: "SiYuan", sponsor: "Donate"};
    for (const ios of [true, false]) {
        const register = runInNewContext(transpileModule(snippet + "\nregisterAboutInfoGroup;", {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText, {
            window: {siyuan: {config: {system: {}}, languages}},
            Constants: {SIYUAN_IMAGE_SPONSOR: ""}, isInIOS: () => ios,
        });
        const slots: {key: string; keywords: string[]; html: () => string}[] = [];
        register({group: () => ({slot: (slot: typeof slots[number]) => slots.push(slot)})});
        const logo = slots.find(slot => slot.key === "aboutLogo");
        assert.match(logo.html(), /SiYuan/);
        assert.equal(logo.html().includes("sponsorBtn"), !ios);
        assert.equal(logo.keywords.includes(languages.sponsor), !ios);
    }
});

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
    const languages = {restartInSafeModeTip: "Safe mode description", restartInSafeModeConfirm: "Warning", restartApp: "Restart"};
    let confirm: () => void;
    let focused = "";
    const register = runInNewContext(transpileModule(snippet + "\nregisterAboutVersionGroup;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config: {system, appearance: {lang: "en"}}, languages}},
        getHostCapabilities: () => capabilities, genAboutVersionHtml() {}, mountAboutVersionSlot() {},
        fetchPost: async (url: string, _request: unknown, callback: (result: {data: {workspaceDir: string}}) => void) => {
            assert.equal(url, "/api/system/getWorkspaceInfo");
            callback({data: {workspaceDir: "notes & docs"}});
        },
        escapeHtml: (text: string) => text.replace("&", "&amp;"),
        confirmDialog: (options: {text: string; confirmLabel: string; confirm: () => void}) => {
            assert.match(options.text, /Warning.*notes &amp; docs/);
            assert.equal(options.confirmLabel, "Restart");
            confirm = options.confirm;
            return {element: {querySelector: (selector: string) => ({focus: () => { focused = selector; }})}};
        },
        Constants: {SIYUAN_CMD: "cmd"}, ipcRenderer: {send: (_channel: string, data: unknown) => sent.push(JSON.stringify(data))},
    });
    const buttons: string[] = [];
    const tab = {group: () => ({
        slot() {},
        button: ({id, desc, afterMount}: {id: string; desc: string; afterMount: (root: unknown) => void}) => {
            assert.equal(desc, languages.restartInSafeModeTip);
            buttons.push(id);
            afterMount({querySelector: (selector: string) => selector === "#" + id && {
                isConnected: true,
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
    assert.equal(focused, "#cancelDialogConfirmBtn");
    assert.deepEqual(sent, []);
    confirm();
    assert.deepEqual(sent, [JSON.stringify({cmd: "restartInSafeMode", workspaceDir: "notes & docs"})]);
});
