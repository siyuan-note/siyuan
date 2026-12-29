import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compile, Logger} from "sass";
import {FLASHCARD_SLASH_TYPES} from "../../card/flashcardV2AuthoringTypes";
import {canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";
import {ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {escapeAttr, escapeHtml} from "../../util/escape";

const extend = readFileSync("src/protyle/hint/extend.ts", "utf8");
const index = readFileSync("src/protyle/hint/index.ts", "utf8");
const languages = JSON.parse(readFileSync("appearance/langs/zh-CN.json", "utf8"));
const definitions = extend.slice(extend.indexOf("FLASHCARD_SLASH_TYPES.map("), extend.indexOf("})) : []), {", extend.indexOf("FLASHCARD_SLASH_TYPES.map(")) + 3);
const renderer = extend.slice(extend.indexOf("const getHotkeyAccelerator ="), extend.indexOf("export const getBuiltinSlashMenuItems"));
const entries: IHintData[] = runInNewContext(transpileModule(renderer + "\n" + definitions +
    ".map(item => ({id: item.id, value: item.value, filter: item.filter, html: genSlashMenuEntryHTML(item)}));", {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText, {FLASHCARD_SLASH_TYPES, window: {siyuan: {languages}}, escapeHtml});

test("all flashcard slash commands keep their labels, icon, aliases and action without persistent descriptions", () => {
    assert.equal(entries.length, FLASHCARD_SLASH_TYPES.length);
    entries.forEach((item, i) => {
        const expected = FLASHCARD_SLASH_TYPES[i];
        assert.equal(item.id, expected.id);
        assert.equal(item.value, "flashcard:" + expected.mode);
        assert.deepEqual(Array.from(item.filter), [languages[expected.label], languages.riffCard, "flashcard"]);
        assert.match(item.html, /#iconRiffCard/);
        assert.ok(item.html.includes(languages[expected.label]));
        assert.doesNotMatch(item.html, /b3-list-item__meta/);
    });
});

test("flashcard slash rows have equal heights through keyboard selection", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const menuStart = index.indexOf("let hintsHTML = ");
    const menuEnd = index.indexOf("\n    }", menuStart);
    assert.ok(menuStart >= 0 && menuEnd > menuStart);
    const html = runInNewContext("(function () {" + index.slice(menuStart, menuEnd) + "}).call({source: 'hint'})", {
        data: entries, getSlashEntryKey: (item: IHintData) => item.id, escapeAttr,
    });
    const nav = readFileSync("src/util/upDownHint.ts", "utf8");
    const keyboard = nav.slice(0, nav.indexOf("export const UD")).replaceAll("export const", "const");
    const script = transpileModule(keyboard + "\nreturn upDownHint;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const css = compile("src/assets/scss/base.scss", {logger: Logger.silent}).css +
        readFileSync("appearance/themes/daylight/theme.css", "utf8");
    const result = await runBrowserCase(async (fixture, styles) => {
        document.head.appendChild(document.createElement("style")).textContent = styles;
        document.body.innerHTML = '<div class="protyle-hint b3-list b3-list--background" style="position: relative; width: 360px">' + fixture.html + "</div>";
        const list = document.querySelector(".protyle-hint > div");
        const rows = Array.from(list.querySelectorAll<HTMLButtonElement>("button.b3-list-item"));
        const heights = () => rows.map(row => row.getBoundingClientRect().height);
        const original = heights();
        const move = new Function(fixture.script)();
        const selected: string[] = [];
        for (let i = 0; i < rows.length; i++) {
            const focused = list.querySelector<HTMLButtonElement>(".b3-list-item--focus");
            selected.push(focused.dataset.id);
            if (heights().some((height, j) => height !== original[j])) {
                throw new Error("Keyboard focus changed a row height");
            }
            const event = new KeyboardEvent("keydown", {key: "ArrowDown", cancelable: true});
            move(list, event);
            if (!event.defaultPrevented) {
                throw new Error("ArrowDown was not handled");
            }
        }
        return JSON.stringify({original, selected});
    }, {html, script}, css, {width: 440, height: 300, show: false});
    const parsed = JSON.parse(result);
    assert.ok(parsed.original[0] > 0);
    assert.deepEqual(parsed.original, entries.map(() => parsed.original[0]));
    assert.deepEqual(parsed.selected, FLASHCARD_SLASH_TYPES.map(item => item.id));
});

