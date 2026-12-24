import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {getPlantumlImageURL} from "../render/plantumlImage";

const compiled = transpileModule(readFileSync("src/protyle/preview/diagram.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

for (const scenario of [
    {viewBox: {width: 2400, height: 1200}, expected: [2400, 1200]},
    {viewBox: {width: 300, height: 150}, expected: [600, 300]},
    {viewBox: {width: 0, height: 0}, expected: [600, 300]},
]) {
    test(`diagram preview preserves intrinsic dimensions: ${JSON.stringify(scenario.viewBox)}`, async () => {
        const attributes = new Map<string, string>();
        const clone = {
            style: {} as Record<string, string>,
            querySelectorAll: (): Element[] => [],
            setAttribute: (name: string, value: string) => attributes.set(name, value),
        };
        const svg = {
            viewBox: {baseVal: scenario.viewBox},
            cloneNode: () => clone,
            querySelectorAll: (): Element[] => [],
            getBoundingClientRect: () => ({width: 600, height: 300}),
        };
        let previewBlob: Blob;
        let cleanup: () => void;
        const revoked: string[] = [];
        const exports = {} as {previewDiagram: (element: unknown) => Promise<void>};
        runInNewContext(compiled, {
            exports,
            require: () => ({
                Constants: {PROTYLE_CDN: ""},
                addScript: async () => {},
                previewImages: (urls: string[], current: string, onHidden: () => void) => { cleanup = onHidden; },
            }),
            window: {getComputedStyle: () => ({length: 0})},
            Blob,
            XMLSerializer: class { public serializeToString() { return "<svg/>"; } },
            URL: {
                createObjectURL: (blob: Blob) => { previewBlob = blob; return "blob:diagram"; },
                revokeObjectURL: (url: string) => revoked.push(url),
            },
        });
        await exports.previewDiagram({getAttribute: () => "mermaid", querySelector: () => svg});
        assert.deepEqual([Number(attributes.get("width")), Number(attributes.get("height"))], scenario.expected);
        assert.equal(clone.style.width, `${scenario.expected[0]}px`);
        assert.equal(clone.style.height, `${scenario.expected[1]}px`);
        assert.equal(clone.style.backgroundColor, "#fff");
        assert.equal(previewBlob.type, "image/svg+xml");
        cleanup();
        assert.deepEqual(revoked, ["blob:diagram"]);
    });
}

for (const subtype of ["mermaid", "echarts"]) {
    for (const background of ["rgb(30, 30, 30)", "rgb(255, 255, 255)"]) {
        test(`${subtype} preview uses the editor background ${background}`, async () => {
            const editor = {parentElement: null as HTMLElement};
            const diagram = {parentElement: editor, getAttribute: () => subtype, querySelector: () => render};
            const clone = {style: {}, querySelectorAll: (): Element[] => [], setAttribute: () => {}};
            const render = {
                viewBox: {baseVal: {width: 300, height: 150}}, cloneNode: () => clone,
                querySelectorAll: (): Element[] => [], getBoundingClientRect: () => ({width: 300, height: 150}),
            };
            let rasterBackground: string;
            const exports = {} as {previewDiagram: (element: unknown) => Promise<void>};
            runInNewContext(compiled, {
                exports, Blob,
                require: () => ({Constants: {PROTYLE_CDN: ""}, addScript: async () => {}, previewImages: () => {}}),
                window: {
                    getComputedStyle: (element: unknown) => ({length: 0,
                        backgroundColor: element === editor ? background : "rgba(0, 0, 0, 0)"}),
                    htmlToImage: {toBlob: async (_element: unknown, options: {backgroundColor: string}) => {
                        rasterBackground = options.backgroundColor;
                        return new Blob(["png"]);
                    }},
                },
                XMLSerializer: class { public serializeToString() { return "<svg/>"; } },
                URL: {createObjectURL: () => "blob:diagram"},
            });
            await exports.previewDiagram(diagram);
            assert.equal(subtype === "echarts" ? rasterBackground : (clone.style as {backgroundColor: string}).backgroundColor,
                background);
        });
    }
}

for (const carrier of ["object", "img", "empty"]) {
    test(`PlantUML preview uses the ${carrier} resource without rasterizing or fetching`, async () => {
        const url = "https://example.com/plantuml/svg/diagram";
        const previews: string[][] = [];
        const diagram = {
            getAttribute: () => "plantuml",
            querySelector: (selector: string) => selector === carrier ? {getAttribute: () => url} : null,
        };
        const exports = {} as {
            previewDiagram: (element: unknown) => Promise<void>;
            getDiagramBlock: (element: unknown) => unknown;
        };
        runInNewContext(compiled, {
            exports,
            require: () => ({
                getPlantumlImageURL,
                previewImages: (urls: string[], current: string) => {
                    assert.equal(current, url);
                    previews.push(Array.from(urls));
                },
                addScript: () => assert.fail("PlantUML preview must not load the rasterizer"),
            }),
        });
        assert.equal(exports.getDiagramBlock(diagram), diagram);
        await exports.previewDiagram(diagram);
        assert.deepEqual(previews, carrier === "empty" ? [] : [[url]]);
    });
}
