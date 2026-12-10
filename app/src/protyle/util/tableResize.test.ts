import * as assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
    constrainTableResizeCount,
    getTableAddControlAxis,
    getTableResizeControlCenter,
    getTableResizeCount,
    getTableAddColumnEdge,
    isTableCellContentEmpty,
} from "./tableResize";

describe("getTableAddControlAxis", () => {
    it("places the desktop control outside the edge when there is room", () => {
        assert.deepEqual(getTableAddControlAxis(100, 20, 140), {start: 102, end: 118});
    });

    it("keeps its thickness without reaching a neighboring block or a clipped edge", () => {
        assert.deepEqual(getTableAddControlAxis(100, 20, 108.75), {start: 92, end: 108});
        assert.deepEqual(getTableAddControlAxis(100, 20, 100), {start: 84, end: 100});
    });

    it("does not expose a control when less than one button fits", () => {
        assert.equal(getTableAddControlAxis(100, 88.5, 104), undefined);
    });
});

describe("isTableCellContentEmpty", () => {
    it("ignores editor placeholders and whitespace", () => {
        assert.equal(isTableCellContentEmpty(" \n\u200B\u200D\uFEFF", false), true);
    });

    it("keeps text and non-text content", () => {
        assert.equal(isTableCellContentEmpty("content", false), false);
        assert.equal(isTableCellContentEmpty("\u2060", false), false);
        assert.equal(isTableCellContentEmpty("", true), false);
    });
});

describe("getTableResizeCount", () => {
    it("uses the appended item size while growing", () => {
        assert.equal(getTableResizeCount(3, 29, 60, [80, 80, 80]), 3);
        assert.equal(getTableResizeCount(3, 31, 60, [80, 80, 80]), 4);
        assert.equal(getTableResizeCount(3, 91, 60, [80, 80, 80]), 5);
    });

    it("follows existing item boundaries while shrinking", () => {
        assert.equal(getTableResizeCount(4, -19, 60, [40, 50, 60, 40]), 4);
        assert.equal(getTableResizeCount(4, -21, 60, [40, 50, 60, 40]), 3);
        assert.equal(getTableResizeCount(4, -71, 60, [40, 50, 60, 40]), 2);
    });
});

describe("constrainTableResizeCount", () => {
    it("does not shrink past non-empty content", () => {
        assert.equal(constrainTableResizeCount(1, 5, 3, new Set()), 3);
    });

    it("does not split merged cells", () => {
        assert.equal(constrainTableResizeCount(3, 6, 1, new Set([2, 3])), 4);
        assert.equal(constrainTableResizeCount(1, 6, 1, new Set([2, 3])), 1);
    });

    it("does not constrain growth", () => {
        assert.equal(constrainTableResizeCount(8, 5, 4, new Set([4])), 8);
    });
});

describe("getTableResizeControlCenter", () => {
    it("keeps the control after a visible table edge", () => {
        assert.equal(getTableResizeControlCenter(240, 0, 400, 16), 248);
        assert.equal(getTableResizeControlCenter(240, 0, 400, 16, 10), 258);
    });

    it("keeps the whole control inside the editor viewport", () => {
        assert.equal(getTableResizeControlCenter(395, 0, 400, 16), 392);
        assert.equal(getTableResizeControlCenter(450, 0, 400, 16), 392);
    });
});

describe("getTableAddColumnEdge", () => {
    it("follows the real edge when the table fits", () => {
        assert.equal(getTableAddColumnEdge(240, 240, 400), 240);
    });

    it("docks at the visible right edge of an overflowing table", () => {
        assert.equal(getTableAddColumnEdge(600, 350, 400), 350);
    });

    it("keeps the whole button inside the editor when it clips the table", () => {
        assert.equal(getTableAddColumnEdge(600, 400, 400), 382);
        assert.equal(getTableAddColumnEdge(395, 395, 400), 382);
        assert.equal(getTableAddColumnEdge(395, 395, 400, 24), 374);
    });
});
