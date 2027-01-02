import {join} from "node:path";
import test from "node:test";
import type {BrowserWindow} from "electron";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

const browserOptions = {timeout: 45000, skip: !canRunBrowser};
const sources = () => browserSources({
    model: join(__dirname, "model.ts"),
    yearInput: join(__dirname, "yearInput.ts"),
    field: join(__dirname, "field.ts"),
    inline: join(__dirname, "inline.ts"),
});

type InlineDateModule = typeof import("./inline");

async function mountInlineDate(source: Record<string, string>) {
    const modules: Record<string, object> = {};
    for (const name of ["model", "yearInput", "field", "inline"]) {
        const exports = modules[name] = {};
        new Function("exports", "require", source[name])(exports, (path: string) => modules[path.split("/").at(-1)]);
    }
    const {bindInlineDatePicker, getInlineDateValue, setInlineDateValue} = modules.inline as InlineDateModule;
    const languages = {invalid: "Invalid", date: "Date", datePickerTime: "Time", month: "Month", year: "Year"};
    const date = document.createElement("input");
    const calendar = document.createElement("div");
    date.type = source.type;
    date.step = "any";
    date.value = source.initialValue;
    date.style.font = "18px monospace";
    document.body.append(date, calendar);
    let changes = 0;
    const binding = bindInlineDatePicker(calendar, date, {languages, onChange: (_input, event) => {
        if (event.kind === "change") { changes++; }
    }});
    const time = document.querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
    date.focus();

    const inspect = () => ({
        date: date.value,
        time: time?.value,
        value: getInlineDateValue(date),
        valid: binding.validate(),
        changes,
        focus: document.activeElement === date ? "date" : document.activeElement === time ? "time" :
            calendar.contains(document.activeElement) ? "calendar" : "outside",
        active: binding.isActive(),
        dateSelection: [date.selectionStart, date.selectionEnd],
        timeSelection: time && [time.selectionStart, time.selectionEnd],
        direction: date.selectionDirection,
    });
    const center = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
    };
    const segmentPoint = (offset: number, input = date) => {
        const style = getComputedStyle(input);
        const measure = document.createElement("canvas").getContext("2d");
        measure.font = style.font;
        return {
            x: input.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth) +
                measure.measureText(input.value.slice(0, offset)).width,
            y: center(input).y,
        };
    };
    Object.assign(window, {dateCase: {date, time, binding, inspect, segmentPoint,
        calendarDayPoint: (day: string) => center(calendar.querySelector('button[data-date="' + day + '"]')),
        setValue: (value: string) => setInlineDateValue(date, value),
    }});
    return "";
}

const runKeyboardCase = (initialValue: string, interact: (win: BrowserWindow) => Promise<string>, type = "datetime-local") =>
    runBrowserCase(mountInlineDate, {...sources(), initialValue, type}, "", {interact});

test("typing a date advances to time and choosing a calendar day keeps that time", browserOptions, async () => {
    await runKeyboardCase("", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        for (const digit of "20261113") {
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: digit, text: digit});
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: digit});
        }
        const afterDay = await read();
        assert.equal(afterDay.date, "2026-11-13");
        assert.equal(afterDay.valid, false);
        assert.equal(afterDay.focus, "time");
        assert.equal(afterDay.active, true);
        assert.equal(afterDay.changes, 0);
        assert.deepEqual(await webContents.executeJavaScript("[dateCase.time.type, dateCase.time.inputMode]"), ["text", "numeric"]);

        for (const [digit, draft] of [["1", "01:mm"], ["0", "10:mm"], ["1", "01:01"], ["2", "10:12"], ["3", "10:23"]]) {
            await webContents.debugger.sendCommand("Input.insertText", {text: digit});
            assert.equal((await read()).time, draft, "Time segment after typing " + digit);
            await webContents.executeJavaScript("dateCase.binding.update()");
            assert.equal((await read()).time, draft, "Constraint refresh preserves " + draft);
        }
        const completed = await read();
        assert.equal(completed.value, "2026-11-13T10:23");
        assert.equal(completed.valid, true);
        assert.equal(completed.focus, "time");

        const point = await webContents.executeJavaScript('dateCase.calendarDayPoint("2026-11-14")');
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, ...point});
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, ...point});
        assert.equal((await read()).value, "2026-11-14T10:23", "First click after typing selects the day");

        await webContents.executeJavaScript("dateCase.date.focus()");
        const press = async (key: string, windowsVirtualKeyCode: number, modifiers = 0) => {
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key, windowsVirtualKeyCode, modifiers});
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key, windowsVirtualKeyCode, modifiers});
        };
        await press("ArrowDown", 40, 1);
        assert.equal((await read()).focus, "calendar", "Alt+Down focuses the current calendar after blur");
        await press("ArrowRight", 39);
        await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: "Enter", windowsVirtualKeyCode: 13, text: "\r"});
        await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13});
        assert.equal((await read()).value, "2026-11-15T10:23");
        return "";
    });
});

test("clicking the minutes starts a replacement even when the previous minute ends in 9", browserOptions, async () => {
    await runKeyboardCase("2026-12-15T12:29", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        const point = await webContents.executeJavaScript("dateCase.segmentPoint(4, dateCase.time)");
        for (const [digits, expected] of [["35", "35"], ["07", "07"], ["9", "09"], ["0", "00"]]) {
            await webContents.executeJavaScript("dateCase.date.focus()");
            await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, ...point});
            await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, ...point});
            assert.deepEqual((await read()).timeSelection, [3, 5], digits);
            for (const text of digits) { await webContents.debugger.sendCommand("Input.insertText", {text}); }
            assert.equal((await read()).value, "2026-12-15T12:" + expected);
            assert.equal((await read()).valid, true);
        }
        return "";
    });
});

test("time segments support compact confirmation and only roll a minute during continued typing", browserOptions, async () => {
    await runKeyboardCase("2026-11-13T09:45", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        const typeTime = async (digits: string) => {
            await webContents.executeJavaScript("dateCase.time.focus(); dateCase.time.select()");
            for (const text of digits) {
                await webContents.debugger.sendCommand("Input.insertText", {text});
            }
        };
        for (const [digits, expected] of [["123", "01:23"], ["225", "02:25"], ["236", "02:36"], ["945", "09:45"],
            ["1234", "12:34"], ["2259", "22:59"], ["0:05", "00:05"], ["1:05", "01:05"], ["2:5", "02:05"]]) {
            await typeTime(digits);
            assert.equal((await read()).time, expected, "The visible draft already matches confirmation for " + digits);
            assert.equal((await read()).value, "2026-11-13T" + expected);
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: "Enter", windowsVirtualKeyCode: 13});
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13});
            const confirmed = await read();
            assert.equal(confirmed.time, expected, "Enter confirms " + digits);
            assert.equal(confirmed.valid, true);
        }

        for (const [digits, expected] of [["060", "00:60"], ["169", "01:69"], ["2400", "24:00"], ["3012", "30:12"]]) {
            await typeTime(digits);
            assert.equal((await read()).time, expected);
            assert.equal((await read()).valid, false, "Out-of-range compact time stays invalid");
        }
        await typeTime("123");
        await webContents.executeJavaScript("dateCase.time.blur()");
        const blurred = await read();
        assert.equal(blurred.time, "01:23");
        assert.equal(blurred.valid, true);
        await webContents.executeJavaScript("dateCase.time.focus(); dateCase.time.setSelectionRange(3, 5)");
        await webContents.debugger.sendCommand("Input.insertText", {text: "4"});
        assert.equal((await read()).value, "2026-11-13T01:04");

        await webContents.executeJavaScript('dateCase.setValue("2026-11-13T10:12"); dateCase.time.focus(); dateCase.time.setSelectionRange(3, 5)');
        await webContents.debugger.sendCommand("Input.insertText", {text: "3"});
        assert.equal((await read()).value, "2026-11-13T10:03");
        await webContents.debugger.sendCommand("Input.insertText", {text: "4"});
        assert.equal((await read()).value, "2026-11-13T10:34");

        await webContents.executeJavaScript("dateCase.time.setSelectionRange(3, 5); dateCase.time.click()");
        for (const text of "60") { await webContents.debugger.sendCommand("Input.insertText", {text}); }
        assert.equal((await read()).time, "10:60");
        assert.equal((await read()).valid, false, "A second minute digit cannot be silently dropped");

        await webContents.executeJavaScript('dateCase.setValue("2026-11-13T12:34:56.123"); dateCase.time.setSelectionRange(3, 5)');
        for (const text of "569") {
            await webContents.debugger.sendCommand("Input.insertText", {text});
        }
        const afterOverflow = await read();
        assert.equal(afterOverflow.time, "12:56:56.123");
        assert.equal(afterOverflow.valid, true);
        return "";
    });
});

test("date and time reject unrelated text and restore the selected segment after IME input", browserOptions, async () => {
    await runKeyboardCase("2026-12-15T12:29", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        for (const part of ["date", "time"]) {
            await webContents.executeJavaScript(`dateCase.${part}.focus()`);
            const initial = await read();
            for (const text of ["x", "中文", "3a", part === "date" ? ":" : "/"]) {
                await webContents.debugger.sendCommand("Input.insertText", {text});
                assert.equal((await read()).value, initial.value, text);
            }
            await webContents.debugger.sendCommand("Input.imeSetComposition", {text: "zhong", selectionStart: 5, selectionEnd: 5});
            await webContents.debugger.sendCommand("Input.insertText", {text: "中"});
            const restored = await read();
            assert.equal(restored.value, initial.value);
            assert.deepEqual(restored[part + "Selection"], initial[part + "Selection"]);
            assert.equal(restored.valid, true);
        }
        return "";
    });
});

test("date segments keep their width when navigated, cleared and edited", browserOptions, async () => {
    await runKeyboardCase("2026-11-29T10:12", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        const press = async (key: string, windowsVirtualKeyCode: number, modifiers = 0) => {
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key, windowsVirtualKeyCode, modifiers});
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key, windowsVirtualKeyCode, modifiers});
        };
        assert.deepEqual((await read()).dateSelection, [0, 4], "Date focus selects the year");
        const month = await webContents.executeJavaScript("dateCase.segmentPoint(6)");
        await webContents.executeJavaScript("dateCase.time.focus()");
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, ...month});
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, ...month});
        assert.deepEqual((await read()).dateSelection, [5, 7], "Clicking the month selects it");
        await press("ArrowLeft", 37);
        await press("Tab", 9);
        const monthSelection = await read();
        assert.equal(monthSelection.focus, "date");
        assert.deepEqual(monthSelection.dateSelection, [5, 7], "Tab moves to the month");

        await press("Delete", 46);
        const clearedMonth = await read();
        assert.equal(clearedMonth.date, "2026-MM-29");
        assert.equal(clearedMonth.time, "10:12");
        assert.equal(clearedMonth.valid, false);
        await press("ArrowRight", 39);
        assert.deepEqual((await read()).dateSelection, [8, 10], "Right arrow selects the day after a blank month");
        await press("ArrowUp", 38);
        assert.equal((await read()).date, "2026-MM-30");

        await press("Tab", 9);
        const hour = await read();
        assert.equal(hour.focus, "time");
        assert.deepEqual(hour.timeSelection, [0, 2]);
        await press("Tab", 9, 8);
        const day = await read();
        assert.equal(day.focus, "date");
        assert.deepEqual(day.dateSelection, [8, 10]);
        await press("ArrowRight", 39);
        await press("ArrowRight", 39);
        await press("Backspace", 8);
        const clearedMinute = await read();
        assert.equal(clearedMinute.date, "2026-MM-30");
        assert.equal(clearedMinute.time, "10:mm");
        assert.equal(clearedMinute.valid, false);

        await webContents.executeJavaScript('dateCase.setValue("2026-11-29T10:12"); dateCase.date.focus(); dateCase.date.setSelectionRange(0, 4)');
        await webContents.debugger.sendCommand("Input.insertText", {text: "2"});
        await press("Tab", 9);
        await webContents.debugger.sendCommand("Input.insertText", {text: "1"});
        await press("Tab", 9);
        await webContents.debugger.sendCommand("Input.insertText", {text: "1"});
        const shortDate = await read();
        assert.equal(shortDate.date, "0002-01-01");
        assert.deepEqual(shortDate.dateSelection, [8, 10]);
        assert.equal(shortDate.valid, false);

        await webContents.executeJavaScript("dateCase.date.select()");
        for (const text of "2026-12-2") { await webContents.debugger.sendCommand("Input.insertText", {text}); }
        const singleDay = await read();
        assert.equal(singleDay.value, "2026-12-02T10:12");
        assert.equal(singleDay.valid, true);
        assert.equal(singleDay.focus, "date");
        await webContents.debugger.sendCommand("Input.insertText", {text: "1"});
        assert.equal((await read()).value, "2026-12-21T10:12");
        return "";
    });
});

test("clicking the day starts a replacement and only continued typing shifts the completed day", browserOptions, async () => {
    await runKeyboardCase("2026-02-16", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        const clickDay = async () => {
            const point = await webContents.executeJavaScript("dateCase.segmentPoint(9)");
            await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, ...point});
            await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, ...point});
        };
        await clickDay();
        assert.deepEqual((await read()).dateSelection, [8, 10]);
        await webContents.debugger.sendCommand("Input.insertText", {text: "1"});
        assert.equal((await read()).value, "2026-02-01");
        await webContents.debugger.sendCommand("Input.insertText", {text: "2"});
        assert.equal((await read()).value, "2026-02-12");
        await webContents.debugger.sendCommand("Input.insertText", {text: "3"});
        const shifted = await read();
        assert.equal(shifted.value, "2026-02-23");
        assert.equal(shifted.valid, true);
        await webContents.debugger.sendCommand("Input.insertText", {text: "9"});
        assert.equal((await read()).value, "2026-02-23");
        await clickDay();
        await webContents.debugger.sendCommand("Input.insertText", {text: "0"});
        await webContents.debugger.sendCommand("Input.insertText", {text: "7"});
        assert.equal((await read()).value, "2026-02-07");
        await clickDay();
        await webContents.debugger.sendCommand("Input.insertText", {text: "2"});
        assert.equal((await read()).value, "2026-02-02");
        assert.equal((await read()).valid, true);
        return "";
    }, "date");
});

test("date arrows respect the field's year range across 9999", browserOptions, async () => {
    await runKeyboardCase("9999-12-31", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const nextDay = async () => {
            await webContents.executeJavaScript("dateCase.date.setSelectionRange(8, 10)");
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: "ArrowUp", windowsVirtualKeyCode: 38});
            await webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: "ArrowUp", windowsVirtualKeyCode: 38});
            return (await webContents.executeJavaScript("dateCase.inspect()")).value;
        };
        await webContents.executeJavaScript('dateCase.date.max = "9999-12-31"');
        assert.equal(await nextDay(), "9999-12-31");
        await webContents.executeJavaScript('dateCase.date.removeAttribute("max")');
        assert.equal(await nextDay(), "10000-01-01");
        return "";
    }, "date");
});

test("typing an explicit time preserves seconds and milliseconds", browserOptions, async () => {
    await runKeyboardCase("2026-11-13T09:45", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        await webContents.executeJavaScript("dateCase.time.focus(); dateCase.time.select()");
        for (const text of "12:34:56.123") {
            await webContents.debugger.sendCommand("Input.insertText", {text});
        }
        const result = await webContents.executeJavaScript("dateCase.inspect()");
        assert.equal(result.value, "2026-11-13T12:34:56.123");
        assert.equal(result.valid, true);
        return "";
    });
});

test("removing the inline picker preserves a valid compact time draft", browserOptions, async () => {
    await runKeyboardCase("2026-11-13T09:45", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        await webContents.executeJavaScript("dateCase.time.focus(); dateCase.time.select()");
        for (const text of "123") {
            await webContents.debugger.sendCommand("Input.insertText", {text});
        }
        assert.equal((await webContents.executeJavaScript("dateCase.inspect()")).value, "2026-11-13T01:23");
        assert.deepEqual(await webContents.executeJavaScript("dateCase.binding.destroy(); [dateCase.date.type, dateCase.date.value]"),
            ["datetime-local", "2026-11-13T01:23"]);
        return "";
    });
});

test("inserting a full datetime splits it and preserves its precision when selecting another day", browserOptions, async () => {
    await runKeyboardCase("2026-11-13T10:23", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const {webContents} = win;
        const read = () => webContents.executeJavaScript("dateCase.inspect()");
        for (const text of ["2026-11-14T12:34:56.123", "2026-11-14 12:34:56.123"]) {
            await webContents.executeJavaScript("dateCase.date.focus(); dateCase.date.select()");
            await webContents.debugger.sendCommand("Input.insertText", {text});
            const inserted = await read();
            assert.equal(inserted.value, "2026-11-14T12:34:56.123");
            assert.equal(inserted.valid, true);
            await webContents.executeJavaScript("dateCase.binding.update()");
            const refreshed = await read();
            assert.equal(refreshed.date, "2026-11-14");
            assert.equal(refreshed.time, "12:34:56.123");
        }
        const point = await webContents.executeJavaScript('dateCase.calendarDayPoint("2026-11-15")');
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, ...point});
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, ...point});
        assert.equal((await read()).value, "2026-11-15T12:34:56.123");
        return "";
    });
});

test("an inline refresh preserves selection and blocks unfinished or invalid drafts", browserOptions, async () => {
    await runKeyboardCase("2026-11-11T09:35:27.123", async win => {
        const assert: typeof import("node:assert/strict") = require("node:assert/strict");
        const run = (script: string) => win.webContents.executeJavaScript(script);
        const read = () => run("dateCase.inspect()");
        const initial = await read();
        assert.equal(initial.date, "2026-11-11");
        assert.equal(initial.time, "09:35:27.123");
        assert.deepEqual(await run("[dateCase.date.placeholder, dateCase.time.placeholder]"), ["YYYY-MM-DD", "HH:mm"]);

        await run('dateCase.date.setSelectionRange(0, 4, "backward"); dateCase.binding.update()');
        const refreshed = await read();
        assert.deepEqual(refreshed.dateSelection, [0, 4]);
        assert.equal(refreshed.direction, "backward");
        await run('dateCase.setValue("2026-11-12T10:45:27.123")');
        const updated = await read();
        assert.deepEqual(updated.dateSelection, [0, 4]);
        assert.equal(updated.direction, "backward");

        await run('dateCase.date.value = "2026-11-"; dateCase.date.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true})); dateCase.binding.update()');
        const composing = await read();
        assert.equal(composing.date, "2026-11-");
        assert.equal(composing.valid, false);
        await run('dateCase.date.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}))');
        await run('dateCase.date.value = "2026-02-31 12:00"; dateCase.date.dispatchEvent(new Event("input", {bubbles: true}))');
        const invalid = await read();
        assert.equal(invalid.date, "2026-02-31 12:00");
        assert.equal(invalid.valid, false);
        await run('dateCase.setValue(""); dateCase.binding.update()');
        const cleared = await read();
        assert.equal(cleared.value, "");
        assert.equal(cleared.valid, true);
        return "";
    });
});
