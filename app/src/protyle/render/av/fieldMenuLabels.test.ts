import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";
import * as escape from "../../../util/escape";

test("sort, filter and gallery cover menus display imported field names as text", () => {
    const items: IMenu[] = [];
    const fields = [{type: "mAsset", name: "A & <B>"}];
    const context = {
        window: {siyuan: {languages: {}}},
        require: (id: string) => {
            if (id.endsWith("/escape")) return escape;
            return {
                Constants: {}, getFieldsByData: () => fields, hasAVCapability: () => true,
                getColIconByType: () => "iconFile", openViewSettingMenu() {},
                Menu: class {
                    addItem(item: IMenu) { items.push(item); }
                    addSeparator() {}
                    open() {}
                },
            };
        },
    };
    const options = {data: {view: {filters: [] as IAVFilter[], sorts: [] as IAVSort[]}}, rect: {}};
    const sort = loadModule<typeof import("./sort")>("src/protyle/render/av/sort.ts", context);
    const filter = loadModule<typeof import("./filter")>("src/protyle/render/av/filter.ts", context);
    const gallery = loadModule<typeof import("./gallery/util")>("src/protyle/render/av/gallery/util.ts", context);
    sort.addSort(options as unknown as Parameters<typeof sort.addSort>[0]);
    filter.addFilter(options as unknown as Parameters<typeof filter.addFilter>[0]);
    gallery.setGalleryCover({
        view: {fields}, nodeElement: {getAttribute: () => ""}, target: {querySelector: () => ({})},
    } as unknown as Parameters<typeof gallery.setGalleryCover>[0]);
    assert.deepEqual(items.filter(item => item.label).map(item => item.label), Array(3).fill("A &amp; &lt;B>"));
});
