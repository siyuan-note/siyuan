import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {compile} from "sass";

const browserCase = async (source: string, luteSource: string, reviewCSS: string, previewSource: string, modeSource: string,
    tabsSource: string, tabsModules: Record<string, string>, embedSource: string, purifySource: string) => {
    const check: typeof assert = require("node:assert/strict");
    const insert = (text: string) => require("electron").ipcRenderer.invoke("insert-review-text", text);
    new Function(luteSource)();
    const note = Lute.New().Md2BlockDOM("- Original list item\n  - Nested list item");
    const mount = () => {
        const element = document.createElement("div");
        element.contentEditable = "false";
        element.innerHTML = note;
        document.body.append(element);
        return element;
    };
    const baseline = mount();
    const editable = baseline.querySelector<HTMLElement>('[contenteditable="true"]');
    check.equal(editable.isContentEditable, true, "a nested source block overrides the old outer read-only flag");
    editable.focus();
    await insert("unexpected typing");
    check.match(baseline.textContent, /unexpected typing/, "the original card surface accepts native text entry");
    baseline.remove();
    const load = (script: string, modules: Record<string, unknown> = {}) => {
        const exports: Record<string, unknown> = {};
        new Function("exports", "require", script)(exports, (id: string) => modules[id]);
        return exports;
    };
    const {makeFlashcardV2ContentReadOnly: protect, prepareFlashcardV2Reveal, flashcardV2ReferenceHTML,
        selectFlashcardV2References, renderFlashcardV2AnkiTemplate, prepareFlashcardV2AnkiLayout, createFlashcardV2TemplateStyle,
        prepareFlashcardV2TypedAnswers} =
        load(source, {"../util/escape": {escapeAttr: String}, "./flashcardV2Contract": load(tabsModules.contract)}) as typeof import("./flashcardV2Render");
    for (const label of ["front", "back", "context", "explanation"]) {
        const surface = mount();
        const paragraph = surface.querySelector<HTMLElement>('[contenteditable="true"]');
        const nested = document.createElement("span");
        nested.contentEditable = "plaintext-only";
        nested.textContent = "Existing nested text";
        paragraph.append(nested);
        const before = surface.textContent;
        protect(surface);
        check.equal(paragraph.isContentEditable, false, label);
        check.equal(nested.isContentEditable, false, label);
        paragraph.focus();
        await insert("unexpected typing");
        check.equal(surface.textContent, before, label);
        const answer = document.createElement("input");
        answer.setAttribute("data-flashcard-type-answer", "");
        surface.append(answer);
        protect(surface);
        answer.focus();
        await insert("my answer");
        check.equal(answer.value, "my answer", "read-only card text does not disable the answer input");
        const option = document.createElement("input");
        option.type = "checkbox";
        surface.append(option);
        protect(surface);
        option.click();
        check.equal(option.checked, true, "choice answers remain operable");
        surface.remove();
    }
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    document.body.append(editor);
    editor.focus();
    await insert("saved through the source editor");
    check.equal(editor.textContent, "saved through the source editor", "another editor is unaffected");

    const style = document.createElement("style");
    style.textContent = reviewCSS;
    document.head.append(style);
    const tabs = load(tabsModules.render, {
        "./tabsState": load(tabsModules.state),
        "./tabsVisibility": load(tabsModules.visibility),
        "./tabsDrag": {bindTabsDrag() {}, cancelTabsDrag() {}, isDraggingTabs: () => false},
        "../../util/escape": {escapeHtml: (label: string) => label},
        "./tabsAttributes": {clearTabsAttributes() {}, renderTabsAttributes() {}},
        "../../util/tabHoverSwitch": {clearTabHoverSwitch() {}, scheduleTabHoverSwitch() {}},
    });
    const {renderFlashcardV2Tabs, destroyFlashcardV2Tabs} = new Function("tabsRender", "destroyTabsRender", "processRender", "window",
        tabsSource + "\nreturn {renderFlashcardV2Tabs, destroyFlashcardV2Tabs};")(
        tabs.tabsRender, tabs.destroyTabsRender, () => {}, {siyuan: {languages: {tabItem: "Tab"}}}) as {
        renderFlashcardV2Tabs: (face: Element, maskTitles: boolean) => void;
        destroyFlashcardV2Tabs: (surface: Element) => void;
    };
    const review = document.createElement("div");
    const panel = (id: string, label: string) => `<div class="tab-item" data-node-id="${id}">` +
        `<div class="tab-item-info"><div class="tab-item-title">${label}</div></div>` +
        `<div class="tab-item-content">Contents ${id}</div></div>`;
    const group = (firstLabel: string) => '<div class="tabs" data-type="NodeTabs" tabs-active-id="first">' +
        panel("first", firstLabel) + panel("second", "Second tab") + "</div>";
    review.innerHTML = `<div class="protyle-wysiwyg" data-flashcard-front>${group("First tab")}</div>` +
        `<div data-flashcard-answer><div class="protyle-wysiwyg">${group("Answer tab")}</div></div>`;
    document.body.append(review);
    const front = review.querySelector("[data-flashcard-front]");
    const back = review.querySelector("[data-flashcard-answer] .protyle-wysiwyg");
    renderFlashcardV2Tabs(front, false);
    renderFlashcardV2Tabs(back, false);
    const buttons = front.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    check.equal(buttons.length, 2);
    check.equal(front.querySelector(".tabs-add"), null);
    check.equal(getComputedStyle(front.querySelector('[data-node-id="second"]')).display, "none");
    buttons[1].click();
    check.equal(buttons[1].getAttribute("aria-selected"), "true");
    check.equal(getComputedStyle(front.querySelector('[data-node-id="first"]')).display, "none");
    check.equal(back.querySelector('[role="tab"]').getAttribute("aria-selected"), "true");
    check.equal(front.querySelector(".tabs").getAttribute("tabs-active-id"), "first");
    destroyFlashcardV2Tabs(review);
    front.innerHTML = group('<span data-type="mark">Concealed title</span>');
    await Promise.resolve();
    check.equal(front.querySelector('[role="tab"]'), null, "disposed controls do not render the next card");
    renderFlashcardV2Tabs(front, true);
    check.equal(front.querySelector('[role="tab"]'), null, "masked titles are not copied to tab button labels");
    review.remove();

    const mode = {} as typeof import("./flashcardMode");
    new Function("exports", modeSource)(mode);
    new Function("exports", "module", purifySource)(undefined, undefined);
    const typed = document.createElement("div");
    typed.innerHTML = '<input data-flashcard-type-answer value="111">';
    const [typedResult] = prepareFlashcardV2TypedAnswers(typed, {
        card: {id: "card", variantKey: "typed"},
        source: {sourceType: "typed-answer", generationConfig: {}},
        references: [{entityID: "answer", entityType: "block", role: "answer:1", sort: 0}],
        template: {answerMode: "typed"},
    }, {answer: "<span>111&#8203;</span>"}).check();
    check.equal(typedResult.correct, true);
    check.equal(typed.querySelector(".card__v2-answer-result--correct .card__v2-answer-diff").textContent, "111");

    const anki = {
        card: {id: "card", variantKey: "anki-card:1"},
        source: {sourceType: "anki"},
        schema: {fields: [{id: "sound", name: "Sound"}]},
        references: [{fieldID: "sound", entityID: "clip", entityType: "block", role: "field", sort: 1}],
        template: {
            frontSpec: {type: "anki", markup: "{{#Sound}}{{Sound}}{{/Sound}}"},
            backSpec: {type: "anki", markup: '{{FrontSide}}<audio controls="controls" src="https://example.org/audio.mp3"></audio>'},
        },
    };
    typed.innerHTML = '<input data-anki-type-answer="sound" value="👩‍💻a\u200cb">';
    const [ankiResult] = prepareFlashcardV2TypedAnswers(typed, anki, {clip: "👩‍💻a\u200db"}).check();
    check.equal(ankiResult.correct, false);
    check.equal(ankiResult.diff.find(part => part.type === "missing").value, "\u200d");
    check.equal(typed.querySelector(".card__v2-answer-diff--extra").textContent, "[U+200C]");
    check.equal(typed.querySelector(".card__v2-answer-diff--missing").textContent, "[U+200D]");
    check.equal(typed.querySelector(".card__v2-answer-result--incorrect .card__v2-answer-diff").textContent, "👩‍💻a[U+200C][U+200D]b");

    const fields = {clip: '<audio controls="controls" src="assets/anki-test.mp3" onplay="alert(1)"></audio>'};
    const questionHTML = renderFlashcardV2AnkiTemplate(anki, "front", fields);
    const answerHTML = renderFlashcardV2AnkiTemplate(anki, "back", fields, questionHTML);
    const face = document.createElement("template");
    for (const html of [questionHTML, answerHTML]) {
        face.innerHTML = html;
        const audio = face.content.querySelector("audio");
        check.equal(audio.controls, true);
        check.equal(audio.getAttribute("src"), "assets/anki-test.mp3");
        check.equal(audio.hasAttribute("onplay"), false);
    }
    check.equal(face.content.querySelectorAll("audio")[1].hasAttribute("src"), false);

    const markup = "<div>🔴 {{Sound}}</div>";
    const originalMarkup = '<div style="text-align:left;font-size:20px;line-height:1.6;position:fixed;background:url(https://example.org/image)" ' +
        'onclick="alert(1)">private</div>';
    const styled = {...anki, template: {...anki.template, frontSpec: {type: "anki", markup},
        contextPolicy: {anki: {qfmt: originalMarkup, afmt: '<b style="font-size:44px">mismatch</b>'}}}};
    const prepared = prepareFlashcardV2AnkiLayout(styled);
    check.equal(styled.template.frontSpec.markup, markup);
    check.equal(prepared.template.backSpec.markup, anki.template.backSpec.markup);
    check.doesNotMatch(prepared.template.style, /position|url|44px/);
    const paragraph = '<div data-type="NodeParagraph"><div contenteditable="true"><strong>Word</strong></div></div>';
    const audioBlock = '<div data-type="NodeAudio"><div class="iframe-content">' + fields.clip + "</div></div>";
    const field = (content: string) => ({clip: '<div data-type="NodeSuperBlock">' + content + '<div class="protyle-attr"></div></div>'});
    const surface = document.createElement("div");
    surface.className = "card__v2-anki-face";
    surface.style.width = "180px";
    const scoped = createFlashcardV2TemplateStyle(prepared.template.style, surface);
    document.body.append(scoped, surface);
    surface.innerHTML = renderFlashcardV2AnkiTemplate(prepared, "front", field(paragraph + audioBlock));
    const word = surface.querySelector("strong");
    const marker = document.createRange();
    marker.selectNodeContents(surface.firstChild.firstChild);
    check.equal(getComputedStyle(word).fontSize, "20px");
    check.equal(getComputedStyle(word).textAlign, "left");
    check.ok(Math.abs(marker.getBoundingClientRect().top - word.getBoundingClientRect().top) < 2);
    check.equal(surface.querySelector("audio").controls, true);
    check.ok(surface.scrollWidth <= surface.clientWidth);
    check.doesNotMatch(surface.innerHTML, /onclick|private|onplay|contenteditable|style=/);
    surface.innerHTML = renderFlashcardV2AnkiTemplate(prepared, "front", field(paragraph + paragraph));
    check.equal(surface.querySelectorAll('[data-type="NodeParagraph"]').length, 2);
    surface.remove();
    scoped.remove();

    const query = '<div data-type="NodeBlockQueryEmbed" data-node-id="query" data-content="select">';
    const sourceDOM = `<div data-node-id="source">${query}</div>` +
        '<div data-type="NodeBlockQueryEmbed" data-node-id="js" data-content="//!js"></div></div>';
    const doms = {question: sourceDOM, second: sourceDOM};
    const requests: string[][] = [];
    type LoadEmbeds = (doms: Record<string, string>, isCurrent: () => boolean) => Promise<void>;
    const loadEmbeds = new Function("fetchSyncPost", "window", embedSource + "\nreturn loadFlashcardV2QueryEmbeds;")(
        async (url: string, input: {ids: string[]}) => {
            check.equal(url, "/api/block/getBlockDOMsWithEmbed");
            requests.push(input.ids);
            return {code: 0, data: {query: `${query}<div data-node-id="result" contenteditable="true">` +
                '<span data-type="mark">Result to review</span><iframe src="about:blank"></iframe></div></div>'}};
        }, window) as LoadEmbeds;
    await loadEmbeds(doms, () => true);
    check.deepEqual(requests, [["query"]]);
    for (const html of Object.values(doms)) {
        const question = document.createElement("div");
        question.className = "card__block";
        question.innerHTML = html;
        document.body.append(question);
        const result = question.querySelector<HTMLElement>('.protyle-wysiwyg__embed [data-node-id="result"]');
        check.equal(result?.textContent, "Result to review");
        check.equal(question.querySelector("iframe"), null);
        check.equal(question.querySelector('[data-node-id="js"]').childElementCount, 0);
        protect(question);
        check.equal(result.isContentEditable, false);
        const config = {blockquote: false, callout: false, heading: false, list: false, mark: true, superBlock: false};
        check.equal(mode.hasFlashcardAnswer(question, config), true);
        mode.hideFlashcardAnswer(question, config);
        check.equal(getComputedStyle(result.firstElementChild).fontSize, "0px");
        mode.showFlashcardAnswer(question);
        check.notEqual(getComputedStyle(result.firstElementChild).fontSize, "0px");
        question.remove();
    }
    const obsolete = {question: sourceDOM};
    let current = true;
    const pending = loadEmbeds(obsolete, () => current);
    current = false;
    await pending;
    check.equal(obsolete.question, sourceDOM, "a late embed result cannot change a previous card");

    const card = document.createElement("div");
    const lute = Lute.New();
    lute.SetProtyleWYSIWYG(true);
    lute.SetMark(true);
    card.innerHTML = lute.Md2BlockDOM("==Marked $x$ text== and ==another mark==\n\n==Separate paragraph==");
    document.body.append(card);
    const marks = [...card.querySelectorAll("span[data-type~=mark]")];
    check.equal(marks.length, 5);
    check.ok(marks[1].matches("[data-type~=inline-math]"));
    const original = card.textContent;
    const placeholders = () => marks.map(mark => getComputedStyle(mark, "::before").content !== "none");
    mode.hideFlashcardAnswer(card, {blockquote: false, callout: false, heading: false, list: false, mark: true, superBlock: false});
    check.deepEqual(placeholders(), [true, false, false, true, true]);
    check.ok(marks.every(mark => getComputedStyle(mark).fontSize === "0px"));
    mode.showFlashcardAnswer(card);
    check.deepEqual(placeholders(), [false, false, false, false, false]);
    check.equal(card.textContent, original);
    check.equal(card.querySelector(".card__block-mark-continuation"), null);
    card.remove();

    const layout = document.createElement("div");
    layout.className = "card__block";
    layout.style.cssText = "max-width:230px;font:26px/1.5 sans-serif;--b3-font-size-editor:26px;--b3-theme-primary-lightest:pink";
    layout.innerHTML = "<div>Start <span>one two three four five six</span> end</div>" +
        "<div data-flashcard-reference><div>First line<br>Second line</div></div>" +
        '<input class="b3-text-field b3-text-field--editor-font" data-flashcard-type-answer>';
    document.body.append(layout);
    const inline = layout.querySelector("span");
    const block = layout.querySelector("[data-flashcard-reference]");
    const rects = (node: Element) => [...node.getClientRects()].map(rect => [rect.x, rect.y, rect.width, rect.height]);
    const before = [rects(inline), rects(block)];
    check.ok(before[0].length > 1, "inline fixture wraps onto multiple lines");
    inline.classList.add("card__v2-occlusion");
    block.classList.add("card__v2-occlusion");
    check.deepEqual([rects(inline), rects(block)], before, "concealment keeps line and block dimensions");
    check.equal(getComputedStyle(inline).webkitTextFillColor, "rgba(0, 0, 0, 0)");
    check.equal(getComputedStyle(block.firstElementChild).visibility, "hidden");
    check.equal(getComputedStyle(layout.querySelector("input")).fontSize, "26px");

    const cloze = document.createElement("div");
    layout.append(cloze);
    cloze.style.setProperty("--b3-border-radius", "5px");
    const mark = (id: string, text: string, color: string) =>
        `<span data-type="mark text" data-occlusion-id="${id}" style="color:${color}">${text}</span>`;
    const phrase = mark("a", "长期执政", "red") + mark("a", "的马克思主义", "white") + mark("b", "政党", "red");
    cloze.innerHTML = phrase + "、怎么建设" + mark("c", "另一处", "red") + " " + mark("d", "结尾", "white");
    const spans = [...cloze.querySelectorAll("span")];
    const geometry = spans.map(rects);
    const corners = () => spans.map(span => {
        const computed = getComputedStyle(span);
        return [computed.borderStartStartRadius, computed.borderStartEndRadius];
    });
    const whole = ["5px", "5px"];
    const model: import("./flashcardV2Render").IFlashcardV2RenderModel = {
        card: {id: "card", variantKey: "variant", variantData: {groupIDs: ["group"]}}, references: [], template: {},
        source: {sourceType: "cloze", generationConfig: {occlusions: ["a", "b", "c", "d"].map((id, displayOrder) =>
            ({id, displayOrder, groupIDs: ["group"]}))}},
    };
    for (const revealMode of ["steps", "all"]) {
        const answers = document.createElement("div");
        answers.innerHTML = "<div data-multi-line-answer class=card__v2-multi-line-answer--hidden>A</div>".repeat(2);
        const multi = prepareFlashcardV2Reveal(answers, {...model,
            source: {sourceType: "multi-line", generationConfig: {revealMode}}});
        check.equal(multi.revealNext(), revealMode === "all");
        check.equal(answers.firstElementChild.className, "");
        if (revealMode === "steps") {
            check.equal(answers.lastElementChild.className, "card__v2-multi-line-answer--hidden");
            check.equal(multi.revealNext(), true);
        }
        check.equal(answers.lastElementChild.className, "");
    }
    const grouped = prepareFlashcardV2Reveal(cloze, model);
    check.deepEqual(corners(), [["5px", "0px"], ["0px", "0px"], ["0px", "5px"], whole, whole]);
    check.deepEqual(spans.map(rects), geometry);
    check.ok(spans.every(span => span.inert && getComputedStyle(span).webkitTextFillColor === "rgba(0, 0, 0, 0)"));
    check.equal(grouped.revealNext(), true);
    check.ok(spans.every(span => !span.inert && !span.className));
    check.deepEqual(spans.map(rects), geometry);
    const ordered = prepareFlashcardV2Reveal(cloze, {
        ...model, card: {...model.card, variantData: {mode: "single", stepIDs: ["first", "second"]}},
        source: {sourceType: "ordered", generationConfig: {steps: [
            {id: "first", displayOrder: 0, occlusionIDs: ["a"]},
            {id: "second", displayOrder: 1, occlusionIDs: ["b"]},
        ]}},
    });
    check.deepEqual(corners().slice(0, 3), [["5px", "0px"], ["0px", "5px"], whole]);
    check.equal(ordered.revealNext(), false);
    check.deepEqual(spans.map(span => span.inert), [false, false, true, false, false]);
    check.equal(ordered.revealNext(), true);
    check.ok(spans.every(span => !span.inert && !span.className));

    const legacy = '<span data-type="strong" data-occlusion-id="a">visible</span>';
    cloze.innerHTML = legacy + mark("a", "answer", "white") + legacy + mark("b", "长期", "red") + mark("c", "的", "white");
    const progressive = prepareFlashcardV2Reveal(cloze, {
        ...model, card: {...model.card, variantData: {mode: "progressive", stepID: "first"}},
        source: {sourceType: "ordered", generationConfig: {steps: [
            {id: "first", displayOrder: 0, occlusionIDs: ["a"]},
            {id: "second", displayOrder: 1, occlusionIDs: ["b", "c"]},
        ]}},
    });
    const parts = [...cloze.querySelectorAll("span")];
    check.deepEqual(parts.map(part => part.inert), [false, true, false, true, true]);
    check.ok(parts[3].classList.contains("card__v2-occlusion--join-end"));
    check.ok(parts[4].classList.contains("card__v2-occlusion--join-start"));
    check.equal(progressive.revealNext(), true);
    check.deepEqual(parts.map(part => part.inert), [false, false, false, true, true]);

    const context = document.createElement("div");
    layout.append(context);
    const contextDOMs = {heading: "<h2>Area</h2>", formula: '<div data-type="NodeMathBlock">A=xy</div>', note: "<p>Side lengths</p>"};
    const references = Object.keys(contextDOMs).map((entityID, sort) => ({entityID, entityType: "block", sort,
        fieldID: "content", role: entityID === "formula" ? "occlusion:a" : "content"}));
    context.innerHTML = selectFlashcardV2References(references, {fieldID: "content"})
        .map(ref => flashcardV2ReferenceHTML(ref, contextDOMs)).join("");
    const formula = prepareFlashcardV2Reveal(context, {...model, references,
        source: {sourceType: "cloze", generationConfig: {occlusions: [{id: "a", displayOrder: 1, groupIDs: ["group"]}]}}});
    const visibility = () => [...context.children].map(child => getComputedStyle(child.firstElementChild).visibility);
    check.deepEqual(visibility(), ["visible", "hidden", "visible"]);
    check.equal(formula.revealNext(), true);
    check.deepEqual(visibility(), ["visible", "visible", "visible"]);

    const previews: Array<{src: string, video?: string}> = [];
    const preview = new Function("previewImages", "removeCompressURL", "Constants",
        previewSource + "\nreturn previewFlashcardV2Image;")(
        (images: typeof previews) => previews.push(...images),
        (src: string) => src.replace("?style=thumb", ""),
        {CUSTOM_SY_LIVE_PHOTO: "custom-sy-live-photo", CUSTOM_SY_LIVE_PHOTO_VIDEO: "custom-sy-live-photo-video"},
    ) as (event: MouseEvent) => void;
    layout.addEventListener("dblclick", preview);
    layout.innerHTML = '<img data-src="assets/question.png?style=thumb">' +
        '<div class="fn__none"><img data-src="assets/answer.png" custom-sy-live-photo="1" ' +
        'custom-sy-live-photo-video="assets/answer.mov"></div>' +
        '<div class="card__v2-image-occlusion"><img data-src="assets/masked.png"></div>' +
        '<div class="card__v2-occlusion"><img data-src="assets/concealed.png"></div>' +
        '<img class="emoji" data-src="assets/emoji.png"><img>' +
        '<div data-subtype="plantuml"><img data-src="assets/diagram.png"></div>';
    const images = [...layout.querySelectorAll("img")];
    const doubleClick = (element: Element) => element.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, cancelable: true}));
    check.deepEqual(images.map(doubleClick), [false, true, true, true, true, true, true]);
    images[1].parentElement.classList.remove("fn__none");
    check.equal(doubleClick(images[1]), false);
    check.deepEqual(previews, [{src: "assets/question.png", video: undefined}, {src: "assets/answer.png", video: "assets/answer.mov"}]);
    return "Read-only flashcard surfaces verified";
};

test("review content stays read-only, renders query embeds, switches tabs and masks answers", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const session = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = session.indexOf("const previewFlashcardV2Image =");
    const end = session.indexOf("const renderFlashcardV2Card =", start);
    assert.ok(start >= 0 && end > start);
    assert.match(session.slice(end), /contentElement\.addEventListener\("dblclick", previewFlashcardV2Image\)/);
    const preview = transpileModule(session.slice(start, end), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const luteSource = readFileSync("stage/protyle/js/lute/lute.min.js", "utf8");
    const reviewCSS = ["src/assets/scss/business/_card.scss", "src/assets/scss/component/_text-field.scss", "src/assets/scss/protyle/_tabs.scss"]
        .map(file => compile(file).css).join("\n");
    const compileModule = (file: string) => transpileModule(readFileSync(file, "utf8"),
        {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    const source = compileModule("src/card/flashcardV2Render.ts");
    const mode = compileModule("src/card/flashcardMode.ts");
    const tabsSource = transpileModule(session.slice(session.indexOf("const renderFlashcardV2Tabs ="), end),
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const tabsModules = {contract: compileModule("src/card/flashcardV2Contract.ts"), render: compileModule("src/protyle/render/tabsRender.ts"),
        state: compileModule("src/protyle/render/tabsState.ts"), visibility: compileModule("src/protyle/render/tabsVisibility.ts")};
    const embedSource = transpileModule(session.slice(session.indexOf("const loadFlashcardV2QueryEmbeds ="),
        session.indexOf("const loadFlashcardV2DOMs =")), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const purifySource = readFileSync("stage/protyle/js/protyle-html.js", "utf8");
    const args = [source, luteSource, reviewCSS, preview, mode, tabsSource, tabsModules, embedSource, purifySource]
        .map(arg => JSON.stringify(arg)).join(", ");
    const contents = `const __name = value => value; (${browserCase.toString()})(${args})`;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-review-read-only-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow, ipcMain} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.whenReady().then(async () => {
    const window = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        window.webContents.debugger.attach("1.3");
        ipcMain.handle("insert-review-text", (event, text) => window.webContents.debugger.sendCommand("Input.insertText", {text}));
        await window.loadURL("data:text/html,<html><body></body></html>");
        console.log(await window.webContents.executeJavaScript(${JSON.stringify(contents)}));
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});`);
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script], {env, timeout: 40000});
        assert.match(result.stdout, /Read-only flashcard surfaces verified/);
    } finally {
        if (path.dirname(temporary) === tmpdir() && path.basename(temporary).startsWith("siyuan-review-read-only-")) {
            rmSync(temporary, {recursive: true, force: true, maxRetries: 20, retryDelay: 100});
        }
    }
});
