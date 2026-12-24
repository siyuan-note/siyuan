import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../testSupport/typescript.mjs";

const Constants = {
    LOCAL_ZOOM: "zoom",
    SIYUAN_CMD: "siyuan-cmd",
    SIZE_ZOOM: [{zoom: 1, position: {x: 8, y: 8}}, {zoom: 1.25, position: {x: 18, y: 12}}],
};

const source = transpileModule(readFileSync("src/boot/macWindowButtons.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS},
}).outputText;

const fixture = (platform = "darwin", detached = false) => {
    const sent: Array<{zoom: number; position: {x: number; y: number}}> = [];
    const storage = {[Constants.LOCAL_ZOOM]: 1};
    let height = 32;
    let onResize: (entries: Array<{borderBoxSize: Array<{blockSize: number}>}>) => void;
    const toolbar = {getBoundingClientRect: () => ({height})} as HTMLElement;
    const exports = {} as typeof import("./macWindowButtons");
    runInNewContext(source, {
        exports,
        process: {platform},
        document: {getElementById: () => detached ? null : toolbar},
        window: {siyuan: {storage}},
        ResizeObserver: class {
            constructor(callback: typeof onResize) {
                onResize = callback;
            }
            observe(element: HTMLElement, options: ResizeObserverOptions) {
                assert.equal(element, toolbar);
                assert.equal(options.box, "border-box");
            }
        },
        require: (id: string) => id === "../constants" ? {Constants} : {
            ipcRenderer: {send: (channel: string, data: typeof sent[number] & {cmd: string}) => {
                assert.equal(channel, Constants.SIYUAN_CMD);
                assert.equal(data.cmd, "setTrafficLightPosition");
                sent.push({zoom: data.zoom, position: {...data.position}});
            }},
        },
    });
    return {
        ...exports, sent, toolbar, storage,
        resize: (nextHeight: number) => {
            height = nextHeight;
            onResize([{borderBoxSize: [{blockSize: height}]}]);
        },
    };
};

test("macOS window buttons follow the top bar in regular, compact and fused layouts", () => {
    const f = fixture();
    f.observeMacWindowButtonPosition(f.toolbar);
    for (const height of [32, 28, 34, 42, 42, 0, 32]) {
        f.resize(height);
    }
    assert.deepEqual(f.sent.map(item => item.position), [8, 6, 9, 13, 8].map(y => ({x: 8, y})));
});

test("macOS window buttons apply page zoom to the vertical offset", () => {
    const f = fixture();
    f.observeMacWindowButtonPosition(f.toolbar);
    f.resize(28);
    f.updateMacWindowButtonPosition(1.25);
    f.storage[Constants.LOCAL_ZOOM] = 1.25;
    f.resize(34);
    assert.deepEqual(f.sent, [
        {zoom: 1, position: {x: 8, y: 8}},
        {zoom: 1, position: {x: 8, y: 6}},
        {zoom: 1.25, position: {x: 18, y: 10}},
        {zoom: 1.25, position: {x: 18, y: 13}},
    ]);
});

test("detached macOS windows retain the zoom table position and other platforms skip macOS IPC", () => {
    const detached = fixture("darwin", true);
    detached.updateMacWindowButtonPosition(1.25);
    assert.deepEqual(detached.sent, [{zoom: 1.25, position: {x: 18, y: 12}}]);

    const windows = fixture("win32");
    windows.observeMacWindowButtonPosition(windows.toolbar);
    windows.updateMacWindowButtonPosition(1);
    assert.deepEqual(windows.sent, []);
});
