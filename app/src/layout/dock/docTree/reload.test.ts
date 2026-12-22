import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const source = createSourceFile("DocTreeController.ts", readFileSync("src/layout/dock/docTree/DocTreeController.ts", "utf8"));
const methods = source.statements.find(isClassDeclaration).members.filter(member =>
    ["reloadContent", "restoreExpanded"].includes(getNameOfDeclaration(member)?.getText(source)));
const Controller = new Function("docTreeParentID", transpileModule(
    `return class {${methods.map(method => method.getText(source)).join("\n")}}`, {
        compilerOptions: {target: ScriptTarget.ES2022},
    }).outputText)((item: {kind: string, id: string}) => item.kind === "notebook" ? "" : item.id);

test("interaction during the root refresh still refreshes open descendants and respects a collapse", async () => {
    for (const collapse of [false, true]) {
        const root = {occurrenceKey: "notebook:box", notebookId: "box", kind: "notebook", id: "box", depth: 0};
        const child = {occurrenceKey: "notebook:box/parent", parentKey: root.occurrenceKey, notebookId: "box",
            kind: "document", id: "parent", depth: 1, index: 0};
        const items = new Map([root, child].map(item => [item.occurrenceKey, item]));
        const expanded = new Map(items);
        const directories = new Map([
            [root.id, {key: "root", notebookId: "box", parentID: "", generation: 0}],
            [child.id, {key: "child", notebookId: "box", parentID: child.id, generation: 0}],
        ]);
        const controller = new Controller();
        const refreshed: string[] = [];
        Object.assign(controller, {
            interaction: 0, operation: 0, generation: 0, errors: new Set(), refreshingDirectories: new Map(),
            model: {directories, expanded, getItem: (key: string) => items.get(key), directory: (item: typeof root) => directories.get(item.id),
                invalidate() { for (const directory of directories.values()) { directory.generation++; } }},
            getSelectedItems: (): [] => [], getExpandedItems: () => [root, child], positionOf: () => 0, batchSize: () => 50,
            getRenderWindow: () => ({start: 0, end: 0}), getScrollAnchor: () => ({index: 0, offset: 0}),
            finishSelection() {}, render() {}, options: {},
            async load(item: typeof root) {
                refreshed.push(item.id);
                controller.refreshingDirectories.delete(directories.get(item.id));
            },
            async toggle(key: string) {
                assert.equal(key, root.occurrenceKey);
                await controller.load(root);
                controller.interaction++;
                if (collapse) {
                    controller.operation++;
                    expanded.delete(child.occurrenceKey);
                }
            },
            getItem: (): undefined => undefined,
            restoreScrollAnchor() { assert.fail("restore would override user interaction"); },
        });
        await controller.reloadContent({});
        assert.deepEqual(refreshed, collapse ? [root.id] : [root.id, child.id]);
        assert.equal(expanded.has(child.occurrenceKey), !collapse);
    }
});
