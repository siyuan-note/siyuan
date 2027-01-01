import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../testSupport/loadModule";

test("引用数排序仅用于反链文档，切换时保留文档内引用顺序", () => {
    const items: IMenu[] = [];
    const editor = {backlinkSort: 3, backlinkGlobalSort: 1, backlinkBlockSort: 2};
    const languages = {refCountASC: "ASC", refCountDESC: "DESC", backlinkBlockSort: "Block sort"};
    const menu = {remove: () => items.length = 0, append: (item: IMenu) => items.push(item)};
    const saves: unknown[] = [];
    const {BacklinkContent} = loadModule<typeof import("./BacklinkContent")>("src/layout/dock/BacklinkContent.ts", {
        window: {siyuan: {config: {editor}, languages, menus: {menu}}},
        require: (id: string) => ({
            "../Model": {Model: class {}},
            "../../menus/Menu": {MenuItem: class {
                constructor(public element: IMenu) {}
            }},
            "../../config/util/configApi": {config: {set: (key: string, value: unknown) => saves.push([key, value])}},
        }[id] ?? {}),
    });
    let sort = "3";
    let searches = 0;
    const button = {setAttribute: (_: string, value: string) => sort = value};
    const panel = Object.assign(Object.create(BacklinkContent.prototype), {
        tree: {element: {previousElementSibling: {querySelector: () => button}}},
        searchBacklinks: () => searches++,
    });
    const countItems = () => items.filter(item => item.label === "ASC" || item.label === "DESC");
    panel.showSortMenu("mSort", "0");
    assert.equal(countItems().length, 0);
    panel.showSortMenu("sort", "7");
    assert.deepEqual(countItems().map(item => item.checked), [false, false]);
    for (const [index, mode] of [7, 8].entries()) {
        const item = countItems()[index];
        assert.ok(items.indexOf(item) < items.findIndex(entry => entry.label === "Block sort"));
        item.click(null, null);
        assert.equal(sort, String(mode));
        assert.deepEqual(editor, {backlinkSort: mode, backlinkGlobalSort: 0, backlinkBlockSort: 2});
        panel.showSortMenu("sort", sort);
        assert.deepEqual(countItems().map(entry => entry.checked), [mode === 7, mode === 8]);
    }
    assert.equal(searches, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(saves)), [
        ["editor", {backlinkSort: 7, backlinkGlobalSort: 0}],
        ["editor", {backlinkSort: 8, backlinkGlobalSort: 0}],
    ]);
});
