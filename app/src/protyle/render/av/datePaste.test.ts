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

test("date paste preserves stored values on invalid text and supports explicit clearing and calendar conversion", async () => {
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
        getAVBatchEditMode: () => "replace", getCellValueText: () => "stored date",
        objEquals: (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second)});
    const stored: IAVCellValue = {id: "date-value", keyID: "birthday", blockID: "row", type: "date",
        date: {content: new Date(2024, 0, 2, 3, 4, 5, 123).valueOf(), isNotEmpty: true, isNotTime: false}};
    const snapshot = JSON.stringify(stored);
    const block = {dataset: {avId: "database", nodeId: "database-block"},
        getAttribute: () => "table"} as unknown as HTMLElement;
    const paste = (value: string | undefined, format: TAVDateFormat) => {
        const column: IAVColumn = {id: "birthday", name: "Birthday", type: "date", dateFormat: format,
            date: {autoFillNow: false, fillSpecificTime: true}};
        const selected: IAVSelectedCell = {groupID: "", rowID: "row", colID: column.id, rowIndex: 0, colIndex: 0, column,
            cell: {id: stored.id, value: stored, valueType: "date", bgColor: "", color: ""}};
        return exports.updateCellsValue({} as IProtyle, block, value, undefined, [column], undefined,
            true, false, false, [selected], false);
    };
    for (const text of ["2026-12-18 20:59:24", "2026年12月18日 下午8:59:24", "20261218205924"]) {
        const operations = await paste(text, "full");
        const operation = operations.doOperations.find(isCellUpdate);
        assert.ok(operation, text);
        assert.equal(operation.data.date.content, new Date(2026, 11, 18, 20, 59).getTime());
        assert.equal(operation.data.date.isNotTime, false);
        assert.equal(operations.undoOperations.find(isCellUpdate).data.date.content, stored.date.content);
    }
    const range = await paste("03/04/2026 09:15:27 → 2026-12-18T20:59:24.123", "day-month-year");
    const dates = range.doOperations.find(isCellUpdate).data.date;
    assert.equal(dates.content, new Date(2026, 3, 3, 9, 15).getTime());
    assert.equal(dates.content2, new Date(2026, 11, 18, 20, 59).getTime());
    assert.equal(dates.hasEndDate, true);
    window.siyuan.languages = JSON.parse(readFileSync("appearance/langs/tr.json", "utf8"));
    window.siyuan.config = {lang: "tr"} as typeof window.siyuan.config;
    for (const text of ["12 EKIM 2024", "12 EKİM 2024", "12 MAYIS 2024", "12 Mayıs 2024"]) {
        const operations = await paste(text, "full");
        assert.equal(operations.doOperations.length, 1, text);
        assert.equal(operations.undoOperations.find(isCellUpdate).data.date.content, stored.date.content);
        assert.equal(JSON.stringify(stored), snapshot);
    }
    const invalid = await paste("32 EKIM 2024", "full");
    assert.equal(invalid.doOperations.length, 0);
    assert.equal(invalid.undoOperations.length, 0);
    assert.equal(JSON.stringify(stored), snapshot);
    window.siyuan.languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    window.siyuan.config.lang = "en_US";
    for (const format of ["full", "lunar"] as TAVDateFormat[]) {
        for (const text of ["not a date", "2025-02-30", "Chinese lunar 2026, Leap Month 6, day 1",
            "2025-07-25 → invalid end", "2026-12-18 20:59:60", "2026-12-18 20:59:24 → 2026-02-29 09:45:10"]) {
            const operations = await paste(text, format);
            assert.equal(operations.doOperations.length, 0, `${format}: ${text}`);
            assert.equal(operations.undoOperations.length, 0);
            assert.equal(JSON.stringify(stored), snapshot);
        }
        for (const empty of [undefined, ""]) {
            const operations = await paste(empty, format);
            const operation = operations.doOperations.find(isCellUpdate);
            assert.ok(operation);
            assert.equal(operation.data.date.isNotEmpty, false, "explicit clearing remains available");
        }
        for (const text of ["July 25, 2025 14:07", "Chinese lunar 2025, Leap Month 6, day 1 14:07"]) {
            const operations = await paste(text, format);
            const operation = operations.doOperations.find(isCellUpdate);
            assert.ok(operation);
            assert.equal(operation.data.date.content, new Date(2025, 6, 25, 14, 7).valueOf());
            assert.equal(operations.undoOperations.find(isCellUpdate).data.date.content,
                stored.date.content);
        }
    }
});
