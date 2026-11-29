import * as assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

test("inline date ranges use native datetime constraints and keep one SiYuan calendar", {timeout: 45000, skip: !canRunBrowser}, async () => {
    const sources = browserSources(Object.fromEntries(["model", "yearInput", "field", "inline"].map(name => [name, join(__dirname, name + ".ts")])));
    const result = await runBrowserCase(async source => {
        const modules: Record<string, any> = {};
        for (const name of ["model", "yearInput", "field", "inline"]) {
            new Function("exports", "require", source[name])(modules[name] = {}, (path: string) => modules[path.split("/").at(-1)]);
        }
        const ok = (condition: boolean, message: string) => { if (!condition) { throw Error(message); } };
        document.body.innerHTML = '<input id="start" type="datetime-local" step="any" value="2026-11-11T10:35:27.123">' +
            '<input id="end" type="datetime-local" step="any" value="2026-11-12T11:45:28.456"><div id="calendar"></div>';
        const start = document.querySelector<HTMLInputElement>("#start");
        const end = document.querySelector<HTMLInputElement>("#end");
        const host = document.querySelector<HTMLElement>("#calendar");
        const languages = {date: "Date", startDate: "Start", endDate: "End", invalid: "Invalid"};
        const binding = modules.inline.bindInlineDatePicker(host, [start, end], {languages});
        start.focus();
        let changes = 0;
        start.addEventListener("change", () => changes++);
        start.value = "2026-11-13T12:46:29.789";
        start.dispatchEvent(new Event("input", {bubbles: true}));
        binding.update();
        ok(binding.isActive(start) && binding.validate() && changes === 0, "Updating the complete draft does not submit it");
        host.querySelector<HTMLButtonElement>('button[data-date="2026-11-14"]').click();
        ok(start.value === "2026-11-14T12:46:29.789" && end.value === "2026-11-12T11:45:28.456" && changes === 1,
            "Calendar selection retains time precision and changes only the active endpoint");
        start.min = "2026-11-14T13:00";
        binding.update();
        ok(!binding.validate() && start.validity.rangeUnderflow, "Combined minimum validates the visible field");
        start.min = "";
        start.step = "60";
        start.value = "2026-11-14T12:46:01";
        binding.update();
        ok(!binding.validate() && start.validity.stepMismatch, "Minute step rejects explicit seconds");
        start.step = "any";
        binding.update();
        ok(binding.validate(), "Step any accepts precision");
        start.value = "";
        binding.update();
        ok(binding.validate(), "An entirely empty optional field is valid");
        end.focus();
        ok(host.querySelectorAll("table").length === 1 && binding.isActive(end) && end.getAttribute("aria-label") === "End",
            "The endpoint label and focus identify which value the shared calendar edits");
        start.type = "date"; start.value = "2026-11-14"; binding.update();
        ok(start.type === "date" && end.type === "datetime-local", "All-day mode changes only the selected field");
        start.type = "datetime-local"; start.value = "2026-11-14T10:00:01"; binding.update();
        ok(start.value === "2026-11-14T10:00:01" && document.querySelectorAll('input[type="datetime-local"]').length === 2,
            "Time mode restores one combined field per endpoint");
        binding.destroy();
        ok(start.value === "2026-11-14T10:00:01" && !host.children.length, "Destroy preserves the native value and removes the calendar");
        const moved = modules.inline.bindInlineDatePicker(host, start, {languages});
        moved.activate(start);
        const iframe = document.createElement("iframe");
        document.body.append(iframe);
        iframe.contentDocument.body.append(start);
        await new Promise(resolve => setTimeout(resolve, 0));
        ok(start.ownerDocument === iframe.contentDocument && !host.children.length, "Moving the source releases the calendar without reparenting the input");
        return "native datetime cases passed";
    }, sources);
    assert.match(result, /native datetime cases passed/);
});
