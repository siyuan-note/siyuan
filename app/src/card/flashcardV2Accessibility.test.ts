import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {flashcardV2FlagIcon} from "./flashcardV2Flag";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

test("the leading flag is a named native menu button on the wide table", () => {
    const line = source.split("\n").find(item => item.includes('data-type="flag"') && item.includes('data-menu="true"'));
    const html = runInNewContext("`" + line + "`", {
        result: {card: {flag: 2}}, flagDefinitions: [], escapeAttr,
        flashcardV2FlagLabel: () => 'Study "later"', flashcardFlagStyle: () => "",
        flashcardV2FlagIcon,
        window: {siyuan: {languages: {flashcardFlag: "Flag"}}},
    });
    assert.match(html, /^<button type="button" data-type="flag"/);
    assert.match(html, /aria-haspopup="menu"/);
    assert.match(html, /data-position="north"/);
    assert.match(html, /aria-label="Flag - Study &quot;later&quot;"/);
    assert.match(html, /block__icon--show block__icon--touch/);
    assert.match(html, /xlink:href="#iconFlagFilled"/);
    assert.match(html, /<\/button>/);
    const row = source.indexOf("const renderManagedCard =");
    const leading = source.slice(source.indexOf('<span class="card__v2-managed-leading">', row),
        source.indexOf('<span class="card__v2-managed-main">', row));
    assert.ok(leading.includes(line));
    assert.doesNotMatch(leading, /iconRiffCard/);
    const css = readFileSync("src/assets/scss/business/_card.scss", "utf8");
    assert.match(css, /\.card__v2-managed-leading > button:focus-visible,/);
    assert.match(css, /\.card__manage-row-actions > button:focus-visible\s*\{\s*@include mixin\.focus-ring\(2px, -2px\)/);
});

test("direct flag menus clear a visible tooltip before positioning", () => {
    const sessionSource = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const dismiss = /if \(!isMobile\(\)\) \{\s*hideTooltip\(\);\s*}\s*toggleMenu\(/;
    for (const block of [source.slice(source.indexOf('if (type === "flag" && selectedCard)')),
        sessionSource.slice(sessionSource.indexOf("const openCurrentFlagMenu"))]) {
        assert.match(block.slice(0, block.indexOf("build:")), dismiss);
    }
});

test("tag checkboxes announce escaped complete paths while retaining mixed and checked states", () => {
    const script = source.slice(source.indexOf("const flashcardTagPath ="),
        source.indexOf("const flashcardTagDescendants ="));
    for (const mobile of [false, true]) {
        const html = runInNewContext(transpileModule(`${script}\nrenderFlashcardTagChoices(tags, selected, mixed);`, {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText, {
            tags: [{id: "parent", name: 'Root "a"'}, {id: "child", name: "Same", parentID: "parent"},
                {id: "other", name: "Same"}],
            selected: new Set(["other"]), mixed: new Set(["child"]),
            escapeAttr, escapeHtml: escapeAttr, isMobile: () => mobile,
            window: {siyuan: {languages: {edit: "Edit"}}},
        });
        assert.match(html, /value="child" aria-label="Root &quot;a&quot; \/ Same" aria-checked="mixed"/);
        assert.match(html, /value="other" aria-label="Same" aria-checked="true" checked/);
        assert.doesNotMatch(html, /tabindex="-1"/);
    }
});

test("flashcard tag deletion is a named action in tag management and single-card editing", () => {
    const script = source.slice(source.indexOf("const flashcardTagPath ="),
        source.indexOf("const flashcardTagDescendants ="));
    const code = transpileModule(`${script}\nrenderFlashcardTagChoices(tags, new Set(), new Set(), definitionsOnly, "", canDelete);`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const [definitionsOnly, canDelete] of [[false, false], [false, true], [true, true]]) {
        const html = runInNewContext(code, {
            tags: [{id: "tag", name: 'Tag "name"'}], definitionsOnly, canDelete,
            escapeAttr, escapeHtml: escapeAttr, isMobile: () => false,
            window: {siyuan: {languages: {edit: "Edit", delete: "Delete"}}},
        });
        assert.equal(html.includes('data-type="deleteTag"'), canDelete);
        assert.equal(html.includes('type="checkbox"'), !definitionsOnly);
        if (canDelete) {
            assert.match(html, /<button type="button" data-type="deleteTag"[^>]* aria-label="Delete" aria-description="Tag &quot;name&quot;"/);
        }
    }
});
