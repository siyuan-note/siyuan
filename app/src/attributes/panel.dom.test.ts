import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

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
