import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "typescript";
import {escapeHtmlTextAndAttr} from "../util/escape";

const {outputText} = transpileModule(readFileSync(__dirname + "/mirrors.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
});
const api: Partial<typeof import("./mirrors")> = {};
runInNewContext(outputText, {
    exports: api,
    require(name: string) {
        switch (name) {
            case "../util/escape": return {escapeHtmlTextAndAttr};
            case "../util/pathName": return {getNotebookName: () => "Notebook"};
            default: throw new Error(name);
        }
    },
    window: {siyuan: {languages: {
        searchOtherMirrors: "Other mirrors (${x})",
        searchResultCount: "${y} results in ${x} documents",
        findInDoc: "${y} blocks in ${x} documents",
        matchDoc: "${x} documents",
    }}},
});

test("database mirror controls keep the representative highlight and identify each document", () => {
    const item = {content: "<mark>Giffgaff</mark>", type: "NodeAttributeView"};
    const entries = [{id: "other", rootID: "doc", box: "box", hPath: '/<Title & "quotes">'}];
    const html = api.renderSearchResultContent(item, entries);
    assert.match(html, /<mark>Giffgaff<\/mark>/);
    assert.match(html, /data-type="search-mirrors" aria-expanded="false"/);
    assert.match(html, /Other mirrors \(1\)/);
    assert.match(html, /class="search__mirror-list fn__none"/);
    assert.match(html, /data-mirror-id="other" data-root-id="doc" data-notebook-id="box"/);
    assert.match(html, /Notebook\/&lt;Title &amp; &quot;quotes&quot;&gt;/);
    assert.doesNotMatch(api.renderSearchResultContent(item, []), /search-mirrors/);
    assert.doesNotMatch(api.renderSearchResultContent({...item, type: "NodeParagraph"}, entries), /search-mirrors/);
});

test("mirror expansion updates the arrow and accessibility state", () => {
    let hidden = true;
    const classes = new Set<string>();
    const attributes = new Map<string, string>();
    const target = {
        nextElementSibling: {classList: {toggle: () => hidden = !hidden}},
        querySelector: () => ({classList: {toggle(name: string, expanded: boolean) {
            return expanded ? classes.add(name) : classes.delete(name);
        }}}),
        setAttribute: (name: string, value: string) => attributes.set(name, value),
    };
    api.toggleSearchMirrors(target as unknown as HTMLElement);
    assert.equal(hidden, false);
    assert.equal(attributes.get("aria-expanded"), "true");
    assert.equal(classes.has("b3-list-item__arrow--open"), true);
    api.toggleSearchMirrors(target as unknown as HTMLElement);
    assert.equal(hidden, true);
    assert.equal(attributes.get("aria-expanded"), "false");
    assert.equal(classes.has("b3-list-item__arrow--open"), false);
});

test("search counts distinguish database groups from block and document searches", () => {
    const counts = {matchedBlockCount: 4, matchedRootCount: 3, pageCount: 2};
    assert.equal(api.getSearchResultCountText(counts, true), "4 results in 3 documents");
    assert.equal(api.getSearchResultCountText(counts), "4 blocks in 3 documents");
    assert.equal(api.getSearchResultCountText({...counts, docMode: true}, true), "3 documents");
});
