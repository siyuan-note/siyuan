import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("tag click preference, Alt and combined search work independently", () => {
    const {tagClickAction} = loadModule<typeof import("./tagNavigation")>("src/util/tagNavigation.ts", {require: () => ({})});
    assert.equal(tagClickAction(false, false, false), "search");
    assert.equal(tagClickAction(false, true, false), "backlinks");
    assert.equal(tagClickAction(true, false, false), "backlinks");
    assert.equal(tagClickAction(true, true, false), "search");
    for (const preference of [true, false]) {
        assert.equal(tagClickAction(preference, false, true), "combine");
    }
});

test("only new inline tags in editable ordinary notebooks receive a pre-reference", () => {
    const editor = {tagAsRef: false};
    const {newTagHTML} = loadModule<typeof import("../protyle/util/tagReference")>("src/protyle/util/tagReference.ts", {
        window: {siyuan: {config: {editor}}},
        require: () => ({
            isEncryptedBox: (id: string) => id === "locked",
            escapeHtmlTextAndAttr: (text: string) => text.replaceAll('"', "&quot;"),
            buildSemanticInlineHTML: (_type: string, text: string) => '<span data-type="tag">' + text + "</span>",
        }),
    });
    const protyle = {notebookId: "ordinary"} as IProtyle;
    const render = () => newTagHTML(protyle, 'a/"b"');
    const original = render();
    assert.doesNotMatch(original, /pre-block-ref/);
    editor.tagAsRef = true;
    assert.match(render(), /data-type="tag pre-block-ref" data-notebook="ordinary"/);
    assert.match(render(), /data-target="a\/&quot;b&quot;"/);
    protyle.disabled = true;
    assert.equal(render(), original);
    protyle.disabled = false;
    protyle.notebookId = "locked";
    assert.equal(render(), original);
});
