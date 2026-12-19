import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";
import {hasAVScalarContent, isAVDateType, isAVReadonlyType, isAVTextType} from "./capabilities";
import {cloneAVCellValueSnapshot, createAVCellUpdateOperation, genEmptyAVCellValue, getConvertedEmptyAVCellValue} from "./cellValue";
import {rebindAVCellValue} from "./dragFillValue";
import type {IAVSelectedCell} from "./selectionState";
import {getAVRelationHost} from "./host";

const isCellUpdate = (operation: IOperation): operation is Extract<IOperation, {action: "updateAttrViewCell"}> =>
    operation.action === "updateAttrViewCell";

test("pasting formatted numbers updates valid cells only and preserves undo", async () => {
    const source = readFileSync("src/protyle/render/av/cell.ts", "utf8");
    const fragment = source.slice(source.indexOf("const getCellValueContent ="), source.indexOf("export const cellScrollIntoView =")) +
        source.slice(source.indexOf("export const updateCellsValue ="), source.indexOf("export const updateAttrViewCellInOtherElements ="));
    const exports = {} as Pick<typeof import("./cell"), "updateCellsValue">;
    runInNewContext(transpileModule(fragment, {compilerOptions: {
        module: ModuleKind.CommonJS, target: ScriptTarget.ES2021,
    }}).outputText, {exports, hasAVScalarContent, isAVDateType, isAVReadonlyType, isAVTextType, cloneAVCellValueSnapshot,
        createAVCellUpdateOperation, genEmptyAVCellValue, getConvertedEmptyAVCellValue, rebindAVCellValue, getAVRelationHost,
        getAVBatchEditMode: () => "replace", objEquals: () => false});
    const stored: IAVCellValue = {id: "cost-value", keyID: "cost", blockID: "row", type: "number",
        number: {content: 3.5, isNotEmpty: true}};
    const block = {dataset: {avId: "database", nodeId: "database-block"}, getAttribute: () => "table"} as unknown as HTMLElement;
    const column: IAVColumn = {id: "cost", name: "Cost", type: "number"};
    const selected: IAVSelectedCell = {groupID: "", rowID: "row", colID: column.id, rowIndex: 0, colIndex: 0, column,
        cell: {id: stored.id, value: stored, valueType: "number", bgColor: "", color: ""}};
    const paste = (value: string | IAVCellValue | undefined) => exports.updateCellsValue({} as IProtyle, block, value, undefined,
        [column], undefined, true, false, false, [selected], false);
    const inputs = (content: string): Array<string | IAVCellValue> => [content, {type: "text", text: {content}}];
    for (const [text, expected] of [["1,250.00", 1250], ["$8.99", 8.99], ["-€ 1,000", -1000],
        [" -€1 234.5 ", -1234.5], ["1\u00a0234\u00a0567", 1234567], ["1\u202f234", 1234],
        ["42", 42], ["-0.5", -0.5], ["1e3", 1000], ["0", 0], [".5e2", 50]] as const) {
        for (const input of inputs(text)) {
            const result = await paste(input);
            const number = result.doOperations.find(isCellUpdate).data.number;
            assert.equal(number.content, expected);
            assert.equal(number.isNotEmpty, true);
            assert.equal(result.undoOperations.find(isCellUpdate).data.number.content, 3.5);
        }
    }
    const invalid = ["N/A", "12x", "12abc", "1,25", "1.2.3", "0x10", "1 2", "1$2", "1,234 567", "1\t234", "$", "1e999", " "];
    for (const input of invalid.flatMap(inputs)) {
        const result = await paste(input);
        assert.equal(result.doOperations.length, 0);
        assert.equal(result.undoOperations.length, 0);
    }
    for (const input of [undefined, ...inputs("")]) {
        assert.equal((await paste(input)).doOperations.find(isCellUpdate).data.number.isNotEmpty, false);
    }
    assert.equal(stored.number.content, 3.5);
});
