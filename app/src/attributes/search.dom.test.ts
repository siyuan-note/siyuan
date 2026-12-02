import assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("bulk edit scopes mobile and desktop results to the selected notebook storage", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources(Object.fromEntries(["search", "catalog", "library"].map(key => [key, join(__dirname, key + ".ts")])));
    const result = await runBrowserCase(async src => {
        Object.assign(window, {siyuan: {languages: {}}});
        let dialog: HTMLElement;
        let reads: string[] = [], writes: string[] = [];
        const modules: Record<string, unknown> = {
            "../dialog/adaptiveDialog": {AdaptiveDialog: class {
                element = document.body.appendChild(document.createElement("div"));
                constructor(options: {content: string}) { dialog = this.element; dialog.innerHTML = options.content; }
                runPending(callback: () => Promise<boolean>) { return callback(); }
                destroy() { this.element.remove(); }
            }},
            "../util/pathName": {isEncryptedBox: (box: string) => box.startsWith("private")},
            "../constants": {Constants: {CUSTOM_SY_GLOBAL_PREFIX: "g-"}},
            "../util/fetch": {fetchSyncPost: async (path: string, body: {box: string}) => {
                reads.push(body.box);
                return {code: 0, data: path.endsWith("getGlobalAttributeCatalog") ? {fields: [{id: "f", name: "F", type: "number"}]} : {}};
            }},
            "./panel": {valueEditor: () => () => "8", setGlobalBlockAttrs: async (_: unknown, changes: {box: string}[]) => {
                writes = changes.map(change => change.box);
            }},
        };
        const load = (key: string) => {
            const exports: Record<string, any> = {};
            new Function("require", "exports", src[key])((id: string) => modules[id] || {}, exports);
            modules["./" + key] = exports;
            return exports;
        };
        load("catalog");
        load("library");
        const {bulkGlobalAttributes} = load("search");
        const host = document.body.appendChild(document.createElement("div"));
        for (const [attribute, boxes, expected] of [
            ["data-notebook-id", ["private-a", "private-b", "public"], ["private-a"]],
            ["data-box", ["public-a", "private", "public-b"], ["public-a", "public-b"]],
        ] as const) {
            reads = [];
            writes = [];
            host.innerHTML = '<div id="searchList">' + boxes.map((box, i) =>
                `<div data-type="search-item" data-node-id="row-${i}" ${attribute}="${box}">Row ${i}</div>`).join("") + "</div>";
            await bulkGlobalAttributes(host);
            if (dialog.querySelector("select").options.length !== expected.length) throw new Error("Offered a different storage");
            dialog.querySelector<HTMLButtonElement>(".global-attr-actions button:last-child").click();
            await new Promise(resolve => setTimeout(resolve, 0));
            if (reads.join() !== [boxes[0], ...expected].join() || writes.join() !== expected.join()) throw new Error("Wrong notebook");
        }
        return "bulk-edit-scoped";
    }, sources, "", {width: 320, height: 568});
    assert.match(result, /bulk-edit-scoped/);
});
