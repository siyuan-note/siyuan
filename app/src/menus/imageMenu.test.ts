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

test("image size inputs commit manual changes on blur and both defaults restore the current upload limit", () => {
    const body = menu.getText(source);
    const controls = body.slice(body.indexOf("let rangeElement:"), body.indexOf("const imgSrc ="));
    const sizes = source.statements.filter(isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
        .filter(declaration => ["setImageSize", "genImageWidthMenu", "genImageHeightMenu"].includes(declaration.name.getText(source)))
        .map(declaration => `const ${declaration.getText(source)};`).join("\n");
    const mount = new Function("window", "MenuItem", "imgElement", "dayjs", "updateTransaction", "getUploadImgMaxWidth",
        transpileModule(`
            const protyle = {}, id = "id", html = "before", nodeElement = {setAttribute() {}};
            const img3115 = () => {}, focusBlock = () => {};
            ${sizes}
            ${controls}
        `, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText);
    const editor = {uploadImgMaxWidthPercent: 37};
    const style = {width: "", maxWidth: "calc(50% - 8px)"};
    const image = {style: {height: ""}, parentElement: {style}};
    const inputs = new Map<string, EventTarget & {value: string}>();
    const defaults = new Map<string, () => void>();
    const saved: string[][] = [];
    class MenuItem {
        constructor(options: {id: string, submenu: Array<{id: string, bind(element: unknown): void, click(): void}>}) {
            options.submenu.forEach(item => {
                if (item.id === "default") {
                    defaults.set(options.id, item.click);
                } else if (item.bind) {
                    const input = Object.assign(new EventTarget(), {value: "", parentElement: {setAttribute() {}}});
                    inputs.set(item.id, input);
                    item.bind({querySelector: () => input});
                }
            });
        }
    }
    mount({siyuan: {config: {editor}, languages: {default: "Default"}, menus: {menu: {append() {}, remove() {}}}}},
        MenuItem, image, () => ({format: () => "now"}), () => saved.push([style.width, image.style.height, style.maxWidth]),
        (percent: number) => percent ? `calc(${percent}% - 8px)` : "");
    for (const axis of ["width", "height"]) {
        const input = inputs.get(axis + "Input");
        input.dispatchEvent(new Event("blur"));
        input.value = "320";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new Event("blur"));
        defaults.get(axis)();
        editor.uploadImgMaxWidthPercent = 0;
    }
    assert.deepEqual(saved, [["320px", "", ""], ["", "", "calc(37% - 8px)"], ["", "320px", ""], ["", "", ""]]);
});
