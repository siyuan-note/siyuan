import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compile} from "sass";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {FLASHCARD_SLASH_TYPES, type IFlashcardV2ClozeDraft, type IFlashcardV2SlashDraft, type TFlashcardAuthoringMode} from "./flashcardV2AuthoringTypes";
import {matchShortcut} from "../util/shortcut";

const browserCase = async (source: string, slashTypes: typeof FLASHCARD_SLASH_TYPES) => {
    const editor = document.createElement("div");
    document.body.appendChild(editor);
    const paragraph = (id: string, value: string) => {
        const block = document.createElement("div");
        block.dataset.type = "NodeParagraph";
        block.dataset.nodeId = id;
        const editable = document.createElement("div");
        editable.contentEditable = "true";
        editable.textContent = value;
        block.appendChild(editable);
        return block;
    };
    let id = 0;
    let confirm: () => void;
    let cancel: () => void;
    let title: string;
    const transactions: Array<Array<{action: string; data: string; id: string}>> = [];
    const stored = new Map<string, string>();
    let opened: IFlashcardV2SlashDraft;
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const undoMarks: boolean[] = [];
    let persisted = 0;
    const undoContext = {focus: "caret"};
    const dependencies: Record<string, unknown> = {
        "../block/util": {genEmptyElement: () => paragraph("new-" + (++id), "")},
        "../constants": {Constants: {ZWSP: "\u200b", ATTRIBUTE_EDITING: "data-editing"}},
        "../dialog/message": {showMessage: () => { throw new Error("Unexpected failure"); }},
        "../util/fetch": {fetchSyncPost: async (_url: string, {ids}: {ids: string[]}) =>
            ({code: 0, data: Object.fromEntries(ids.map(id => [id, stored.get(id)]))})},
        "./flashcardV2": {openFlashcardV2SourceMode: (_ids: string[], _mode: string, _cloze: unknown,
            draft: IFlashcardV2SlashDraft) => { opened = draft; }},
        "./flashcardV2AuthoringTypes": {FLASHCARD_SLASH_TYPES: slashTypes},
        "../dialog/confirmDialog": {confirmDialog: (options: {confirm: () => void; cancel: () => void; title: string}) => {
            ({confirm, cancel, title} = options);
        }},
        "../protyle/util/selection": {focusBlock: (): void => undefined, focusByOffset: (element: HTMLElement, offset: number) => {
            const range = document.createRange();
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            let text = walker.nextNode();
            while (text && offset > text.textContent.length) {
                offset -= text.textContent.length;
                text = walker.nextNode();
            }
            range.setStart(text || element, text ? offset : 0);
            range.collapse(true);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }, getUndoFocusContext: (_editor: unknown, caret: Range) => {
            undoMarks.push(caret.collapsed);
            return undoContext;
        }},
        "../protyle/util/selectionOffsets": {focusByRange: (range: Range) => {
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }},
        "../protyle/wysiwyg/getBlock": {getContenteditableElement: (block: HTMLElement) => block.firstElementChild},
        "../protyle/util/transactionQueue": {waitForPendingTransactions: async () => {
            await settle();
            persisted++;
        }},
        "../protyle/wysiwyg/transaction": {
            transaction: async (_editor: unknown, operations: Array<{action: string; data: string; id: string}>) => {
                transactions.push(operations);
                operations.forEach(operation => {
                    if (operation.action === "delete") { stored.delete(operation.id); }
                    else { stored.set(operation.id, operation.data); }
                });
            },
            updateTransaction: (_editor: unknown, element: Element, oldHTML: string, context: unknown) => {
                undoMarks.push(context === undoContext && oldHTML.includes("/qa"));
                transactions.push([{action: "update", data: element.outerHTML, id: (element as HTMLElement).dataset.nodeId}]);
            },
        },
        "../util/pathName": {isEncryptedBox: () => false},
    };
    const exports = {};
    new Function("exports", "require", source)(exports, (path: string) => dependencies[path]);
    const run = (exports as typeof import("./flashcardV2Authoring")).runFlashcardSlashCommand;
    const protyle = {block: {rootID: "root"}, wysiwyg: {element: editor, flushPendingInput: async (): Promise<void> => undefined},
        lute: {BlockDOM2Md: (dom: string) => dom}} as unknown as IProtyle;
    const invoke = (block: HTMLElement, start: number, end: number, mode: Exclude<TFlashcardAuthoringMode, "cloze"> = "qa") => {
        const range = document.createRange();
        range.setStart(block.firstElementChild.firstChild, start);
        range.setEnd(block.firstElementChild.firstChild, end);
        run(protyle, block, range, mode);
    };
    const content = (operations: Array<{action: string; data: string}>) => operations.map(operation => {
        const template = document.createElement("template");
        template.innerHTML = operation.data;
        return [operation.action, template.content.textContent];
    });
    const existing = paragraph("original", "Question /qa Answer");
    editor.appendChild(existing);
    invoke(existing, 9, 12);
    const confirmationRequired = !!confirm && transactions.length === 0 && existing.textContent === "Question /qa Answer";
    confirm();
    await settle();
    const split = content(transactions[0]);
    const splitVisible = [existing.textContent, existing.nextElementSibling?.textContent];
    opened.cancelled();
    await settle();
    const splitRestored = [existing.textContent, existing.nextElementSibling?.textContent ?? null, stored.has("new-1")];
    confirm = undefined;
    const empty = paragraph("empty", "、choice");
    editor.appendChild(empty);
    invoke(empty, 0, 7, "choiceSingle");
    await settle();
    const template = content(transactions[2]);
    const templateVisible = [empty.textContent, empty.nextElementSibling?.textContent,
        empty.nextElementSibling?.nextElementSibling?.textContent];
    opened.cancelled();
    await settle();
    const templateRestored = [empty.textContent, empty.nextElementSibling?.textContent ?? null,
        stored.has("new-2"), stored.has("new-3")];
    const blankNeedsNoConfirmation = confirm === undefined;
    const item = document.createElement("div");
    item.dataset.type = "NodeListItem";
    const question = paragraph("question", "Question /qa");
    const list = document.createElement("div");
    list.dataset.type = "NodeList";
    const child = document.createElement("div");
    child.dataset.type = "NodeListItem";
    child.appendChild(paragraph("answer", "Existing answer"));
    list.appendChild(child);
    item.append(question, list);
    editor.appendChild(item);
    invoke(question, 9, 12);
    await settle();
    const listChanges = content(transactions[4]);
    const listCaretKept = question.contains(window.getSelection().anchorNode) && window.getSelection().isCollapsed;
    opened.cancelled();
    await settle();
    const listPreserved = [question.textContent, question.nextElementSibling === list, list.textContent];
    const formatted = paragraph("formatted", "");
    formatted.firstElementChild.innerHTML = '<span data-type="strong">Question/qaAnswer</span><code>tail</code>';
    editor.appendChild(formatted);
    const formattedText = formatted.querySelector("span").firstChild;
    const formattedRange = document.createRange();
    formattedRange.setStart(formattedText, 8);
    formattedRange.setEnd(formattedText, 11);
    run(protyle, formatted, formattedRange, "qa");
    cancel();
    const selection = window.getSelection();
    const cancelled = {
        actions: content(transactions[5]),
        content: formatted.firstElementChild.innerHTML,
        caret: [selection.isCollapsed, selection.focusNode === formattedText, selection.focusOffset],
    };
    const changed = paragraph("changed", "Question/qaAnswer");
    editor.appendChild(changed);
    invoke(changed, 8, 11);
    changed.firstElementChild.firstChild.textContent += " new edit";
    cancel();
    const replaced = paragraph("replaced", "Question/qaAnswer");
    editor.appendChild(replaced);
    invoke(replaced, 8, 11);
    replaced.firstElementChild.replaceChildren(document.createTextNode(replaced.textContent));
    cancel();
    const collapsed = paragraph("collapsed", "QuestionAnswer");
    editor.appendChild(collapsed);
    invoke(collapsed, 8, 8);
    cancel();
    const selected = paragraph("selected", "QuestionAnswer");
    editor.appendChild(selected);
    invoke(selected, 0, 8);
    cancel();
    const switched = paragraph("switched", "Question/qaAnswer");
    editor.appendChild(switched);
    invoke(switched, 8, 11);
    protyle.block.rootID = "different";
    cancel();
    const updates = transactions.length;
    const placeholders = [];
    const splitTitles = [];
    const splitFocus = [];
    for (const mode of ["qa", "multiLineSteps", "typedAnswer", "choiceSingle", "choiceMultiple"] as const) {
        const emptyBlock = paragraph(mode, "/card");
        editor.appendChild(emptyBlock);
        invoke(emptyBlock, 0, 5, mode);
        await settle();
        placeholders.push([content(transactions.at(-1)).map(([, text]) => text), selection.toString(),
            document.activeElement === emptyBlock.firstElementChild]);
        const splitBlock = paragraph(mode + "-split", "Existing /card");
        editor.appendChild(splitBlock);
        invoke(splitBlock, 9, 14, mode);
        splitTitles.push(title);
        confirm();
        await settle();
        splitFocus.push([selection.toString(), document.activeElement === splitBlock.nextElementSibling.firstElementChild]);
    }
    const edited = paragraph("edited", "/qa");
    editor.appendChild(edited);
    invoke(edited, 0, 3);
    await settle();
    const answer = edited.nextElementSibling;
    answer.firstElementChild.textContent = "My answer";
    const beforeEditUndo = transactions.length;
    await opened.restore();
    const editedUndo = [edited.textContent, answer.textContent, transactions.length === beforeEditUndo];
    const multi = paragraph("multi", "/card");
    editor.append(multi);
    invoke(multi, 0, 5, "multiLineSteps");
    await settle();
    const message = document.createElement("div");
    message.id = "message";
    message.innerHTML = '<button data-type="addFlashcardPoint"></button>';
    document.body.append(message);
    const saved: string[][] = [];
    let closed = 0;
    const finish = opened.bindPoints(message, async ids => { saved.push(ids); }, () => { closed++; });
    const write = (text: string, offset = text.length) => {
        const target = editor.lastElementChild.firstElementChild as HTMLElement;
        target.focus();
        target.textContent = text;
        selection.collapse(target.firstChild || target, offset);
        target.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}));
    };
    const enter = (options: KeyboardEventInit = {}) => !editor.dispatchEvent(new KeyboardEvent("keydown",
        {key: "Enter", cancelable: true, ...options}));
    const mobile = () => !editor.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertParagraph", cancelable: true}));
    write("one", 1);
    const middle = enter();
    write("one");
    const handled = [middle, enter({shiftKey: true}), enter({isComposing: true}), enter()];
    write("two");
    handled.push(mobile());
    write("three");
    message.querySelector("button").click();
    write("four");
    write("");
    handled.push(enter());
    write("ordinary");
    handled.push(enter(), mobile());
    await finish();
    const authored = [...editor.children].slice(-5).map(block => block.textContent);
    const pointIDs = Array.from(editor.querySelectorAll<HTMLElement>("[data-node-id]")).slice(-5).map(block => block.dataset.nodeId);
    const points = {handled, closed, authored, saved: saved.map(ids => ids.map(id => pointIDs.indexOf(id)))};
    const choice = paragraph("choice", "/card");
    editor.append(choice);
    invoke(choice, 0, 5, "choiceMultiple");
    await settle();
    const options: string[][] = [];
    const finishChoice = opened.bindPoints(message, async ids => { options.push(ids); }, () => {});
    write("second");
    enter();
    write("third");
    mobile();
    write("fourth");
    await finishChoice();
    const choiceIDs = [...editor.querySelectorAll<HTMLElement>("[data-node-id]")].slice(-5).map(el => el.dataset.nodeId);
    return {points, persisted, options: options.map(ids => ids.map(id => choiceIDs.indexOf(id))),
        confirmationRequired, split, splitVisible, splitRestored, template, templateVisible, templateRestored,
        blankNeedsNoConfirmation, list: listChanges, listPreserved, listCaretKept, cancelled, undoMarks,
        unaffected: [changed, replaced, collapsed, selected, switched].map(block => block.textContent), updates,
        placeholders, splitTitles, splitFocus, editedUndo};
};

const runInAuthoringBrowser = async (body: string) => {
    const folder = mkdtempSync(join(tmpdir(), "siyuan-flashcard-authoring-"));
    try {
        const command = "const __name = value => value; " + body;
        const script = join(folder, "authoring.cjs");
        writeFileSync(script, "const {app,BrowserWindow}=require('electron');app.setPath('userData'," +
            JSON.stringify(join(folder, "profile")) + ");app.commandLine.appendSwitch('disable-gpu');app.whenReady().then(async()=>{" +
            "const win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false}});" +
            "try {await win.loadURL('data:text/html,<html><body></body></html>');const result=await win.webContents.executeJavaScript(" +
            JSON.stringify(command) + ");console.log('AUTHORING_RESULT='+JSON.stringify(result));app.exit(0);" +
            "}catch(error){console.error(error);app.exit(1);}});", "utf8");
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        const {stdout} = await promisify(execFile)(require("electron"), [script], {env, windowsHide: true, timeout: 30000});
        const match = stdout.match(/AUTHORING_RESULT=(.*)/);
        assert.ok(match, stdout);
        return JSON.parse(match[1]);
    } finally {
        rmSync(folder, {recursive: true, force: true});
    }
};

const authoringSource = (file: string) => transpileModule(readFileSync("src/card/" + file, "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const pointEditorCase = (source: string, reorder: string, css: string) => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const root = document.createElement("div");
    root.className = "card__v2-advanced-section";
    root.style.width = "260px";
    root.style.fontSize = "24px";
    document.body.append(root);
    const exports: Record<string, unknown> = {};
    const excluded: string[][] = [];
    const handles = {};
    new Function("exports", "require", reorder)(handles, () => ({dragOverScroll() {}, stopScrollAnimation() {}, hideTooltip() {}}));
    const dependencies = {
        "./flashcardV2Reorder": handles,
        "../util/escape": {escapeAttr: String, escapeHtml: String},
        "./flashcardV2ImageControls": {openFlashcardBlockSearch: (_id: string, select: (id: string, text: string) => void,
            options: {exclude: string[]}) => {
            excluded.push(options.exclude);
            select("c", "C");
        }},
    };
    new Function("exports", "require", source)(exports, (path: keyof typeof dependencies) => dependencies[path]);
    const original = ["q", "a", "b"];
    const changes: string[][] = [];
    const {bindFlashcardPoints} = exports as typeof import("./flashcardV2Points");
    const {ids} = bindFlashcardPoints(root, original, id => id.repeat(90), () => changes.push(ids()));
    const move = (row: number, key: string) => root.querySelectorAll('[data-type="reorder"]')[row]
        .dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
    const unlink = (row: number) => root.querySelectorAll<HTMLButtonElement>(".card__v2-point button:last-child")[row].click();
    const fits = root.scrollWidth <= root.clientWidth;
    root.querySelector<HTMLButtonElement>(":scope > div:last-child button").click();
    const drag = (cancel: boolean) => {
        const handles = root.querySelectorAll<HTMLButtonElement>('[data-type="reorder"]');
        const handle = handles[2];
        // 合成事件没有浏览器分配的活动指针。
        handle.setPointerCapture = () => {};
        const send = (type: string, clientY: number) => handle.dispatchEvent(new PointerEvent(type, {
            bubbles: true, pointerId: 1, isPrimary: true, clientY,
        }));
        send("pointerdown", handle.getBoundingClientRect().top);
        const target = handles[1].parentElement.getBoundingClientRect().top;
        send("pointermove", target);
        if (!root.querySelector(".card__v2-insert-before")) { throw new Error("Missing insertion line"); }
        send(cancel ? "pointercancel" : "pointerup", target);
        if (root.querySelector(".card__v2-insert-before, .card__v2-dragging")) { throw new Error("Stale drag state"); }
    };
    drag(true);
    drag(false);
    move(0, "ArrowDown");
    unlink(2);
    unlink(0);
    const locked = [...root.querySelectorAll(".card__v2-point button")].every(button => button.matches(":disabled"));
    const choices = bindFlashcardPoints(root, ["q", "a", "b", "d"], id => id.repeat(90), () => {}, {
        multiple: true, correctIDs: ["a", "d"], name: "answers",
    });
    const inputs = () => [...root.querySelectorAll("input")];
    const checked = () => inputs().map(input => input.checked);
    const initial = checked();
    root.querySelector<HTMLButtonElement>(":scope > div:last-child button").click();
    const added = checked();
    move(0, "ArrowDown");
    const moved = choices.correctOptionIndexes();
    unlink(1);
    const unlinked = choices.correctOptionIndexes();
    unlink(1);
    const empty = choices.correctOptionIndexes();
    const minimum = [...root.querySelectorAll(".card__v2-point")].every(row => row.querySelector<HTMLButtonElement>("button:last-child").disabled);
    inputs().forEach(input => input.click());
    choices.setMultiple(false);
    const single = checked();
    inputs()[1].click();
    choices.setMultiple(true);
    return {original, changes, excluded, locked, fits, options: {initial, added, moved, unlinked, empty, minimum, single,
        current: checked(), ids: choices.ids(), fits: root.scrollWidth <= root.clientWidth}};
};

test("point and choice drafts keep the question, minimum count and correct answers by block", async () => {
    const css = ["util/_reset.scss", "business/_block.scss", "business/_card.scss"]
        .map(file => compile("src/assets/scss/" + file, {quietDeps: true}).css).join("\n");
    const result = await runInAuthoringBrowser("window.siyuan={languages:{}};(" + pointEditorCase.toString() + ")(" +
        JSON.stringify(authoringSource("flashcardV2Points.ts")) + "," + JSON.stringify(authoringSource("flashcardV2Reorder.ts")) +
        "," + JSON.stringify(css) + ");");
    assert.deepEqual(result, {
        original: ["q", "a", "b"], excluded: [["q", "a", "b"], ["q", "a", "b", "d"]], locked: true, fits: true,
        options: {initial: [true, false, true], added: [true, false, true, false], moved: [1, 2], unlinked: [1],
            empty: [], minimum: true, single: [true, false], current: [false, true], ids: ["q", "b", "c"], fits: true},
        changes: [["q", "a", "b", "c"], ["q", "a", "c", "b"], ["q", "c", "a", "b"], ["q", "c", "a"], ["q", "a"]],
    });
});

const blockReferenceFocusCase = (hintProgram: string, selectionProgram: string, focusProgram: string,
    newFileProgram: string, formProgram: string) => {
    const surface = document.createElement("div");
    surface.innerHTML = '<div class="protyle-wysiwyg"><div data-node-id="block"><div contenteditable="true"></div></div></div>' +
        '<div class="protyle-hint"><input></div>';
    document.body.appendChild(surface);
    const editor = surface.querySelector<HTMLElement>(".protyle-wysiwyg");
    const editable = editor.querySelector<HTMLElement>("[contenteditable]");
    const panel = surface.querySelector<HTMLElement>(".protyle-hint");
    const input = panel.querySelector("input");
    const other = document.createElement("input");
    document.body.appendChild(other);
    const focusByRange = (range: Range) => {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    };
    const hasClosestBlock = (start: Node) => (start instanceof Element ? start : start.parentElement)?.closest("[data-node-id]");
    const load = (program: string, dependencies: Record<string, object>) => {
        const exports = {};
        new Function("exports", "require", program)(exports, (path: string) => dependencies[path] || {});
        return exports;
    };
    const selection = load(selectionProgram, {
        "../protyle/util/hasClosest": {hasClosestBlock},
    });
    const referenceFocus = load(focusProgram, {
        "../protyle/util/selectionOffsets": {focusByRange},
        "./newFileSelection": selection,
    });
    const constants = {BLOCK_HINT_KEYS: ["(("], ZWSP: "\u200b"};
    let complete: (id: string) => void;
    let created = 0;
    const newFile = load(newFileProgram, {
        "../constants": {Constants: constants},
        "../editor/rename": {normalizeDocumentTitle: String},
        "../protyle/util/hasClosest": {hasClosestBlock},
        "../protyle/ui/hideElements": {hideElements: () => {}},
        "./documentCreate": {documentParentID: () => "document"},
        "./configuredDocument": {createConfiguredDocument: (_request: unknown, options: {onCreated: typeof complete}) => {
            complete = options.onCreated;
            created++;
        }},
        "./newFileSelection": selection,
        "./blockReferenceFocus": referenceFocus,
    });
    const {bindFlashcardV2EditorSaveKey} = load(formProgram, {}) as typeof import("./flashcardV2Form");
    let saves = 0;
    bindFlashcardV2EditorSaveKey(surface, () => saves++);
    const caret = "‸";
    const dependencies = {
        Constants: constants, Lute: {Caret: caret}, hasClosestBlock,
        hideElements: () => { panel.hidden = true; input.blur(); window.getSelection().removeAllRanges(); },
        shouldCaptureHintUndoFocus: () => false,
        ...selection, ...referenceFocus, ...newFile,
    };
    const hint = new Function(...Object.keys(dependencies), hintProgram)(...Object.values(dependencies));
    const protyle = {block: {rootID: "document"}, notebookId: "notebook", path: "/document.sy", hint: {element: panel},
        wysiwyg: {element: editor}, toolbar: {
            range: undefined as Range,
            setInlineMark: (_protyle: unknown, _type: string, _action: string, {color}: {color: string}) => {
                const reference = document.createElement("span");
                reference.dataset.id = color.split(constants.ZWSP)[0];
                reference.textContent = color.split(constants.ZWSP)[2];
                protyle.toolbar.range.deleteContents();
                protyle.toolbar.range.insertNode(reference);
                protyle.toolbar.range.selectNodeContents(reference);
                return [reference];
            },
        }};
    const run = (command: string, focusElsewhere = false, switchDocument = false) => {
        const existing = command === "existing";
        editable.textContent = "Question";
        const range = document.createRange();
        range.selectNodeContents(editable);
        protyle.toolbar.range = range;
        panel.hidden = false;
        input.focus();
        const value = existing ? '<span data-id="existing">Document</span>' :
            `((${command} "Question"${constants.ZWSP}'Document${caret}'))`;
        hint.fill(value, protyle, false);
        if (!existing) {
            if (focusElsewhere) { other.focus(); }
            if (switchDocument) { protyle.block.rootID = "switched"; }
            complete("created");
        }
        const cursor = window.getSelection();
        const reference = editable.querySelector("span");
        let caretAfter = false;
        if (reference?.contains(cursor.anchorNode) && cursor.isCollapsed) {
            const prefix = document.createRange();
            prefix.selectNodeContents(reference);
            prefix.setEnd(cursor.anchorNode, cursor.anchorOffset);
            caretAfter = prefix.toString() === reference.textContent;
        }
        const before = saves;
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", ctrlKey: true, bubbles: true}));
        return [reference?.dataset.id ?? null, document.activeElement === editable, caretAfter, saves - before];
    };
    return [run("existing"), run("newFile"), run("newSubDoc"), run("newFile", true), run("newFile", false, true), created];
};

test("reference insertion returns keyboard focus to the inline flashcard editor", async () => {
    const source = createSourceFile("index.ts", readFileSync("src/protyle/hint/index.ts", "utf8"));
    const declaration = source.statements.find(node => isClassDeclaration(node) && node.name.text === "Hint");
    assert.ok(declaration && isClassDeclaration(declaration));
    const fill = declaration.members.find(member => getNameOfDeclaration(member)?.getText(source) === "fill");
    const hint = transpileModule(`return new class { source = "search"; splitChar = "(("; lastIndex = -1;
        consumeRefBracketClose() {} ${fill.getText(source)} };`, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const programs = [hint, authoringSource("../util/newFileSelection.ts"), authoringSource("../util/blockReferenceFocus.ts"),
        authoringSource("../util/newFile.ts"),
        authoringSource("flashcardV2Form.ts")];
    const result = await runInAuthoringBrowser("window.siyuan={config:{editor:{blockRefDynamicAnchorTextMaxLen:100}}};(" +
        blockReferenceFocusCase.toString() + ")(..." + JSON.stringify(programs) + ");");
    assert.deepEqual(result, [["existing", true, true, 1], ["created", true, true, 1], ["created", true, true, 1],
        ["created", false, false, 0], [null, false, false, 0], 4]);
});

const reviewCounterCase = (tooltipProgram: string, counterProgram: string) => {
    const load = (program: string, dependencies: Record<string, object>) => {
        const exports = {};
        new Function("exports", "require", program)(exports, (path: string) => dependencies[path] || {});
        return exports;
    };
    document.body.innerHTML = '<div id="tooltip" class="fn__none"></div><section></section><section></section>';
    const tooltip = load(tooltipProgram, {
        "../util/functions": {isMobile: () => false},
        "../util/hoverInput": {initHoverInput: (): void => undefined, isTouchHoverInput: () => false},
        "../plugin/EventBusCore": {emitToPlugins: (): void => undefined, forEachPluginSubscriber: (): void => undefined},
    }) as typeof import("../dialog/tooltip");
    tooltip.initTooltips();
    const counter = load(counterProgram, {
        "../dialog/tooltip": tooltip,
        "../dialog/message": {showMessage: (): void => undefined},
        "../util/escape": {escapeHtml: String, escapeAttr: String},
        "./flashcardV2Study": {reviewStateLabel: String},
    }) as typeof import("./flashcardV2ReviewCounter");
    const makeCounter = (section: HTMLElement) => {
        section.innerHTML = counter.flashcardV2ReviewCounterHTML(false);
        const bound = counter.bindFlashcardV2ReviewCounter(section, false, () => undefined);
        bound.update({newCards: {position: 1, total: 3}, oldCards: {position: 2, total: 4},
            completed: 3, remaining: 4, total: 7, new: 2, learning: 1, review: 1} as Parameters<typeof bound.update>[0]);
        return {button: section.querySelector("button"), bound};
    };
    const [first, second] = [...document.querySelectorAll("section")].map(makeCounter);
    const show = (button: HTMLButtonElement) => button.dispatchEvent(new MouseEvent("mouseenter"));
    const over = (element: Element) => element.dispatchEvent(new MouseEvent("mouseover", {bubbles: true}));
    show(first.button);
    over(first.button.querySelector("use"));
    over(first.button.querySelector("[data-flashcard-count] > span"));
    const remainsVisible = tooltip.isTooltipOpenFor(first.button) && document.querySelector("#tooltip dl") !== null;
    first.button.click();
    over(first.button.querySelector("svg"));
    const iconVisible = tooltip.isTooltipOpenFor(first.button) && first.button.querySelector("[data-flashcard-count]").classList.contains("fn__none");
    first.button.dispatchEvent(new MouseEvent("mouseleave"));
    const left = !tooltip.isTooltipOpenFor(first.button);
    show(second.button);
    first.bound.destroy();
    const ownsTooltip = tooltip.isTooltipOpenFor(second.button);
    second.bound.destroy();
    return {remainsVisible, iconVisible, left, ownsTooltip, destroyed: !tooltip.isTooltipOpenFor(second.button)};
};

test("desktop review details stay open over counter descendants and close with their own surface", async () => {
    const result = await runInAuthoringBrowser("window.siyuan={languages:{}};window.DOMPurify={sanitize:value=>value};(" +
        reviewCounterCase.toString() + ")(" + JSON.stringify(authoringSource("../dialog/tooltip.ts")) + "," +
        JSON.stringify(authoringSource("flashcardV2ReviewCounter.ts")) + ");");
    assert.deepEqual(result, {remainsVisible: true, iconVisible: true, left: true, ownsTooltip: true, destroyed: true});
});

const clozeAuthoringCase = async (program: string, occlusion: string, form: string, reorder: string) => {
    let sequence = 0;
    const genUUID = () => "id-" + ++sequence;
    const errors: string[] = [];
    const load = (script: string) => {
        const exports = {};
        new Function("exports", "require", script)(exports, () => ({
            genUUID, TABLE_CELL_RICH_ATTRIBUTE: "data-sy-table-cell-rich", showMessage: (message: string) => errors.push(message),
        }));
        return exports;
    };
    const phrase = '<span data-type="mark text" style="color:red">长期执政</span><span data-type="mark">的马克思主义</span>' +
        '<span data-type="mark strong">政党</span>';
    const paragraph = (id: string, content: string, index = 1) =>
        `<div data-type="NodeParagraph" data-node-id="${id}" data-node-index="${index}"><div contenteditable="true">${content}</div></div>`;
    let dom = paragraph("block", phrase + "、怎么建设" + phrase);
    const current: Record<string, string> = {};
    const batches: {id: string, data: string}[][] = [];
    let rejectSource = false;
    let mobile = false;
    const blocks = {heading: "<h2>Area</h2>", formula: '<div data-type="NodeMathBlock" data-content="A=xy"></div>',
        note: "<p>Use the side lengths</p>"};
    let saved: {blockIDs: string[], contextBlockIDs?: string[], inlineOcclusions: {id: string}[],
        clozeGroups: {id: string, occlusionIDs: string[], blockIDs: string[]}[]};
    let previewed: typeof saved & {pendingInlineOcclusionIDs?: string[]};
    let previewDOM: string;
    const marked: string[] = [];
    window.siyuan.languages.flashcardMarksChanged = "reopen";
    window.siyuan.languages.flashcardSaveFailed = "retry";
    window.siyuan.languages.flashcardRichCellUnsupported = "rich";
    const deps = {
        ...load(occlusion), ...load(form), ...load(reorder), genUUID, Lute: {NewNodeID: genUUID},
        sortFlashcardDecks: (items: unknown[]) => items,
        ensureFlashcardV2: (ready: () => void) => ready(), listFlashcardV2PluginTypes: (): never[] => [],
        flashcardV2ImageSource: (): undefined => undefined, escapeAttr: String, escapeHtml: String, isMobile: () => mobile,
        markFlashcardV2SourceBlock: (id: string) => marked.push(id),
        refreshFlashcardV2Badges: () => {},
        FlashcardV2DraftPreview: class {
            invalidate() {}
            run(request: () => Promise<unknown>, ready: (value: unknown) => void) { return request().then(ready); }
        },
        readFlashcardV2RenderModel: (model: unknown) => model,
        openFlashcardV2Preview: (_ids: string[], _index: number, preview: {doms: Record<string, string>}) => {
            previewDOM = preview.doms.block;
        },
        showMessage: (message: string) => errors.push(message),
        Dialog: class {
            element = document.createElement("div");
            constructor({content}: {content: string}) {
                this.element.innerHTML = content;
                document.body.replaceChildren(this.element);
            }
            destroy() { this.element.remove(); }
        },
        fetchSyncPost: async (url: string, request: {ids: string[], blocks: {id: string, data: string}[]}) => {
            if (url === "/api/block/getBlockDOMs") {
                return {code: 0, data: Object.fromEntries(request.ids.map(id => [id, id === "block" ? dom : current[id]]))};
            }
            if (url !== "/api/block/batchUpdateBlock") { throw new Error(url); }
            batches.push(request.blocks);
            request.blocks.forEach(({id, data}) => {
                if (id === "block") { dom = data; }
                else { current[id] = data; }
            });
            return {code: 0};
        },
        fetchPost: (url: string, request: typeof saved, reply: (response?: unknown) => void) => {
            switch (url) {
                case "/api/flashcard/listEntities": return reply({data: {entities: []}});
                case "/api/block/getBlockDOMs": return reply({data: {block: dom, ...blocks}});
                case "/api/flashcard/previewAdvancedSource":
                    previewed = request;
                    return reply({data: {models: [{card: {id: "draft"}}], doms: {block: dom, ...blocks}}});
                case "/api/flashcard/updateAdvancedSource":
                case "/api/flashcard/createAdvancedSource":
                    if (rejectSource) { return; }
                    saved = request;
                    return reply();
                default: throw new Error(url);
            }
        },
    };
    const open = new Function(...Object.keys(deps), program + "\nreturn openFlashcardV2AdvancedSourceEditor;")(...Object.values(deps));
    const choices = () => [...document.querySelectorAll<HTMLSelectElement>('select[data-type="clozeGroups"]')];
    const groups = () => choices().map(select => select.selectedIndex);
    const confirm = () => document.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--text");
    const preview = () => document.querySelector<HTMLButtonElement>('[data-type="draftPreview"]');
    const toggle = (target: number, group: number) => choices()[target].nextElementSibling.querySelectorAll("input")[group].click();
    open(["block"]);
    const tryPreview = async () => {
        previewDOM = undefined;
        if (preview().disabled) { throw new Error("Preview disabled"); }
        preview().click();
        await new Promise(resolve => setTimeout(resolve, 0));
        return previewDOM;
    };
    const original = dom;
    const draftDOM = await tryPreview();
    const draftIDs = previewed.pendingInlineOcclusionIDs;
    if (draftIDs.length !== 6 || !draftIDs.every(id => draftDOM.includes(`data-occlusion-id="${id}"`)) ||
        saved || batches.length || dom !== original) { throw new Error("Preview wrote or omitted the draft marks"); }
    dom = paragraph("block", phrase);
    if (await tryPreview() || errors.pop() !== "reopen") { throw new Error("Stale draft opened"); }
    dom = original;
    const defaults = groups();
    const groupCount = choices()[0].length;
    const moveGroup = (index: number, key: string) => document.querySelectorAll('[data-group-id] [data-type="reorder"]')[index]
        .dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
    moveGroup(0, "End");
    if (choices()[0].selectedIndex !== groupCount - 1) { throw new Error("Group selection did not follow the moved group"); }
    moveGroup(groupCount - 1, "Home");
    document.querySelector<HTMLButtonElement>('[data-type="addClozeGroup"]').click();
    const options = choices()[1].nextElementSibling.querySelectorAll("input");
    options[0].click();
    const inlineBlocked = confirm().disabled && preview().disabled;
    options[2].click();
    const split = groups();
    document.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--text").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const ids = saved.inlineOcclusions.map(({id}) => id);
    const template = document.createElement("template");
    template.innerHTML = dom;
    const written = [...template.content.querySelectorAll("[data-occlusion-id]")].map(mark => mark.getAttribute("data-occlusion-id"));
    open(["block"], {sourceType: "cloze", references: [], generationConfig: {
        groups: saved.clozeGroups, occlusions: ids.map(id => ({id,
            groupIDs: saved.clozeGroups.filter(group => group.occlusionIDs.includes(id)).map(group => group.id)})),
    }});
    const reopened = groups();
    open(["block"], undefined, undefined, undefined, "orderedSingle");
    await tryPreview();
    const reused = previewed.inlineOcclusions;
    open(["block"], {sourceType: "ordered", references: [], generationConfig: {
        steps: ids.map((id, displayOrder) => ({id, displayOrder, occlusionIDs: [id]})),
    }});
    await tryPreview();
    const existing = previewed.inlineOcclusions;
    dom = '<div><span data-type="mark" data-occlusion-id="old">old</span>' + phrase + " " + phrase +
        "<br>" + phrase + "</div>";
    open(["block"]);
    const separated = groups();
    const blockIDs = Object.keys(blocks);
    open(blockIDs);
    const blockDefaults = groups();
    const formulaLabel = choices()[1].parentElement.querySelector(".b3-label__text").textContent;
    toggle(0, 0);
    toggle(2, 2);
    toggle(1, 1);
    const emptyBlocked = confirm().disabled && preview().disabled;
    toggle(1, 1);
    preview().click();
    await new Promise(resolve => setTimeout(resolve, 0));
    confirm().click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const created = saved;
    saved = undefined;
    const groupID = created.clozeGroups[1].id;
    open(blockIDs, {sourceType: "cloze", references: blockIDs.map(entityID => ({
        entityID, role: entityID === "formula" ? "occlusion:mask" : "content",
    })), generationConfig: {groups: created.clozeGroups, occlusions: [{id: "mask", groupIDs: [groupID]}]}});
    const reopenedBlocks = groups();
    const mode = document.querySelector<HTMLSelectElement>('[data-type="mode"]');
    mode.value = "orderedCards";
    mode.dispatchEvent(new Event("change"));
    const clozePreview = previewed;
    preview().click();
    await new Promise(resolve => setTimeout(resolve, 0));
    mode.value = "cloze";
    mode.dispatchEvent(new Event("change"));
    confirm().click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const previous = {defaults, groupCount, split, ids, written, reopened, reused, existing, separated, inlineBlocked, draftIDs,
        marked: [...marked], blockDefaults, formulaLabel, emptyBlocked, clozePreview, orderedPreview: previewed, created, reopenedBlocks, updated: saved};

    const save = async () => {
        confirm().click();
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    const mark = (text: string) => `<span data-type="mark">${text}</span>`;
    const first = paragraph("first", mark("one") + " and " + mark("two"));
    const nested = paragraph("nested", mark("three"));
    const table = (rich: boolean) => '<div data-node-id="table" data-type="NodeTable"><table><tbody><tr>' +
        "<td>" + mark("four") + '</td><td data-sy-table-cell-rich="original">' +
        (rich ? mark("five") : "context") + "</td></tr></tbody></table></div>";
    const container = '<div data-node-id="list" data-type="NodeList"><div data-node-id="item" data-type="NodeListItem">' +
        nested + "</div></div>";
    current.first = first;
    current.nested = nested;
    current.table = table(false);
    batches.length = 0;
    saved = undefined;
    dom = paragraph("unmarked", "intro") + first.replace('index="1"', 'index="2"') + container + table(false) + paragraph("end", "end");
    open(["block"]);
    current.nested = paragraph("nested", "someone else edited this");
    await save();
    const stale = {writes: batches.length, saved: !!saved, message: errors.pop(), canRetry: !confirm().disabled};
    current.nested = nested;
    rejectSource = true;
    await save();
    const failed = {writes: batches.length, saved: !!saved, message: errors.pop(), canRetry: !confirm().disabled};
    rejectSource = false;
    await save();
    const documentSave = {batches: [...batches], saved};
    batches.length = 0;
    saved = undefined;
    const invalid: string[] = [];
    for (const snapshot of [first + first, '<div data-node-id="block" data-type="NodeDocument">' + mark("bad") + "</div>",
        "<div>" + mark("orphan") + "</div>"]) {
        dom = snapshot;
        open(["block"]);
        await save();
        invalid.push(errors.pop());
    }
    const rejected = {invalid, writes: batches.length, saved: !!saved};
    mobile = true;
    dom = table(true);
    saved = undefined;
    batches.length = 0;
    open(["block", "note"]);
    const changeMode = (value: string) => {
        const select = document.querySelector<HTMLSelectElement>('[data-type="mode"]');
        select.value = value;
        select.dispatchEvent(new Event("change"));
    };
    const blocked = ["cloze", "orderedSingle", "orderedCards"].map(value => {
        changeMode(value);
        const warning = document.querySelector('[data-type="richCellWarning"]');
        confirm().dispatchEvent(new Event("click"));
        return confirm().disabled && preview().disabled && !warning.classList.contains("fn__none") && warning.textContent === "rich";
    });
    changeMode("typedAnswer");
    const otherMode = !confirm().disabled && document.querySelector('[data-type="richCellWarning"]').classList.contains("fn__none");
    const rich = {blocked, otherMode, writes: batches.length, saved: !!saved};
    dom = paragraph("block", "one two");
    let selectionCurrent = true;
    const selection = {blockID: "block", occlusionID: "selection", isCurrent: () => selectionCurrent,
        dom: paragraph("block", '<span data-type="mark" data-occlusion-id="selection">one</span> two'),
        save: () => { throw new Error("Preview saved a selection"); }};
    open(["block"], undefined, undefined, undefined, "cloze", selection);
    if (await tryPreview() !== selection.dom || previewed.pendingInlineOcclusionIDs.join() !== "selection") {
        throw new Error("Missing selection preview");
    }
    selectionCurrent = false;
    if (await tryPreview() || errors.pop() !== "reopen") { throw new Error("Stale selection preview"); }
    document.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--cancel").click();
    if (saved || batches.length || dom !== paragraph("block", "one two")) { throw new Error("Cancel wrote the draft"); }

    dom = container.replace(mark("three"), phrase + " " + phrase);
    current.nested = paragraph("nested", phrase + " " + phrase);
    open(["block"]);
    const orderedDrafts = [];
    for (const value of ["orderedSingle", "orderedCards"]) {
        changeMode(value);
        const snapshot = await tryPreview();
        if (!snapshot.includes('data-node-id="list"') || !snapshot.includes('data-node-id="nested"') ||
            !previewed.pendingInlineOcclusionIDs.every(id => snapshot.includes(id)) || batches.length || saved) {
            throw new Error("Nested preview did not preserve the source");
        }
        orderedDrafts.push(previewed.inlineOcclusions);
    }
    await save();
    return {...previous, stale, failed, documentSave, rejected, rich, orderedDrafts, orderedSaved: saved, mobileWrites: batches.map(batch => batch.map(item => item.id))};
};

test("cloze editing preserves groups and context and writes only to unchanged content blocks", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("const flashcardV2BlockText ="), source.indexOf("const bindFlashcardV2ImageEditor =")) +
        source.slice(source.indexOf("const flashcardV2AdvancedEditMode ="), source.indexOf("const flashcardV2AdvancedModeLabel =")) +
        source.slice(source.indexOf("const openFlashcardV2AdvancedSourceEditor ="), source.indexOf("const openFlashcardV2AdvancedSourcePicker ="));
    const program = transpileModule(snippet, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const scripts = [program, authoringSource("flashcardV2Occlusion.ts"), authoringSource("flashcardV2Form.ts"),
        authoringSource("flashcardV2Reorder.ts")];
    const result = await runInAuthoringBrowser("window.siyuan={languages:{}};window.DOMPurify={sanitize:value=>value};(" + clozeAuthoringCase.toString() +
        ")(..." + JSON.stringify(scripts) + ");");
    assert.deepEqual(result.stale, {writes: 0, saved: false, message: "reopen", canRetry: true});
    assert.deepEqual(result.failed, {writes: 1, saved: false, message: "retry", canRetry: true});
    assert.deepEqual(result.rejected, {invalid: ["reopen", "reopen", "reopen"], writes: 0, saved: false});
    const {batches, saved} = result.documentSave;
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0].map((item: {id: string}) => item.id), ["first", "nested", "table"]);
    assert.deepEqual(saved.blockIDs, ["block"]);
    assert.deepEqual(saved.inlineOcclusions.map((item: {blockID: string}) => item.blockID), Array(4).fill("block"));
    const updatedMarks = batches[0].flatMap(({data}: {data: string}) =>
        [...data.matchAll(/data-occlusion-id="([^"]+)"/g)].map(match => match[1]));
    assert.deepEqual(updatedMarks, saved.inlineOcclusions.map((item: {id: string}) => item.id));
    assert.match(batches[0][2].data, /data-sy-table-cell-rich="original">context/);
    assert.deepEqual(result.rich, {blocked: [true, true, true], otherMode: true, writes: 0, saved: false});
    assert.deepEqual(result.mobileWrites, [["nested"]]);
    for (const draft of result.orderedDrafts) {
        assert.deepEqual(draft.map((item: {joinPrevious?: boolean}) => !!item.joinPrevious),
            [false, true, true, false, true, true]);
        assert.deepEqual(result.orderedSaved.inlineOcclusions, draft);
    }
    assert.equal(result.orderedSaved.pendingInlineOcclusionIDs, undefined);
    assert.deepEqual(result.defaults, [0, 0, 0, 1, 1, 1]);
    assert.equal(result.groupCount, 2);
    assert.deepEqual(result.split, [0, 2, 0, 1, 1, 1]);
    assert.equal(new Set(result.ids).size, 6);
    assert.deepEqual(result.written, result.ids);
    assert.deepEqual(result.draftIDs, result.ids);
    assert.deepEqual(result.reopened, result.split);
    assert.deepEqual(result.reused.map((item: {joinPrevious?: boolean}) => !!item.joinPrevious),
        [false, true, true, false, true, true]);
    assert.deepEqual(result.existing.map((item: {id: string}) => item.id), result.ids);
    assert.ok(result.existing.every((item: {joinPrevious?: boolean}) => !item.joinPrevious));
    assert.deepEqual(result.separated, [0, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
    assert.equal(result.inlineBlocked, true);
    assert.deepEqual(result.marked.slice(-6), ["heading", "formula", "note", "heading", "formula", "note"]);
    assert.deepEqual(result.blockDefaults, [0, 1, 2]);
    assert.equal(result.formulaLabel, "A=xy");
    assert.equal(result.emptyBlocked, true);
    assert.deepEqual(result.reopenedBlocks, [-1, 1, -1]);
    assert.equal(result.orderedPreview.mode, "orderedCards");
    assert.equal(result.orderedPreview.contextBlockIDs, undefined);
    for (const payload of [result.clozePreview, result.created, result.updated]) {
        assert.deepEqual(payload.blockIDs, ["heading", "formula", "note"]);
        assert.deepEqual(payload.contextBlockIDs, ["heading", "note"]);
        assert.deepEqual(payload.clozeGroups, result.created.clozeGroups);
        assert.deepEqual(payload.clozeGroups.map((group: {blockIDs: string[]}) => group.blockIDs), [[], ["formula"], []]);
    }
});

interface IQuickClozeTestRequest {
    clozeGroups?: {id: string, displayOrder: number, occlusionIDs: string[]}[];
    expectedRevision?: string;
    expectedRevisionID?: string;
}

const quickClozeCase = async (program: string) => {
    document.body.innerHTML = '<div id="message"></div><input id="editor">';
    document.querySelector<HTMLInputElement>("#editor").focus();
    const operations: [string, IQuickClozeTestRequest][] = [];
    const adjusted: unknown[][] = [];
    const recovered: unknown[][] = [];
    let id = 0;
    let writes = 0;
    let restores = 0;
    let rejectSource = false;
    const action = new Function("deps", `
const {genUUID, fetchSyncPost, showMessage, hideMessage, escapeHtml, submitFlashcardV2Form,
    markFlashcardV2SourceBlock, refreshFlashcardV2Badges, loadFlashcardV2AdvancedCandidates,
    openFlashcardV2AdvancedSourceEditor} = deps;
${program}
return createQuickFlashcardV2ClozeGroup;
`)({
        genUUID: () => "id-" + (++id),
        fetchSyncPost: async (url: string, body: IQuickClozeTestRequest) => {
            operations.push([url.split("/").pop(), body]);
            return rejectSource ? {code: -1} : {
                code: 0, data: {sourceRevision: {revisionID: "rev-" + operations.length}, cards: {created: ["new-card"]}},
            };
        },
        showMessage: (html: string, _timeout: number, _type: string, messageID: string) => {
            document.getElementById("message").innerHTML = `<div data-id="${messageID}">${html}</div>`;
        },
        hideMessage: () => document.getElementById("message").replaceChildren(),
        escapeHtml: String,
        submitFlashcardV2Form: (_message: HTMLElement, submit: () => Promise<boolean>) => submit(),
        markFlashcardV2SourceBlock: (): void => undefined,
        refreshFlashcardV2Badges: (): void => undefined,
        loadFlashcardV2AdvancedCandidates: async () => [{edit: {sourceID: "existing"}}],
        openFlashcardV2AdvancedSourceEditor: (...args: unknown[]) => {
            if (args[5]) {
                recovered.push([args[1], (args[5] as IFlashcardV2ClozeDraft).occlusionID]);
            } else {
                adjusted.push([args[1], args[6]]);
            }
        },
    });
    const draft = {
        blockID: "block", occlusionID: "new",
        dom: '<span data-type="mark" data-occlusion-id="old">old</span><span data-type="mark" data-occlusion-id="new">new</span>',
        save: async () => { writes++; return true; },
        canRestore: () => true,
        restore: async () => { restores++; return true; },
    };
    const edit = {sourceID: "existing", expectedRevisionID: "original-revision", generationConfig: {
        occlusions: [{id: "old", groupIDs: ["group"], displayOrder: 4}], groups: [{id: "group", displayOrder: 5}],
    }};
    const click = async (type: string) => {
        document.querySelector<HTMLButtonElement>(`[data-type="${type}"]`).click();
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    await action(draft);
    const selectionKept = document.activeElement.id === "editor";
    await click("undoFlashcardSource");
    await action(draft, edit);
    await click("undoFlashcardSource");
    await action(draft, edit);
    await click("adjustFlashcardSource");
    await action({...draft, dom: '<span data-type="mark" data-occlusion-id="new">new</span>'}, edit);
    rejectSource = true;
    const failed = await action(draft, edit).then(() => false, () => true);
    return {operations, adjusted, recovered, selectionKept, writes, restores, failed};
};

test("quick grouped cloze creates one group, preserves old IDs, and undoes the exact source mutation", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("const showFlashcardV2CreationMessage ="),
        source.indexOf("const createQuickFlashcardV2TextSource ="));
    const script = transpileModule(snippet, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const result: Awaited<ReturnType<typeof quickClozeCase>> = await runInAuthoringBrowser("window.siyuan={languages:{undo:'Undo'}};(" + quickClozeCase.toString() +
        ")(" + JSON.stringify(script) + ");");
    assert.deepEqual(result.operations.map(([method]) => method), [
        "createAdvancedSource", "manageSourceLifecycle", "updateAdvancedSource", "updateAdvancedSource",
        "updateAdvancedSource", "updateAdvancedSource",
    ]);
    assert.deepEqual(result.operations[0][1].clozeGroups.map(group => group.occlusionIDs), [["new"]]);
    assert.equal(result.operations[1][1].expectedRevision, "rev-1");
    assert.deepEqual(result.operations[2][1].clozeGroups.map(({displayOrder, occlusionIDs}) => [displayOrder, occlusionIDs]),
        [[5, ["old"]], [6, ["new"]]]);
    assert.deepEqual(result.operations[3][1].clozeGroups, [{id: "group", displayOrder: 5, occlusionIDs: ["old"]}]);
    assert.equal(result.operations[3][1].expectedRevisionID, "rev-3");
    assert.deepEqual(result.adjusted, [[{sourceID: "existing"}, ["new-card"]]]);
    assert.deepEqual(result.recovered, [[{sourceID: "existing", expectedRevisionID: "original-revision", generationConfig: {
        occlusions: [{id: "old", groupIDs: ["group"], displayOrder: 4}], groups: [{id: "group", displayOrder: 5}],
    }}, "new"]]);
    assert.equal(result.selectionKept, true);
    assert.equal(result.writes, 4);
    assert.equal(result.restores, 3);
    assert.equal(result.failed, true);
});

test("quick grouped cloze skips card sources with no active variants", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const candidates = source.slice(source.indexOf("const loadFlashcardV2AdvancedCandidates ="),
        source.indexOf("export const loadFlashcardV2ImageCandidates"));
    const load = new Function("fetchFlashcardV2Data", "loadFlashcardV2AdvancedCandidate", transpileModule(candidates, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText + "\nreturn loadFlashcardV2AdvancedCandidates;")(
        async (_url: string, request: {options: {includeInactive: boolean; includePaused: boolean; includeSuspended: boolean}}) => {
            assert.equal(request.options.includePaused, true);
            assert.equal(request.options.includeSuspended, true);
            return {cards: request.options.includeInactive ? [
                {sourceStatus: "active", card: {sourceID: "inactive"}},
                {sourceStatus: "active", card: {sourceID: "active"}},
            ] : [{sourceStatus: "active", card: {sourceID: "active"}}]};
        },
        async ({card}: {card: {sourceID: string}}) => ({edit: {...card, references: [{entityID: "block"}]}, updatedAt: 0}),
    );
    const quick = await load(["block"], "cloze", true);
    assert.deepEqual(quick.map(({edit}: {edit: {sourceID: string}}) => edit.sourceID), ["active"]);
    const editable = await load(["block"], "cloze");
    assert.deepEqual(editable.map(({edit}: {edit: {sourceID: string}}) => edit.sourceID), ["inactive", "active"]);
});

const quickTextCase = async (program: string) => {
    document.body.innerHTML = '<div id="message"></div>';
    const requests: [string, Record<string, unknown>][] = [];
    const adjusted: string[] = [];
    let id = 0;
    let restored = 0;
    const marked: string[] = [];
    let removed = 0;
    let failRestore = false;
    let undoFailed = false;
    const dependencies = {
        genUUID: () => "id-" + (++id), escapeHtml: String,
        showMessage: (html: string, _timeout: number, _type: string, messageID: string) => {
            document.getElementById("message").innerHTML = `<div data-id="${messageID}">${html}</div>`;
        },
        hideMessage: () => document.getElementById("message").replaceChildren(),
        fetchSyncPost: async (endpoint: string, request: Record<string, unknown>) => {
            requests.push([endpoint.split("/").pop(), request]);
            return {code: 0, data: {sourceRevision: {revisionID: "rev-" + requests.length}, cards: {created: ["card"]}}};
        },
        fetchFlashcardV2Data: async (_endpoint: string, request: {query: {root: {value: string}}}) => ({
            cards: [{card: {sourceID: request.query.root.value}}],
        }),
        loadFlashcardV2AdvancedCandidate: async ({card}: {card: {sourceID: string}}) => ({edit: {sourceID: card.sourceID, references: [{entityID: "q"}, {entityID: "a"}]}}),
        openFlashcardV2Direction: (sourceID: string) => adjusted.push(sourceID),
        openFlashcardV2AdvancedSourceEditor: (_ids: string[], edit: {sourceID: string}) => adjusted.push(edit.sourceID),
        markFlashcardV2SourceBlock: (id: string) => marked.push(id),
        refreshFlashcardV2Badges: () => { removed++; },
        submitFlashcardV2Form: async (_message: HTMLElement, submit: () => Promise<boolean>) => {
            try { return await submit(); } catch { undoFailed = true; return false; }
        },
    };
    const action = new Function(...Object.keys(dependencies), program + "\nreturn createQuickFlashcardV2TextSource;")(
        ...Object.values(dependencies));
    const draft: IFlashcardV2SlashDraft = {
        isCurrent: () => true, cancelled: () => {}, failed: () => {},
        restore: async () => { if (failRestore) { throw new Error("Transaction failed"); } restored++; },
    };
    const click = async (type: string) => {
        document.querySelector<HTMLButtonElement>(`[data-type="${type}"]`).click();
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    await action(["q", "a"], "qa", draft);
    await click("adjustFlashcardSource");
    await action(["q", "a"], "multiLineSteps", {...draft, bindPoints: (_message: HTMLElement, save: (ids: string[]) => Promise<void>) =>
        async () => { await save(["q", "a", "b"]); await save(["q", "a", "b", "c"]); }});
    await click("adjustFlashcardSource");
    await action(["q", "a"], "typedAnswer", draft);
    await click("undoFlashcardSource");
    await action(["q", "a", "b"], "choiceSingle", draft);
    await action(["q", "a", "b"], "choiceMultiple", draft);
    failRestore = true;
    await click("undoFlashcardSource");
    failRestore = false;
    await click("undoFlashcardSource");
    await action(["q", "a", "b"], "choiceMultiple", {...draft, bindPoints: (_message: HTMLElement, save: (ids: string[]) => Promise<void>) =>
        async () => { await save(["q", "a", "b", "c"]); }});
    await click("adjustFlashcardSource");
    return {requests, adjusted, restored, removed, undoFailed, marked};
};

test("slash creation uses type defaults and adjusts or undoes only the new card source", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const program = source.slice(source.indexOf("const showFlashcardV2CreationMessage ="),
        source.indexOf("const quickClozeBlocks ="));
    const script = transpileModule(program, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const result: Awaited<ReturnType<typeof quickTextCase>> = await runInAuthoringBrowser(
        "window.siyuan={languages:{undo:'Undo',flashcardQuickTextCreated:'Created'}};(" +
        quickTextCase.toString() + ")(" + JSON.stringify(script) + ");");
    const [qa, multiLine, second, third, typed, undoTyped, single, multiple, undoMultiple, restoreMultiple, retryMultiple] = result.requests;
    assert.deepEqual(result.marked.slice(0, 4), ["q", "a", "q", "a"]);
    assert.ok(result.marked.includes("c"));
    assert.equal(qa[0], "createBasicSource");
    assert.equal(qa[1].direction, "forward");
    assert.equal(multiLine[0], "createAdvancedSource");
    assert.equal(multiLine[1].mode, "multiLineSteps");
    assert.equal(second[0], "updateAdvancedSource");
    assert.equal(second[1].expectedRevisionID, "rev-2");
    assert.equal(third[1].expectedRevisionID, "rev-3");
    assert.equal(third[1].sourceID, multiLine[1].sourceID);
    assert.deepEqual(third[1].blockIDs, ["q", "a", "b", "c"]);
    assert.equal(typed[1].mode, "typedAnswer");
    assert.deepEqual(typed[1].typedConfig, {fuzzyMaxRatio: 0.1, trimWhitespace: true, collapseWhitespace: true});
    const addedChoice = result.requests.at(-1);
    assert.deepEqual(result.adjusted, [qa[1].sourceID, multiLine[1].sourceID, addedChoice[1].sourceID]);
    assert.equal(addedChoice[0], "updateAdvancedSource");
    assert.equal(addedChoice[1].mode, "choiceMultiple");
    assert.deepEqual(addedChoice[1].blockIDs, ["q", "a", "b", "c"]);
    assert.deepEqual(addedChoice[1].correctOptionIndexes, [0]);
    assert.equal(addedChoice[1].randomizeOptions, true);
    for (const [choice, mode] of [[single, "choiceSingle"], [multiple, "choiceMultiple"]] as const) {
        assert.equal(choice[1].mode, mode);
        assert.deepEqual(choice[1].correctOptionIndexes, [0]);
    }
    assert.deepEqual([undoTyped, undoMultiple, restoreMultiple, retryMultiple].map(([route, body]) =>
        [route, body.sourceID, body.action, body.expectedRevision]), [
        ["manageSourceLifecycle", typed[1].sourceID, "delete", "rev-5"],
        ["manageSourceLifecycle", multiple[1].sourceID, "delete", "rev-8"],
        ["manageSourceLifecycle", multiple[1].sourceID, "restore", "rev-9"],
        ["manageSourceLifecycle", multiple[1].sourceID, "delete", "rev-10"],
    ]);
    assert.equal(result.restored, 2);
    assert.equal(result.removed, 2);
    assert.equal(result.undoFailed, true);
});

test("grouped cloze shortcut only consumes matching keys on valid editor selections", () => {
    const constants = readFileSync("src/constants.ts", "utf8");
    assert.match(constants, /flashcardClozeCards: \{default: "⌥Z", custom: "⌥Z"\}/);
    const source = readFileSync("src/protyle/wysiwyg/keydown.ts", "utf8");
    const start = source.indexOf("if (!event.repeat && !event.isComposing &&\n            matchHotKey(window.siyuan.config.keymap.editor.insert.flashcardClozeCards");
    assert.ok(start >= 0);
    const handler = new Function("event", "protyle", "range", "window", "matchHotKey", "hideElements",
        source.slice(start, source.indexOf("if ((!nodeElement.classList", start)));
    for (const [custom, code, valid, repeat, composing, expected] of [
        ["⌥Z", 90, true, false, false, true], ["⌥Z", 90, false, false, false, false],
        ["⌥Z", 90, true, true, false, false], ["⌥Z", 90, true, false, true, false],
        ["⌥X", 90, true, false, false, false], ["⌥X", 88, true, false, false, true],
        ["", 90, true, false, false, false],
    ] as const) {
        const calls: string[] = [];
        const event = {altKey: true, keyCode: code, repeat, isComposing: composing,
            preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop")};
        const protyle = {wysiwyg: {preventKeyup: false}, toolbar: {
            getFlashcardClozeBlock: () => valid, createFlashcardCloze: () => calls.push("cloze"),
        }};
        const config = {siyuan: {config: {keymap: {editor: {insert: {flashcardClozeCards: {custom}}}}}}};
        handler(event, protyle, {}, config, (shortcut: {custom: string}, event: KeyboardEvent) =>
            matchShortcut(shortcut, event, {mac: false, keyCodes: {88: "X", 90: "Z"}}), () => calls.push("hide"));
        assert.deepEqual(calls, expected ? ["cloze", "hide", "prevent", "stop"] : []);
        assert.equal(protyle.wysiwyg.preventKeyup, expected);
    }
});

const removeParagraphAfterSource = async (removeSource: string, badgeSource: string) => {
    const sourceAttribute = "data-flashcard-source";
    const constants = {DATA_FLASHCARD_SOURCE: sourceAttribute, ATTRIBUTE_EDITING: "data-editing"};
    const load = (program: string, modules: Record<string, object>) => {
        const exports = {};
        new Function("exports", "require", program)(exports, (path: string) => modules[path] || {});
        return exports;
    };
    const badge = load(badgeSource, {
        "../constants": {Constants: constants},
        "../util/pathName": {isEncryptedBox: () => false},
    }) as typeof import("./flashcardV2Badge");
    const operations: IOperation[] = [];
    const renderedImages = new WeakSet<Element>();
    const previous = (block: Element) => block.previousElementSibling;
    const absent = (): undefined => undefined;
    const {removeBlock} = load(removeSource, {
        "../../constants": {Constants: constants},
        "../../card/flashcardV2Badge": badge,
        "../render/imageActions": {renderImageActions: (block: Element) => {
            block.querySelectorAll(".img img").forEach(image => renderedImages.add(image));
        }},
        "../../util/checkBlockRef": {confirmBlockRef: () => true},
        "../render/mathRender": {mathRender: () => {}},
        "../scroll/preventScroll": {preventScroll: () => {}},
        "../util/hasClosest": {hasClosestBlock: absent, isInEmbedBlock: () => false},
        "../util/selection": {focusByWbr: () => {}},
        "./getBlock": {
            getPreviousBlock: previous, getPreviousBlockSibling: previous,
            getParentBlock: absent, getEmbedChildOperationContext: absent, getEmbedChildOperationParentID: absent,
            getContenteditableElement: (block: Element) => block.firstElementChild,
            getLastBlock: (block: Element) => block, getTopEmptyElement: (block: Element) => block,
            isNotEditBlock: () => false,
        },
        "./transaction": {transaction: (_protyle: IProtyle, changes: IOperation[]) => operations.push(...changes)},
        "./verticalVisibility": {getFoldedNavigationOwner: absent},
        "../../util/functions": {isMobile: () => false},
    }) as typeof import("../protyle/wysiwyg/remove");
    const editor = document.createElement("div");
    editor.className = "protyle";
    editor.innerHTML = '<div class="protyle-wysiwyg"></div>';
    document.body.append(editor);
    const wysiwyg = editor.firstElementChild;
    const lute = Lute.New();
    lute.SetProtyleWYSIWYG(true);
    lute.SetKramdownIAL(true);
    lute.SetSpin(true);
    const results = [];
    for (const marker of ["true", "false", null]) {
        operations.length = 0;
        wysiwyg.innerHTML = lute.Md2BlockDOM("Question ![diagram](assets/diagram.png)") +
            '<div data-node-id="20261129080000-empty00" data-type="NodeParagraph" class="p">' +
            '<div contenteditable="true"></div><div class="protyle-attr" contenteditable="false"></div></div>';
        const sourceID = wysiwyg.firstElementChild.getAttribute("data-node-id");
        if (marker !== null) {
            wysiwyg.firstElementChild.setAttribute(sourceAttribute, marker);
            badge.renderFlashcardV2Badge(wysiwyg.firstElementChild);
        }
        const empty = wysiwyg.lastElementChild;
        const range = document.createRange();
        range.selectNodeContents(empty.firstElementChild);
        range.collapse(true);
        await removeBlock({lute, wysiwyg: {element: wysiwyg}, block: {parentID: "document"},
            contentElement: wysiwyg, scroll: {}} as unknown as IProtyle, empty, range, "Backspace");
        const remaining = wysiwyg.firstElementChild;
        results.push({marker: remaining.getAttribute(sourceAttribute), blocks: wysiwyg.childElementCount,
            badges: remaining.querySelectorAll("[data-flashcard-badge]").length,
            imageRendered: renderedImages.has(remaining.querySelector("img")),
            changed: operations.map(({action, id}) => [action, id === sourceID ? "source" : id])});
    }
    return results;
};

test("backspacing from an empty paragraph keeps the preceding flashcard badge and rebinds its image", async () => {
    const result = await runInAuthoringBrowser(readFileSync("stage/protyle/js/lute/lute.min.js", "utf8") +
        "\nwindow.siyuan={config:{editor:{markdown:{}}},languages:{riffCard:'Flashcards'}};(" +
        removeParagraphAfterSource.toString() + ")(" + JSON.stringify(authoringSource("../protyle/wysiwyg/remove.ts")) +
        "," + JSON.stringify(authoringSource("flashcardV2Badge.ts")) + ");");
    assert.deepEqual(result, ["true", "false", null].map(marker => ({marker, blocks: 1, badges: marker === "true" ? 1 : 0,
        imageRendered: true, changed: [["delete", "20261129080000-empty00"], ["update", "source"]]})));
});

const splitFlashcardSource = async (enterSource: string, badgeSource: string) => {
    const marker = "data-flashcard-source";
    const constants = {DATA_FLASHCARD_SOURCE: marker, ATTRIBUTE_EDITING: "data-editing", ZWSP: "\u200b"};
    const load = (program: string, modules: Record<string, object>) => {
        const exports = {};
        new Function("exports", "require", program)(exports, (path: string) => modules[path] || {});
        return exports;
    };
    const badge = load(badgeSource, {"../constants": {Constants: constants}, "../util/pathName": {isEncryptedBox: () => false}}) as
        typeof import("./flashcardV2Badge");
    const noop = (): undefined => undefined;
    const lute = Lute.New();
    lute.SetProtyleWYSIWYG(true);
    lute.SetKramdownIAL(true);
    lute.SetSpin(true);
    const renderedImages = new WeakSet<Element>();
    const {enter} = load(enterSource, {
        "../../constants": {Constants: constants},
        "../../card/flashcardV2Badge": badge,
        "../../block/util": {genEmptyElement: () => {
            const container = document.createElement("div");
            container.innerHTML = lute.Md2BlockDOM("placeholder");
            (container.firstElementChild.firstElementChild as HTMLElement).textContent = "";
            return container.firstElementChild;
        }},
        "../util/selection": {getUndoFocusContext: noop, focusByWbr: noop},
        "../util/selectionOffsets": {getSelectionOffset: (_element: Element, _root: Element, range: Range) => ({start: range.startOffset})},
        "./getBlock": {getParentBlock: (element: Element) => element.parentElement, getEmbedChildOperationContext: noop,
            isNotEditBlock: () => false, getContenteditableElement: (element: Element) => element.firstElementChild},
        "./blockSelection": {getBlockSelectionModeElement: noop},
        "../util/hasClosest": {hasClosestByClassName: noop},
        "../util/inlineElementBoundary": {prepareInlineElementBoundaryMutation: noop},
        "../util/inlineElementMarker": {getTextWithoutSemanticMarkers: (element: Element) => element.textContent},
        "../util/trackedRange": {activateTrackedRangeInsertion: noop},
        "../render/mathRender": {mathRender: noop},
        "../render/imageActions": {renderImageActions: (block: Element) => {
            block.querySelectorAll(".img img").forEach(image => renderedImages.add(image));
        }},
        "./codeBlockEnter": {canEnterCodeBlock: () => false, hasCodeBlockFence: () => false},
        "./transaction": {transaction: noop},
        "../../util/highlightById": {scrollCenter: noop},
    }) as typeof import("../protyle/wysiwyg/enter");
    const editor = document.createElement("div");
    editor.className = "protyle";
    editor.innerHTML = '<div class="protyle-wysiwyg"></div>';
    document.body.append(editor);
    const root = editor.firstElementChild as HTMLElement;
    const results = [];
    for (const [markdown, offset, isSource] of [["## Question", 8, true], ["Question", 4, true], ["Question", 4, false]] as const) {
        root.innerHTML = lute.Md2BlockDOM(markdown + " ![diagram](assets/diagram.png)");
        const original = root.firstElementChild as HTMLElement;
        const originalID = original.dataset.nodeId;
        if (isSource) {
            original.setAttribute(marker, "true");
            badge.renderFlashcardV2Badge(original);
        }
        const range = document.createRange();
        range.setStart(original.firstElementChild.firstChild, offset);
        range.collapse(true);
        await enter(original, range, {lute, wysiwyg: {element: root}} as unknown as IProtyle);
        results.push(Array.from(root.children).map(block => ({
            original: block.getAttribute("data-node-id") === originalID,
            marker: block.getAttribute(marker),
            badges: block.querySelectorAll("[data-flashcard-badge]").length,
            imageRendered: renderedImages.has(block.querySelector("img")),
        })));
    }
    return results;
};

test("Enter keeps the original badge and rebinds the image moved to the new block", async () => {
    const result = await runInAuthoringBrowser(readFileSync("stage/protyle/js/lute/lute.min.js", "utf8") +
        "\nwindow.siyuan={config:{editor:{markdown:{}}},languages:{riffCard:'Flashcards'}};(" +
        splitFlashcardSource.toString() + ")(" + JSON.stringify(authoringSource("../protyle/wysiwyg/enter.ts")) +
        "," + JSON.stringify(authoringSource("flashcardV2Badge.ts")) + ");");
    assert.deepEqual(result, [true, true, false].map(isSource => [
        {original: true, marker: isSource ? "true" : null, badges: isSource ? 1 : 0, imageRendered: false},
        {original: false, marker: null, badges: 0, imageRendered: true},
    ]));
});

const clozeSelectionCase = async (sources: Record<string, string>) => {
    const load = (name: string, modules: Record<string, unknown> = {}) => {
        const exports = {};
        new Function("exports", "require", sources[name])(exports, (path: string) => modules[path] || {});
        return exports;
    };
    const closest = load("hasClosest");
    const boundary = load("inlineElementBoundary", {"./longTextWrap": load("longTextWrap")});
    const marker = load("inlineElementMarker", {"./inlineElementBoundary": boundary});
    let draft: IFlashcardV2ClozeDraft;
    let mobile = false;
    let rejectWrite = false;
    const transactions: {data: string; undo: string}[] = [];
    const {Toolbar} = load("toolbar", {
        "../util/hasClosest": closest,
        "../util/inlineElementBoundary": boundary,
        "../util/inlineElementMarker": marker,
        "../wysiwyg/getBlock": load("getBlock", {"../util/hasClosest": closest}),
        "./inlineRangeBoundary": load("inlineRangeBoundary"),
        "./inlineFormat": {INLINE_FORMAT_TYPES: ["mark"], getRangeInlineFormats: () => ["mark"]},
        "./fontFamilyCore": load("fontFamilyCore"),
        "./Font": {setFontStyle: (): void => undefined, hasSameTextStyle: () => true},
        "./util": load("toolbarUtil", {"../util/inlineElementMarker": marker,
            "./Font": {hasSameTextStyle: () => true},
            "../../util/functions": {isArrayEqual: (left: string[], right: string[]) => left.join(" ") === right.join(" ")}}),
        "../util/selection": {fixTableRange: (): void => undefined},
        "../../constants": {Constants: {ZWSP: "\u200b", ATTRIBUTE_EDITING: "data-editing"}},
        "../../util/functions": {isMobile: () => mobile},
        "../../util/pathName": {isEncryptedBox: () => false},
        "dayjs": () => ({format: () => "20261128170000"}),
        "../../card/flashcardV2": {openFlashcardV2SourceMode: (_ids: string[], _mode: string, staged: IFlashcardV2ClozeDraft) => {
            draft = staged;
        }},
        "../wysiwyg/transaction": {
            updateTransaction: () => {},
            transaction: async (_editor: unknown, operations: {data: string}[], undo: {data: string}[],
                options: {callback: () => void}) => {
                if (rejectWrite) { throw new Error("transaction failed"); }
                transactions.push({data: operations[0].data, undo: undo?.[0].data});
                options.callback();
            },
        },
    }) as typeof import("../protyle/toolbar");
    const toolbar = Object.create(Toolbar.prototype) as InstanceType<typeof Toolbar>;
    const editor = document.createElement("div");
    editor.className = "protyle-wysiwyg";
    document.body.append(editor);
    const protyle = {element: editor, block: {rootID: "root"}, wysiwyg: {element: editor}} as unknown as IProtyle;
    const outcomes = [];
    for (mobile of [false, true]) {
        const block = document.createElement("div");
        block.dataset.nodeId = "block";
        block.dataset.type = "NodeParagraph";
        block.innerHTML = '<div contenteditable="true">before <span data-type="strong">answer</span> after</div>';
        editor.replaceChildren(block);
        const original = block.outerHTML;
        const range = document.createRange();
        range.selectNodeContents(block.querySelector("span").firstChild);
        const open = async () => {
            toolbar.createFlashcardCloze(protyle, range);
            await new Promise(resolve => setTimeout(resolve, 0));
        };
        const startingCount = transactions.length;
        await open();
        const staged = document.createElement("template");
        staged.innerHTML = draft.dom;
        const mark = staged.content.querySelector<HTMLElement>('span[data-type~="mark"]');
        const stagedText = mark.textContent;
        const stagedStrong = mark.dataset.type.includes("strong");
        draft = undefined;
        const cancelled = block.outerHTML === original && transactions.length === startingCount;
        await open();
        rejectWrite = true;
        const unchangedAfterFailure = await draft.save(draft.dom).then(() => false,
            () => block.outerHTML === original && transactions.length === startingCount);
        rejectWrite = false;
        const confirmed = await draft.save(draft.dom);
        const stored = transactions.at(-1);
        const rendered = block.querySelector<HTMLElement>(`[data-occlusion-id="${draft.occlusionID}"]`);
        outcomes.push({mobile, stagedText, stagedStrong, cancelled, unchangedAfterFailure, confirmed,
            undo: stored.undo === original, savedOnce: transactions.length === startingCount + 1,
            storedMatchesEditor: stored.data === block.outerHTML,
            rendered: rendered?.textContent, text: block.textContent});
        if (!await draft.restore() ||
            block.firstElementChild.innerHTML !== 'before <span data-type="strong">answer</span> after') {
            throw new Error("Quick cloze undo did not restore rich text");
        }
    }
    const block = editor.firstElementChild;
    block.innerHTML = '<div contenteditable="true">one two</div>';
    const text = block.firstElementChild.firstChild;
    const staleRange = document.createRange();
    staleRange.setStart(text, 0);
    staleRange.setEnd(text, 3);
    toolbar.createFlashcardCloze(protyle, staleRange);
    await new Promise(resolve => setTimeout(resolve, 0));
    text.textContent += " edited";
    const staleRejected = !await draft.save(draft.dom) && block.textContent === "one two edited";
    block.firstElementChild.innerHTML = '<span data-type="mark">abcde</span> plain <span data-type="mark">untouched</span>';
    const range = document.createRange();
    range.setStart(block.querySelector("span").firstChild, 2);
    range.setEnd(block.querySelector("span").nextSibling, 6);
    toolbar.createFlashcardCloze(protyle, range);
    await new Promise(resolve => setTimeout(resolve, 0));
    const selectionDraft = document.createElement("template");
    selectionDraft.innerHTML = draft.dom;
    const marks = [...selectionDraft.content.querySelectorAll<HTMLElement>('span[data-type~="mark"]')]
        .map(mark => [mark.textContent, mark.dataset.occlusionId === draft.occlusionID]);
    block.firstElementChild.innerHTML = '<span data-type="strong mark" data-occlusion-id="original">加快传统产业改造升级</span>';
    for (const [start, end] of [[0, 2], [4, 8]]) {
        const marked = block.querySelector('[data-type~="mark"]').firstChild;
        toolbar.range = document.createRange();
        toolbar.range.setStart(marked, start);
        toolbar.range.setEnd(marked, end);
        toolbar.setInlineMark(protyle, "mark", "range", undefined, false);
    }
    const trimmed = [...block.querySelectorAll("span")].map(span =>
        [span.textContent, span.dataset.type, span.dataset.occlusionId || ""]);
    return {outcomes, staleRejected, marks, trimmed, writes: transactions.length};
};

test("selected cloze text is staged through cancellation and written only on confirmation", async () => {
    const sources = Object.fromEntries(Object.entries({toolbar: "toolbar/index", toolbarUtil: "toolbar/util",
        inlineRangeBoundary: "toolbar/inlineRangeBoundary", fontFamilyCore: "toolbar/fontFamilyCore", hasClosest: "util/hasClosest",
        inlineElementBoundary: "util/inlineElementBoundary", inlineElementMarker: "util/inlineElementMarker",
        longTextWrap: "util/longTextWrap", getBlock: "wysiwyg/getBlock",
    }).map(([key, file]) => [key, authoringSource(`../protyle/${file}.ts`)]));
    const result = await runInAuthoringBrowser(
        "window.Lute={NewNodeID:()=> 'new-occlusion'};window.siyuan={config:{}};(" + clozeSelectionCase.toString() + ")(" +
        JSON.stringify(sources) + ");");
    assert.deepEqual(result, {outcomes: [false, true].map(mobile => ({mobile, stagedText: "answer", stagedStrong: true,
        cancelled: true, unchangedAfterFailure: true, confirmed: true, undo: true, savedOnce: true,
        storedMatchesEditor: true, rendered: "answer", text: "before answer after"})), staleRejected: true,
        trimmed: [["加快", "strong", ""], ["传统产业", "strong mark", "original"], ["改造升级", "strong", ""]],
        marks: [["ab", false], ["cde plain", true], ["untouched", false]], writes: 4});
});

test("slash card commands ask before splitting and directly handle empty paragraphs or existing list structure", async () => {
    const result = await runInAuthoringBrowser(
        "window.siyuan={config:{},languages:{flashcardQuestion:'Question',flashcardManagementAnswer:'Answer'," +
        "flashcardMultiLinePoint:'Key point',flashcardChoiceQuestion:'Choice question',flashcardCorrectAnswer:'Correct answer'," +
        "flashcardAlternativeAnswer:'Alternative',flashcardQA:'Q&A',flashcardMultiLine:'Multi-line',flashcardTypedAnswer:'Type answer'," +
        "flashcardChoiceSingle:'Single choice',flashcardChoiceMultiple:'Multiple choice'}};(" +
        browserCase.toString() + ")(" + JSON.stringify(authoringSource("flashcardV2Authoring.ts")) + "," +
        JSON.stringify(FLASHCARD_SLASH_TYPES) + ");");
    assert.deepEqual(result, {
        persisted: 2, options: [[0, 1, 2, 3], [0, 1, 2, 3, 4]],
        points: {
            handled: [false, false, false, true, true, true, false, false],
            closed: 1, authored: ["Question", "one", "two", "three", "ordinary"],
            saved: [[0, 1, 2], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 1, 2, 3]],
        },
        confirmationRequired: true,
        split: [["update", "Question "], ["insert", " Answer"]],
        splitVisible: ["Question ", " Answer"],
        splitRestored: ["Question  Answer", null, false],
        template: [["update", "Choice question"], ["insert", "Correct answer"], ["insert", "Alternative"]],
        templateVisible: ["Choice question", "Correct answer", "Alternative"],
        templateRestored: ["", null, false, false],
        blankNeedsNoConfirmation: true,
        list: [["update", "Question "]],
        listPreserved: ["Question ", true, "Existing answer"],
        listCaretKept: true,
        cancelled: {
            actions: [["update", "QuestionAnswertail"]],
            content: '<span data-type="strong">QuestionAnswer</span><code>tail</code>',
            caret: [true, true, 8],
        },
        undoMarks: [true, true],
        unaffected: ["Question/qaAnswer new edit", "Question/qaAnswer", "QuestionAnswer", "QuestionAnswer", "Question/qaAnswer"],
        updates: 6,
        placeholders: [
            [["Question", "Answer"], "Question", true],
            [["Question", "Key point"], "Question", true],
            [["Question", "Correct answer"], "Question", true],
            [["Choice question", "Correct answer", "Alternative"], "Choice question", true],
            [["Choice question", "Correct answer", "Alternative"], "Choice question", true],
        ],
        splitTitles: ["Q&A", "Multi-line", "Type answer", "Single choice", "Multiple choice"],
        splitFocus: [["Answer", true], ["Key point", true], ["Correct answer", true], ["Correct answer", true], ["Correct answer", true]],
        editedUndo: ["Question", "My answer", true],
    });
});

const mountBadgeMenu = (source: string) => {
    const element = document.createElement("div");
    element.classList.add("fn__none");
    document.body.appendChild(element);
    const menu = {
        element,
        data: undefined as Element,
        addItem: (item: IMenu) => {
            const button = document.createElement("button");
            button.textContent = item.label;
            element.appendChild(button);
            return button;
        },
        popup: () => element.classList.remove("fn__none"),
        removeCB: undefined as () => void,
        remove: () => {
            menu.removeCB?.();
            menu.removeCB = undefined;
            element.replaceChildren();
            element.classList.add("fn__none");
            menu.data = undefined;
        },
        resetPosition: () => {},
    };
    window.siyuan.menus = {menu} as unknown as typeof window.siyuan.menus;
    const exports = {};
    new Function("exports", source)(exports);
    return exports;
};

const badgeMenuArgument = "(" + mountBadgeMenu.toString() + ")(" + JSON.stringify(authoringSource("../menus/menuToggle.ts")) + ")";

const imageAndBadgeCase = async (imageSource: string, badgeSource: string, authoringSource: string, menuToggle: object) => {
    let tooltipAnchor: Element;
    const pending: Array<(items: IMenu[]) => void> = [];
    const root = document.createElement("div");
    root.className = "protyle";
    root.innerHTML = '<div class="protyle-wysiwyg"></div>';
    document.body.appendChild(root);
    const editor = root.querySelector<HTMLElement>(".protyle-wysiwyg");
    const paragraph = (id: string, text: string) => {
        const block = document.createElement("div");
        block.dataset.nodeId = id;
        block.dataset.type = "NodeParagraph";
        block.innerHTML = '<div contenteditable="true"></div><div class="protyle-attr" contenteditable="false"></div>';
        block.firstElementChild.textContent = text;
        return block;
    };
    let dialog: HTMLElement;
    let closeDialog: () => void;
    let upload: () => void;
    let uploads = 0;
    const uploadSources: string[] = [];
    const messages: string[] = [];
    const opened: string[] = [];
    const menus: Array<[string[], boolean]> = [];
    const undos: string[][] = [];
    const transactionSelections: Array<string | null> = [];
    const cancellations: Array<[string, string, string]> = [];
    const constants = {ZWSP: "\u200b", SIYUAN_ASSETS_IMAGE: [".png"], DATA_FLASHCARD_SOURCE: "data-flashcard-source"};
    const dependencies: Record<string, unknown> = {
        "../asset/renderAssets": {genAssetHTML: (...args: Parameters<typeof import("../asset/renderAssets").genAssetHTML>) =>
            `<img data-src="${args[1]}" data-limit="${args[5]}">`},
        "../block/util": {genEmptyElement: () => paragraph("image-block", "")},
        "../constants": {Constants: constants},
        "../dialog": {Dialog: class {
            element = document.createElement("div");
            constructor(private options: {content: string, destroyCallback: () => void}) {
                this.element.innerHTML = options.content;
                dialog = this.element;
                closeDialog = () => this.destroy();
                document.body.appendChild(dialog);
            }
            destroy() {
                this.element.remove();
                this.options.destroyCallback();
            }
        }},
        "../dialog/message": {showMessage: (message: string) => messages.push(message)},
        "../protyle/util/selection": {getUndoFocusContext: () => ({restoreSelection: "true"})},
        "../protyle/util/selectionOffsets": {focusByRange: (range: Range) => {
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }},
        "../protyle/runtimeCapabilities": {isProtyleUploadDisabled: () => false},
        "../protyle/upload": {uploadFiles: (_protyle: unknown, _files: unknown, _input: unknown,
            saved: (response: string, result: string) => void, complete: (success: boolean) => void, options: {source: string}) => {
            uploads++;
            uploadSources.push(options.source);
            upload = () => {
                saved("", "assets/diagram.png");
                complete(true);
            };
        }},
        "../protyle/upload/insertPosition": {captureUploadDocument: () => ({})},
        "../protyle/upload/uploadResult": {getCompleteAssetUploadPathsByInput: (_count: number, path: string) => [path]},
        "../protyle/wysiwyg/getBlock": {getContenteditableElement: (block: HTMLElement) => block.firstElementChild},
        "../protyle/wysiwyg/transaction": {transaction: (_protyle: unknown, changes: IOperation[],
            undo: IOperation[], options: {callback: () => void}) => {
            const selection = window.getSelection();
            const anchor = selection.rangeCount ? selection.getRangeAt(0).startContainer : null;
            transactionSelections.push(anchor?.parentElement?.closest("[data-node-id]")?.getAttribute("data-node-id") ?? null);
            for (const change of changes) {
                const block = editor.querySelector('[data-node-id="' +
                    (change.action === "update" ? change.id : change.previousID) + '"]');
                if (anchor && block.contains(anchor)) {
                    continue;
                }
                if (change.action === "update") {
                    block.outerHTML = String(change.data);
                } else {
                    block.insertAdjacentHTML("afterend", String(change.data));
                }
            }
            undos.push(undo.map(change => change.action + ":" + change.id));
            options.callback();
        }, updateTransaction: (_protyle: unknown, block: HTMLElement, oldHTML: string) => {
            const previous = document.createElement("template");
            previous.innerHTML = oldHTML;
            cancellations.push([block.dataset.nodeId, previous.content.textContent, block.textContent]);
        }},
        "../util/functions": {isMobile: () => false},
        "../util/imageURL": {isBrowserRenderableImagePath: () => true},
        "../util/pathName": {isEncryptedBox: (box: string) => box === "encrypted"},
        "./flashcardV2ImageEntry": {createFlashcardFromImage: (image: HTMLImageElement) => opened.push(image.dataset.src)},
        "../dialog/tooltip": {
            isTooltipOpenFor: (target: Element) => target === tooltipAnchor,
            hideTooltip: () => { tooltipAnchor = undefined; },
        },
        "../menus/menuToggle": menuToggle,
        "./flashcardV2": {getFlashcardV2BadgeMenuItems: (blocks: ReadonlyMap<string, Element>, writable: boolean) => {
            menus.push([[...blocks.keys()], writable]);
            return new Promise<IMenu[]>(resolve => pending.push(resolve));
        }},
    };
    const imageModule = {};
    const badgeModule = {};
    const authoringModule = {};
    new Function("exports", "require", authoringSource)(authoringModule, (path: string) => dependencies[path]);
    dependencies["./flashcardV2Authoring"] = authoringModule;
    new Function("exports", "require", imageSource)(imageModule, (path: string) => dependencies[path]);
    new Function("exports", "require", badgeSource)(badgeModule, (path: string) => dependencies[path]);
    const {openFlashcardV2ImageUpload} = imageModule as typeof import("./flashcardV2ImageUpload");
    const {handleFlashcardV2Badge, renderFlashcardV2Badges, renderFlashcardV2Badge} =
        badgeModule as typeof import("./flashcardV2Badge");
    const protyle = {element: root, notebookId: "notebook", block: {rootID: "root"}, wysiwyg: {element: editor}} as unknown as IProtyle;
    const invoke = (block: HTMLElement) => {
        const text = block.firstElementChild.firstChild;
        const start = text.textContent.indexOf("/image");
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + 6);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        openFlashcardV2ImageUpload(protyle, block, range);
    };
    const drop = (name: string) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["bytes"], name));
        dialog.querySelector(".b3-dialog__content").dispatchEvent(
            new DragEvent("drop", {dataTransfer: transfer, cancelable: true, bubbles: true}));
    };
    const existing = paragraph("original", "Keep /image the text");
    editor.appendChild(existing);
    invoke(existing);
    drop("notes.pdf");
    drop("diagram.png");
    upload();
    const cancel = paragraph("stale", "/image");
    editor.appendChild(cancel);
    invoke(cancel);
    drop("diagram.png");
    protyle.block.rootID = "other-document";
    upload();
    protyle.block.rootID = "root";
    const blank = paragraph("blank", "/image");
    const unrelated = paragraph("unrelated", "Keep this selection");
    editor.append(blank, unrelated);
    invoke(blank);
    const files = new DataTransfer();
    files.items.add(new File(["bytes"], "diagram.png"));
    const input = dialog.querySelector("input");
    input.files = files.files;
    input.dispatchEvent(new Event("change"));
    const selection = window.getSelection();
    selection.collapse(unrelated.firstElementChild.firstChild, 4);
    upload();
    const unrelatedSelectionPreserved = selection.anchorNode === unrelated.firstElementChild.firstChild && selection.anchorOffset === 4;
    const pasted = paragraph("pasted", "/image");
    editor.appendChild(pasted);
    invoke(pasted);
    const clipboard = new DataTransfer();
    clipboard.items.add(new File(["pixels"], "screenshot", {type: "image/png"}));
    const paste = new ClipboardEvent("paste", {clipboardData: clipboard, bubbles: true, cancelable: true});
    dialog.querySelector(".b3-dialog__content").dispatchEvent(paste);
    upload();
    const declined = paragraph("declined", "");
    declined.firstElementChild.innerHTML = '<span data-type="strong">Keep/image text</span>';
    editor.appendChild(declined);
    const declinedText = declined.querySelector("span").firstChild;
    const declinedRange = document.createRange();
    declinedRange.setStart(declinedText, 4);
    declinedRange.setEnd(declinedText, 10);
    selection.removeAllRanges();
    selection.addRange(declinedRange);
    openFlashcardV2ImageUpload(protyle, declined, declinedRange);
    dialog.querySelector("input").dispatchEvent(new Event("change"));
    const emptyPickerRetainedCommand = declined.textContent === "Keep/image text" && dialog.isConnected;
    dialog.querySelector<HTMLButtonElement>(".b3-button--cancel").click();
    const cancelCaret = selection.anchorNode === declinedText && selection.isCollapsed && selection.anchorOffset === 4;
    const interrupted = paragraph("interrupted", "/image");
    editor.appendChild(interrupted);
    invoke(interrupted);
    drop("diagram.png");
    closeDialog();
    upload();
    const changed = paragraph("changed", "/image");
    editor.appendChild(changed);
    invoke(changed);
    changed.firstElementChild.firstChild.textContent += " edited";
    closeDialog();
    const switched = paragraph("switched", "/image");
    editor.appendChild(switched);
    invoke(switched);
    selection.collapse(unrelated.firstElementChild.firstChild, 2);
    closeDialog();

    const imageBlock = editor.querySelector<HTMLElement>('[data-node-id="image-block"]');
    imageBlock.dataset.flashcardSource = "true";
    renderFlashcardV2Badges(editor);
    renderFlashcardV2Badges(editor);
    const badges = editor.querySelectorAll<HTMLElement>("[data-flashcard-badge]");
    const badgeCount = badges.length;
    editor.addEventListener("click", event => handleFlashcardV2Badge(event, protyle));
    const menu = window.siyuan.menus.menu.element;
    tooltipAnchor = badges[0];
    badges[0].click();
    const tooltipHidden = !tooltipAnchor && !badges[0].classList.contains("ariaLabel") && badges[0].getAttribute("aria-label") === "Cards";
    const immediate = menu.textContent;
    await new Promise(resolve => setTimeout(resolve, 0));
    badges[0].click();
    const dismissed = menu.classList.contains("fn__none");
    const tooltipRestored = badges[0].classList.contains("ariaLabel");
    badges[0].click();
    await new Promise(resolve => setTimeout(resolve, 0));
    pending[0]([{label: "Stale"}]);
    await new Promise(resolve => setTimeout(resolve, 0));
    const afterStaleResult = menu.textContent;
    pending[1]([{label: "Preview"}]);
    await new Promise(resolve => setTimeout(resolve, 0));
    const loaded = menu.textContent;
    imageBlock.dataset.flashcardSource = "false";
    renderFlashcardV2Badge(imageBlock);
    return {
        uploads, uploadSources, messages, opened, undos, menus, immediate, dismissed, afterStaleResult, loaded, badgeCount,
        tooltipHidden, tooltipRestored,
        transactionSelections, unrelatedSelectionPreserved,
        remainingBadges: editor.querySelectorAll("[data-flashcard-badge]").length,
        original: editor.firstElementChild.textContent, stale: cancel.textContent,
        image: imageBlock.querySelector("img").dataset.src, limit: imageBlock.querySelector("img").dataset.limit,
        blankImage: editor.querySelector<HTMLElement>('[data-node-id="blank"] img').dataset.src,
        pastedImage: editor.querySelector<HTMLElement>('[data-node-id="pasted"] img').dataset.src,
        pastePrevented: paste.defaultPrevented,
        cancellations, emptyPickerRetainedCommand, cancelCaret, declinedHTML: declined.firstElementChild.innerHTML,
        protectedCommands: [changed.textContent, switched.textContent],
    };
};

test("image slash upload preserves surrounding text and its document, and the source badge addresses that block", async () => {
    const result = await runInAuthoringBrowser("window.siyuan={config:{editor:{uploadImgMaxWidthPercent:37}},languages:{flashcardImageUploadHint:'image-only'," +
        "uploadInsertTargetUnavailable:'stale-target',riffCard:'Cards',loading:'Loading...'}};(" + imageAndBadgeCase.toString() + ")(" +
        JSON.stringify(authoringSource("flashcardV2ImageUpload.ts")) + "," +
        JSON.stringify(authoringSource("flashcardV2Badge.ts")) + "," +
        JSON.stringify(authoringSource("flashcardV2Authoring.ts")) + "," + badgeMenuArgument + ");");
    assert.deepEqual(result, {
        uploads: 5, limit: "37", uploadSources: ["drop", "drop", "file-picker", "paste", "drop"], messages: ["image-only", "stale-target"],
        opened: ["assets/diagram.png", "assets/diagram.png", "assets/diagram.png"],
        undos: [["delete:image-block", "update:original"], ["update:blank"], ["update:pasted"]], menus: [[["image-block"], true], [["image-block"], true]],
        immediate: "Loading...", dismissed: true, afterStaleResult: "Loading...", loaded: "Preview",
        tooltipHidden: true, tooltipRestored: true,
        badgeCount: 1, remainingBadges: 0, transactionSelections: [null, "unrelated", null], unrelatedSelectionPreserved: true,
        original: "Keep  the text", stale: "/image", image: "assets/diagram.png", blankImage: "assets/diagram.png",
        pastedImage: "assets/diagram.png", pastePrevented: true,
        cancellations: [["declined", "Keep/image text", "Keep text"], ["interrupted", "/image", ""]],
        emptyPickerRetainedCommand: true, cancelCaret: true, declinedHTML: '<span data-type="strong">Keep text</span>',
        protectedCommands: ["/image edited", "/image"],
    });
});

const overlappingBadgeCase = async (badgeSource: string, css: string, menuToggle: object) => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    document.body.innerHTML = `<div class="protyle"><div class="protyle-wysiwyg" style="margin:60px;width:450px">
<div class="list" data-node-id="list" data-type="NodeList" data-flashcard-source="true">
    <div class="li" data-node-id="first-item" data-type="NodeListItem">
        <div class="protyle-action"><svg></svg></div>
        <div class="p" data-node-id="question" data-type="NodeParagraph" data-flashcard-source="true">
            <div contenteditable="true" spellcheck="false">Question</div><div class="protyle-attr"></div>
        </div>
        <div class="protyle-attr"></div>
    </div>
    <div class="li" data-node-id="second-item" data-type="NodeListItem">
        <div class="protyle-action"><svg></svg></div>
        <div class="p" data-node-id="second" data-type="NodeParagraph" data-flashcard-source="true">
            <div contenteditable="true" spellcheck="false">Second question</div><div class="protyle-attr"></div>
        </div>
        <div class="protyle-attr"></div>
    </div>
    <div class="protyle-attr"></div>
</div></div></div>`;
    const menus: string[][] = [];
    const modules = {
        "../constants": {Constants: {DATA_FLASHCARD_SOURCE: "data-flashcard-source"}},
        "../util/pathName": {isEncryptedBox: () => false},
        "../menus/menuToggle": menuToggle,
        "../dialog/tooltip": {isTooltipOpenFor: () => false},
        "./flashcardV2": {getFlashcardV2BadgeMenuItems: (blocks: ReadonlyMap<string, Element>) => {
            menus.push([...blocks.keys()]);
            return [{label: "Preview"}];
        }},
    };
    const exports = {};
    new Function("exports", "require", badgeSource)(exports, (name: keyof typeof modules) => modules[name]);
    const {handleFlashcardV2Badge, renderFlashcardV2Badges, markFlashcardV2SourceBlock, restoreFlashcardV2Badges} =
        exports as typeof import("./flashcardV2Badge");
    const editor = document.querySelector<HTMLElement>(".protyle-wysiwyg");
    const list = editor.querySelector<HTMLElement>('[data-node-id="list"]');
    const first = editor.querySelector<HTMLElement>('[data-node-id="question"]');
    const protyle = {notebookId: "regular"} as IProtyle;
    editor.addEventListener("click", event => handleFlashcardV2Badge(event, protyle));
    const badges = () => Array.from(editor.querySelectorAll<HTMLButtonElement>("[data-flashcard-badge]"))
        .sort((left, right) => left.getBoundingClientRect().top - right.getBoundingClientRect().top);
    const labels = () => badges().map(badge => [badge.getAttribute("aria-label"), badge.textContent]);
    const clickFirst = async () => {
        const badge = badges()[0];
        const {x, y, width, height} = badge.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2).closest("button");
        if (hit === badge) {
            hit.click();
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        return hit === badge;
    };
    renderFlashcardV2Badges(editor);
    renderFlashcardV2Badges(editor);
    const merged = labels();
    const combinedHit = await clickFirst();
    list.dataset.flashcardSource = "false";
    renderFlashcardV2Badges(list);
    const split = labels();
    const splitHit = await clickFirst();
    markFlashcardV2SourceBlock("first-item");
    const mergedWithItem = labels();
    await clickFirst();
    first.dataset.flashcardSource = "false";
    renderFlashcardV2Badges(first);
    const remaining = labels();
    const oldList = list;
    const replacement = oldList.cloneNode(true) as HTMLElement;
    replacement.querySelectorAll("[data-flashcard-source]").forEach(block => block.removeAttribute("data-flashcard-source"));
    replacement.querySelectorAll("[data-flashcard-badge]").forEach(button => button.remove());
    const firstItem = replacement.querySelector('[data-node-id="first-item"]');
    const newParagraph = first.cloneNode(true) as HTMLElement;
    newParagraph.dataset.nodeId = "new-paragraph";
    newParagraph.removeAttribute("data-flashcard-source");
    firstItem.appendChild(newParagraph);
    oldList.replaceWith(replacement);
    restoreFlashcardV2Badges(oldList, [replacement], true);
    const restored = [firstItem.getAttribute("data-flashcard-source"),
        newParagraph.getAttribute("data-flashcard-source"), ...labels().map(label => label[0])];

    const current = replacement.querySelector('[data-node-id="question"]');
    const oldSnapshot = current.cloneNode(true) as HTMLElement;
    oldSnapshot.dataset.flashcardSource = "true";
    current.replaceWith(oldSnapshot);
    restoreFlashcardV2Badges(current, [oldSnapshot]);
    const staleUndo = [oldSnapshot.dataset.flashcardSource, ...labels().map(label => label[0])];
    return {merged, split, mergedWithItem, remaining, combinedHit, splitHit, menus, restored, staleUndo};
};

test("overlapping list badges expose one hit target and keep other rows independent", async () => {
    const css = ["src/assets/scss/protyle/_attr.scss", "src/assets/scss/protyle/_wysiwyg.scss",
        "src/assets/scss/business/_block.scss"].map(path => compile(path).css).join("\n");
    const result = await runInAuthoringBrowser("window.siyuan={config:{},languages:" +
        "{riffCard:'Cards',flashcardBadgeBlockCount:'Card sources on ${count} blocks'}};(" +
        overlappingBadgeCase.toString() + ")(" + JSON.stringify(authoringSource("flashcardV2Badge.ts")) + "," +
        JSON.stringify(css) + "," + badgeMenuArgument + ");");
    assert.deepEqual(result, {
        merged: [["Card sources on 2 blocks", "2"], ["Cards", ""]], split: [["Cards", ""], ["Cards", ""]],
        mergedWithItem: [["Card sources on 2 blocks", "2"], ["Cards", ""]], remaining: [["Cards", ""], ["Cards", ""]],
        combinedHit: true, splitHit: true, menus: [["list", "question"], ["question"], ["first-item", "question"]],
        restored: ["true", null, "Cards", "Cards"], staleUndo: ["false", "Cards", "Cards"],
    });
});

const paragraphBarCase = async (badgeSource: string) => {
    const markers: Record<string, string> = {
        q: "qa", a: "qa", question: "choice", first: "choice", second: "choice", shared: "", block: "",
    };
    const editor = document.createElement("div");
    editor.className = "protyle-wysiwyg";
    document.body.innerHTML = '<div class="protyle"></div>';
    document.body.firstElementChild.append(editor);
    for (const id of Object.keys(markers)) {
        const p = document.createElement("div");
        p.dataset.nodeId = id;
        p.dataset.type = "NodeParagraph";
        p.dataset.flashcardSource = "true";
        p.innerHTML = '<div contenteditable="true"></div><div class="protyle-attr"></div>';
        editor.appendChild(p);
    }
    const requests: string[][] = [];
    const modules = {
        "../constants": {Constants: {DATA_FLASHCARD_SOURCE: "data-flashcard-source", CUSTOM_RIFF_DECKS: "custom-riff-decks"}},
        "../util/pathName": {isEncryptedBox: () => false},
        "../util/fetch": {fetchSyncPost: async (url: string, data: {blockIDs: string[]}) => {
            if (url !== "/api/flashcard/getSourceBlockMarkers") { throw new Error(url); }
            requests.push(data.blockIDs);
            return {code: 0, data: markers};
        }},
    };
    const exports = {};
    new Function("exports", "require", badgeSource)(exports, (name: keyof typeof modules) => modules[name]);
    const badge = exports as typeof import("./flashcardV2Badge");
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const bars = () => Array.from(editor.querySelectorAll("[data-node-id]"), el => el.getAttribute("data-flashcard-bar") || "-");
    badge.renderFlashcardV2Badges(editor);
    badge.renderFlashcardV2Badges(editor);
    await settle();
    const initial = bars();
    const icons = editor.querySelectorAll("[data-flashcard-badge]").length;
    const spacer = document.createElement("div");
    editor.firstElementChild.after(spacer);
    await settle();
    const split = bars();
    spacer.remove();
    await settle();
    const joined = bars();
    markers.a = "";
    delete markers.first;
    await badge.refreshFlashcardV2Badges();
    return {initial, icons, split, joined, removed: bars(), requests: requests.length};
};

test("paragraph bars join adjacent blocks of a single active source and follow edits", async () => {
    const result = await runInAuthoringBrowser("window.siyuan={config:{},languages:{riffCard:'Cards'}};(" +
        paragraphBarCase.toString() + ")(" + JSON.stringify(authoringSource("flashcardV2Badge.ts")) + ");");
    const initial = ["start", "end", "start", "middle", "end", "-", "-"];
    assert.deepEqual(result, {
        initial, icons: 7, split: ["-", "-", "start", "middle", "end", "-", "-"], joined: initial,
        removed: ["-", "-", "-", "-", "-", "-", "-"], requests: 2,
    });
});

const pendingBadgeCase = async (badgeSource: string) => {
    document.body.innerHTML = `<div class="protyle"><div class="protyle-wysiwyg">
<div data-node-id="card" data-flashcard-source="pending"><div contenteditable="true">Before editing</div><div class="protyle-attr"></div></div>
<div data-node-id="changed" data-flashcard-source="pending"><div class="protyle-attr"></div></div>
</div></div>`;
    const requests: string[][] = [];
    let deliver: (value: {code: number; data: Record<string, string>}) => void;
    const modules = {
        "../constants": {Constants: {DATA_FLASHCARD_SOURCE: "data-flashcard-source", CUSTOM_RIFF_DECKS: "custom-riff-decks"}},
        "../util/pathName": {isEncryptedBox: () => false},
        "../util/fetch": {fetchSyncPost: (_url: string, data: {blockIDs: string[]}) => {
            requests.push(data.blockIDs);
            return new Promise(resolve => { deliver = resolve; });
        }},
    };
    const exports = {};
    new Function("exports", "require", badgeSource)(exports, (name: keyof typeof modules) => modules[name]);
    const {renderFlashcardV2Badges, markFlashcardV2SourceBlock, refreshFlashcardV2Badges} =
        exports as typeof import("./flashcardV2Badge");
    const editor = document.querySelector(".protyle-wysiwyg");
    const editable = editor.querySelector<HTMLElement>("[contenteditable]");
    renderFlashcardV2Badges(editor);
    renderFlashcardV2Badges(editor);
    await new Promise(resolve => setTimeout(resolve, 0));
    editable.focus();
    editable.textContent = "Edited before flashcards were ready";
    editor.querySelector('[data-node-id="changed"]').setAttribute("data-flashcard-source", "false");

    deliver({code: 0, data: {card: "", changed: ""}});
    await new Promise(resolve => setTimeout(resolve, 0));
    const keptNewerMarker = editor.querySelector('[data-node-id="changed"]').getAttribute("data-flashcard-source");
    markFlashcardV2SourceBlock("changed");
    const refresh = refreshFlashcardV2Badges();
    await new Promise(resolve => setTimeout(resolve, 0));
    markFlashcardV2SourceBlock("changed");
    deliver({code: 0, data: {}});
    await refresh;
    return {
        marked: editor.querySelector('[data-flashcard-source="true"]')?.getAttribute("data-node-id"),
        requests,
        labels: Array.from(editor.querySelectorAll("[data-flashcard-badge]")).map(badge => badge.getAttribute("aria-label")),
        text: editable.textContent,
        keptFocus: document.activeElement === editable,
        keptNewerMarker,
    };
};

test("pending source markers update in place after startup without overwriting newer edits", async () => {
    const result = await runInAuthoringBrowser("window.siyuan={config:{},languages:{riffCard:'Cards'}};(" +
        pendingBadgeCase.toString() + ")(" + JSON.stringify(authoringSource("flashcardV2Badge.ts")) + ");");
    assert.deepEqual(result, {
        marked: "changed", requests: [["card", "changed"], ["card", "changed"]], labels: ["Cards"], text: "Edited before flashcards were ready",
        keptFocus: true, keptNewerMarker: "false",
    });
});

const imageEditorLayoutCase = async (css: string, dialogHTML: string) => {
    const render = async (width: number) => {
        const frame = document.createElement("iframe");
        frame.style.width = width + "px";
        frame.style.height = "650px";
        const loaded = new Promise(resolve => frame.addEventListener("load", resolve, {once: true}));
        frame.srcdoc = "<!doctype html><html data-frontend='desktop'><body class='body--windows'></body></html>";
        document.body.append(frame);
        await loaded;
        const doc = frame.contentDocument;
        const win = frame.contentWindow;
        const style = doc.createElement("style");
        style.textContent = css;
        doc.head.append(style);
        doc.body.innerHTML = dialogHTML;
        const view = doc.querySelector(".card__v2-image-viewport");
        const options = doc.querySelector<HTMLDetailsElement>(".card__v2-image-options");
        const snapshot = () => {
            const rect = view.getBoundingClientRect();
            return [rect.left, rect.top, rect.width, rect.height];
        };
        const before = snapshot();
        options.open = true;
        const summary = win.getComputedStyle(options.querySelector("summary"));
        const singleArrow = summary.listStyleType === "none" && summary.display === "flex";
        const group = options.querySelector<HTMLSelectElement>('[data-type="imageGroup"]');
        const newGroup = group.value === "" && group.selectedOptions[0].textContent === "New";
        const groupAligned = group.getBoundingClientRect().left ===
            options.querySelector('[data-type="pauseAllImageGroups"]').getBoundingClientRect().left;
        doc.querySelector('[data-type="imageMaskLabelField"]').classList.remove("fn__none");
        doc.querySelector('[data-type="imageStepOrder"]').classList.remove("fn__none");
        const after = snapshot();
        const imagePositionStable = after.every((value, index) => value === before[index]) && before[3] > 100;
        const layout = !imagePositionStable ? [
            ".b3-dialog__container", ".b3-dialog__body", ".card__v2-advanced", '[data-type="imageEditor"]',
            ".card__v2-image-tools", ".card__v2-image-viewport", ".card__v2-image-zoom",
        ].map(selector => {
            const props = win.getComputedStyle(doc.querySelector(selector));
            return [selector, props.height, props.display, props.gridTemplateRows, props.flex];
        }) : undefined;
        const docked = options.getBoundingClientRect().left >= view.getBoundingClientRect().right;
        const toolbar = doc.querySelector(".card__v2-image-tools");
        const drawing = [...toolbar.querySelectorAll('[data-image-tool="rectangle"], [data-image-tool="ellipse"], [data-image-tool="polygon"], [data-type="imageDrawingTools"]')]
            .filter(button => win.getComputedStyle(button).display !== "none");
        const drawingTools = drawing.map((button: HTMLElement) => button.dataset.imageTool || button.dataset.type);
        const toolRects = drawing.map(button => button.getBoundingClientRect());
        const toolsAligned = toolRects.every((rect, index) => rect.top === toolRects[0].top &&
            (index === 0 || rect.left - toolRects[index - 1].right >= 4));
        const dialog = doc.querySelector(".card__v2-advanced-dialog");
        const optionBounds = options.getBoundingClientRect();
        const backgroundInset = optionBounds.left >= dialog.getBoundingClientRect().left + 8 &&
            optionBounds.right <= dialog.getBoundingClientRect().right - 8;
        const selectionTools = doc.querySelector<HTMLElement>(".card__v2-image-selection-tools");
        selectionTools.classList.remove("fn__none");
        selectionTools.style.setProperty("--card-image-tools-width", `${view.clientWidth - 8}px`);
        const pause = selectionTools.querySelector<HTMLButtonElement>('[data-type="pauseImageGroups"]');
        pause.classList.remove("fn__none");
        const floatingButtons = [...selectionTools.querySelectorAll("button")].filter(button => !button.classList.contains("fn__none"));
        const floatingFits = selectionTools.offsetWidth <= view.clientWidth - 8;
        const floatingRows = new Set(floatingButtons.map(button => button.offsetTop)).size;
        const bareToolbar = win.getComputedStyle(selectionTools).backgroundColor === "rgba(0, 0, 0, 0)";
        const opaqueButtons = floatingButtons.every(button => win.getComputedStyle(button).backgroundColor !== "rgba(0, 0, 0, 0)");
        const pauseLabelAndTip = [pause.textContent, pause.title];
        dialog.setAttribute("data-image-expanded", "");
        const inAppFullWidth = Math.abs(dialog.getBoundingClientRect().width - width) < 1;

        doc.body.innerHTML = '<div class="protyle-breadcrumb"><div class="protyle-breadcrumb__bar fn__none"></div>' +
            '<span class="protyle-breadcrumb__space"></span><div class="protyle-breadcrumb__actions">•••</div></div>' +
            '<div class="fullscreen"><div class="card__v2-session-header"></div></div>';
        const actions = doc.querySelector(".protyle-breadcrumb__actions");
        const rightAligned = actions.getBoundingClientRect().left > width / 2;
        const header = doc.querySelector(".card__v2-session-header");
        const windowsInset = parseFloat(win.getComputedStyle(header).paddingRight);
        doc.body.classList.add("body--window");
        const detachedInset = parseFloat(win.getComputedStyle(header).paddingRight);
        doc.body.className = "body--mac body--toolbar-hide";
        doc.body.style.setProperty("--b3-toolbar-left-mac", "72px");
        const macInset = parseFloat(win.getComputedStyle(header).paddingLeft);
        frame.remove();
        return {singleArrow, newGroup, groupAligned, imagePositionStable, docked, inAppFullWidth, rightAligned, windowsInset, detachedInset, macInset, drawingTools, toolsAligned,
            backgroundInset, floatingFits, floatingWraps: floatingRows > 1, bareToolbar, opaqueButtons, pauseLabelAndTip,
            ...(!imagePositionStable ? {before, after, layout} : {})};
    };
    return [await render(1100), await render(390)];
};

test("image editor keeps the canvas stationary and fullscreen toolbars reserve window controls", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const imageEditorHTML = source.slice(source.indexOf("const imageEditorHTML ="), source.indexOf("const choiceEditorHTML ="));
    const english = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const dialogHTML = new Function("window", "imageSource", "escapeAttr", "flashcardV2DisclosureIcon", imageEditorHTML +
        "return imageEditorHTML;")({innerWidth: 0, siyuan: {languages: english}},
        {assetID: "assets/test.png"}, (text: string) => text, "");
    const css = ["component/_dialog.scss", "component/_button.scss", "util/_reset.scss", "main/_main.scss",
        "protyle/_protyle.scss", "business/_block.scss", "business/_card.scss"]
        .map(file => compile("src/assets/scss/" + file, {quietDeps: true}).css).join("\n") + "\n.fn__none {display:none !important}";
    const fixture = '<div class="b3-dialog b3-dialog--open"><div class="b3-dialog__container card__v2-advanced-dialog" data-image-mode ' +
        'style="width:var(--card-image-dialog-width);height:var(--card-image-dialog-height)">' +
        '<div class="b3-dialog__body"><div class="b3-dialog__content card__v2-advanced">' +
        dialogHTML.replace("fn__none card__v2-advanced-section", "card__v2-advanced-section") + "</div></div></div></div>";
    const result = await runInAuthoringBrowser("(" + imageEditorLayoutCase.toString() + ")(" +
        JSON.stringify(css) + "," + JSON.stringify(fixture) + ");");
    assert.deepEqual(result, [true, false].map(docked => ({singleArrow: true, newGroup: true, groupAligned: true, imagePositionStable: true, docked, inAppFullWidth: true,
        rightAligned: true, windowsInset: 136.5, detachedInset: 168, macInset: 72, toolsAligned: true, backgroundInset: true,
        floatingFits: true, floatingWraps: !docked, bareToolbar: true, opaqueButtons: true,
        pauseLabelAndTip: ["Suspend", "Suspend until manually resumed"],
        drawingTools: docked ? ["rectangle", "ellipse", "polygon"] : ["imageDrawingTools"]})));
});

const imageAuthoringAuxiliaryCase = async (searchSource: string, outlineSource: string, keySource: string, css: string) => {
    let dialog: HTMLElement;
    const searchModule = {};
    const outlineModule = {};
    const keyModule = {};
    new Function("exports", keySource)(keyModule);
    const style = document.createElement("style");
    style.textContent = css + "\n:root{--b3-list-hover:rgb(20,30,40)}";
    document.head.append(style);
    const selected: string[] = [];
    let closedPreviews = 0;
    const replies: Record<string, (value: {code: number, data: {blocks: object[]}}) => void> = {};
    const requests: [string, object][] = [];
    const dependencies: Record<string, unknown> = {
        "../dialog": {Dialog: class {
            element = document.createElement("div");
            constructor(private options: {content: string, destroyCallback: () => void, width: string, containerClassName: string}) {
                this.element.innerHTML = `<div class="b3-dialog b3-dialog--open"><div class="b3-dialog__container ${options.containerClassName}" style="width:${options.width}">
                    <div class="b3-dialog__header">Link</div><div class="b3-dialog__body">${options.content}</div></div></div>`;
                dialog = this.element;
                document.body.append(dialog);
            }
            destroy() {
                this.element.remove();
                this.options.destroyCallback();
            }
        }},
        "../block/panelOwnership": {destroyDialogBlockPanels: () => { closedPreviews++; }},
        "../editor/getIcon": {getIconByType: (type: string) => type === "NodeParagraph" ? "iconParagraph" : "iconFile"},
        "../util/genID": {genUUID: () => "test"},
        "../util/upDownHint": keyModule,
        "../util/fetch": {fetchSyncPost: async (url: string, request: {id?: string, query?: string}) => {
            requests.push([url, request]);
            switch (url) {
                case "/api/search/fullTextSearchBlock":
                    return new Promise(resolve => { replies[request.query] = resolve; });
                case "/api/block/getBlockInfo":
                    return {code: 0, data: {rootID: "page", box: request.id === "encrypted" ? "encrypted" : "plain", rootTitle: "Current document"}};
                case "/api/filetree/getFullHPathByID":
                    return {code: 0, data: "/Notebook/<Page>"};
                case "/api/filetree/getDoc":
                    return {code: 0, data: {content: '<div data-type="NodeParagraph" data-node-id="block"><div contenteditable="true">Current block</div></div>'}};
                case "/api/block/getBlockDOM":
                    return {code: 0, data: {dom: '<div contenteditable="true">Saved <b>explanation</b></div>'}};
            }
        }},
        "../util/escape": {escapeAttr: (value: string) => value, escapeHtml: (value: string) => {
            const text = document.createElement("span");
            text.textContent = value;
            return text.innerHTML;
        }},
        "../util/pathName": {isEncryptedBox: (id: string) => id === "encrypted"},
    };
    Object.assign(window, {siyuan: {languages: {search: "Search", emptyContent: "Empty"}},
        DOMPurify: {sanitize: (input: string) => input}});
    const run = (source: string, exports: object) => new Function("exports", "require", source)(exports,
        (path: string) => dependencies[path]);
    run(searchSource, searchModule);
    run(outlineSource, outlineModule);
    const {openFlashcardBlockSearch, readFlashcardImageExplanationSummary} = searchModule as typeof import("./flashcardV2ImageControls");
    openFlashcardBlockSearch("image-source", (id, summary) => selected.push(id, summary));
    const input = dialog.querySelector("input");
    await new Promise(resolve => setTimeout(resolve, 0));
    const currentCandidates = [...dialog.querySelectorAll("button")].map(button => button.querySelector(".b3-list-item__text").textContent);
    const query = async (value: string) => {
        input.value = value;
        input.dispatchEvent(new Event("input"));
        await new Promise(resolve => setTimeout(resolve, 200));
    };
    await query("first");
    await query("last");
    replies.last({code: 0, data: {blocks: [
        {id: "encrypted", box: "encrypted", content: "private"},
        null,
        ...Array.from({length: 25}, (_, index) => ({id: `other-${index}`, box: "plain", content: "long".repeat(300),
            hPath: "/long".repeat(300), type: "NodeParagraph"})),
        {id: "public", box: "plain", content: "Pick <mark>this</mark>", hPath: "/News &amp; Notes/<mark>Page</mark>", type: "NodeParagraph"},
    ]}});
    replies.first({code: 0, data: {blocks: [{id: "stale", box: "plain", content: "stale"}]}});
    await new Promise(resolve => setTimeout(resolve, 0));
    const buttons = dialog.querySelectorAll("button");
    const result = buttons[buttons.length - 1];
    const icon = result.querySelector(".popover__block");
    const preview = [icon.getAttribute("data-id"), icon.getAttribute("data-popover-readonly"), icon.firstElementChild.getAttribute("xlink:href")];
    const highlight = dialog.querySelector("mark")?.textContent;
    const resultPath = result.querySelector(".b3-list-item__meta").textContent;
    const pathHighlight = result.querySelector(".b3-list-item__meta mark").textContent;
    const statusHidden = getComputedStyle(dialog.querySelector("[role=status]")).display === "none";
    const container = dialog.querySelector<HTMLElement>(".b3-dialog__container");
    const body = dialog.querySelector(".b3-dialog__body");
    const content = dialog.querySelector(".b3-dialog__content");
    const list = dialog.querySelector("[role=listbox]");
    const layoutFits = () => [body, content, list].every(node => node.scrollWidth === node.clientWidth) &&
        body.scrollHeight === body.clientHeight && content.scrollHeight === content.clientHeight && list.scrollHeight > list.clientHeight;
    const roomierDesktop = container.clientWidth > 520 && layoutFits();
    container.style.width = "300px";
    const narrowFits = layoutFits();
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}));
    const nextHighlighted = input.getAttribute("aria-activedescendant") === buttons[1].id;
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true}));
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true}));
    const focusedResult = document.activeElement === input && input.getAttribute("aria-activedescendant") === result.id &&
        result.getAttribute("aria-selected") === "true" && result.classList.contains("b3-list-item--focus") &&
        getComputedStyle(result).backgroundColor === "rgb(20, 30, 40)" && list.scrollTop > 0;
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    const summaries = await Promise.all([readFlashcardImageExplanationSummary("public"),
        readFlashcardImageExplanationSummary("page"), readFlashcardImageExplanationSummary("encrypted")]);
    const searches = requests.filter(([route]) => route === "/api/search/fullTextSearchBlock").map(([, request]) => request);
    const directReads = requests.filter(([route]) => route === "/api/block/getBlockDOM").map(([, request]) => request);

    const root = document.createElement("div");
    root.className = "protyle";
    root.innerHTML = '<div class="protyle-content"><div class="protyle-wysiwyg">' +
        '<img data-src="assets/image.png" width="120" height="80"></div></div>';
    document.body.append(root);
    const image = root.querySelector("img");
    const controller = new AbortController();
    (outlineModule as typeof import("./flashcardV2ImageOutline")).showFlashcardImageOutline(image,
        [{type: "rectangle", x: .25, y: .25, width: .5, height: .5}], controller.signal);
    const outline = document.querySelector<HTMLCanvasElement>(".card__v2-image-outline");
    const pixels = outline?.getContext("2d").getImageData(0, 0, outline.width, outline.height).data;
    const drewOutline = pixels?.some((value, index) => index % 4 === 3 && value > 0) ?? false;
    const keptOutOfEditableDOM = !root.contains(outline);
    controller.abort();
    return {count: buttons.length, currentCandidates, highlight, resultPath, pathHighlight, focusedResult, selected, summaries, searches, directReads, drewOutline, keptOutOfEditableDOM,
        preview, closedPreviews, statusHidden, roomierDesktop, narrowFits, nextHighlighted, placeholder: input.placeholder,
        cleared: !document.querySelector(".card__v2-image-outline")};
};

test("image explanations search by keyword and read summaries by ID while excluding encrypted results", async () => {
    const css = ["component/_dialog.scss", "component/_list.scss", "util/_reset.scss", "business/_card.scss"]
        .map(file => compile("src/assets/scss/" + file, {quietDeps: true}).css).join("\n");
    const keySource = transpileModule(readFileSync("src/util/upDownHint.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const result = await runInAuthoringBrowser("(" + imageAuthoringAuxiliaryCase.toString() + ")(" +
        JSON.stringify(authoringSource("flashcardV2ImageControls.ts")) + "," +
        JSON.stringify(authoringSource("flashcardV2ImageOutline.ts")) + "," + JSON.stringify(keySource) + "," + JSON.stringify(css) + ");");
    assert.deepEqual(result, {count: 26, currentCandidates: ["/Notebook/<Page>", "Current block"], highlight: "this",
        resultPath: "/News & Notes/Page", pathHighlight: "Page", focusedResult: true,
        preview: ["public", "true", "#iconParagraph"], closedPreviews: 3, statusHidden: true,
        roomierDesktop: true, narrowFits: true, nextHighlighted: true, placeholder: "Search",
        selected: ["public", "Pick this"], summaries: ["Saved explanation", "Current document", null],
        searches: ["first", "last"].map(query => ({query, method: 0, groupBy: 0, pageSize: 32})),
        directReads: [{id: "public", notebook: "plain"}], drewOutline: true,
        keptOutOfEditableDOM: true, cleared: true});
});

const replacementCase = async (source: string) => {
    const exports = {};
    const previous = '<div data-node-id="block"><div contenteditable="true">Text<span class="img"><img data-src="assets/old.png" src="assets/old.png" alt="Label"></span><img data-src="assets/another.png"></div></div>';
    const initial = {revisionID: "initial", payload: {generationConfig: {assetID: "assets/old.png"}}};
    const applied = {revisionID: "updated", parentRevisionIDs: ["initial"], updatedAt: 123,
        payload: {generationConfig: {assetID: "assets/new.png"}}};
    const request = {sourceID: "source", expectedRevisionID: "initial", updatedAt: 123, operationID: "operation"};
    let dom = previous;
    let revision = initial;
    let fail: "source" | "lost" | undefined;
    let readonly = false;
    let writes: string[] = [];
    const manages: {action: string, cardIDs: string[]}[] = [];
    const deps: Record<string, unknown> = {
        "../constants": {Constants: {CUSTOM_SY_READONLY: "readonly"}},
        "../util/pathName": {isEncryptedBox: () => false},
        "../util/genID": {genUUID: () => "new-operation"},
        "../util/fetch": {fetchSyncPost: async (url: string, data: {data?: string, action?: string, cardIDs?: string[]}) => {
            switch (url) {
                case "/api/flashcard/getEntity": return {code: 0, data: {found: true, revision}};
                case "/api/block/getBlockInfo": return {code: 0, data: {rootID: "root", box: "box"}};
                case "/api/attr/getBlockAttrs": return {code: 0, data: {readonly: String(readonly)}};
                case "/api/block/getBlockDOM": return {code: 0, data: {dom}};
                case "/api/block/updateBlock":
                    dom = data.data;
                    writes.push(dom.includes("assets/new.png") ? "new" : "old");
                    return {code: 0};
                case "/api/flashcard/updateAdvancedSource": {
                    if (fail === "source") { return {code: -1}; }
                    revision = applied;
                    if (fail === "lost") { fail = undefined; throw Error("response lost"); }
                    return {code: 0, data: {sourceRevision: revision}};
                }
                case "/api/flashcard/queryCards": return {code: 0, data: {cards: [
                    {card: {id: "card1", variantKey: "group:one", generationStatus: "active"}, reviewState: {suspended: false}},
                    {card: {id: "card2", variantKey: "group:two", generationStatus: "active"}, reviewState: {suspended: true}},
                ]}};
                case "/api/flashcard/manageCards":
                    manages.push({action: data.action, cardIDs: data.cardIDs});
                    return {code: 0};
            }
        }},
    };
    Object.assign(window, {siyuan: {config: {editor: {readOnly: false}}}});
    new Function("exports", "require", source)(exports, (path: string) => deps[path]);
    const {replaceFlashcardImageDOM, saveFlashcardImageSource, saveFlashcardImageGroupSuspensions} = exports as typeof import("./flashcardV2ImageEdit");
    const updated = replaceFlashcardImageDOM(previous, "block", "assets/old.png", "assets/new.png");
    const duplicate = previous.replace("assets/another.png", "assets/old.png");
    const swap = (allowed = true) => saveFlashcardImageSource(request, {blockID: "block", from: "assets/old.png", to: "assets/new.png",
        checkSource: async () => allowed});
    readonly = true;
    const readonlyBlocked = !await swap() && writes.length === 0;
    readonly = false;
    const sharedBlocked = !await swap(false) && writes.length === 0;
    fail = "source";
    const rolledBack = !await swap() && writes.join(",") === "new,old" && dom === previous;
    writes = [];
    fail = "lost";
    const recovered = (await swap())?.sourceRevision.revisionID === "updated" && writes.join(",") === "new";
    const pausedAndResumed = await saveFlashcardImageGroupSuspensions("source", new Map([["one", true], ["two", false]]));
    return {readonlyBlocked, sharedBlocked, rolledBack, recovered, pausedAndResumed, manages,
        preserved: updated.includes('alt="Label"') && updated.includes("assets/another.png") && updated.includes("Text"),
        duplicateBlocked: !replaceFlashcardImageDOM(duplicate, "block", "assets/old.png", "assets/new.png")};
};

test("image replacement checks the target and source revision and recovers or rolls back failed saves", async () => {
    const result = await runInAuthoringBrowser("(" + replacementCase.toString() + ")(" +
        JSON.stringify(authoringSource("flashcardV2ImageEdit.ts")) + ");");
    assert.deepEqual(result, {readonlyBlocked: true, sharedBlocked: true, rolledBack: true, recovered: true,
        pausedAndResumed: true, preserved: true, duplicateBlocked: true,
        manages: [{action: "suspend", cardIDs: ["card1"]}, {action: "resume", cardIDs: ["card2"]}]});
});
