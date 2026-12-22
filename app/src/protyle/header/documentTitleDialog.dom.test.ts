import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("rename keeps Tab inside the dialog and lets Escape dismiss editor overlays before the draft", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const desktop = require("ifdef-loader/preprocessor").parse(
        readFileSync("src/protyle/header/documentTitleDialog.ts", "utf8"), {MOBILE: false, BROWSER: false});
    const sources = browserSources({dialog: "src/dialog/index.ts", editor: "src/protyle/header/documentTitleEditor.ts"});
    sources.rename = transpileModule(desktop, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    const css = readFileSync("appearance/themes/midnight/theme.css", "utf8") +
        compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (sources, css) => {
        document.head.innerHTML = "<style>" + css + " * {transition: none !important; animation: none !important}</style>";
        const hiddenOverlay = () => Object.assign(document.createElement("div"), {className: "fn__none"});
        const menu = hiddenOverlay();
        const hintElement = hiddenOverlay();
        const toolbar = {element: hiddenOverlay(), subElement: hiddenOverlay()};
        Object.assign(window, {siyuan: {ws: {app: {}}, dialogs: [], zIndex: 1, menus: {menu: {element: menu}},
            languages: {rename: "Rename", cancel: "Cancel", confirm: "Confirm"}}});
        const noop = () => {};
        const deps = {
            genUUID: () => "rename", isMobile: () => false, moveResize: noop, Constants: {TIMEOUT_OPENDIALOG: 0},
            isAbove: () => false, destroyDialogBlockPanels: noop,
            getDialogBlockPanel: noop, getAnchoredInputMask: noop, escapeHtml: (value: string) => value,
            registerEditorSave: noop, registerDocumentTitleDialog: noop, matchHotKey: noop,
            copyDocumentTitleTarget: noop, isDocumentTitleBlockHotkey: noop,
        };
        const api = deps as typeof deps & typeof import("./documentTitleDialog") & typeof import("./documentTitleEditor");
        for (const source of [sources.dialog, sources.editor, sources.rename]) {
            new Function("exports", "require", source)(api, () => api);
        }
        Object.assign(api, {Protyle: class {
            protyle: {element: HTMLElement};
            destroy() {}
            constructor(_app: unknown, element: HTMLElement, options: {after: (protyle: unknown) => void}) {
                const owner = {element, block: {}, title: {
                    mountEditorOnly(field: HTMLElement) {
                        field.innerHTML = '<div class="protyle-title__rich"><div class="protyle-wysiwyg" contenteditable="true">' +
                            '<div data-type="NodeParagraph"><div contenteditable="true" class="protyle-title__input"><em>Draft</em></div></div></div></div>';
                        const wysiwyg = field.querySelector<HTMLElement>(".protyle-wysiwyg");
                        const editor = Object.assign(Object.create(api.DocumentTitleEditor.prototype),
                            {owner, fragment: {wysiwyg, hintElement, protyle: {toolbar}}});
                        field.firstElementChild.addEventListener("keydown", event => editor.keydown(event), true);
                        wysiwyg.addEventListener("keydown", event => {
                            if (event.key === "Tab") {
                                event.preventDefault();
                                wysiwyg.textContent += "indent";
                            }
                        });
                    },
                    async openEditor() { element.querySelector<HTMLElement>(".protyle-wysiwyg").focus(); },
                }};
                this.protyle = owner;
                options.after(this);
            }
        }});
        const {element} = api.openDocumentTitleDialog({id: "doc"});
        if (!element.querySelector('[data-type="confirm"].b3-button--text')) throw Error("Expected a desktop rename text button");
        const icon = element.querySelector(".b3-dialog__header .b3-dialog__icon");
        if (icon?.getAttribute("aria-hidden") !== "true" || icon.querySelector("use").getAttribute("xlink:href") !== "#iconEdit") {
            throw Error("Missing rename icon");
        }
        const pressEscape = (options: KeyboardEventInit = {}) => {
            const field = element.querySelector(".document-title-dialog__editor .protyle-wysiwyg");
            field.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, ...options}));
            if (element.dataset.dialogClosing) throw Error("Escape discarded a draft while the editor was handling it");
        };
        for (const overlay of [hintElement, toolbar.element, toolbar.subElement, menu]) {
            overlay.classList.remove("fn__none");
            pressEscape();
            overlay.classList.add("fn__none");
        }
        pressEscape({isComposing: true});
        pressEscape({repeat: true});
        return "";
    }, sources, css, {
        show: false,
        interact: async window => {
            const contents = window.webContents;
            const read = () => contents.executeJavaScript(`(() => {
                const field = document.querySelector(".document-title-dialog__editor");
                if (field.textContent !== "Draft") throw Error(field.textContent);
                const focused = document.activeElement.classList.contains("protyle-wysiwyg");
                if ((getComputedStyle(field).boxShadow !== "none") !== focused) throw Error("Incorrect field focus");
                return focused ? "title" : document.activeElement.dataset.type;
            })()`);
            const sequence = [await read()];
            for (const modifiers of [0, 0, 0, 8, 8, 8]) {
                for (const type of ["keyDown", "keyUp"]) {
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent",
                        {type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers});
                }
                sequence.push(await read());
            }
            for (const type of ["keyDown", "keyUp"]) {
                await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
            }
            if (await contents.executeJavaScript('document.querySelector(".document-title-dialog") !== null && !document.querySelector("[data-dialog-closing]")')) {
                throw Error("Escape should close the rename dialog");
            }
            return sequence.join(",");
        },
    });
    assert.equal(result.trim(), "title,cancel,confirm,title,confirm,cancel,title");
});
