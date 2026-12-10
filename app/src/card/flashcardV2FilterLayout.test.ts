import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {compile, Logger} from "sass";
import {ScriptTarget, transpileModule} from "typescript";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {escapeAttr, escapeHtml} from "../util/escape";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const start = source.indexOf("const openFlashcardV2ManagementFilter =");
const end = source.indexOf("const flashcardV2ManagementPageSize", start);
assert.ok(start > 0 && end > start);
const filter = source.slice(start, end);
const basic = filter.slice(filter.indexOf("content: `"), filter.indexOf("</div><details"));
const style = readFileSync("src/assets/scss/business/_card.scss", "utf8");

test("filter template keeps related fields together in DOM navigation order", () => {
    assert.deepEqual([...basic.matchAll(/data-filter="([^"]+)"|data-type="(flagFilter)"|(flashcardTagFilterFields)\(options.tags/g)]
        .map(match => match[1] || match[2] || match[3]), [
        "content", "notebookID", "path", "sourceType", "templateID", "flashcardTagFilterFields", "flagFilter", "presetID",
        "generationStatus", "reviewState", "editLater", "priority", "suspended", "buried", "dueFrom", "dueTo",
    ]);
    assert.match(basic, /<label class="b3-label card__v2-form-field--wide">[^\n]+data-filter="content"/);
    assert.equal((basic.match(/card__v2-form-field--wide/g) || []).length, 1);
});

test("filter grid declares its own spacing and wide field spans either column count", () => {
    assert.match(style, /&--grid\s*\{[^}]*display: grid;[^}]*gap: 16px;/);
    assert.match(style, /&-field--wide\s*\{\s*grid-column: 1 \/ -1;/);
    const mobile = style.slice(style.indexOf("@media screen and (max-width: 750px)"));
    assert.match(mobile, /&__v2-form--grid\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(style, /&__v2-form\s*\{[^}]*overflow: auto;/);
    assert.match(filter, /height: "70vh"/);
});

test("the deck tag controls restore the match mode and remain interactive", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const bindStart = source.indexOf("const bindFlashcardTagFilter =");
    const renderer = source.slice(source.indexOf("const flashcardTagFilterFields ="), bindStart);
    const render = transpileModule(renderer + '\nflashcardTagFilterFields(tags, {tagMatch: "none"});', {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const binding = transpileModule(source.slice(bindStart, source.indexOf("\n};", bindStart) + 3), {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const html = runInNewContext(render, {
        window: {siyuan: {languages}}, tags: [{id: "a", name: "First"}, {id: "b", name: "Second"}],
        flashcardTagPath: (tag: {name: string}) => tag.name, flashcardV2DisclosureIcon: "", escapeAttr, escapeHtml,
    });
    const css = compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (fixture, styles) => {
        document.head.appendChild(document.createElement("style")).textContent = styles;
        document.body.innerHTML = '<div class="b3-dialog__content card__v2-form"><div class="card__v2-filter-fields">' +
            fixture.html + "</div></div>";
        const [root] = document.querySelectorAll("details");
        root.open = true;
        const bind = new Function("window", fixture.binding + "\nreturn bindFlashcardTagFilter;");
        const filter = bind({siyuan: {languages: {tag: "Tags"}}})(document.body);
        if (filter.values().tagMatch !== "none") { throw new Error("Saved match mode was not restored"); }
        const checkboxes = document.querySelectorAll<HTMLInputElement>("[data-tag-filter]");
        for (const checkbox of checkboxes) {
            const rect = checkbox.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            if (hit !== checkbox) { throw new Error("Tag checkbox is covered: " + hit?.outerHTML); }
            checkbox.click();
        }
        const match = root.querySelector<HTMLSelectElement>('[data-type="tagMatch"]');
        match.value = "all";
        if (filter.values().tagMatch !== "all") { throw new Error("Match all was not applied"); }
        match.value = "none";
        return JSON.stringify(filter.values());
    }, {html, binding}, css, {width: 520, height: 650, show: false});
    assert.deepEqual(JSON.parse(result), {tagIDs: ["a", "b"], tagScope: "", tagMatch: "none"});
});
