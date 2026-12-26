import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {transpileModule} from "../../testSupport/typescript.mjs";
import {createMobileBarsState, reduceMobileBarsState} from "../../mobile/util/mobileBarsState";

const source = readFileSync(`${__dirname}/onGet.ts`, "utf8");
const code = transpileModule(source.slice(source.indexOf("export const disabledProtyle = "),
    source.indexOf("const focusElementById = ")).replace(/export /g, ""), {}).outputText;

for (const enable of [false, true]) {
    test(`${enable ? "unlocking" : "locking"} pauses mobile bars before readonly layout changes`, () => {
        for (const current of [false, true]) {
            let state = {...createMobileBarsState(300), readingBarsOffset: 12};
            let pauses = 0;
            let layoutChanges = 0;
            let tableClears = 0;
            let legacyClears = 0;
            let titleEnables = 0;
            let bodyEnables = 0;
            let relatedUpdates = 0;
            const changeLayout = () => {
                layoutChanges++;
                state = reduceMobileBarsState(state, {type: "scroll", scrollTop: state.scrollTop + 6});
            };
            const protyle = {
                id: "readonly-editor",
                disabled: enable,
                element: {getAttribute: (): null => null, contains: () => false},
                contentElement: {removeAttribute() {}},
                databaseAttributePanel: {updateReadonly: changeLayout},
                wysiwyg: {
                    tableControl: {clear: () => tableClears++},
                    element: {
                        setAttribute() {}, style: {},
                        querySelectorAll: (selector: string) => {
                            if (selector === ".table__select") return [{removeAttribute: (name: string) => { assert.equal(name, "style"); legacyClears++; }}];
                            if (selector === '[contenteditable="false"][spellcheck]') return [
                                {closest: () => true, setAttribute: () => titleEnables++},
                                {closest: () => false, setAttribute: () => bodyEnables++},
                            ];
                            return [];
                        },
                    },
                },
            };
            const exports: {enable?: () => void, disable?: () => void} = {};
            runInNewContext(code + "\nexports.enable = () => enableProtyle(protyle);" +
                "\nexports.disable = () => disabledProtyle(protyle);", {
                exports, protyle, document: {activeElement: null},
                window: {siyuan: {mobile: {editor: {protyle: current ? protyle : {}}}, menus: {menu: {remove() {}}}}},
                pauseMobileBarsScroll: () => {
                    pauses++;
                    state = reduceMobileBarsState(state, {type: "set-programmatic-scrolling", active: true});
                },
                hideElements() {}, updateMobileTitleReadonly() {}, disabledWYSIWYG() {},
                syncRelatedAVEditor: (id: string) => { assert.equal(id, protyle.id); relatedUpdates++; },
                refreshCalendarReadonly() {}, refreshTimelineReadonly() {}, hideTooltip() {}, isMobile: () => true,
                isIPhone: () => false, isAndroid: () => true,
            });
            (enable ? exports.enable : exports.disable)();
            assert.equal(layoutChanges, 1);
            assert.equal(relatedUpdates, 1);
            assert.equal(tableClears, 1, "readonly transition clears managed table selection and pending drags");
            assert.equal(legacyClears, 1, "readonly transition clears the legacy table rectangle");
            assert.equal(titleEnables, 0, "synthetic title backlink carriers are never editable body blocks");
            assert.equal(bodyEnables, enable ? 1 : 0);
            assert.equal(pauses, current ? 1 : 0);
            assert.equal(state.readingBarsOffset, current ? 12 : 18);
            (enable ? exports.enable : exports.disable)();
            assert.equal(pauses, current ? 1 : 0, "unchanged readonly state does not restart the pause");
            assert.equal(tableClears, 1, "unchanged readonly state preserves subsequent selections");
            assert.equal(legacyClears, 1);
            assert.equal(relatedUpdates, 2, "each explicit readonly synchronization updates related hosts");
            if (current) {
                state = reduceMobileBarsState(state, {type: "set-programmatic-scrolling", active: false});
                state = reduceMobileBarsState(state, {type: "scroll", scrollTop: state.scrollTop + 10});
                assert.equal(state.readingBarsOffset, 22, "ordinary scrolling resumes after the layout settles");
            }
        }
    });
}
