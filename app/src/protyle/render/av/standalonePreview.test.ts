import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

for (const layout of ["table", "gallery", "kanban"]) {
    test(`${layout} previews omit temporary carriers and never create missing databases`, async () => {
        const requests: Array<{blockID: string, createIfNotExist: boolean, nested: unknown, page: number}> = [];
        const nested = {expandedIDs: ["parent"], childPaging: {parent: {page: 2, pageSize: 50}}};
        const methods: Record<string, (...args: unknown[]) => Promise<void>> = {};
        const imports: Record<string, unknown> = {
            fetchAVRender: (request: unknown, signal: AbortSignal) =>
                (imports.fetchSyncPost as (...args: unknown[]) => Promise<unknown>)("/api/av/renderAttributeView", request, undefined, false, signal),
            Constants: {CB_GET_AV_NO_CREATE: "standalone"},
            getAVSelectedItemPoints: (): [] => [],
            getPageSize: () => ({unGroupPage: 3, unGroupPageSize: 50, groupPageSize: {}}),
            getSubItemsRequest: () => nested,
            isCurrentAVRender: () => false,
            guardTemplateHTTPRequest: () => ({signal: new AbortController().signal, dispose: () => {}}),
            fetchSyncPost: async (url: string, request: typeof requests[number]) => {
                assert.equal(url, "/api/av/renderAttributeView");
                requests.push(request);
                return {code: 0};
            },
        };
        const cards: Record<string, unknown> = {};
        const dependencies = () => new Proxy(imports, {get: (target, key: string) =>
            target[key] || ((): undefined => undefined)});
        runInNewContext(transpileModule(readFileSync("src/protyle/render/av/cardLayout.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
        }).outputText, {exports: cards, require: dependencies, document: {activeElement: null}});
        runInNewContext(transpileModule(readFileSync(
            `src/protyle/render/av/${layout === "table" ? "" : layout + "/"}render.ts`, "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
        }).outputText, {
            exports: methods,
            window: {siyuan: {}},
            require: (name: string) => name === "../cardLayout" ? cards : dependencies(),
        });
        const block = {
            style: {}, firstElementChild: {innerHTML: "loading"},
            getAttribute: (name: string) => ({
                "data-type": "NodeAttributeView", "data-node-id": "carrier", "data-av-id": "database",
                "data-av-type": layout,
            })[name] || null,
            closest: (): null => null, removeAttribute() {}, querySelector: (): null => null, querySelectorAll: (): [] => [],
        };
        for (const standalone of [true, false]) {
            const protyle = {options: {}, block: {action: standalone ? ["standalone"] : []}, contentElement: {scrollTop: 0}};
            if (layout === "table") {
                await methods.avRender(block, protyle);
            } else {
                await methods[layout === "gallery" ? "renderGallery" : "renderKanban"]({blockElement: block, protyle});
            }
        }
        assert.equal(requests.length, 2);
        assert.equal(requests[0].blockID, "");
        assert.equal(requests[0].createIfNotExist, false);
        assert.equal(requests[1].blockID, "carrier");
        assert.equal(requests[1].createIfNotExist, true);
        for (const request of requests) {
            assert.equal(request.nested, nested);
            assert.equal(request.page, 3);
        }
    });
}
