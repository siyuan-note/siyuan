import * as assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const membership = source.slice(source.indexOf("const openFlashcardV2Membership ="),
    source.indexOf("const basicSourceDirection ="));

test("automatic membership uses complete translated copy without changing operation values", () => {
    assert.match(membership, /<option value="automatic">\$\{lang\.flashcardMembershipAutomatic\}/);
    assert.match(membership, /data-type="automaticTip" class="b3-label__text ft__on-surface fn__none"/);
    assert.match(membership, /\$\{lang\.flashcardMembershipAutomaticTip\}/);
    const keys = ["flashcardMembershipAutomatic", "flashcardMembershipAutomaticTip", "flashcardSingleDeckRuleTip",
        "flashcardDeckAction", "flashcardSelectedDecks", "flashcardAddToDecks", "flashcardRemoveFromDecks"];
    for (const filename of readdirSync("appearance/langs").filter(name => name.endsWith(".json"))) {
        const lang = JSON.parse(readFileSync(`appearance/langs/${filename}`, "utf8"));
        for (const key of keys) {
            assert.equal(typeof lang[key], "string", `${filename}: ${key}`);
            assert.ok(lang[key].length > 0);
            assert.doesNotMatch(lang[key], /[.。।]$/);
        }
        assert.notEqual(lang.flashcardMembershipAutomatic, lang.default);
        assert.equal(lang.flashcardSelectedDecks.split("${x}").length, 2, filename);
        if (filename === "zh-CN.json" || filename === "zh-TW.json") {
            assert.equal(lang.flashcardSelectedDecks.replace("${x}", "2"),
                filename === "zh-CN.json" ? "已选 2 个卡包" : "已選 2 個卡包");
        }
    }
});

test("automatic membership explanation appears only for automatic mode and follows changes", () => {
    const start = membership.indexOf("        const updateSelection =");
    const end = membership.indexOf("        const search =", start);
    const code = transpileModule(membership.slice(start, end), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    let change: () => void;
    let decks: string[] = [];
    const mode = {value: "include", options: [{textContent: ""}, {textContent: ""}, {disabled: false}],
        addEventListener: (event: string, listener: () => void) => {
            assert.equal(event, "change");
            change = listener;
        }};
    const hidden = new Map<string, boolean>();
    const tip = (key: string) => ({classList: {toggle: (name: string, force: boolean) => {
        assert.equal(name, "fn__none");
        hidden.set(key, force);
    }}});
    const confirm = {disabled: true};
    const count = {textContent: ""};
    runInNewContext(code, {window: {siyuan: {config: {lang: "en"}}}, modeSelect: mode, automaticTip: tip("automatic"), singleDeckTip: tip("single"),
        opening: false, selected: () => decks, count, lang: languages, buttons: [{}, confirm], list: {addEventListener() {}}});
    for (const size of [0, 1, 2, 1, 0]) {
        decks = ["a", "b"].slice(0, size);
        for (const value of ["automatic", "exclude", "include"]) {
            mode.value = value;
            change();
            assert.equal(count.textContent, `Decks · ${size} selected`);
            assert.equal(mode.options[0].textContent, size > 1 ? "Add to decks" : "Add to deck");
            assert.equal(mode.options[1].textContent, size > 1 ? "Remove from decks" : "Remove from deck");
            assert.equal(mode.options[2].disabled, size !== 1);
            assert.equal(hidden.get("automatic"), value !== "automatic" || size !== 1);
            assert.equal(hidden.get("single"), size < 2);
            assert.equal(confirm.disabled, !size || (value === "automatic" && size !== 1));
        }
    }
});
