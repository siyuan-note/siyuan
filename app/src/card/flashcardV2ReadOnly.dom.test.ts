import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "typescript";
import {compile} from "sass";

const browserCase = async (source: string, luteSource: string, reviewCSS: string, previewSource: string, modeSource: string) => {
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
    const protect = new Function(source + "\nreturn makeFlashcardV2ContentReadOnly;")() as
        typeof import("./flashcardV2Render").makeFlashcardV2ContentReadOnly;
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
    const mode = {} as typeof import("./flashcardMode");
    new Function("exports", modeSource)(mode);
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

test("review content stays read-only, groups adjacent mark placeholders, and previews visible ordinary images", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const file = createSourceFile("flashcardV2Render.ts", readFileSync("src/card/flashcardV2Render.ts", "utf8"),
        ScriptTarget.ES2021, true);
    const helper = file.statements.filter(isVariableStatement).find(statement =>
        statement.declarationList.declarations.some(declaration => declaration.name.getText(file) === "makeFlashcardV2ContentReadOnly"));
    assert.ok(helper);
    const source = transpileModule(helper.getText(file).replace(/^export /, ""),
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const session = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = session.indexOf("const previewFlashcardV2Image =");
    const end = session.indexOf("const renderFlashcardV2Card =", start);
    assert.ok(start >= 0 && end > start);
    assert.match(session.slice(end), /contentElement\.addEventListener\("dblclick", previewFlashcardV2Image\)/);
    const preview = transpileModule(session.slice(start, end), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const luteSource = readFileSync("stage/protyle/js/lute/lute.min.js", "utf8");
    const reviewCSS = ["src/assets/scss/business/_card.scss", "src/assets/scss/component/_text-field.scss"]
        .map(file => compile(file).css).join("\n");
    const mode = transpileModule(readFileSync("src/card/flashcardMode.ts", "utf8"),
        {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    const args = [source, luteSource, reviewCSS, preview, mode].map(arg => JSON.stringify(arg)).join(", ");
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
