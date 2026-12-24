import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";
import * as escape from "../../../util/escape";
import * as capabilities from "./capabilities";
import {DOMFixture} from "./testDOM";

const id = 'group &quot; "main" <1>';
const field = 'field "A" &amp; B';
const group = {
    id, groupHidden: 0, groupKey: {id: field, type: "select"},
    groupValue: {type: "select", mSelect: [{content: "A"}]},
};
const imports = {
    ...escape, ...capabilities,
    getAVColorStyle: () => "",
    updateHotkeyTip: () => "",
    isCurrentAVRender: () => true,
    captureAVCardRenderState: () => ({query: "", virtualData: {}}),
    getAVCardHTML: () => "",
};
const environment = {
    window: {siyuan: {languages: {}}},
    require: () => new Proxy(imports, {get: (target, key: keyof typeof imports) => target[key] || ((): undefined => undefined)}),
};

test("table and gallery fold controls preserve the literal group ID", () => {
    const {getGroupTitleHTML} = loadModule<typeof import("./render")>("src/protyle/render/av/render.ts", environment);
    const {body} = new DOMFixture();
    body.innerHTML = getGroupTitleHTML(group as IAVView, 1);
    assert.equal(body.querySelector('[data-type="av-group-fold"]').dataset.id, id);
});

test("kanban groups, previous groups and menu fields preserve literal identifiers", async () => {
    const {renderKanban} = loadModule<typeof import("./kanban/render")>("src/protyle/render/av/kanban/render.ts", environment);
    const {body} = new DOMFixture();
    body.innerHTML = '<div class="av__kanban">Loading</div>';
    await renderKanban({
        blockElement: body as unknown as HTMLElement,
        protyle: {options: {}} as IProtyle,
        renderAll: false,
        data: {viewType: "kanban", view: {fields: [group.groupKey], group: {field},
            groups: [group, {...group, id: "next"}]}} as unknown as IAV,
    });
    const columns = body.querySelectorAll(".av__kanban-group");
    assert.equal(columns[0].dataset.groupId, id);
    assert.equal(columns[0].dataset.previousGroupId, "");
    assert.equal(columns[1].dataset.previousGroupId, id);
    assert.equal(columns[0].querySelector(".av__body").dataset.groupId, id);
    const menu = columns[0].querySelector('[data-type="av-kanban-group-more"]');
    assert.equal(menu.dataset.groupId, id);
    assert.equal(menu.dataset.colId, field);
});

test("row action buttons share escaped row and group identifiers", () => {
    const gutter = readFileSync("src/protyle/gutter/index.ts", "utf8");
    const attributes = gutter.split("const rowAttributes = `")[1].split("`")[0];
    assert.ok(attributes.includes('data-row-id="${escapeHtmlTextAndAttr(rowElement.dataset.id)}"'));
    assert.ok(attributes.includes('data-group-id="${escapeHtmlTextAndAttr(bodyElement.dataset.groupId || "")}"'));
    for (const type of ["NodeAttributeViewRow", "NodeAttributeViewRowMenu"]) {
        assert.ok(gutter.includes('data-type="' + type + '" ${rowAttributes}'));
    }
});

test("relation and rollup references preserve literal block IDs", () => {
    const {genAVRelationHTML, genAVValueHTML} = loadModule<typeof import("./attributeValue")>("src/protyle/render/av/attributeValue.ts", environment);
    const {body} = new DOMFixture();
    const block = {type: "block", block: {id, content: "Title"}} as IAVCellValue;
    body.innerHTML = genAVRelationHTML(block, field);
    assert.equal(body.querySelector("[data-block-id]").dataset.blockId, id);
    assert.equal(body.querySelector("[data-row-id]").dataset.rowId, field);
    assert.equal(body.querySelector('[data-type="block-ref"]').dataset.id, id);
    body.innerHTML = genAVValueHTML({type: "rollup", rollup: {contents: [block]}} as IAVCellValue);
    assert.equal(body.querySelector('[data-type="block-ref"]').dataset.id, id);
});
