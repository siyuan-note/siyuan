import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isClassDeclaration, isMethodDeclaration, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {getAgentDefaultModelID, getUsableAgentModels} from "../../layout/dock/agent/agentModel";
import {mergeRecordByDottedPath} from "../util/dotPath";
import {createSectionRuntime, type Reaction} from "../util/sectionRuntime";


for (const mobile of [false, true]) {
    test(`configuration refresh restores unsaved plugin command defaults (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compile = (file: string) => transpileModule(parse(readFileSync(file, "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const {normalizePluginHotkey} = await import("../../util/hotKeyPolicy");
        const {getKeymapBindings, setKeymapBindings} = await import("../../util/keymapBindings");
        const commands: ICommand[] = [
            {langKey: "single", hotkey: "⌥J"},
            {langKey: "multiple", hotkeys: ["⌥K", "⌥L"]},
            {langKey: "custom", hotkey: "⌥M"},
            {langKey: "disabled", hotkeys: ["⌥N", "⌥O"]},
        ];
        const config = {keymap: {plugin: {}} as Config.IKeymap};
        const window = {siyuan: {config, ws: {app: {plugins: [{name: "example", commands}]}}}};
        const reply = {
            custom: {default: "⌥M", custom: "⌥P"},
            disabled: {default: "⌥N", custom: ""},
        };
        setKeymapBindings(reply.disabled, []);
        const stubs: Record<string, unknown> = {
            "../util/hotKeyPolicy": {normalizePluginHotkey},
            "../util/keymapBindings": {getKeymapBindings, setKeymapBindings},
            "../../boot/globalEvent/globalShortcut": {sendUnregisterGlobalShortcut() {}, sendGlobalShortcut() {}},
            "../../layout/dock/util": {updateDockHotkeys() {}},
            "../../boot/globalEvent/commonHotkey": {syncAppMenuShortcuts() {}},
            "../setting/windowContext": {isSettingsWindow: () => false},
            "../../layout/getAll": {getAllEditor: (): never[] => []},
            "../../markdown/keymapSync": {syncMarkdownKeymap() {}},
            "../../util/fetch": {fetchSyncPost: async () => ({code: 0, data: {conf: {keymap: {plugin: {example: reply}}}}})},
            "../systemConfig": {systemConfig: (value: unknown) => value},
            "../../util/functions": {objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)},
            "./taskBlocker": {syncSettingTasks() {}},
            "./tabs": {getSettingTabDefs: (): never[] => []},
        };
        const load = <T>(file: string) => {
            const exports = {} as T;
            runInNewContext(compile(file), {exports, window, document: {}, console, require: (id: string) => stubs[id] || {}});
            return exports;
        };
        const pluginKeymap = load<typeof import("../../plugin/keymap")>("src/plugin/keymap.ts");
        stubs["../../plugin/keymap"] = pluginKeymap;
        stubs["../tabs/keymapRuntime"] = load<typeof import("../tabs/keymapRuntime")>("src/config/tabs/keymapRuntime.ts");
        for (const command of commands) {
            const item = pluginKeymap.updatePluginKeymap("example", command.langKey, command.hotkey, command.hotkeys);
            command.hotkey = item.default;
            command.customHotkey = item.custom;
        }
        const {refreshSettingConfig} = load<typeof import("./sync")>("src/config/setting/sync.ts");
        await refreshSettingConfig("keymap");
        assert.deepEqual(commands.map(command => command.customHotkey), ["⌥J", "⌥K", "⌥P", ""]);
        assert.deepEqual(commands.map(command => getKeymapBindings(config.keymap.plugin.example[command.langKey])),
            [["⌥J"], ["⌥K", "⌥L"], ["⌥P"], []]);
    });

    test(`namespace patch and its push read confirmed configuration once (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compile = (file: string) => transpileModule(parse(readFileSync(file, "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const requests: string[] = [];
        const config = {editor: {fontSize: 16}};
        let fontSize = 16;
        const refresh = {} as {refreshSettingConfig: (namespace: string) => Promise<void>};
        const fetchSyncPost = async (url: string, data: {editor: {fontSize: number}}) => {
            requests.push(url);
            if (url.endsWith("patch")) {
                fontSize = data.editor.fontSize;
                void refresh.refreshSettingConfig("editor");
                await Promise.resolve();
                return {code: 0};
            }
            return {code: 0, data: {conf: {editor: {fontSize}}}};
        };
        runInNewContext(compile("src/config/setting/sync.ts"), {exports: refresh, window: {siyuan: {config}}, console,
            require: () => ({fetchSyncPost, systemConfig: (value: unknown) => value,
                objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
                editorConfigApi: {apply: (value: typeof config.editor) => { config.editor = value; }},
                syncSettingTasks() {}, getSettingTabDefs: () => [{id: "editor"}], remountOpenSettingTab: async () => {},
            })});
        const api = {} as {createConfigNamespaceApi: (options: {
            namespace: string; getConfig: () => typeof config.editor;
        }) => {patch: (path: string, value: number, applied: (value: typeof config.editor) => void) => Promise<void>}};
        const gateway = {} as typeof import("../util/configApi");
        runInNewContext(compile("src/config/util/configApi.ts"), {exports: gateway, window: {siyuan: {config}}, structuredClone,
            require: () => ({...refresh, fetchSyncPost, mergeRecordByDottedPath, trackSettingSave: (task: Promise<void>) => task})});
        runInNewContext(compile("src/config/util/namespaceApi.ts"), {exports: api, require: () => ({
            config: gateway.config, createSectionRuntime,
        })});
        let confirmed: typeof config.editor;
        await api.createConfigNamespaceApi({namespace: "editor", getConfig: () => config.editor})
            .patch("fontSize", 18, value => { confirmed = value; });
        assert.deepEqual(requests, ["/api/setting/patch", "/api/setting/getSection"]);
        assert.equal(confirmed.fontSize, 18);
        fontSize = 20;
        await refresh.refreshSettingConfig("editor");
        assert.equal(config.editor.fontSize, 20);
        assert.equal(requests.length, 3);
    });

    for (const result of ["success", "failure", "throw"]) {
        test(`settings saves merge their notification with response refresh and release failures (mobile=${mobile}, ${result})`, async () => {
            const {parse} = require("ifdef-loader/preprocessor");
            const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
                {MOBILE: mobile, BROWSER: mobile}, false, true), {
                compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
            }).outputText;
            let requests = 0;
            let finishSave: () => void;
            const config = {editor: {fontSize: 16}};
            const exports = {} as {
                refreshSettingConfig: (namespace: string) => Promise<void>;
                refreshSettingConfigAfter: (namespace: string, save: () => Promise<boolean>) => Promise<boolean>;
            };
            runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
                fetchSyncPost: async () => { requests++; return {code: 0, data: {conf: {editor: {fontSize: 18}}}}; },
                systemConfig: (value: unknown) => value,
                objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
                editorConfigApi: {apply: (value: typeof config.editor) => { config.editor = value; }},
                syncSettingTasks() {}, getSettingTabDefs: () => [{id: "editor"}], remountOpenSettingTab: async () => {},
            })});
            const saving = exports.refreshSettingConfigAfter("editor", async () => {
                await new Promise<void>(resolve => { finishSave = resolve; });
                if (result === "throw") throw new Error("save failed");
                return result === "success";
            });
            const rejected = result === "throw" ? assert.rejects(saving, /save failed/) : undefined;
            const notified = exports.refreshSettingConfig("editor");
            await Promise.resolve();
            assert.equal(requests, 0);
            finishSave();
            if (rejected) await rejected;
            else assert.equal(await saving, result === "success");
            await notified;
            assert.equal(requests, 1);
            assert.equal(config.editor.fontSize, 18);
            await exports.refreshSettingConfig("editor");
            assert.equal(requests, 2, "later notifications still refresh configuration");
        });
    }
}

test("settings notifications carrying an applied revision are ignored", async () => {
    const compiled = transpileModule(readFileSync("src/config/setting/sync.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const requests: string[] = [];
    const config = {editor: {fontSize: 16}};
    let sectionRevision = 5;
    const exports = {} as {refreshSettingConfig: (namespace?: string, revision?: number) => Promise<void>};
    runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
        fetchSyncPost: async (url: string) => {
            requests.push(url);
            return {code: 0, data: {conf: {editor: {fontSize: 18}}, revision: sectionRevision}};
        },
        systemConfig: (value: unknown) => value,
        objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
        editorConfigApi: {apply: (value: {fontSize: number}) => { config.editor = value; }},
        syncSettingTasks() {}, getSettingTabDefs: () => [{id: "editor"}], remountOpenSettingTab: async () => {},
    })});
    await exports.refreshSettingConfig("editor");
    assert.equal(requests.length, 1);
    // 写入后的主动读取已带上版本号 5，随后到达的同次通知不再重复读取。
    await exports.refreshSettingConfig("editor", 5);
    assert.equal(requests.length, 1);
    sectionRevision = 6;
    await exports.refreshSettingConfig("editor", 6);
    assert.equal(requests.length, 2);
    // 内核重启后版本号从 0 重来，与已应用的值不等，仍会重新读取。
    sectionRevision = 1;
    await exports.refreshSettingConfig("editor", 1);
    assert.equal(requests.length, 3);
});

test("forced refreshes queued during a read are not dropped", async () => {
    const compiled = transpileModule(readFileSync("src/config/setting/sync.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const requests: string[] = [];
    const pendingReads: Array<(response: unknown) => void> = [];
    const config = {editor: {fontSize: 16}};
    const exports = {} as {refreshSettingConfig: (namespace?: string, revision?: number) => Promise<void>};
    runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
        fetchSyncPost: (url: string) => {
            requests.push(url);
            return new Promise(resolve => pendingReads.push(resolve));
        },
        systemConfig: (value: unknown) => value,
        objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
        editorConfigApi: {apply: (value: {fontSize: number}) => { config.editor = value; }},
        syncSettingTasks() {}, getSettingTabDefs: () => [{id: "editor"}], remountOpenSettingTab: async () => {},
    })});
    const first = exports.refreshSettingConfig("editor");
    // 读取进行中又来一次不带版本号的主动刷新，它的提交可能晚于本次读取，不能被丢弃。
    const second = exports.refreshSettingConfig("editor");
    assert.equal(requests.length, 1);
    pendingReads[0]({code: 0, data: {conf: {editor: {fontSize: 18}}, revision: 3}});
    for (let attempt = 0; attempt < 10 && requests.length < 2; attempt++) {
        await new Promise(setImmediate);
    }
    assert.equal(requests.length, 2);
    pendingReads[1]({code: 0, data: {conf: {editor: {fontSize: 20}}, revision: 4}});
    await first;
    await second;
    assert.equal(config.editor.fontSize, 20);
});

test("settings notifications update runtime configuration and refresh the registered tab", async () => {
    const compiled = transpileModule(readFileSync("src/config/setting/sync.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const remounted: string[] = [];
    const config = {editor: {fontSize: 16}, keymap: {}, appearance: {}};
    const dependencies = {
        fetchSyncPost: async () => ({code: 0, data: {conf: {editor: {fontSize: 18}, keymap: {}, appearance: {}}}}),
        systemConfig: (value: unknown) => value, objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
        editorConfigApi: {apply: (value: {fontSize: number}) => { config.editor = value; }}, appearanceConfigApi: {},
        syncSettingTasks() {}, remountOpenSettingTab: async (tab: string) => { remounted.push(tab); },
        getSettingTabDefs: () => [{id: "editor"}],
    };
    const exports = {} as {refreshSettingConfig: (namespace: string) => Promise<void>};
    runInNewContext(compiled, {exports, require: () => dependencies, window: {siyuan: {config}}, console});
    await exports.refreshSettingConfig("editor");
    assert.equal(config.editor.fontSize, 18);
    assert.deepEqual(remounted, ["editor"]);
});

for (const mobile of [false, true]) {
    test(`marketplace configuration and reconnection refresh mounted packages (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {bazaar: {trust: true}, editor: {}, appearance: {}, keymap: {}};
        let refreshed = 0;
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
            fetchSyncPost: async () => ({code: 0, data: {conf: config}}),
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            syncSettingTasks() {}, getSettingTabDefs: (): {id: string}[] => [],
            refreshMountedBazaar: () => { refreshed++; },
        })});
        await exports.refreshSettingConfig("editor");
        assert.equal(refreshed, 0);
        await exports.refreshSettingConfig("bazaar");
        assert.equal(refreshed, 1);
        await exports.refreshSettingConfig();
        assert.equal(refreshed, 2);
    });

    test(`bazaar filter changes preserve the mounted view without reloading package lists (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {bazaar: {trust: true, petalDisabled: false,
            compatibilityFilters: {plugins: {hideUnsupportedVersion: false}}}};
        const next = JSON.parse(JSON.stringify(config)) as typeof config;
        next.bazaar.compatibilityFilters.plugins.hideUnsupportedVersion = true;
        let reloaded = 0;
        let filtered = 0;
        let remounted = 0;
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
            fetchSyncPost: async () => ({code: 0, data: {conf: next}}),
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            syncSettingTasks() {}, getSettingTabDefs: () => [{id: "bazaar"}],
            refreshMountedBazaar: () => { reloaded++; },
            refreshMountedBazaarFilters: async () => {
                assert.equal(config.bazaar.compatibilityFilters.plugins.hideUnsupportedVersion, true);
                filtered++;
            },
            remountOpenSettingTab: async () => { remounted++; },
        })});
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 0, filtered: 1, remounted: 0});
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 1, filtered: 1, remounted: 0});
        next.bazaar = {...next.bazaar, petalDisabled: true};
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 2, filtered: 1, remounted: mobile ? 0 : 1});
        next.bazaar = {...next.bazaar, compatibilityFilters: {plugins: {hideUnsupportedVersion: false}}};
        await exports.refreshSettingConfig();
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 3, filtered: 1, remounted: mobile ? 0 : 2});
    });

    test(`bazaar batch exclusions preserve the mounted view without reloading package lists (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {bazaar: {trust: true, petalDisabled: false,
            batchUpdateExcluded: {plugins: {} as Record<string, boolean>}}};
        const next = JSON.parse(JSON.stringify(config)) as typeof config;
        next.bazaar.batchUpdateExcluded.plugins = {sample: true};
        let reloaded = 0;
        let filtered = 0;
        let remounted = 0;
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
            fetchSyncPost: async () => ({code: 0, data: {conf: next}}),
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            syncSettingTasks() {}, getSettingTabDefs: () => [{id: "bazaar"}],
            refreshMountedBazaar: () => { reloaded++; },
            refreshMountedBazaarFilters: async () => {
                assert.deepEqual(config.bazaar.batchUpdateExcluded.plugins, {sample: true});
                filtered++;
            },
            remountOpenSettingTab: async () => { remounted++; },
        })});
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 0, filtered: 1, remounted: 0});
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 1, filtered: 1, remounted: 0});
        next.bazaar = {...next.bazaar, petalDisabled: true};
        await exports.refreshSettingConfig("bazaar");
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 2, filtered: 1, remounted: mobile ? 0 : 1});
        next.bazaar = {...next.bazaar, batchUpdateExcluded: {plugins: {} as Record<string, boolean>}};
        await exports.refreshSettingConfig();
        assert.deepEqual({reloaded, filtered, remounted}, {reloaded: 3, filtered: 1, remounted: mobile ? 0 : 2});
    });

    test(`OCR notifications preserve the settings page and unrelated runtime configuration (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const editor = {fontSize: 16};
        const appearance = {theme: "dark"};
        const config = {ocr: {provider: "paddleocr", model: "tiny", auto: false}, editor, appearance, keymap: {}};
        let next = {...config.ocr, auto: true};
        let notifications = 0;
        const remounted: string[] = [];
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
            fetchSyncPost: async () => ({code: 0, data: {conf: {...config, ocr: next,
                editor: {fontSize: 18}, appearance: {theme: "light"}}}}),
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            editorConfigApi: {apply: () => assert.fail("OCR must not apply editor settings")},
            appearanceConfigApi: {apply: () => assert.fail("OCR must not apply appearance settings")},
            syncSettingTasks() {}, getSettingTabDefs: () => [{id: "assets"}, {id: "ocr"}, {id: "appearance"}, {id: "editor"}],
            notifyOCRChanged: () => { notifications++; },
            remountOpenSettingTab: async (tab: string) => { remounted.push(tab); },
        })});
        await exports.refreshSettingConfig("ocr");
        assert.equal(config.ocr, next);
        assert.equal(config.editor, editor);
        assert.equal(config.appearance, appearance);
        assert.deepEqual(remounted, []);
        next = {...next, auto: false};
        await exports.refreshSettingConfig("ocr");
        assert.equal(config.ocr.auto, false);
        assert.deepEqual(remounted, []);
        assert.equal(notifications, 2);
    });

    test(`AI settings received from another window notify the agent model picker (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compile = (file: string) => transpileModule(parse(readFileSync(file, "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const ai = (model: string) => ({
            providers: [{id: "provider", name: "Provider", enabled: true,
                models: [{id: model, name: model, enabled: true}]}],
        });
        type AIConfig = ReturnType<typeof ai>;
        const config = {ai: ai("old-model"), editor: {}, appearance: {}, keymap: {}};
        let next = ai("new-model");
        let changed = 0;
        let models: string[] = [];
        const agentSource = createSourceFile("AgentChat.ts", readFileSync("src/layout/dock/agent/AgentChat.ts", "utf8"));
        const agentClass = agentSource.statements.find(statement => isClassDeclaration(statement) && statement.name.text === "AgentChat");
        assert.ok(isClassDeclaration(agentClass));
        const checkConfig = agentClass.members.find(member => isMethodDeclaration(member) && member.name.getText(agentSource) === "checkConfigChanged");
        const availableModels = agentClass.members.find(member => isMethodDeclaration(member) && member.name.getText(agentSource) === "availableModels");
        const agentExports = {} as {Observer: {prototype: {
            checkConfigChanged: () => void;
            availableModels: () => {options: ReturnType<typeof getUsableAgentModels>; customDefault: string; defaultID: string};
        }}};
        const agent = {
            modelOptions: getUsableAgentModels(config.ai), defaultModelID: "", entries: [{}],
            checkStreamingMarkdownChanged() {},
            availableModels() { return agentExports.Observer.prototype.availableModels.call(this); },
            refreshModelOptions() {
                const options = getUsableAgentModels(config.ai);
                this.modelOptions = options;
                this.defaultModelID = getAgentDefaultModelID(config.ai, options);
                models = options.map(item => item.id);
            },
        };
        const windowContext = {siyuan: {config}, dispatchEvent: (event: {type: string}) => {
            assert.equal(event.type, "siyuan-ai-config-changed");
            changed++;
            agentExports.Observer.prototype.checkConfigChanged.call(agent);
        }};
        runInNewContext(transpileModule(`export class Observer {${checkConfig.getText(agentSource)} ${availableModels.getText(agentSource)}}`, {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText, {exports: agentExports, window: windowContext, getUsableAgentModels, getAgentDefaultModelID,
            getBuiltinAIDefault: () => "", getBuiltinAIModels: (): never[] => [], isBuiltinAIModelID: () => false});
        const aiExports = {} as {aiConfigApi: {apply: (value: AIConfig) => void}};
        runInNewContext(compile("src/config/tabs/ai/aiRuntime.ts"), {
            exports: aiExports, window: windowContext, CustomEvent: class {constructor(public type: string) {}},
            require: () => ({createConfigNamespaceApi: (options: {namespace: string; getConfig: () => AIConfig;
                setConfig: (value: AIConfig) => void; reactions: Reaction<AIConfig>[]}) =>
                createSectionRuntime({namespace: options.namespace, get: options.getConfig, set: options.setConfig,
                    reactions: options.reactions || []})}),
        });
        const dependencies = {
            fetchSyncPost: async () => ({code: 0, data: {conf: JSON.parse(JSON.stringify({...config, ai: next}))}}),
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            ...aiExports, syncSettingTasks() {}, refreshMountedBazaar() {}, remountOpenSettingTab: async () => {}, getSettingTabDefs: () => [{id: "ai"}],
        };
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compile("src/config/setting/sync.ts"), {exports, require: () => dependencies, window: windowContext, console});
        await exports.refreshSettingConfig("ai");
        assert.equal(changed, 1);
        assert.ok(models.some(model => model.includes("new-model")));
        assert.ok(!models.some(model => model.includes("old-model")));
        await exports.refreshSettingConfig("ai");
        assert.equal(changed, 1);
        next = ai("third-model");
        await exports.refreshSettingConfig();
        assert.equal(changed, 2);
        assert.ok(models.some(model => model.includes("third-model")));
        next.providers[0].enabled = false;
        await exports.refreshSettingConfig("ai");
        assert.deepEqual(models, []);
    });
}

for (const mobile of [false, true]) {
    test(`document tree settings refresh locked notebooks and the active platform's pinned layout (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {fileTree: {showLockedNotebooks: false, fixedPinnedDocs: true, mobileFixedPinnedDocs: true}};
        const layouts: boolean[] = [];
        const preferences = {fixedPinnedDocs: true, mobileFixedPinnedDocs: true};
        const key = mobile ? "mobileFixedPinnedDocs" : "fixedPinnedDocs";
        const applied: boolean[] = [];
        const remounted: string[] = [];
        const file = {pinnedDocs: {updateLayout: () => layouts.push(config.fileTree[key])}, init: (restore: boolean) => {
            assert.equal(restore, false);
            applied.push(config.fileTree.showLockedNotebooks);
        }};
        let showLockedNotebooks = false;
        const exports = {} as typeof import("./sync");
        runInNewContext(compiled, {exports, console, window: {siyuan: {config, layout: {}, mobile: {docks: {file}}}},
            require: () => ({
                fetchSyncPost: async () => ({code: 0, data: {conf: {fileTree: {showLockedNotebooks, ...preferences}}}}),
                systemConfig: (value: unknown) => value,
                syncSettingTasks() {},
                getDockByType: () => ({data: {file}}),
                getSettingTabDefs: () => [{id: "file"}, {id: "access"}],
                remountOpenSettingTab: async (tab: string) => { remounted.push(tab); },
            })});
        for (const show of [true, true, false]) {
            showLockedNotebooks = show;
            await exports.refreshSettingConfig("fileTree");
        }
        preferences[mobile ? "fixedPinnedDocs" : "mobileFixedPinnedDocs"] = false;
        for (const fixed of [true, false, false, true]) {
            preferences[key] = fixed;
            await exports.refreshSettingConfig("fileTree");
        }
        assert.deepEqual(layouts, [false, true]);
        assert.deepEqual(applied, [true, false]);
        assert.equal(remounted.filter(tab => tab === "access").length, 2);
    });

    test(`system notifications synchronize access fields and preserve masked values (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compiled = transpileModule(parse(readFileSync("src/config/setting/sync.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {system: {autoLaunch2: 0, encryptedNotebookFollowSystemLock: false}, api: {token: "old-token"}, oidc: {enabled: false, clientSecret: "old"},
            accessAuthCode: "old-mask", editor: {}, appearance: {}, keymap: {}, ai: {}, sync: {enabled: true}};
        let next = {...config, system: {autoLaunch2: 1, encryptedNotebookFollowSystemLock: false}, api: {token: "new-token"},
            oidc: {enabled: true, clientSecret: "******"}, accessAuthCode: "******"};
        let failed = false;
        const remounted: string[] = [];
        const exports = {} as {refreshSettingConfig: (namespace?: string) => Promise<void>};
        runInNewContext(compiled, {exports, window: {siyuan: {config}}, console, require: () => ({
            fetchSyncPost: async () => failed ? {code: -1} : {code: 0, data: {conf: JSON.parse(JSON.stringify(next))}},
            systemConfig: (value: unknown) => value,
            objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
            syncSettingTasks() {}, refreshMountedBazaar() {}, processSync() {}, getSettingTabDefs: () => [{id: "app"}, {id: "access"}],
            remountOpenSettingTab: async (tab: string) => { remounted.push(tab); },
        })});
        await exports.refreshSettingConfig("system");
        assert.equal(config.system.autoLaunch2, 1);
        assert.equal(config.api.token, "new-token");
        assert.equal(config.oidc.clientSecret, "******");
        assert.equal(config.oidc.enabled, true);
        assert.equal(config.accessAuthCode, "******");
        assert.deepEqual(remounted, mobile ? ["access"] : ["app", "access"]);
        remounted.length = 0;
        await exports.refreshSettingConfig("system");
        assert.deepEqual(remounted, mobile ? [] : ["app"]);
        remounted.length = 0;
        next = {...next, system: {...next.system, encryptedNotebookFollowSystemLock: true}};
        await exports.refreshSettingConfig("system");
        assert.equal(config.system.encryptedNotebookFollowSystemLock, true);
        assert.deepEqual(remounted, mobile ? ["access"] : ["app", "access"]);
        remounted.length = 0;
        next = {...next, api: {token: "latest-token"}};
        await exports.refreshSettingConfig();
        assert.equal(config.api.token, "latest-token");
        assert.equal(remounted.filter(tab => tab === "access").length, 1);
        failed = true;
        next = {...next, api: {token: "unconfirmed-token"}};
        await assert.rejects(exports.refreshSettingConfig("system"), /Could not refresh settings/);
        assert.equal(config.api.token, "latest-token");
    });

    test(`sync notifications refresh icons without resetting an active synchronization (mobile=${mobile})`, async () => {
        const {parse} = require("ifdef-loader/preprocessor");
        const compile = (source: string) => transpileModule(parse(source, {MOBILE: mobile, BROWSER: mobile}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const config = {sync: {enabled: true, provider: 0}};
        let next = {enabled: false, provider: 0};
        const classes = new Set<string>();
        const classList = {contains: (value: string) => classes.has(value), add: (value: string) => classes.add(value),
            remove: (value: string) => classes.delete(value)};
        let icon = "#iconCloudSucc";
        let loading: object;
        const useElement = {
            setAttribute: (_name: string, value: string) => { icon = value; },
            parentElement: {classList, after(spinner: object) { loading = spinner; }},
        };
        let busy = false;
        const element = {
            classList: {toggle(_key: string, value: boolean) { busy = value; }},
            querySelector: (selector: string) => selector === "use" ? useElement : loading,
            setAttribute(key: string, value: string) { if (key === "aria-busy") busy = value === "true"; },
        };
        const menuLabel = {textContent: ""};
        const document = {
            createElement: () => ({setAttribute() {}}),
            querySelector: (selector: string) => ({
                "#barSync": element, "#menuSyncNow .b3-menu__label": menuLabel, "#toolbarSync": element,
            })[selector],
        };
        const window = {siyuan: {config, languages: {syncNow: "Sync now", accountSync: "Account sync"}}};
        const systemSource = createSourceFile("processSystem.ts", parse(readFileSync("src/dialog/processSystem.ts", "utf8"),
            {MOBILE: mobile, BROWSER: mobile}, false, true));
        const processSync = systemSource.statements.filter(statement => isVariableStatement(statement) &&
            statement.declarationList.declarations.some(item => ["lastSyncResult", "processSync"].includes(item.name.getText(systemSource))))
            .map(statement => statement.getText(systemSource)).join("\n");
        const runtime = {} as {processSync: (data?: {code: number}) => void};
        runInNewContext(compile(processSync), {exports: runtime, window, document, needSubscribe: () => false, emitToPlugins() {},
            Constants: {SYNC_RESULT_CLOUD_PENDING: 3}});
        let refreshes = 0;
        const exports = {} as {refreshSettingConfig: (namespace: string) => Promise<void>};
        runInNewContext(compile(readFileSync("src/config/setting/sync.ts", "utf8")), {
            exports, window, console, require: () => ({
                fetchSyncPost: async () => ({code: 0, data: {conf: {sync: {...next}}}}), systemConfig: (value: unknown) => value,
                objEquals: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
                syncSettingTasks() {}, processSync: () => { refreshes++; runtime.processSync(); },
                getSettingTabDefs: () => [{id: "sync"}], remountOpenSettingTab: async () => {},
            }),
        });
        await exports.refreshSettingConfig("sync");
        assert.equal(config.sync.enabled, false);
        assert.equal(icon, "#iconCloudOff");
        await exports.refreshSettingConfig("sync");
        assert.equal(refreshes, 1);
        runtime.processSync({code: 0});
        const spinner = loading;
        next = {enabled: true, provider: 0};
        await exports.refreshSettingConfig("sync");
        assert.equal(refreshes, 2);
        assert.equal(config.sync.enabled, true);
        assert.ok(busy);
        assert.equal(loading, spinner);
        assert.ok(classes.has("fn__none"));
    });
}
