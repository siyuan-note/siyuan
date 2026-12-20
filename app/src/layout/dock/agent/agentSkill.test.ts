import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, isExpressionStatement, isFunctionDeclaration, isMethodDeclaration, isObjectLiteralExpression, isReturnStatement, isVariableStatement, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const browserCases = async (source: string) => {
    const check: typeof assert = require("node:assert/strict");
    window.siyuan = {languages: {emptyContent: "Empty", agentQuoteInsertFailed: "Could not insert into the composer"},
        zIndex: 1} as unknown as typeof window.siyuan;
    const requests: Array<(response: {data: Array<{name: string; description: string}>}) => void> = [];
    const insertItems: IHintData[] = [{id: "bold", value: "strong", html: "Bold"}];
    let inserted = "";
    let marked = "";
    let slashEnabled = false;
    const deletions: {before: string; after: string}[] = [];
    const messages: string[] = [];
    const dependencies = {
        hintSlash: () => insertItems,
        getConfiguredEntryVisibility: (entry: string, stopAt?: string) => entry === stopAt || slashEnabled,
        SLASH_MENU_ROOT_PATH: "editor.slash.menu",
        getFrequentSlashItems: (): IHintData[] => [],
        getSlashEntryKey: (item: IHintData) => item.id || "",
        escapeAttr: (text: string) => {
            const element = document.createElement("div");
            element.textContent = text;
            return element.innerHTML.replaceAll('"', "&quot;");
        },
        fetchPost: (_url: string, _data: unknown, callback: typeof requests[number]) => requests.push(callback),
        escapeHtml: (text: string) => {
            const element = document.createElement("div");
            element.textContent = text;
            return element.innerHTML;
        },
        Constants: {BLOCK_HINT_KEYS: ["((", "[["], INLINE_TYPE: ["strong"], ZWSP: "\u200b"},
        isInAndroid: () => false, hideElements: () => {}, getUndoFocusContext: (): undefined => undefined,
        focusByRange: (range: Range) => {
            getSelection().removeAllRanges();
            getSelection().addRange(range);
        },
        updateTransaction: (_protyle: IProtyle, block: Element, before: string) => {
            deletions.push({before, after: block.outerHTML});
        },
        isProtyleListItemFragment: () => false,
        hasClosestBlock: (node: Node) => (node instanceof Element ? node : node.parentElement).closest("[data-node-id]"),
        insertHTML: (html: string) => { inserted = html; },
        showMessage: (message: string) => { messages.push(message); },
    };
    const api = new Function(...Object.keys(dependencies), source +
        "\nreturn {hintSkill, mountLiteSlashMenu, normalizeAgentTokens, expandAgentTokenSelection, deleteAgentToken, " +
        "AGENT_SKILL_SELECTOR, AGENT_QUOTE_SELECTOR, createAgentQuote, readAgentQuote, projectAgentQuotes, quotePreview, rangeMarkdown, " +
        "Hint, QuoteTarget, isBuiltinSlashHint, bindComposerInput, applyPhrase, insertQuote, insertMentions};")(...Object.values(dependencies));
    const element = document.createElement("div");
    element.className = "protyle-hint fn__none";
    document.body.appendChild(element);
    const panel = document.createElement("div");
    panel.id = "keyboardToolbar";
    document.body.appendChild(panel);
    const hint = {
        element, source: "hint", enableExtend: true, enableSlash: true, splitChar: "/",
        consumeRefBracketClose: api.Hint.prototype.consumeRefBracketClose,
        // 用例只覆盖命令填充，表格单元格接管由 fillCommand 用例覆盖
        openNewTableCell: () => {},
        genHTML: (items: IHintData[], _protyle?: IProtyle, reset = false) => {
            if (reset && items.length === 0) {
                element.classList.add("fn__none");
                return;
            }
            element.innerHTML = api.Hint.prototype.getHTMLByData.call(hint, items);
            element.classList.remove("fn__none");
        },
        genLoading: () => {
            element.textContent = "Loading";
            element.classList.remove("fn__none");
        },
    };
    const editor = document.createElement("div");
    editor.innerHTML = '<div data-node-id="paragraph" data-type="NodeParagraph"><div contenteditable="true">text</div></div>';
    document.body.appendChild(editor);
    const range = document.createRange();
    range.selectNodeContents(editor.querySelector("[contenteditable]"));
    const protyle = {lite: true, hint, wysiwyg: {element: editor},
        toolbar: {range, setInlineMark: (_p: IProtyle, value: string) => { marked = value; }},
        options: {hint: {extend: [{key: "/", hint: api.hintSkill}]}}} as unknown as IProtyle;
    const skills = {data: [{name: "test111", description: "test skill"}]};
    let unmount = api.mountLiteSlashMenu(protyle, panel);
    check.ok(panel.querySelector('[data-id="bold"]'), "insert commands are usable before skills arrive");
    requests.shift()(skills);
    check.equal(panel.querySelectorAll(".keyboard__slash-item").length, 2);
    check.ok(panel.querySelector('[data-id="bold"]'), "skills do not replace insert commands");
    check.equal(panel.querySelector(".keyboard__slash-item").getAttribute("data-id"), "bold");
    const skillValue = decodeURIComponent(panel.querySelector<HTMLElement>('[data-id=""][data-value]').dataset.value);
    check.match(skillValue, /contenteditable="false"/);
    check.equal(api.isBuiltinSlashHint(api.hintSkill, skillValue, protyle), false);
    check.equal(api.isBuiltinSlashHint(api.hintSkill, "strong", protyle), true);
    unmount();
    // 面板先卸载，候选填充随后发生，命令来源仍须保留。
    api.Hint.prototype.fill.call(hint, "strong", protyle, false);
    check.equal(marked, "strong");
    check.equal(inserted, "");
    api.Hint.prototype.fill.call(hint, skillValue, protyle, false);
    check.equal(inserted, skillValue);
    unmount = api.mountLiteSlashMenu(protyle, panel);
    requests.shift()({data: []});
    check.equal(panel.querySelectorAll(".keyboard__slash-item").length, 1);
    unmount();
    unmount = api.mountLiteSlashMenu(protyle, panel);
    unmount();
    requests.shift()(skills);
    check.equal(element.classList.contains("fn__none"), true);
    hint.enableExtend = true;
    api.hintSkill("", protyle);
    check.equal(requests.length, 0, "disabled typed skills do not request candidates");
    check.equal(element.classList.contains("fn__none"), true);
    slashEnabled = true;
    api.hintSkill("", protyle);
    requests.shift()(skills);
    check.equal(element.querySelectorAll(".b3-list-item").length, 1);
    check.equal(element.textContent.includes("Bold"), false, "typed slash remains a skill query");
    check.equal(api.isBuiltinSlashHint(api.hintSkill, "strong", protyle), false);
    api.hintSkill("", protyle);
    slashEnabled = false;
    requests.shift()(skills);
    check.equal(element.classList.contains("fn__none"), true, "disabling typed skills hides a late response");

    const lute = Lute.New();
    lute.SetTextMark(true);
    lute.SetHTMLTag2TextMark(true);
    lute.SetKramdownIAL(true);
    lute.SetProtyleWYSIWYG(true);
    const prepare = (content = skillValue) => {
        editor.innerHTML = lute.SpinBlockDOM('<div data-node-id="20260921000000-skill01" data-type="NodeParagraph">' +
            '<div contenteditable="true">before ' + content + " after</div></div>");
        api.normalizeAgentTokens(editor);
        const skill = editor.querySelector<HTMLElement>(api.AGENT_SKILL_SELECTOR);
        check.ok(skill, "Lute retains skill identity: " + editor.innerHTML);
        check.equal(skill.contentEditable, "false");
        editor.querySelector<HTMLElement>('[contenteditable="true"]').focus();
        return skill;
    };
    const select = (start: Node, offset: number, end = start, endOffset = offset) => {
        const selection = getSelection();
        const selected = document.createRange();
        selected.setStart(start, offset);
        selected.setEnd(end, endOffset);
        selection.removeAllRanges();
        selection.addRange(selected);
        return selected;
    };
    for (const command of ["delete", "forwardDelete"]) {
        const skill = prepare();
        const index = Array.from(skill.parentNode.childNodes).indexOf(skill);
        select(skill.parentNode, command === "delete" ? index + 1 : index);
        document.execCommand(command);
        check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null, command + " removes the whole skill");
        check.ok(editor.textContent.includes("before"));
        check.ok(editor.textContent.includes("after"));
        document.execCommand("undo");
        api.normalizeAgentTokens(editor);
        check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR)?.textContent, "test111");
        document.execCommand("redo");
        check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null);
    }
    let skill = prepare(skillValue.replace(' contenteditable="false"', ""));
    const partial = select(skill.firstChild, 2, skill.firstChild, 5);
    api.expandAgentTokenSelection(partial);
    check.equal(partial.toString(), "test111");
    document.execCommand("insertText", false, "replacement");
    check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null);
    check.ok(editor.textContent.includes("replacement"));
    skill = prepare();
    api.expandAgentTokenSelection(select(skill.firstChild, 2));
    document.execCommand("insertText", false, "suffix");
    check.equal(skill.textContent, "test111");
    check.ok(editor.textContent.includes("test111suffix"));

    const deleteSkill = (inputType = "deleteContentBackward", isComposing = false) => {
        const event = new InputEvent("beforeinput", {inputType, isComposing, cancelable: true});
        const handled = api.deleteAgentToken(protyle, event);
        check.equal(event.defaultPrevented, handled);
        return handled;
    };
    for (const forward of [false, true]) {
        for (const position of ["element", "text", "placeholder", "inside"]) {
            skill = prepare();
            const parent = skill.parentNode;
            const index = Array.from(parent.childNodes).indexOf(skill);
            if (position === "inside") {
                select(skill.firstChild, 3);
            } else if (position === "element") {
                select(parent, index + (forward ? 0 : 1));
            } else {
                const text = document.createTextNode(position === "placeholder" ? "\u200b\ufeff" : "");
                parent.insertBefore(text, forward ? skill : skill.nextSibling);
                select(text, forward ? 0 : text.length);
            }
            check.equal(deleteSkill(forward ? "deleteContentForward" : "deleteContentBackward"), true, position);
            check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null);
            check.ok(editor.textContent.includes("before") && editor.textContent.includes("after"));
            check.ok(editor.contains(getSelection().anchorNode));
            const operation = deletions.at(-1);
            editor.innerHTML = operation.before;
            api.normalizeAgentTokens(editor);
            check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR).textContent, "test111", "undo snapshot preserves skill");
            editor.innerHTML = operation.after;
            check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null, "redo snapshot removes skill");
        }
    }
    skill = prepare();
    select(skill.firstChild, 2, skill.firstChild, 4);
    check.equal(deleteSkill(), true, "partial touch selections delete the whole skill");
    check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null);
    skill = prepare();
    select(skill.nextSibling, 1);
    check.equal(deleteSkill(), false, "ordinary space is deleted before the skill");
    select(skill.parentNode, Array.from(skill.parentNode.childNodes).indexOf(skill) + 1);
    check.equal(deleteSkill("deleteContentBackward", true), false, "composition remains native");
    check.equal(deleteSkill("insertText"), false, "typing remains native");
    protyle.disabled = true;
    check.equal(deleteSkill(), false, "disabled composers cannot delete skills");
    protyle.disabled = false;
    getSelection().removeAllRanges();
    check.equal(deleteSkill(), false, "missing selection remains with the editor recovery handler");
    api.bindComposerInput(protyle);
    for (const input of ["soft", "hardware", "recovered"]) {
        skill = prepare();
        select(skill.parentNode, Array.from(skill.parentNode.childNodes).indexOf(skill) + 1);
        const event = input === "soft" ? new InputEvent("beforeinput", {
            bubbles: true, cancelable: true, inputType: "deleteContentBackward",
        }) : new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Backspace"});
        editor.dispatchEvent(event);
        check.equal(event.defaultPrevented, true);
        check.equal(editor.querySelector(api.AGENT_SKILL_SELECTOR), null);
        if (input !== "hardware") {
            // 模拟 Android 在 Unidentified 的 keyup 中清空选区，及编辑器恢复后派发 Backspace 的路径。
            getSelection().removeAllRanges();
            editor.dispatchEvent(new KeyboardEvent("keyup", {key: "Unidentified", bubbles: true}));
            check.equal(getSelection().rangeCount, 1);
            check.ok(editor.contains(getSelection().anchorNode));
        }
    }
    const note = document.createElement("div");
    note.innerHTML = '<span data-type="s text" style="color:red">old</span> <span data-type="text" style="background-color:green">new</span>';
    const noteRange = document.createRange();
    noteRange.selectNodeContents(note);
    const markdown = api.rangeMarkdown(lute, noteRange, note);
    check.match(markdown, /~~old~~/);
    check.match(markdown, /background-color:\s*green[^>]*>new<\/span>/);
    const message = document.createElement("div");
    message.innerHTML = "<del>older</del> <ins>newer</ins>";
    const messageRange = document.createRange();
    messageRange.setStart(message.firstElementChild.firstChild, 1);
    messageRange.setEnd(message.lastElementChild.firstChild, 3);
    const excerpt = api.rangeMarkdown(lute, messageRange, message);
    check.equal(excerpt, "<del>lder</del> <ins>new</ins>");

    const quotes = [
        {source: {kind: "selection", id: "note", endID: "note", start: 2, end: 9}, text: "old new", markdown},
        {source: {kind: "assistant", sessionID: "chat", id: "reply", whole: true}, text: "Line one\nLine two"},
        {source: {kind: "user", sessionID: "chat", id: "prompt", whole: false}, text: "lder new", markdown: excerpt},
        {source: {kind: "user", sessionID: "chat", id: "plain", whole: false}, text: "a<&b"},
    ];
    editor.innerHTML = lute.SpinBlockDOM('<div data-node-id="20260921000000-abcdefg" data-type="NodeParagraph">' +
        '<div contenteditable="true">' + quotes.map(q => api.createAgentQuote(q)).join(" vs ") + "</div></div>");
    api.normalizeAgentTokens(editor);
    const marks = Array.from(editor.querySelectorAll<HTMLElement>(api.AGENT_QUOTE_SELECTOR));
    check.deepEqual(marks.map(mark => api.readAgentQuote(mark)), quotes);
    check.ok(marks.every(mark => mark.contentEditable === "false"));
    const clone = editor.cloneNode(true) as HTMLElement;
    const refs: import("../../../types/api").AIReference[] = [];
    api.projectAgentQuotes(clone, refs);
    const sent = lute.BlockDOM2StdMd(clone.innerHTML).replaceAll("\u200b", "").trim();
    check.equal(refs.length, 2);
    check.equal(refs[0].id, "note");
    check.deepEqual(JSON.parse(refs[0].title), {startOffset: 2, endBlockID: "note", endOffset: 9, excerpt: "old new"});
    check.equal(refs[1].messageID, "reply");
    check.equal(api.quotePreview(sent, refs), "“" + markdown + "” vs “Line one\nLine two” vs “" + excerpt + "” vs “a<&b”");
    const snippet = "    if (a < b && ok) {\n\trun(`code`);\n\n    }";
    const code = document.createElement("div");
    code.innerHTML = lute.SpinBlockDOM('<div data-node-id="20260921000000-abcdefg" data-type="NodeParagraph">' +
        '<div contenteditable="true">' + api.createAgentQuote({text: snippet, source: {
            kind: "selection", id: "code", endID: "code", start: 7, end: 7 + snippet.length,
        }}) + "</div></div>");
    check.equal(api.readAgentQuote(code.querySelector(api.AGENT_QUOTE_SELECTOR)).text, snippet);
    api.projectAgentQuotes(code, []);
    check.equal(lute.BlockDOM2StdMd(code.innerHTML).replaceAll("\u200b", "").trim(), "“" + snippet + "”");
    const spanning = document.createElement("div");
    spanning.innerHTML = api.createAgentQuote({text: "across cells", source: {
        kind: "selection", id: "first", endID: "last", start: 2, end: 4, startCell: 1, endCell: 3,
    }});
    const spanRefs: typeof refs = [];
    api.projectAgentQuotes(spanning, spanRefs);
    check.equal(spanRefs[0].id, "first");
    check.deepEqual(JSON.parse(spanRefs[0].title),
        {startOffset: 2, endBlockID: "last", endOffset: 4, startCell: 1, endCell: 3, excerpt: "across cells"});
    select(marks[1].firstChild, 2);
    check.equal(deleteSkill(), true);
    check.equal(editor.querySelectorAll(api.AGENT_QUOTE_SELECTOR).length, quotes.length - 1);
    editor.innerHTML = deletions.at(-1).before;
    api.normalizeAgentTokens(editor);
    check.deepEqual(Array.from(editor.querySelectorAll(api.AGENT_QUOTE_SELECTOR)).map(api.readAgentQuote), quotes);
    const original = editor.innerHTML;
    api.applyPhrase({setBlockHTML: (html: string) => { editor.innerHTML = html; }}, {lute}, () => original,
        "First {{input}} then {{input}}");
    check.deepEqual(Array.from(editor.querySelectorAll(api.AGENT_QUOTE_SELECTOR)).map(api.readAgentQuote), [...quotes, ...quotes]);
    const ids = Array.from(editor.querySelectorAll<HTMLElement>("[data-node-id]")).map(block => block.dataset.nodeId);
    check.equal(new Set(ids).size, ids.length, "repeated placeholders keep editor block IDs unique");

    const draft = document.createElement("div");
    draft.innerHTML = '<div data-node-id="paragraph"><div contenteditable="true">Draft</div></div>';
    draft.style.display = "none";
    document.body.appendChild(draft);
    const toolbar = {range: undefined as Range};
    const composer = {toolbar, wysiwyg: {element: draft}};
    const starter = draft.querySelector("[contenteditable]").firstChild;
    select(editor.querySelector(api.AGENT_QUOTE_SELECTOR).nextSibling, 0);
    const sourceAnchor = getSelection().anchorNode;
    const fragment = {focus: () => check.notEqual(draft.style.display, "none", "a hidden composer cannot take focus")};
    const instance = {insert: (html: string) => {
        if (!dependencies.hasClosestBlock(toolbar.range.startContainer)) return;
        toolbar.range.deleteContents();
        toolbar.range.insertNode(toolbar.range.createContextualFragment(html));
        dependencies.focusByRange(toolbar.range);
    }};
    check.equal(api.insertQuote(fragment, composer, instance, quotes[0], true), 1);
    check.equal(getSelection().anchorNode, sourceAnchor);
    check.equal(starter.textContent, "Draft");
    toolbar.range.selectNodeContents(draft.querySelector("[contenteditable]"));
    check.equal(api.insertQuote(fragment, composer, instance, quotes[1], true), 2);
    check.equal(getSelection().anchorNode, sourceAnchor);
    check.deepEqual(Array.from(draft.querySelectorAll(api.AGENT_QUOTE_SELECTOR)).map(api.readAgentQuote), quotes.slice(0, 2));

    draft.style.display = "";
    toolbar.range = undefined;
    check.equal(api.insertQuote(fragment, composer, instance, quotes[2], false), 3);
    check.ok(draft.contains(getSelection().anchorNode));
    check.deepEqual(Array.from(draft.querySelectorAll(api.AGENT_QUOTE_SELECTOR)).map(api.readAgentQuote), quotes.slice(0, 3));

    const staleRange = document.createRange();
    staleRange.setStart(draft, 0);
    staleRange.collapse(true);
    toolbar.range = staleRange;
    select(editor.querySelector(api.AGENT_QUOTE_SELECTOR).nextSibling, 0);
    const previousAnchor = getSelection().anchorNode;
    const chat = new api.QuoteTarget();
    chat.composer = {insertQuote: (quote: unknown, background: boolean) =>
        api.insertQuote(fragment, composer, instance, quote, background)};
    check.equal(await chat.insertQuote(quotes[3]), 4,
        "a saved caret at the editor root should fall back to the last editable block");
    check.notEqual(getSelection().anchorNode, previousAnchor);
    check.equal(api.readAgentQuote(draft.querySelectorAll(api.AGENT_QUOTE_SELECTOR)[3]).text, quotes[3].text);
    check.deepEqual(messages, []);
    const replacement = document.createRange();
    replacement.selectNode(draft.querySelectorAll(api.AGENT_QUOTE_SELECTOR)[3]);
    dependencies.focusByRange(replacement);
    check.equal(await chat.insertQuote(quotes[0]), 4, "replacing a quote keeps the count unchanged");
    check.equal(api.readAgentQuote(draft.querySelectorAll(api.AGENT_QUOTE_SELECTOR)[3]).text, quotes[0].text);
    chat.composer = {insertQuote: () => api.insertQuote(fragment, composer, {insert() {}}, quotes[3], false)};
    check.equal(await chat.insertQuote(quotes[3]), undefined, "existing quotes do not make a failed insertion succeed");
    check.deepEqual(messages, ["Could not insert into the composer"]);
    chat.composer = null;
    check.equal(await chat.insertQuote(quotes[3]), undefined);
    check.deepEqual(messages, ["Could not insert into the composer", "Could not insert into the composer"]);

    const first = {id: "20261126093000-abcdef0", label: "Block A"};
    const second = {id: "20261126093000-abcdef1", label: "<Block B>"};
    const resetDraft = () => {
        draft.innerHTML = '<div contenteditable="true">Before After</div>';
        return draft.firstElementChild;
    };
    const mentionFragment = {focus: (toEnd: boolean) => {
        check.equal(toEnd, true);
        const end = draft.lastElementChild.lastChild;
        select(end, end.textContent.length);
    }};
    const mentionInstance = {insert: (html: string, _isBlock: boolean, useSavedRange: boolean) => {
        const target = useSavedRange ? toolbar.range : getSelection().getRangeAt(0);
        check.ok(target.collapsed && draft.contains(target.startContainer));
        target.insertNode(target.createContextualFragment(html));
    }};
    let editable = resetDraft();
    toolbar.range = select(editable.firstChild, 2, editable.firstChild, 7).cloneRange();
    select(sourceAnchor, 0);
    api.insertMentions(mentionFragment, composer, mentionInstance, [first, second]);
    const links = Array.from(editable.querySelectorAll("[data-id]"));
    check.deepEqual(links.map(link => [link.getAttribute("data-id"), link.textContent]),
        [[first.id, first.label], [second.id, second.label]]);
    check.equal(links[0].previousSibling.textContent, "Before ");
    check.equal(links[1].nextSibling.nextSibling.textContent, "After");

    editable = resetDraft();
    select(editable.firstChild, 3);
    api.insertMentions(mentionFragment, composer, mentionInstance, [first]);
    check.equal(editable.querySelector("[data-id]").previousSibling.textContent, "Bef");

    editable = resetDraft();
    select(sourceAnchor, 0);
    api.insertMentions(mentionFragment, composer, mentionInstance, [first]);
    check.equal(editable.querySelector("[data-id]").previousSibling.textContent, "Before After");
    return "Agent skill cases passed";
};

test("mobile commands, atomic skills, inline quotes, block references and phrase templates coexist in the composer", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 45000,
}, async () => {
    const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");
    const composer = createSourceFile("composer.ts", read("AgentComposer.ts"));
    const selected = new Set(["skillHintRequestIDs", "skillSlashCommands", "prepareAgentHint", "isSkillHintEnabled", "hintSkill"]);
    const composerSource = composer.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(declaration => selected.has(declaration.name.getText(composer))))
        .map(statement => statement.getText(composer)).join("\n");
    const mount = composer.statements.find(statement => isFunctionDeclaration(statement) && statement.name?.text === "mountComposer");
    assert.ok(mount && isFunctionDeclaration(mount));
    const handle = mount.body.statements.find(isReturnStatement)?.expression;
    assert.ok(handle && isObjectLiteralExpression(handle));
    const phrase = handle.properties.find(property => getNameOfDeclaration(property)?.getText(composer) === "applyPhrase");
    const quote = handle.properties.find(property => getNameOfDeclaration(property)?.getText(composer) === "insertQuote");
    const mentions = handle.properties.find(property => getNameOfDeclaration(property)?.getText(composer) === "insertMentions");
    assert.ok(phrase && quote && mentions);
    const chat = createSourceFile("chat.ts", read("AgentChat.ts"));
    const quoteTarget = chat.statements.find(isClassDeclaration).members.find(member =>
        isMethodDeclaration(member) && member.name.getText(chat) === "insertQuote");
    const inputBindings = mount.body.statements.filter(statement => {
        if (isVariableStatement(statement)) {
            return statement.declarationList.declarations.some(declaration =>
                ["prepareSkillSelection", "skillDeletionRange", "handleSkillDeletion"].includes(declaration.name.getText(composer)));
        }
        return isExpressionStatement(statement) && /^wysiwyg\.element\.addEventListener\("(?:beforeinput|keydown|keyup)"/.test(statement.getText(composer));
    }).map(statement => statement.getText(composer)).join("\n");
    const hint = createSourceFile("hint.ts", read("../../../protyle/hint/index.ts"));
    const hintSource = hint.statements.find(isClassDeclaration).members.filter(member => isMethodDeclaration(member) &&
        ["fill", "getHTMLByData", "consumeRefBracketClose"].includes(member.name.getText(hint))).map(member => member.getText(hint)).join("\n");
    const source = transpileModule([read("../../../protyle/hint/builtinSlash.ts"),
        read("../../../protyle/hint/blockHintRange.ts"), read("agentHintState.ts"),
        read("../../../ai/selectionMarkdown.ts"),
        read("../../../protyle/util/clipboardData.ts"),
        read("agentQuote.ts"), read("agentSkill.ts"), read("../../../mobile/util/liteSlashMenu.ts"), composerSource,
        "class Hint {" + hintSource + "}",
        "class QuoteTarget {" + quoteTarget.getText(chat) + "}",
        "const applyPhrase = (fragment, p, getBlockHTML, instruction) => ({" + phrase.getText(composer) + "}).applyPhrase(instruction);",
        "const insertQuote = (fragment, p, protyle, value, background) => { const wysiwyg = p.wysiwyg; return ({" +
            quote.getText(composer) + "}).insertQuote(value, background); };",
        "const insertMentions = (fragment, p, protyle, value) => { const wysiwyg = p.wysiwyg; return ({" +
            mentions.getText(composer) + "}).insertMentions(value); };",
        "const bindComposerInput = p => { const wysiwyg = p.wysiwyg; " + inputBindings + "};"].join("\n").replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, ""), {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-agent-skill-test-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        await win.webContents.executeJavaScript(require("node:fs").readFileSync(
            ${JSON.stringify(path.resolve(__dirname, "../../../../stage/protyle/js/lute/lute.min.js"))}, "utf8"));
        console.log(await win.webContents.executeJavaScript(${JSON.stringify("const __name = value => value; (" +
            browserCases.toString() + ")(" + JSON.stringify(source) + ")")}));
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
            {env, timeout: 40000, windowsHide: true});
        assert.match(result.stdout, /Agent skill cases passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) &&
            path.basename(temporary).startsWith("siyuan-agent-skill-test-")) {
            rmSync(temporary, {recursive: true, force: true});
        }
    }
});
