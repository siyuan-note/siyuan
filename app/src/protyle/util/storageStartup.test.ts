import * as dockKeymap from "../../util/dockKeymap";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../../testSupport/typescript.mjs";
import type {Constants as AppConstants} from "../../constants";
import {createDefaultMobileBottomBarConfig, normalizeMobileBottomBarConfig} from "../../mobile/util/mobileBottomBarConfig";

const constantsExports: {Constants?: typeof AppConstants} = {};
runInNewContext(transpileModule(readFileSync(resolve("src/constants.ts"), "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS},
}).outputText, {exports: constantsExports, SIYUAN_VERSION: "test", NODE_ENV: "test", require: () => dockKeymap});
const Constants = constantsExports.Constants;

// 执行真实的存储读写逻辑，隔离编辑器和原生窗口依赖。
const source = readFileSync(resolve("src/protyle/util/compatibility.ts"), "utf8");
const loader = transpileModule(source.slice(source.indexOf("export const getLocalStorage ="),
    source.indexOf("export const initWindowOpenOverride =")), {
    compilerOptions: {module: ModuleKind.CommonJS},
}).outputText;

const loadStorage = (values: Record<string, unknown>, options: {readonly?: boolean; encrypted?: string[]} = {}) => {
    const siyuan = {storage: {} as Record<string, unknown>, config: {readonly: options.readonly ?? false}};
    const exports = {} as Pick<typeof import("./compatibility"), "getLocalStorage" | "setStorageVal">;
    const requests: string[] = [];
    runInNewContext(loader, {
        exports,
        Constants,
        TextEncoder,
        window: {siyuan},
        fetchPost: (url: string, payload: unknown, cb: (response: {data: Record<string, unknown>}) => void) => {
            if (url === "/api/storage/getLocalStorage") {
                cb({data: {...values}});
            } else {
                assert.equal(url, "/api/storage/setLocalStorageVal");
                requests.push(JSON.stringify(payload));
            }
        },
        isEncryptedBox: (id: string) => options.encrypted?.includes(id) ?? false,
        getDefaultType: () => ({}),
        getDefaultSubType: () => ({}),
        createDefaultMobileBottomBarConfig,
        normalizeSearchTypes: (types: unknown) => types,
    });
    let loaded = false;
    exports.getLocalStorage(() => {
        loaded = true;
    });
    assert.equal(loaded, true);
    return {storage: siyuan.storage, requests, setStorageVal: exports.setStorageVal};
};

const loadZoom = (value: unknown) => {
    const {storage, requests} = loadStorage({[Constants.LOCAL_ZOOM]: value});
    assert.deepEqual(requests, []);
    const zoom = storage[Constants.LOCAL_ZOOM];
    assert.ok(Constants.SIZE_ZOOM.find(item => item.zoom === zoom)?.position);
    return zoom;
};

test("startup storage uses the current mobile bottom bar default without sharing mutable slots", () => {
    const first = loadStorage({}).storage[Constants.LOCAL_MOBILE_BOTTOM_BAR];
    const second = loadStorage({}).storage[Constants.LOCAL_MOBILE_BOTTOM_BAR];
    assert.deepEqual(first, createDefaultMobileBottomBarConfig());
    assert.deepEqual(normalizeMobileBottomBarConfig(first), createDefaultMobileBottomBarConfig());
    assert.notEqual(first, second);
    assert.notEqual((first as {actions: readonly unknown[]}).actions, (second as {actions: readonly unknown[]}).actions);
});

test("startup storage preserves legacy mobile bottom bar preferences for migration", () => {
    for (const actions of [["documents", "search", "newDoc", "tabs"], ["recent", "outline", "bookmark", "tag"]]) {
        const persisted = {version: 1, actions};
        const {storage, requests} = loadStorage({[Constants.LOCAL_MOBILE_BOTTOM_BAR]: JSON.stringify(persisted)});
        const loaded = storage[Constants.LOCAL_MOBILE_BOTTOM_BAR];
        assert.deepEqual(requests, []);
        assert.equal(JSON.stringify(loaded), JSON.stringify(persisted));
        assert.deepEqual(normalizeMobileBottomBarConfig(loaded), normalizeMobileBottomBarConfig(persisted));
    }
});

test("startup storage preserves every supported zoom level", () => {
    for (const {zoom} of Constants.SIZE_ZOOM) {
        assert.equal(loadZoom(JSON.stringify(zoom)), zoom);
    }
});

test("startup storage restores default zoom for retired zoom levels", () => {
    // 旧版缩放档位包括 25%、33% 和 50%，窗口按钮位置表只覆盖当前档位。
    for (const zoom of [0.25, 0.33, 0.5]) {
        assert.equal(loadZoom(JSON.stringify(zoom)), 1);
    }
});

test("startup storage restores default zoom for absent or malformed values", () => {
    for (const value of [undefined, null, "null", "false", "{}", "[]", '"1"', "invalid", "0", "-1", "4"]) {
        assert.equal(loadZoom(value), 1);
    }
});

const closedTabsKey = Constants.LOCAL_CLOSED_TABS;
const closedEditor = {
    title: "Document", docIcon: "1f4da",
    children: {instance: "Editor", notebookId: "notebook", blockId: "block", rootId: "root", mode: "preview", action: "cb-get-all"},
};

test("startup compacts legacy document close history before sending the storage update", () => {
    const legacyTab = {...closedEditor, children: {...closedEditor.children, html: "<div>".repeat(7 * 1024 * 1024)}};
    const encryptedTab = {...closedEditor, children: {...closedEditor.children, databaseRow: {notebookID: "encrypted"}}};
    const fixture = loadStorage({[closedTabsKey]: JSON.stringify([legacyTab, encryptedTab])}, {encrypted: ["encrypted"]});
    assert.equal(fixture.requests.length, 1);
    assert.ok(Buffer.byteLength(fixture.requests[0]) < 1024);
    assert.deepEqual(JSON.parse(fixture.requests[0]), {app: Constants.SIYUAN_APPID, key: closedTabsKey, val: [closedEditor]});
    assert.deepEqual(JSON.parse(JSON.stringify(fixture.storage[closedTabsKey])), [closedEditor]);

    const restarted = loadStorage({[closedTabsKey]: [closedEditor]});
    assert.deepEqual(restarted.requests, []);
});

test("saving closed tabs keeps the newest entries within the UTF-8 byte and count limits", () => {
    const fixture = loadStorage({});
    const makeCustomTab = (title: string, length: number) => ({
        title, children: {instance: "Custom", customModelType: "plugin", customModelData: {text: "界".repeat(length)}},
    });
    const older = makeCustomTab("older", 2 * 1024 * 1024);
    const recent = makeCustomTab("recent", 2 * 1024 * 1024);
    const tooLarge = makeCustomTab("too large", 3 * 1024 * 1024);
    fixture.setStorageVal(closedTabsKey, [older, recent, closedEditor, tooLarge]);
    const request = fixture.requests[0];
    assert.ok(Buffer.byteLength(request) < 8 * 1024 * 1024);
    assert.deepEqual(JSON.parse(request).val, [recent, closedEditor]);

    const many = Array.from({length: Constants.SIZE_UNDO + 2}, (_, index) => ({...closedEditor, title: String(index)}));
    fixture.setStorageVal(closedTabsKey, many);
    assert.deepEqual(JSON.parse(fixture.requests[1]).val, many.slice(2));
});

test("read-only closed-tab history is still updated in memory", () => {
    const fixture = loadStorage({}, {readonly: true});
    fixture.setStorageVal(closedTabsKey, [closedEditor]);
    assert.deepEqual(fixture.requests, []);
    assert.deepEqual(JSON.parse(JSON.stringify(fixture.storage[closedTabsKey])), [closedEditor]);
});
