import * as assert from "node:assert/strict";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("field visibility preserves view and column identifiers as literal attributes", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({
        fieldVisibility: "src/protyle/render/av/fieldVisibility.ts",
        escape: "src/util/escape.ts",
    });
    const result = await runBrowserCase(async (source) => {
        const viewID = 'view "draft" &amp; review';
        const colId = 'column "draft" &amp; review';
        const escape = {} as typeof import("../../../util/escape");
        new Function("exports", source.escape)(escape);
        const transactions: {id: string; viewIDs: string[]; data: boolean}[] = [];
        const dependencies = {
            "../../../util/fetch": {fetchSyncPost: async () => ({
                code: 0, data: {views: [{id: viewID, name: "Draft & review", type: "table", hidden: false}]},
            })},
            "../../wysiwyg/transaction": {transaction: (_protyle: unknown, operations: typeof transactions) => {
                transactions.push(...operations);
            }},
            "../../../constants": {Constants: {CUSTOM_SY_AV_VIEW: "custom-sy-av-view"}},
            "../../../emoji": {},
            "../../../util/escape": escape,
            "../../../util/setPosition": {setPosition() {}},
            "./viewType": {},
        };
        const fieldVisibility = {} as typeof import("./fieldVisibility");
        new Function("exports", "require", source.fieldVisibility)(fieldVisibility, (name: keyof typeof dependencies) => dependencies[name]);
        const blockElement = document.createElement("div");
        blockElement.dataset.avId = "database";
        blockElement.dataset.nodeId = "block";
        const options = {protyle: {} as IProtyle, blockElement, colId};

        for (const mobile of [false, true]) {
            transactions.length = 0;
            const menuElement = document.createElement("div");
            menuElement.innerHTML = '<div class="b3-menu__items"></div>';
            document.body.replaceChildren(blockElement, menuElement);
            Object.assign(window, {siyuan: {
                languages: {fieldVisibility: "Field visibility", showCol: "Show", hideCol: "Hide", hideInAllViews: "Hide all"},
                menus: {menu: {element: menuElement, resetPosition() {}}},
            }});
            if (mobile) {
                await fieldVisibility.openFieldVisibilityPanel({...options, menuElement, field: {type: "text"} as IAVColumn});
            } else {
                await fieldVisibility.openFieldVisibility({...options, fieldType: "text"});
            }
            const item = menuElement.querySelector<HTMLButtonElement>("[data-field-visibility-view-id]");
            const back = menuElement.querySelector<HTMLElement>('[data-type="editCol"]');
            if (item?.dataset.fieldVisibilityViewId !== viewID || item.attributes.length !== 2 || back?.dataset.id !== colId) {
                throw Error("Field visibility changed the identifier or the shape of its attributes");
            }
            item.click();
            const change = transactions.at(-1);
            if (change?.id !== colId || change.viewIDs.length !== 1 || change.viewIDs[0] !== viewID || !change.data) {
                throw Error("Toggling visibility did not use the original view and column identifiers");
            }
        }
        return "field visibility attributes verified";
    }, sources);
    assert.match(result, /field visibility attributes verified/);
});
