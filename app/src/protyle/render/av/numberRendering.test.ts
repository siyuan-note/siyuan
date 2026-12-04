import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";
import * as escape from "../../../util/escape";
import * as capabilities from "./capabilities";
import * as cellValue from "./cellValue";

const dependencies: Record<string, unknown> = {
    "../../../util/escape": escape,
    "./capabilities": capabilities,
    "./cellValue": cellValue,
};
const sandbox = {
    require: (id: string) => dependencies[id] ?? {},
    window: {siyuan: {languages: {empty: "Empty", copy: "Copy"}}},
};
const {genAVValueHTML} = loadModule<typeof import("./attributeValue")>("src/protyle/render/av/attributeValue.ts", sandbox);
const {renderCell} = loadModule<typeof import("./cell")>("src/protyle/render/av/cell.ts", sandbox);

const numberCell = (formattedContent: string): IAVCellValue => ({
    type: "number",
    number: {content: 1234.5, formattedContent, isNotEmpty: true},
});
const numberRollup = (value: IAVCellValue): IAVCellValue => ({type: "rollup", rollup: {contents: [value]}});

test("number cells and rollups render formatted content as plain text", () => {
    const value = numberCell("<b>1,234.50</b> & USD");
    const rollup = numberRollup(value);

    for (const html of [renderCell(value), renderCell(rollup), genAVValueHTML(value), genAVValueHTML(rollup)]) {
        assert.ok(html.includes("&lt;b&gt;1,234.50&lt;/b&gt; &amp; USD"));
        assert.ok(!html.includes("<b>"));
    }
});

test("number rendering preserves ordinary formatting and the raw numeric value", () => {
    for (const formattedContent of ["$1,234.50", ""]) {
        const value = numberCell(formattedContent);
        const expectedText = formattedContent || "1234.5";
        for (const html of [renderCell(value), genAVValueHTML(value)]) {
            assert.ok(html.includes('data-content="1234.5"'));
            assert.ok(html.includes(`>${expectedText}</span>`));
        }
        const rollup = numberRollup(value);
        for (const html of [renderCell(rollup), genAVValueHTML(rollup)]) {
            assert.ok(html.includes(expectedText));
        }
    }
});
