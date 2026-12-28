import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, getNameOfDeclaration, isObjectLiteralExpression, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {shouldResetBottomBacklinkPanel} from "./editorRuntimeState";

const {parse} = require("ifdef-loader/preprocessor");
const sourceFor = (file: string, mobile: boolean) => createSourceFile(file,
    parse(readFileSync(`src/config/tabs/${file}`, "utf8"), {BROWSER: true, MOBILE: mobile}, false, true));
const compile = (source: string) => transpileModule(source, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;

for (const mobile of [false, true]) {
    test(`backlink settings include the bottom panel switch and a font size slider (mobile=${mobile})`, () => {
        const source = sourceFor("editorTab.ts", mobile);
        const registration = source.statements.find(node => node.getText(source).startsWith("const registerEditorBidirectionalGroup ="));
        assert.ok(registration);
        const switches: string[] = [];
        type RangeSpec = {min: number; max: number; step: number; includeZero?: boolean};
        const ranges = new Map<string, RangeSpec>();
        const group = new Proxy({}, {get: (_, kind: string) => (id: string, spec: RangeSpec) => {
            if (kind === "switch") switches.push(id);
            if (kind === "range") ranges.set(id, spec);
        }});
        runInNewContext(compile(registration.getText(source)) + "\nregisterEditorBidirectionalGroup(tab);", {
            tab: {group: () => group}, isMobile: () => mobile,
            Constants: {EDITOR_FONT_SIZE_MIN: 9, EDITOR_FONT_SIZE_MAX: 72},
            window: {siyuan: {languages: new Proxy({}, {get: (_, key) => String(key)})}},
        });
        assert.equal(switches.filter(id => id === "editor.backlinkShowBottom").length, 1);
        const slider = ranges.get("editor.backlinkFontSize");
        assert.ok(slider);
        assert.equal(slider.min, 9);
        assert.equal(slider.max, 72);
        assert.equal(slider.step, 1);
        assert.equal(slider.includeZero, true);
    });

    test(`tag reference setting refreshes open panels on the active platform (mobile=${mobile})`, () => {
        const source = sourceFor("editorRuntime.ts", mobile);
        let effect: string;
        const visit = (node: import("../../testSupport/typescript.mjs").Node) => {
            if (isObjectLiteralExpression(node) && node.properties.some(property => property.getText(source) === 'name: "tag-backlinks"')) {
                effect = node.getText(source);
            }
            node.forEachChild(visit);
        };
        visit(source);
        const calls: string[] = [];
        const panel = (id: string) => ({refreshTagScope: () => calls.push(id)});
        const action = runInNewContext(compile(`const action = ${effect};`) + "\naction;", {
            getMobileBacklinkPanels: () => [panel("mobile")],
            getAllModels: () => ({backlink: [panel("desktop")]}),
        });
        assert.equal(action.changed({tagAsRef: true}, {tagAsRef: true}), false);
        assert.equal(action.changed({tagAsRef: true}, {tagAsRef: false}), true);
        action.apply();
        assert.deepEqual(calls, [mobile ? "mobile" : "desktop"]);
    });

    test(`bottom backlink settings update the active platform and await mobile saves (mobile=${mobile})`, async () => {
        const source = sourceFor("editorRuntime.ts", mobile);
        let applySource: string;
        const visit = (node: import("../../testSupport/typescript.mjs").Node) => {
            if (isObjectLiteralExpression(node) && node.properties.some(property =>
                property.getText(source) === 'name: "backlink-panel"')) {
                const property = node.properties.find(item => getNameOfDeclaration(item)?.getText(source) === "apply");
                applySource = property.getText(source).slice("apply:".length);
            }
            node.forEachChild(visit);
        };
        visit(source);
        assert.ok(applySource);
        let saved: () => void;
        const pending = new Promise<void>(resolve => { saved = resolve; });
        const calls: string[] = [];
        const apply = runInNewContext(compile(`const apply = ${applySource};`) + "\napply;", {
            shouldResetBottomBacklinkPanel,
            updateMobileBottomBacklinkPanel: (_protyle: unknown, reset: boolean) => {
                calls.push(`mobile:${reset}`);
                return pending;
            },
            getAllModels: () => ({editor: [{updateBacklinkPanel: (reset: boolean) => calls.push(`desktop:${reset}`)}]}),
        });
        const current = {backlinkExpandCount: 0, backmentionExpandCount: 0};
        const result = apply(current, {...current, backlinkExpandCount: 1});
        assert.deepEqual(calls, [mobile ? "mobile:true" : "desktop:true"]);
        if (mobile) assert.equal(result, pending);
        saved();
        await result;
    });
}
