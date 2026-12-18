import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const {parse} = require("ifdef-loader/preprocessor");

const createSync = (mobile: boolean, result?: number) => {
    const source = readFileSync("src/dialog/processSystem.ts", "utf8");
    const start = source.indexOf("let lastSyncResult:");
    const end = source.indexOf("\n};", start) + 4;
    const code = transpileModule(parse(source.slice(start, end).replace("export const", "const"),
        {MOBILE: mobile}, false, true), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const menuLabel = {textContent: ""};
    const labels: Record<string, string> = {};
    const events: string[] = [];
    const createControl = (menu = false) => {
        const classes = new Set<string>(menu ? ["b3-menu__icon"] : []);
        let loading: {className: string, remove?: () => void};
        let icon = "";
        const svg = {
            classList: {
                add: (name: string) => classes.add(name),
                contains: (name: string) => classes.has(name),
                remove: (name: string) => classes.delete(name),
            },
            after(spinner: typeof loading) {
                assert.equal(loading, undefined);
                spinner.remove = () => { loading = undefined; };
                loading = spinner;
            },
        };
        const use = {parentElement: svg, setAttribute: (_key: string, value: string) => { icon = value; }};
        return {
            classList: {toggle(name: string, on: boolean) { return on ? classes.add(name) : classes.delete(name); }},
            querySelector: (selector: string) => selector === "use" ? use : loading,
            setAttribute: (key: string, value: string) => { labels[key] = value; },
            get loading() { return loading; },
            check(value: string) {
                assert.equal(classes.has("fn__none"), !!loading);
                if (!mobile) assert.equal(classes.has("toolbar__item--active"), !!loading);
                if (value === "loading") {
                    assert.equal(loading.className, "b3-loading b3-loading--small" + (menu ? " b3-menu__icon" : ""));
                } else {
                    assert.equal(loading, undefined);
                    assert.equal(icon, value);
                }
            },
        };
    };
    const bar = createControl();
    let menu = createControl(true);
    const config = {sync: {enabled: true, provider: 3, lastResult: result}};
    const process = new Function("window", "document", "needSubscribe", "emitToPlugins", "CustomEvent", "Constants", code + ";return processSync;")(
        {siyuan: {config, languages: {_kernel: {482: "Waiting for the cloud"}, syncNow: "Sync now", accountSync: "Account and sync"}}, dispatchEvent() {}},
        {querySelector: (selector: string) => {
            if (selector === "#menuSyncNow .b3-menu__label") return menuLabel;
            if (selector === "#menuSyncNow") return menu;
            if (selector === (mobile ? "#toolbarSync" : "#barSync")) return bar;
        }, createElement: () => ({setAttribute() {}})},
        () => false, (name: string) => events.push(name), class {}, {SYNC_RESULT_CLOUD_PENDING: 3},
    ) as (data?: {code: number}) => void;
    const check = (value: string) => {
        bar.check(value);
        if (mobile) menu.check(value);
        assert.equal(labels["aria-busy"], String(value === "loading"));
    };
    return {process, config, check, bar, menuLabel, labels, events, rebuildMenu() { menu = createControl(true); }};
};

for (const mobile of [false, true]) {
    test(`sync keeps one loading indicator across refreshes (${mobile ? "mobile" : "desktop"})`, () => {
        const h = createSync(mobile, 1);
        h.process({code: 0});
        h.check("loading");
        const spinner = h.bar.loading;
        h.rebuildMenu();
        h.process();
        h.check("loading");
        assert.equal(h.bar.loading, spinner);
        h.process({code: 2});
        h.check("#iconCloudError");
        assert.deepEqual(h.events, ["sync-start", "sync-fail"]);
    });

    test(`pending cloud confirmation has a neutral status and recovers after success (${mobile ? "mobile" : "desktop"})`, () => {
        const h = createSync(mobile, 1);
        h.config.sync.provider = 0;
        h.process({code: 0});
        h.process({code: 3});
        h.check("#iconClock");
        h.process();
        h.check("#iconClock");
        assert.deepEqual(h.events, ["sync-start"]);
        if (mobile) {
            assert.equal(h.menuLabel.textContent, "Waiting for the cloud");
            assert.equal(h.labels["aria-label"], "Waiting for the cloud");
        }
        h.process({code: 1});
        h.check("#iconCloudSucc");
        if (mobile) {
            assert.equal(h.menuLabel.textContent, "Sync now");
            assert.equal(h.labels["aria-label"], "Account and sync");
        }
        const reloaded = createSync(mobile, 3);
        reloaded.config.sync.provider = 0;
        reloaded.process();
        reloaded.check("#iconClock");
    });

    test(`sync errors survive stale configuration reads and recover after success (${mobile ? "mobile" : "desktop"})`, () => {
        const h = createSync(mobile, 1);
        h.process({code: 2});
        h.check("#iconCloudError");
        h.process();
        h.check("#iconCloudError");
        h.config.sync.enabled = false;
        h.process();
        h.check("#iconCloudOff");
        h.config.sync.enabled = true;
        h.process({code: 0});
        h.check("loading");
        h.process();
        h.check("loading");
        h.process({code: 1});
        h.check("#iconCloudSucc");
        h.config.sync.lastResult = 2;
        h.process();
        h.check("#iconCloudSucc");
    });

    test(`startup restores structured results and treats legacy state as unknown (${mobile ? "mobile" : "desktop"})`, () => {
        for (const [result, icon] of [[undefined, "#iconCloud"], [0, "#iconCloud"], [1, "#iconCloudSucc"], [2, "#iconCloudError"]] as const) {
            const h = createSync(mobile, result);
            h.process();
            h.check(icon);
        }
    });
}
