import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("saving a global field preserves another draft and its conflict baseline", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources(Object.fromEntries(["panel", "catalog", "library"].map(key => [key, join(__dirname, key + ".ts")])));
    const result = await runBrowserCase(async src => {
        Object.assign(window, {siyuan: {languages: {save: "Save", addAttr: "Add"}}});
        const fields = [{id: "cost", name: "Cost", type: "number"}, {id: "phone", name: "Phone", type: "phone"}];
        const attrs: Record<string, string> = {"g-cost": '{"content":7,"isNotEmpty":true}', "g-phone": '{"content":"555-1"}'};
        const messages: string[] = [];
        const modules: Record<string, unknown> = {
            "../constants": {Constants: {CUSTOM_SY_GLOBAL_PREFIX: "g-", CUSTOM_SY_GLOBAL_TYPES: "types"}},
            "../util/fetch": {fetchSyncPost: async (path: string) => ({code: 0, data: path.endsWith("getBlockAttrs") ?
                structuredClone(attrs) : {fields, types: [] as string[]}})},
            "../dialog/message": {showMessage: (s: string) => messages.push(s)},
            "../util/escape": {escapeHtmlTextAndAttr: (s: string) => s},
            "../protyle/wysiwyg/transaction": {transaction: async (_: unknown, [op]: IOperation[]) => {
                const before = JSON.parse(String(op.context.expectedGlobalAttrs));
                for (const [name, value] of Object.entries(before)) {
                    if (attrs[name] !== value) throw new Error("conflict");
                }
                Object.assign(attrs, JSON.parse(String(op.data)));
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
        const panel = load("panel");
        const host = document.body.appendChild(document.createElement("div"));
        await panel.renderGlobalPanel(host, "block", {}, false, "box");
        const control = (field: string) => host.querySelector<HTMLInputElement>(`[aria-label="${field}"] input`);
        const edit = (field: string, value: string) => {
            control(field).value = value;
            control(field).dispatchEvent(new Event("input", {bubbles: true}));
        };
        const save = async (field: string) => {
            host.querySelector<HTMLButtonElement>(`[aria-label="${field}"] button`).click();
            await new Promise(resolve => setTimeout(resolve, 0));
        };
        const phone = control("Phone");
        edit("Phone", "555-2");
        edit("Cost", "8");
        attrs["g-phone"] = '{"content":"remote edit"}';
        await save("Cost");
        if (JSON.parse(attrs["g-cost"]).content !== 8 || control("Phone") !== phone || phone.value !== "555-2") throw new Error("Lost draft");
        await save("Phone");
        if (!messages[0]?.includes("conflict") || JSON.parse(attrs["g-phone"]).content !== "remote edit" || phone.value !== "555-2") {
            throw new Error("Lost conflict baseline");
        }
        return "draft-preserved";
    }, sources, "", {width: 320, height: 568});
    assert.match(result, /draft-preserved/);
});

test("desktop and mobile global choices show short lists and scroll longer lists", {skip: !canRunBrowser, timeout: 60000}, async () => {
    const sources = browserSources({panel: join(__dirname, "panel.ts"), library: join(__dirname, "library.ts")});
    const verify = async (source: Record<string, string>, styles: string) => {
        document.body.classList.add(source.platform);
        const style = document.createElement("style");
        style.textContent = styles;
        document.head.append(style);
        Object.assign(window, {siyuan: {languages: {empty: "Empty"}}});
        const library: Record<string, unknown> = {};
        new Function("require", "exports", source.library)(() => ({}), library);
        const panel: Record<string, any> = {};
        new Function("require", "exports", source.panel)((id: string) => id === "./library" ? library : {}, panel);
        const container = document.createElement("div");
        container.className = "global-attr-panel";
        document.body.append(container);
        const options = Array.from({length: 12}, (_, i) => ({id: String(i), name: "Choice " + i}));
        for (const count of [2, 12]) {
            container.replaceChildren();
            const read = panel.valueEditor(container, {type: "mSelect", options: options.slice(0, count)}, '["0","1"]');
            const select = container.querySelector("select");
            if (select.options.length !== count || read() !== '["0","1"]') throw new Error("Incorrect multiple choices");
            select.scrollTop = select.scrollHeight;
            if (Boolean(select.scrollTop) !== (count > 4)) throw new Error("Incorrect list height");
            const last = select.options[count - 1].getBoundingClientRect();
            const box = select.getBoundingClientRect();
            if (last.top < box.top || last.bottom > box.bottom + 1 || box.right > innerWidth) throw new Error("Clipped option");
            if (!select.options[count - 1].contains(document.elementFromPoint(last.left + 8, last.top + last.height / 2))) {
                throw new Error("Last choice is unreachable");
            }
            select.options[0].selected = false;
            if (read() !== '["1"]') throw new Error("Incorrect remaining selection");
            select.options[1].selected = false;
            if (read() !== "") throw new Error("Cannot clear multiple choices");
        }
        container.replaceChildren();
        const read = panel.valueEditor(container, {type: "select", options}, '["1"]');
        const select = container.querySelector("select");
        select.selectedIndex = 0;
        if (select.selectedOptions[0].text !== "Empty" || read() !== "") throw new Error("Missing empty single choice");
        return "choices-ok";
    };
    for (const [stylesheet, platform, width] of [["base", "body--windows", 960], ["mobile", "body--android", 320]] as const) {
        const css = compile(join(__dirname, `../assets/scss/${stylesheet}.scss`), {logger: Logger.silent}).css;
        const result = await runBrowserCase(verify, {...sources, platform}, css, {width, height: 568});
        assert.match(result, /choices-ok/);
    }
});

test("global date editor preserves date-only ranges and exact timestamps", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources({panel: join(__dirname, "panel.ts"), library: join(__dirname, "library.ts")});
    sources.dayjs = readFileSync(require.resolve("dayjs"), "utf8");
    const result = await runBrowserCase(async source => {
        const dayjs = {exports: {}};
        new Function("module", "exports", source.dayjs)(dayjs, dayjs.exports);
        const modules: Record<string, unknown> = {dayjs: dayjs.exports};
        const load = (code: string) => {
            const exports: Record<string, any> = {};
            new Function("require", "exports", code)((id: string) => modules[id] || {}, exports);
            return exports;
        };
        modules["./library"] = load(source.library);
        const {valueEditor} = load(source.panel);
        Object.assign(window, {siyuan: {languages: {date: "Date", endDate: "End", includeTime: "Include time"}}});
        for (const dateOnly of [true, false]) {
            const parent = document.createElement("div");
            const original = {content: new Date(2026, 2, 10, 13, 27, 44, 321).getTime(), content2: new Date(2026, 2, 12, 9, 0, 14, 123).getTime(),
                isNotEmpty: true, isNotEmpty2: true, hasEndDate: true, isNotTime: dateOnly};
            const raw = JSON.stringify(original);
            const read = valueEditor(parent, {id: "date", type: "date"}, raw);
            if (read() !== raw) throw new Error("unchanged date lost precision");
            const [toggle, start, end] = Array.from(parent.querySelectorAll("input"));
            if (toggle.checked === dateOnly || start.type !== (dateOnly ? "date" : "datetime-local")) throw new Error("incorrect mode");
            end.value = dateOnly ? "2026-04-15" : "2026-04-15T23:59:12.432";
            const updated = JSON.parse(read());
            if (updated.content !== original.content || updated.isNotTime !== dateOnly || !updated.hasEndDate ||
                updated.content2 === original.content2) throw new Error("range update changed start or mode");
            end.value = "";
            if (JSON.parse(read()).hasEndDate) throw new Error("could not clear the end date");
        }
        return "global-dates-ok";
    }, sources);
    assert.match(result, /global-dates-ok/);
});
