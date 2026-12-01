import assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("a long global attribute library scrolls while both creation buttons stay reachable", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources({library: join(__dirname, "library.ts"), dialog: join(__dirname, "../dialog/index.ts"),
        adaptive: join(__dirname, "../dialog/adaptiveDialog.ts")});
    const css = compile(join(__dirname, "../assets/scss/base.scss"), {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (source, styles) => {
        const style = document.createElement("style");
        style.textContent = styles;
        document.head.append(style);
        Object.assign(window, {siyuan: {dialogs: [], zIndex: 0, languages: {globalAttributes: "Attributes",
            globalNewField: "New field", globalNewType: "New type", edit: "Edit"}}});
        const fields = Array.from({length: 40}, (_, i) => ({id: String(i), name: "Field " + i, type: "text"}));
        const modules: Record<string, unknown> = {
            "../util/functions": {isMobile: () => false}, "../util/genID": {genUUID: () => "library"},
            "../constants": {Constants: {TIMEOUT_OPENDIALOG: 0}}, "./moveResize": {moveResize() {}},
            "./catalog": {getCatalog: async () => ({fields, types: [{id: "type", name: "Example type"}]})},
            "../protyle/render/av/col": {getColNameByType: () => "Text"},
        };
        const load = (code: string) => {
            const exports: Record<string, any> = {};
            new Function("require", "exports", code)((id: string) => modules[id] || {}, exports);
            return exports;
        };
        modules["./index"] = load(source.dialog);
        modules["../dialog/adaptiveDialog"] = load(source.adaptive);
        await load(source.library).openAttributeLibrary("block", () => {}, () => {});
        await new Promise(resolve => setTimeout(resolve, 200));
        const form = document.querySelector<HTMLElement>("[data-form]");
        form.scrollTop = form.scrollHeight;
        if (!form.scrollTop) throw new Error("The field list did not scroll");
        const last = form.querySelector(".global-attr-list__row:last-child").getBoundingClientRect();
        if (last.bottom > form.getBoundingClientRect().bottom + 1) throw new Error("The last field is clipped");
        const buttons = document.querySelectorAll<HTMLButtonElement>("[data-actions] button");
        if (buttons.length !== 2) throw new Error("Missing creation actions");
        for (const button of buttons) {
            const r = button.getBoundingClientRect();
            if (!button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
                throw new Error("Unreachable creation action: " + button.textContent);
            }
        }
        return "library-actions-reachable";
    }, sources, css, {width: 390, height: 520});
    assert.match(result, /library-actions-reachable/);
});
