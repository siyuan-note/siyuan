import assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("shared option menus keep selection in the cell and edit definitions in the global library", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources({select: join(__dirname, "select.ts")});
    const result = await runBrowserCase(async src => {
        Object.assign(window, {siyuan: {languages: {globalAttributes: "Global attributes", search: "Search", addAttr: "Add"}}});
        const cell = document.createElement("div");
        const host = document.body.appendChild(document.createElement("div"));
        host.dataset.nodeId = "carrier";
        host.appendChild(cell);
        const fields = [{id: "field", globalID: "shared", type: "select", options: [{name: "Ready", color: "1"}]}];
        const calls: string[][] = [];
        const modules: Record<string, unknown> = {
            "./batchValue": {getAVBatchEditMode: () => "replace"},
            "./view": {getFieldsByData: () => fields},
            "./col": {getColId: () => "field"},
            "./cell": {getTypeByCellElement: () => "select", genCellValueByElement: () => ({mSelect: [] as IAVCellSelectValue[]})},
            "./color": {getAVColorStyle: () => "", getNextAVOptionColor: () => "1"},
            "../../../util/escape": {escapeHtml: String, escapeAttr: String, escapeAriaLabel: String},
            "../../../attributes/library": {editGlobalAttribute: (...args: string[]) => calls.push(args)},
        };
        const menu = document.body.appendChild(document.createElement("div"));
        const select: Record<string, any> = {};
        new Function("require", "exports", src.select)((id: string) => modules[id] || {}, select);
        for (const shared of [true, false]) {
            fields[0].globalID = shared ? "shared" : "";
            menu.innerHTML = select.getSelectHTML(fields, [cell], true, host);
            select.bindSelectEvent({notebookId: "book"}, {}, menu, [cell], host);
            if (!menu.querySelector('[data-name="Ready"]') || Boolean(menu.querySelector('[data-type="setColOption"], [draggable]')) === shared) {
                throw new Error("Incorrect existing option actions");
            }
            const search = menu.querySelector("input");
            search.value = "New choice";
            search.dispatchEvent(new Event("input"));
            if (Boolean(menu.querySelector('[data-name="New choice"]')) === shared) throw new Error("Incorrect create action");
            const edit = menu.querySelector<HTMLButtonElement>('[data-type="editGlobalAttribute"]');
            if (shared) {
                edit.click();
                await new Promise(resolve => setTimeout(resolve, 0));
                if (calls[0]?.join() !== "carrier,shared,book") throw new Error("Incorrect global field editor");
            } else if (edit) throw new Error("Local field opened global editor");
        }
        return "shared-options";
    }, sources, "", {width: 320, height: 568});
    assert.match(result, /shared-options/);
});
