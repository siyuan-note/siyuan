import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {compile, Logger} from "sass";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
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
    assert.equal((basic.match(/card__v2-form-field--wide/g) || []).length, 2);
});

test("filter grid declares its own spacing and wide field spans either column count", () => {
    assert.match(style, /&--grid\s*\{[^}]*display: grid;[^}]*gap: 16px;/);
    assert.match(style, /&-field--wide\s*\{\s*grid-column: 1 \/ -1;/);
    const mobile = style.slice(style.indexOf("@media screen and (max-width: 750px)"));
    assert.match(mobile, /&__v2-form--grid\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(style, /&__v2-form\s*\{[^}]*overflow: auto;/);
    assert.match(filter, /height: "70vh"/);
});


test("nested flashcard form sections use the same radius as form controls", () => {
    assert.match(style, /&__v2-filter\s*\{[^}]*border-radius: var\(--b3-border-radius\);/);
    const advanced = style.slice(style.lastIndexOf("&__v2-advanced {"));
    assert.match(advanced, /&-section\s*\{[^}]*border-radius: var\(--b3-border-radius\);/);
});

test("the tag filter searches paths and keeps hidden selections in the query", {skip: !canRunBrowser, timeout: 45000}, async () => {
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
        window: {siyuan: {languages}}, tags: [{id: "a", name: "First"}, {id: "b", name: "Parent / Second"}],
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
        let filterChanges = 0;
        const filter = bind({siyuan: {languages: {tag: "Tags"}}})(document.body, () => { filterChanges++; });
        if (filter.values().tagMatch !== "none") { throw new Error("Saved match mode was not restored"); }
        const checkboxes = document.querySelectorAll<HTMLInputElement>("[data-tag-filter]");
        const search = root.querySelector<HTMLInputElement>("[data-tag-search]");
        const empty = root.querySelector<HTMLElement>("[data-tag-filter-empty]");
        const searchFor = (query: string) => {
            search.value = query;
            search.dispatchEvent(new Event("input", {bubbles: true}));
            search.dispatchEvent(new Event("change", {bubbles: true}));
            return Array.from(checkboxes).filter(box => box.getClientRects().length).map(box => box.dataset.tagFilter);
        };
        const selectTag = (checkbox: HTMLInputElement) => {
            const rect = checkbox.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            if (hit !== checkbox) { throw new Error("Tag checkbox is covered: " + hit?.outerHTML); }
            checkbox.click();
        };
        if (searchFor("first").join() !== "a") { throw new Error("First tag should match its name"); }
        selectTag(checkboxes[0]);
        if (searchFor(" PARENT ").join() !== "b") { throw new Error("Second tag should match its parent path"); }
        selectTag(checkboxes[1]);
        if (searchFor("missing").length || !empty.getClientRects().length) { throw new Error("Missing matches should show the empty state"); }
        if (searchFor("").join() !== "a,b" || empty.getClientRects().length ||
            !Array.from(checkboxes).every(box => box.checked)) { throw new Error("Clearing the search should restore both checked tags"); }
        searchFor("parent");
        if (filterChanges !== 2) { throw new Error("Only selecting the two tags should change the filter"); }
        const match = root.querySelector<HTMLSelectElement>('[data-type="tagMatch"]');
        match.value = "all";
        if (filter.values().tagMatch !== "all") { throw new Error("Match all was not applied"); }
        match.value = "none";
        return JSON.stringify(filter.values());
    }, {html, binding}, css, {width: 520, height: 650, show: false});
    assert.deepEqual(JSON.parse(result), {tagIDs: ["a", "b"], tagScope: "", tagMatch: "none"});
});

test("deck filters union memberships before intersecting other criteria and do not widen empty results", async () => {
    const snippet = source.slice(source.indexOf("const flashcardDeckScope ="), end);
    const requests: string[] = [];
    const {scope, combine} = runInNewContext(transpileModule(snippet +
        "\n({scope: flashcardDeckScope, combine: withFlashcardDeckScope});", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText, {
        fetchSyncPost: async (route: string, request: {reviewSetID: string, options: {includeSuspended: boolean}}) => {
            assert.equal(route, "/api/flashcard/previewReviewSet");
            assert.ok(request.options.includeSuspended);
            requests.push(request.reviewSetID);
            return {code: 0, data: {cardIDs: request.reviewSetID === "empty" ? null : ["shared", request.reviewSetID]}};
        },
    });
    const result = await scope(["first", "second"], 123, () => true);
    const filter = {operator: "predicate", field: "suspended", comparator: "equal", value: true};
    assert.deepEqual(JSON.parse(JSON.stringify(combine({version: 1, root: filter}, result))), {version: 1, root: {
        operator: "and", children: [{operator: "predicate", field: "cardID", comparator: "in", value: ["shared", "first", "second"]}, filter],
    }});
    assert.deepEqual(JSON.parse(JSON.stringify(await scope(["empty"], 123, () => true))), {operator: "not", children: [{operator: "matchAll"}]});
    await scope(["cancelled"], 123, () => false);
    assert.deepEqual(requests, ["first", "second", "empty"]);
});
