import * as assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

test("popup time drafts normalize on blur and commit while preserving constraints and composition", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources(Object.fromEntries(["model", "yearInput", "field"].map(name => [name, join(__dirname, name + ".ts")])));
    const result = await runBrowserCase(async source => {
        const modules: Record<string, any> = {};
        for (const name of ["model", "yearInput", "field"]) {
            const exports = modules[name] = {};
            new Function("exports", "require", source[name])(exports, (path: string) => modules[path.split("/").at(-1)]);
        }
        const ok = (value: boolean, message: string) => { if (!value) { throw Error(message); } };
        const edit = (input: HTMLInputElement, value: string) => {
            input.value = value; input.dispatchEvent(new Event("input", {bubbles: true}));
        };
        const languages = {date: "Date", datePickerTime: "Time", month: "Month", year: "Year", previous: "Previous", next: "Next",
            calendarToday: "Today", clear: "Clear", invalid: "Invalid"};
        const host = document.createElement("div"); document.body.append(host);
        for (const type of ["time", "datetime-local"]) {
            const prefix = type === "time" ? "" : "2026-11-12T";
            const field = modules.field.createDateField(host, {type, value: prefix + "10:00", languages});
            const time = host.querySelector<HTMLInputElement>('.date-picker__fields input[placeholder^="HH:mm"]');
            for (const data of ["中文", "5a", "月", "/"]) {
                const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data});
                ok(!time.dispatchEvent(event) && time.value === "10:00", "Only time digits and separators are accepted");
            }
            for (const [raw, expected] of [["000", "00:00"], ["945", "09:45"], ["0945", "09:45"], ["1234", "12:34"],
                ["2359", "23:59"], ["22:5", "22:05"], ["1:05", "01:05"]]) {
                edit(time, raw);
                ok(time.value === raw && field.validate(), "Typing keeps the draft while recognizing complete numeric time");
                ok(field.commit() === prefix + expected && time.value === expected, "Commit normalizes numeric time");
                edit(time, raw); time.dispatchEvent(new FocusEvent("blur"));
                ok(time.value === expected, "Blur displays normalized time");
            }
            for (const raw of ["1", "12", "2400", "1260", "9999", "12345"]) {
                edit(time, raw); time.dispatchEvent(new FocusEvent("blur"));
                ok(!field.validate() && field.commit() === undefined && time.value === raw, "Invalid and partial drafts remain unchanged");
            }
            edit(time, "945"); time.dispatchEvent(new CompositionEvent("compositionstart"));
            time.dispatchEvent(new FocusEvent("blur"));
            ok(!field.validate() && field.commit() === undefined && time.value === "945", "IME cannot normalize or commit an unfinished draft");
            time.dispatchEvent(new CompositionEvent("compositionend"));
            ok(field.commit() === prefix + "09:45", "Finishing composition restores commit");
            field.destroy();
            const constrained = modules.field.createDateField(host, {type, value: prefix + "10:00", languages,
                min: prefix + "10:00", max: prefix + "12:00", step: "1800"});
            const constrainedTime = host.querySelector<HTMLInputElement>('.date-picker__fields input[placeholder^="HH:mm"]');
            for (const raw of ["945", "1234", "1045"]) {
                edit(constrainedTime, raw);
                ok(!constrained.validate() && constrained.commit() === undefined && constrainedTime.value === raw, "Normalized time still respects min, max and step");
            }
            edit(constrainedTime, "1030");
            ok(constrained.commit() === prefix + "10:30", "A matching numeric time obeys step constraints");
            constrained.destroy();
            const precise = modules.field.createDateField(host, {type, value: prefix + "10:00", step: "any", languages});
            const preciseTime = host.querySelector<HTMLInputElement>('.date-picker__fields input[placeholder^="HH:mm"]');
            edit(preciseTime, "11:22:33.456");
            ok(precise.commit() === prefix + "11:22:33.456", "Explicit seconds and milliseconds are preserved");
            precise.destroy();
        }
        for (const [digits, expected] of [["123", "01:23"], ["236", "02:36"], ["1234", "12:34"], ["10123", "10:23"], ["2:05", "02:05"]]) {
            const field = modules.field.createDateField(host, {type: "datetime-local", value: "2026-11-12T09:45", languages});
            const time = host.querySelector<HTMLInputElement>('.date-picker__fields input[placeholder^="HH:mm"]');
            time.focus();
            time.select();
            for (const data of digits) {
                time.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data}));
            }
            ok(time.value === expected, "Popup shows the confirmation value before Enter");
            ok(field.commit() === "2026-11-12T" + expected && time.value === expected, "Popup confirms compact time and supports continued entry");
            field.destroy();
        }
        const calendar = modules.field.createDateField(host, {type: "datetime-local", value: "2026-11-12T10:00", languages});
        edit(host.querySelector<HTMLInputElement>('.date-picker__fields input[placeholder^="HH:mm"]'), "945");
        host.querySelector<HTMLButtonElement>('[data-date="2026-11-13"]').click();
        ok(calendar.commit() === "2026-11-13T09:45", "Selecting another date preserves numeric time instead of resetting it");
        calendar.destroy();
        const paste = (input: HTMLInputElement, text: string) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", text);
            const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData});
            input.dispatchEvent(event);
            return event.defaultPrevented;
        };
        const minutes = modules.field.createDateField(host, {type: "datetime-local", value: "2026-11-12T10:00", languages,
            max: "2026-12-31T23:59"});
        const [minuteDate, minuteTime] = Array.from(host.querySelectorAll<HTMLInputElement>(".date-picker__fields input"));
        ok(paste(minuteDate, " 2026-12-15 10:16:40 ") && minutes.commit() === "2026-12-15T10:16",
            "The default minute picker accepts a timestamp with seconds without rounding up");
        for (const invalid of ["2026-12-16 11:00:60", "2027-01-01 10:16:40"]) {
            ok(paste(minuteTime, invalid) && minutes.commit() === "2026-12-15T10:16", "Rejected timestamps leave both fields intact");
        }
        minuteTime.setSelectionRange(0, 2);
        ok(paste(minuteTime, "20:59:24") && minutes.commit() === "2026-12-15T20:59", "A whole time replaces the selected hour and old minute");
        for (const invalid of ["24:00:00", "20:59:60", "20:59:24:02"]) {
            ok(paste(minuteTime, invalid) && minutes.commit() === "2026-12-15T20:59", "Invalid times leave the draft intact");
        }
        minutes.destroy();
        const clock = modules.field.createDateField(host, {type: "time", value: "11:02", languages});
        const clockTime = host.querySelector<HTMLInputElement>(".date-picker__fields input");
        clockTime.setSelectionRange(3, 5);
        ok(paste(clockTime, "20:59:24") && clock.commit() === "20:59", "A standalone minute clock also replaces the whole time");
        clock.destroy();
        const pasted = modules.field.createDateField(host, {type: "datetime-local", value: "2026-11-12T10:00", step: "any", languages});
        const [date, time] = Array.from(host.querySelectorAll<HTMLInputElement>(".date-picker__fields input"));
        ok(date.type === "text" && time.type === "text", "Date and time keep the SiYuan text fields");
        ok(paste(date, " 2026-12-31 14:30 ") && date.value === "2026-12-31" && time.value === "14:30", "A pasted timestamp fills both fields");
        ok(host.querySelector('[aria-selected="true"] [data-date="2026-12-31"]') !== null, "Calendar follows the pasted date");
        ok(paste(time, "0003-03-12T10:12:34.123") && pasted.commit() === "0003-03-12T10:12:34.123", "Pasting into the time field also sets the date");
        ok(paste(date, "2026-02-31 14:30") && pasted.commit() === "0003-03-12T10:12:34.123", "An invalid paste keeps both values");
        ok(paste(time, "2026年12月15日下午3点5分40秒") && pasted.commit() === "2026-12-15T15:05:40", "Chinese time keeps seconds");
        ok(paste(date, "03/04/2026 09:30") && pasted.commit() === "2026-12-15T15:05:40", "Ambiguous dates leave the pair unchanged");
        ok(paste(date, "20261216091540") && pasted.commit() === "2026-12-16T09:15:40", "Compact timestamps fill both fields");
        ok(!paste(date, "2026-03-01") && !paste(time, "14"), "Individual dates and single segments use ordinary text paste");
        ok(paste(date, "年月日") && paste(time, "5分") && pasted.commit() === "2026-12-16T09:15:40", "Unrelated text is rejected as a whole");
        time.setSelectionRange(3, 5);
        ok(paste(time, "14:30") && pasted.commit() === "2026-12-16T14:30", "Pasting a whole time clears the previous seconds");
        ok(paste(time, " ８：５９：２４.１２３ PM ") && pasted.commit() === "2026-12-16T20:59:24.123", "Precise time fields keep fractions");
        pasted.destroy(); host.remove();
        return "popup time cases passed";
    }, sources);
    assert.match(result, /popup time cases passed/);
});
