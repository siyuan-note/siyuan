import * as assert from "node:assert/strict";
import {test} from "node:test";
import {ScriptTarget} from "../../testSupport/typescript.mjs";
import {loadModule} from "../../testSupport/loadModule";
const {createMockRequire} = require("../../../tests/fixtures/mockModules.cjs");

const {isEmptyTabPlaceholder} = loadModule<typeof import("./tabsList")>("src/protyle/wysiwyg/tabsList.ts", {
    require: createMockRequire({
        "../../constants": {Constants: {CUSTOM_SY_TABS_WRAP: "custom-sy-tabs-wrap"}},
        "../render/tabsRender": {},
        "../render/listMindmap/model": {},
        "../render/listMindmap/preferences": {},
    }),
}, ScriptTarget.ES2021);

const paragraph = (attrs: Record<string, string>, text = "", rich = false) => ({
    attributes: Object.entries(attrs).map(([name, value]) => ({name, value})),
    getAttribute: (name: string) => attrs[name],
    querySelector: () => ({textContent: text, querySelector: () => rich ? {} : null}),
}) as unknown as Element;

test("only untouched conversion placeholders can be omitted when restoring a list", () => {
    assert.equal(isEmptyTabPlaceholder(paragraph({})), false);
    assert.equal(isEmptyTabPlaceholder(paragraph({"tabs-placeholder": "true"})), true);
    assert.equal(isEmptyTabPlaceholder(paragraph({"tabs-placeholder": "true"}, "12")), false);
    assert.equal(isEmptyTabPlaceholder(paragraph({"tabs-placeholder": "true"}, "", true)), false);
    for (const name of ["custom-test", "name", "alias", "memo", "bookmark", "style", "refcount"]) {
        assert.equal(isEmptyTabPlaceholder(paragraph({"tabs-placeholder": "true", [name]: "kept"})), false);
    }
});
