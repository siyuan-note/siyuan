import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";
import type {RegisterSettingItem} from "../setting/item";

const {parse} = require("ifdef-loader/preprocessor");

for (const mobile of [false, true]) {
    test(`language and direction selectors distinguish automatic and fixed choices (mobile=${mobile})`, {
        skip: !canRunBrowser,
    }, async () => {
        const sources = browserSources({
            builder: "src/config/setting/builder.ts",
            control: "src/config/setting/control.ts",
            save: "src/config/setting/save.ts",
            render: "src/config/render/render.ts",
            fragments: "src/config/render/fragments.ts",
            parts: "src/config/render/parts.ts",
            escape: "src/util/escape.ts",
        });
        for (const name of ["appearanceTab", "appearanceRuntime", "editorRuntime"]) {
            const source = readFileSync(`src/config/tabs/${name}.ts`, "utf8");
            sources[name] = transpileModule(parse(source, {MOBILE: mobile, BROWSER: true}, false, true), {
                compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
            }).outputText;
        }
        const result = await runBrowserCase(async (source) => {
            const writes: unknown[] = [];
            const config = {langs: [{name: "ar", label: "العربية"}], appearance: {lang: "ar", langOS: true},
                editor: {rtl: true, rtlFollowLang: true}};
            Object.assign(window, {siyuan: {config, languages: new Proxy({}, {get: (_, key) => String(key)})}});
            const items = new Map<string, RegisterSettingItem>();
            const registry = {
                registerSettingItem: (item: RegisterSettingItem) => {
                    if (["editor.rtl", "appearance.lang"].includes(item.id)) items.set(item.id, item);
                },
                getSettingItem: (id: string) => items.get(id),
                getTabGroupEntries: () => [{group: {id: "content"}, items: [...items.values()]}],
            };
            const dependencies: Record<string, unknown> = {
                "./item": registry, "../setting/item": registry,
                "../util/configApi": {config: {set: (...args: unknown[]) => writes.push(args)}},
                "../../constants": {Constants: {SIYUAN_CONFIG_APPEARANCE_LIGHT_CODE: [], SIYUAN_CONFIG_APPEARANCE_DARK_CODE: []}},
            };
            const load = <T,>(key: string) => {
                const exports = {};
                const stub = new Proxy({}, {get: () => () => ({})});
                new Function("exports", "require", source[key])(exports, (id: string) => dependencies[id] || stub);
                return exports as T;
            };
            dependencies["./control"] = dependencies["../setting/control"] = load("control");
            dependencies["./appearanceRuntime"] = load("appearanceRuntime");
            dependencies["./editorRuntime"] = load("editorRuntime");
            dependencies["./parts"] = load("parts");
            dependencies["./fragments"] = load("fragments");
            dependencies["../../util/escape"] = load("escape");
            const {SettingTabBuilder} = load<typeof import("../setting/builder")>("builder");
            const {registerAppearanceTab} = load<typeof import("./appearanceTab")>("appearanceTab");
            registerAppearanceTab(new SettingTabBuilder({id: "appearance", title: () => "Appearance", icon: ""}));
            const {buildGroupedItemsView} = load<typeof import("../render/render")>("render");
            load<typeof import("../setting/save")>("save").bindSettingSaveDelegation(document.body);
            const render = () => {
                document.body.innerHTML = buildGroupedItemsView("appearance").html;
                return [...document.querySelectorAll("select")].map(select => [select.id, select.value]);
            };
            const initial = render();
            const select = (id: string, value: string) => {
                const element = document.getElementById(id) as HTMLSelectElement;
                element.value = value;
                element.dispatchEvent(new Event("change", {bubbles: true}));
            };
            select("appearance.lang", "ar");
            select("editor.rtl", "ltr");
            select("editor.rtl", "rtl");
            config.appearance.langOS = config.editor.rtlFollowLang = false;
            const fixed = render();
            select("appearance.lang", "");
            select("editor.rtl", "");
            return JSON.stringify({initial, fixed, writes});
        }, sources, "", {show: false, width: mobile ? 390 : 960});
        assert.deepEqual(JSON.parse(result), {
            initial: [["editor.rtl", ""], ["appearance.lang", ""]],
            fixed: [["editor.rtl", "rtl"], ["appearance.lang", "ar"]],
            writes: [["appearance", {lang: "ar", langOS: false}], ["editor", {rtl: false, rtlFollowLang: false}],
                ["editor", {rtl: true, rtlFollowLang: false}], ["appearance", {langOS: true}], ["editor", {rtlFollowLang: true}]],
        });
    });
}
