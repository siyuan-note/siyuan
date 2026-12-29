import * as assert from "node:assert/strict";
import {test} from "node:test";
import {updateFrozenColumns} from "./frozenColumns";
import {loadModule} from "../../../testSupport/loadModule";

test("frozen columns adapt to available width without changing the saved boundary", () => {
    let viewportWidth = 352;
    let frozenWidth = 623;
    const groups = [true, false].map(hasFrozen => ({
        disabled: false,
        querySelector: () => hasFrozen ? {getBoundingClientRect: () => ({width: frozenWidth})} : null,
        classList: {toggle(name: string, value: boolean) {
            assert.equal(name, "av__body--unfreeze");
            groups[hasFrozen ? 0 : 1].disabled = value;
        }},
    }));
    let scans = 0;
    const scroll = {get clientWidth() {return viewportWidth;}};
    const block = {
        dataset: {avType: "table"},
        querySelector: () => scroll,
        querySelectorAll: () => { scans++; return groups; },
    } as unknown as HTMLElement;
    updateFrozenColumns(block);
    assert.equal(groups[0].disabled, true);
    assert.equal(groups[1].disabled, false);
    updateFrozenColumns(block, true);
    assert.equal(scans, 1, "vertical scrolling reuses the measured viewport");
    viewportWidth = 703;
    updateFrozenColumns(block, true);
    assert.equal(scans, 2, "viewport resize during scrolling remeasures the columns");
    assert.equal(groups[0].disabled, false);
    frozenWidth = 624;
    updateFrozenColumns(block);
    assert.equal(scans, 3, "column resize at the same viewport width still remeasures");
    assert.equal(groups[0].disabled, true);
    frozenWidth = 200;
    updateFrozenColumns(block);
    assert.equal(groups[0].disabled, false);
    viewportWidth = 0;
    updateFrozenColumns(block);
    assert.equal(groups[0].disabled, false);
    viewportWidth = 703;
    frozenWidth = 624;
    updateFrozenColumns(block, true);
    assert.equal(groups[0].disabled, true, "a hidden viewport must be remeasured when shown");
});

test("cell navigation reveals previously frozen cells when freezing is suspended", () => {
    let suspended = true;
    const scroll = {scrollLeft: 600, getBoundingClientRect: () => ({left: 16, right: 368})};
    const row = {
        parentElement: {classList: {contains: () => suspended}},
        querySelector: () => ({contains: () => true}),
    };
    const exports = loadModule<{cellScrollIntoView?: (block: unknown, cell: unknown, onlyHeight: boolean) => void}>(
        "src/protyle/render/av/cell.ts", {
        require: () => ({hasClosestByClassName: (_element: unknown, name: string) => name === "av__row" ? row : null}),
    });
    const block = {querySelector: (name: string) => name === ".av__scroll" ? scroll : null};
    const cell = {getAttribute: (): null => null, closest: (): null => null, classList: {contains: () => false},
        getBoundingClientRect: () => ({left: -184, right: 16, width: 200})};
    exports.cellScrollIntoView(block, cell, false);
    assert.equal(scroll.scrollLeft, 400);
    suspended = false;
    exports.cellScrollIntoView(block, cell, false);
    assert.equal(scroll.scrollLeft, 400);
});
