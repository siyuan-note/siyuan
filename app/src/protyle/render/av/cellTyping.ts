import {Constants} from "../../../constants";
import {focusBlock} from "../../util/selection";
import {addDragFill, hasAVPrimaryTemplate, popTextCell} from "./cell";
import {setAVCellAnchor} from "./rangeSelect";
import {getAVCellSelection} from "./selectionState";
import {isTableLikeView} from "./viewType";

export const selectNewAVPrimary = (protyle: IProtyle, block: HTMLElement, cell: HTMLElement) => {
    if (protyle.disabled || window.siyuan.config.readonly || window.siyuan.isPublish ||
        protyle.options.history?.created || protyle.options.history?.snapshot || !focusBlock(block)) {
        return;
    }
    if (setAVCellAnchor(block, cell)) {
        addDragFill(cell);
    }
};

export const bindAVCellTyping = (protyle: IProtyle, editor: HTMLElement) => {
    const doc = editor.ownerDocument;
    const getTarget = (event: Event) => {
        const anchor = doc.getSelection()?.anchorNode;
        const element = anchor instanceof Element ? anchor : anchor?.parentElement;
        const cursor = element?.closest<HTMLElement>(".av__cursor");
        const block = cursor?.closest<HTMLElement>(".av");
        if (!block || !editor.contains(cursor) || !isTableLikeView(block.dataset.avType) ||
            (doc.activeElement !== editor && doc.activeElement !== cursor) ||
            (event.target !== editor && event.target !== cursor) || protyle.disabled ||
            window.siyuan.config.readonly || window.siyuan.isPublish || protyle.options.history?.created ||
            protyle.options.history?.snapshot || getAVCellSelection(block)?.cells.length > 1 ||
            !window.siyuan.menus.menu.element.classList.contains("fn__none") ||
            doc.querySelector(".av__mask, .av__panel, [data-av-location-editor]")) {
            return;
        }
        const cell = block.querySelector<HTMLElement>(".av__cell--select");
        if (cell?.closest(".av") === block &&
            (cell.dataset.dtype === "text" || cell.dataset.dtype === "block" && !hasAVPrimaryTemplate(cell))) {
            return {block, cell, cursor};
        }
    };

    // 输入法在当前编辑节点内完成组字，避免切换焦点中断候选选择。
    let composing: ReturnType<typeof getTarget>;
    let releaseAnchor = () => {};
    const clearAnchor = () => {
        releaseAnchor();
        releaseAnchor = () => {};
    };
    const isDatabaseInput = (event: Event) => {
        if (composing && !editor.contains(composing.cursor)) {
            clearAnchor();
            composing = undefined;
        }
        return composing && (event.target === editor || event.target === composing.cursor);
    };
    editor.addEventListener("compositionstart", event => {
        clearAnchor();
        composing = getTarget(event);
        if (!composing) return;
        const {cell, cursor} = composing;
        const {translate, minWidth} = cursor.style;
        const cellRect = cell.getBoundingClientRect();
        if (!translate && cursor.firstChild && cellRect.width > 0 && cellRect.height > 0) {
            const composingClasses = ["av__cursor--composing", "b3-text-field", "b3-text-field--editor-font"];
            cursor.classList.add(...composingClasses);
            cursor.style.minWidth = `${cellRect.width}px`;
            releaseAnchor = () => {
                cursor.classList.remove(...composingClasses);
                Object.assign(cursor.style, {translate, minWidth});
            };
            const caret = doc.createRange();
            caret.setStart(cursor.firstChild, 0);
            caret.collapse(true);
            const caretRect = caret.getBoundingClientRect();
            if (caretRect.height > 0) {
                const x = cellRect.left - cursor.getBoundingClientRect().left;
                const y = cellRect.top + (cellRect.height - caretRect.height) / 2;
                cursor.style.translate = `${x}px ${y - caretRect.top}px`;
            } else {
                clearAnchor();
            }
        }
        event.stopImmediatePropagation();
    }, true);
    editor.addEventListener("beforeinput", (event: InputEvent) => {
        if (isDatabaseInput(event)) {
            event.stopImmediatePropagation();
        } else if (event.inputType === "insertText" && event.data && event.cancelable) {
            const target = getTarget(event);
            if (target) {
                event.preventDefault();
                event.stopImmediatePropagation();
                queueMicrotask(() => {
                    if (getTarget(event)?.cell === target.cell) {
                        popTextCell(protyle, [target.cell], undefined, {initialInput: event.data});
                    }
                });
            }
        }
    }, true);
    const keepDatabaseInput = (event: Event) => {
        if (isDatabaseInput(event)) event.stopImmediatePropagation();
    };
    editor.addEventListener("input", keepDatabaseInput, true);
    editor.addEventListener("keydown", keepDatabaseInput, true);
    editor.addEventListener("keyup", keepDatabaseInput, true);
    editor.addEventListener("focusout", event => {
        if (isDatabaseInput(event) && event.relatedTarget !== editor && event.relatedTarget !== composing.cursor) {
            clearAnchor();
            composing.cursor.textContent = Constants.ZWSP;
            composing = undefined;
        }
    }, true);
    editor.addEventListener("compositionend", event => {
        if (!isDatabaseInput(event)) return;
        const {block, cell, cursor} = composing;
        event.stopImmediatePropagation();
        queueMicrotask(() => {
            composing = undefined;
            const isCurrent = getTarget(event)?.cell === cell;
            clearAnchor();
            cursor.textContent = Constants.ZWSP;
            if (isCurrent && event.data) {
                popTextCell(protyle, [cell], undefined, {initialInput: event.data});
            } else if (isCurrent) {
                focusBlock(block);
            }
        });
    }, true);
};
