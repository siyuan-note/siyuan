import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";
import {isAVDateType, isAVReadonlyType, isAVTextType} from "./capabilities";
import {cloneAVCellValueSnapshot, createAVCellUpdateOperation, genEmptyAVCellValue} from "./cellValue";
import {rebindAVCellValue} from "./dragFillValue";
import {formatDateValue, parseDateValue} from "./dateFormat";
import type {IAVSelectedCell} from "./selectionState";
import {getAVRelationHost} from "./host";

const isCellUpdate = (operation: IOperation): operation is Extract<IOperation, {action: "updateAttrViewCell"}> =>
    operation.action === "updateAttrViewCell";

test("number paste reads formatted amounts and keeps the stored value on unreadable text", async () => {
    Object.defineProperty(globalThis, "window", {configurable: true,
        value: {siyuan: {languages: JSON.parse(readFileSync("appearance/langs/en.json", "utf8"))}}});
    const source = readFileSync("src/protyle/render/av/cell.ts", "utf8");
    const fragment = source.slice(source.indexOf("export const genCellValue ="), source.indexOf("export const cellScrollIntoView =")) +
        source.slice(source.indexOf("export const updateCellsValue ="), source.indexOf("export const updateAttrViewCellInOtherElements ="));
    const exports = {} as Pick<typeof import("./cell"), "updateCellsValue">;
    runInNewContext(transpileModule(fragment, {compilerOptions: {
        module: ModuleKind.CommonJS, target: ScriptTarget.ES2021,
    }}).outputText, {exports, isAVDateType, isAVReadonlyType, isAVTextType, cloneAVCellValueSnapshot, createAVCellUpdateOperation,
        genEmptyAVCellValue, rebindAVCellValue, formatDateValue, parseDateValue, getAVRelationHost,
        getAVBatchEditMode: () => "replace", getCellValueText: () => "3.5",
        objEquals: (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second)});
    const stored: IAVCellValue = {id: "number-value", keyID: "cost", blockID: "row", type: "number",
        number: {content: 3.5, isNotEmpty: true}};
    const snapshot = JSON.stringify(stored);
    const block = {dataset: {avId: "database", nodeId: "database-block"},
        getAttribute: () => "table"} as unknown as HTMLElement;
    const paste = (value: string | undefined) => {
        const column: IAVColumn = {id: "cost", name: "Cost", type: "number"} as IAVColumn;
        const selected: IAVSelectedCell = {groupID: "", rowID: "row", colID: column.id, rowIndex: 0, colIndex: 0, column,
            cell: {id: stored.id, value: stored, valueType: "number", bgColor: "", color: ""}};
        return exports.updateCellsValue({} as IProtyle, block, value, undefined, [column], undefined,
            true, false, false, [selected], false);
    };
    for (const [text, expected] of [["1,250.00", 1250], ["$8.99", 8.99], [" -€1 234.5 ", -1234.5], ["42", 42],
        ["-0.5", -0.5], ["1e3", 1000]] as [string, number][]) {
        const operation = (await paste(text)).doOperations.find(isCellUpdate);
        assert.ok(operation, text);
        assert.equal(operation.data.number.content, expected, text);
        assert.equal(operation.data.number.isNotEmpty, true, text);
    }
    for (const text of ["N/A", "1,25", "12abc", "1.2.3", "0x10"]) {
        const operations = await paste(text);
        assert.equal(operations.doOperations.length, 0, text);
        assert.equal(operations.undoOperations.length, 0, text);
        assert.equal(JSON.stringify(stored), snapshot);
    }
    for (const empty of [undefined, ""]) {
        const operation = (await paste(empty)).doOperations.find(isCellUpdate);
        assert.ok(operation);
        assert.equal(operation.data.number.isNotEmpty, false, "explicit clearing remains available");
    }
});
