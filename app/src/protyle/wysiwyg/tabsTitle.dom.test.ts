import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compile as compileSCSS, Logger} from "sass";
import {createSourceFile, isIfStatement, isMethodDeclaration, isVariableStatement, Node, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (source: string, css: string) => {
    const check = require("node:assert/strict");
    const focused: Element[] = [];
    const updates: string[] = [];
    const api = new Function("focusBlock", "hideElements", "updateTransaction", source +
        "\nreturn {tabsRender, destroyTabsRender, titleKeydown, TitleHint, openAddMenu, recordNativeInputUndo};")(
        (element: Element) => focused.push(element),
        (_types: string[], protyle: IProtyle) => protyle.hint.element.classList.add("fn__none"),
        (_protyle: IProtyle, _block: Element, oldHTML: string) => updates.push(oldHTML));
    const editor = document.createElement("div");
    editor.className = "protyle-wysiwyg";
    document.body.append(editor);
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    try {
        const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        editor.innerHTML = '<div class="tabs" data-tabs-ready="true" data-tabs-orientation="horizontal" style="width: 218px">' +
            '<div class="tabs-header"><div class="tabs-list" aria-orientation="horizontal">' +
            '<button class="tabs-tab"><span class="tabs-tab-label">Short</span></button>'.repeat(6) +
            '</div><button class="tabs-control">+</button></div></div>';
        const list = editor.querySelector<HTMLElement>(".tabs-list");
        const mask = () => getComputedStyle(list).maskImage;
        await paint();
        check.match(mask(), /to left/);
        check.equal(getComputedStyle(editor.querySelector(".tabs-control")).maskImage, "none");
        list.scrollLeft = (list.scrollWidth - list.clientWidth) / 2;
        await paint();
        check.match(mask(), /100% - 12px/);
        list.scrollLeft = list.scrollWidth;
        await paint();
        check.match(mask(), /to right/);
        check.doesNotMatch(mask(), /100% - 12px/);
        const buttons = Array.from(list.children);
        list.replaceChildren(buttons[0]);
        await paint();
        check.equal(mask(), "none", "removing overflow at the end clears the start mask");
        list.replaceChildren(...buttons);
        await paint();
        check.match(mask(), /to left/);
        editor.firstElementChild.setAttribute("custom-sy-tabs-wrap", "true");
        await paint();
        check.ok(list.lastElementChild.getBoundingClientRect().top > list.firstElementChild.getBoundingClientRect().top);
        check.equal(list.clientWidth, list.scrollWidth);
        check.equal(mask(), "none");
        const label = list.querySelector(".tabs-tab-label");
        check.equal(getComputedStyle(label).maskImage, "none");
        label.textContent = "Long title ".repeat(10);
        await paint();
        check.match(getComputedStyle(label).maskImage, /to left/);
        check.equal(getComputedStyle(label.parentElement).maskImage, "none");
        label.textContent = "Short";
        await paint();
        check.equal(getComputedStyle(label).maskImage, "none");
        for (const extension of ["svg", "png"]) {
            const imageHTML = "\u200b<span contenteditable=\"false\" data-type=\"img\" class=\"img\">" +
                `<span> </span><span><img src="/assets/large.${extension}" alt=" Picture " width="600" height="900">` +
                "</span><span> </span><span class=\"img__title\">Image controls</span></span>";
            for (const [titleHTML, expectedTooltip] of [
                [`<img class="emoji" src="/emojis/custom.${extension}">`, "Untitled"],
                [`<img src="/assets/image.${extension}">`, "Untitled"],
                ["<span contenteditable=\"false\" data-type=\"img\" class=\"img\"><span> </span><span>" +
                    `<img src="/assets/large.${extension}" width="600" height="900"></span><span> </span></span>`, "Untitled"],
                [`A<img class="emoji" src="/emojis/custom.${extension}">B`, "AB"],
                [`<img class="emoji" src="/emojis/custom.${extension}"><img class="emoji" src="/emojis/second.${extension}">`, "Untitled"],
                ["&#x1f600;", "😀"], ["", "Untitled"], ["<strong>A</strong><br>B", "A B"],
                [`${imageHTML}234`, "234"], [`A${imageHTML}B`, "AB"], [`A ${imageHTML} B`, "A  B"],
                [imageHTML, "Picture"], [imageHTML.replace('alt=" Picture "', 'alt=" \u200b "'), "Untitled"],
                [`<img alt=" First " src="/assets/first.${extension}"><img alt=" Second " src="/assets/second.${extension}">`, "First Second"],
                ["  A  B  ", "A  B"],
            ]) {
                editor.innerHTML = '<div class="tabs" data-type="NodeTabs" data-node-id="tabs">' +
                    '<div class="tab-item" data-type="NodeTabItem" data-node-id="item">' +
                    '<div class="tab-item-info"><span class="tab-item-title callout-title" contenteditable="true">' +
                    titleHTML + '</span></div><div class="tab-item-content">Body</div></div></div>';
                api.tabsRender(editor, {label: "Untitled"});
                const title = editor.querySelector<HTMLElement>(".tab-item-title");
                const label = editor.querySelector(".tabs-tab-label");
                check.equal(editor.querySelector(".tabs-tab").getAttribute("aria-label"), expectedTooltip,
                    "tab tooltips contain title text or normalized image alternatives: " + titleHTML);
                label.querySelectorAll("img").forEach(image => {
                    check.ok(image.getBoundingClientRect().height <= 22, "tab label images fit the header height");
                });
                editor.querySelector(".tab-item-info").classList.add("tabs-title-editor");
                title.querySelectorAll("img").forEach(image => {
                    check.ok(image.getBoundingClientRect().height <= 22, "title editor images fit the header height");
                });
                check.equal(label.querySelectorAll("img").length, title.querySelectorAll("img").length);
                check.equal(label.textContent, titleHTML.includes("<br>") ? "A B" :
                    title.textContent || (titleHTML ? "" : "Untitled"));
                for (let index = 0; index <= title.childNodes.length; index++) {
                    const range = document.createRange();
                    range.setStart(title, index);
                    range.collapse(true);
                    for (const key of ["Delete", "Backspace", "ArrowLeft", "ArrowRight"]) {
                        const event = new KeyboardEvent("keydown", {key, cancelable: true});
                        api.titleKeydown(title, editor, range, event, {
                            wysiwyg: {element: editor},
                            hint: {element: {classList: {contains: () => true}}},
                        });
                        const boundary = key === "Backspace" || key === "ArrowLeft" ?
                            index === 0 : index === title.childNodes.length;
                        check.equal(event.defaultPrevented, boundary, `${titleHTML}: ${key} at ${index}`);
                    }
                }
                // 原生删除仍能移除图片，标题栏重绘后与源标题一致。
                const image = title.querySelector("img");
                if (image) {
                    const range = document.createRange();
                    range.selectNode(image);
                    range.deleteContents();
                    api.tabsRender(editor, {label: "Untitled"});
                    check.equal(editor.querySelectorAll(".tabs-tab-label img").length, title.querySelectorAll("img").length);
                }
                api.destroyTabsRender(editor);
            }
        }
        editor.innerHTML = '<div class="tabs" data-type="NodeTabs" data-node-id="tabs">' +
            '<div class="tab-item" data-type="NodeTabItem" data-node-id="item" data-tabs-editing="true">' +
            '<div class="tab-item-info"><span class="tab-item-title callout-title" contenteditable="true">Title</span>' +
            '</div><div class="tab-item-content">Body</div></div></div>';
        api.tabsRender(editor, {label: "Untitled", readonly: () => false});
        const item = editor.querySelector<HTMLElement>(".tab-item");
        const title = editor.querySelector<HTMLElement>(".tab-item-title");
        for (const selector of ["keyboardToolbar", "protyle-hint", "outside"]) {
            title.focus();
            const range = document.createRange();
            range.selectNodeContents(title);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            item.dataset.tabsEditing = "true";
            const panel = document.createElement("div");
            if (selector === "keyboardToolbar") {
                panel.id = selector;
            } else {
                panel.className = selector;
            }
            const input = document.createElement("input");
            panel.append(input);
            document.body.append(panel);
            if (selector === "keyboardToolbar") {
                const util = document.createElement("div");
                util.className = "keyboard__util";
                util.append(input);
                panel.append(util);
                const button = document.createElement("button");
                button.className = "keyboard__action";
                button.dataset.type = "done";
                button.innerHTML = "<svg><use></use></svg>";
                panel.append(button);
                const protyle = {toolbar: {range}, contentElement: {scrollTop: 0}};
                api.openAddMenu(protyle, panel, button, range);
                check.notEqual(protyle.toolbar.range, range);
                check.equal(document.activeElement, util);
            } else {
                input.focus();
            }
            await new Promise(resolve => setTimeout(resolve, 0));
            check.equal(item.dataset.tabsEditing, selector === "outside" ? "false" : "true",
                selector + ": " + document.activeElement.outerHTML);
            panel.remove();
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        api.destroyTabsRender(editor);
        editor.innerHTML = '<div contenteditable="true">before</div>' +
            '<div class="callout" data-type="NodeCallout" data-subtype="TIP" data-node-id="callout"><div class="callout-info">' +
            '<span class="callout-title" contenteditable="true">字</span></div><div class="callout-content"></div>' +
            '<div class="protyle-attr" contenteditable="false"></div></div><div contenteditable="true">after</div>';
        const callout = editor.children[1];
        const heading = callout.querySelector(".callout-title");
        const body = callout.querySelector(".callout-content");
        const caret = document.createRange();
        const lastHTMLs: Record<string, string> = {};
        const press = (key = "Backspace", options: KeyboardEventInit = {}) => {
            const event = new KeyboardEvent("keydown", {key, cancelable: true, ...options});
            api.titleKeydown(heading, callout, caret, event, {wysiwyg: {element: editor, lastHTMLs}});
            return event.defaultPrevented;
        };
        caret.selectNodeContents(heading);
        check.equal(press(), false);
        caret.collapse(false);
        check.equal(press(), false, "the last character is deleted by native editing");
        for (const html of [" ", "<img>", '<span data-type="inline-math"></span>', "<br>"]) {
            heading.innerHTML = html;
            caret.selectNodeContents(heading);
            if (html !== "<br>") caret.collapse(true);
            press();
        }
        heading.innerHTML = "<br>";
        caret.selectNodeContents(heading);
        caret.collapse(true);
        press("Delete");
        press("Backspace", {isComposing: true});
        press("Backspace", {ctrlKey: true});
        callout.setAttribute("data-type", "NodeTabItem");
        press();
        callout.setAttribute("data-type", "NodeCallout");
        body.append(document.createElement("div"));
        press();
        body.replaceChildren();
        check.equal(updates.length, 0);
        lastHTMLs.callout = callout.outerHTML;
        (heading as HTMLElement).focus();
        check.equal(press(), true);
        check.equal(updates.length, 1);
        check.match(updates[0], /NodeCallout.*<wbr>/);
        const paragraph = editor.children[1];
        check.equal(paragraph.getAttribute("data-node-id"), "callout");
        check.equal(paragraph.getAttribute("data-type"), "NodeParagraph");
        check.equal(paragraph.className, "p");
        check.equal(paragraph.hasAttribute("data-subtype"), false);
        check.equal(window.getSelection().anchorNode, paragraph.firstElementChild);
        check.ok(window.getSelection().isCollapsed);
        // 软键盘直接提交文字时没有新的 keydown 或 compositionstart，撤销输入应回到空段落。
        api.recordNativeInputUndo(new InputEvent("beforeinput", {inputType: "insertText", data: "new"}), editor, lastHTMLs);
        check.match(lastHTMLs.callout, /NodeParagraph.*<wbr>/);
        check.equal(lastHTMLs.callout.replace("<wbr>", ""), paragraph.outerHTML);
        document.execCommand("insertText", false, "new");
        check.deepEqual(Array.from(editor.children, item => item.textContent), ["before", "new", "after"]);
        for (const titleClass of ["callout-title", "callout-title tab-item-title"]) {
            editor.innerHTML = `<span class="${titleClass}" contenteditable="true">/</span>`;
            const title = editor.firstElementChild;
            const range = document.createRange();
            range.selectNodeContents(title);
            range.collapse(false);
            const hint = new api.TitleHint();
            hint.element = document.createElement("div");
            hint.element.innerHTML = '<div><button class="b3-list-item b3-list-item--focus" data-value="first">First</button>' +
                '<button class="b3-list-item" data-value="second">Second</button></div>';
            editor.append(hint.element);
            const filled: string[] = [];
            hint.fill = (value: string) => filled.push(value);
            const protyle = {hint};
            const dispatch = (key: string, modifiers: KeyboardEventInit = {}) => {
                const event = new KeyboardEvent("keydown", {key, cancelable: true, ...modifiers});
                api.titleKeydown(title, editor, range, event, protyle);
                return event;
            };
            check.equal(dispatch("ArrowDown").defaultPrevented, true);
            check.equal(hint.element.querySelector(".b3-list-item--focus").dataset.value, "second");
            check.equal(dispatch("Enter").defaultPrevented, true);
            check.deepEqual(filled, ["second"]);
            check.equal(focused.length, 0);
            check.equal(dispatch("ArrowUp").defaultPrevented, true);
            check.equal(hint.element.querySelector(".b3-list-item--focus").dataset.value, "first");
            for (const modifiers of [{altKey: true}, {shiftKey: true}, {isComposing: true}]) {
                dispatch("Enter", modifiers);
                check.deepEqual(filled, ["second"]);
            }
            focused.length = 0;
            dispatch("ArrowLeft");
            check.equal(hint.element.classList.contains("fn__none"), true);
            dispatch("Enter");
            check.deepEqual(filled, ["second"]);
            check.equal(focused.length, 1);
            focused.length = 0;
            hint.element.classList.remove("fn__none");
            hint.element.innerHTML = '<div class="emojis"><button data-unicode="custom.svg"></button></div>';
            const moved: string[] = [];
            let deactivated = 0;
            hint.emojiPanel = {
                getCurrentElement: () => hint.element.querySelector("button"),
                moveSelection: (key: string) => moved.push(key),
                deactivate: () => deactivated++,
            };
            dispatch("ArrowRight");
            check.deepEqual(moved, ["ArrowRight"]);
            dispatch("Enter");
            check.deepEqual(filled, ["second", "custom.svg"]);
            check.equal(deactivated, 1);
            check.equal(focused.length, 0);
        }
    } finally {
        api.destroyTabsRender(editor);
        editor.remove();
        style.remove();
    }
    return "tabs-emoji-ok";
};

test("titles prioritize hint selection and preserve custom emoji and editing boundaries", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const compile = (source: string) => transpileModule(source.replace(/^import [\s\S]*?;\r?\n/gm, "")
        .replace(/^export /gm, ""), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const file = "src/protyle/wysiwyg/keydown.ts";
    const ast = createSourceFile(file, readFileSync(file, "utf8"));
    let handler: string;
    const visit = (node: Node) => {
        if (isIfStatement(node) && node.expression.getText(ast) ===
            "calloutTitleElement && !event.isComposing && !blockSelectionModeElement") {
            handler = node.getText(ast);
        }
        node.forEachChild(visit);
    };
    visit(ast);
    assert.ok(handler);
    const declaration = (file: string, name: string) => {
        const tree = createSourceFile(file, readFileSync(file, "utf8"));
        const match = tree.statements.find(statement => isVariableStatement(statement) &&
            statement.declarationList.declarations.some(item => item.name.getText(tree) === name));
        assert.ok(match, name);
        return compile(match.getText(tree));
    };
    const mobileFile = "src/mobile/util/keyboardToolbar.ts";
    const mobileAst = createSourceFile(mobileFile, readFileSync(mobileFile, "utf8"));
    let addHandler: string;
    const visitMobile = (node: Node) => {
        if (isIfStatement(node) && node.expression.getText(mobileAst) === 'type === "add"') {
            addHandler = node.thenStatement.getText(mobileAst);
        }
        node.forEachChild(visitMobile);
    };
    visitMobile(mobileAst);
    assert.ok(addHandler);
    const hintAst = createSourceFile("hint.ts", readFileSync("src/protyle/hint/index.ts", "utf8"));
    let select: string;
    const visitHint = (node: Node) => {
        if (isMethodDeclaration(node) && node.name.getText(hintAst) === "select") {
            select = node.getText(hintAst);
        }
        node.forEachChild(visitHint);
    };
    visitHint(hintAst);
    assert.ok(select);
    const source = ["src/util/escape.ts", "src/util/upDownHint.ts", "src/protyle/util/selectionOffsets.ts",
        "src/util/tabHoverSwitch.ts", "src/protyle/render/tabsState.ts", "src/protyle/render/tabsDrag.ts",
        "src/protyle/render/tabsAttributes.ts", "src/protyle/render/tabsVisibility.ts",
        "src/protyle/render/tabsRender.ts", "src/protyle/wysiwyg/blockSelection.ts"]
        .map(file => compile(readFileSync(file, "utf8"))).join("\n") +
        declaration("src/protyle/wysiwyg/remove.ts", "removeEmptyCallout") +
        declaration("src/protyle/wysiwyg/nativeInputUndo.ts", "recordNativeInputUndo") +
        declaration("src/block/util.ts", "genEmptyElement") +
        declaration("src/protyle/util/selection.ts", "focusByWbr") + compile(`
        window.siyuan = {config: {editor: {spellcheck: false}}};
        const hasClosestBlock = title => title.closest("[data-node-id]");
        const matchHotKey = () => false;
        const isNotCtrl = event => !event.ctrlKey && !event.metaKey;
        const isOnlyMeta = event => event.ctrlKey || event.metaKey;
        const Constants = {ZWSP: "\\u200b"};
        const resetKeyboardToolbarUtilButtons = () => {};
        const renderSlashMenu = () => {};
        const showKeyboardToolbarUtil = () => {};
        const hideAndroidKeyboardForPanel = () => {};
        const openAddMenu = (protyle, toolbarElement, buttonElement, range) => ${addHandler};
        class TitleHint {${select}}
        const titleKeydown = (calloutTitleElement, nodeElement, range, event, protyle) => {
            const blockSelectionModeElement = undefined;
            ${handler}
        };`);
    const directory = mkdtempSync(path.join(tmpdir(), "siyuan-tabs-emoji-"));
    const css = ["util/_keyframes", "protyle/_tabs"].map(name =>
        compileSCSS("src/assets/scss/" + name + ".scss", {logger: Logger.silent}).css).join("\n");
    const script = path.join(directory, "main.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(directory, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    try {
        await win.loadURL("about:blank");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(
        `const __name = value => value; try { (${browserCases.toString()})(${JSON.stringify(source)}, ${JSON.stringify(css)}) } catch (error) { error.stack }`)}));
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script],
            {env, timeout: 40000, windowsHide: true});
        assert.match(result.stdout, /tabs-emoji-ok/);
    } finally {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()));
        assert.ok(path.basename(directory).startsWith("siyuan-tabs-emoji-"));
        rmSync(directory, {recursive: true, force: true});
    }
});
