import * as assert from "node:assert/strict";
import {join} from "node:path";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

test("native date and datetime edit like unbound Chromium inputs and accept clipboard dates", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const names = ["model", "yearInput", "field", "inline"];
    const sources = browserSources(Object.fromEntries(names.map(name => [name, join(__dirname, name + ".ts")])));
    const result = await runBrowserCase(async source => {
        const modules: Record<string, any> = {};
        for (const name of ["model", "yearInput", "field", "inline"]) {
            const exports = modules[name] = {};
            new Function("exports", "require", source[name])(exports, (path: string) => modules[path.split("/").at(-1)]);
        }
        document.documentElement.lang = "ru";
        document.body.innerHTML = '<input id="plainDate" type="date" value="2026-11-11"><input id="date" type="date" value="2026-11-11"><div id="dateCalendar"></div>' +
            '<input id="plainTime" type="datetime-local" step="any" value="2026-11-11T09:35"><input id="time" type="datetime-local" step="any" value="2026-11-11T09:35"><div id="timeCalendar"></div>';
        const languages = {date: "Date", invalid: "Invalid", month: "Month", year: "Year"};
        const date = document.querySelector<HTMLInputElement>("#date");
        const time = document.querySelector<HTMLInputElement>("#time");
        const calendar = document.querySelector<HTMLElement>("#timeCalendar");
        const datePicker = modules.inline.bindInlineDatePicker(document.querySelector("#dateCalendar"), date, {languages});
        const timePicker = modules.inline.bindInlineDatePicker(calendar, time, {languages});
        const events: string[] = [];
        time.addEventListener("input", () => events.push("input"));
        time.addEventListener("change", () => events.push("change"));
        const clipboard = {fixture: ""};
        document.addEventListener("paste", event => {
            if (!event.isTrusted) { return; }
            event.preventDefault();
            event.stopImmediatePropagation();
            const data = new DataTransfer();
            data.setData("text/plain", clipboard.fixture);
            event.target.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}));
        }, true);
        Object.assign(window, {dateCase: {date, time, calendar, datePicker, timePicker, events, clipboard}});
        return "ready";
    }, sources, "", {interact: async win => {
        const run = (expression: string) => win.webContents.executeJavaScript(expression);
        const check = async (expression: string, message: string) => {
            for (let attempt = 0; attempt < 10; attempt++) {
                if (await run(expression)) { return; }
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            throw Error(message + ": " + await run("JSON.stringify([dateCase.date.value, dateCase.time.value, document.activeElement.id, dateCase.events])"));
        };
        const press = async (key: string, code: number, text?: string, modifiers = 0) => {
            const command = {key, windowsVirtualKeyCode: code, modifiers};
            await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...command, text});
            await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...command});
        };
        const paste = async (id: string, value: string) => {
            await run(`document.querySelector('#${id}').focus(); dateCase.clipboard.fixture = ${JSON.stringify(value)}; void 0`);
            await press("v", 86, undefined, 2);
        };
        for (const [id, reference, picker] of [["date", "plainDate", "datePicker"], ["time", "plainTime", "timePicker"]]) {
            const edit = async (target: string) => {
                await run(`document.getElementById('${target}').focus()`);
                await press("Backspace", 8);
                await check(`document.getElementById('${target}').validity.badInput`, "Deleting one segment leaves a partial native value");
                if (target === id) { await check(`!dateCase.${picker}.validate()`, "Partial values block confirmation"); }
                await press("3", 51, "3");
                await press("ArrowRight", 39);
                await press("ArrowUp", 38);
                return await run(`JSON.stringify([(document.getElementById('${target}')).value, (document.getElementById('${target}')).validity.badInput])`);
            };
            if (await edit(reference) !== await edit(id)) { throw Error("Keyboard editing differs from the unbound native input"); }
        }
        await paste("date", "12.3.0003");
        await check('dateCase.date.value === "0003-03-12" && dateCase.datePicker.validate()', "Ctrl+V pastes a day-first date");
        await paste("date", "2026-02-31");
        await check('dateCase.date.value === "0003-03-12"', "An invalid paste leaves the previous date available");
        for (const value of ["0003-03-12 10:12:13.456", "0003-03-12T10:12:13.456"]) {
            await run("dateCase.events.length = 0");
            await paste("time", value);
            await check('dateCase.time.value === "0003-03-12T10:12:13.456" && dateCase.timePicker.validate()',
                "Ctrl+V pastes an early date, time and fractional seconds");
            await check('dateCase.events.join(",") === "input,change"', "Paste emits one input and one change");
        }
        await press("ArrowDown", 40, undefined, 1);
        await check("dateCase.calendar.contains(document.activeElement)", "Alt+Down focuses the SiYuan calendar");
        await press("ArrowRight", 39);
        await check('document.activeElement.dataset.date === "0003-03-13"', "Calendar arrow moves to the next day");
        await press("Enter", 13, "\r");
        await check('dateCase.time.value === "0003-03-13T10:12:13.456"', "Calendar selection retains the entire clock value");
        await run("dateCase.time.focus()");
        await press("F4", 115);
        await check("dateCase.calendar.contains(document.activeElement)", "F4 also opens the SiYuan calendar");
        return "native date cases passed";
    }});
    assert.match(result, /native date cases passed/);
});

test("Android date editors accept touch, IME digits, and paste while keeping the SiYuan calendar", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const names = ["model", "yearInput", "field", "inline"];
    const sources = browserSources(Object.fromEntries(names.map(name => [name, join(__dirname, name + ".ts")])));
    const result = await runBrowserCase(async source => {
        const modules: Record<string, any> = {};
        for (const name of ["model", "yearInput", "field", "inline"]) {
            new Function("exports", "require", source[name])(modules[name] = {}, (path: string) => modules[path.split("/").at(-1)]);
        }
        document.documentElement.lang = "ru";
        document.body.classList.add("body--android");
        document.body.innerHTML = '<input id="range" type="datetime-local"><div id="calendar"></div><div id="popup"></div>';
        const languages = {date: "Date", invalid: "Invalid", month: "Month", year: "Year"};
        const range = document.querySelector<HTMLInputElement>("#range");
        const calendar = document.getElementById("calendar");
        const binding = modules.inline.bindInlineDatePicker(calendar, range, {languages});
        const popup = modules.field.createDateField(document.getElementById("popup"),
            {type: "date", value: "", languages, locale: "ru"});
        const precise = modules.field.createDateField(document.createElement("div"),
            {type: "datetime-local", value: "2026-11-29T14:30", languages, step: "1"});
        if (precise.commit() !== "2026-11-29T14:30") { throw Error("Optional seconds must preserve the original date-time"); }
        precise.destroy();
        const paste = (input: HTMLInputElement, text: string) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", text);
            input.dispatchEvent(new ClipboardEvent("paste", {clipboardData, bubbles: true, cancelable: true}));
        };
        Object.assign(window, {androidDate: {range, binding, popup, calendar, paste, ...modules.field}});
        return "ready";
    }, sources, "", {interact: async win => {
        const run = (expression: string) => win.webContents.executeJavaScript(expression);
        const check = async (expression: string, message: string) => {
            if (!await run(expression)) {
                throw Error(message + ": " + await run("JSON.stringify([androidDate.range.value, androidDate.getDateInputValue(androidDate.range), document.activeElement?.outerHTML])"));
            }
        };
        const touch = async (selector: string) => {
            const point = await run(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
                return {x: Math.round(rect.left + 6), y: Math.round(rect.top + rect.height / 2)}; })()`);
            await win.webContents.debugger.sendCommand("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [point]});
            await win.webContents.debugger.sendCommand("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []});
        };
        const type = async (digits: string) => {
            for (const text of digits) { await win.webContents.debugger.sendCommand("Input.insertText", {text}); }
        };
        await win.webContents.debugger.sendCommand("Emulation.setTouchEmulationEnabled", {enabled: true});
        await touch("#range");
        await check('document.activeElement === androidDate.range && androidDate.range.type === "text" && androidDate.range.inputMode === "numeric"',
            "Touch focuses a numeric editor directly");
        await type("12030003");
        await check('androidDate.range.value === "12-03-0003 HH:mm" && !androidDate.binding.validate()', "Partial time blocks confirmation");
        await type("10129");
        await check('androidDate.getDateInputValue(androidDate.range) === "0003-03-12T10:12" && androidDate.binding.validate()',
            "Digits continue into the hour and an extra digit leaves the date-time intact");
        await run('androidDate.calendar.querySelector(\'button[data-date="0003-03-13"]\').click()');
        await check('androidDate.getDateInputValue(androidDate.range) === "0003-03-13T10:12"', "Calendar selection preserves the time");
        await run('androidDate.paste(androidDate.range, "2026-11-29 14:30")');
        await check('androidDate.range.value === "29-11-2026 14:30" && androidDate.binding.validate()', "Clipboard uses local order for display");
        await run('androidDate.setDateInputValue(androidDate.range, "2026-11-29", "date"); androidDate.binding.update()');
        await check('androidDate.range.type === "text" && androidDate.range.value === "29-11-2026"', "Switching off time keeps numeric editing");
        await touch("#popup .date-picker__fields input");
        await check('document.activeElement.matches("#popup .date-picker__fields input[inputmode=numeric]")', "Popup fields also open for text editing");
        await type("29112026");
        await check('androidDate.popup.commit() === "2026-11-29"', "Standalone popup commits the same canonical date");
        return "Android date cases passed";
    }});
    assert.match(result, /Android date cases passed/);
});
