import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {promisify} from "node:util";
import test from "node:test";
import {createSourceFile, isClassDeclaration, isMethodDeclaration, isVariableStatement, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const compile = (source: string) => transpileModule(source.replace(/^import [\s\S]*?;\r?\n/gm, "")
    .replace(/^export /gm, ""), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;

const read = (file: string) => readFileSync(path.join(__dirname, file), "utf8");
const compileModule = (file: string) => {
    const source = read(file);
    const names = Array.from(source.matchAll(/^export (?:const|function) (\w+)/gm), match => match[1]).join(", ");
    return `const {${names}} = (() => {${compile(source)}; return {${names}};})();`;
};
const extract = (file: string, names: string[]) => {
    const source = createSourceFile(file, read(file));
    const statements = source.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(source))));
    assert.equal(statements.length, names.length);
    return compile(statements.map(statement => statement.getText(source)).join("\n"));
};

const browserCases = async (source: string) => {
    const check = require("node:assert/strict");
    const identity = (html: string) => html;
    let nativeClipboard: {textPlain: string, textHTML: string, textSiyuan: string};
    let selectedValue: IAVCellValue;
    const dependencies = {
        writeClipboardData: async (data: typeof nativeClipboard) => {
            nativeClipboard = data;
            return {status: "rich"};
        },
        getContenteditableElement: (element: Element) => element.querySelector('[contenteditable="true"]'),
        getUndoFocusContext: (): undefined => undefined,
        getSelectionOffset: () => ({end: 0}),
        fixAdjacentTags: () => {},
        focusByOffset: () => {},
        updateTransaction: () => {},
        setInsertWbrHTML: () => {},
        dayjs: () => ({format: () => "20261101000000"}),
        getRangeBlockRefCheckTargets: (): {elements: HTMLElement[], exactIDs: string[], deletedIDs: string[]} =>
            ({elements: [], exactIDs: [], deletedIDs: []}),
        removeCrossBlockRange: async (_protyle: IProtyle, range: Range) => range.deleteContents(),
        Constants: {ZWSP: "\u200b"},
        BLOCK_SELECTION_CLASS: "protyle-wysiwyg--select",
        getEditorRange: () => getSelection().getRangeAt(0),
        getBlockSelectionModeElement: (): HTMLElement | null => null,
        getAVTemplateInteractiveElement: (): HTMLElement | null => null,
        getAVSelectedCells: (): HTMLElement[] => [],
        getAVSelectedTableCells: () => [{rowID: "row", cell: {value: selectedValue}}],
        cloneAVCellValueSnapshot: (value: IAVCellValue) => structuredClone(value),
        hasAVRenderTemplateResult: () => false,
        isTableLikeView: () => false,
        isNestedListCrossBlockSelection: () => false,
        cleanBlockSelectionModeHTML: identity,
        cleanListMindmapHTML: identity,
        sanitizeViewFoldHTML: identity,
        preserveCopiedTabTask: (_element: Element, html: string) => html,
        hasViewFoldContext: () => false,
        enableLuteMarkdownSyntax: () => {},
        restoreLuteMarkdownSyntax: () => {},
        prepareExternalClipboardHTML: identity,
        prepareRichClipboardHTML: (html: string) => ({html, source: html}),
        enhanceRichClipboard: () => {},
        encodeBase64: (value: string) => btoa(unescape(encodeURIComponent(value))),
        getTableCellPlainText: (element: Element) => element.textContent,
        countBlockWord: () => {},
    };
    const api = new Function(...Object.keys(dependencies), source +
        "; return {CopyEditor, copyBlockSelection, pasteCrossBlockRange};")(...Object.values(dependencies));
    window.siyuan = {config: {editor: {}}, ctrlIsPressed: false} as unknown as typeof window.siyuan;
    const lute = Lute.New();
    lute.SetTextMark(true);
    lute.SetSuperBlock(true);
    lute.SetKramdownIAL(true);
    lute.SetProtyleWYSIWYG(true);
    lute.SetUnorderedListMarker("-");
    const paragraph = (text: string) => lute.Md2BlockDOM(text);
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    document.body.append(root);
    const editor = new api.CopyEditor();
    editor.element = root;
    editor.lastHTMLs = {};
    const protyle = {wysiwyg: editor, lute, element: root, lite: false, toolbar: {getCurrentType: (): string[] => []}, notebookId: "notebook",
        options: {render: {breadcrumb: false}}, hint: {render: () => {}}};
    editor.bindCopy(protyle);
    editor.bindCut(protyle);
    lute.PutEmojis({custom_clipboard: "/emojis/custom_clipboard.png"});

    const copy = async (html: string, blocks = false, rich = false, select?: (root: HTMLElement, range: Range) => void, cut = false) => {
        root.innerHTML = html;
        if (blocks) {
            Array.from(root.children).forEach(item => item.classList.add(dependencies.BLOCK_SELECTION_CLASS));
        }
        const range = document.createRange();
        const editables = root.querySelectorAll("[spellcheck]");
        if (select) {
            select(root, range);
        } else if (editables.length) {
            range.setStart(editables[0], 0);
            range.setEnd(editables[editables.length - 1], editables[editables.length - 1].childNodes.length);
        } else {
            range.selectNodeContents(root.firstElementChild);
        }
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        const before = root.innerHTML;
        const clipboardData = new DataTransfer();
        editor.copyAsRichText = rich;
        root.dispatchEvent(new ClipboardEvent(cut ? "cut" : "copy", {bubbles: true, cancelable: true, clipboardData}));
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!cut) {
            check.equal(root.innerHTML, before, "copy preserves the source document");
        } else {
            check.notEqual(root.innerHTML, before, "cut removes the selected contents after copying");
        }
        const external = clipboardData.getData("text/html").replace(/<!--data-siyuan='[^']*'-->/, "");
        return {plain: clipboardData.getData("text/plain"), html: external, siyuan: clipboardData.getData("text/siyuan")};
    };

    window.JSAndroid = {writeHTMLClipboard: () => {}} as unknown as typeof window.JSAndroid;
    root.innerHTML = paragraph("Unselected") + paragraph("**Android block**") + paragraph("Second block");
    getSelection().removeAllRanges();
    const originalExecCommand = document.execCommand;
    document.execCommand = () => check.fail("Android block copy should not require a native DOM copy event");
    try {
        const middle = root.children[1];
        api.copyBlockSelection(middle);
        check.equal(nativeClipboard.textPlain, "**Android block**");
        check.match(nativeClipboard.textHTML, /Android block/);
        check.match(nativeClipboard.textSiyuan, /data-type="NodeParagraph".*Android block/s);
        check.equal(root.querySelectorAll(".protyle-wysiwyg--select").length, 0);
        middle.classList.add(dependencies.BLOCK_SELECTION_CLASS);
        root.lastElementChild.classList.add(dependencies.BLOCK_SELECTION_CLASS);
        api.copyBlockSelection(middle);
        check.match(nativeClipboard.textPlain, /^\*\*Android block\*\*\n+Second block$/);
        check.doesNotMatch(nativeClipboard.textSiyuan, /Unselected/);
        check.equal(getSelection().rangeCount, 0);
    } finally {
        document.execCommand = originalExecCommand;
        delete window.JSAndroid;
    }

    for (const type of ["tag", "tag block-ref", "tag pre-block-ref"]) {
        const attrs = type === "tag block-ref" ? ' data-id="20261119120000-abcdefg" data-subtype="d"' :
            type === "tag pre-block-ref" ? ' data-target="topic" data-notebook="box" data-subtype="d"' : "";
        const tag = `<span data-type="${type}"${attrs}>\u2060topic</span>`;
        const html = paragraph("beforeTAGafter").replace("TAG", `\u200b${tag}\u200b`);
        const select = (element: HTMLElement, range: Range) => range.selectNode(element.querySelector('[data-type~="tag"]'));
        for (const cut of [false, true]) {
            const payload = await copy(html, false, false, select, cut);
            check.equal(payload.plain, "topic", type);
            const template = document.createElement("template");
            template.innerHTML = payload.siyuan;
            const mark = template.content.querySelector('[data-type~="tag"]');
            check.equal(mark.getAttribute("data-type"), type);
            if (type === "tag block-ref") check.equal(mark.getAttribute("data-id"), "20261119120000-abcdefg");
            if (type === "tag pre-block-ref") check.equal(mark.getAttribute("data-target"), "topic");
            if (cut) check.equal(root.querySelector("[spellcheck]").textContent, "beforeafter");
        }
    }

    const adjacent = paragraph("TAGS").replace("TAGS",
        '<span data-type="code">\u2060before</span>\u200b<span data-type="tag">\u2060topic</span>\u200bafter');
    await copy(adjacent, false, false, (element, range) => range.selectNode(element.querySelector('[data-type="tag"]')), true);
    check.equal(root.querySelector("[spellcheck]").textContent, "\u2060before\u200bafter");

    const mirror = await copy('<div class="av" data-node-id="20261119120000-abcdefg" data-type="NodeAttributeView" data-av-id="db" custom-sy-av-view="selected" custom-sy-av-visible-views="selected"><div class="av__cursor" contenteditable="true">&#8203;</div></div>',
        false, false, (element, range) => range.selectNodeContents(element.querySelector(".av__cursor")));
    check.match(mirror.siyuan, /data-type="NodeAttributeView"/);
    check.match(mirror.siyuan, /custom-sy-av-visible-views="selected"/);
    const marked = '<span data-type="text">复旦大学</span>';
    const database = '<div class="av" data-node-id="20261119120000-abcdefg" data-type="NodeAttributeView">' +
        '<div class="av__cell av__cell--select"></div><div class="av__cursor" contenteditable="true">&#8203;</div></div>';
    for (const content of ["复旦大学", ""]) {
        selectedValue = {id: "field", type: "text", text: {content, rich: {spec: 1, format: "kramdown", content: content ? marked : ""}}};
        const cell = await copy(database, false, false, (element, range) => range.selectNodeContents(element.querySelector(".av__cursor")));
        check.equal(cell.plain, content);
        check.deepEqual(JSON.parse(cell.siyuan), [[selectedValue]]);
    }
    const field = paragraph(marked);
    check.equal((await copy(field, true)).plain, marked, "ordinary document blocks still copy as Markdown");
    protyle.lite = true;
    root.classList.add("av__richtext-host");
    const copiedField = await copy(field, true);
    check.equal(copiedField.plain, "复旦大学");
    check.ok(copiedField.siyuan.includes(marked));
    check.equal((await copy(field + paragraph("**第二行**"), true)).plain, "复旦大学\n第二行");
    check.equal((await copy(field, false, false, (element, range) => {
        const text = element.querySelector("span").firstChild;
        range.setStart(text, 0);
        range.setEnd(text, 2);
    })).plain, "复旦");
    root.classList.remove("av__richtext-host");
    protyle.lite = false;
    const imageCount = (html: string) => {
        const container = document.createElement("div");
        container.innerHTML = html;
        return container.querySelectorAll('img.emoji[src="/emojis/custom_clipboard.png"]').length;
    };
    const html = paragraph("First :custom_clipboard:") + paragraph("Second :custom_clipboard:");
    check.equal(imageCount(html), 2);
    const selected = await copy(html);
    check.equal(imageCount(selected.siyuan), 2, "cross-block copy preserves custom emoji nodes");
    check.equal(selected.plain, "First\nSecond", "plain text retains the existing cross-block selection semantics");
    check.equal(imageCount((await copy(html, true)).siyuan), 2, "whole-block copy keeps both emoji");
    check.equal(imageCount((await copy(html, false, true)).siyuan), 2, "rich copy also keeps internal emoji");
    const single = await copy(paragraph("First :custom_clipboard:"));
    check.equal(imageCount(single.siyuan), 1, "single-line copy keeps the image without needing reparsing");

    const partial = await copy(html, false, false, (element, range) => {
        const editables = element.querySelectorAll("[spellcheck]");
        range.setStart(editables[0].firstChild, 2);
        range.setEnd(editables[1], editables[1].childNodes.length);
    });
    check.equal(imageCount(partial.siyuan), 2, "partial boundary paragraphs keep both emoji");
    check.doesNotMatch(partial.siyuan, /First/);
    const cut = await copy(html, false, false, undefined, true);
    check.equal(imageCount(cut.siyuan), 2, "cross-block cut uses the same lossless copy path");

    const tableCellPreview = (blockDOM: string) => {
        const template = document.createElement("template");
        template.innerHTML = blockDOM;
        template.content.querySelectorAll("[data-node-id]").forEach(block => {
            block.setAttribute("data-table-cell-node", "");
            block.removeAttribute("data-node-id");
        });
        template.content.querySelectorAll("[spellcheck]").forEach(content => {
            content.setAttribute("data-table-cell-content", "");
            content.setAttribute("contenteditable", "false");
            content.removeAttribute("spellcheck");
        });
        return '<div data-node-id="20261119120000-abcdefg" data-type="NodeTable" class="table">' +
            '<table><tbody><tr><td><div class="table__cell-rich">' + template.innerHTML + "</div></td></tr></tbody></table></div>";
    };
    const selectCellText = (element: HTMLElement, range: Range) => {
        const contents = element.querySelectorAll("[data-table-cell-content]");
        range.setStart(contents[0].firstChild, 2);
        const last = contents[contents.length - 1].firstChild;
        const text = last.nodeType === Node.TEXT_NODE ? last : last.firstChild;
        range.setEnd(text, 3);
    };
    const preview = tableCellPreview(paragraph("Before<br />next") + paragraph("**After**"));
    for (const isCut of [false, true]) {
        const payload = await copy(preview, false, false, selectCellText, isCut);
        check.equal(payload.plain, "fore\nnext\nAft");
        check.doesNotMatch(payload.siyuan, /data-table-cell-(?:node|content)|Before|After/);
        check.match(payload.html, /<span data-type="strong">Aft<\/span>/);
        check.doesNotMatch(payload.html, /data-table-cell-(?:node|content)/);
        const template = document.createElement("template");
        template.innerHTML = payload.siyuan;
        const blocks = Array.from(template.content.children);
        check.deepEqual(blocks.map(block => block.getAttribute("data-type")), ["NodeParagraph", "NodeParagraph"]);
        const ids = blocks.map(block => block.getAttribute("data-node-id"));
        check.ok(ids.every(Boolean));
        check.equal(new Set(ids).size, 2);
        check.equal(template.content.querySelectorAll('[contenteditable="true"][spellcheck]').length, 2);
        check.doesNotMatch(lute.SpinBlockDOM(payload.siyuan), /data-type="NodeHTMLBlock"/);
    }

    const listPreview = tableCellPreview(paragraph("1. First\n2. Second") + paragraph("**After**"));
    const fromList = await copy(listPreview, false, false, selectCellText);
    const listFragment = document.createElement("template");
    listFragment.innerHTML = fromList.siyuan;
    check.equal(listFragment.content.querySelectorAll('[data-type="NodeListItem"] > .protyle-action').length, 2,
        "copy restores the list marker on the partially selected boundary item");
    check.match(lute.BlockDOM2StdMd(fromList.siyuan), /1\. rst\n2\. Second/);

    for (const payload of [selected, partial, cut]) {
        root.innerHTML = paragraph("Target");
        const range = document.createRange();
        range.selectNodeContents(root.querySelector("[spellcheck]"));
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        const fragment = document.createElement("div");
        fragment.innerHTML = Lute.Sanitize(payload.siyuan);
        check.equal(api.pasteCrossBlockRange(protyle, fragment, range, false), true);
        check.equal(imageCount(root.innerHTML), 2, "pasting immediately displays both custom emoji");
        check.doesNotMatch(root.textContent, /:custom_clipboard:/);
        check.equal(imageCount(lute.SpinBlockDOM(root.innerHTML)), 2, "subsequent editing preserves emoji");
    }
    root.remove();
    return "Text selection clipboard cases passed";
};

test("editor text selections preserve formatting and block structure on the clipboard", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 30000,
}, async () => {
    const sourceFile = createSourceFile("index.ts", read("../wysiwyg/index.ts"));
    const editor = sourceFile.statements.find(isClassDeclaration);
    const methods = editor.members.filter(member => isMethodDeclaration(member) && ["emojiToMd", "clearAttrContent",
        "normalizeCrossBlockCopy", "normalizeTableCellClipboardSelection", "getTableCellClipboardText"
    ].includes(member.name.getText(sourceFile)));
    const bind = editor.members.find(member => isMethodDeclaration(member) &&
        member.name.getText(sourceFile) === "bindCommonEvent");
    assert.ok(bind && isMethodDeclaration(bind));
    const copy = bind.body.statements[0].getText(sourceFile);
    assert.match(copy, /addEventListener\("copy"/);
    let cut = "";
    const visit = (node: import("../../testSupport/typescript.mjs").Node) => {
        if (node.getText(sourceFile).startsWith('this.element.addEventListener("cut",')) {
            cut = node.getText(sourceFile);
            return;
        }
        node.forEachChild(visit);
    };
    visit(sourceFile);
    assert.ok(cut);
    const source = ["queryEmbedClipboard.ts", "hasClosest.ts", "normalizeText.ts", "longTextWrap.ts", "inlineElementBoundary.ts",
        "inlineElementMarker.ts", "blockClipboard.ts", "../wysiwyg/removeEmbed.ts"].map(compileModule).join("\n") +
        extract("../render/av/richTextValue.ts", ["projectAVRichTextPlainBlocks", "AV_RICH_TEXT_SPEC", "AV_RICH_TEXT_FORMAT",
            "getAVTextSource", "getAVTextPlainContent", "getAVTextCopyContent"]) +
        extract("../render/av/cell.ts", ["getAVCellData", "getCellValueText"]) +
        extract("../render/av/richText.ts", ["getAVRichTextPlainContent"]) +
        extract("paste.ts", ["getPlainText", "normalizeVirtualBlockRef", "pasteCrossBlockRange"]) +
        compile(`class CopyEditor {${methods.map(method => method.getText(sourceFile)).join("\n")}
bindCopy(protyle) {${copy}} bindCut(protyle) {${cut}}}`);
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-text-selection-clipboard-"));
    const script = path.join(temporary, "run.cjs");
    const lutePath = path.resolve(__dirname, "../../../stage/protyle/js/lute/lute.min.js");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        await win.webContents.executeJavaScript(require("node:fs").readFileSync(${JSON.stringify(lutePath)}, "utf8"));
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(
        `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(source)})`)}));
        win.destroy();
        app.exit(0);
    } catch (error) {
        console.error(error);
        win.destroy();
        app.exit(1);
    }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, timeout: 25000, windowsHide: true});
        assert.match(result.stdout, /Text selection clipboard cases passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) &&
            path.basename(temporary).startsWith("siyuan-text-selection-clipboard-")) {
            rmSync(temporary, {recursive: true, force: true});
        }
    }
});
