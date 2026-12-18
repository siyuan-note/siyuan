import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const source = readFileSync("src/protyle/render/av/row.ts", "utf8");
const compiled = transpileModule(source.slice(source.indexOf("export const insertSiblingRow ="),
    source.indexOf("export const duplicateRows =")), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

for (const viewType of ["table", "list", "gallery", "kanban"]) {
    for (const count of [1, 3]) {
        test(`${viewType}: undo and redo ${count} added entries using their item IDs`, () => {
            let nextID = 0;
            let operations: any[];
            let inverse: any[];
            const exports: any = {};
            const blockElement = {
                dataset: {nodeId: "database-block"},
                getAttribute: (name: string) => ({
                    "data-av-id": "database",
                    "data-av-type": viewType,
                    "custom-av-view": "view",
                    updated: "20260911000000",
                })[name],
                setAttribute: () => {},
            };
            runInNewContext(compiled, {
                exports,
                Lute: {NewNodeID: () => `generated-${++nextID}`},
                dayjs: () => ({format: () => "20260911010000"}),
                getAVViewID: () => "view",
                getAVFilteredTipContext: () => ({}),
                transaction: (_protyle: any, doOperations: any[], undoOperations: any[]) => {
                    operations = doOperations;
                    inverse = undoOperations;
                },
                insertGalleryItemAnimation: () => {},
                insertAttrViewBlockAnimation: () => {},
            });
            exports.insertRows({blockElement, protyle: {}, count, previousID: "previous", groupID: "group", parentID: "parent"});
            const rows = new Set(["existing"]);
            const apply = (items: any[]) => items.forEach(operation => {
                if (operation.action === "insertAttrViewBlock") {
                    operation.srcs.forEach((src: any) => rows.add(src.itemID));
                } else if (operation.action === "removeAttrViewBlock") {
                    operation.srcIDs.forEach((id: string) => rows.delete(id));
                }
            });
            for (let cycle = 0; cycle < 2; cycle++) {
                apply(operations);
                assert.equal(rows.size, count + 1);
                apply(inverse);
                assert.deepEqual([...rows], ["existing"]);
            }
            assert.equal(operations[0].previousID, "previous");
            assert.equal(operations[0].groupID, "group");
            assert.equal(operations[0].parentID, "parent");
        });
    }
}

test("row-relative insertion uses the database parent, group and an exact anchor in nested views", () => {
    for (const nested of [false, true]) {
        for (const sorted of [false, true]) {
            for (const above of [false, true]) {
                let nextID = 0;
                let operations: IOperation[];
                let inverse: IOperation[];
                let animated = false;
                const exports = {} as typeof import("./row");
                const block = {
                    dataset: {nodeId: "database-block"},
                    getAttribute: (name: string) => ({"data-av-id": "database", "data-av-type": "list"})[name],
                    setAttribute() {},
                } as unknown as HTMLElement;
                const row = {dataset: {id: "anchor", parentId: nested ? "parent" : undefined},
                    closest: () => ({dataset: {groupId: "group"}})} as unknown as HTMLElement;
                runInNewContext(compiled, {
                    exports,
                    Lute: {NewNodeID: () => `generated-${++nextID}`},
                    dayjs: () => ({format: () => "20260911010000"}),
                    getAVViewID: () => "view",
                    getAVData: () => ({view: {sorts: sorted ? [{}] : []}}),
                    getAVPreviousItemID: () => "",
                    getAVFilteredTipContext: () => ({}),
                    transaction: (_protyle: IProtyle, doOperations: IOperation[], undoOperations: IOperation[]) => {
                        operations = doOperations;
                        inverse = undoOperations;
                    },
                    insertAttrViewBlockAnimation: () => animated = true,
                });
                assert.equal(exports.insertSiblingRow({disabled: true} as IProtyle, block, row, above), false);
                assert.equal(operations, undefined);
                assert.equal(exports.insertSiblingRow({disabled: false} as IProtyle, block, row, above), true);
                const insertion = operations[0];
                assert.equal(insertion.groupID, "group");
                assert.equal(insertion.parentID, nested ? "parent" : undefined);
                assert.equal(insertion.previousID, above ? "" : "anchor");
                assert.equal(inverse[0].srcIDs[0], insertion.srcs[0].itemID);
                const reorder = operations.find(operation => operation.action === "reparentAttrViewItems");
                assert.equal(Boolean(reorder), nested && !sorted);
                if (reorder) {
                    assert.equal(reorder.parentID, "parent");
                    assert.equal(reorder.groupID, "group");
                    assert.equal(reorder.previousID, above ? undefined : "anchor");
                    assert.equal(reorder.nextID, above ? "anchor" : undefined);
                }
                assert.equal(animated, !nested);
                if (nested && !sorted && !above) {
                    exports.insertRows({protyle: {} as IProtyle, blockElement: block, count: 1, previousID: "",
                        groupID: "group", parentID: "parent", sibling: "append", animate: false});
                    const [add, append] = operations;
                    assert.equal(append.action, "reparentAttrViewItems");
                    assert.equal(append.previousID, undefined);
                    assert.equal(append.nextID, undefined);
                    assert.equal(append.groupID, "group");
                    assert.equal(append.parentID, "parent");
                    assert.equal(append.srcIDs[0], add.srcs[0].itemID);
                    assert.equal(inverse[0].srcIDs[0], add.srcs[0].itemID);
                }
            }
        }
    }
});
