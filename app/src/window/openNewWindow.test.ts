import * as dockKeymap from "../util/dockKeymap";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as path from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import * as escape from "../util/escape";
import * as mergePathSegments from "../util/mergePathSegments";
import * as imageURL from "../util/imageURL";

const compile = (file: string) => transpileModule(require("ifdef-loader/preprocessor").parse(
    readFileSync(file, "utf8"), {MOBILE: false, BROWSER: false}, false, true), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const setup = () => {
    const sent: Array<{url: string}> = [];
    const window = {location: {origin: "http://127.0.0.1:6806"}};
    const recorder = new Proxy({}, {get: (_target, name) => name === "__esModule" ? undefined : (): undefined => undefined});
    const load = (file: string, modules: Record<string, unknown> = {}) => {
        const exports: Record<string, any> = {};
        runInNewContext(compile(file), {exports, window, navigator: {userAgent: ""}, URL,
            SIYUAN_VERSION: "dev", NODE_ENV: "development",
            require: (id: string) => modules[id] ?? (id === "path" ? path : recorder)});
        return exports;
    };
    const pathName = load("src/util/pathName.ts", {"./mergePathSegments": mergePathSegments, "./escape": escape});
    const constants = load("src/constants.ts", {"./util/dockKeymap": dockKeymap});
    const newWindow = load("src/window/openNewWindow.ts", {
        "../util/fetch": {fetchSyncPost: async (url: string) => {
            assert.equal(url, "/api/block/getBlockInfo");
            return {code: 0, data: {rootID: "doc", box: "notebook"}};
        }},
        "../util/pathName": pathName,
        "../constants": constants,
        "../util/imageURL": imageURL,
        "../util/hostCapabilities": {appendRemoteQuery: (url: URL) => url},
        "electron": {ipcRenderer: {send: (_channel: string, data: {url: string}) => sent.push(data)}},
    });
    return {sent, newWindow, load, constants};
};

test("window layouts restore reference context, hidden blocks and default navigation", async () => {
    const {sent, newWindow, load, constants} = setup();
    const {CB_GET_CONTEXT, CB_GET_ALL, CB_GET_SCROLL, CB_GET_FOCUS} = constants.Constants;
    const layout = load("src/layout/util.ts", {
        "../constants": constants,
        "../editor": {Editor: class {
            constructor(public options: unknown) {}
        }},
        "../protyle/util/compatibility": {isPhablet: () => false},
    });
    await newWindow.openNewWindowById("visible", {zoomIn: false});
    await newWindow.openNewWindowById("hidden", {zoomIn: true});
    await newWindow.openNewWindowById("doc", {zoomIn: false});
    await newWindow.openNewWindowById("plugin");
    await newWindow.openNewWindowById(["block", "doc"]);
    const editors = sent.flatMap(({url}) => JSON.parse(new URL(url).searchParams.get("json")))
        .map(tab => layout.newModelByInitData({}, {}, tab.children).options);
    assert.deepEqual(editors.map(editor => [editor.blockId, ...editor.action]), [
        ["visible", CB_GET_CONTEXT, CB_GET_FOCUS],
        ["hidden", CB_GET_ALL, CB_GET_FOCUS],
        ["doc", CB_GET_SCROLL, CB_GET_FOCUS],
        ["plugin", CB_GET_ALL, CB_GET_FOCUS],
        ["block", CB_GET_ALL, CB_GET_FOCUS],
        ["doc", CB_GET_SCROLL, CB_GET_FOCUS],
    ]);
    assert.equal(editors[0].scrollPosition, "start");
    assert.equal(editors[2].scrollPosition, undefined);
});

const openAssetWindow = (assetPath: string, page?: number) => {
    const {newWindow, sent} = setup();
    newWindow.openAssetNewWindow(assetPath, {}, page);
    assert.equal(sent.length, 1, assetPath);
    return JSON.parse(new URL(sent[0].url).searchParams.get("json"))[0];
};

test("asset windows title files without queries or fragments and keep the original path", () => {
    for (const [assetPath, title] of [
        ["assets/image-20260101000000-abcdefg.png#preview", "image-20260101000000-abcdefg.png"],
        ["assets/video-20260101000000-abcdefg.mp4#t=10", "video-20260101000000-abcdefg.mp4"],
        ["assets/image-20260101000000-abcdefg.png?box=20260101000000-hijklmn", "image-20260101000000-abcdefg.png"],
    ]) {
        const tab = openAssetWindow(assetPath);
        assert.equal(tab.title, title, assetPath);
        assert.equal(tab.children.path, assetPath, assetPath);
    }
    assert.equal(openAssetWindow("assets/document.pdf", 3).children.page, 3);
});
