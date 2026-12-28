import {markClosedTag, retargetEditedTag} from "../util/tagReference";
import {restoreFlashcardV2Badges} from "../../card/flashcardV2Badge";
import {renderImageActions} from "../render/imageActions";
import {focusBlock, focusByOffset, focusByWbr, getEditorRange} from "../util/selection";
import {getSelectionOffset} from "../util/selectionOffsets";
import {Constants} from "../../constants";
import dayjs from "dayjs";
import {transaction, turnsIntoOneTransaction, turnsOneInto, updateTransaction, wrapBlockInBlockquote} from "./transaction";
import {mathRender} from "../render/mathRender";
import {highlightRender} from "../render/highlightRender";
import {renderTableCellRichElements} from "../render/tableCellRich";
import {restoreInlineElementBoundaryHTML} from "../util/inlineElementBoundary";
import {suspendLongTextRuns} from "../util/longTextWrap";
import {getTableCellRichContext} from "../util/tableCellRichContext";
import {
    fixAdjacentTags,
    getContenteditableElement,
    getNextBlockSibling,
    getParentBlock,
    getPreviousBlockSibling,
    hasNextSibling,
    hasPreviousSibling,
    isNotEditBlock
} from "./getBlock";
import {genEmptyBlock} from "../../block/util";
import {blockRender} from "../render/blockRender";
import {hideElements} from "../ui/hideElements";
import {hasClosestBlock, hasClosestByAttribute, hasClosestByClassName} from "../util/hasClosest";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {headingTurnIntoList, turnIntoTaskList} from "./turnIntoList";
import {updateAVName} from "../render/av/action";
import {setFold} from "../util/blockFold";
import {nbsp2space} from "../util/normalizeText";
import {getBlockquoteContext, isBlockquoteMarker, shouldCancelBlockquote} from "./blockquote";
import {
    getSemanticMarkerPrefixLengthForNode,
    hasSemanticInlineType,
    normalizeSemanticInlineElements,
    removeEmptySemanticInlineElement
} from "../util/inlineElementMarker";
import {normalizeInlineFontFamilyStyle} from "../toolbar/fontFamilyCore";
import {sanitizeKernelHTML} from "../../util/hostCapabilities";
import {isProtyleListItemFirstParagraph} from "../runtimeCapabilities";
import {isMobile} from "../../util/functions";
import {scheduleCaretScroll} from "./caretScroll";

interface IInputOperations {
    doOperations: IOperation[];
    undoOperations: IOperation[];
    undoContext?: Record<string, string>;
}

interface IInputSuperBlockOperations extends IInputOperations {
    parentID: string;
    previousID?: string;
}

const updateGutterAfterInput = (protyle: IProtyle, blockElement: HTMLElement) => {
    if (!isMobile()) {
        hideElements(["gutter"], protyle);
    } else if (protyle.gutter && !protyle.gutter.element.classList.contains("fn__none")) {
        protyle.gutter.render(protyle, blockElement);
    }
};

const normalizeInlineFontFamilyStyles = (element: ParentNode) => {
    element.querySelectorAll<HTMLElement>("span[style]").forEach(item => {
        const fontFamily = item.style.fontFamily;
        const normalizedFontFamily = normalizeInlineFontFamilyStyle(fontFamily);
        if (normalizedFontFamily !== fontFamily) {
            item.style.fontFamily = normalizedFontFamily;
        }
    });
};

// 软换行两侧共用格式时，先把列表标记移到格式外，避免分块后留下不配对的 span 标签。
const splitFormatAtListMarker = (caret: HTMLElement, editable: HTMLElement) => {
    if (!/[ \u00a0]$/.test(caret.previousSibling?.nodeValue || "")) {
        return;
    }
    const span = caret.parentElement;
    if (span?.parentElement !== editable || span.tagName !== "SPAN" || !span.dataset.type ||
        !span.dataset.type.split(" ").every(type => ["strong", "em", "u", "s", "mark", "sup", "sub", "text"].includes(type))) {
        return;
    }
    // 浏览器可能把空格和列表标记放在相邻的文本节点中。
    span.normalize();
    const prefix = caret.previousSibling;
    if (prefix?.nodeType !== 3) {
        return;
    }
    const marker = /\n {0,3}(?:[-+*]|\d{1,9}[.)])[ \u00a0]$/.exec(prefix.textContent);
    if (!marker) {
        return;
    }
    const before = span.cloneNode(false) as HTMLElement;
    prefix.textContent = prefix.textContent.slice(0, marker.index);
    while (span.firstChild !== caret) {
        before.append(span.firstChild);
    }
    if (before.textContent) {
        span.before(before);
    }
    span.before(marker[0]);
};

export const beforeBlockquoteInput = (protyle: IProtyle, event: InputEvent) => {
    if (event.isComposing || !event.cancelable || (event.data !== ">" && event.data !== "》")) {
        return false;
    }
    const range = getEditorRange(protyle.wysiwyg.element);
    if (!range.collapsed) {
        return false;
    }
    const blockElement = hasClosestBlock(range.startContainer) as HTMLElement;
    if (!blockElement || blockElement.getAttribute("data-type") !== "NodeParagraph") {
        return false;
    }
    const editElement = getContenteditableElement(blockElement, range.startContainer) as HTMLElement;
    const blockquoteContext = getBlockquoteContext(blockElement, protyle.wysiwyg.element);
    if (!editElement || !blockquoteContext || !editElement.contains(range.startContainer)) {
        return false;
    }
    const markerPrefixRange = range.cloneRange();
    markerPrefixRange.setStart(editElement, 0);
    const markerPrefix = nbsp2space(markerPrefixRange.toString()).split(Constants.ZWSP).join("");
    const marker = markerPrefix.substring(markerPrefix.lastIndexOf("\n") + 1) + event.data;
    if (!isBlockquoteMarker(marker)) {
        return false;
    }
    const markerStart = getSelectionOffset(editElement, undefined, markerPrefixRange, true).end - marker.length + 1;
    const markerRange = marker.length > 1 ?
        focusByOffset(editElement, markerStart, markerStart + marker.length - 1, false, true) : range.cloneRange();
    if (!markerRange) {
        return false;
    }

    event.preventDefault();
    event.stopPropagation();
    const id = blockElement.dataset.nodeId;
    const oldChildHTML = blockElement.outerHTML;
    const hasLeadingSpaces = marker.length > 1;
    if (hasLeadingSpaces) {
        markerRange.deleteContents();
        blockElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
    }
    if (shouldCancelBlockquote(blockquoteContext)) {
        markerRange.collapse(true);
        markerRange.insertNode(document.createElement("wbr"));
        turnsOneInto({
            protyle,
            nodeElement: blockquoteContext.blockquoteElement,
            id: blockquoteContext.blockquoteElement.dataset.nodeId,
            type: "CancelBlockquote",
            undoElement: hasLeadingSpaces ? {
                id,
                html: oldChildHTML,
            } : undefined,
        });
    } else {
        markerRange.collapse(true);
        markerRange.insertNode(document.createElement("wbr"));
        wrapBlockInBlockquote(protyle, blockElement, hasLeadingSpaces ? {
            oldHTML: oldChildHTML,
        } : undefined);
    }
    return true;
};

const inputBlock = async (protyle: IProtyle, blockElement: HTMLElement, range: Range, needRender = true,
                            event?: InputEvent, inputOperations?: IInputOperations) => {
    if (!blockElement.parentElement) {
        // 不同 windows 版本下输入法会多次触发 input，导致 outerhtml 赋值的块丢失
        return;
    }
    if (blockElement.classList.contains("av")) {
        const avCursorElement = hasClosestByClassName(range.startContainer, "av__cursor");
        if (avCursorElement) {
            avCursorElement.textContent = Constants.ZWSP;
        } else {
            updateAVName(protyle, blockElement);
        }
        return;
    }
    const editElement = getContenteditableElement(blockElement, range.startContainer) as HTMLElement;
    const type = blockElement.getAttribute("data-type");
    if (!editElement) {
        // hr、嵌入块、数学公式、iframe、音频、视频、图表渲染块等不允许输入 https://github.com/siyuan-note/siyuan/issues/3958
        if (type === "NodeThematicBreak") {
            blockElement.innerHTML = "<div><wbr></div>";
        } else if (type === "NodeBlockQueryEmbed") {
            blockElement.lastElementChild.previousElementSibling.innerHTML = "<wbr>" + Constants.ZWSP;
        } else if (type === "NodeMathBlock" || type === "NodeHTMLBlock") {
            // https://github.com/siyuan-note/siyuan/issues/15761
            if (blockElement.firstElementChild.firstChild.nodeType === 3) {
                blockElement.firstElementChild.firstChild.remove();
            }
            blockElement.lastElementChild.previousElementSibling.lastElementChild.innerHTML = "<wbr>" + Constants.ZWSP;
        } else if (type === "NodeIFrame" || type === "NodeWidget") {
            blockElement.innerHTML = "<wbr>" + blockElement.firstElementChild.outerHTML + blockElement.lastElementChild.outerHTML;
        } else if (type === "NodeVideo") {
            blockElement.firstElementChild.innerHTML = "<wbr>" + Constants.ZWSP + blockElement.firstElementChild.firstElementChild.outerHTML + blockElement.firstElementChild.lastElementChild.outerHTML;
        } else if (type === "NodeAudio") {
            blockElement.firstElementChild.innerHTML = blockElement.firstElementChild.firstElementChild.outerHTML + "<wbr>" + Constants.ZWSP;
        } else if (type === "NodeCodeBlock") {
            range.startContainer.textContent = Constants.ZWSP;
        }
        focusByWbr(blockElement, range);
        return;
    }
    blockElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
    const wbrElement: HTMLElement = document.createElement("wbr");
    range.insertNode(wbrElement);
    if (event) {
        const wbrNextElement = hasNextSibling(wbrElement) as HTMLElement;
        // 行内代码前软换行，光标应在行内代码前
        if (!hasPreviousSibling(wbrElement) && wbrElement.parentElement.tagName === "SPAN" &&
            getSemanticMarkerPrefixLengthForNode(wbrNextElement) > 0) {
            wbrElement.parentElement.before(wbrElement);
        }
        if (event.inputType === "deleteContentForward") {
            if (wbrNextElement && wbrNextElement.nodeType === 1 &&
                getSemanticMarkerPrefixLengthForNode(wbrNextElement.firstChild) === 0) {
                if (hasSemanticInlineType(wbrNextElement.getAttribute("data-type"))) {
                    wbrNextElement.insertAdjacentElement("afterbegin", wbrElement);
                }
            }
        }
        // https://github.com/siyuan-note/siyuan/issues/12468
        if ((event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") &&
            wbrNextElement && wbrNextElement.nodeType === 1 && wbrNextElement.tagName === "BR") {
            // https://github.com/siyuan-note/siyuan/issues/13190
            const brNextElement = hasNextSibling(wbrNextElement);
            if (brNextElement && brNextElement.nodeType === 1 &&
                (brNextElement as HTMLElement).getAttribute("data-type")?.indexOf("inline-math") > -1) {
                wbrNextElement.remove();
            }
            // https://github.com/siyuan-note/siyuan/issues/14290
            if (event.inputType === "deleteContentBackward" &&
                wbrNextElement.previousSibling.previousSibling?.textContent.endsWith("\n")) {
                wbrNextElement.outerHTML = "\n";
            }
        }
    }
    const removeEmptySemanticElementAtCaret = () => {
        if (event?.inputType !== "deleteContentForward") {
            return;
        }
        const semanticElement = wbrElement.closest("span[data-type]") as HTMLElement | null;
        if (semanticElement) {
            removeEmptySemanticInlineElement(range, semanticElement, wbrElement);
        }
    };
    const id = blockElement.getAttribute("data-node-id");
    const conversionOperations: IInputOperations | undefined = inputOperations ? {
        doOperations: inputOperations.doOperations,
        undoOperations: [{
            id,
            data: protyle.wysiwyg.lastHTMLs[id],
            action: "update",
            context: inputOperations.undoContext,
        }, ...inputOperations.undoOperations]
    } : undefined;
    if (editElement.classList.contains("callout-title")) {
        fixAdjacentTags(editElement);
        normalizeSemanticInlineElements(editElement);
        removeEmptySemanticElementAtCaret();
        normalizeInlineFontFamilyStyles(editElement);
        let html = protyle.lute.SpinBlockDOM(blockElement.outerHTML);
        hideElements(["util"], protyle, true);
        const tempElement = document.createElement("template");
        tempElement.innerHTML = html;
        const renderedCalloutElement = tempElement.content.firstElementChild as HTMLElement;
        const renderedTitleElement = renderedCalloutElement.querySelector(".callout-title");
        const calloutContentElement = blockElement.querySelector(":scope > .callout-content, :scope > .tab-item-content");
        const renderedContentElement = renderedCalloutElement.querySelector(":scope > .callout-content, :scope > .tab-item-content");
        if (calloutContentElement && renderedContentElement) {
            renderedContentElement.replaceWith(calloutContentElement.cloneNode(true));
            html = renderedCalloutElement.outerHTML;
        }
        if (needRender && renderedTitleElement?.innerHTML !== editElement.innerHTML) {
            if (editElement.classList.contains("tab-item-title")) {
                // 标题规范化只更新行内内容，避免替换编辑宿主后丢失焦点及页签输入层布局。
                editElement.innerHTML = renderedTitleElement.innerHTML;
                blockElement.dataset.tabsEditing = "true";
            } else {
                const source = blockElement;
                source.insertAdjacentHTML("afterend", html);
                blockElement = source.nextElementSibling as HTMLElement;
                source.remove();
                restoreFlashcardV2Badges(source, [blockElement]);
            }
            mathRender(blockElement);
            blockElement.querySelectorAll('[data-type~="block-ref"][data-subtype="d"]').forEach(refItem => {
                if (refItem.textContent === "") {
                    fetchPost("/api/block/getRefText", {id: refItem.getAttribute("data-id")}, (response) => {
                        refItem.innerHTML = sanitizeKernelHTML(response.data);
                    });
                }
            });
            if (!editElement.classList.contains("tab-item-title")) {
                html = blockElement.outerHTML;
                renderImageActions(blockElement);
            }
        }
        focusByWbr(protyle.wysiwyg.element, range);
        protyle.hint.render(protyle);
        updateGutterAfterInput(protyle, blockElement);
        // 引用移除预检会清空选区，事务需通过编辑标记识别并保留当前标题宿主。
        blockElement.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
        updateInput(html, protyle, id, inputOperations);
        return;
    }
    if ((type !== "NodeCodeBlock" && type !== "NodeHeading") && // https://github.com/siyuan-note/siyuan/issues/11851
        (editElement.innerHTML.endsWith("\n<wbr>") || editElement.innerHTML.endsWith("\n<wbr>\n"))) {
        // 软换行
        updateTransaction(protyle, blockElement,
            protyle.wysiwyg.lastHTMLs[id] || blockElement.outerHTML.replace("\n<wbr>", "<wbr>"),
            inputOperations?.undoContext, inputOperations);
        wbrElement.remove();
        return;
    }
    if (turnIntoTaskList(protyle, type, blockElement, editElement, range, conversionOperations)) {
        return;
    }
    if (headingTurnIntoList(protyle, type, blockElement, editElement, range, conversionOperations)) {
        return;
    }
    // table、粗体 中也会有 br，仅用于类似#a#，删除后会产生的 br
    const brElement = blockElement.querySelector("br");
    if (brElement && brElement.parentElement.tagName !== "TD" && brElement.parentElement.tagName !== "TH" && (
        brElement.parentElement.textContent.trim() === "" ||
        brElement.previousSibling?.previousSibling?.textContent === "\n"
    )) {
        brElement.remove();
    }

    if (type !== "NodeHeading" && (
        editElement.innerHTML.startsWith("》<wbr>") ||
        editElement.innerHTML.startsWith(Constants.ZWSP + "》<wbr>") ||
        editElement.innerHTML.indexOf("\n》<wbr>") > -1
    )) {
        editElement.innerHTML = editElement.innerHTML.replace("》<wbr>", "><wbr>");
    }
    const blockquoteContext = type === "NodeParagraph" ?
        getBlockquoteContext(blockElement, protyle.wysiwyg.element) : undefined;
    const currentWbrElement = editElement.querySelector("wbr") as HTMLElement;
    if (blockquoteContext && currentWbrElement) {
        const markerPrefixRange = document.createRange();
        markerPrefixRange.setStart(editElement, 0);
        markerPrefixRange.setEndBefore(currentWbrElement);
        const markerPrefix = nbsp2space(markerPrefixRange.toString()).split(Constants.ZWSP).join("");
        const marker = markerPrefix.substring(markerPrefix.lastIndexOf("\n") + 1);
        if (isBlockquoteMarker(marker)) {
            const markerEnd = getSelectionOffset(editElement, undefined, markerPrefixRange, true).end;
            const markerRange = focusByOffset(editElement, markerEnd - marker.length, markerEnd, false, true);
            if (!markerRange) {
                return;
            }
            const oldChildHTML = protyle.wysiwyg.lastHTMLs[id] || blockElement.outerHTML;
            markerRange.deleteContents();
            if (shouldCancelBlockquote(blockquoteContext)) {
                await turnsOneInto({
                    protyle,
                    nodeElement: blockquoteContext.blockquoteElement,
                    id: blockquoteContext.blockquoteElement.dataset.nodeId,
                    type: "CancelBlockquote",
                    undoElement: {
                        id,
                        html: oldChildHTML,
                    },
                    additionalOperations: inputOperations,
                });
            } else {
                await wrapBlockInBlockquote(protyle, blockElement, {
                    oldHTML: oldChildHTML,
                    undoContext: inputOperations?.undoContext,
                    additionalOperations: inputOperations,
                });
            }
            return;
        }
    }
    const trimStartHTML = editElement.innerHTML.trimStart();
    const trimStartText = editElement.textContent.trimStart();
    const enableCodeBlockMiddleDot = window.siyuan.config.editor.markdown.codeBlockMiddleDot !== false;
    const codeBlockMarkerRegExp = enableCodeBlockMiddleDot ? /·|~/g : /~/g;
    const codeBlockFenceStartRegExp = enableCodeBlockMiddleDot ? /^(~|·|`){3,}/g : /^(~|`){3,}/g;
    const codeBlockFenceLineRegExp = enableCodeBlockMiddleDot ? /\n(~|·|`){3,}/g : /\n(~|`){3,}/g;
    const startsWithFourCodeBlockMarkers = trimStartHTML.startsWith("````") || trimStartHTML.startsWith("~~~~") ||
        (enableCodeBlockMiddleDot && trimStartHTML.startsWith("····"));
    const startsWithCodeBlockFence = trimStartHTML.startsWith("```") || trimStartHTML.startsWith("~~~") ||
        (enableCodeBlockMiddleDot && trimStartHTML.startsWith("···"));
    if (startsWithFourCodeBlockMarkers && trimStartHTML.indexOf("\n") === -1) {
        // 超过三个标记符就可以形成为代码块，下方会处理
    } else if (startsWithCodeBlockFence && trimStartHTML.indexOf("\n") === -1 &&
        trimStartHTML.replace(codeBlockMarkerRegExp, "`").replace(/^`{3,}/g, "").indexOf("`") === -1) {
        // ```test` 后续处理，```test 不处理
        updateTransaction(protyle, blockElement, protyle.wysiwyg.lastHTMLs[id],
            inputOperations?.undoContext, inputOperations);
        wbrElement.remove();
        return;
    }
    // https://github.com/siyuan-note/siyuan/issues/9015
    if (type === "NodeParagraph" && (
        editElement.innerHTML.startsWith("¥¥<wbr>") || editElement.innerHTML.startsWith("￥￥<wbr>") ||
        // https://ld246.com/article/1730020516427
        trimStartHTML.indexOf("\n¥¥<wbr>") > -1 || trimStartHTML.indexOf("\n￥￥<wbr>") > -1
    )) {
        editElement.innerHTML = editElement.innerHTML.replace("¥¥<wbr>", "$$$$<wbr>").replace("￥￥<wbr>", "$$$$<wbr>");
    }

    const refElement = hasClosestByAttribute(range.startContainer, "data-type", "block-ref");
    if (refElement && refElement.getAttribute("data-subtype") === "d") {
        const response = await fetchSyncPost("/api/block/getRefText", {id: refElement.getAttribute("data-id")});
        if (response.data !== refElement.innerHTML.replace("<wbr>", "")) {
            refElement.setAttribute("data-subtype", "s");
        }
    }
    // 相邻标签之间插入空格区隔，避免 SpinBlockDOM 解析时合并为一个标签 https://github.com/siyuan-note/siyuan/issues/18191
    fixAdjacentTags(editElement);
    normalizeSemanticInlineElements(editElement);
    removeEmptySemanticElementAtCaret();
    normalizeInlineFontFamilyStyles(editElement);
    if (type === "NodeParagraph") {
        splitFormatAtListMarker(wbrElement, editElement);
    }
    let html = blockElement.outerHTML;
    let focusHR = false;
    if (["---", "___", "***"].includes(editElement.textContent) && type !== "NodeCodeBlock" &&
        !getTableCellRichContext(protyle)) {
        html = `<div data-node-id="${id}" data-type="NodeThematicBreak" class="hr"><div></div></div>`;
        // https://github.com/siyuan-note/siyuan/issues/12593
        const nextBlockElement = getNextBlockSibling(blockElement);
        if (nextBlockElement) {
            if (!isNotEditBlock(nextBlockElement)) {
                focusBlock(nextBlockElement);
            } else {
                focusHR = true;
            }
        } else {
            html += genEmptyBlock(false, true);
        }
    } else {
        if (type !== "NodeCodeBlock" && (
            startsWithCodeBlockFence ||
            (trimStartHTML.indexOf("\n```") > -1 && trimStartText.indexOf("\n```") > -1) ||
            (trimStartHTML.indexOf("\n~~~") > -1 && trimStartText.indexOf("\n~~~") > -1) ||
            (enableCodeBlockMiddleDot &&
                trimStartHTML.indexOf("\n···") > -1 && trimStartText.indexOf("\n···") > -1)
        )) {
            if (trimStartHTML.indexOf("\n") === -1 &&
                trimStartHTML.replace(codeBlockMarkerRegExp, "`").replace(/^`{3,}/g, "").indexOf("`") > -1) {
                // ```test` 不处理，正常渲染为段落块
            } else {
                let replaceInnerHTML = editElement.innerHTML.trim()
                    .replace(codeBlockFenceStartRegExp, "```")
                    .replace(codeBlockFenceLineRegExp, "\n```").trim();
                if (replaceInnerHTML.endsWith("\n```<wbr>") &&
                    (replaceInnerHTML.split("\n```").length - 1 + (replaceInnerHTML.startsWith("```") ? 1 : 0)) % 2 === 0) {
                    // 匹配已闭合的不需添加 https://github.com/siyuan-note/siyuan/issues/16053
                } else if (!replaceInnerHTML.endsWith("\n```")) {
                    // 以 "\n```<wbr>" 结尾需要添加的情况 https://github.com/siyuan-note/siyuan/issues/16519
                    replaceInnerHTML = replaceInnerHTML.replace("<wbr>", "") + "<wbr>\n```";
                }
                editElement.innerHTML = replaceInnerHTML;
                html = blockElement.outerHTML;
            }
        }
        // 相邻标签之间插入空格区隔，避免 SpinBlockDOM 解析时合并为一个标签 https://github.com/siyuan-note/siyuan/issues/18191
        // 使用迭代替换处理多个连续相邻标签（全局正则无法匹配重叠情况）
        // 若中间含有 <wbr>（光标标记），替换后需保留 <wbr>，否则 focusByWbr 无法定位光标
        html = restoreInlineElementBoundaryHTML(html);
        let prevHTML: string;
        do {
            prevHTML = html;
            html = html.replace(/(data-type="tag[^"]*">[\s\S]*?<\/span>)((?:\u200b|<wbr>)*)(<span data-type="tag[^"]*">)/, (match, before, between, after) => {
                return before + (between.indexOf("<wbr>") > -1 ? " <wbr>" : " ") + after;
            });
        } while (html !== prevHTML);
        html = protyle.lute.SpinBlockDOM(html);
    }
    // 在数学公式输入框中撤销到最后一步，再继续撤销会撤销编辑器正文内容，从而出发 input 事件
    hideElements(["util"], protyle, true);
    if (type === "NodeTable") {
        blockElement.querySelector(".table__select").removeAttribute("style");
    }
    const tempElement = document.createElement("template");
    tempElement.innerHTML = html;
    if ((event?.inputType === "insertText" && event.data === "#" && markClosedTag(protyle, tempElement.content, blockElement)) ||
        (event && html.includes("block-ref") && /^(insertText|insertCompositionText|insertReplacementText|deleteContent|deleteWord)/.test(event.inputType) &&
            retargetEditedTag(protyle, tempElement.content, blockElement))) {
        html = tempElement.innerHTML;
    }
    // 列表项内紧挨标记的首个段落块不生成子列表，仅移除触发标记并保留现有内容
    // https://github.com/siyuan-note/siyuan/issues/17890 https://github.com/siyuan-note/siyuan/issues/18355
    if ((blockElement.closest('[data-type="NodeListItem"]') &&
        blockElement.previousElementSibling?.classList.contains("protyle-action")) ||
        isProtyleListItemFirstParagraph(protyle, blockElement)) {
        if (tempElement.content.firstElementChild.classList.contains("list")) {
            if (editElement.contains(wbrElement)) {
                const markerRange = document.createRange();
                markerRange.setStart(editElement, 0);
                markerRange.setEndBefore(wbrElement);
                const marker = nbsp2space(markerRange.toString()).split(Constants.ZWSP).join("");
                if (/^ {0,3}(?:[-+*]|\d{1,9}[.)]) $/.test(marker)) {
                    markerRange.deleteContents();
                }
            }
            html = blockElement.outerHTML;
            tempElement.innerHTML = html;
        }
    }
    let superBlockOperations: IInputSuperBlockOperations;
    if (needRender && (
            getContenteditableElement(tempElement.content.firstElementChild)?.innerHTML !== getContenteditableElement(blockElement).innerHTML ||
            // 内容删空后使用上下键，光标无法到达 https://github.com/siyuan-note/siyuan/issues/4167 https://ld246.com/article/1636256333803
            tempElement.content.childElementCount === 1 && getContenteditableElement(tempElement.content.firstElementChild)?.innerHTML === "<wbr>"
        ) &&
        !(tempElement.content.childElementCount === 1 && tempElement.content.firstElementChild.classList.contains("code-block") && type === "NodeCodeBlock")
    ) {
        if (blockElement.getAttribute("data-type") === "NodeHeading" && blockElement.getAttribute("fold") === "1" &&
            tempElement.content.firstElementChild.getAttribute("data-subtype") !== blockElement.dataset.subtype) {
            setFold(protyle, blockElement, undefined, undefined, false, false);
            html = html.replace(' fold="1"', "");
            protyle.wysiwyg.lastHTMLs[id] = blockElement.outerHTML;
        }
        let scrollLeft: number;
        let scrollTop: number;
        let contentScrollTop: number;
        if (blockElement.classList.contains("table")) {
            // 表格的横向、纵向滚动均发生在首个子节点（contenteditable 容器，overflow:auto）上，
            // 重建 DOM 后需一并还原，否则固定表头长表格输入会跳回开头 https://github.com/siyuan-note/siyuan/issues/18035
            scrollLeft = blockElement.firstElementChild.scrollLeft;
            scrollTop = blockElement.firstElementChild.scrollTop;
            contentScrollTop = protyle.contentElement.scrollTop;
        }
        if (!/<span data-type="backslash">.{1,8}<\/span><wbr>/.test(html)) {
            // 使用 md 闭合后继续输入应为普通文本, 转义不需要添加 zwsp
            html = html.replace("</span><wbr>", "</span>" + Constants.ZWSP + "<wbr>");
        }
        const sourceElement = blockElement;
        const sourceParentElement = blockElement.parentElement;
        const sourcePreviousID = getPreviousBlockSibling(blockElement)?.getAttribute("data-node-id");
        blockElement.insertAdjacentHTML("afterend", html);
        blockElement = blockElement.nextElementSibling as HTMLElement;
        sourceElement.remove();
        const replacements: HTMLElement[] = [];
        let replacement = blockElement;
        for (let index = 0; index < tempElement.content.childElementCount; index++) {
            replacements.push(replacement);
            replacement = replacement.nextElementSibling as HTMLElement;
        }
        restoreFlashcardV2Badges(sourceElement, replacements);
        blockElement.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
        if (tempElement.content.childElementCount > 1 &&
            sourceParentElement.getAttribute("data-type") === "NodeSuperBlock" &&
            sourceParentElement.getAttribute("data-sb-layout") === "col") {
            const widthSourceElement = replacements.find(element => element.dataset.nodeId === id) || blockElement;
            widthSourceElement.style.width = sourceElement.style.width;
            widthSourceElement.style.flex = sourceElement.style.flex;
            // 解析分块保持在原列中，包装与输入共用事务，并在恢复光标前完成节点移动。
            // https://github.com/siyuan-note/siyuan/issues/21200
            superBlockOperations = {
                ...await turnsIntoOneTransaction({
                    protyle,
                    selectsElement: replacements,
                    type: "BlocksMergeSuperBlock",
                    level: "row",
                    unfocus: true,
                    getOperations: true,
                    widthSourceElement,
                }),
                parentID: sourceParentElement.dataset.nodeId,
                previousID: sourcePreviousID,
            };
        }
        // https://github.com/siyuan-note/siyuan/issues/8972
        if (html.split('<span data-type="inline-math" data-subtype="math"').length > 1) {
            Array.from(blockElement.querySelectorAll('[data-type="inline-math"]')).find((item: HTMLElement) => {
                if (item.dataset.content.indexOf("<wbr>") > -1) {
                    item.setAttribute("data-content", item.dataset.content.replace("<wbr>", ""));
                    protyle.toolbar.showRender(protyle, item);
                    return true;
                }
            });
        }
        html = "";
        Array.from(tempElement.content.children).forEach((item, index) => {
            const tempId = item.getAttribute("data-node-id");
            let realElement;
            if (tempId === blockElement.dataset.nodeId) {
                realElement = blockElement;
            } else {
                realElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${tempId}"]`);
            }
            const realType = realElement.getAttribute("data-type");
            let itemHTML = "";
            if (realType === "NodeCodeBlock") {
                const languageElement = realElement.querySelector(".protyle-action__language");
                if (languageElement) {
                    if (window.siyuan.storage[Constants.LOCAL_CODELANG] && languageElement.textContent === "") {
                        languageElement.textContent = window.siyuan.storage[Constants.LOCAL_CODELANG];
                    }
                    highlightRender(realElement);
                } else if (tempElement.content.childElementCount === 1) {
                    protyle.toolbar.showRender(protyle, realElement);
                }
            } else if (["NodeMathBlock", "NodeHTMLBlock"].includes(realType)) {
                if (realType === "NodeMathBlock") {
                    mathRender(realElement);
                }
                protyle.toolbar.showRender(protyle, realElement);
            } else if (realType === "NodeBlockQueryEmbed") {
                blockRender(protyle, realElement);
                if (!realElement.getAttribute("data-content")) {
                    protyle.toolbar.showRender(protyle, realElement);
                }
                hideElements(["hint"], protyle);
            } else if (realType === "NodeThematicBreak" && focusHR) {
                focusBlock(blockElement);
            } else {
                // https://github.com/siyuan-note/siyuan/issues/6087
                realElement.querySelectorAll('[data-type~="block-ref"][data-subtype="d"]').forEach(refItem => {
                    if (refItem.textContent === "") {
                        fetchPost("/api/block/getRefText", {id: refItem.getAttribute("data-id")}, (response) => {
                            refItem.innerHTML = sanitizeKernelHTML(response.data);
                        });
                    }
                });
                if (realType === "NodeTable") {
                    renderTableCellRichElements(realElement);
                }
                mathRender(realElement);
                if (index === tempElement.content.childElementCount - 1) {
                    // https://github.com/siyuan-note/siyuan/issues/11156
                    const currentWbrElement = blockElement.querySelector("wbr");
                    if (currentWbrElement && currentWbrElement.parentElement.tagName === "SPAN" && currentWbrElement.parentElement.innerHTML === "<wbr>") {
                        const types = currentWbrElement.parentElement.getAttribute("data-type") || "";
                        if (types.includes("sup") || types.includes("u") || types.includes("sub")) {
                            currentWbrElement.insertAdjacentText("beforebegin", Constants.ZWSP);
                        }
                    }
                    itemHTML = realElement.outerHTML;
                    focusByWbr(protyle.wysiwyg.element, range);
                    protyle.hint.render(protyle);
                    // 表格出现滚动条，输入数字会向前滚 https://github.com/siyuan-note/siyuan/issues/3650
                    if (scrollLeft > 0) {
                        blockElement.firstElementChild.scrollLeft = scrollLeft;
                    }
                    if (scrollTop > 0) {
                        blockElement.firstElementChild.scrollTop = scrollTop;
                    }
                    // SpinBlockDOM 会生成新表格并替换旧节点，旧节点移除时外层编辑器的滚动锚点会失效，
                    // 因此需在恢复光标后还原滚动位置
                    // https://github.com/siyuan-note/siyuan/issues/18235
                    if (contentScrollTop > 0) {
                        protyle.contentElement.scrollTop = contentScrollTop;
                        protyle.scroll.lastScrollTop = contentScrollTop - 1;
                    }
                }
            }
            // https://github.com/siyuan-note/siyuan/issues/14766
            html += itemHTML || realElement.outerHTML;
            renderImageActions(realElement);
        });
    } else if (blockElement.getAttribute("data-type") === "NodeCodeBlock") {
        editElement.parentElement.removeAttribute("data-render");
        highlightRender(blockElement);
    } else {
        focusByWbr(protyle.wysiwyg.element, range);
        protyle.hint.render(protyle);
    }
    updateGutterAfterInput(protyle, blockElement);
    updateInput(html, protyle, id, inputOperations, superBlockOperations);
};

export const input = async (...args: Parameters<typeof inputBlock>) => {
    const resume = suspendLongTextRuns(args[0].wysiwyg.element, args[1], args[2]);
    try {
        await inputBlock(...args);
    } finally {
        resume();
    }
    if (args[0].options.typewriterMode && !args[4]?.isComposing &&
        ["insertParagraph", "insertLineBreak"].includes(args[4]?.inputType)) {
        scheduleCaretScroll(args[0], "down");
    }
};

const updateInput = (html: string, protyle: IProtyle, id: string, inputOperations?: IInputOperations,
                     superBlockOperations?: IInputSuperBlockOperations) => {
    const tempElement = document.createElement("template");
    tempElement.innerHTML = html;
    const doOperations: IOperation[] = [];
    const undoOperations: IOperation[] = [];
    Array.from(tempElement.content.children).forEach((item, index) => {
        if (item.getAttribute("spellcheck") === "false" && item.getAttribute("contenteditable") === "false") {
            item.setAttribute("contenteditable", "true");
        }
        const tempId = item.getAttribute("data-node-id");
        if (tempId === id) {
            doOperations.push({
                id,
                data: item.outerHTML,
                action: "update"
            });
            undoOperations.push({
                id,
                data: protyle.wysiwyg.lastHTMLs[id],
                action: "update",
                context: inputOperations?.undoContext,
            });
            protyle.wysiwyg.lastHTMLs[id] = item.outerHTML;
        } else {
            let firstElement;
            if (index === 0) {
                firstElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${tempId}"]`);
            }
            doOperations.push({
                action: "insert",
                data: item.outerHTML,
                id: tempId,
                previousID: index === 0 ? (superBlockOperations ? superBlockOperations.previousID :
                    (firstElement ? getPreviousBlockSibling(firstElement)?.getAttribute("data-node-id") : undefined)) :
                    item.previousElementSibling.getAttribute("data-node-id"),
                parentID: superBlockOperations?.parentID || (firstElement ?
                    (getParentBlock(firstElement).getAttribute("data-node-id") || protyle.block.parentID) : protyle.block.parentID)
            });
            undoOperations.push({
                id: tempId,
                action: "delete"
            });
        }
    });
    if (inputOperations) {
        doOperations.push(...inputOperations.doOperations);
        undoOperations.push(...inputOperations.undoOperations);
    }
    if (superBlockOperations) {
        doOperations.push(...superBlockOperations.doOperations);
        undoOperations.unshift(...superBlockOperations.undoOperations);
    }
    transaction(protyle, doOperations, undoOperations);
};
