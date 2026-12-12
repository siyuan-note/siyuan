import {genEmptyElement} from "../block/util";
import {Constants} from "../constants";
import {confirmDialog} from "../dialog/confirmDialog";
import {focusBlock, focusByOffset, getUndoFocusContext} from "../protyle/util/selection";
import {focusByRange} from "../protyle/util/selectionOffsets";
import {getContenteditableElement} from "../protyle/wysiwyg/getBlock";
import {transaction, updateTransaction} from "../protyle/wysiwyg/transaction";
import {isEncryptedBox} from "../util/pathName";
import {fetchSyncPost} from "../util/fetch";
import {showMessage} from "../dialog/message";
import {FLASHCARD_SLASH_TYPES, type TFlashcardAuthoringMode} from "./flashcardV2AuthoringTypes";

const hasContent = (fragment: DocumentFragment) =>
    Boolean(fragment.textContent.replaceAll(Constants.ZWSP, "").trim() ||
        fragment.querySelector("img, audio, video, iframe, [data-type~=inline-math], [data-type~=block-ref]"));

const childListParagraphs = (block: HTMLElement) => {
    const item = block.parentElement;
    if (item?.dataset.type !== "NodeListItem" || item.querySelector(':scope > [data-type="NodeParagraph"]') !== block) {
        return [];
    }
    return Array.from(item.querySelectorAll<HTMLElement>(
        ':scope > [data-type="NodeList"] > [data-type="NodeListItem"] > [data-type="NodeParagraph"]'));
};

export const captureFlashcardSlashCancellation = (protyle: IProtyle, block: HTMLElement, range: Range) => {
    const rootID = protyle.block.rootID;
    const notebookID = protyle.notebookId;
    const editor = protyle.wysiwyg.element;
    const beforeHTML = block.outerHTML;
    const commandRange = range.cloneRange();
    const {startContainer, endContainer, startOffset, endOffset, collapsed} = commandRange;
    return () => {
        if (collapsed || !block.isConnected || protyle.wysiwyg.element !== editor || !editor.contains(block) ||
            protyle.block.rootID !== rootID || protyle.notebookId !== notebookID || block.outerHTML !== beforeHTML ||
            protyle.disabled || protyle.lite || window.siyuan.config.readonly || window.siyuan.isPublish ||
            commandRange.startContainer !== startContainer || commandRange.endContainer !== endContainer ||
            commandRange.startOffset !== startOffset || commandRange.endOffset !== endOffset ||
            !block.contains(startContainer) || !block.contains(endContainer) || !/^[\/、]/.test(commandRange.toString())) {
            return;
        }
        const selection = window.getSelection();
        for (const node of [selection?.anchorNode, selection?.focusNode]) {
            const element = node instanceof Element ? node : node?.parentElement;
            if (element?.closest(".protyle-wysiwyg") && !block.contains(node)) {
                return;
            }
        }
        const caret = commandRange.cloneRange();
        caret.collapse(false);
        const undoContext = getUndoFocusContext(editor, caret, true);
        commandRange.deleteContents();
        commandRange.collapse(true);
        focusByRange(commandRange);
        updateTransaction(protyle, block, beforeHTML, undoContext);
    };
};

export const runFlashcardSlashCommand = (protyle: IProtyle, block: HTMLElement, range: Range,
    mode: Exclude<TFlashcardAuthoringMode, "cloze">) => {
    if (protyle.disabled || protyle.lite || window.siyuan.config.readonly || window.siyuan.isPublish ||
        !protyle.block.rootID || isEncryptedBox(protyle.notebookId) || block.dataset.type !== "NodeParagraph" ||
        block.closest('[data-type="NodeBlockQueryEmbed"]')) {
        return;
    }
    const editable = getContenteditableElement(block, range.startContainer);
    if (!(editable instanceof HTMLElement) || !editable.contains(range.startContainer) || !editable.contains(range.endContainer)) {
        return;
    }
    const rootID = protyle.block.rootID;
    const notebookID = protyle.notebookId;
    const beforeContent = editable.innerHTML;
    const open = () => block.isConnected && protyle.wysiwyg.element.contains(block) && editable.isConnected &&
        protyle.block.rootID === rootID && protyle.notebookId === notebookID && !protyle.disabled &&
        !window.siyuan.config.readonly && !window.siyuan.isPublish;
    const isCurrent = () => open() && editable.innerHTML === beforeContent;
    const leftRange = document.createRange();
    leftRange.selectNodeContents(editable);
    leftRange.setEnd(range.startContainer, range.startOffset);
    const rightRange = document.createRange();
    rightRange.selectNodeContents(editable);
    rightRange.setStart(range.endContainer, range.endOffset);
    const front = leftRange.cloneContents();
    const back = rightRange.cloneContents();
    const isChoice = mode === "choiceSingle" || mode === "choiceMultiple";
    const count = isChoice ? 2 : 1;
    const existing = childListParagraphs(block).filter((child, index, siblings) =>
        siblings.findIndex(item => item.parentElement === child.parentElement) === index);
    const bindExisting = existing.length >= count;
    const splitOffset = leftRange.toString().length;
    const hasQuestion = hasContent(front);
    const hasAnswer = hasContent(back);
    const blank = !hasQuestion && !hasAnswer;
    const apply = async () => {
        await protyle.wysiwyg.flushPendingInput();
        if (!isCurrent()) {
            return;
        }
        const id = block.dataset.nodeId;
        const original = block.cloneNode(true) as HTMLElement;
        getContenteditableElement(original).replaceChildren(front.cloneNode(true), back.cloneNode(true));
        if (blank) { getContenteditableElement(original).append(document.createElement("wbr")); }
        const updated = original.cloneNode(true) as HTMLElement;
        const content = getContenteditableElement(updated);
        const lang = window.siyuan.languages;
        const append: HTMLElement[] = [];
        if (!bindExisting) {
            const question = isChoice ? lang.flashcardChoiceQuestion : lang.flashcardQuestion;
            const answer = isChoice || mode === "typedAnswer" ? lang.flashcardCorrectAnswer :
                mode === "multiLineAll" ? lang.flashcardMultiLinePoint : lang.flashcardManagementAnswer;
            content.replaceChildren(hasQuestion ? front : document.createTextNode(question));
            for (let index = 0; index < count; index++) {
                const paragraph = genEmptyElement(false, false);
                const body = getContenteditableElement(paragraph);
                body.replaceChildren(index === 0 && hasAnswer ? back :
                    document.createTextNode(index === 0 ? answer : lang.flashcardAlternativeAnswer));
                append.push(paragraph);
            }
        }
        const doOperations: (IOperation & {data: string})[] = [{action: "update", id, data: updated.outerHTML}];
        for (const [index, paragraph] of append.entries()) {
            doOperations.push({action: "insert", id: paragraph.dataset.nodeId,
                previousID: append[index - 1]?.dataset.nodeId || id, data: paragraph.outerHTML});
        }
        const undoOperations: IOperation[] = append.map(({dataset}) => ({action: "delete", id: dataset.nodeId}));
        undoOperations.push({action: "update", id, data: original.outerHTML});
        const ids = [id, ...(bindExisting ? existing : append).map(element => element.dataset.nodeId)];
        const {openFlashcardV2SourceMode} = await import("./flashcardV2");
        if (!isCurrent()) { return; }
        const before = block.cloneNode(true) as HTMLElement;
        editable.replaceChildren(...Array.from(content.childNodes, node => node.cloneNode(true)));
        block.after(...append);
        block.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
        const expected = editable.innerHTML;
        const appendedContent = append.map(paragraph => getContenteditableElement(paragraph).innerHTML);
        const untouched = () => open() && editable.innerHTML === expected && append.every((paragraph, index) =>
            paragraph.previousElementSibling === (append[index - 1] || block) &&
            getContenteditableElement(paragraph).innerHTML === appendedContent[index]);
        const replaceLocal = (restore: HTMLElement, focus: boolean) => {
            if (untouched()) {
                append.forEach(paragraph => paragraph.remove());
                editable.replaceChildren(...Array.from(getContenteditableElement(restore).childNodes, node => node.cloneNode(true)));
                if (focus) { focusBlock(block); }
            }
        };
        try {
            await transaction(protyle, doOperations, undoOperations, {awaitResponse: true});
        } catch (error) {
            replaceLocal(before, true);
            block.removeAttribute(Constants.ATTRIBUTE_EDITING);
            throw error;
        }
        block.removeAttribute(Constants.ATTRIBUTE_EDITING);
        const markdown = (dom: string) => {
            const template = document.createElement("template");
            template.innerHTML = dom;
            template.content.firstElementChild?.removeAttribute("updated");
            return protyle.lute.BlockDOM2Md(template.innerHTML);
        };
        const restore = async () => {
            if (bindExisting || !untouched()) { return; }
            await protyle.wysiwyg.flushPendingInput();
            if (!untouched()) { return; }
            const doms = await fetchSyncPost("/api/block/getBlockDOMs", {ids});
            if (doms.code !== 0) { throw new Error(lang.flashcardLoadFailed); }
            if (!untouched() || doOperations.some(operation => {
                const dom = doms.data[operation.id];
                return !dom || markdown(dom) !== markdown(operation.data);
            })) {
                return;
            }
            const active = document.activeElement;
            const focus = editable.contains(active) || append.some(paragraph => paragraph.contains(active));
            const inert = editable.inert;
            replaceLocal(original, false);
            editable.inert = true;
            block.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
            try {
                await transaction(protyle, undoOperations, doOperations, {awaitResponse: true});
            } catch (error) {
                if (open() && editable.innerHTML === getContenteditableElement(original).innerHTML) {
                    editable.replaceChildren(...Array.from(content.childNodes, node => node.cloneNode(true)));
                    block.after(...append);
                }
                throw error;
            } finally {
                editable.inert = inert;
                block.removeAttribute(Constants.ATTRIBUTE_EDITING);
                if (focus && open() && document.activeElement === document.body) { focusBlock(block); }
            }
        };
        let cancelled = false;
        const onCancel = () => {
            if (cancelled) { return; }
            cancelled = true;
            void restore().catch(reportFailure);
        };
        if (!open()) {
            onCancel();
            return;
        }
        if (untouched()) {
            if (bindExisting) {
                focusByOffset(editable, splitOffset, splitOffset);
            } else {
                const needsAnswer = hasQuestion && !hasAnswer;
                const target = needsAnswer ? getContenteditableElement(append[0]) as HTMLElement : editable;
                const cursor = document.createRange();
                cursor.selectNodeContents(target);
                if (hasQuestion && hasAnswer) { cursor.collapse(false); }
                target.focus({preventScroll: true});
                focusByRange(cursor);
            }
        }
        openFlashcardV2SourceMode(ids, mode, undefined, {isCurrent: open, cancelled: onCancel, failed: onCancel, restore});
    };
    const reportFailure = (error: unknown) => {
        console.error("Flashcard source preparation failed", error);
        showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error");
    };
    const prepare = () => { void apply().catch(reportFailure); };
    if (blank || bindExisting) {
        prepare();
    } else {
        const label = FLASHCARD_SLASH_TYPES.find(type => type.mode === mode).label;
        confirmDialog({titleIcon: "iconSplitLR", title: window.siyuan.languages[label],
            text: window.siyuan.languages.flashcardSplitParagraphTip, confirm: prepare,
            cancel: captureFlashcardSlashCancellation(protyle, block, range)});
    }
};
