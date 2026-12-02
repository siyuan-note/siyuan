import {genEmptyElement} from "../block/util";
import {Constants} from "../constants";
import {confirmDialog} from "../dialog/confirmDialog";
import {focusBlock, getUndoFocusContext} from "../protyle/util/selection";
import {focusByRange} from "../protyle/util/selectionOffsets";
import {getContenteditableElement} from "../protyle/wysiwyg/getBlock";
import {transaction, updateTransaction} from "../protyle/wysiwyg/transaction";
import {isEncryptedBox} from "../util/pathName";
import {fetchSyncPost} from "../util/fetch";
import {showMessage} from "../dialog/message";
import type {TFlashcardAuthoringMode} from "./flashcardV2AuthoringTypes";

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
    if (!editable?.contains(range.startContainer) || !editable.contains(range.endContainer)) {
        return;
    }
    const rootID = protyle.block.rootID;
    const beforeContent = editable.innerHTML;
    const isCurrent = () => block.isConnected && protyle.wysiwyg.element.contains(block) &&
        protyle.block.rootID === rootID && editable.isConnected && editable.innerHTML === beforeContent;
    const leftRange = document.createRange();
    leftRange.selectNodeContents(editable);
    leftRange.setEnd(range.startContainer, range.startOffset);
    const rightRange = document.createRange();
    rightRange.selectNodeContents(editable);
    rightRange.setStart(range.endContainer, range.endOffset);
    const front = leftRange.cloneContents();
    const back = rightRange.cloneContents();
    const count = mode === "choiceSingle" || mode === "choiceMultiple" ? 2 : 1;
    const existing = childListParagraphs(block).filter((child, index, siblings) =>
        siblings.findIndex(item => item.parentElement === child.parentElement) === index);
    const bindExisting = existing.length >= count;
    const blank = !hasContent(front) && !hasContent(back);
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
            content.replaceChildren(hasContent(front) ? front : document.createTextNode(lang.flashcardChoiceQuestion));
            for (let index = 0; index < count; index++) {
                const paragraph = genEmptyElement(false, false);
                const body = getContenteditableElement(paragraph);
                body.replaceChildren(index === 0 && hasContent(back) ? back :
                    document.createTextNode(index === 0 ? lang.flashcardCorrectAnswer : lang.flashcardAlternativeAnswer));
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
        const open = () => protyle.block.rootID === rootID && block.isConnected && protyle.wysiwyg.element.contains(block);
        const expected = editable.innerHTML;
        const replaceLocal = (restore: HTMLElement) => {
            if (open() && editable.innerHTML === expected) {
                append.forEach(paragraph => paragraph.remove());
                editable.replaceChildren(...getContenteditableElement(restore).childNodes);
                focusBlock(block);
            }
        };
        try {
            await transaction(protyle, doOperations, undoOperations, {awaitResponse: true});
        } catch (error) {
            replaceLocal(before);
            block.removeAttribute(Constants.ATTRIBUTE_EDITING);
            throw error;
        }
        let cancelled = false;
        const cancel = async () => {
            if (cancelled || bindExisting) { return; }
            cancelled = true;
            const doms = await fetchSyncPost("/api/block/getBlockDOMs", {ids});
            if (doms.code !== 0 || doOperations.some(operation => {
                const dom = doms.data[operation.id];
                return !dom || protyle.lute.BlockDOM2StdMd(dom) !== protyle.lute.BlockDOM2StdMd(operation.data);
            })) {
                showMessage(lang.flashcardSaveFailed, 6000, "error");
                return;
            }
            const previous = original.cloneNode(true) as HTMLElement;
            replaceLocal(original);
            if (open()) { block.setAttribute(Constants.ATTRIBUTE_EDITING, "true"); }
            try {
                await transaction(protyle, undoOperations, undefined, {awaitResponse: true});
            } catch (error) {
                if (open() && editable.innerHTML === getContenteditableElement(previous).innerHTML) {
                    editable.replaceChildren(...Array.from(content.childNodes, node => node.cloneNode(true)));
                    block.after(...append);
                }
                throw error;
            } finally {
                block.removeAttribute(Constants.ATTRIBUTE_EDITING);
            }
        };
        const onCancel = () => { void cancel().catch(reportFailure); };
        if (!open()) {
            onCancel();
            return;
        }
        focusBlock(bindExisting ? existing[0] : append[0]);
        openFlashcardV2SourceMode(ids, mode, undefined, {isCurrent: open, cancelled: onCancel, failed: onCancel});
    };
    const reportFailure = (error: unknown) => {
        console.error("Flashcard source preparation failed", error);
        showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error");
    };
    const prepare = () => { void apply().catch(reportFailure); };
    if (blank || bindExisting) {
        prepare();
    } else {
        confirmDialog({title: window.siyuan.languages.flashcardQA,
            text: window.siyuan.languages.flashcardSplitParagraphTip, confirm: prepare,
            cancel: captureFlashcardSlashCancellation(protyle, block, range)});
    }
};
