import * as assert from "node:assert/strict";
import {test} from "node:test";
import {compileModule, evaluateModule} from "../testSupport/loadModule";

const source = compileModule("src/menus/protyle.ts");

test("editor menus bind document values as plain text on desktop and mobile", () => {
    const value = 'sample &amp; "A" <1>';
    const block = {
        getAttribute: () => value, textContent: "anchor",
        querySelector: () => ({getAttribute: () => value, hasAttribute: () => false}),
    } as unknown as HTMLElement;
    const editor = {disabled: false, app: {}} as IProtyle;
    const bind = (item: IMenu) => {
        assert.equal(item.label.includes(value), false);
        const fields = Array.from(item.label.matchAll(/<textarea\b/g), () => ({value: "", addEventListener() {}}));
        item.bind({
            style: {}, addEventListener() {}, querySelector: () => fields[0], querySelectorAll: () => fields,
        } as unknown as HTMLElement);
        assert.equal(fields[0].value, value);
        return fields;
    };
    for (const mobile of [false, true]) {
        const menu = {remove() {}, element: {setAttribute() {}}};
        const captured = new Error("first menu item captured");
        let first: IMenu;
        const api = evaluateModule<typeof import("./protyle")>(source, {
            window: {siyuan: {menus: {menu}, languages: {}}},
            require: () => ({
                Constants: {}, isMobile: () => mobile, hasClosestBlock: () => block, hideElements() {},
                getImageTitle: () => "title", getHostCapabilities: () => ({}), openMenu: (): IMenu[] => [],
                getAssetShareItem: (): undefined => undefined,
                MenuItem: class {
                    constructor(item: IMenu) {
                        first = item;
                        throw captured;
                    }
                },
            }),
        });
        assert.throws(() => api.fileAnnotationRefMenu(editor, block), captured);
        assert.equal(bind(first)[1].value, "anchor");
        assert.throws(() => api.imgMenu(editor, null, block, {clientX: 0, clientY: 0}), captured);
        assert.equal(bind(first)[1].value, "title");
        bind(api.iframeMenu(editor, block)[0]);
        for (const type of ["NodeVideo", "NodeAudio"]) {
            bind(api.videoMenu(editor, block, type)[0]);
        }
    }
});
