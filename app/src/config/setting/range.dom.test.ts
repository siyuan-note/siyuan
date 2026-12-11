import * as assert from "node:assert/strict";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("backlink font size goes directly from default to the minimum size in either setting control", {
    skip: !canRunBrowser,
}, async () => {
    const output = await runBrowserCase(async (sources) => {
        const load = <T,>(source: string, dependencies: Record<string, unknown> = {}) => {
            const exports = {};
            new Function("exports", "require", source)(exports, (id: string) => dependencies[id] ?? {});
            return exports as T;
        };
        const domIO = load<typeof import("./domIO")>(sources.domIO);
        const control = load<typeof import("./control")>(sources.control, {"./domIO": domIO});
        const item = control.controlRange("editor.backlinkFontSize", {
            min: 9, max: 72, step: 1, includeZero: true, readConfig: () => 0,
        });
        const saved: unknown[] = [];
        const setting = {
            kind: "full", id: item.id, rowParts: [{kind: "title", text: "Backlink content font size"}, item],
            readValue: item.readValue, save: (value: unknown) => saved.push(value),
        };
        const render = load<typeof import("../render/render")>(sources.render, {
            "../setting/item": {getTabGroupEntries: () => [{group: {id: "editor"}, items: [setting]}]},
            "../setting/domIO": domIO,
            "./fragments": load(sources.fragments),
            "./parts": load(sources.parts),
            "../../util/escape": load(sources.escape),
        });
        const save = load<typeof import("./save")>(sources.save, {
            "./item": {getSettingItem: () => setting},
            "./mount": {watchSettingTabInteractions: () => {}},
            "./domIO": domIO,
        });
        Object.assign(window, {siyuan: {config: {readonly: false}}});
        document.body.innerHTML = render.buildGroupedItemsView("editor").html;
        save.bindSettingSaveDelegation(document.body);
        const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
        const select = document.querySelector<HTMLSelectElement>("select");
        const state = () => [slider.getAttribute("aria-valuetext"), slider.parentElement.getAttribute("aria-label"), select.value];
        const states = [state()];
        const change = (element: HTMLElement) => element.dispatchEvent(new Event("change", {bubbles: true}));
        slider.stepUp();
        slider.dispatchEvent(new Event("input", {bubbles: true}));
        states.push(state());
        change(slider);
        states.push(state());
        select.value = "32";
        change(select);
        states.push(state());
        select.value = "0";
        change(select);
        states.push(state());
        slider.stepUp();
        slider.stepDown();
        change(slider);
        states.push(state());
        return JSON.stringify({states, saved, firstOptions: [...select.options].slice(0, 3).map(option => option.value)});
    }, browserSources({
        control: "src/config/setting/control.ts",
        domIO: "src/config/setting/domIO.ts",
        save: "src/config/setting/save.ts",
        render: "src/config/render/render.ts",
        fragments: "src/config/render/fragments.ts",
        parts: "src/config/render/parts.ts",
        escape: "src/util/escape.ts",
    }), "", {show: false});
    assert.deepEqual(JSON.parse(output), {
        states: [["0", "0", "0"], ["9", "9", "0"], ["9", "9", "9"], ["32", "32", "32"], ["0", "0", "0"], ["0", "0", "0"]],
        saved: [9, 32, 0, 0],
        firstOptions: ["0", "9", "10"],
    });
});
