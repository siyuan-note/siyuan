import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("mobile global choices show all short-list options and scroll longer lists", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const sources = browserSources({panel: join(__dirname, "panel.ts"), library: join(__dirname, "library.ts")});
    const css = compile(join(__dirname, "../assets/scss/mobile.scss"), {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (source, styles) => {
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
        return "mobile-choices-ok";
    }, sources, css, {width: 320, height: 568});
    assert.match(result, /mobile-choices-ok/);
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
