import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compile, Logger} from "sass";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const script = source.slice(source.indexOf("const flashcardTagPath ="), source.indexOf("const renderFlashcardTagChoices =")) +
    source.slice(source.indexOf("const renderFlashcardInheritedTags ="), source.indexOf("const openFlashcardV2Tags ="));
const context: Record<string, any> = {
    escapeHtml: (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    escapeAttr: (value: string) => value,
    isMobile: () => context.mobile,
    window: {siyuan: {languages: {flashcardDirectTagsTip: "Direct tags only", flashcardInheritedTags: "Inherited", empty: "Empty"}}},
};
runInNewContext(transpileModule(`${script}\nthis.render = renderFlashcardInheritedTags;`, {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText, context);
test("inherited tags stay read-only and preserve unknown names without mutation", () => {
    const tags = [{id: "parent", name: "Parent"}, {id: "child", name: "<child>", parentID: "parent"}];
    const ids = ["child", "unknown<id>", "child"];
    const before = JSON.stringify({tags, ids});
    const html = context.render(tags, ids);
    assert.match(html, /Parent \/ &lt;child&gt;/);
    assert.match(html, /unknown&lt;id&gt;/);
    assert.equal((html.match(/&lt;child&gt;/g) || []).length, 1);
    assert.doesNotMatch(html, /<input|data-id=|>Direct tags only</);
    assert.match(html, /<button type="button" data-inherited-tags-info[\s\S]*aria-label="Direct tags only"/);
    assert.equal(JSON.stringify({tags, ids}), before);
    tags[0].name = "Renamed";
    assert.match(context.render(tags, ids), /Renamed \/ &lt;child&gt;/);
    assert.match(context.render([], Array.from({length: 1001}, (_, index) => `tag-${index}`)), /tag-1000/);
    assert.match(context.render([], []), /Inherited: Empty/);
    context.mobile = true;
    assert.match(context.render([], []), /aria-haspopup="dialog"/);
    context.mobile = false;
});
test("only single-card editor receives source tags while assignments remain direct", () => {
    assert.match(source, /selectedCard\.cardTagIDs \|\| \[\], reloadPage, undefined,\s*selectedCard\.sourceTagIDs \|\| \[\]/);
    assert.match(source, /openFlashcardV2Tags\("card", selected, selection\.selected, reloadPage, assignments\)/);
    assert.match(source, /inheritedTagIDs === undefined \? "" :/);
    const save = source.slice(source.indexOf("const openFlashcardV2Tags ="), source.indexOf("const openFlashcardV2FlagDefinitions ="));
    assert.match(save, /initialAssignments\[id\] \|\| \[\] : selectedTagIDs/);
    assert.doesNotMatch(save, /effectiveTagIDs/);
});

test("current card tag search fits the dialog without a horizontal scrollbar", {skip: !canRunBrowser, timeout: 45000}, async () => {
    const editor = source.slice(source.indexOf("const openFlashcardV2Tags ="));
    const start = editor.indexOf("content: `") + "content: ".length;
    const template = editor.slice(start, editor.indexOf("`,\n        });", start) + 1);
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const tags = [{id: "tag-a", name: "First"}, {id: "tag-b", name: "Second"}];
    const html = runInNewContext(template, {
        ...context, window: {siyuan: {languages}}, lang: languages, definitionsOnly: false, autoSave: true, canDelete: true,
        tags, inheritedTagIDs: ["tag-a"], selected: new Set(), mixed: new Set(), flashcardV2DisclosureIcon: "",
        renderFlashcardInheritedTags: context.render, renderFlashcardSelectedTags: () => "",
        renderFlashcardTagChoices: () => tags.map(tag => '<label class="b3-list-item"><input type="checkbox">' + tag.name + "</label>").join(""),
        flashcardTagParentOptions: () => "",
    });
    const compileStyles = (entry: string) => compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (fixture, desktopCSS) => {
        const style = document.head.appendChild(document.createElement("style"));
        document.body.innerHTML = '<div class="b3-dialog b3-dialog--open"><div class="b3-dialog__container" style="height: 70vh">' +
            '<div class="b3-dialog__header">Current card tags</div><div class="b3-dialog__body">' + fixture.html + "</div></div></div>";
        const dialog = document.querySelector<HTMLElement>(".b3-dialog__container");
        const body = dialog.querySelector<HTMLElement>(".b3-dialog__body");
        const content = dialog.querySelector<HTMLElement>(".b3-dialog__content");
        const search = dialog.querySelector<HTMLInputElement>("[data-tag-search]");
        const list = dialog.querySelector<HTMLElement>("[data-tag-list]");
        for (const [width, css, theme] of [[520, desktopCSS, "light"], [320, fixture.mobileCSS, "dark"]] as const) {
            document.documentElement.dataset.themeMode = theme;
            style.textContent = css + fixture[theme];
            dialog.style.width = width + "px";
            const field = search.getBoundingClientRect();
            const tags = list.getBoundingClientRect();
            const parent = dialog.querySelector('[data-type="createTagParent"]').getBoundingClientRect();
            const create = dialog.querySelector('[data-type="createTag"]').getBoundingClientRect();
            if (parent.width <= 0 || parent.right >= create.left || Math.abs(parent.left - field.left) > 1 ||
                Math.abs(create.right - field.right) > 1 || Math.abs(parent.bottom - create.bottom) > 1) {
                throw new Error("Tag creation controls are misaligned at " + width + "px");
            }
            if (field.width === 0 || Math.abs(field.right - tags.right) > 1 || Math.abs(field.left - tags.left) > 1 ||
                body.scrollWidth > body.clientWidth || content.scrollWidth > content.clientWidth) {
                throw new Error("Tag search overflows at " + width + "px: " + JSON.stringify({
                    search: field.width, list: tags.width, scroll: content.scrollWidth, client: content.clientWidth,
                }));
            }
        }
        return "fits";
    }, {html, mobileCSS: compileStyles("mobile"), light: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
        dark: readFileSync("appearance/themes/midnight/theme.css", "utf8")}, compileStyles("base"), {width: 650, height: 800});
    assert.equal(result.trim(), "fits");
});
