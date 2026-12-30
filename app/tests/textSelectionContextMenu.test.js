const assert = require("node:assert/strict");
const {readFileSync, mkdtempSync, rmSync} = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("../src/testSupport/typescript.mts");

const sources = () => {
    const editor = ts.createSourceFile("index.ts", readFileSync(path.join(__dirname,
        "../src/protyle/wysiwyg/index.ts"), "utf8"));
    const bindings = [];
    const visit = node => {
        if (ts.isCallExpression(node) && node.expression.getText(editor) === "this.element.addEventListener" &&
            ["contextmenu", "pointerdown"].includes(node.arguments[0]?.text) &&
            node.getText(editor).includes("beforeContextmenuRange")) {
            bindings.push(node.getText(editor));
        }
        node.forEachChild(visit);
    };
    visit(editor);
    assert.equal(bindings.length, 2);
    const editorSource = editor.getFullText();
    const setup = editorSource.slice(editorSource.indexOf("        let beforeContextmenuRange: Range;"),
        editorSource.indexOf(bindings[0]));
    const selection = ts.createSourceFile("selection.ts", readFileSync(path.join(__dirname,
        "../src/protyle/util/selection.ts"), "utf8"));
    const range = selection.statements.find(node => ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(item => item.name.getText(selection) === "getEditorRange"));
    assert.ok(range);
    const wordSelection = readFileSync(path.join(__dirname, "../src/mobile/util/wordSelection.ts"), "utf8")
        .replaceAll("export const ", "const ");
    const preprocess = (source, mobile) => {
        const active = [true];
        return source.split("\n").filter(line => {
            const condition = line.match(/^\s*\/\/\/ #if (.+)/);
            if (condition) {
                active.push(active.at(-1) && Function(`return ${condition[1]
                    .replaceAll("MOBILE", String(mobile)).replaceAll("BROWSER", "true")}`)());
            } else if (/^\s*\/\/\/ #else/.test(line)) {
                active[active.length - 1] = active.at(-2) && !active.at(-1);
            } else if (/^\s*\/\/\/ #endif/.test(line)) {
                active.pop();
            } else {
                return active.at(-1);
            }
            return false;
        }).join("\n");
    };
    const touchSelection = readFileSync(path.join(__dirname, "../src/protyle/wysiwyg/touchBlockSelection.ts"), "utf8")
        .replace(/^import .*;\r?\n/gm, "").replaceAll("export const ", "const ");
    const nativeMenu = ts.createSourceFile("nativeTextMenu.ts", readFileSync(path.join(__dirname,
        "../src/protyle/wysiwyg/nativeTextMenu.ts"), "utf8"));
    const nativeMenuGuards = nativeMenu.statements.filter(node => ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(item =>
            ["usesNativeTextMenu", "shouldUseNativeTextMenu"].includes(item.name.getText(nativeMenu))));
    assert.equal(nativeMenuGuards.length, 2);
    return [false, true].map(mobile => ts.transpileModule(preprocess(
        `const bind = function(protyle) {${setup}${bindings.join(";\n")};};\n` +
        range.getText(selection).replace("export ", "") + "\n" + wordSelection + "\n" + touchSelection + "\n" +
        nativeMenuGuards.map(node => node.getText(nativeMenu).replace("export ", "")).join("\n"), mobile), {
        compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
    }).outputText);
};

const cases = async compiled => {
    const check = require("node:assert/strict");
    for (const mobile of [false, true]) {
        document.body.innerHTML = `<div class="protyle-wysiwyg" contenteditable="true">${
            ["first", "middle", "last", "outside"].map(id =>
                `<div data-node-id="${id}" data-type="NodeParagraph"><div contenteditable="true">${id} text</div></div>`).join("")}</div>`;
        const root = document.body.firstElementChild;
        const blocks = Array.from(root.children);
        const texts = blocks.map(block => block.firstElementChild.firstChild);
        const selection = getSelection();
        const menus = [];
        const callbacks = {};
        let platform = "body--windows";
        const protyle = {element: root, wysiwyg: {element: root}, toolbar: {
            isMultiSelectMode: () => false, element: document.createElement("div"), subElement: document.createElement("div"),
        }, gutter: {renderMenu: () => menus.push({blockMenu: true})}};
        protyle.toolbar.element.classList.add("fn__none");
        const closest = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest("[data-node-id]");
        const dependencies = {
            Constants: {TIMEOUT_LONGPRESS: 460},
            isMobile: () => mobile,
            isInAndroid: () => platform === "body--android",
            resolvePlatformClass: () => platform,
            getBlockSelectionModeElement: () => undefined,
            isInEmbedBlock: () => undefined,
            hasClosestBlock: closest,
            hasClosestByClassName: (node, name) => node.closest(`.${name}`),
            hasClosestByAttribute: (node, name, value) => node.closest(`[${name}="${value}"]`),
            isNotEditBlock: () => false,
            requestSpellcheckContext: async () => undefined,
            addSpellcheckMenuItems() {},
            getAtomicVerticalNavigationOwner: () => undefined,
            getContenteditableElement: element => element.querySelector('[contenteditable="true"]'),
            window: {siyuan: {menus: {menu: {remove() {}, popup() {}, fullscreen() {}}}}},
        };
        const api = Function(...Object.keys(dependencies), `${compiled[Number(mobile)]}\nreturn {bind, getEditorRange};`)(
            ...Object.values(dependencies));
        dependencies.contentMenu = (owner, block) => {
            const range = api.getEditorRange(block);
            menus.push({block, text: range.toString(), copy: () => api.getEditorRange(block).toString()});
        };
        const bind = Function(...Object.keys(dependencies), `${compiled[Number(mobile)]}\nreturn bind;`)(
            ...Object.values(dependencies));
        const eventErrors = [];
        const recordEventError = event => { eventErrors.push(event.error); event.preventDefault(); };
        window.addEventListener("error", recordEventError);
        const addEventListener = root.addEventListener.bind(root);
        root.addEventListener = (name, callback) => {
            callbacks[name] = callback;
            if (name !== "contextmenu") addEventListener(name, callback);
        };
        bind.call({element: root}, protyle);
        delete root.addEventListener;
        const pointerdown = (target, pointerType = "mouse") => {
            target.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, pointerType, button: 0}));
            check.deepEqual(eventErrors, [], "pointerdown completes without renderer exceptions");
        };
        // 使用真实 DOM Range 覆盖正反向跨块选区，菜单操作仍应读取完整选区。
        for (const reversed of [false, true]) {
            for (const target of blocks.slice(0, 3)) {
                selection.setBaseAndExtent(texts[reversed ? 2 : 0], reversed ? 4 : 2,
                    texts[reversed ? 0 : 2], reversed ? 2 : 4);
                const expected = selection.getRangeAt(0).toString();
                const visibleText = selection.toString();
                menus.length = 0;
                pointerdown(target.firstElementChild, mobile ? "touch" : "mouse");
                await callbacks.contextmenu({shiftKey: false, target: target.firstElementChild, detail: {},
                    clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() {}});
                check.equal(menus.length, 1, `menu on ${target.dataset.nodeId}, mobile=${mobile}, reversed=${reversed}`);
                check.equal(menus[0].block, blocks[0]);
                check.equal(menus[0].text, expected);
                check.equal(menus[0].copy(), expected);
                check.equal(selection.toString(), visibleText);
            }
        }
        // 桌面端在未选中的块中右键，不应误用另一处的非空选区。
        if (!mobile) {
            menus.length = 0;
            pointerdown(blocks[3].firstElementChild);
            await callbacks.contextmenu({shiftKey: false, target: blocks[3].firstElementChild, detail: {},
                clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() {}});
            check.equal(menus.length, 0);
        }
        selection.collapse(texts[1], 3);
        menus.length = 0;
        pointerdown(blocks[1].firstElementChild, mobile ? "touch" : "mouse");
        await callbacks.contextmenu({shiftKey: false, target: blocks[1].firstElementChild, detail: {},
            clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() {}});
        check.equal(menus.length, 1);
        check.equal(menus[0].block, blocks[1]);
        check.equal(selection.isCollapsed, true);

        // 长按菜单扩展 Android 的中文单字选区，并保留思源菜单与后续复制读取的选区。
        texts[1].textContent = "我的天空大地呀为什么";
        dependencies.window.JSAndroid = {getWordSelection(text, start, end) {
            check.deepEqual({text, start, end}, {text: "我的天空大地呀为什么", start: 8, end: 9});
            return "[7,10]";
        }};
        selection.setBaseAndExtent(texts[1], 8, texts[1], 9);
        menus.length = 0;
        pointerdown(blocks[1].firstElementChild, mobile ? "touch" : "mouse");
        let prevented = false;
        await callbacks.contextmenu({shiftKey: false, target: blocks[1].firstElementChild, detail: {},
            clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() { prevented = true; }});
        check.equal(prevented, true);
        check.equal(menus.length, 1);
        check.equal(menus[0].text, "为什么");
        check.equal(menus[0].copy(), "为什么");
        check.equal(selection.toString(), "为什么");
        delete dependencies.window.JSAndroid;
        for (platform of ["body--ios", "body--android", "body--harmony"]) {
            const selectedText = selection.toString();
            menus.length = 0;
            prevented = false;
            protyle.toolbar.subElement.classList.remove("fn__none");
            await callbacks.contextmenu({shiftKey: false, target: blocks[1].firstElementChild, detail: {},
                clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() { prevented = true; }});
            check.equal(prevented, !mobile, platform);
            check.equal(menus.length, mobile ? 0 : 1, platform);
            check.equal(selection.toString(), selectedText);
            check.equal(protyle.toolbar.subElement.classList.contains("fn__none"), mobile);
        }
        if (mobile) {
            dependencies.window.JSHarmony = {setNativeTextSelectionMenuDisabled() {}};
            menus.length = 0;
            await callbacks.contextmenu({shiftKey: false, target: blocks[1].firstElementChild, detail: {},
                clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() {}});
            check.equal(menus.length, 1, "Harmony clients managing their native menu show the SiYuan menu");
            platform = "body--android";
            menus.length = 0;
            await callbacks.contextmenu({shiftKey: false, target: root, detail: {target: blocks[1].firstElementChild},
                clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() {}});
            check.equal(menus.length, 1, "an explicit keyboard menu still opens");
            menus.length = 0;
            const editable = blocks[1].firstElementChild;
            pointerdown(editable, "touch");
            editable.dispatchEvent(new MouseEvent("mousedown", {button: 0, detail: 2, bubbles: true}));
            for (const selected of [true, false]) {
                if (!selected) selection.collapse(texts[1], 8);
                const touchWordMenu = new PointerEvent("contextmenu", {pointerType: "mouse", button: -1, cancelable: true});
                Object.defineProperty(touchWordMenu, "target", {value: editable});
                await callbacks.contextmenu(touchWordMenu);
                check.equal(touchWordMenu.defaultPrevented, selected);
                check.equal(menus.length, 0, "the toolbar opens in dblclick");
            }
            selection.setBaseAndExtent(texts[1], 7, texts[1], 10);
            pointerdown(editable, "touch");
            const longPressMenu = new PointerEvent("contextmenu", {pointerType: "touch", button: -1, cancelable: true});
            Object.defineProperty(longPressMenu, "target", {value: editable});
            await callbacks.contextmenu(longPressMenu);
            check.equal(longPressMenu.defaultPrevented, false, "Android long press keeps the native text menu");
            check.equal(menus.length, 0);

            const lateMenu = new PointerEvent("contextmenu", {pointerType: "mouse", button: -1, cancelable: true});
            Object.defineProperties(lateMenu, {target: {value: blocks[1].firstElementChild}, timeStamp: {value: performance.now() + 1000}});
            await callbacks.contextmenu(lateMenu);
            check.equal(lateMenu.defaultPrevented, true, "an earlier touch does not claim a later menu request");
            check.equal(menus.length, 1);
            menus.length = 0;

            const mouseMenu = new PointerEvent("contextmenu", {pointerType: "mouse", button: 2, cancelable: true, clientX: 20, clientY: 20});
            pointerdown(blocks[1].firstElementChild, "mouse");
            Object.defineProperty(mouseMenu, "target", {value: blocks[1].firstElementChild});
            await callbacks.contextmenu(mouseMenu);
            check.equal(mouseMenu.defaultPrevented, true);
            check.equal(menus.length, 1, "a physical mouse still opens the editor menu");

            const prepared = [];
            dependencies.window.JSAndroid = {
                getWordSelection: () => "[7,10]",
                prepareWordSelection: (...args) => { prepared.push(args); return true; },
            };
            selection.setBaseAndExtent(texts[1], 8, texts[1], 9);
            menus.length = 0;
            await callbacks.contextmenu({isTrusted: true, shiftKey: false, target: blocks[1].firstElementChild, detail: {},
                clientX: 20, clientY: 20, stopPropagation() {}, preventDefault() { check.fail("Prevented native menu"); }});
            check.deepEqual(prepared, [["为什么", -1, 1]]);
            check.equal(selection.toString(), "什");
            check.equal(menus.length, 0);

            pointerdown(editable, "touch");
            editable.dispatchEvent(new MouseEvent("mousedown", {button: 0, detail: 2, bubbles: true}));
            const wordMenu = {isTrusted: true, shiftKey: false, target: editable, detail: {}, timeStamp: performance.now(),
                stopPropagation() {}, preventDefault() { prevented = true; }};
            prevented = false;
            await callbacks.contextmenu(wordMenu);
            check.equal(prevented, false);
            check.equal(prepared.length, 2);
            check.equal(selection.toString(), "什");
            selection.setBaseAndExtent(texts[1], 7, texts[1], 10);
            await callbacks.contextmenu(wordMenu);
            check.equal(prevented, true);
            check.equal(menus.at(-1).text, "为什么");
            selection.extend(texts[1], 9);
            const handleMenu = new PointerEvent("contextmenu", {pointerType: "mouse", button: -1, cancelable: true});
            Object.defineProperties(handleMenu, {target: {value: editable}, timeStamp: {value: performance.now() + 2000}});
            await callbacks.contextmenu(handleMenu);
            check.equal(handleMenu.defaultPrevented, true);
            check.equal(menus.at(-1).copy(), "为什");
            check.equal(prepared.length, 2);

            // 锁定文档后正文仍有 spellcheck 标记，Android 长按和拖动选区都由系统接管。
            protyle.disabled = true;
            root.dataset.readonly = "true";
            root.contentEditable = "false";
            editable.contentEditable = "false";
            editable.spellcheck = false;
            menus.length = 0;
            pointerdown(editable, "touch");
            for (const end of [8, 10]) {
                selection.setBaseAndExtent(texts[1], 7, texts[1], end);
                protyle.toolbar.subElement.classList.remove("fn__none");
                const press = new PointerEvent("contextmenu", {pointerType: "touch", button: -1, cancelable: true});
                Object.defineProperty(press, "target", {value: editable});
                await callbacks.contextmenu(press);
                check.equal(press.defaultPrevented, false, "read-only selections keep the system menu");
                check.equal(menus.length, 0);
                check.ok(protyle.toolbar.subElement.classList.contains("fn__none"));
                check.equal(selection.toString(), texts[1].data.slice(7, end));
            }
            const useNative = Function(...Object.keys(dependencies), compiled[1] + "\nreturn shouldUseNativeTextMenu;")(
                ...Object.values(dependencies));
            const inline = document.createElement("span");
            editable.append(inline);
            check.ok(useNative(inline, root));
            for (const type of ["block-ref", "a", "tag", "inline-math"]) {
                inline.dataset.type = type;
                check.equal(useNative(inline, root), false, type);
            }
            delete inline.dataset.type;
            inline.contentEditable = "false";
            check.equal(useNative(inline, root), false, "nested non-text content");
            platform = "body--ios";
            check.equal(useNative(editable, root), false, "iOS read-only menu is unchanged");
        }
        window.removeEventListener("error", recordEventError);
    }
    return "Text selection context menu cases passed";
};

if (process.versions.electron && process.type === "browser") {
    const {app, BrowserWindow} = require("electron");
    app.setPath("userData", process.argv[2]);
    app.commandLine.appendSwitch("disable-gpu");
    app.whenReady().then(async () => {
        const win = new BrowserWindow({show: false, webPreferences: {
            nodeIntegration: true, contextIsolation: false, offscreen: true,
        }});
        let code = 0;
        try {
            await win.loadURL("data:text/html,<html><body></body></html>");
            const result = await win.webContents.executeJavaScript(`(${cases.toString()})(${JSON.stringify(sources())})`);
            assert.equal(result, "Text selection context menu cases passed");
            console.log(result);
        } catch (error) {
            console.error(error);
            code = 1;
        } finally {
            win.destroy();
            app.exit(code);
        }
    });
} else {
    require("node:test").test("context menus preserve forward and backward cross-block text selections", {
        skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
        timeout: 45000,
    }, async () => {
        const profile = mkdtempSync(path.join(os.tmpdir(), "siyuan-text-menu-test-"));
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        try {
            const {stdout} = await require("node:util").promisify(require("node:child_process").execFile)(
                require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 40000});
            assert.match(stdout, /Text selection context menu cases passed/);
        } finally {
            assert.ok(path.resolve(profile).startsWith(path.resolve(os.tmpdir()) + path.sep));
            rmSync(profile, {recursive: true, force: true});
        }
    });
}
