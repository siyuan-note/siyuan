import {getAVImageOriginal} from "./imageLoading";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const source = transpileModule(readFileSync(join(__dirname, "asset.ts"), "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
}).outputText;

test("read-only database assets allow copying and media export without editing actions", () => {
    const items: IMenu[] = [];
    const opened: unknown[] = [];
    const copied: string[] = [];
    let mobile = false;
    const menu = {
        addItem: (item: IMenu) => items.push(item),
        popup: (position: IPosition) => opened.push(position),
        fullscreen: () => opened.push("fullscreen"),
    };
    const dependencies = {
        toggleMenu: (options: {build: (menu: object) => void, show: (menu: object) => void}) => {
            options.build(menu);
            options.show(menu);
        },
        Constants: {SIYUAN_ASSETS_VIDEO: [".mp4"]},
        isMobile: () => mobile,
        getAVImageOriginal,
        writeText: (src: string) => copied.push(src),
        getAssetExtension: (src: string) => src.slice(src.lastIndexOf(".")),
        getMediaAssetExportItems: () => [{id: "export"}, {id: "shareAsset"}, {id: "saveToGallery"}],
        getAssetExportItems: () => [{id: "export"}, {id: "shareAsset"}],
        writeAssetToClipboard: () => ({id: "copyFile"}),
    };
    const exports = {} as typeof import("./asset");
    runInNewContext(source, {exports, require: () => dependencies, window: {siyuan: {languages: {}}}});
    const position = {x: 10, y: 20};
    for (const [tagName, attribute, src, extra] of [
        ["IMG", "data-av-src", "assets/queued.png?style=thumb", ["copyAsPNG", "cardPreview", "export", "shareAsset", "saveToGallery", "copyFile"]],
        ["IMG", "src", "assets/a.png?style=thumb", ["copyAsPNG", "cardPreview", "export", "shareAsset", "saveToGallery", "copyFile"]],
        ["SPAN", "data-url", "assets/a.MP4", ["export", "shareAsset", "saveToGallery", "copyFile"]],
        ["SPAN", "data-url", "assets/a.pdf", ["export", "shareAsset", "copyFile"]],
        ["SPAN", "data-url", "https://example.com/a.mp4", []],
    ] as const) {
        items.length = 0;
        const asset = {tagName, getAttribute: (name: string) => name === attribute ? src : null} as HTMLElement;
        exports.showReadonlyAVAssetMenu(asset, null, null, position);
        assert.deepEqual(items.map(item => item.id), ["copy", ...extra]);
        (items[0].click as () => void)();
        assert.equal(copied.at(-1), src.split("?style=thumb")[0]);
        assert.equal(opened.at(-1), mobile ? "fullscreen" : position);
        mobile = !mobile;
    }
});
