import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";
import {compile} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("date panels embed a shared calendar without changing range, batch, clear or host submission", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({model: join(__dirname, "../../../datePicker/model.ts"),
        yearInput: join(__dirname, "../../../datePicker/yearInput.ts"), field: join(__dirname, "../../../datePicker/field.ts"),
        inline: join(__dirname, "../../../datePicker/inline.ts"), dateSubmit: join(__dirname, "dateSubmit.ts"),
        date: join(__dirname, "date.ts"), datePanel: join(__dirname, "panels/date.ts")});
    sources.dayjs = readFileSync(require.resolve("dayjs"), "utf8");
    sources.icons = readFileSync("appearance/icons/litheness/icon.js", "utf8");
    sources.languages = readFileSync("appearance/langs/en.json", "utf8");
    const result = await runBrowserCase(async (source, css) => {
        const equal = (actual: unknown, expected: unknown, message: string) => {
            if (actual !== expected) { throw new Error(`${message}: ${actual} !== ${expected}`); }
        };
        const updates: any[] = [];
        const initial = {content: new Date(2026, 1, 10, 12, 30).getTime(), content2: new Date(2026, 1, 20, 14, 45).getTime(),
            isNotEmpty: true, isNotEmpty2: true, hasEndDate: true, isNotTime: true};
        const dayjsModule = {exports: {}};
        new Function("module", "exports", source.dayjs)(dayjsModule, dayjsModule.exports);
        new Function(source.icons)();
        Object.assign(window, {siyuan: {languages: JSON.parse(source.languages)}});
        const modules: Record<string, any> = {dayjs: dayjsModule.exports,
            "./cell": {genCellValueByElement: () => ({date: initial}),
                updateCellsValue: (_protyle: unknown, _block: unknown, value: unknown) => updates.push(value)},
            "./view": {getFieldsByData: (): unknown[] => []}, "./lunarDate": {}, "../col": {getColId: () => "date"}};
        modules["../cell"] = modules["./cell"];
        for (const name of ["model", "yearInput", "field", "inline", "dateSubmit", "date", "datePanel"]) {
            const exports = modules["./" + name] = {};
            new Function("exports", "require", source[name])(exports, (path: string) => modules[path]);
            if (name === "model") { modules["../../../datePicker/model"] = exports; }
            if (name === "inline") { modules["../../../datePicker/inline"] = exports; }
            if (name === "date") { modules["../date"] = exports; }
        }
        const style = document.createElement("style");
        style.textContent = css + "body{margin:0}.av__panel>.b3-menu{left:8px;top:8px;min-width:200px;max-width:calc(100vw - 16px)}";
        document.head.append(style);
        document.documentElement.dataset.frontend = "browser-mobile";
        const panel = document.createElement("div");
        panel.className = "av__panel";
        document.body.append(panel);
        const cell = document.createElement("div");
        let close: () => void;
        const mount = (explicit = false, format: TAVDateFormat = "") => {
            panel.innerHTML = '<div class="b3-menu">' + modules["./date"].getDateHTML([cell], format) + "</div>";
            close = modules["./date"].bindDateEvent({menuElement: panel.querySelector(".b3-menu"), cellElements: [cell],
                data: {}, format, requireExplicitChange: explicit});
            return [...panel.querySelectorAll<HTMLInputElement>("[data-date-endpoint]"),
                panel.querySelector<HTMLInputElement>("[data-date-end]"), panel.querySelector<HTMLInputElement>("[data-date-include-time]")];
        };
        const status = () => panel.querySelector<HTMLElement>('[data-date-inline] [role="status"]:not(.ft__error)');
        let inputs = mount(true);
        equal(status().textContent, window.siyuan.languages.startDate, "Range identifies the active start date");
        equal(status().classList.contains("ft__primary"), false, "Range status does not look like a link");
        equal(panel.querySelectorAll(".date-picker__calendar").length, 1, "Range shares one calendar");
        equal(panel.querySelectorAll(".b3-dialog__container, .date-picker__fields, .date-picker__shortcuts").length, 0, "No extra surface, fields or clear");
        inputs[1].focus();
        equal(status().textContent, window.siyuan.languages.endDate, "Status follows the active end date");
        equal(updates.length, 0, "Focusing endpoint does not save batch prefill");
        close();
        equal(updates.length, 0, "Batch close without edits does not save");
        inputs = mount(true);
        inputs[1].focus();
        panel.querySelector<HTMLButtonElement>('button[data-date="2026-02-21"]').click();
        equal(updates.length, 0, "Calendar selection updates draft, not database transaction");
        close();
        equal(updates.length, 1, "Host close saves once");
        equal(updates[0].content, new Date(2026, 1, 10).getTime(), "Start is unchanged");
        equal(updates[0].content2, new Date(2026, 1, 21).getTime(), "Selected end is saved");
        close();
        equal(updates.length, 1, "Repeated close is idempotent");
        inputs = mount();
        inputs[3].click();
        equal(inputs[0].dataset.datePickerType, "datetime-local", "Include-time updates semantic type");
        equal(inputs[0].type, "text", "Include-time never restores a system picker");
        equal(modules["./inline"].getInlineDateValue(inputs[0]), "2026-02-10T12:30", "Time toggle restores cached time");
        const timeInputs = panel.querySelectorAll<HTMLInputElement>('[data-date-picker-part="time"]');
        equal(timeInputs[0].getAttribute("aria-label").includes(window.siyuan.languages.startDate), true, "Start time inherits the real endpoint label");
        equal(timeInputs[1].getAttribute("aria-label").includes(window.siyuan.languages.endDate), true, "End time inherits the real endpoint label");
        inputs[3].click();
        equal(inputs[0].value, "2026-02-10", "All-day toggle restores date only");
        inputs[2].click();
        equal(inputs[1].classList.contains("fn__none"), true, "End switch hides only its endpoint");
        equal(status(), null, "Single dates do not repeat the start label");
        equal(panel.querySelectorAll('[data-date-inline] .ft__error[role="status"]').length, 1, "Validation feedback remains available");
        inputs[2].click();
        equal(inputs[1].value, "2026-02-20", "Hidden endpoint value is preserved");
        inputs[0].value = "2026-02-31";
        inputs[0].dispatchEvent(new Event("input", {bubbles: true}));
        close();
        equal(updates.length, 1, "Invalid text cannot be saved on close");
        equal(inputs[0].value, "2026-02-31", "Closing does not turn invalid draft into empty");
        inputs = mount();
        const menu = panel.querySelector<HTMLElement>(".b3-menu");
        const clear = panel.querySelector<HTMLElement>('[data-type="clearDate"]');
        modules["./datePanel"].datePanel.actions.clearDate({options: {cellElements: [cell]},
            menuElement: menu, avPanelElement: panel, data: {}, fields: [{id: "date", date: {fillSpecificTime: true}}]},
        {target: clear, event: new Event("click")});
        equal(updates.length, 2, "Existing business clear writes once");
        equal(updates[1].isNotEmpty, false, "Business clear clears start");
        equal(updates[1].isNotEmpty2, false, "Business clear clears end");
        equal(updates[1].hasEndDate, false, "Business clear disables end");
        equal(updates[1].isNotTime, false, "Business clear retains column time default");
        document.body.append(panel);
        for (const fireChange of [false, true]) {
            for (const endpoint of [0, 1]) {
                inputs = mount();
                const before = updates.length;
                inputs[endpoint].value = "2026-02-30";
                inputs[endpoint].dispatchEvent(new Event("input", {bubbles: true}));
                if (fireChange) { inputs[endpoint].dispatchEvent(new Event("change", {bubbles: true})); }
                if (endpoint === 1) {
                    inputs[2].click();
                    equal(inputs[2].checked, true, "Invalid end remains visible for correction");
                }
                inputs[3].click();
                equal(inputs[3].checked, false, "Invalid start or end draft blocks include-time toggle");
                equal(inputs[endpoint].value, "2026-02-30", "Time toggle never sanitizes invalid text into empty");
                inputs[3].click();
                equal(inputs[endpoint].value, "2026-02-30", "Repeated time toggles preserve invalid text");
                close();
                equal(updates.length, before, "Invalid drafts cannot clear or normalize either stored endpoint on close");
            }
        }
        inputs = mount();
        inputs[3].click();
        const beforeSeconds = updates.length;
        inputs[0].value = "2026-02-10T12:30:99";
        inputs[0].dispatchEvent(new Event("input", {bubbles: true}));
        inputs[0].dispatchEvent(new Event("change", {bubbles: true}));
        inputs[3].click();
        equal(inputs[3].checked, true, "Invalid seconds cannot be truncated into a valid all-day date");
        equal(inputs[0].value, "2026-02-10T12:30:99", "Invalid seconds survive the rejected toggle");
        close();
        equal(updates.length, beforeSeconds, "Invalid seconds never change stored dates");
        inputs = mount();
        inputs[0].value = "2026-02-14";
        inputs[0].dispatchEvent(new Event("input", {bubbles: true}));
        inputs[3].click();
        equal(modules["./inline"].getInlineDateValue(inputs[0]), "2026-02-14T00:00", "Time toggle retains a valid draft before its change or blur event");
        inputs[3].click();
        equal(inputs[0].value, "2026-02-14", "A valid input-only draft survives a time round trip");
        close();
        equal(updates.at(-1).content, new Date(2026, 1, 14).getTime(), "Valid unblurred draft saves the edited date");
        initial.isNotTime = false;
        initial.content = new Date(2026, 1, 10, 12, 34, 56, 123).getTime();
        initial.content2 = new Date(2026, 1, 20, 14, 45, 28, 456).getTime();
        inputs = mount();
        close();
        equal(updates.at(-1).content, initial.content, "Ordinary unedited close preserves stored start seconds and milliseconds");
        equal(updates.at(-1).content2, initial.content2, "Ordinary unedited close preserves stored end precision independently");
        inputs = mount(true);
        const originalCount = updates.length;
        const originalTime = inputs[0].closest(".date-picker__split").querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
        originalTime.focus();
        originalTime.setSelectionRange(3, 5);
        originalTime.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        originalTime.value = "12:中文";
        originalTime.dispatchEvent(new InputEvent("input", {bubbles: true, data: "中文", isComposing: true, inputType: "insertCompositionText"}));
        originalTime.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true, data: "中文"}));
        equal(originalTime.value, "12:34", "Rejected composition restores the prior minute");
        close();
        equal(updates.length, originalCount, "Rejected composition does not submit a batch edit or discard hidden seconds");
        inputs = mount();
        panel.querySelector<HTMLButtonElement>('button[data-date="2026-02-11"]').click();
        close();
        equal(updates.at(-1).content, new Date(2026, 1, 11, 12, 34, 56, 123).getTime(), "Calendar date-only edit preserves invisible time precision");
        equal(updates.at(-1).content2, initial.content2, "Editing start does not change end precision");
        inputs = mount();
        const editedTime = inputs[0].closest(".date-picker__split").querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
        editedTime.value = "12:35"; editedTime.dispatchEvent(new Event("input", {bubbles: true}));
        editedTime.value = "12:34"; editedTime.dispatchEvent(new Event("input", {bubbles: true}));
        close();
        equal(updates.at(-1).content, new Date(2026, 1, 10, 12, 34).getTime(), "Explicit time edit retains minute precision even when reverted to the same minute");
        inputs = mount();
        const numericTime = inputs[1].closest(".date-picker__split").querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
        numericTime.value = "1445";
        numericTime.dispatchEvent(new Event("input", {bubbles: true}));
        close();
        equal(updates.at(-1).content2, new Date(2026, 1, 20, 14, 45).getTime(), "Numeric end time saves without blur and intentionally clears old seconds");
        equal(updates.at(-1).content, initial.content, "Numeric end time leaves start precision intact");
        inputs = mount();
        modules["./inline"].setInlineDateValue(inputs[0], "");
        inputs[0].dispatchEvent(new Event("input", {bubbles: true}));
        close();
        equal(updates.at(-1).isNotEmpty, false, "Clearing both parts never resurrects original precision");
        equal(updates.at(-1).content2, initial.content2, "Clearing start does not affect end precision");
        inputs = mount();
        const beforePartial = updates.length;
        inputs[0].closest(".date-picker__split").querySelector<HTMLInputElement>('[data-date-picker-part="time"]').value = "";
        close();
        equal(updates.length, beforePartial, "Half-filled time cannot restore the original timestamp or save empty");
        inputs = mount();
        inputs[1].focus();
        equal(panel.querySelector(".b3-menu").getBoundingClientRect().right <= innerWidth, true, "Date panel fits narrow viewport");
        equal(Array.from(panel.querySelectorAll("button[data-date]")).every(button => button.getBoundingClientRect().right <= innerWidth), true,
            "Calendar cells fit narrow viewport");
        for (const button of Array.from(panel.querySelectorAll<HTMLButtonElement>(".date-picker__navigation .block__icon"))) {
            equal(button.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}), true, "Date panel navigation is visible");
            const rect = button.querySelector("use").getBBox();
            equal(rect.width > 0 && rect.height > 0, true, "Date panel navigation paints real icons");
        }
        const fillDate = (input: HTMLInputElement, value: string, inputType = "insertText") => {
            input.value = value;
            input.dispatchEvent(new InputEvent("input", {bubbles: true, inputType}));
        };
        const selectedDate = () => panel.querySelector<HTMLButtonElement>('[aria-selected="true"] button[data-date]')?.dataset.date;

        initial.isNotTime = true;
        document.documentElement.dataset.frontend = "browser-desktop";
        inputs = mount(true);
        inputs[0].focus();
        fillDate(inputs[0], "2027/1/2");
        equal(selectedDate(), "2027-01-02", "Unpadded slash date immediately positions the calendar");
        equal(inputs[0].value, "2027/1/2", "Preview leaves the draft editable");
        fillDate(inputs[0], "2027/1/25");
        equal(selectedDate(), "2027-01-25", "Typing another day digit updates the selected date");
        inputs[1].focus();
        fillDate(inputs[1], "20271122", "insertFromPaste");
        equal(selectedDate(), "2027-11-22", "Compact end date immediately positions the shared calendar");
        close();
        equal(updates.at(-1).content, new Date(2027, 0, 25).getTime(), "Slash start date is saved");
        equal(updates.at(-1).content2, new Date(2027, 10, 22).getTime(), "Compact end date is saved without blur");

        inputs = mount(true);
        inputs[0].focus();
        for (const draft of ["2028-2-9", "2028.2.9"]) {
            fillDate(inputs[0], draft);
            equal(selectedDate(), "2028-02-09", "Unpadded Gregorian input positions the calendar");
        }
        fillDate(inputs[0], "2028-02-29");
        const press = (key: string) => inputs[0].dispatchEvent(/^\d$/.test(key) ?
            new InputEvent("beforeinput", {data: key, inputType: "insertText", bubbles: true, cancelable: true}) :
            new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
        inputs[0].setSelectionRange(1, 1);
        press("ArrowUp");
        equal(inputs[0].value, "2029-02-28", "Year steppers clamp the day to February");
        equal(inputs[0].selectionEnd, 4, "The stepped year is selected");
        for (const digit of "1998") { press(digit); }
        equal(inputs[0].selectionStart, 5, "Four year digits advance to the month");
        press("1");
        equal(inputs[0].selectionStart, 5, "The first month digit stays selected while waiting for the second digit");
        equal(inputs[0].selectionEnd, 7, "The partial month keeps the full segment width");
        press("2");
        equal(inputs[0].selectionStart, 8, "Two month digits advance to the day");
        press("ArrowLeft");
        press("7");
        equal(inputs[0].selectionStart, 8, "An unambiguous month advances after one digit");
        press("0");
        press("9");
        equal(selectedDate(), "1998-07-09", "Segment edits update the shared calendar");
        close();
        equal(updates.at(-1).content, new Date(1998, 6, 9).getTime(), "Segment edits commit a historic date");

        for (const format of ["full", "year-month-day"] as const) {
            inputs = mount(true, format);
            inputs[0].focus();
            fillDate(inputs[0], format === "full" ? "2026-02-16" : "2026/02/16");
            inputs[0].setSelectionRange(9, 9);
            inputs[0].click();
            press("2");
            equal(selectedDate(), "2026-02-02", "Clicking the day replaces its old digits on the first keystroke");
            press("5");
            equal(selectedDate(), "2026-02-25", "The second digit completes the new day");
            close();
            equal(updates.at(-1).content, new Date(2026, 1, 25).getTime(), "The database saves the replacement day");
        }

        inputs = mount(true);
        inputs[0].focus();
        inputs[0].dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        fillDate(inputs[0], "2028年2月29日", "insertCompositionText");
        equal(selectedDate(), "2026-02-10", "Calendar waits for composition to finish");
        inputs[0].dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
        equal(selectedDate(), "2028-02-29", "Chinese leap date positions the calendar after composition");
        inputs[0].dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
        equal(updates.at(-1).content, new Date(2028, 1, 29).getTime(), "Enter saves Chinese date input");

        inputs = mount(true);
        inputs[0].focus();
        const beforeInvalidDate = updates.length;
        for (const value of ["2027.2.29", "2027-2-29", "2027-2.28", "2027/02/29", "2027年13月1日", "2027112", "202711220"]) {
            fillDate(inputs[0], value);
            equal(inputs[0].getAttribute("aria-invalid"), "true", "Invalid date remains invalid");
            equal(selectedDate(), undefined, "Invalid date does not select a day");
        }
        close();
        equal(updates.length, beforeInvalidDate, "Invalid draft cannot replace existing dates");
        equal(inputs[0].value, "202711220", "Invalid draft is preserved");

        initial.isNotTime = false;
        inputs = mount(true);
        inputs[0].focus();
        fillDate(inputs[0], "2028/02/29", "insertFromPaste");
        equal(selectedDate(), "2028-02-29", "Pasted padded date positions the calendar in time mode");
        close();
        equal(updates.at(-1).content, new Date(2028, 1, 29, 12, 34, 56, 123).getTime(), "Replacing only the date preserves time precision");
        equal(updates.at(-1).content2, initial.content2, "Changing the start date preserves the end timestamp");

        inputs = mount(true);
        inputs[1].focus();
        fillDate(inputs[1], "20271122 14:45", "insertFromPaste");
        equal(inputs[1].value, "2027-11-22", "Pasting a date and time splits the date into its own field");
        equal(selectedDate(), "2027-11-22", "Pasted date and time positions the end calendar");
        close();
        equal(updates.at(-1).content2, new Date(2027, 10, 22, 14, 45).getTime(), "Explicitly pasted time replaces stored precision");

        inputs = mount(true, "day-month-year");
        const pasteTimestamp = (target: HTMLInputElement, text: string) => {
            target.focus();
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", text);
            const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData});
            target.dispatchEvent(event);
            equal(event.defaultPrevented, true, "A complete time or timestamp prevents insertion into a single segment");
        };
        const times = panel.querySelectorAll<HTMLInputElement>('[data-date-picker-part="time"]');
        times[0].focus();
        times[0].setSelectionRange(0, 2);
        const startDate = inputs[0].value;
        pasteTimestamp(times[0], "20:59:24");
        equal(times[0].value, "20:59", "Time-only paste replaces the selected hour and old minute");
        equal(inputs[0].value, startDate, "Time-only paste leaves the formatted date unchanged");
        pasteTimestamp(times[1], " 2026-12-15 10:16:40 ");
        equal(inputs[1].value, "15/12/2026", "The pasted end date uses the column format");
        equal(times[1].value, "10:16", "The pasted end time uses minute precision");
        equal(selectedDate(), "2026-12-15", "The calendar follows a paste into the time field");
        pasteTimestamp(inputs[0], "03/04/2026 1:05 PM");
        equal(selectedDate(), "2026-04-03", "The configured day-first order resolves ambiguous dates");
        equal(times[0].value, "13:05", "The time field converts PM to a 24-hour value");
        pasteTimestamp(times[0], "2026年2月29日 10:16");
        equal(selectedDate(), "2026-04-03", "An invalid leap day keeps the selected day");
        pasteTimestamp(inputs[0], "2026-12-14T12:34:45");
        equal(selectedDate(), "2026-12-14", "The calendar follows a paste into the date field");
        times[1].focus();
        times[1].setSelectionRange(3, 5);
        pasteTimestamp(times[1], "20:59:24");
        pasteTimestamp(times[1], "20:59:60");
        pasteTimestamp(inputs[0], "2026-12-15 10:16:99");
        close();
        equal(updates.at(-1).content, new Date(2026, 11, 14, 12, 34).getTime(), "Pasting the same minute clears old hidden seconds");
        equal(updates.at(-1).content2, new Date(2026, 11, 15, 20, 59).getTime(), "Time-only paste saves the end time independently");

        for (const isNotTime of [true, false]) {
            Object.assign(initial, {isNotTime, hasEndDate: false, isNotEmpty2: true, content2: 0});
            inputs = mount(true);
            equal(status(), null, "Single dates open without a duplicate label with or without time");
            equal(inputs[1].value, "", "An incorrectly marked empty endpoint stays empty");
            fillDate(inputs[0], "2025.8.6");
            inputs[2].click();
            equal(status().textContent, window.siyuan.languages.startDate, "Enabling the range restores the active date hint");
            equal(inputs[1].value, "2025-08-06", "A new end follows the live start draft");
            close();
            const range = updates.at(-1);
            equal(range.content, range.content2, "Default range preserves the start timestamp including time precision");
        }
        Object.assign(initial, {isNotTime: true, hasEndDate: true});
        inputs = mount(true);
        equal(inputs[1].value, inputs[0].value, "An enabled legacy range with an empty end inherits the start");
        close();
        Object.assign(initial, {isNotTime: false, hasEndDate: true, isNotEmpty2: true, content2: new Date(2026, 1, 20, 14, 45).getTime()});
        document.documentElement.dataset.frontend = "browser-mobile";

        const savedInitial = {...initial};
        Object.assign(initial, {isNotTime: true, content: new Date(2028, 3, 3, 12, 30, 12, 345).getTime(),
            content2: new Date(2028, 4, 21, 14, 45, 27, 678).getTime()});
        for (const [format, pattern, start, end, selected, pasted] of [
            ["day-month-year", "DD/MM/YYYY", "03/04/2028", "21/05/2028", "03", "29/02/2028"],
            ["month-day-year", "MM/DD/YYYY", "04/03/2028", "05/21/2028", "04", "02/29/2028"],
            ["year-month-day", "YYYY/MM/DD", "2028/04/03", "2028/05/21", "2028", "2028/02/29"],
            ["full", "YYYY-MM-DD", "2028-04-03", "2028-05-21", "2028", "2028-02-29"],
        ] as const) {
            inputs = mount(true, format);
            const [from, to, , includeTime] = inputs;
            from.select(); from.focus();
            equal(from.placeholder, pattern, "Placeholder matches the editable format");
            equal(from.value, start, "Start uses column format");
            equal(to.value, end, "End uses column format");
            equal(from.value.slice(from.selectionStart, from.selectionEnd), selected, "Opening selects the first displayed segment");
            equal(selectedDate(), "2028-04-03", "Ambiguous month and day retain their meaning");
            includeTime.click();
            equal(from.value, start, "Time toggle preserves the date display");
            equal(modules["./inline"].getInlineDateValue(from), "2028-04-03T12:30", "Date and time have a standard value");
            to.focus();
            fillDate(to, pasted, "insertFromPaste");
            equal(selectedDate(), "2028-02-29", "Pasting the configured order moves the shared calendar");
            panel.querySelector<HTMLButtonElement>('button[data-date="2028-02-28"]').click();
            equal(to.value, pasted.replace("29", "28"), "Picking a day updates the formatted end only");
            includeTime.click();
            equal(from.value, start, "Returning to all-day preserves the start");
            equal(to.value, pasted.replace("29", "28"), "Returning to all-day preserves the end");
            includeTime.click();
            close();
            equal(updates.at(-1).content, initial.content, "The unchanged start preserves milliseconds");
            equal(updates.at(-1).content2, new Date(2028, 1, 28, 14, 45, 27, 678).getTime(), "Only the end day changes");
        }
        inputs = mount(true, "day-month-year");
        inputs[0].focus();
        fillDate(inputs[0], "31/12/2028");
        const step = (key: string) => inputs[0].dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
        inputs[0].setSelectionRange(0, 2);
        step("ArrowUp");
        equal(inputs[0].value, "01/01/2029", "Day step crosses the year");
        step("ArrowRight"); step("ArrowUp");
        equal(inputs[0].value, "01/02/2029", "Second segment steps months");
        step("Tab"); step("ArrowDown");
        equal(inputs[0].value, "01/02/2028", "Last segment steps years");
        fillDate(inputs[0], "2028-02-29", "insertFromPaste");
        equal(inputs[0].value, "29/02/2028", "ISO paste adopts the column format");
        fillDate(inputs[0], "20271122", "insertFromPaste");
        equal(inputs[0].value, "22/11/2027", "Compact ISO paste stays year first");
        const beforeInvalid = updates.length;
        fillDate(inputs[0], "02/29/2028", "insertFromPaste");
        equal(inputs[0].getAttribute("aria-invalid"), "true", "A wrong-order date is not guessed");
        fillDate(inputs[0], "29/02/2027");
        close();
        equal(updates.length, beforeInvalid, "An invalid leap day cannot overwrite a range");
        equal(inputs[0].value, "29/02/2027", "Invalid display text survives close");
        Object.assign(initial, savedInitial);

        let confirmations = 0;
        const onClose = (event: Event) => {
            if ((event as CustomEvent).detail === "close") {
                confirmations++;
                close();
            }
        };
        panel.addEventListener("click", onClose);
        const dayButton = (date: string) => panel.querySelector<HTMLButtonElement>('button[data-date="' + date + '"]');
        const clickDay = (date: string, detail: number) => dayButton(date).dispatchEvent(new MouseEvent("click", {bubbles: true, detail}));
        const beforeConfirm = updates.length;
        inputs = mount(true, "day-month-year");
        clickDay("2026-01-31", 1);
        equal(inputs[0].value, "31/01/2026", "An adjacent day selects the draft in column format");
        equal(updates.length, beforeConfirm, "One click leaves the editor open");
        clickDay("2026-01-31", 2);
        equal(confirmations, 1, "Double-click closes the containing panel");
        equal(updates.length, beforeConfirm + 1, "Confirmation and the subsequent host close submit once");
        equal(updates.at(-1).content, new Date(2026, 0, 31, 12, 34, 56, 123).getTime(), "Double-click preserves the start time");
        equal(updates.at(-1).content2, initial.content2, "Double-click leaves the end unchanged");

        inputs = mount(true);
        inputs[1].focus();
        dayButton("2026-02-20").focus();
        const dayKey = (key: string, options: KeyboardEventInit = {}) =>
            document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...options}));
        dayKey("ArrowRight");
        dayKey("Enter", {repeat: true});
        dayKey("Enter", {isComposing: true});
        equal(confirmations, 1, "Repeated and composing Enter do not confirm");
        dayKey("Enter");
        equal(confirmations, 2, "Enter on the focused day closes the panel");
        equal(updates.length, beforeConfirm + 2, "Keyboard confirmation submits once");
        equal(updates.at(-1).content, initial.content, "Keyboard confirmation leaves the start unchanged");
        equal(updates.at(-1).content2, new Date(2026, 1, 21, 14, 45).getTime(), "Enter commits the focused end day");

        inputs = mount();
        fillDate(inputs[1], "2026-02-31");
        inputs[0].focus();
        clickDay("2026-02-12", 1);
        clickDay("2026-02-12", 2);
        equal(confirmations, 2, "An invalid end prevents closing from the start calendar");
        equal(updates.length, beforeConfirm + 2, "Confirmation validates both endpoints before saving");
        close();
        Object.assign(initial, {content: new Date(2026, 11, 18, 23, 15).getTime(), hasEndDate: false});
        inputs = mount(true);
        const midnight = panel.querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
        midnight.focus();
        const typeTime = (digit: string) => midnight.dispatchEvent(new InputEvent("beforeinput",
            {data: digit, inputType: "insertText", bubbles: true, cancelable: true}));
        typeTime("0");
        equal(midnight.value, "00:15", "A single zero displays midnight and retains the minute");
        equal(midnight.selectionStart, 0, "The hour still accepts a second digit");
        midnight.setSelectionRange(4, 4);
        midnight.click();
        typeTime("1");
        typeTime("8");
        equal(midnight.value, "00:18", "Replacing minutes retains the displayed hour");
        dayKey("Enter");
        equal(confirmations, 3, "Enter from the minute segment closes the panel");
        equal(updates.length, beforeConfirm + 3, "Enter saves the edited time once");
        equal(updates.at(-1).content, new Date(2026, 11, 18, 0, 18).getTime(), "Saved time matches the display");
        for (const [digits, expected] of [["225", "22:05"], ["22:5", "22:05"], ["2205", "22:05"], ["055", "05:05"],
            ["5", "05:15"], ["226", "22:06"], ["2260", "22:60"]]) {
            mount(true);
            const time = panel.querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
            time.focus();
            time.setSelectionRange(0, 2);
            for (const data of digits) {
                time.dispatchEvent(new InputEvent("beforeinput", {data, inputType: "insertText", bubbles: true, cancelable: true}));
            }
            equal(time.value, expected, "Segment display after typing " + digits);
            const count = updates.length;
            dayKey("Enter");
            if (digits === "2260") {
                equal(updates.length, count, "An invalid minute cannot commit its first digit");
                close();
                continue;
            }
            equal(updates.length, count + 1, "Enter confirms the displayed time once for " + digits);
            equal(updates.at(-1).content, new Date("2026-12-18T" + expected).getTime(), "Saved time matches " + expected);
        }
        inputs = mount(true);
        inputs[0].focus();
        inputs[0].setSelectionRange(5, 7);
        press("5");
        press("5");
        dayKey("Enter");
        equal(updates.at(-1).content, new Date(2026, 4, 5, 23, 15).getTime(), "Enter accepts a single digit for month and day");
        inputs = mount(true);
        inputs[0].focus();
        inputs[0].setSelectionRange(8, 10);
        press("5");
        const confirm = panel.querySelector<HTMLButtonElement>("[data-date-confirm]");
        const count = updates.length;
        confirm.click();
        equal(updates.length, count + 1, "The confirm button saves a one-digit day exactly once");
        equal(updates.at(-1).content, new Date(2026, 11, 5, 23, 15).getTime(), "The button preserves the time");
        for (const [digits, start, expected] of [["225", 0, "02:25"], ["1:05", 0, "01:05"], ["60", 3, "23:60"]] as const) {
            mount(true);
            const time = panel.querySelector<HTMLInputElement>('[data-date-picker-part="time"]');
            time.focus();
            time.setSelectionRange(start, 5);
            for (const data of digits) {
                time.dispatchEvent(new InputEvent("beforeinput", {data, inputType: "insertText", bubbles: true, cancelable: true}));
            }
            const before = updates.length;
            equal(time.value, expected, "Time matches its intended value before confirmation");
            time.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", keyCode: 229, bubbles: true}));
            equal(updates.length, before, "IME processing never forwards Enter as confirmation");
            panel.querySelector<HTMLButtonElement>("[data-date-confirm]").click();
            close();
            equal(updates.length, before + Number(start === 0), "Only valid times are saved once");
            if (start === 0) {
                equal(updates.at(-1).content, new Date("2026-12-18T" + expected).getTime(), "Button confirms visible time");
            }
        }
        initial.isNotTime = true;
        for (const date of ["0004-02-29", "0013-12-22", "0099-12-31"]) {
            inputs = mount(true);
            fillDate(inputs[0], date);
            close();
            equal(updates.at(-1).content, new Date(date + "T00:00").getTime(), "Early years preserve the month and day");
        }
        Object.assign(initial, savedInitial);
        panel.removeEventListener("click", onClose);

        Object.assign(window, {nativeDatePanel: {panel, updates, mount, close: () => close()}});
        return "date panel inline cases passed";
    }, sources, readFileSync("appearance/themes/daylight/theme.css", "utf8") + compile("src/assets/scss/base.scss").css, {width: 320, height: 740,
        interact: async win => {
            const run = (code: string) => win.webContents.executeJavaScript(`${code}; void 0`);
            const check = async (code: string, message: string) => {
                if (!await win.webContents.executeJavaScript(code)) { throw new Error(message); }
            };
            await run("window.nativeDate = nativeDatePanel.mount()[0]; nativeDate.focus(); nativeDate.setSelectionRange(0, 4)");
            for (const text of "1984") {
                await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: text, text});
                await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: text});
            }
            await check('nativeDate.value === "1984-02-10" && nativeDate.selectionStart === 5 && nativeDate.selectionEnd === 7',
                "Trusted number keys replace the year exactly once and advance to the month");
            await run("nativeDatePanel.close()");
            for (const date of ["2027/1/2", "2027.1.2", "2027年1月2日", "2027-1-2"]) {
                await run("window.nativeDate = nativeDatePanel.mount()[0]; nativeDate.focus()");
                await run(date.includes(".") ? "nativeDate.setSelectionRange(0, 4)" : "nativeDate.select()");
                for (const text of date) {
                    if (text === "年") {
                        await win.webContents.debugger.sendCommand("Input.imeSetComposition", {text, selectionStart: 1, selectionEnd: 1});
                    }
                    await win.webContents.debugger.sendCommand("Input.insertText", {text});
                }
                await check('nativeDatePanel.panel.querySelector(\'[aria-selected="true"] button[data-date="2027-01-02"]\')',
                    "Typing a supported date positions the calendar: " + date);
                await run("nativeDatePanel.close()");
            }
            for (const [format, text] of [["day-month-year", "29/02/2028"], ["month-day-year", "02/29/2028"], ["year-month-day", "2028/02/29"]]) {
                await run(`window.nativeDate = nativeDatePanel.mount(true, "${format}")[0]; nativeDate.select(); nativeDate.focus()`);
                const original = await win.webContents.executeJavaScript("Number(nativeDate.dataset.originalTimestamp)");
                const assert = require("node:assert/strict");
                assert.equal(original, new Date(2026, 1, 10, 12, 34, 56, 123).getTime(), "The native test starts with the stored time");
                const expected = new Date(original);
                expected.setFullYear(2028, 1, 29);
                for (const digit of text) {
                    await win.webContents.debugger.sendCommand("Input.insertText", {text: digit});
                }
                await check(`nativeDate.value === "${text}" && document.activeElement.dataset.datePickerPart === "time"`,
                    "Typing " + text + " advances through the displayed segments into time");
                await run("nativeDatePanel.close()");
                const saved = await win.webContents.executeJavaScript("nativeDatePanel.updates.at(-1).content");
                assert.equal(saved, expected.getTime(), "Native input saves the leap day and preserves the original time down to milliseconds");
            }
            const typeDigit = async (key: string, includeKeyEvents: boolean) => {
                // 在发送按键前开始监听，等待当前输入框处理相应的数字。
                await run(`window.nativeInput = new Promise(resolve => {
                    const onInput = event => {
                        if (event.target !== nativeTime) return;
                        clearTimeout(timer);
                        document.removeEventListener("input", onInput, true);
                        resolve(true);
                    };
                    const timer = setTimeout(() => {
                        document.removeEventListener("input", onInput, true);
                        resolve(false);
                    }, 2000);
                    document.addEventListener("input", onInput, true);
                })`);
                if (includeKeyEvents) win.webContents.sendInputEvent({type: "keyDown", keyCode: key});
                win.webContents.sendInputEvent({type: "char", keyCode: key});
                if (includeKeyEvents) win.webContents.sendInputEvent({type: "keyUp", keyCode: key});
                await check("nativeInput", `No input event for digit ${key}`);
            };
            for (const endpoint of [0, 1]) {
                for (const [digits, drafts] of [["1234", ["01:mm", "12:mm", "01:23", "12:34"]], ["2912", ["02:mm", "29:mm", "02:91", "29:12"]]] as const) {
                    await run(`nativeDatePanel.mount(); window.nativeTime = nativeDatePanel.panel.querySelectorAll('[data-date-picker-part="time"]')[${endpoint}]; nativeTime.focus(); nativeTime.select();`);
                    for (const [index, key] of [...digits].entries()) {
                        await typeDigit(key, true);
                        await check(`nativeTime.value === ${JSON.stringify(drafts[index])}`, "Real range host shows each time segment on either endpoint");
                    }
                    await run("window.nativeBefore = nativeDatePanel.updates.length");
                    if (digits === "2912") {
                        await run("nativeDatePanel.panel.querySelector('button[data-date=\"2026-02-12\"]').click()");
                        await check('nativeTime.value === "29:12"', "Calendar preserves invalid time draft");
                        await run("nativeDatePanel.close()");
                        await check("nativeDatePanel.updates.length === nativeBefore", "Invalid time and date selection do not save");
                    } else {
                        await run("nativeTime.setSelectionRange(1, 2)");
                        await typeDigit("0", false);
                        await check('nativeTime.value === "10:34" && nativeTime.selectionStart === 2', "Partial selection preserves ordinary text replacement");
                        await run("nativeDatePanel.close()");
                        await check("nativeDatePanel.updates.length === nativeBefore + 1", "Valid native digits save once without blur");
                    }
                }
            }
            for (const endpoint of [0, 1]) {
                for (const minutesOnly of [true, false]) {
                    await run(`nativeDatePanel.mount(true);
                        window.nativeBefore = nativeDatePanel.updates.length;
                        window.nativeTime = nativeDatePanel.panel.querySelectorAll('[data-date-picker-part="time"]')[${endpoint}];
                        nativeTime.focus();
                        nativeTime.value = "22:43";
                        nativeTime.setSelectionRange(${minutesOnly ? "3, 5" : "0, 2"});`);
                    for (const key of minutesOnly ? "5" : "225") { await typeDigit(key, true); }
                    await check('nativeTime.value === "22:05" && nativeTime.validity.valid', "A single minute digit is valid before Enter");
                    await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", key: "Enter", windowsVirtualKeyCode: 13});
                    await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13});
                    await check(`nativeDatePanel.updates.length === nativeBefore + 1 &&
                        nativeDatePanel.updates.at(-1).${endpoint ? "content2" : "content"} === new Date(2026, 1, ${endpoint ? 20 : 10}, 22, 5).getTime()`,
                    "Enter stores 22:05 on the edited endpoint");
                    await run("nativeDatePanel.close()");
                }
            }
            for (const [zone, date, time] of [["America/New_York", "2027-03-14", "02:30"], ["Asia/Shanghai", "1970-01-01", "08:00"]]) {
                await win.webContents.debugger.sendCommand("Emulation.setTimezoneOverride", {timezoneId: zone});
                await run(`window.nativeBefore = nativeDatePanel.updates.length;
                    window.nativeDate = nativeDatePanel.mount(true)[0];
                    window.nativeTime = nativeDatePanel.panel.querySelector('[data-date-picker-part="time"]');
                    nativeDate.value = "${date}"; nativeTime.value = "${time}";
                    nativeTime.dispatchEvent(new Event("input", {bubbles:true}));
                    nativeDatePanel.panel.querySelector("[data-date-confirm]").click();`);
                await check("!nativeDate.validity.valid && nativeDatePanel.updates.length === nativeBefore",
                    "Unrepresentable local time must neither shift nor clear the stored value");
                await run(`nativeTime.value = "09:30";
                    nativeTime.dispatchEvent(new Event("input", {bubbles:true}));
                    nativeDatePanel.panel.querySelector("[data-date-confirm]").click();
                    nativeDatePanel.close();`);
                await check(`nativeDatePanel.updates.length === nativeBefore + 1 &&
                    nativeDatePanel.updates.at(-1).content === new Date("${date}T09:30").getTime()`, "Corrected time saves once");
            }
            await win.webContents.debugger.sendCommand("Emulation.setTimezoneOverride", {timezoneId: ""});
            await run("nativeDatePanel.mount()");
            await win.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
            const image = await win.webContents.capturePage();
            // 交互回调在临时目录的 Electron 脚本中执行。
            require("node:fs").writeFileSync(require("node:path").join(__dirname, "date-panel-inline-320.png"), image.toPNG());
            return "date panel inline cases passed";
        }});
    assert.match(result, /date panel inline cases passed/);
});
