import {config as configApi} from "../../config/util/configApi";
import type {BlockQueryRequestInput} from "../../types/api";
import {handleReadonlyAttributeHotkey} from "../util/attributeHotkey";
import {isProtyleListItemFragment} from "../runtimeCapabilities";
import {toggleListMindmap} from "../render/listMindmap";
import {hideElements} from "../ui/hideElements";
import {isTabTextBoundary} from "./tabsBoundary";
import {handleDocumentBoundaryHotkey} from "../util/documentBoundaryHotkey";
import {getBlockInsertionContext} from "./blockInsertion";
import {isNotCtrl, isOnlyMeta, updateHotkeyTip, writeText} from "../util/compatibility";
import {
    focusBlock,
    focusByWbr,
    getBlockElementsByRange,
    getBlockRanges,
    getEditorRange,
    getSelectionPosition,
    getUndoFocusContext,
    restoreFocusContext,
    selectAll,
    selectBlocksByRange,
    setFirstNodeRange,
    setInsertWbrHTML,
} from "../util/selection";
import {focusByRange, getSelectionOffset, setLastNodeRange} from "../util/selectionOffsets";
import {selectTextToEditorBoundary} from "../util/selectionBoundary";
import {
    getEmptySemanticInlineForDelete,
    getSemanticInlineVisibleText,
    getSemanticMarkerPrefixLengthForNode,
    hasSemanticInlineType,
    moveCaretAcrossSemanticMarker,
    moveCaretForSemanticDelete,
    removeEmptySemanticInlineElement
} from "../util/inlineElementMarker";
import {showSelectAllIncompleteTip} from "../util/selectAllTip";
import {endTrackedRangeInsertion, prepareTrackedRangeInsertion} from "../util/trackedRange";
import {
    hasClosestBlock,
    hasClosestByAttribute,
    hasClosestByClassName,
    hasClosestByTag,
    hasTopClosestByAttribute,
    isInEmbedBlock
} from "../util/hasClosest";
import {
    getImageBlockRefCheckTargets,
    getRangeBlockRefCheckTargets,
    removeBlock,
    removeBlockPreservingSelectionMode,
    removeCrossBlockRange,
    removeEmptyCallout,
    removeImage
} from "./remove";
import {
    getContenteditableElement,
    getFirstBlock,
    getLastBlock,
    getNextBlock,
    getNextBlockSibling,
    getParentBlock,
    getPreviousBlock,
    getTopAloneElement,
    hasNextSibling,
    hasPreviousSibling,
    isEndOfBlock,
    isNotEditBlock,
} from "./getBlock";
import {isIncludesHotKey, matchHotKey} from "../util/hotKey";
import {getToolbarHotkey} from "../toolbar/hotkey";
import {enter, softEnter} from "./enter";
import {clearTableCell, fixTable, isIncludeCell} from "../util/table";
import {
    transaction,
    insertEmptyBlockquote,
    turnsIntoGroupsTransaction,
    turnsIntoOneTransaction,
    turnsIntoTransaction,
    turnsOneInto,
    updateBatchTransaction,
    updateTransaction
} from "./transaction";
import {isEmptyParagraph} from "./emptyTextBlock";
import {isListHeadingContainer} from "./headingConversion";
import {turnParagraphIntoCode} from "./turnIntoCode";
import {getBlockquoteContext, shouldCancelBlockquote} from "./blockquote";
import {enterCalloutBody} from "./callout";
import {CALLOUT_PRESETS} from "./calloutType";
import {handleCalloutShortcut} from "./calloutShortcut";
import {fontEvent} from "../toolbar/Font";
import {applyTableCellStyleHotkey} from "../toolbar/tableCell";
import {formatPainter} from "../toolbar/FormatPainter";
import {closeSubElement, SELECTION_TOOLBAR_SUB_ELEMENT_SOURCE} from "../toolbar/subElementLifecycle";
import {
    addSubList,
    appendListItem,
    insertEmptyChildList,
    insertEmptyListItem,
    listIndent,
    listOutdent,
    prependListItem,
    cycleTaskListItemStatus,
    toggleTaskListItem
} from "./list";
import {
    getAppendListContext,
    getListContext,
    getListConversionType,
    getListShortcutAction,
    shouldIgnoreListShortcut,
    type TListSubtype
} from "./listContext";
import {newFileContentBySelect, rename, normalizeDocumentTitle} from "../../editor/rename";
import {cancelSB, insertEmptyBlock, insertEmptySuperBlockColumn, jumpToParent} from "../../block/util";
import {isEncryptedBox, isLocalPath} from "../../util/pathName";
/// #if !MOBILE
import {openBy, openFileById} from "../../editor/util";
/// #endif
import {alignImgCenter, alignImgLeft, commonHotkey, downSelect, getStartEndElement, upSelect} from "./commonHotkey";
import {openPreBlockRef} from "../hint/preBlockRefDialog";
import {fileAnnotationRefMenu, inlineMathMenu, linkMenu, refMenu, tagMenu} from "../../menus/protyle";
import {bindMenuKeydown} from "../../menus/Menu";
import {foldBlocksRecursively, foldHeadingGroup, getFoldBlock, setFold} from "../util/blockFold";
import {openAttr} from "../../menus/commonMenuItem";
import {Constants} from "../../constants";
import {fetchPost} from "../../util/fetch";
import {scrollCenter} from "../../util/highlightById";
import {BlockPanel} from "../../block/Panel";
import dayjs from "dayjs";
import {countBlockWord, countSelectWord} from "../../layout/status";
import {moveToDown, moveToUp} from "./move";
import {beforePaste, pasteAsPlainText} from "../util/paste";
import {preventScroll} from "../scroll/preventScroll";
import {newFileBySelectRange} from "../../util/newFile";
import {removeSearchMark} from "../toolbar/util";
import {avKeydown} from "../render/av/keydown";
import {shouldPreserveAVSelectionOnKeyup} from "../render/av/verticalNavigation";
import {checkReferenceFold} from "../../util/noRelyPCFunction";
import {AIActions} from "../../ai/actions";
import {openLink} from "../../editor/openLink";
import {onlyProtyleCommand} from "../../boot/globalEvent/command/protyle";
import {AIChat} from "../../ai/chat";
import {tabCodeBlock} from "./codeBlock";
import {getTopBarHeight} from "../../layout/getTopBarHeight";
import {getAVTemplateInteractiveElement} from "../render/av/attributeValue";
import {focusAVByArrow, getAVVerticalGoalX} from "../render/av/focus";
import {hideMessage, showMessage} from "../../dialog/message";
import {isMobile} from "../../util/functions";
import {confirmBlockRef} from "../../util/checkBlockRef";
import {scheduleCaretScroll, scheduleOffscreenCaretScroll} from "./caretScroll";
import {scrollPage} from "../scroll/page";
import {isCaretAtVerticalBoundary} from "./verticalCaret";
import {
    bindVerticalNavigationReset,
    focusAdjacentVerticalRegion,
    leaveAVVerticalRegion,
    prepareVerticalNavigation,
} from "./verticalNavigation";
import {isAtomicVerticalNavigationTarget} from "./verticalNavigationState";
import {getAdjacentVerticalBlock, getAdjacentVisibleBlock} from "./verticalTarget";
import {focusVerticalBlockSelection} from "./verticalNavigation";
import {isDocumentBoundaryLoaded} from "../util/documentRange";
import {
    BLOCK_SELECTION_CLASS,
    clearBlockSelectionMode,
    clearBlockSelection,
    getBlockSelectionModeElement,
    getBlockOperationElements,
    getBlockSelectionStatusIDs,
    isContinuousBlockSelection,
    runBlockSelectionDelete,
    setBlockSelectionModeElement,
    toggleBlockSelection
} from "./blockSelection";

const countBlockSelectionMode = (protyle: IProtyle) => {
    countBlockWord(getBlockSelectionStatusIDs(protyle.wysiwyg.element), protyle);
};

const syncBlockSelectionModeToSelectionEnd = (protyle: IProtyle, direction: "up" | "down") => {
    const selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll<HTMLElement>(
        `.${BLOCK_SELECTION_CLASS}`));
    const targetElement = selectElements.find(item => item.getAttribute("select-end") === "true") ||
        (direction === "up" ? selectElements[0] : selectElements[selectElements.length - 1]);
    if (targetElement) {
        setBlockSelectionModeElement(protyle.wysiwyg.element, targetElement);
        focusBlock(targetElement);
    }
};

export const getContentByInlineHTML = (range: Range, cb: (content: string) => void) => {
    let html = "";
    Array.from(range.cloneContents().childNodes).forEach((item: HTMLElement) => {
        if (item.nodeType === 3) {
            html += item.textContent;
        } else {
            html += item.outerHTML;
        }
    });
    fetchPost("/api/block/getDOMText", {dom: html}, (response) => {
        cb(response.data);
    });
};

let selectAllTipShown = false;

const showSelectAllTip = () => {
    if (selectAllTipShown || window.siyuan.config.appearance.notifications?.selectAllTip === false) {
        return;
    }
    const messageId = showMessage(`<div class="fn__flex fn__flex-wrap">
<span class="fn__flex-center">${window.siyuan.languages.selectAllTip.replace("${hotkey}", updateHotkeyTip("⌘A"))}</span>
<span class="fn__space"></span>
<button type="button" class="b3-button b3-button--white">${window.siyuan.languages.doNotRemindAgain}</button>
</div>`, 0, "info", "selectAllTip");
    if (!messageId) {
        return;
    }
    selectAllTipShown = true;
    document.querySelector(`#message [data-id="${messageId}"] button`)?.addEventListener("click", () => {
        hideMessage(messageId);
        configApi.set("appearance", {
            notifications: {
                selectAllTip: false,
            }
        });
    });
};

const preserveAVSelectionOnKeyup = (protyle: IProtyle, event: KeyboardEvent) => {
    const selection = getSelection();
    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
    const focusedElement = range && protyle.wysiwyg.element.contains(range.startContainer) &&
        hasClosestBlock(range.startContainer);
    if (shouldPreserveAVSelectionOnKeyup(event.key,
        !!focusedElement && focusedElement.classList.contains("av"))) {
        protyle.wysiwyg.preventKeyup = true;
    }
};

const getAdjacentInlineMath = (range: Range, editableElement: Element, previous: boolean): HTMLElement | undefined => {
    if (range.startContainer !== editableElement && !editableElement.contains(range.startContainer)) {
        return;
    }

    let currentNode: Node | null = range.startContainer;
    let adjacentNode: Node | false;
    if (currentNode.nodeType === Node.TEXT_NODE) {
        const text = currentNode.textContent || "";
        const adjacentText = previous ? text.substring(0, range.startOffset) : text.substring(range.startOffset);
        if (adjacentText.split(Constants.ZWSP).join("") !== "") {
            return;
        }
        adjacentNode = previous ? hasPreviousSibling(currentNode) : hasNextSibling(currentNode);
    } else {
        adjacentNode = currentNode.childNodes[previous ? range.startOffset - 1 : range.startOffset] || false;
    }

    while (currentNode) {
        while (adjacentNode &&
            ((adjacentNode.nodeType === Node.TEXT_NODE &&
                (adjacentNode.textContent || "").split(Constants.ZWSP).join("") === "") ||
                (adjacentNode.nodeType === Node.ELEMENT_NODE && (adjacentNode as Element).tagName === "WBR"))) {
            adjacentNode = previous ? hasPreviousSibling(adjacentNode) : hasNextSibling(adjacentNode);
        }
        if (adjacentNode) {
            if (adjacentNode.nodeType === Node.ELEMENT_NODE &&
                (adjacentNode as Element).matches("[data-type~='inline-math']")) {
                return adjacentNode as HTMLElement;
            }
            return;
        }
        if (currentNode === editableElement) {
            return;
        }
        currentNode = currentNode.parentNode;
        if (currentNode) {
            adjacentNode = previous ? hasPreviousSibling(currentNode) : hasNextSibling(currentNode);
        }
    }
};

const getRangeListItemElements = (editorElement: HTMLElement, range: Range) => {
    const listItemElements: HTMLElement[] = [];
    const blockRanges = getBlockRanges(editorElement, range);
    for (const blockRange of blockRanges) {
        const listItemElement = blockRange.blockElement.closest<HTMLElement>('[data-type="NodeListItem"]');
        if (!listItemElement || !editorElement.contains(listItemElement)) {
            return [];
        }
        if (!listItemElements.includes(listItemElement)) {
            listItemElements.push(listItemElement);
        }
    }
    if (listItemElements.length < 2) {
        return [];
    }
    const listElement = listItemElements[0].parentElement;
    if (listItemElements.some((item, index) => item.parentElement !== listElement ||
        index > 0 && item.previousElementSibling !== listItemElements[index - 1])) {
        return [];
    }
    return listItemElements;
};

export const keydown = (protyle: IProtyle, editorElement: HTMLElement) => {
    let forwardBlockRemovalPending = false;
    let forwardBlockRemovalComplete: Promise<boolean>;
    bindVerticalNavigationReset(editorElement);
    editorElement.addEventListener("keydown", async (event: KeyboardEvent & { target: HTMLElement }) => {
        if (forwardBlockRemovalPending && event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            // 合并完成并恢复光标后执行回车，避免分割即将被异步删除的段落。
            try {
                await forwardBlockRemovalComplete;
            } catch {
                return;
            }
            if (editorElement.isConnected && !protyle.disabled) {
                editorElement.dispatchEvent(new KeyboardEvent("keydown", {
                    key: event.key, code: event.code, keyCode: event.keyCode, bubbles: true, cancelable: true,
                    shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey,
                }));
            }
            return;
        }
        if (event.target.localName === "protyle-html" || event.target.localName === "input") {
            event.stopPropagation();
            return;
        }
        if (getAVTemplateInteractiveElement(event.target)) {
            event.stopPropagation();
            return;
        }
        // 组合输入期间保留浏览器的原生选区，避免读取选区时修复光标而打断输入法。
        if (event.isComposing) {
            event.stopPropagation();
            return;
        }
        // 子项按钮获得焦点时，正文选区可能仍在其他块中，必须先按实际焦点处理。
        if (event.target.localName === "button" && event.target.dataset.type?.startsWith("av-sub-items-")) {
            event.stopPropagation();
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (!event.repeat) event.target.click();
            }
            return;
        }
        const mindmap = event.target.closest(".mindmap-view");
        if (mindmap && !mindmap.contains(editorElement)) {
            // 脑图未处理的快捷键复用通用命令，不能进入隐藏源块的正文编辑逻辑。
            if (!protyle.disabled && event.target.closest(".protyle-wysiwyg") === editorElement) {
                commonHotkey(protyle, event, hasClosestBlock(mindmap) || undefined);
            }
            return;
        }
        if (hasClosestByAttribute(event.target, "data-type", "av-search")) {
            if (matchHotKey("⌘A", event)) {
                event.preventDefault();
                getSelection().getRangeAt(0).selectNodeContents(event.target);
            }
            event.stopPropagation();
            return;
        }
        if (handleDocumentBoundaryHotkey(protyle, event)) {
            return;
        }
        // 只读正文和页签标题不执行正文编辑逻辑，保留默认行为并交给全局快捷键处理器。
        if (handleReadonlyAttributeHotkey(protyle, event)) {
            return true;
        }
        if (protyle.disabled || event.target.closest('.tabs-header, [data-document-title="true"]')) {
            return;
        }
        if (!protyle.selectElement.classList.contains("fn__none") &&
            // 框选块时放行 ⌘C，以便复制选中的块 https://github.com/siyuan-note/siyuan/issues/18043
            !matchHotKey("⌘C", event)) {
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        protyle.wysiwyg.preventKeyup = false;
        if (!event.isComposing && event.target.closest(".protyle-wysiwyg") === editorElement) {
            const undo = matchHotKey(window.siyuan.config.keymap.editor.general.undo, event);
            const redo = matchHotKey(window.siyuan.config.keymap.editor.general.redo, event);
            if (undo || redo) {
                // 撤销使用所属文档的历史栈，不依赖重新聚焦后浏览器是否已恢复块内选区。
                event.preventDefault();
                event.stopPropagation();
                window.siyuan.menus.menu.remove();
                if (undo) {
                    protyle.undo.undo(protyle);
                } else {
                    protyle.undo.redo(protyle);
                }
                return;
            }
        }
        if (event.key === "Escape" && !protyle.toolbar.subElement.classList.contains("fn__none") &&
            protyle.toolbar.subElement.dataset.subElementSource === SELECTION_TOOLBAR_SUB_ELEMENT_SOURCE) {
            protyle.toolbar.subElement.classList.add("fn__none");
            closeSubElement(protyle.toolbar);
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        hideElements(["util"], protyle);
        if (event.shiftKey && event.key.indexOf("Arrow") > -1) {
            // 防止连续选中的时候抖动 https://github.com/siyuan-note/insider/issues/657#issuecomment-851391217
        } else if (!event.repeat &&
            event.code !== "") { // 悬浮工具会触发但 code 为空 https://github.com/siyuan-note/siyuan/issues/6573
            hideElements(["toolbar"], protyle);
        }
        const move = matchHotKey(window.siyuan.config.keymap.editor.general.moveToUp, event) ? moveToUp :
            matchHotKey(window.siyuan.config.keymap.editor.general.moveToDown, event) ? moveToDown : undefined;
        if (move && event.target.closest(".protyle-wysiwyg") === editorElement) {
            const selectedBlock = editorElement.querySelector<HTMLElement>(`.${BLOCK_SELECTION_CLASS}`) ||
                getBlockSelectionModeElement(editorElement);
            if (selectedBlock) {
                // 框选块可能没有文字光标，移动前直接使用块选区。
                const selection = editorElement.ownerDocument.getSelection();
                event.preventDefault();
                event.stopPropagation();
                move(protyle, selectedBlock, selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined);
                return;
            }
        }
        const range = getEditorRange(protyle.wysiwyg.element);
        const nodeElement = hasClosestBlock(range.startContainer);
        if (!nodeElement) {
            return;
        }
        const blockSelectionModeElement = getBlockSelectionModeElement(protyle.wysiwyg.element);
        if (!blockSelectionModeElement && !event.isComposing && !event.ctrlKey && !event.metaKey &&
            ["Backspace", "Delete"].includes(event.key) &&
            !protyle.wysiwyg.element.querySelector(".protyle-wysiwyg--select") &&
            isTabTextBoundary(range, event.key === "Backspace")) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        const calloutTitleElement = hasClosestByClassName(range.startContainer, "callout-title");
        const verticalGoalX = prepareVerticalNavigation(editorElement, event, range, nodeElement,
            nodeElement.classList.contains("av") ? getAVVerticalGoalX(nodeElement) : undefined);

        if (document.querySelector(".av__panel")) {
            return;
        }
        const avHandled = avKeydown(event, nodeElement, protyle, direction => {
            return leaveAVVerticalRegion(protyle, nodeElement, direction, verticalGoalX ?? 0);
        });
        if (avHandled) {
            preserveAVSelectionOnKeyup(protyle, event);
            return;
        }

        if ((nodeElement.classList.contains(BLOCK_SELECTION_CLASS) || blockSelectionModeElement) &&
            isNotCtrl(event) && !event.shiftKey && !event.altKey &&
            ["a", "b"].includes(event.key.toLowerCase())) {
            const position = event.key.toLowerCase() === "a" ? "afterend" : "beforebegin";
            const insertion = getBlockInsertionContext(editorElement, nodeElement, position, blockSelectionModeElement);
            if (insertion.allowed) {
                event.stopPropagation();
                event.preventDefault();
                protyle.wysiwyg.element.blur();
                if (blockSelectionModeElement) {
                    clearBlockSelectionMode(protyle.wysiwyg.element, true);
                    countBlockWord([], protyle);
                }
                // 阻止中文输入的残留
                setTimeout(() => {
                    insertEmptyBlock(protyle, position, insertion.target);
                }, 100);
                return false;
            }
        }
        // https://github.com/siyuan-note/siyuan/issues/2261
        if (!["⌘", "⇧", "⌥", "⌃"].includes(Constants.KEYCODELIST[event.keyCode])) {
            if (Constants.KEYCODELIST[event.keyCode] === "/" ||
                // 德语
                event.key === "/" ||
                // windows 中文
                (event.code === "Slash" && event.key === "Process" && event.keyCode === 229)) {
                protyle.hint.enableSlash = true;
            } else if (Constants.KEYCODELIST[event.keyCode] === "\\" ||
                // 德语
                event.key === "\\" ||
                // Mac 日文-罗马字 https://github.com/siyuan-note/siyuan/issues/13725
                (event.key === "," && event.keyCode === 229) ||
                // windows 中文
                (event.code === "Backslash" && event.key === "Process" && event.keyCode === 229)) {
                protyle.hint.enableSlash = false;
                hideElements(["hint"], protyle);
                // 此处不能返回，否则无法撤销 https://github.com/siyuan-note/siyuan/issues/2795
            }
        }
        // 有可能输入 shift+. ，因此需要使用 event.key 来进行判断
        if (typeof event.key === "string" && event.key !== "PageUp" && event.key !== "PageDown" && event.key !== "Home" && event.key !== "End" && event.key.indexOf("Arrow") === -1 &&
            event.key !== "Escape" && event.key !== "Shift" && event.key !== "Meta" && event.key !== "Alt" && event.key !== "Control" && event.key !== "CapsLock" &&
            !blockSelectionModeElement && !isNotEditBlock(nodeElement) && !/^F\d{1,2}$/.test(event.key) &&
            // 微软双拼使用 compositionstart，否则 focusByRange 导致无法输入文字
            event.key !== "Process") {
            setInsertWbrHTML(nodeElement, range, protyle);
            protyle.wysiwyg.preventKeyup = true;
        }

        if (calloutTitleElement && !event.isComposing && !blockSelectionModeElement) {
            if (!event.altKey && !event.shiftKey &&
                ((event.key.startsWith("Arrow") && isNotCtrl(event)) || event.key === "Enter") &&
                !protyle.hint.element.classList.contains("fn__none") && protyle.hint.select(event, protyle)) {
                return;
            }
            const getTitleOffset = (titleRange: Range) => {
                const offset = getSelectionOffset(calloutTitleElement, nodeElement, titleRange);
                const before = titleRange.cloneRange();
                before.selectNodeContents(calloutTitleElement);
                before.setEnd(titleRange.startContainer, titleRange.startOffset);
                // 通用选区偏移已计算表情图片，标题边界还需计入普通图片。
                const countImages = (fragment: DocumentFragment) => fragment.querySelectorAll("img").length -
                    fragment.querySelectorAll("img.emoji").length;
                const beforeImages = countImages(before.cloneContents());
                offset.start += beforeImages;
                offset.end += beforeImages + countImages(titleRange.cloneContents());
                return offset;
            };
            const getTitleLength = () => {
                const titleRange = range.cloneRange();
                titleRange.selectNodeContents(calloutTitleElement);
                return getTitleOffset(titleRange).end;
            };
            if (matchHotKey("⌘A", event)) {
                range.selectNodeContents(calloutTitleElement);
                focusByRange(range);
                protyle.toolbar.render(protyle, range);
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.key === "Enter" || event.key === "Tab" ||
                (event.key === "Escape" && calloutTitleElement.classList.contains("tab-item-title"))) {
                if (event.key === "Enter" && nodeElement.dataset.type === "NodeCallout") {
                    enterCalloutBody(protyle, nodeElement);
                } else {
                    focusBlock(calloutTitleElement.closest(".tab-item") || nodeElement);
                }
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.key === "Backspace" || event.key === "Delete") {
                if (event.key === "Backspace" && !event.altKey && !event.shiftKey && isNotCtrl(event) &&
                    removeEmptyCallout(protyle, calloutTitleElement, range)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const offset = getTitleOffset(range);
                if (range.collapsed && ((event.key === "Backspace" && offset.start === 0) ||
                    (event.key === "Delete" && offset.end === getTitleLength()))) {
                    event.preventDefault();
                }
                event.stopPropagation();
                return;
            }
            const isPlainVerticalArrow = ["ArrowUp", "ArrowDown"].includes(event.key) &&
                !event.altKey && !event.shiftKey && isNotCtrl(event);
            if ((event.key.startsWith("Arrow") && !isPlainVerticalArrow) ||
                event.key === "Home" || event.key === "End") {
                if (calloutTitleElement.classList.contains("tab-item-title") && range.collapsed &&
                    !event.altKey && !event.shiftKey && isNotCtrl(event)) {
                    const offset = getTitleOffset(range);
                    if (event.key === "ArrowLeft" && offset.start === 0 ||
                        event.key === "ArrowRight" && offset.end === getTitleLength()) {
                        event.preventDefault();
                    }
                }
                event.stopPropagation();
                return;
            }
            if (isPlainVerticalArrow) {
                event.stopPropagation();
            }
        }

        if (!window.siyuan.menus.menu.element.classList.contains("fn__none") &&
            (["←", "↑", "→", "↓"].includes(Constants.KEYCODELIST[event.keyCode]) || Constants.KEYCODELIST[event.keyCode] === "↩") &&
            !event.altKey && !event.shiftKey && isNotCtrl(event)) {
            event.preventDefault();
            event.stopPropagation();
            bindMenuKeydown(event);
            return;
        } else if (!["Escape", "Control", "Shift", "Alt", "Meta"].includes(event.key)) {
            window.siyuan.menus.menu.remove();
        }

        if (!event.altKey && isNotCtrl(event) && !event.isComposing && event.key.startsWith("Arrow") &&
            !blockSelectionModeElement && !protyle.wysiwyg.element.querySelector(`.${BLOCK_SELECTION_CLASS}`)) {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                scheduleCaretScroll(protyle, event.key === "ArrowUp" ? "up" : "down");
            } else {
                scheduleOffscreenCaretScroll(protyle);
            }
        }

        if (!["Alt", "Meta", "Shift", "Control", "CapsLock", "Escape"].includes(event.key) && protyle.options.render.breadcrumb) {
            protyle.breadcrumb.hide();
        }

        if (!event.altKey && !event.shiftKey && isNotCtrl(event) && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            const selectElements = protyle.wysiwyg.element.querySelectorAll(`.${BLOCK_SELECTION_CLASS}`);
            if (blockSelectionModeElement || selectElements.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                if (!blockSelectionModeElement) {
                    hideElements(["select"], protyle);
                }
                if (event.key === "ArrowDown") {
                    const currentSelectElement = blockSelectionModeElement ||
                        selectElements[selectElements.length - 1] as HTMLElement;
                    const nextElement = (blockSelectionModeElement ?
                        getAdjacentVisibleBlock(currentSelectElement, "down") as HTMLElement :
                        getAdjacentVerticalBlock(currentSelectElement, "down")) || currentSelectElement;

                    if (blockSelectionModeElement) {
                        setBlockSelectionModeElement(protyle.wysiwyg.element, nextElement);
                        countBlockSelectionMode(protyle);
                    } else {
                        nextElement.classList.add(BLOCK_SELECTION_CLASS);
                        countBlockWord([nextElement.getAttribute("data-node-id")], protyle);
                    }
                    const bottom = nextElement.getBoundingClientRect().bottom - protyle.contentElement.getBoundingClientRect().bottom;
                    if (bottom > 0) {
                        protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + bottom;
                        protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop - 1;
                    }
                    focusVerticalBlockSelection(protyle.wysiwyg.element, nextElement, "down");
                } else if (event.key === "ArrowUp") {
                    const currentSelectElement = blockSelectionModeElement || selectElements[0] as HTMLElement;
                    let previousElement = blockSelectionModeElement ?
                        getAdjacentVisibleBlock(currentSelectElement, "up") as HTMLElement :
                        getAdjacentVerticalBlock(currentSelectElement, "up");
                    if (!previousElement && protyle.title?.editElement &&
                        !isInEmbedBlock(currentSelectElement) &&
                        isDocumentBoundaryLoaded(protyle.wysiwyg.element, "before")) {
                        const titleRange = setLastNodeRange(protyle.title.editElement, range, false);
                        titleRange.collapse(false);
                        focusByRange(titleRange);
                        event.stopPropagation();
                        event.preventDefault();
                        if (blockSelectionModeElement) {
                            clearBlockSelectionMode(protyle.wysiwyg.element, true);
                            countBlockWord([], protyle);
                        }
                    } else if (!previousElement && protyle.contentElement.scrollTop !== 0) {
                        protyle.contentElement.scrollTop = 0;
                        protyle.scroll.lastScrollTop = 8;
                    } else if (!previousElement) {
                        previousElement = currentSelectElement;
                    }
                    if (previousElement) {
                        if (blockSelectionModeElement) {
                            setBlockSelectionModeElement(protyle.wysiwyg.element, previousElement);
                            countBlockSelectionMode(protyle);
                        } else {
                            previousElement.classList.add(BLOCK_SELECTION_CLASS);
                            countBlockWord([previousElement.getAttribute("data-node-id")], protyle);
                        }
                        const top = previousElement.getBoundingClientRect().top - protyle.contentElement.getBoundingClientRect().top;
                        if (top < 0) {
                            protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + top;
                            protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop + 1;
                        }
                        focusVerticalBlockSelection(protyle.wysiwyg.element, previousElement, "up");
                    }
                }
                return;
            }
        }

        if (blockSelectionModeElement && !event.altKey && !event.shiftKey && isNotCtrl(event) &&
            (event.key === " " || event.code === "Space")) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
                let targetElement: Element = isInEmbedBlock(blockSelectionModeElement) || blockSelectionModeElement;
                targetElement = getTopAloneElement(targetElement);
                const selectionModeTarget = setBlockSelectionModeElement(protyle.wysiwyg.element, targetElement);
                if (!selectionModeTarget) {
                    return;
                }
                toggleBlockSelection(protyle.wysiwyg.element, selectionModeTarget);
                countBlockSelectionMode(protyle);
                if (selectionModeTarget !== blockSelectionModeElement) {
                    focusBlock(selectionModeTarget);
                }
            }
            return;
        }

        const isSingleCharacter = typeof event.key === "string" && event.key.length === 1;
        const isSelectionModeTextInput = !!blockSelectionModeElement && isSingleCharacter &&
            (isNotCtrl(event) && !event.altKey || event.getModifierState("AltGraph"));
        const isRegularTextInput = !blockSelectionModeElement && isSingleCharacter &&
            isNotCtrl(event) && !event.shiftKey && !event.altKey;
        if (isSelectionModeTextInput || isRegularTextInput) {
            event.stopPropagation();
            let inputRange = range;
            let inputNodeElement = nodeElement;
            if (blockSelectionModeElement) {
                clearBlockSelectionMode(protyle.wysiwyg.element, true);
                countBlockWord([], protyle);
                if (!isNotEditBlock(blockSelectionModeElement)) {
                    if (!blockSelectionModeElement.contains(inputRange.startContainer)) {
                        focusBlock(blockSelectionModeElement);
                        inputRange = getEditorRange(protyle.wysiwyg.element);
                    }
                    const editingBlockElement = hasClosestBlock(inputRange.startContainer);
                    if (editingBlockElement) {
                        inputNodeElement = editingBlockElement;
                        setInsertWbrHTML(editingBlockElement, inputRange, protyle);
                        protyle.wysiwyg.preventKeyup = true;
                    }
                }
            }
            hideElements(["select"], protyle);
            // https://github.com/siyuan-note/siyuan/issues/14743
            if (inputNodeElement && getContenteditableElement(inputNodeElement) &&
                inputRange.endContainer.nodeType === 1 &&
                (inputRange.endContainer as HTMLElement).classList.contains("protyle-attr")) {
                inputRange.collapse(true);
            }
            return false;
        }

        const nodeType = nodeElement.getAttribute("data-type");
        if (matchHotKey(window.siyuan.config.keymap.editor.general.collapse, event) && !event.repeat) {
            getFoldBlock(protyle, nodeElement, (elements) => {
                setFold(protyle, elements[0]);
            });
            event.stopPropagation();
            event.preventDefault();
            return false;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.expand, event) && !event.repeat) {
            getFoldBlock(protyle, nodeElement, (elements) => {
                setFold(protyle, elements[0], true);
            });
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.foldChildHeadings, event) && !event.repeat) {
            getFoldBlock(protyle, nodeElement, (elements) => {
                foldHeadingGroup(protyle, elements[0], "children");
            });
            hideElements(["gutter"], protyle);
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.foldSiblingHeadings, event) && !event.repeat) {
            getFoldBlock(protyle, nodeElement, (elements) => {
                foldHeadingGroup(protyle, elements[0], "siblings");
            });
            hideElements(["gutter"], protyle);
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.foldRecursive, event) && !event.repeat) {
            getFoldBlock(protyle, nodeElement, (elements) => {
                foldBlocksRecursively(protyle, elements);
            });
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        if (blockSelectionModeElement && event.shiftKey && !event.altKey && isNotCtrl(event) &&
            (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            const selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll<HTMLElement>(
                `.${BLOCK_SELECTION_CLASS}`));
            if (!isContinuousBlockSelection(selectElements) ||
                !blockSelectionModeElement.classList.contains(BLOCK_SELECTION_CLASS) ||
                blockSelectionModeElement.getAttribute("select-end") !== "true") {
                clearBlockSelection(protyle.wysiwyg.element);
                blockSelectionModeElement.classList.add(BLOCK_SELECTION_CLASS);
                blockSelectionModeElement.setAttribute("select-start", "true");
                blockSelectionModeElement.setAttribute("select-end", "true");
            }
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.expandUp, event)) {
            upSelect({
                protyle, event, nodeElement, editorElement, range,
                cb(selectElements) {
                    const previousElement = selectElements[0].previousElementSibling as HTMLElement;
                    if (previousElement && previousElement.getAttribute("data-node-id")) {
                        previousElement.classList.add("protyle-wysiwyg--select");
                        selectElements.forEach(item => {
                            item.removeAttribute("select-end");
                        });
                        previousElement.setAttribute("select-end", "true");
                        const top = previousElement.getBoundingClientRect().top - protyle.contentElement.getBoundingClientRect().top;
                        if (top < 0) {
                            protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + top;
                            protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop + 1;
                        }
                    } else if (!getParentBlock(selectElements[0]).classList.contains("protyle-wysiwyg")) {
                        hideElements(["select"], protyle);
                        getParentBlock(selectElements[0]).classList.add("protyle-wysiwyg--select");
                    }
                }
            });
            if (blockSelectionModeElement) {
                syncBlockSelectionModeToSelectionEnd(protyle, "up");
            }
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.expandDown, event)) {
            downSelect({
                protyle, event, nodeElement, editorElement, range,
                cb(selectElements) {
                    const selectLastElement = selectElements[selectElements.length - 1];
                    const nextElement = selectLastElement.nextElementSibling as HTMLElement;
                    if (nextElement && nextElement.getAttribute("data-node-id")) {
                        nextElement.classList.add("protyle-wysiwyg--select");
                        selectElements.forEach(item => {
                            item.removeAttribute("select-end");
                        });
                        nextElement.setAttribute("select-end", "true");
                        const bottom = nextElement.getBoundingClientRect().bottom - protyle.contentElement.getBoundingClientRect().bottom;
                        if (bottom > 0) {
                            protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + bottom;
                            protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop - 1;
                        }
                    } else if (!getParentBlock(selectLastElement).classList.contains("protyle-wysiwyg")) {
                        hideElements(["select"], protyle);
                        getParentBlock(selectLastElement).classList.add("protyle-wysiwyg--select");
                    }
                }
            });
            if (blockSelectionModeElement) {
                syncBlockSelectionModeToSelectionEnd(protyle, "down");
            }
            return;
        }

        if (matchHotKey("⇧↑", event)) {
            upSelect({
                protyle, event, nodeElement, editorElement, range,
                cb(selectElements) {
                    const startEndElement = getStartEndElement(selectElements);
                    if (startEndElement.startElement.getBoundingClientRect().top >= startEndElement.endElement.getBoundingClientRect().top) {
                        const previousElement = startEndElement.endElement.previousElementSibling as HTMLElement;
                        if (previousElement && previousElement.getAttribute("data-node-id")) {
                            previousElement.classList.add("protyle-wysiwyg--select");
                            previousElement.setAttribute("select-end", "true");
                            startEndElement.endElement.removeAttribute("select-end");
                            const top = previousElement.getBoundingClientRect().top - protyle.contentElement.getBoundingClientRect().top;
                            if (top < 0) {
                                protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + top;
                                protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop + 1;
                            }
                        } else if (!getParentBlock(startEndElement.endElement).classList.contains("protyle-wysiwyg")) {
                            hideElements(["select"], protyle);
                            getParentBlock(startEndElement.endElement).classList.add("protyle-wysiwyg--select");
                        }
                    } else {
                        startEndElement.endElement.classList.remove("protyle-wysiwyg--select");
                        startEndElement.endElement.removeAttribute("select-end");
                        const previousElement = getPreviousBlock(startEndElement.endElement);
                        if (previousElement) {
                            previousElement.setAttribute("select-end", "true");
                            if (previousElement.getBoundingClientRect().top <= protyle.contentElement.getBoundingClientRect().top) {
                                preventScroll(protyle);
                                previousElement.scrollIntoView(true);
                            }
                        }
                    }
                }
            });
            if (blockSelectionModeElement) {
                syncBlockSelectionModeToSelectionEnd(protyle, "up");
            }
            return;
        }

        if (matchHotKey("⇧↓", event)) {
            downSelect({
                protyle,
                event,
                nodeElement,
                editorElement,
                range,
                cb(selectElements) {
                    const startEndElement = getStartEndElement(selectElements);
                    if (startEndElement.startElement.getBoundingClientRect().top <= startEndElement.endElement.getBoundingClientRect().top) {
                        const nextElement = startEndElement.endElement.nextElementSibling as HTMLElement;
                        if (nextElement && nextElement.getAttribute("data-node-id")) {
                            if (nextElement.getBoundingClientRect().width === 0) {
                                // https://github.com/siyuan-note/siyuan/issues/11194
                                hideElements(["select"], protyle);
                                getParentBlock(startEndElement.endElement).classList.add("protyle-wysiwyg--select");
                            } else {
                                nextElement.classList.add("protyle-wysiwyg--select");
                                nextElement.setAttribute("select-end", "true");
                                startEndElement.endElement.removeAttribute("select-end");
                                const bottom = nextElement.getBoundingClientRect().bottom - protyle.contentElement.getBoundingClientRect().bottom;
                                if (bottom > 0) {
                                    protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + bottom;
                                    protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop - 1;
                                }
                            }
                        } else if (!getParentBlock(startEndElement.endElement).classList.contains("protyle-wysiwyg")) {
                            hideElements(["select"], protyle);
                            getParentBlock(startEndElement.endElement).classList.add("protyle-wysiwyg--select");
                        }
                    } else {
                        startEndElement.endElement.classList.remove("protyle-wysiwyg--select");
                        startEndElement.endElement.removeAttribute("select-end");
                        const nextElement = getNextBlock(startEndElement.endElement);
                        if (nextElement) {
                            nextElement.setAttribute("select-end", "true");
                            if (nextElement.getBoundingClientRect().bottom >= protyle.contentElement.getBoundingClientRect().bottom) {
                                preventScroll(protyle);
                                nextElement.scrollIntoView(false);
                            }
                        }
                    }
                }
            });
            if (blockSelectionModeElement) {
                syncBlockSelectionModeToSelectionEnd(protyle, "down");
            }
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.general.enter, event)) {
            onlyProtyleCommand({
                protyle,
                command: "enter",
                previousRange: range,
            });
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.general.enterBack, event)) {
            onlyProtyleCommand({
                protyle,
                command: "enterBack",
                previousRange: range,
            });
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        let selectToPageStart: boolean | undefined;
        if (matchHotKey(window.siyuan.config.keymap.editor.general.selectToPageStart, event)) {
            selectToPageStart = true;
        } else if (matchHotKey(window.siyuan.config.keymap.editor.general.selectToPageEnd, event)) {
            selectToPageStart = false;
        }
        if (selectToPageStart !== undefined) {
            hideElements(["hint", "select"], protyle);
            const selectedRange = selectTextToEditorBoundary(protyle.wysiwyg.element, selectToPageStart);
            if (selectedRange) {
                if (selectToPageStart) {
                    protyle.wysiwyg.element.firstElementChild?.scrollIntoView();
                } else {
                    protyle.wysiwyg.element.lastElementChild?.scrollIntoView(false);
                }
                protyle.toolbar.render(protyle, selectedRange);
                countSelectWord(selectedRange, protyle);
            }
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        // https://github.com/siyuan-note/siyuan/issues/11726
        if ((event.key === "Home" || event.key === "End") && !event.shiftKey && !event.altKey && isNotCtrl(event)) {
            hideElements(["hint"], protyle);
        }
        let scrollDirection: "up" | "down" | undefined;
        if (matchHotKey(window.siyuan.config.keymap.editor.general.scrollPageUpWithoutMovingCaret, event)) {
            scrollDirection = "up";
        } else if (matchHotKey(window.siyuan.config.keymap.editor.general.scrollPageDownWithoutMovingCaret, event)) {
            scrollDirection = "down";
        }
        if (scrollDirection) {
            scrollPage(protyle, scrollDirection);
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        // 向上/下滚动一屏
        if (!event.altKey && !event.shiftKey && isNotCtrl(event) && (event.key === "PageUp" || event.key === "PageDown")) {
            scrollPage(protyle, event.key === "PageUp" ? "up" : "down");
            const contentRect = protyle.contentElement.getBoundingClientRect();
            let centerElement = document.elementFromPoint(contentRect.x + contentRect.width / 2, contentRect.y + contentRect.height / 2);
            if (centerElement.classList.contains("protyle-wysiwyg")) {
                centerElement = document.elementFromPoint(contentRect.x + contentRect.width / 2, contentRect.y + contentRect.height / 2 + getTopBarHeight());
            }
            const centerBlockElement = hasClosestBlock(centerElement);
            if (centerBlockElement && centerBlockElement !== nodeElement) {
                if (blockSelectionModeElement) {
                    setBlockSelectionModeElement(protyle.wysiwyg.element, centerBlockElement);
                    countBlockSelectionMode(protyle);
                }
                focusBlock(centerBlockElement, undefined, false);
            }
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        // hint: 上下、回车选择
        if (!event.altKey && !event.shiftKey &&
            ((event.key.indexOf("Arrow") > -1 && isNotCtrl(event)) || event.key === "Enter") &&
            !protyle.hint.element.classList.contains("fn__none") && protyle.hint.select(event, protyle)) {
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.general.openContextMenu, event) && !isInEmbedBlock(nodeElement)) {
            event.stopPropagation();
            event.preventDefault();
            const selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectElements.length === 0) {
                const inlineElement = hasClosestByAttribute(range.startContainer, "data-type", null);
                if (inlineElement && inlineElement.tagName === "SPAN") {
                    const types = inlineElement.getAttribute("data-type").split(" ");
                    if (types.length > 0) {
                        protyle.toolbar.range = range;
                        removeSearchMark(inlineElement);
                    }
                    if (types.includes("pre-block-ref")) {
                        openPreBlockRef(protyle, inlineElement);
                        return;
                    }
                    if (types.includes("block-ref")) {
                        refMenu(protyle, inlineElement);
                        return;
                    } else if (types.includes("inline-memo")) {
                        protyle.toolbar.showRender(protyle, inlineElement);
                        return;
                    } else if (types.includes("file-annotation-ref")) {
                        fileAnnotationRefMenu(protyle, inlineElement);
                        return;
                    } else if (types.includes("a")) {
                        linkMenu(protyle, inlineElement);
                        return;
                    } else if (types.includes("tag")) {
                        tagMenu(protyle, inlineElement);
                        return;
                    }
                }

                // https://github.com/siyuan-note/siyuan/issues/5185
                if (range.startOffset === 0 && range.startContainer.nodeType === 3) {
                    const previousSibling = hasPreviousSibling(range.startContainer) as HTMLElement;
                    if (previousSibling &&
                        previousSibling.nodeType !== 3 &&
                        previousSibling.getAttribute("data-type")?.indexOf("inline-math") > -1
                    ) {
                        inlineMathMenu(protyle, previousSibling);
                        return;
                    } else if (!previousSibling &&
                        range.startContainer.parentElement.previousSibling &&
                        range.startContainer.parentElement.previousSibling === range.startContainer.parentElement.previousElementSibling &&
                        range.startContainer.parentElement.previousElementSibling.getAttribute("data-type")?.indexOf("inline-math") > -1
                    ) {
                        inlineMathMenu(protyle, range.startContainer.parentElement.previousElementSibling);
                        return;
                    }
                }

                selectElements.push(nodeElement);
            }
            if (!protyle.gutter) {
                window.siyuan.menus.menu.remove();
                return;
            }
            if (selectElements.length === 1) {
                protyle.gutter.renderMenu(protyle, selectElements[0]);
            } else {
                protyle.gutter.renderMultipleMenu(protyle, selectElements);
            }
            const rect = nodeElement.getBoundingClientRect();
            window.siyuan.menus.menu.popup({x: rect.left, y: rect.top, isLeft: true});
            return;
        }

        if (fixTable(protyle, event, range)) {
            event.preventDefault();
            return;
        }
        const selectText = range.toString();

        // 上下左右光标移动
        if (!event.altKey && !event.shiftKey && isNotCtrl(event) && !event.isComposing && (event.key.indexOf("Arrow") > -1)) {
            // 需使用 editabled，否则代码块会把语言字数算入
            const tdElement = hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
            let tdStatus;
            if (tdElement) {
                const cells = nodeElement.querySelectorAll("td, th");
                if (cells[cells.length - 1] === tdElement) {
                    tdStatus = "last";
                }
            }
            const nodeEditableElement = (tdElement || getContenteditableElement(nodeElement, range.startContainer) ||
                nodeElement) as HTMLElement;
            const verticalDirection = event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : undefined;
            if (selectText === "" && range.collapsed && verticalDirection &&
                isAtomicVerticalNavigationTarget(nodeElement)) {
                const outcome = focusAdjacentVerticalRegion(protyle, nodeElement, verticalDirection,
                    verticalGoalX ?? 0, range.startContainer);
                if (outcome === "moved") {
                    preserveAVSelectionOnKeyup(protyle, event);
                }
                // 原子区域位于文档边界时保持选择，避免原生移动进入其内部。
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (selectText === "" && range.collapsed && (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
                moveCaretAcrossSemanticMarker(range, event.key === "ArrowLeft" ? "left" : "right")) {
                focusByRange(range);
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            // 光标移向相邻行内公式时直接打开编辑框 https://github.com/siyuan-note/siyuan/issues/14938
            const inlineMathElement = range.collapsed && (event.key === "ArrowLeft" || event.key === "ArrowRight") ?
                getAdjacentInlineMath(range, nodeEditableElement, event.key === "ArrowLeft") : undefined;
            if (inlineMathElement) {
                event.stopPropagation();
                event.preventDefault();
                range.selectNode(inlineMathElement);
                protyle.toolbar.range = range;
                focusByRange(range);
                protyle.toolbar.showRender(protyle, inlineMathElement);
                return;
            }
            const position = getSelectionOffset(nodeEditableElement, protyle.wysiwyg.element, range);
            if (nodeElement.classList.contains("code-block") && position.end === nodeEditableElement.innerText.length) {
                // 代码块换最后一个 /n 肉眼是无法区分是否在其后的，因此统一在之前
                position.end -= 1;

            }
            const isFirstLine = isCaretAtVerticalBoundary(nodeEditableElement, range, "up");
            const isLastLine = isCaretAtVerticalBoundary(nodeEditableElement, range, "down");
            const isStart = position.start === 0;
            const isEnd = position.end >= nodeEditableElement.textContent.replace(/\n$/, "").length;
            const toPrevious = (event.key === "ArrowUp" && isFirstLine) ||
                (event.key === "ArrowLeft" && isStart);
            const toNext = (event.key === "ArrowDown" && isLastLine) ||
                (event.key === "ArrowRight" && isEnd);
            if (selectText === "" && range.collapsed && verticalDirection && (toPrevious || toNext)) {
                const outcome = focusAdjacentVerticalRegion(protyle, nodeElement, verticalDirection,
                    verticalGoalX ?? 0, range.startContainer);
                if (outcome !== "none") {
                    if (outcome === "moved") {
                        preserveAVSelectionOnKeyup(protyle, event);
                    }
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
            }
            if (calloutTitleElement && verticalDirection) {
                if (range.collapsed && (toPrevious || toNext)) {
                    event.preventDefault();
                }
                return;
            }
            if (selectText === "" && range.collapsed && !verticalDirection && nodeElement.classList.contains("av") &&
                hasClosestByClassName(range.startContainer, "av__title") && (toPrevious || toNext) &&
                focusAVByArrow(protyle, nodeElement, event.key, true)) {
                preserveAVSelectionOnKeyup(protyle, event);
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (selectText === "" && range.collapsed && !verticalDirection && !nodeElement.classList.contains("av")) {
                let adjacentElement = toPrevious ? getPreviousBlock(nodeElement) :
                    (toNext ? getNextBlock(nodeElement) : undefined);
                if (adjacentElement) {
                    adjacentElement = toPrevious ? getLastBlock(adjacentElement) : getFirstBlock(adjacentElement);
                    if (adjacentElement.classList.contains("av") &&
                        focusAVByArrow(protyle, adjacentElement as HTMLElement, event.key)) {
                        preserveAVSelectionOnKeyup(protyle, event);
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                }
            }
            if (event.key === "ArrowUp") {
                const firstEditElement = getContenteditableElement(protyle.wysiwyg.element.firstElementChild);
                if ((
                        !getPreviousBlock(nodeElement) &&  // 列表第一个块为嵌入块，第二个块为段落块，上键应选中第一个块 https://ld246.com/article/1652667912155
                        nodeElement.contains(firstEditElement)
                    ) ||
                    (!firstEditElement && nodeElement === protyle.wysiwyg.element.firstElementChild)) {
                    if (isFirstLine || nodeElement.classList.contains("av")) {
                        if (protyle.title && protyle.title.editElement &&
                            (protyle.wysiwyg.element.firstElementChild.getAttribute("data-eof") === "1" ||
                                protyle.contentElement.scrollTop === 0)) {
                            const titleRange = setLastNodeRange(protyle.title.editElement, range, false);
                            titleRange.collapse(false);
                            focusByRange(titleRange);
                            event.stopPropagation();
                            event.preventDefault();
                        } else {
                            protyle.contentElement.scrollTop = 0;
                            protyle.scroll.lastScrollTop = 8;
                        }
                    }
                } else {
                    if (isFirstLine) {
                        let previousElement: HTMLElement = getPreviousBlock(nodeElement) as HTMLElement;
                        if (previousElement) {
                            previousElement = getLastBlock(previousElement) as HTMLElement;
                            if (previousElement) {
                                const foldElement = hasTopClosestByAttribute(previousElement, "fold", "1") as HTMLElement;
                                // 代码块或以软换行结尾的块移动光标 ↑ 会跳过 https://github.com/siyuan-note/siyuan/issues/5498
                                // 代码块全选后 ↑ 光标不会上移 https://github.com/siyuan-note/siyuan/issues/11581
                                // 段落块不能设置，否则 ↑ 后光标位置不能保持 https://github.com/siyuan-note/siyuan/issues/12710
                                if (!foldElement && previousElement.classList.contains("code-block")) {
                                    focusBlock(previousElement, undefined, false);
                                    scrollCenter(protyle, previousElement);
                                    event.stopPropagation();
                                    event.preventDefault();
                                } else if (foldElement) {
                                    // 遇到折叠块
                                    foldElement.scrollTop = 0;
                                    focusBlock(foldElement, undefined, true);
                                    scrollCenter(protyle, foldElement);
                                    event.stopPropagation();
                                    event.preventDefault();
                                } else {
                                    // 修正光标上移至 \n 结尾的块时落点错误 https://github.com/siyuan-note/siyuan/issues/14443
                                    const prevEditableElement = getContenteditableElement(previousElement) as HTMLElement;
                                    if (prevEditableElement && prevEditableElement.lastChild?.nodeType === 3 &&
                                        prevEditableElement.lastChild?.textContent.endsWith("\n")) {
                                        //  不能移除 /n, 否则两个 /n 导致界面异常
                                        focusBlock(previousElement, undefined, false);
                                        event.preventDefault();
                                        event.stopPropagation();
                                        return;
                                    }
                                }
                            }
                        }
                    }
                }
            } else if (selectText === "" && (event.key === "ArrowDown" || event.key === "ArrowRight") &&
                nodeElement === getLastBlock(protyle.wysiwyg.element.lastElementChild)) {
                // 末尾按向下/右箭头丢失焦点 https://ld246.com/article/1629954026096
                const lastEditElement = getContenteditableElement(nodeElement);
                // 代码块需替换最后一个 /n  https://github.com/siyuan-note/siyuan/issues/3221
                if (lastEditElement && !nodeElement.classList.contains("table") &&
                    !lastEditElement.querySelector(".emoji") &&
                    lastEditElement.textContent.replace(/\n$/, "").length <= getSelectionOffset(lastEditElement, undefined, range).end) {
                    event.stopPropagation();
                    event.preventDefault();
                    focusByRange(range);
                }
            } else if (selectText === "" && event.key === "ArrowLeft" && nodeElement === getFirstBlock(protyle.wysiwyg.element.firstElementChild)) {
                // 页面向左箭头丢失焦点 https://github.com/siyuan-note/siyuan/issues/2768
                const firstEditElement = getContenteditableElement(nodeElement);
                if (firstEditElement && !nodeElement.classList.contains("table") &&
                    range.startOffset === 0 && range.collapsed &&
                    getSelectionOffset(firstEditElement, undefined, range).start === 0) {
                    event.stopPropagation();
                    event.preventDefault();
                    focusByRange(range);
                }
            }
            if (event.key === "ArrowDown") {
                const nextElement = getNextBlock(nodeElement);
                // 末尾块/单元格统一移动到末尾 https://github.com/siyuan-note/siyuan/issues/17116
                if (tdElement && tdStatus === "last" && nodeType === "NodeTable" && !nextElement &&
                    // 需使用 innerText 否则表格内 br 无法转换为 /n
                    nodeEditableElement?.innerText.trimRight().substr(position.start).indexOf("\n") === -1) {
                    setLastNodeRange(nodeEditableElement, range, false);
                    range.collapse(false);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                if (!nextElement && !tdElement &&
                    nodeEditableElement?.innerText.trimRight().substr(position.start).indexOf("\n") === -1) {
                    setLastNodeRange(getContenteditableElement(nodeEditableElement), range, false);
                    range.collapse(false);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                const foldElement = hasClosestByAttribute(range.startContainer, "fold", "1");
                if (foldElement) {
                    // 本身为折叠块
                    let nextElement = getNextBlock(foldElement) as HTMLElement;
                    if (nextElement) {
                        if (nextElement.getAttribute("fold") === "1"
                            && (nextElement.classList.contains("sb") || nextElement.classList.contains("bq"))) {
                            // https://github.com/siyuan-note/siyuan/issues/3913
                        } else {
                            nextElement = getFirstBlock(nextElement) as HTMLElement;
                        }
                        focusBlock(nextElement);
                        scrollCenter(protyle, nextElement);
                    }
                    event.stopPropagation();
                    event.preventDefault();
                } else if (nodeEditableElement?.innerText.substr(position.end).indexOf("\n") === -1 || position.end >= nodeEditableElement.innerText.trimEnd().length) {
                    // 需使用 innerText，否则 td 中的 br 无法转换为 \n; position.end 不能加1，否则倒数第二行行末无法下移
                    range.collapse(false);
                    if (nextElement &&
                        (nextElement.getAttribute("fold") === "1" || nextElement.classList.contains("code-block")) &&
                        nodeEditableElement.getBoundingClientRect().bottom - getSelectionPosition(nodeElement, range).top < 40) {
                        focusBlock(nextElement);
                        scrollCenter(protyle, nextElement);
                        event.stopPropagation();
                        event.preventDefault();
                    }
                }
            }
            if (selectText === "" && event.key === "ArrowLeft" && position.start === 1 &&
                range.startContainer.textContent === Constants.ZWSP) {
                range.setStart(range.startContainer, 0);
                range.collapse(true);
            }
            if (selectText === "" && event.key === "ArrowRight" && position.start === 0 &&
                range.startContainer.textContent === Constants.ZWSP) {
                range.setStart(range.startContainer, 1);
                range.collapse(true);
            }
            return;
        }

        const endElement = hasClosestBlock(range.endContainer);
        const isCrossBlock = !!endElement && nodeElement !== endElement;
        const getSuperBlockSelectElements = () => {
            const selectsElement: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectsElement.length === 0 && isCrossBlock && selectText !== "") {
                return getBlockElementsByRange(range);
            }
            return selectsElement;
        };
        const turnCrossBlockRangeInto = (type: TTurnInto, level?: number) => {
            if (!isCrossBlock || selectText === "") {
                return false;
            }
            const selectsElement = getBlockElementsByRange(range);
            const listHeading = ["Blocks2Hs", "Blocks2Ps"].includes(type) && selectsElement.some(isListHeadingContainer);
            if (!listHeading && (selectsElement.length < 2 || selectsElement.some(item => item.classList.contains("li")))) {
                return false;
            }
            const focusContext = getUndoFocusContext(protyle.wysiwyg.element, range, true);
            const pending = turnsIntoTransaction({
                protyle,
                selectsElement,
                type,
                level,
                unfocus: true,
            });
            const restore = () => {
                if (focusContext) {
                    restoreFocusContext(protyle, focusContext);
                }
            };
            if (pending) {
                void pending.then(restore);
            } else {
                restore();
            }
            event.preventDefault();
            event.stopPropagation();
            return true;
        };
        // 删除，不可使用 isNotCtrl(event)，否则软删除回导致 https://github.com/siyuan-note/siyuan/issues/5607
        // 不可使用 !event.shiftKey，否则 https://ld246.com/article/1666434796806
        if ((!event.altKey && (event.key === "Backspace" || event.key === "Delete")) ||
            matchHotKey("⌃D", event)) {
            if (forwardBlockRemovalPending) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (blockSelectionModeElement) {
                await runBlockSelectionDelete(event, () => removeBlockPreservingSelectionMode(
                    protyle, nodeElement, range, event.key === "Backspace" ? "Backspace" : "Delete"));
                return;
            }
            if (protyle.wysiwyg.element.querySelector(`.${BLOCK_SELECTION_CLASS}`)) {
                await runBlockSelectionDelete(event, () => removeBlock(
                    protyle, nodeElement, range, event.key === "Backspace" ? "Backspace" : "Delete"));
                return;
            }
            const rangeCheckTargets = !range.collapsed && endElement ?
                getRangeBlockRefCheckTargets(protyle.wysiwyg.element, range, nodeElement, endElement, true) :
                {elements: [], exactIDs: [], deletedIDs: []};
            if (endElement && ((isCrossBlock && selectText !== "") || rangeCheckTargets.elements.length > 0)) {
                event.stopPropagation();
                event.preventDefault();
                await removeCrossBlockRange(protyle, range, nodeElement, endElement);
                return;
            }
            if (selectText === "" && range.collapsed) {
                const forward = event.key === "Delete" || matchHotKey("⌃D", event);
                const emptySemanticElement = getEmptySemanticInlineForDelete(range, forward);
                if (emptySemanticElement) {
                    const oldHTML = nodeElement.outerHTML;
                    if (removeEmptySemanticInlineElement(range, emptySemanticElement)) {
                        nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                        updateTransaction(protyle, nodeElement, oldHTML);
                        focusByRange(range);
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                }
                if (moveCaretForSemanticDelete(range, forward)) {
                    focusByRange(range);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
            }
            // https://github.com/siyuan-note/siyuan/issues/6796
            if (selectText === "" && event.key === "Backspace" &&
                range.startOffset === range.startContainer.textContent.length &&
                range.startContainer.textContent.endsWith("\n" + Constants.ZWSP)) {
                range.setStart(range.startContainer, range.startOffset - 1);
                range.collapse(true);
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            const previousSibling = hasPreviousSibling(range.startContainer) as HTMLElement;
            // https://github.com/siyuan-note/siyuan/issues/5547
            if (range.startOffset === 1 && range.startContainer.textContent === Constants.ZWSP &&
                previousSibling && previousSibling.nodeType !== 3 &&
                event.key === "Backspace" // https://github.com/siyuan-note/siyuan/issues/6786
            ) {
                if (previousSibling.classList.contains("img")) {
                    previousSibling.classList.add("img--select");
                } else if (previousSibling.getAttribute("data-type")?.indexOf("inline-math") > -1) {
                    // 数学公式相邻中有 zwsp,无法删除
                    previousSibling.after(document.createElement("wbr"));
                    const oldHTML = nodeElement.outerHTML;
                    range.startContainer.textContent = "";
                    previousSibling.remove();
                    updateTransaction(protyle, nodeElement, oldHTML);
                    focusByWbr(nodeElement, range);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
            }
            const editElement = getContenteditableElement(nodeElement) as HTMLElement;
            const imgSelectElement = protyle.wysiwyg.element.querySelector(".img--select");
            if (imgSelectElement) {
                if (nodeElement.contains(imgSelectElement)) {
                    const checkTargets = getImageBlockRefCheckTargets(nodeElement, imgSelectElement);
                    const checkIDs = checkTargets.elements
                        .map(item => item.getAttribute("data-node-id")).filter(Boolean);
                    if (checkIDs.length > 0) {
                        event.stopPropagation();
                        event.preventDefault();
                        if (!await confirmBlockRef({
                            scope: "blocks",
                            ids: checkIDs,
                            exactIDs: checkTargets.exactIDs,
                            deletedIDs: checkTargets.deletedIDs,
                            notebook: protyle.notebookId,
                        }, protyle) || checkTargets.elements.some(item => !item.isConnected)) {
                            return;
                        }
                    }
                    imgSelectElement.classList.remove("img--select");
                    removeImage(imgSelectElement, nodeElement, range, protyle);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                imgSelectElement.classList.remove("img--select");
            } else if (selectText === "") {
                if (nodeElement.classList.contains("table") && nodeElement.querySelector(".table__select").clientHeight > 0) {
                    clearTableCell(protyle, nodeElement);
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                if (!editElement) {
                    nodeElement.classList.add("protyle-wysiwyg--select");
                    removeBlock(protyle, nodeElement, range, event.key === "Backspace" ? "Backspace" : "Delete");
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                const position = getSelectionOffset(editElement, protyle.wysiwyg.element, range);
                if (event.key === "Delete" || matchHotKey("⌃D", event)) {
                    if (range.startOffset === 0 && range.startContainer.textContent.length === 1) {
                        // 图片后为空格，在空格后删除 https://github.com/siyuan-note/siyuan/issues/13949
                        const rangePreviousElement = hasPreviousSibling(range.startContainer) as HTMLElement;
                        const rangeNextElement = hasNextSibling(range.startContainer) as HTMLElement;
                        if (rangePreviousElement && rangePreviousElement.nodeType === 1 && rangePreviousElement.classList.contains("img") &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img")) {
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            const oldHTML = nodeElement.outerHTML;
                            wbrElement.nextSibling.textContent = Constants.ZWSP;
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, range);
                            event.preventDefault();
                            return;
                        }
                        // 图片前有一个字符，在字符后删除 https://github.com/siyuan-note/siyuan/issues/15911
                        if (position.start === 0 &&
                            range.startContainer.textContent !== Constants.ZWSP &&  // 如果为 zwsp 需前移光标
                            !rangePreviousElement &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img")) {
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            const oldHTML = nodeElement.outerHTML;
                            wbrElement.nextSibling.textContent = Constants.ZWSP;
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, range);
                            event.preventDefault();
                            return;
                        }
                    }
                    // 需使用 innerText，否则 br 无法转换为 /n https://github.com/siyuan-note/siyuan/issues/12066
                    // 段末反向删除 https://github.com/siyuan-note/insider/issues/274
                    if (isEndOfBlock(range) || editElement.textContent.substring(position.start) === "\n") {
                        const cloneRange = range.cloneRange();
                        const undoFocusContext = getUndoFocusContext(protyle.wysiwyg.element, cloneRange, true);
                        const nextElement = getNextBlock(getTopAloneElement(nodeElement));
                        if (nextElement) {
                            const nextRange = focusBlock(nextElement);
                            if (nextRange) {
                                const nextBlockElement = hasClosestBlock(nextRange.startContainer);
                                if (nextBlockElement &&
                                    (!nextBlockElement.classList.contains("code-block") ||
                                        (nextBlockElement.classList.contains("code-block") &&
                                            (getContenteditableElement(nextBlockElement).textContent == "\n") || nextBlockElement.parentElement.classList.contains("li")))
                                ) {
                                    // 反向删除合并为一个块时，光标应保持在尾部 https://github.com/siyuan-note/siyuan/issues/14290#issuecomment-2849810529
                                    const caretElement = document.createElement("wbr");
                                    cloneRange.insertNode(caretElement);
                                    focusByWbr(nodeElement, cloneRange, true);
                                    event.stopPropagation();
                                    event.preventDefault();
                                    forwardBlockRemovalPending = true;
                                    try {
                                        forwardBlockRemovalComplete = removeBlock(protyle, nextBlockElement, nextRange, "Delete",
                                            false, false, undoFocusContext);
                                        await forwardBlockRemovalComplete;
                                    } finally {
                                        forwardBlockRemovalPending = false;
                                        if (caretElement.isConnected) {
                                            focusByWbr(nodeElement, cloneRange);
                                        }
                                    }
                                }
                            }
                            event.stopPropagation();
                            event.preventDefault();
                            return;
                        }
                    } else if (position.end === editElement.innerText.length - 1 && nodeType === "NodeCodeBlock") {
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    } else {
                        // 图片前 Delete 无效 https://github.com/siyuan-note/siyuan/issues/11209
                        let nextSibling = hasNextSibling(range.startContainer) as Element;
                        if (nextSibling) {
                            if (nextSibling.nodeType === 3 && nextSibling.textContent === Constants.ZWSP) {
                                if (!nextSibling.nextSibling) {
                                    // https://github.com/siyuan-note/siyuan/issues/13524
                                    const nextBlockElement = getNextBlock(nodeElement);
                                    if (nextBlockElement) {
                                        removeBlock(protyle, nextBlockElement, range, "remove");
                                    }
                                    event.stopPropagation();
                                    event.preventDefault();
                                    return;
                                }
                                nextSibling = nextSibling.nextSibling as Element;
                            }

                            if (nextSibling.nodeType === 1 && nextSibling.classList.contains("img")) {
                                // 光标需在图片前 https://github.com/siyuan-note/siyuan/issues/12452
                                const textPosition = getSelectionOffset(range.startContainer, protyle.wysiwyg.element, range);
                                if (textPosition.start === range.startContainer.textContent.length ||
                                    (textPosition.start === 0 && range.startContainer.textContent === Constants.ZWSP)) {
                                    removeImage(nextSibling as Element, nodeElement, range, protyle);
                                    event.stopPropagation();
                                    event.preventDefault();
                                    return;
                                }
                            }
                        }
                    }
                } else {
                    const currentNode = range.startContainer.childNodes[range.startOffset - 1] as HTMLElement;
                    if (position.start === 0 && (
                        range.startOffset === 0 ||
                        (currentNode && currentNode.nodeType === 3 && !hasPreviousSibling(currentNode) &&
                            // 需使用 textContent，文本元素没有 innerText
                            currentNode.textContent === "") // https://ld246.com/article/1649251218696
                    )) {
                        if (!nodeElement.classList.contains("code-block") ||
                            (nodeElement.classList.contains("code-block") &&
                                (editElement.textContent == "\n" || nodeElement.parentElement.classList.contains("li")))
                        ) {
                            removeBlock(protyle, nodeElement, range, "Backspace");
                        }
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                    if (range.startContainer.nodeType !== 3 &&
                        nodeType === "NodeTable" &&
                        (range.startContainer as HTMLElement).children[range.startOffset - 1]?.tagName === "TABLE") {
                        nodeElement.classList.add("protyle-wysiwyg--select");
                        removeBlock(protyle, nodeElement, range, "Backspace");
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                    // 图片后为 br，在 br 后删除 https://github.com/siyuan-note/siyuan/issues/4963
                    if (currentNode && currentNode.nodeType !== 3 && currentNode.classList.contains("img")) {
                        removeImage(currentNode, nodeElement, range, protyle);
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                    const rangeNextElement = hasNextSibling(range.startContainer) as HTMLElement;
                    // \n1`2` 1后按 Backspace 光标错误 https://github.com/siyuan-note/siyuan/issues/15424
                    if (rangeNextElement && rangeNextElement.nodeType === 1 &&
                        hasSemanticInlineType(rangeNextElement.dataset.type)) {
                        if (position.start === 1 || range.startContainer.textContent.slice(-2, -1) === "\n") {
                            range.insertNode(document.createTextNode(Constants.ZWSP));
                            range.collapse(true);
                        }
                    }
                    if (range.startOffset === 1 && range.startContainer.textContent.length === 1) {
                        // 图片后为空格，在空格后删除 https://github.com/siyuan-note/siyuan/issues/13949
                        const rangePreviousElement = hasPreviousSibling(range.startContainer) as HTMLElement;
                        if (rangePreviousElement && rangePreviousElement.nodeType === 1 && rangePreviousElement.classList.contains("img") &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img")) {
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            const oldHTML = nodeElement.outerHTML;
                            wbrElement.previousSibling.textContent = Constants.ZWSP;
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, range);
                            event.preventDefault();
                            return;
                        }
                        // 图片前有一个字符，在字符后删除
                        if (position.start === 1 &&
                            range.startContainer.textContent !== Constants.ZWSP &&  // 如果为 zwsp 需前移光标
                            !rangePreviousElement &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img")) {
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            const oldHTML = nodeElement.outerHTML;
                            wbrElement.previousSibling.textContent = Constants.ZWSP;
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, range);
                            event.preventDefault();
                            return;
                        }
                    }
                    // 代码块中空行 ⌘+Del 异常 https://ld246.com/article/1663166544901
                    if (nodeElement.classList.contains("code-block") && isOnlyMeta(event) &&
                        range.startContainer.nodeType === 3 && range.startContainer.textContent.substring(range.startOffset - 1, range.startOffset) === "\n") {
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                    // https://github.com/siyuan-note/siyuan/issues/9690
                    const inlineElement = hasClosestByTag(range.startContainer, "SPAN");
                    if (position.start === 2 && inlineElement &&
                        getSelectionOffset(inlineElement, protyle.wysiwyg.element, range).start === 1 &&
                        getSemanticMarkerPrefixLengthForNode(inlineElement.firstChild) > 0 &&
                        // 7.1 ctrl+g 后删除 https://github.com/siyuan-note/siyuan/issues/14290#issuecomment-2867478746
                        getSemanticInlineVisibleText(inlineElement) !== "" &&
                        // 需排除行内代码前有一个字符的情况
                        editElement.innerText.startsWith(Constants.ZWSP)) {
                        focusBlock(nodeElement);
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                    if (position.start === 1 && !inlineElement && editElement.innerText.startsWith(Constants.ZWSP) &&
                        // https://github.com/siyuan-note/siyuan/issues/12149
                        editElement.innerText.length > 1) {
                        setFirstNodeRange(editElement, range);
                        removeBlock(protyle, nodeElement, range, "Backspace");
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                }
            } else if (nodeElement.classList.contains("code-block") && editElement.textContent === "\n") {
                // 空代码块全选删除异常 https://github.com/siyuan-note/siyuan/issues/6706
                range.collapse(true);
                event.stopPropagation();
                event.preventDefault();
                return;
            } else if (selectText !== "") {
                const position = getSelectionOffset(editElement, protyle.wysiwyg.element, range);
                if (range.startOffset === 0 && range.endContainer.textContent.length === range.endOffset) {
                    // 图片后为空格，在空格后删除 https://github.com/siyuan-note/siyuan/issues/13949
                    // 图片前有一个字符，在字符后删除 https://github.com/siyuan-note/siyuan/issues/15911
                    const rangePreviousElement = hasPreviousSibling(range.startContainer) as HTMLElement;
                    const rangeNextElement = hasNextSibling(range.endContainer) as HTMLElement;
                    if ((rangePreviousElement && rangePreviousElement.nodeType === 1 && rangePreviousElement.classList.contains("img") &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img")) ||
                        (position.start === 0 &&
                            range.startContainer.textContent !== Constants.ZWSP &&  // 如果为 zwsp 需前移光标
                            !rangePreviousElement &&
                            rangeNextElement && rangeNextElement.nodeType === 1 && rangeNextElement.classList.contains("img"))) {
                        range.insertNode(document.createElement("wbr"));
                        const oldHTML = nodeElement.outerHTML;
                        range.deleteContents();
                        range.insertNode(document.createTextNode(Constants.ZWSP));
                        range.insertNode(document.createElement("wbr"));
                        updateTransaction(protyle, nodeElement, oldHTML);
                        focusByWbr(nodeElement, range);
                        event.preventDefault();
                        return;
                    }
                }
            }
        }

        // 软换行
        if (selectText === "" && matchHotKey("⇧↩", event)) {
            const trackedRangeInsertion = prepareTrackedRangeInsertion(protyle, range);
            try {
                if (softEnter(range, nodeElement, protyle, trackedRangeInsertion)) {
                    if (protyle.options.typewriterMode) {
                        scheduleCaretScroll(protyle, "down");
                    }
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
            } finally {
                endTrackedRangeInsertion(trackedRangeInsertion);
            }
        }

        // 代码块修改语言 https://github.com/siyuan-note/siyuan/issues/14126
        // 列表插入末尾子项 https://github.com/siyuan-note/siyuan/issues/11164
        if (selectText === "" && matchHotKey("⌥↩", event) && !isIncludesHotKey("⌥↩")) {
            const selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectElements.length === 0) {
                selectElements.push(nodeElement);
            }

            const languageElements: HTMLElement[] = [];
            selectElements.forEach(item => {
                if (item.classList.contains("code-block")) {
                    languageElements.push(item.querySelector(".protyle-action__language"));
                }
            });
            if (languageElements.length > 0) {
                protyle.toolbar.showCodeLanguage(protyle, languageElements);
            } else {
                addSubList(protyle, nodeElement, range);
            }
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        // 回车
        if (matchHotKey("↩", event) ||
            (matchHotKey("⇧↩", event) && nodeType === "NodeHeading")) {
            event.stopPropagation();
            event.preventDefault();
            const trackedRangeInsertion = prepareTrackedRangeInsertion(protyle, range);
            try {
                await enter(nodeElement, range, protyle, trackedRangeInsertion);
                if (protyle.options.typewriterMode) {
                    scheduleCaretScroll(protyle, "down");
                }
            } finally {
                endTrackedRangeInsertion(trackedRangeInsertion);
            }
            if (blockSelectionModeElement) {
                countBlockWord([], protyle);
            }
            return;
        }

        if (matchHotKey("⌘A", event)) {
            event.preventDefault();
            const selectedCurrentContent = selectAll(protyle, nodeElement, range);
            if (selectedCurrentContent && !protyle.lite &&
                !nodeElement.classList.contains("code-block") && !isMobile()) {
                showSelectAllTip();
            } else if (!selectedCurrentContent) {
                showSelectAllIncompleteTip(protyle);
            }
            return true;
        }

        /// #if !MOBILE
        if (commonHotkey(protyle, event, nodeElement)) {
            return true;
        }
        /// #endif

        if (matchHotKey(window.siyuan.config.keymap.editor.general.copyText, event)) {
            // 用于标识复制文本 *
            if (selectText !== "") {
                // 和复制块引用保持一致 https://github.com/siyuan-note/siyuan/issues/9093
                getContentByInlineHTML(range, (content) => {
                    writeText(`${content.trim()} ((${nodeElement.getAttribute("data-node-id")} "*"))`);
                });
            } else {
                const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
                if (selectElements.length > 0) {
                    selectElements[0].setAttribute("data-reftext", "true");
                    focusByRange(getEditorRange(nodeElement));
                    document.execCommand("copy");
                } else {
                    writeText(`((${nodeElement.getAttribute("data-node-id")} "*"))`);
                }
            }
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.attr, event)) {
            const topElement = getTopAloneElement(nodeElement);
            if (selectText === "") {
                const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
                let actionElement;
                if (selectElements.length === 1) {
                    actionElement = selectElements[0];
                } else {
                    actionElement = topElement;
                }
                openAttr(actionElement, "bookmark", protyle);
            } else {
                getContentByInlineHTML(range, (content) => {
                    const oldHTML = topElement.outerHTML;
                    const nameElement = topElement.lastElementChild.querySelector(".protyle-attr--name");
                    if (nameElement) {
                        nameElement.innerHTML = `<svg><use xlink:href="#iconN"></use></svg>${content.trim()}`;
                    } else {
                        topElement.lastElementChild.insertAdjacentHTML("afterbegin", `<div class="protyle-attr--name"><svg><use xlink:href="#iconN"></use></svg>${content.trim()}</div>`);
                    }
                    topElement.setAttribute("name", content.trim());
                    updateTransaction(protyle, topElement, oldHTML);
                });
            }
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.rename, event) && !protyle.disabled) {
            if (selectText === "") {
                const docInfoParam: BlockQueryRequestInput = {
                    id: protyle.block.rootID
                };
                if (isEncryptedBox(protyle.notebookId)) {
                    docInfoParam.notebook = protyle.notebookId;
                }
                fetchPost("/api/block/getDocInfo", docInfoParam, (response) => {
                    rename({
                        notebookId: protyle.notebookId,
                        path: protyle.path,
                        name: response.data.ial.title,
                        empty: response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true",
                        range,
                        type: "file",
                    });
                });
            } else {
                fetchPost("/api/filetree/renameDoc", {
                    notebook: protyle.notebookId,
                    path: protyle.path,
                    title: normalizeDocumentTitle(selectText),
                });
            }
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        const isNewNameFile = matchHotKey(window.siyuan.config.keymap.editor.general.newNameFile, event);
        if (isNewNameFile || matchHotKey(window.siyuan.config.keymap.editor.general.newNameSettingFile, event)) {
            newFileBySelectRange(protyle, range, isNewNameFile ? "subDoc" : "configured");
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.newContentFile, event)) {
            newFileContentBySelect(protyle);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.alignLeft, event)) {
            const imgSelectElements = nodeElement.querySelectorAll(".img--select");
            if (imgSelectElements.length > 0) {
                alignImgLeft(protyle, nodeElement, Array.from(imgSelectElements), nodeElement.getAttribute("data-node-id"), nodeElement.outerHTML);
            } else {
                let selectElements: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
                if (selectElements.length === 0 && !range.collapsed) {
                    selectElements = getBlockElementsByRange(range);
                }
                if (selectElements.length === 0) {
                    selectElements = [nodeElement];
                }
                updateBatchTransaction(selectElements, protyle, (e: HTMLElement) => {
                    if (e.classList.contains("av")) {
                        e.style.justifyContent = "";
                    } else {
                        e.style.textAlign = "left";
                    }
                });
            }
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.alignCenter, event)) {
            const imgSelectElements = nodeElement.querySelectorAll(".img--select");
            if (imgSelectElements.length > 0) {
                alignImgCenter(protyle, nodeElement, Array.from(imgSelectElements), nodeElement.getAttribute("data-node-id"), nodeElement.outerHTML);
            } else {
                let selectElements: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
                if (selectElements.length === 0 && !range.collapsed) {
                    selectElements = getBlockElementsByRange(range);
                }
                if (selectElements.length === 0) {
                    selectElements = [nodeElement];
                }
                updateBatchTransaction(selectElements, protyle, (e: HTMLElement) => {
                    if (e.classList.contains("av")) {
                        e.style.justifyContent = "center";
                    } else {
                        e.style.textAlign = "center";
                    }
                });
            }
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.alignRight, event)) {
            let selectElements: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectElements.length === 0 && !range.collapsed) {
                selectElements = getBlockElementsByRange(range);
            }
            if (selectElements.length === 0) {
                selectElements = [nodeElement];
            }
            updateBatchTransaction(selectElements, protyle, (e: HTMLElement) => {
                if (e.classList.contains("av")) {
                    e.style.justifyContent = "flex-end";
                } else {
                    e.style.textAlign = "right";
                }
            });
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.rtl, event)) {
            let selectElements: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectElements.length === 0) {
                selectElements = [nodeElement];
            }
            updateBatchTransaction(selectElements, protyle, (e: HTMLElement) => {
                e.style.direction = "rtl";
            });
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.ltr, event)) {
            let selectElements: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectElements.length === 0) {
                selectElements = [nodeElement];
            }
            updateBatchTransaction(selectElements, protyle, (e: HTMLElement) => {
                e.style.direction = "ltr";
            });
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        // esc
        if (event.key === "Escape") {
            if (formatPainter.deactivate()) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (event.repeat) {
                // https://github.com/siyuan-note/siyuan/issues/12989
                const cardElement = hasClosestByClassName(range.startContainer, "card__main", true);
                if (cardElement && document.activeElement && document.activeElement.classList.contains("protyle-wysiwyg")) {
                    (cardElement.querySelector(".card__action:not(.fn__none) button:not([disabled])") as HTMLElement).focus();
                    hideElements(["select"], protyle);
                }
            } else {
                if (isCrossBlock) {
                    hideElements(["toolbar", "hint", "util", "select"], protyle);
                    selectBlocksByRange(protyle, range);
                } else if (!protyle.toolbar.element.classList.contains("fn__none") ||
                    !protyle.hint.element.classList.contains("fn__none") ||
                    !protyle.toolbar.subElement.classList.contains("fn__none")) {
                    hideElements(["toolbar", "hint", "util"], protyle);
                    protyle.hint.enableExtend = false;
                    protyle.hint.hashTagSearchElement = undefined;
                } else if (!window.siyuan.menus.menu.element.classList.contains("fn__none")) {
                    // 防止 ESC 时选中当前块
                    window.siyuan.menus.menu.remove(true);
                } else if (blockSelectionModeElement) {
                    clearBlockSelectionMode(protyle.wysiwyg.element, true);
                    countBlockWord([], protyle);
                } else if (nodeElement.classList.contains(BLOCK_SELECTION_CLASS)) {
                    hideElements(["select"], protyle);
                    countBlockWord([], protyle);
                } else {
                    hideElements(["select"], protyle);
                    range.collapse(false);
                    setBlockSelectionModeElement(protyle.wysiwyg.element, nodeElement);
                    countBlockWord([nodeElement.getAttribute("data-node-id")], protyle);
                }
            }
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        // h1 - h6 hotkey
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.paragraph, event)) {
            if (turnCrossBlockRangeInto("Blocks2Ps")) {
                return true;
            }
            const selectsElement = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectsElement.length === 0) {
                selectsElement.push(nodeElement);
            }
            if (selectsElement.length > 1) {
                turnsIntoTransaction({
                    protyle,
                    nodeElement: selectsElement[0],
                    type: "Blocks2Ps",
                });
            } else {
                const type = selectsElement[0].getAttribute("data-type");
                if (type === "NodeHeading" || isListHeadingContainer(selectsElement[0])) {
                    turnsIntoTransaction({
                        protyle,
                        nodeElement: selectsElement[0],
                        type: "Blocks2Ps",
                    });
                } else if (type === "NodeBlockquote") {
                    turnsOneInto({
                        protyle,
                        nodeElement: selectsElement[0],
                        id: selectsElement[0].getAttribute("data-node-id"),
                        type: "CancelBlockquote",
                    });
                } else if (type === "NodeCallout") {
                    turnsOneInto({
                        protyle,
                        nodeElement: selectsElement[0],
                        id: selectsElement[0].getAttribute("data-node-id"),
                        type: "CancelCallout",
                    });
                }
            }
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading1, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 1)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 1
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading2, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 2)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 2
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading3, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 3)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 3
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading4, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 4)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 4
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading5, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 5)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 5
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.heading.heading6, event)) {
            if (turnCrossBlockRangeInto("Blocks2Hs", 6)) {
                return true;
            }
            turnsIntoTransaction({
                protyle,
                nodeElement,
                type: "Blocks2Hs",
                level: 6
            });
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.insert.code, event) &&
            !["NodeCodeBlock", "NodeHeading", "NodeTable"].includes(nodeType) &&
            !isInEmbedBlock(nodeElement)) {
            if (turnParagraphIntoCode(protyle, nodeElement)) {
                event.preventDefault();
                event.stopPropagation();
                return true;
            }
        }

        // toolbar action
        const tableSelectElement = nodeType === "NodeTable" ?
            nodeElement.querySelector(".table__select") as HTMLElement : undefined;
        if (tableSelectElement?.clientHeight > 0) {
            const selectedCellElements: HTMLTableCellElement[] = [];
            nodeElement.querySelectorAll("th, td").forEach((item: HTMLTableCellElement) => {
                if (!item.classList.contains("fn__none") && isIncludeCell({
                    tableSelectElement,
                    item,
                })) {
                    selectedCellElements.push(item);
                }
            });
            if (applyTableCellStyleHotkey(protyle, selectedCellElements, event, () => {
                tableSelectElement.removeAttribute("style");
            })) {
                protyle.wysiwyg.preventKeyup = true;
                return true;
            }
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.insert.lastUsed, event)) {
            protyle.toolbar.range = range;
            const selectElements: Element[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
            if (selectText === "" && selectElements.length === 0) {
                selectElements.push(nodeElement);
            }
            fontEvent(protyle, selectElements);
            event.stopPropagation();
            event.preventDefault();
            return;
        }

        if (!event.repeat && !event.isComposing &&
            matchHotKey(window.siyuan.config.keymap.editor.insert.flashcardClozeCards, event) &&
            protyle.toolbar.getFlashcardClozeBlock(protyle, range)) {
            protyle.toolbar.createFlashcardCloze(protyle, range);
            hideElements(["toolbar"], protyle);
            event.preventDefault();
            event.stopPropagation();
            protyle.wysiwyg.preventKeyup = true;
            return true;
        }
        if ((!nodeElement.classList.contains("code-block") || isCrossBlock) && !event.repeat) {
            let findToolbar = false;
            protyle.options.toolbar.find((menuItem: IMenuItem) => {
                if (menuItem.name === "ai") {
                    return false;
                }
                if (matchHotKey(getToolbarHotkey(menuItem), event)) {
                    // 设置 lastHTMLs 会导致  protyle.toolbar.range 和 range 不一致，需重置一下 https://github.com/siyuan-note/siyuan/issues/10933
                    protyle.toolbar.range = range;
                    if (menuItem.name === "text") {
                        protyle.toolbar.rangePosition = getSelectionPosition(nodeElement, range, true);
                    }
                    if (["block-ref"].includes(menuItem.name) && protyle.toolbar.range.toString() === "") {
                        return true;
                    }
                    findToolbar = true;
                    if (["a", "block-ref", "inline-math", "inline-memo", "text"].includes(menuItem.name)) {
                        protyle.toolbar.element.querySelector(`[data-type="${menuItem.name}"]`).dispatchEvent(
                            new CustomEvent("click", {detail: {openOnly: menuItem.name === "text"}}));
                    } else if (Constants.INLINE_TYPE.includes(menuItem.name)) {
                        protyle.toolbar.setInlineMark(protyle, menuItem.name, "range");
                    } else if (menuItem.click) {
                        menuItem.click(protyle.getInstance());
                    }
                    return true;
                }
            });
            if (findToolbar) {
                event.preventDefault();
                event.stopPropagation();
                protyle.wysiwyg.preventKeyup = true;
                return true;
            }
        }
        const isListOutdent = matchHotKey(window.siyuan.config.keymap.editor.list.outdent, event);
        const isListIndent = matchHotKey(window.siyuan.config.keymap.editor.list.indent, event);
        const rangeListItemElements = (isListOutdent || isListIndent) && isCrossBlock && selectText !== "" ?
            getRangeListItemElements(protyle.wysiwyg.element, range) : [];
        const rangeListItemFocusContext = rangeListItemElements.length > 0 ?
            getUndoFocusContext(protyle.wysiwyg.element, range, true) : undefined;
        if (isListOutdent) {
            const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
            if (selectElements.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                if (isContinuousBlockSelection(Array.from(selectElements)) &&
                    (selectElements[0].classList.contains("li") || selectElements[0].parentElement.classList.contains("li"))) {
                    await listOutdent(protyle, Array.from(selectElements), range);
                }
                return true;
            } else if (rangeListItemElements.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                await listOutdent(protyle, rangeListItemElements, range);
                if (rangeListItemFocusContext) {
                    restoreFocusContext(protyle, rangeListItemFocusContext);
                }
                return true;
            } else if (nodeElement.parentElement.classList.contains("li") && nodeType !== "NodeCodeBlock") {
                event.preventDefault();
                event.stopPropagation();
                await listOutdent(protyle, [nodeElement.parentElement], range);
                return true;
            }
        }

        if (isListIndent) {
            const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
            if (selectElements.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                if (isContinuousBlockSelection(Array.from(selectElements)) &&
                    (selectElements[0].classList.contains("li") || selectElements[0].parentElement.classList.contains("li"))) {
                    await listIndent(protyle, Array.from(selectElements), range);
                }
                return true;
            } else if (rangeListItemElements.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                await listIndent(protyle, rangeListItemElements, range);
                if (rangeListItemFocusContext) {
                    restoreFocusContext(protyle, rangeListItemFocusContext);
                }
                return true;
            } else if (nodeElement.parentElement.classList.contains("li") && nodeType !== "NodeCodeBlock") {
                event.preventDefault();
                event.stopPropagation();
                await listIndent(protyle, [nodeElement.parentElement], range);
                return true;
            }
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.insert.mindmap, event)) {
            event.preventDefault();
            event.stopPropagation();
            if (isProtyleListItemFragment(protyle) || isInEmbedBlock(nodeElement)) {
                return;
            }
            const selected = Array.from(protyle.wysiwyg.element.querySelectorAll<HTMLElement>(".protyle-wysiwyg--select"));
            if (selected.length > 1) {
                return;
            }
            const target = selected[0] || nodeElement;
            const list = getAppendListContext(target, protyle.wysiwyg.element)?.listElement;
            if (target.dataset.type === "NodeMindmap" || list?.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP) === "1") {
                return;
            }
            if (list) {
                hideElements(["select"], protyle);
                await toggleListMindmap(protyle, list);
            } else {
                if (selected.length === 1) {
                    focusBlock(target);
                    hideElements(["select"], protyle);
                }
                protyle.hint.fillCommand(`- ${Lute.Caret}\n{: ${Constants.CUSTOM_SY_LIST_MINDMAP}="1"}`, protyle);
            }
            return;
        }
        const calloutPreset = CALLOUT_PRESETS.find(item =>
            matchHotKey(window.siyuan.config.keymap.editor.insert[item.id], event));
        if (calloutPreset && !isInEmbedBlock(nodeElement)) {
            event.preventDefault();
            event.stopPropagation();
            await handleCalloutShortcut(protyle, nodeElement, range, calloutPreset, blockSelectionModeElement);
            return;
        }
        const isMatchList = matchHotKey(window.siyuan.config.keymap.editor.insert.list, event);
        const isMatchCheck = matchHotKey(window.siyuan.config.keymap.editor.insert.check, event);
        const isMatchOList = matchHotKey(window.siyuan.config.keymap.editor.insert["ordered-list"], event);
        const isMatchQuote = matchHotKey(window.siyuan.config.keymap.editor.insert.quote, event);
        if ((isMatchList || isMatchOList || isMatchCheck) && isProtyleListItemFragment(protyle)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if ((isMatchList || isMatchOList || isMatchCheck || isMatchQuote) && !isInEmbedBlock(nodeElement)) {
            const rangeElements = isCrossBlock && selectText !== "" ? getBlockElementsByRange(range) : [];
            if (rangeElements.length > 1 && !rangeElements.some(item => item.classList.contains("li"))) {
                const rangeElementGroups: Element[][] = [];
                rangeElements.forEach(item => {
                    const group = rangeElementGroups[rangeElementGroups.length - 1];
                    const previousElement = group?.[group.length - 1];
                    if (previousElement?.parentElement === item.parentElement &&
                        getNextBlockSibling(previousElement) === item) {
                        group.push(item);
                    } else {
                        rangeElementGroups.push([item]);
                    }
                });
                const focusContext = getUndoFocusContext(protyle.wysiwyg.element, range, true);
                event.preventDefault();
                event.stopPropagation();
                await turnsIntoGroupsTransaction({
                    protyle,
                    selectsElementGroups: rangeElementGroups,
                    type: isMatchQuote ? "Blocks2Blockquote" :
                        (isMatchCheck ? "Blocks2TLs" : (isMatchList ? "Blocks2ULs" : "Blocks2OLs")),
                });
                if (focusContext) {
                    restoreFocusContext(protyle, focusContext);
                }
                return;
            }
            const selectsElement = getBlockOperationElements(protyle.wysiwyg.element, blockSelectionModeElement);
            const hasBlockSelection = selectsElement.length > 0;
            if (!hasBlockSelection) {
                selectsElement.push(nodeElement);
            }
            if (selectsElement.length === 1) {
                const subType = selectsElement[0].dataset.subtype;
                const type = selectsElement[0].dataset.type;
                if (!isMatchQuote && shouldIgnoreListShortcut(hasBlockSelection, type)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (isMatchQuote) {
                    const blockquoteContext = hasBlockSelection ? undefined :
                        getBlockquoteContext(selectsElement[0], protyle.wysiwyg.element);
                    if (hasBlockSelection && type === "NodeBlockquote") {
                        turnsOneInto({
                            protyle,
                            nodeElement: selectsElement[0],
                            id: selectsElement[0].dataset.nodeId,
                            type: "CancelBlockquote",
                        });
                    } else if (blockquoteContext && shouldCancelBlockquote(blockquoteContext)) {
                        const focusRange = range.cloneRange();
                        focusRange.collapse(true);
                        focusRange.insertNode(document.createElement("wbr"));
                        turnsOneInto({
                            protyle,
                            nodeElement: blockquoteContext.blockquoteElement,
                            id: blockquoteContext.blockquoteElement.dataset.nodeId,
                            type: "CancelBlockquote",
                        });
                    } else if (blockquoteContext) {
                        insertEmptyBlockquote(protyle, blockquoteContext.childElement);
                    } else if (["NodeHeading", "NodeParagraph", "NodeList"].includes(type)) {
                        turnsIntoOneTransaction({
                            protyle,
                            selectsElement,
                            type: "Blocks2Blockquote"
                        });
                    } else {
                        protyle.hint.fillCommand(">" + Lute.Caret, protyle);
                    }
                } else {
                    const targetSubtype: TListSubtype = isMatchCheck ? "t" : (isMatchList ? "u" : "o");
                    const listContext = hasBlockSelection ? undefined :
                        getListContext(selectsElement[0], protyle.wysiwyg.element);
                    if (type === "NodeMindmap" || type === "NodeList" &&
                        selectsElement[0].getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP) === "1") {
                        turnsOneInto({
                            protyle,
                            nodeElement: selectsElement[0],
                            id: selectsElement[0].dataset.nodeId,
                            type: getListConversionType("u", targetSubtype) || getListConversionType("o", "u"),
                        });
                    } else if (listContext) {
                        const isListItemFocused = Boolean(protyle.block.showAll &&
                            protyle.block.id === listContext.listItemElement.dataset.nodeId);
                        const action = getListShortcutAction(listContext, targetSubtype,
                            isEmptyParagraph(listContext.childElement),
                            isListItemFocused);
                        if (action === "cancelList" || action === "convertList") {
                            const conversionType = action === "convertList" ?
                                getListConversionType(listContext.subtype, targetSubtype) : "CancelList";
                            if (listContext.listElement && conversionType) {
                                const focusRange = range.cloneRange();
                                focusRange.collapse(true);
                                focusRange.insertNode(document.createElement("wbr"));
                                turnsOneInto({
                                    protyle,
                                    nodeElement: listContext.listElement,
                                    id: listContext.listElement.dataset.nodeId,
                                    type: conversionType,
                                });
                            }
                        } else if (action === "insertListItem") {
                            await insertEmptyListItem(protyle, listContext.listItemElement, range);
                        } else if (action === "convertChildToList") {
                            turnsIntoOneTransaction({
                                protyle,
                                selectsElement: [listContext.childElement],
                                type: isMatchCheck ? "Blocks2TLs" : (isMatchList ? "Blocks2ULs" : "Blocks2OLs")
                            });
                        } else {
                            insertEmptyChildList(protyle, listContext.childElement, targetSubtype, range);
                        }
                    } else if (type === "NodeParagraph") {
                        turnsIntoOneTransaction({
                            protyle,
                            selectsElement,
                            type: isMatchCheck ? "Blocks2TLs" : (isMatchList ? "Blocks2ULs" : "Blocks2OLs")
                        });
                    } else if (type === "NodeList") {
                        const id = selectsElement[0].dataset.nodeId;
                        const currentSubtype = ["u", "o", "t"].includes(subType) ?
                            subType as TListSubtype : undefined;
                        const conversionType = currentSubtype ?
                            getListConversionType(currentSubtype, targetSubtype) : undefined;
                        if (currentSubtype === targetSubtype) {
                            turnsOneInto({
                                protyle,
                                nodeElement: selectsElement[0],
                                id,
                                type: "CancelList",
                            });
                        } else if (conversionType) {
                            turnsOneInto({
                                protyle,
                                nodeElement: selectsElement[0],
                                id,
                                type: conversionType,
                            });
                        }
                    } else {
                        protyle.hint.fillCommand((isMatchCheck ? "- [ ] " : (isMatchList ? "- " : "1. ")) + Lute.Caret, protyle);
                    }
                }
            } else {
                let isList = false;
                let isContinue = false;
                selectsElement.find((item, index) => {
                    if (item.classList.contains("li")) {
                        isList = true;
                        return true;
                    }
                    if (item.nextElementSibling && selectsElement[index + 1] &&
                        item.nextElementSibling === selectsElement[index + 1]) {
                        isContinue = true;
                    } else if (index !== selectsElement.length - 1) {
                        isContinue = false;
                        return true;
                    }
                });
                if (!isList && isContinue) {
                    turnsIntoOneTransaction({
                        protyle,
                        selectsElement,
                        type: isMatchQuote ? "Blocks2Blockquote" : (isMatchCheck ? "Blocks2TLs" : (isMatchList ? "Blocks2ULs" : "Blocks2OLs"))
                    });
                }
            }
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.insert.table, event) &&
            !isInEmbedBlock(nodeElement)) {
            protyle.hint.fillCommand(`| ${Lute.Caret} |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |`, protyle);
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.list.prependListItem, event) &&
            !isInEmbedBlock(nodeElement) && getAppendListContext(nodeElement, protyle.wysiwyg.element)) {
            void prependListItem(protyle, nodeElement, range);
            event.preventDefault();
            event.stopPropagation();
            return true;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.list.appendListItem, event) &&
            !isInEmbedBlock(nodeElement) && getAppendListContext(nodeElement, protyle.wysiwyg.element)) {
            void appendListItem(protyle, nodeElement, range);
            event.preventDefault();
            event.stopPropagation();
            return true;
        }

        const isTaskCompletionToggle = matchHotKey(window.siyuan.config.keymap.editor.list.taskCompletionToggle, event);
        if (isTaskCompletionToggle || matchHotKey(window.siyuan.config.keymap.editor.list.checkToggle, event)) {
            const taskItemElement = hasClosestByAttribute(range.startContainer, "data-subtype", "t");
            if (!taskItemElement) {
                return;
            }
            if (isTaskCompletionToggle) {
                toggleTaskListItem(protyle, taskItemElement);
            } else {
                cycleTaskListItemStatus(protyle, taskItemElement);
            }
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.insertBefore, event)) {
            const insertion = getBlockInsertionContext(editorElement, nodeElement, "beforebegin", blockSelectionModeElement);
            if (insertion.allowed) {
                // https://github.com/siyuan-note/siyuan/issues/14290#issuecomment-2846594701
                nodeElement.querySelector(".img--select")?.classList.remove("img--select");
                insertEmptyBlock(protyle, "beforebegin", insertion.target);
                event.preventDefault();
                return true;
            }
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.insertAfter, event)) {
            const insertion = getBlockInsertionContext(editorElement, nodeElement, "afterend", blockSelectionModeElement);
            if (insertion.allowed) {
                nodeElement.querySelector(".img--select")?.classList.remove("img--select");
                insertEmptyBlock(protyle, "afterend", insertion.target);
                event.preventDefault();
                event.stopPropagation();
                return true;
            }
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.insertSuperBlockLeft, event) &&
            !isInEmbedBlock(nodeElement)) {
            insertEmptySuperBlockColumn(protyle, "left");
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.insertSuperBlockRight, event) &&
            !isInEmbedBlock(nodeElement)) {
            insertEmptySuperBlockColumn(protyle, "right");
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.jumpToParentNext, event)) {
            jumpToParent(protyle, nodeElement, "next");
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.jumpToParent, event)) {
            jumpToParent(protyle, nodeElement, "parent");
            event.preventDefault();
            event.stopPropagation();
            return true;
        }
        if (matchHotKey(window.siyuan.config.keymap.editor.general.jumpToParentPrev, event)) {
            jumpToParent(protyle, nodeElement, "previous");
            event.preventDefault();
            event.stopPropagation();
            return true;
        }

        if (move) {
            event.preventDefault();
            event.stopPropagation();
            move(protyle, nodeElement, range);
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.vLayout, event)) {
            event.preventDefault();
            event.stopPropagation();
            const selectsElement = getSuperBlockSelectElements();
            if (selectsElement.length === 1 && selectsElement[0].getAttribute("data-type") === "NodeSuperBlock") {
                if (selectsElement[0].getAttribute("data-sb-layout") === "col") {
                    const oldHTML = selectsElement[0].outerHTML;
                    selectsElement[0].setAttribute("data-sb-layout", "row");
                    selectsElement[0].setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                    updateTransaction(protyle, selectsElement[0], oldHTML);
                } else {
                    range.insertNode(document.createElement("wbr"));
                    const sbData = await cancelSB(protyle, selectsElement[0]);
                    transaction(protyle, sbData.doOperations, sbData.undoOperations);
                    focusByWbr(protyle.wysiwyg.element, range);
                }
                return;
            }
            if (selectsElement.length < 2 || selectsElement.some(item => item.classList.contains("li"))) {
                return;
            }
            turnsIntoOneTransaction({
                protyle, selectsElement,
                type: "BlocksMergeSuperBlock",
                level: "row"
            });
            return;
        }

        if (matchHotKey(window.siyuan.config.keymap.editor.general.hLayout, event)) {
            event.preventDefault();
            event.stopPropagation();
            const selectsElement = getSuperBlockSelectElements();
            if (selectsElement.length === 1 && selectsElement[0].getAttribute("data-type") === "NodeSuperBlock") {
                if (selectsElement[0].getAttribute("data-sb-layout") === "row") {
                    const oldHTML = selectsElement[0].outerHTML;
                    selectsElement[0].setAttribute("data-sb-layout", "col");
                    selectsElement[0].setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                    updateTransaction(protyle, selectsElement[0], oldHTML);
                } else {
                    range.insertNode(document.createElement("wbr"));
                    const sbData = await cancelSB(protyle, selectsElement[0]);
                    transaction(protyle, sbData.doOperations, sbData.undoOperations);
                    focusByWbr(protyle.wysiwyg.element, range);
                }
                return;
            }
            if (selectsElement.length < 2 || selectsElement.some(item => item.classList.contains("li"))) {
                return;
            }
            turnsIntoOneTransaction({
                protyle, selectsElement,
                type: "BlocksMergeSuperBlock",
                level: "col"
            });
            return;
        }

        if (!event.repeat && matchHotKey(window.siyuan.config.keymap.editor.general.ai, event)) {
            event.preventDefault();
            event.stopPropagation();
            if (!range.collapsed && protyle.wysiwyg.element.contains(range.startContainer) &&
                protyle.wysiwyg.element.contains(range.endContainer)) {
                AIActions([], protyle, range.cloneRange());
            } else {
                let selectsElement: HTMLElement[] = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
                if (selectsElement.length === 0) {
                    selectsElement = [nodeElement];
                }
                AIActions(selectsElement, protyle);
            }
            return;
        }

        if (!event.repeat && matchHotKey(window.siyuan.config.keymap.editor.general.aiWriting, event)) {
            event.preventDefault();
            event.stopPropagation();
            AIChat(protyle, nodeElement);
            return;
        }

        if (!event.repeat && matchHotKey(window.siyuan.config.keymap.editor.general.openInNewTab, event)) {
            event.preventDefault();
            event.stopPropagation();
            const blockPanel = window.siyuan.blockPanels.find(item => {
                if (item.element.contains(nodeElement)) {
                    return true;
                }
            });
            const id = nodeElement.getAttribute("data-node-id");
            checkReferenceFold(id, (zoomIn, action) => {
                openFileById({
                    app: protyle.app,
                    id,
                    action,
                    zoomIn,
                    openNewTab: true
                });
                blockPanel.destroy();
            });
            return;
        }

        // tab 需等待 list 和 table 处理完成
        if (event.key === "Tab" && isNotCtrl(event) && !event.altKey) {
            event.preventDefault();
            // 跨块替换需合并末尾文本块，并保留块引用确认和撤销信息。
            if (!range.collapsed && endElement && nodeElement !== endElement) {
                if (!event.shiftKey) {
                    await removeCrossBlockRange(protyle, range, nodeElement, endElement, false, {
                        text: window.siyuan.config.editor.codeTabSpaces === 0 ? "\t" :
                            "".padStart(window.siyuan.config.editor.codeTabSpaces, " "),
                    });
                }
                return true;
            }
            let tabNodeElement = nodeElement;
            let tabRange = range;
            if (blockSelectionModeElement && !event.shiftKey) {
                tabNodeElement = blockSelectionModeElement;
                if (!tabNodeElement.contains(tabRange.startContainer)) {
                    focusBlock(tabNodeElement);
                    tabRange = getEditorRange(protyle.wysiwyg.element);
                }
                const editingBlockElement = hasClosestBlock(tabRange.startContainer);
                if (editingBlockElement) {
                    tabNodeElement = editingBlockElement;
                    setInsertWbrHTML(editingBlockElement, tabRange, protyle);
                    protyle.wysiwyg.preventKeyup = true;
                }
                clearBlockSelectionMode(protyle.wysiwyg.element, true);
                countBlockWord([], protyle);
            }
            if (tabNodeElement.getAttribute("data-type") === "NodeCodeBlock") {
                tabCodeBlock(protyle, tabNodeElement, tabRange, event.shiftKey);
                return true;
            }
            if (!event.shiftKey) {
                document.execCommand("insertHTML", false, window.siyuan.config.editor.codeTabSpaces === 0 ? "\t" : "".padStart(window.siyuan.config.editor.codeTabSpaces, " "));
                return true;
            }
        }

        if (event.key === "ContextMenu") {
            const rangePosition = getSelectionPosition(nodeElement, range);
            protyle.wysiwyg.element.dispatchEvent(new CustomEvent("contextmenu", {
                detail: {
                    target: nodeElement,
                    y: rangePosition.top + 8,
                    x: rangePosition.left
                }
            }));
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        /// #if !MOBILE
        const refElement = hasClosestByAttribute(range.startContainer, "data-type", "block-ref");
        if (refElement) {
            const id = refElement.getAttribute("data-id");
            if (matchHotKey(window.siyuan.config.keymap.editor.general.openBy, event)) {
                checkReferenceFold(id, (zoomIn, action, isRoot) => {
                    if (!isRoot) {
                        action.push(Constants.CB_GET_HL);
                    }
                    openFileById({
                        app: protyle.app,
                        id,
                        action,
                        zoomIn,
                        scrollPosition: "start"
                    });
                });
                event.preventDefault();
                event.stopPropagation();
                return true;
            } else if (matchHotKey(window.siyuan.config.keymap.editor.general.refTab, event)) {
                // 打开块引和编辑器中引用、反链、书签中点击事件需保持一致，都加载上下文
                checkReferenceFold(id, (zoomIn) => {
                    openFileById({
                        app: protyle.app,
                        id,
                        action: zoomIn ? [Constants.CB_GET_HL, Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL],
                        keepCursor: true,
                        zoomIn,
                        scrollPosition: "start"
                    });
                });
                event.preventDefault();
                event.stopPropagation();
                return true;
            } else if (matchHotKey(window.siyuan.config.keymap.editor.general.insertRight, event)) {
                checkReferenceFold(id, (zoomIn, action, isRoot) => {
                    if (!isRoot) {
                        action.push(Constants.CB_GET_HL);
                    }
                    openFileById({
                        app: protyle.app,
                        id,
                        position: "right",
                        action,
                        zoomIn,
                        scrollPosition: "start"
                    });
                });
                event.preventDefault();
                event.stopPropagation();
                return true;
            } else if (matchHotKey(window.siyuan.config.keymap.editor.general.insertBottom, event)) {
                checkReferenceFold(id, (zoomIn, action, isRoot) => {
                    if (!isRoot) {
                        action.push(Constants.CB_GET_HL);
                    }
                    openFileById({
                        app: protyle.app,
                        id,
                        position: "bottom",
                        action,
                        zoomIn,
                        scrollPosition: "start"
                    });
                });
                event.preventDefault();
                event.stopPropagation();
                return true;
            } else if (matchHotKey(window.siyuan.config.keymap.editor.general.refPopover, event)) {
                // open popover
                window.siyuan.blockPanels.push(new BlockPanel({
                    app: protyle.app,
                    isBacklink: false,
                    targetElement: refElement,
                    refDefs: [{refID: id}]
                }));
                event.preventDefault();
                event.stopPropagation();
                return true;
            }
        }
        /// #endif

        if (matchHotKey("⇧⌘V", event)) {
            event.returnValue = false;
            event.preventDefault();
            event.stopPropagation();
            beforePaste(protyle, nodeElement);
            pasteAsPlainText(protyle);
            return;
        }

        /// #if !BROWSER
        if (matchHotKey(window.siyuan.config.keymap.editor.general.showInFolder, event)) {
            const aElement = hasClosestByAttribute(range.startContainer, "data-type", "a");
            if (aElement) {
                const linkAddress = aElement.getAttribute("data-href");
                if (isLocalPath(linkAddress)) {
                    openBy(linkAddress, "folder");
                    event.preventDefault();
                    event.stopPropagation();
                }
            }
            return;
        }
        /// #endif

        if (matchHotKey(window.siyuan.config.keymap.editor.general.openBy, event)) {
            const aElement = hasClosestByAttribute(range.startContainer, "data-type", "a");
            if (aElement) {
                openLink(protyle.app, aElement.getAttribute("data-href"), event);
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            const fileElement = hasClosestByAttribute(range.startContainer, "data-type", "file-annotation-ref");
            if (fileElement) {
                const fileIds = fileElement.getAttribute("data-id").split("/");
                const linkAddress = `assets/${fileIds[1]}`;
                openLink(protyle.app, linkAddress, undefined, false);
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            return;
        }

        // 和自定义 alt+shift+左/右 冲突，降低优先级  https://github.com/siyuan-note/siyuan/issues/14638
        if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
            const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
            if (selectElements.length > 0) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            if (!range.toString()) {
                if (event.key === "ArrowRight" && isEndOfBlock(range) && !isIncludesHotKey("⌥⇧→")) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const nodeEditableElement = getContenteditableElement(nodeElement);
                const position = getSelectionOffset(nodeEditableElement, protyle.wysiwyg.element, range);
                if (position.start === 0 && range.startOffset === 0 && event.key === "ArrowLeft" && !isIncludesHotKey("⌥⇧←")) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }
        }

        // 置于最后，太多快捷键会使用到选中元素
        if (isNotCtrl(event) && event.key !== "Backspace" && event.key !== "Escape" && event.key !== "Delete" &&
            !event.shiftKey && !event.altKey && event.key !== "Enter" && event.key !== "Process") {
            hideElements(["select"], protyle);
            if (blockSelectionModeElement) {
                clearBlockSelectionMode(protyle.wysiwyg.element, true);
                countBlockWord([], protyle);
            }
        }

        if (matchHotKey("⌘B", event) || matchHotKey("⌘I", event) || matchHotKey("⌘U", event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
    });
};
