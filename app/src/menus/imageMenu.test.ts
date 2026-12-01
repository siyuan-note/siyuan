import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {createSourceFile, isArrowFunction, isBlock, isIfStatement, isVariableStatement, ScriptTarget, transpileModule} from "typescript";

const source = createSourceFile("protyle.ts", readFileSync("src/menus/protyle.ts", "utf8"), ScriptTarget.ES2021, true);
const menu = source.statements.filter(isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
    .find(declaration => declaration.name.getText(source) === "imgMenu").initializer;
assert.ok(isArrowFunction(menu) && isBlock(menu.body));
const closing = menu.body.statements.at(-1);
assert.ok(isIfStatement(closing));
const bindClose = new Function("window", "protyle", "src", "imgElement", "assetElement", "nodeElement", "html",
    "base64ToURL", "renderImageDisplay", "renderImageActions", "dayjs", "updateTransaction",
    transpileModule(closing.getText(source), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText);

const setup = (src = "assets/image.png") => {
    const inputs = [src, "Title", "Original\ntooltip"].map(value => ({value, select() {}}));
    const menu = {element: {querySelectorAll: () => inputs}, removeCB: undefined as () => Promise<void>};
    const attributes = new Map<string, string>();
    const setAttribute = (name: string, value: string) => attributes.set(name, value);
    const events: string[] = [];
    const protyle = {disabled: false};
    const node = {setAttribute};
    bindClose({siyuan: {menus: {menu}}}, protyle, src, {setAttribute}, {querySelector: (): null => null}, node, "old block",
        async ([url]: string[]) => {
            events.push(url);
            return ["assets/uploaded.png"];
        }, () => events.push("display"), () => events.push("actions"), () => ({format: () => "20261201120000"}),
        (editor: unknown, updated: unknown, before: string) => {
            assert.equal(editor, protyle);
            assert.equal(updated, node);
            assert.equal(before, "old block");
            events.push("transaction");
        });
    return {inputs, close: () => menu.removeCB(), attributes, events};
};

test("closing an untouched image menu leaves the block and image metadata alone", async () => {
    for (const src of ["assets/image.png", "", "data:image/png;base64,AA=="]) {
        const f = setup(src);
        await f.close();
        assert.deepEqual(f.events, []);
        assert.equal(f.attributes.size, 0);
    }
});

test("closing an edited image menu renders and saves its changes", async () => {
    for (const [index, value] of [[0, "data:image/png;base64,AA=="], [1, "New title"], [2, "New\ntooltip"]] as const) {
        const f = setup();
        f.inputs[index].value = value;
        await f.close();
        assert.deepEqual(f.events, index === 0 ? [value, "display", "actions", "transaction"] : ["display", "actions", "transaction"]);
        assert.equal(f.attributes.get("alt"), index === 2 ? "Newtooltip" : "Originaltooltip");
        assert.equal(f.attributes.get("updated"), "20261201120000");
        if (index === 0) {
            assert.equal(f.attributes.get("src"), "assets/uploaded.png");
            assert.equal(f.attributes.get("data-src"), "assets/uploaded.png");
        }
    }
});
