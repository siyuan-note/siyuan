import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
const {loadMenuToggle, menuAnchor} = require("../../tests/menu-toggle-fixture.cjs");

for (const path of ["src/layout/dock/Outline.ts", "src/mobile/dock/MobileOutline.ts"]) {
    test(`${path}: outline expand menu lists actions first without stale state`, () => {
        const source = createSourceFile(path, readFileSync(path, "utf8"));
        const method = source.statements.find(isClassDeclaration).members.find(member => getNameOfDeclaration(member)?.getText(source) === "showExpandLevelMenu");
        const compiled = transpileModule(`class Harness {${method.getText(source)}}; globalThis.Harness = Harness;`, {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText;
        const items: IMenu[] = [];
        const locations: unknown[] = [];
        const menu = {element: {setAttribute: () => {}, classList: {contains: () => true}}, remove: () => {}, append: (item: IMenu) => items.push(item),
            popup: (position: unknown) => locations.push(position), fullscreen: (position: unknown) => locations.push(position)};
        const context = {
            window: {siyuan: {menus: {menu}, languages: new Proxy({}, {get: (_target, key) => String(key)}),
                config: {keymap: {editor: {general: {expand: {custom: "Ctrl+Down"}, collapse: {custom: "Ctrl+Up"}}}}}}},
            Constants: {MENU_OUTLINE_EXPAND_LEVEL: "outline-expand-level"},
            MenuItem: class {element: IMenu; constructor(item: IMenu) { this.element = item; }},
        };
        Object.assign(context, loadMenuToggle(context));
        const Harness = runInNewContext(`${compiled}\nHarness;`, context);
        const harness = new Harness();
        const actions: unknown[] = [];
        harness.setAllExpanded = (expanded: boolean) => actions.push(expanded);
        harness.expandToLevel = (level: number) => actions.push(level);
        harness.element = {querySelector: () => menuAnchor()};
        harness.showExpandLevelMenu({...menuAnchor(), getBoundingClientRect: () => ({left: 10, bottom: 20, height: 30})});
        assert.deepEqual(items.map(item => item.id), ["expandAll", "foldAll", "separator_all", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6"]);
        assert.ok(items.every(item => item.current === undefined));
        items.forEach(item => item.click?.(undefined, undefined));
        assert.deepEqual(actions, [true, false, 1, 2, 3, 4, 5, 6]);
        if (path.includes("mobile")) {
            assert.deepEqual(locations, ["bottom"]);
        } else {
            assert.deepEqual(items.slice(0, 2).map(item => item.accelerator), ["Ctrl+Down", "Ctrl+Up"]);
            assert.deepEqual(JSON.parse(JSON.stringify(locations)), [{x: 10, y: 20, h: 30}]);
        }
    });

    test(`${path}: locked outlines allow navigation and copy but reject heading edits even from an open menu`, () => {
        const source = createSourceFile(path, readFileSync(path, "utf8"));
        const methods = source.statements.find(isClassDeclaration).members.filter(member =>
            ["showContextMenu", "genHeadingTransform"].includes(getNameOfDeclaration(member)?.getText(source)));
        const compiled = transpileModule(`class Harness {${methods.map(method => method.getText(source)).join("\n")}}; globalThis.Harness = Harness;`, {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText;
        const items = new Map<string, IMenu>();
        const menu = {element: {setAttribute: () => {}}, append: (item: IMenu) => items.set(item.id, item)};
        const levels: number[] = [];
        const requests: Array<(response: unknown) => void> = [];
        const protyle = {block: {rootID: "doc"}, disabled: true, element: {isConnected: true},
            wysiwyg: {element: {querySelector: () => ({})}}};
        const editor = {protyle};
        const context = {
            window: {siyuan: {menus: {menu}, languages: {}, config: {}, mobile: {editor}}},
            Constants: {}, getAllModels: () => ({editor: [{editor}]}), getHeadingLevel: () => 2,
            getSelection: (): Selection => null, checkFold: () => {},
            toggleMenu: ({build}: {build: (menu: unknown, session: unknown) => void}) => build(menu, {show: () => {}}),
            MenuItem: class {element: IMenu; constructor(item: IMenu) { this.element = item; }},
            fetchPost: (_url: string, _body: unknown, callback: (response: unknown) => void) => requests.push(callback),
            turnsIntoTransaction: ({level}: {level: number}) => levels.push(level),
        };
        const batch = {} as typeof import("../protyle/util/headingBatch");
        runInNewContext(transpileModule(readFileSync("src/protyle/util/headingBatch.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText, {window: context.window, exports: batch, require: () => ({})});
        Object.assign(context, {canEditOutline: batch.canEditOutline});
        const Harness = runInNewContext(`${compiled}\nHarness;`, context);
        const outline = new Harness();
        outline.blockId = "doc";
        outline.tree = {element: {querySelector: () => ({})}};
        outline.selectHeading = outline.setCurrentById = () => {};
        const open = () => outline.showContextMenu({getAttribute: () => "heading", getBoundingClientRect: () => ({})}, {type: "contextmenu"});
        open();
        for (const id of ["copyHeadings1", "expandAll", "foldAll"]) {
            assert.ok(items.has(id));
        }
        for (const id of ["upgrade", "downgrade", "tWithSubtitle", "headingBatch", "insertSameLevelHeadingBefore", "cutHeadings1", "deleteHeadings1"]) {
            assert.ok(!items.has(id));
        }
        protyle.disabled = false;
        open();
        const changeLevels = () => {
            items.get("upgrade").click(undefined, undefined);
            items.get("downgrade").click(undefined, undefined);
        };
        changeLevels();
        assert.deepEqual(levels, [1, 3]);
        const convert = items.get("tWithSubtitle").submenu.find(item => item.id === "heading1");
        convert.click(undefined, undefined);
        assert.equal(requests.length, 1);
        protyle.disabled = true;
        requests[0]({data: {doOperations: [{action: "update", id: "heading", data: "new"}], undoOperations: []}});
        convert.click(undefined, undefined);
        assert.equal(requests.length, 1);
        changeLevels();
        assert.deepEqual(levels, [1, 3]);
    });
}
