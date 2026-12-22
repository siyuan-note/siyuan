import * as assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {ScriptTarget} from "../../../testSupport/typescript.mjs";
import {loadModule} from "../../../testSupport/loadModule";
import * as escape from "../../../util/escape";
import * as capabilities from "./capabilities";
import * as cellValue from "./cellValue";
import * as dateFormat from "./dateFormat";
import {DOMFixture} from "./testDOM";

const mountDate = (requireExplicitChange = false) => {
    const inputs = Array.from({length: 5}, (_, index) => {
        const listeners = new Map<string, Array<(event: unknown) => void>>();
        const classes = new Set<string>();
        return {
            type: index < 2 ? "date" : index === 4 ? "button" : "checkbox", value: index === 0 ? "2026-02-28" : "",
            closest: (): null => null,
            get validity() { return {valid}; },
            reportValidity() { return valid; },
            checked: false, dataset: {value: index === 0 ? "2026-02-28 14:25" : ""},
            classList: {add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name)},
            setAttribute(name: string, value: string) { this[name] = value; },
            addEventListener(type: string, listener: (event: unknown) => void) {
                listeners.set(type, [...(listeners.get(type) || []), listener]);
            },
            fire(type: string, properties: Record<string, unknown> = {}) {
                const event = {key: "", stopPropagation() {}, preventDefault() {}, ...properties};
                listeners.get(type)?.forEach(listener => listener(event));
            },
            listeners,
        };
    });
    const updates: IAVCellDateValue[] = [];
    const pickers: {input: typeof inputs[number]; select: () => void}[] = [];
    let valid = true;
    let pickerActive = false;
    const exports = loadModule<typeof import("./date")>(join(__dirname, "date.ts"), {
        Date,
        CustomEvent: class {},
        require: (name: string) => ({
            "dayjs": require("dayjs"),
            "./dateSubmit": {shouldSubmitDateEdit: (dirty: boolean, explicit: boolean) => dirty || !explicit},
            "./cell": {updateCellsValue: (_protyle: unknown, _block: unknown, value: IAVCellDateValue) => updates.push(value)},
            "./view": {getFieldsByData: (): IAVColumn[] => []},
            "../../../datePicker/inline": {validateInlineDateInput: () => valid,
                getInlineDateValue: (input: typeof inputs[number]) => input.value.replace(" ", "T"),
                setInlineDateValue: (input: typeof inputs[number], value: string) => { input.value = value.replace("T", " "); },
                getInlineDateType: (input: typeof inputs[number]) => (input.dataset as Record<string, string>).datePickerType || input.type, bindInlineDatePicker: (_host: unknown, bound: typeof inputs,
                options: {onChange: (input: typeof inputs[number], state: {valid: boolean; kind: string}) => void}) => {
                bound.forEach(input => {
                    input.addEventListener("focus", () => { pickerActive = true; });
                    pickers.push({input, select: () => options.onChange(input, {valid: true, kind: "select"})});
                });
                return {activate() {}, validate: () => valid, isActive: () => pickerActive, update() {}, destroy() {}};
            }},
        })[name] || {},
    }, ScriptTarget.ES2020);
    const menuElement = {
        closest: () => ({dispatchEvent: () => close()}),
        querySelectorAll: (selector: string) => selector === "[data-date-endpoint]" ? inputs.slice(0, 2) : [],
        querySelector: (selector: string) => ({"[data-date-end]": inputs[2], "[data-date-include-time]": inputs[3],
            "[data-date-inline]": {}, "[data-date-confirm]": inputs[4]})[selector],
    };
    const close = exports.bindDateEvent({menuElement, requireExplicitChange} as unknown as Parameters<typeof exports.bindDateEvent>[0]);
    return {inputs, updates, pickers, close, setValid: (value: boolean) => { valid = value; }};
};

test("date inputs stop the host from handling editor keys while allowing Escape to close the panel", () => {
    const {inputs, pickers} = mountDate();
    assert.deepEqual(pickers.map(picker => picker.input), inputs.slice(0, 2));
    for (const input of inputs.slice(0, 2)) {
        for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape"]) {
            let stopped = false;
            let prevented = false;
            input.fire("keydown", {key, stopPropagation() { stopped = true; }, preventDefault() { prevented = true; }});
            assert.equal(stopped, key !== "Escape");
            assert.equal(prevented, false);
        }
    }
});

test("ordinary date close saves the prefill once, including Enter followed by outer close", () => {
    const ordinary = mountDate();
    ordinary.close();
    ordinary.close();
    assert.equal(ordinary.updates.length, 1);
    assert.equal(ordinary.updates[0].content, new Date("2026-02-28T00:00:00").getTime());
    const enter = mountDate();
    enter.inputs[0].fire("keydown", {key: "Enter"});
    enter.close();
    assert.equal(enter.updates.length, 1);
});

test("focusing either inline endpoint without editing does not accept the batch prefill", () => {
    for (const index of [0, 1]) {
        const cancelled = mountDate(true);
        cancelled.inputs[index].fire("focus");
        cancelled.close();
        assert.equal(cancelled.updates.length, 0, "endpoint focus without an edit cannot overwrite the batch");
    }
    const ordinary = mountDate();
    ordinary.inputs[0].fire("focus");
    ordinary.close();
    assert.equal(ordinary.updates.length, 1, "ordinary date close retains its default prefill behavior");
});

test("selecting the unchanged inline calendar day explicitly accepts a batch date", () => {
    const accepted = mountDate(true);
    const initialValue = accepted.inputs[0].value;
    accepted.inputs[0].fire("focus");
    assert.equal(accepted.updates.length, 0);
    accepted.pickers[0].select();
    assert.equal(accepted.inputs[0].value, initialValue);
    accepted.close();
    assert.equal(accepted.updates.length, 1);
    assert.equal(accepted.updates[0].content, new Date("2026-02-28T00:00:00").getTime());
});

test("explicit confirmation accepts a batch prefill once and rejects an invalid draft", () => {
    const editor = mountDate(true);
    editor.setValid(false);
    editor.inputs[4].fire("click");
    assert.equal(editor.updates.length, 0);
    editor.setValid(true);
    editor.inputs[4].fire("click");
    editor.close();
    assert.equal(editor.updates.length, 1);
});

test("batch dates still accept native input, change, or Enter without pointer activation", () => {
    for (const event of ["input", "change", "keydown"]) {
        const edited = mountDate(true);
        edited.inputs[0].fire(event, {key: "Enter"});
        edited.close();
        assert.equal(edited.updates.length, 1);
    }
});

test("invalid text drafts are rejected while delete and explicit calendar clear save empty values", () => {
    const invalid = mountDate();
    invalid.inputs[0].value = "2026-02-31";
    invalid.inputs[0].fire("input");
    invalid.setValid(false);
    invalid.inputs[0].fire("keydown", {key: "Enter"});
    invalid.close();
    assert.equal(invalid.updates.length, 0);
    assert.equal(invalid.inputs[0].value, "2026-02-31");
    const deleted = mountDate();
    deleted.inputs[0].value = "";
    deleted.inputs[0].fire("input");
    deleted.close();
    assert.equal(deleted.updates[0].isNotEmpty, false);
    const cleared = mountDate();
    cleared.inputs[0].value = "";
    cleared.pickers[0].select();
    cleared.close();
    assert.equal(cleared.updates[0].isNotEmpty, false);
});

test("time and end switches preserve their cached values through repeated toggles", () => {
    const editor = mountDate();
    editor.inputs[3].checked = true;
    editor.inputs[3].fire("change");
    assert.equal((editor.inputs[0].dataset as Record<string, string>).datePickerType, "datetime-local");
    assert.equal(editor.inputs[0].value, "2026-02-28 14:25");
    editor.inputs[3].checked = false;
    editor.inputs[3].fire("change");
    assert.equal((editor.inputs[0].dataset as Record<string, string>).datePickerType, "date");
    assert.equal(editor.inputs[0].value, "2026-02-28");
    editor.inputs[3].checked = true;
    editor.inputs[3].fire("change");
    assert.equal(editor.inputs[0].value, "2026-02-28 14:25");
    editor.inputs[1].value = "2026-03-01 15:45";
    editor.inputs[1].fire("change");
    editor.inputs[2].checked = false;
    editor.inputs[2].fire("change");
    editor.inputs[2].checked = true;
    editor.inputs[2].fire("change");
    assert.equal(editor.inputs[1].value, "2026-03-01 15:45");
    editor.close();
    assert.equal(editor.updates[0].content2, new Date("2026-03-01T15:45:00").getTime());
    assert.equal(editor.updates[0].hasEndDate, true);
});

test("date panels pass the batch explicit-change option to Gregorian and lunar editors", () => {
    const received: Parameters<typeof import("./date").bindDateEvent>[0][] = [];
    const methods = loadModule<typeof import("./panels/date")>(join(__dirname, "panels/date.ts"), {
        require: (name: string) => ({
            "../date": {bindDateEvent: (options: Parameters<typeof import("./date").bindDateEvent>[0]) => received.push(options)},
            "../col": {getColId: () => "date"},
            "../datePosition": {bindDatePanelPosition: () => () => {}},
        })[name] || {},
    });
    for (const format of ["", "lunar"]) {
        methods.datePanel.bind({options: {cellElements: [{}], requireExplicitChange: true},
            data: {}, fields: [{id: "date", dateFormat: format}]} as unknown as
            Parameters<typeof methods.datePanel.bind>[0]);
        assert.equal(received.at(-1).requireExplicitChange, true);
        assert.equal(received.at(-1).format, format);
    }
});

test("date cell routing forwards explicit batch intent without changing ordinary date routing", () => {
    const received: {requireExplicitChange?: boolean; type: string}[] = [];
    const block = {getAttribute: () => "gallery"};
    const cell = {dataset: {}, getBoundingClientRect: () => ({}), querySelector: (): null => null, matches: () => false};
    const methods = loadModule<typeof import("./cell")>(join(__dirname, "cell.ts"), {
        document: {querySelector: (): null => null}, getComputedStyle: () => ({}),
        require: (name: string) => ({
            "./host": {getAVHost: () => block},
            "./cellValue": {getStoredCellValueByElement: cellValue.getStoredCellValueByElement},
            "./capabilities": {isAVRichTextType: () => false, isAVSelectType: () => false},
            "./viewType": {isTableLikeView: () => false},
            "../../util/hasClosest": {hasClosestByClassName: (): null => null},
            "../../../mobile/util/keyboardToolbar": {activeBlur() {}},
            "./openMenuPanel": {openMenuPanel: (options: typeof received[number]) => received.push(options)},
        })[name] || {},
    });
    for (const explicit of [true, false, undefined]) {
        methods.popTextCell({} as IProtyle, [cell] as unknown as HTMLElement[], "date", {requireExplicitChange: explicit});
        assert.equal(received.at(-1).type, "date");
        assert.equal(received.at(-1).requireExplicitChange, explicit);
    }
});

const dateRenderDependencies: Record<string, unknown> = {
    "../../../util/escape": escape,
    "./capabilities": capabilities,
    "./cellValue": cellValue,
    "./dateFormat": dateFormat,
};
const dateRenderSandbox = {
    require: (id: string) => dateRenderDependencies[id] ?? {},
    window: {siyuan: {languages: {empty: "Empty", copy: "Copy"}}},
};
const {genAVValueHTML} = loadModule<typeof import("./attributeValue")>(join(__dirname, "attributeValue.ts"), dateRenderSandbox);
const {renderCell} = loadModule<typeof import("./cell")>(join(__dirname, "cell.ts"), dateRenderSandbox);

test("date and timestamp rollups render stored display values as text", () => {
    const host = new DOMFixture().createElement("div");
    const date: IAVCellDateValue = {content: new Date(2026, 11, 4).getTime(), isNotEmpty: true, isNotTime: true};
    for (const type of ["date", "created", "updated"] as const) {
        for (const formattedContent of ["<b>December 4</b> & UTC", "2026-12-04 → 2026-12-05", ""]) {
            const value: IAVCellValue = {type, [type]: {...date, formattedContent}};
            const rollup: IAVCellValue = {type: "rollup", rollup: {contents: [value]}};
            for (const html of [renderCell(rollup), genAVValueHTML(rollup)]) {
                host.innerHTML = html;
                const display = host.firstElementChild;
                assert.equal(display.textContent, formattedContent || "2026-12-04");
                assert.equal(display.children.length, 0);
            }
        }
    }
});

test("date cell attributes preserve the complete JSON value for the editor", () => {
    const host = new DOMFixture().createElement("div");
    const date: IAVCellDateValue = {isNotEmpty: true, isNotTime: true, content: new Date(2026, 11, 4).getTime(),
        formattedContent: "December's <b>4</b> &quot; \"UTC\""};
    for (const type of ["date", "created", "updated"] as const) {
        const value: IAVCellValue = {type, [type]: date};
        const cells = type === "date" ? [renderCell(value), genAVValueHTML(value)] : [renderCell(value)];
        for (const html of cells) {
            host.innerHTML = html;
            const cell = host.firstElementChild;
            assert.deepEqual(JSON.parse(cell.getAttribute("data-value")), date);
            assert.equal(cell.textContent, type === "date" ? "2026-12-04" : date.formattedContent);
            assert.equal(cell.children.length, 0);
        }
    }
});
