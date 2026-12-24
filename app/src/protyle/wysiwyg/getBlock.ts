import {isHiddenTabContent} from "../render/tabsVisibility";
import {hasClosestBlock, hasClosestByClassName, isInEmbedBlock} from "../util/hasClosest";
import {Constants} from "../../constants";
import {getTextWithoutSemanticMarkers} from "../util/inlineElementMarker";
import {getTextWithLegacyInlineBoundary} from "../util/inlineElementBoundary";

export interface IEmbedOperationContext {
    resultElement: HTMLElement;
    targetID: string;
    targetElement?: Element;
    boundaryElement: Element;
    allowChildOperation: boolean;
}

export interface IEmbedChildOperationContext extends IEmbedOperationContext {
    allowChildOperation: true;
}

const getEmbedOperationContext = (element: Node): IEmbedOperationContext | undefined => {
    const resultElement = hasClosestByClassName(element, "protyle-wysiwyg__embed");
    if (!resultElement) {
        return;
    }

    const targetID = resultElement.getAttribute("data-id");
    if (!targetID) {
        return;
    }
    // 单独查询列表项时，渲染器会在目标外补充一个无 ID 的列表节点。
    const targetElement = Array.from(resultElement.querySelectorAll(`[data-node-id="${targetID}"]`)).find(item =>
        item.getAttribute("data-type")?.startsWith("Node") &&
        hasClosestByClassName(item, "protyle-wysiwyg__embed") === resultElement);
    return {
        resultElement,
        targetID,
        targetElement,
        // 文档块不会渲染自身节点，查询结果容器就是它的子块边界。
        boundaryElement: targetElement || resultElement,
        allowChildOperation: resultElement.getAttribute("data-allow-child-operation") === "true",
    };
};

export const getEmbedChildOperationContext = (element: Node): IEmbedChildOperationContext | undefined => {
    const context = getEmbedOperationContext(element);
    return context?.allowChildOperation ? context as IEmbedChildOperationContext : undefined;
};

export const getEmbedGutterOperationContext = (element: Node): IEmbedOperationContext | undefined => {
    const context = getEmbedOperationContext(element);
    if (!context) {
        return;
    }
    const blockElement = hasClosestBlock(element);
    if (context.allowChildOperation || context.targetElement === blockElement) {
        return context;
    }
};

export const getEmbedChildOperationParentID = (element: Element, context = getEmbedChildOperationContext(element)) => {
    if (context && !context.targetElement && element.parentElement === context.resultElement) {
        return context.targetID;
    }
};

export const getParentBlock = (element: Element) => {
    if (element.parentElement.classList.contains("callout-content") ||
        element.parentElement.classList.contains("tab-item-content") ||
        element.parentElement.classList.contains("protyle-wysiwyg__embed")) {
        return element.parentElement.parentElement;
    }
    return element.parentElement;
};

export const getCalloutInfo = (element: Element) => {
    const icon = element.querySelector(".callout-icon").textContent;
    return (icon ? icon + " " : "") + element.querySelector(".callout-title").textContent;
};

export const getPreviousBlock = (element: Element) => {
    let parentElement = element;
    while (parentElement) {
        if (parentElement.classList.contains("tab-item") && parentElement.parentElement.classList.contains("tabs")) {
            parentElement = parentElement.parentElement;
        }
        let previous = parentElement.previousElementSibling;
        while (previous && !previous.getAttribute("data-node-id")) {
            previous = previous.previousElementSibling;
        }
        if (previous) {
            return previous;
        }
        if (parentElement.parentElement?.classList.contains("protyle-wysiwyg__embed") &&
            parentElement.parentElement.getAttribute("data-allow-child-operation") === "true") {
            return false;
        }
        const pElement = hasClosestBlock(parentElement.parentElement);
        if (pElement) {
            parentElement = pElement;
        } else {
            return false;
        }
    }
};

export const getSbChildBlockCount = (sbElement: Element) =>
    sbElement.querySelectorAll(":scope > [data-node-id]").length;

export const getPreviousBlockSibling = (element: Element): Element => {
    let previous = element.previousElementSibling;
    while (previous && !previous.getAttribute("data-node-id")) {
        previous = previous.previousElementSibling;
    }
    return previous;
};

export const getNextBlockSibling = (element: Element): Element => {
    let next = element.nextElementSibling;
    while (next && !next.getAttribute("data-node-id")) {
        next = next.nextElementSibling;
    }
    return next;
};

export const getLastBlock = (element: Element) => {
    let lastElement;
    Array.from(element.querySelectorAll("[data-node-id]")).reverse().find(item => {
        if (!isInEmbedBlock(item) && !isHiddenTabContent(item)) {
            lastElement = item;
            return true;
        }
    });
    return lastElement || element;
};

export const getFirstBlock = (element: Element) => {
    let firstElement;
    Array.from(element.querySelectorAll("[data-node-id]")).find(item => {
        if (!isInEmbedBlock(item) && !isHiddenTabContent(item) && !item.classList.contains("li") && !item.classList.contains("sb")) {
            firstElement = item;
            return true;
        }
    });
    return firstElement || element;
};

export const getNextBlock = (element: Element) => {
    let parentElement = element;
    while (parentElement) {
        if (parentElement.classList.contains("tab-item") && parentElement.parentElement.classList.contains("tabs")) {
            parentElement = parentElement.parentElement;
        }
        let next = parentElement.nextElementSibling;
        while (next && !next.getAttribute("data-node-id")) {
            next = next.nextElementSibling;
        }
        if (next) {
            return next as HTMLElement;
        }
        if (parentElement.parentElement?.classList.contains("protyle-wysiwyg__embed") &&
            parentElement.parentElement.getAttribute("data-allow-child-operation") === "true") {
            return false;
        }
        const pElement = hasClosestBlock(parentElement.parentElement);
        if (pElement) {
            parentElement = pElement;
        } else {
            return false;
        }
    }
    return false;
};

export const getNoContainerElement = (element: Element) => {
    let childElement = element;
    while (childElement) {
        if (childElement.classList.contains("list") || childElement.classList.contains("li") || childElement.classList.contains("bq") || childElement.classList.contains("sb")) {
            childElement = childElement.querySelector("[data-node-id]");
        } else {
            return childElement;
        }
    }
    return false;
};

export const getContenteditableElement = (element: Element, target?: Node): Element => {
    if (!element) {
        return element;
    }
    if (element.classList.contains("tabs")) {
        const items = Array.from(element.children).filter(item => item.classList.contains("tab-item"));
        return getContenteditableElement(items.find(item => item.getAttribute("data-tabs-hidden") === "false") ||
            items.find(item => item.getAttribute("data-node-id") === element.getAttribute("tabs-active-id")) || items[0]);
    }
    const calloutTitleElement = target && hasClosestByClassName(target, "callout-title");
    if (calloutTitleElement && element.contains(calloutTitleElement)) {
        return calloutTitleElement;
    }
    if (element.classList.contains("callout-title")) {
        return element;
    }
    if (element.classList.contains("protyle-title__input")) {
        return element;
    }
    if (element.classList.contains("tab-item")) {
        return getContenteditableElement(element.querySelector(":scope > .tab-item-content > [data-node-id]"));
    }
    let blockElement = element;
    if (!blockElement.getAttribute("data-node-id")) {
        blockElement = element.querySelector("[data-node-id]");
        if (blockElement?.classList.contains("tabs")) {
            return getContenteditableElement(blockElement, target);
        }
    }
    if (!blockElement) {
        const tempBlockElement = hasClosestBlock(element);
        if (tempBlockElement && element === getContenteditableElement(tempBlockElement)) {
            return element;
        }
        return undefined;
    }
    const type = blockElement.getAttribute("data-type");
    if (["NodeParagraph", "NodeHeading"].includes(type)) {
        return blockElement.firstElementChild;
    } else if ("NodeTable" === type) {
        return blockElement.querySelector("table");
    } else if ("NodeCodeBlock" === type && blockElement.classList.contains("code-block")) {
        return blockElement.querySelector(".hljs").lastElementChild;
    } else if ("NodeAttributeView" === type) {
        return blockElement.querySelector(".av__title");
    } else if (["NodeBlockQueryEmbed", "NodeMathBlock", "NodeHTMLBlock", "NodeCustomBlock"].includes(type)) {
        return undefined;
    } else if (type === "NodeCallout" && !blockElement.querySelector(":scope > .callout-content > [data-node-id]")) {
        return blockElement.querySelector(":scope > .callout-info > .callout-title");
    } else if (blockElement.getAttribute("data-node-id")) {
        return getContenteditableElement(blockElement.querySelector("[data-node-id]"));
    }
    return undefined;
};

export const isContainerBlock = (element: Element) => {
    return ["list", "li", "sb", "bq", "callout", "tabs", "tab-item"].some(name => element.classList.contains(name));
};

export const isNotEditBlock = (element: Element) => {
    if (element.classList.contains("callout")) {
        return false;
    }
    if (isContainerBlock(element)) {
        let hasEditable = false;
        Array.from(element.querySelectorAll("[data-node-id]")).find(item => {
            if (!isNotEditBlock(item)) {
                hasEditable = true;
                return true;
            }
        });
        return !hasEditable;
    }
    return ["NodeBlockQueryEmbed", "NodeThematicBreak", "NodeMathBlock", "NodeHTMLBlock", "NodeIFrame", "NodeWidget", "NodeVideo", "NodeAudio", "NodeCustomBlock"].includes(element.getAttribute("data-type")) ||
        (element.getAttribute("data-type") === "NodeCodeBlock" && element.classList.contains("render-node"));
};

export const getTopEmptyElement = (element: Element, boundaryElement?: Element) => {
    let topElement = element;
    while (topElement.parentElement && topElement.parentElement !== boundaryElement &&
        !topElement.parentElement.classList.contains("protyle-wysiwyg")) {
        if (topElement.parentElement.classList.contains("tab-item-content")) {
            break;
        }
        if (!topElement.parentElement.getAttribute("data-node-id") && !topElement.parentElement.classList.contains("callout-content")) {
            topElement = topElement.parentElement;
        } else {
            let hasText = false;
            Array.from(topElement.parentElement.querySelectorAll('[contenteditable="true"]')).find(item => {
                if (getTextWithoutSemanticMarkers(item).split(Constants.ZWSP).join("").replace(/\n/g, "") !== "") {
                    hasText = true;
                    return true;
                }
            });
            if (hasText || getPreviousBlockSibling(topElement) || getNextBlockSibling(topElement)) {
                break;
            } else {
                topElement = topElement.parentElement;
            }
        }
    }
    return topElement;
};

// 删除或移走最后一个正文块时保留提示块及其标题，选择和转换仍可上溯到整个提示块。
export const getTopAloneElement = (topSourceElement: Element, preserveCallout = false) => {
    if ("NodeBlockquote" === topSourceElement.parentElement.getAttribute("data-type") &&
        topSourceElement.parentElement.childElementCount === 2) {
        while (topSourceElement.parentElement && !topSourceElement.parentElement.classList.contains("protyle-wysiwyg")) {
            if (topSourceElement.parentElement.getAttribute("data-type") === "NodeBlockquote" &&
                topSourceElement.parentElement.childElementCount === 2) {
                topSourceElement = topSourceElement.parentElement;
            } else {
                topSourceElement = getTopAloneElement(topSourceElement, preserveCallout);
                break;
            }
        }
    } else if (!preserveCallout && topSourceElement.parentElement.classList.contains("callout-content") &&
        topSourceElement.parentElement.childElementCount === 1) {
        while (topSourceElement.parentElement && !topSourceElement.parentElement.classList.contains("protyle-wysiwyg")) {
            if (topSourceElement.parentElement.classList.contains("callout-content") &&
                topSourceElement.parentElement.childElementCount === 1) {
                topSourceElement = topSourceElement.parentElement.parentElement;
            } else {
                topSourceElement = getTopAloneElement(topSourceElement, preserveCallout);
                break;
            }
        }
    } else if ("NodeSuperBlock" === topSourceElement.parentElement.getAttribute("data-type") && getSbChildBlockCount(topSourceElement.parentElement) === 1) {
        while (topSourceElement.parentElement && !topSourceElement.parentElement.classList.contains("protyle-wysiwyg")) {
            if (topSourceElement.parentElement.getAttribute("data-type") === "NodeSuperBlock" && getSbChildBlockCount(topSourceElement.parentElement) === 1) {
                topSourceElement = topSourceElement.parentElement;
            } else {
                topSourceElement = getTopAloneElement(topSourceElement, preserveCallout);
                break;
            }
        }
    } else if ("NodeListItem" === topSourceElement.parentElement.getAttribute("data-type") && topSourceElement.parentElement.childElementCount === 3) {
        while (topSourceElement.parentElement && !topSourceElement.parentElement.classList.contains("protyle-wysiwyg")) {
            if (topSourceElement.parentElement.getAttribute("data-type") === "NodeListItem" && topSourceElement.parentElement.childElementCount === 3) {
                topSourceElement = topSourceElement.parentElement;
            } else if (topSourceElement.parentElement.getAttribute("data-type") === "NodeList" && topSourceElement.parentElement.childElementCount === 2) {
                topSourceElement = topSourceElement.parentElement;
            } else {
                topSourceElement = getTopAloneElement(topSourceElement, preserveCallout);
                break;
            }
        }
    } else if ("NodeList" === topSourceElement.parentElement.getAttribute("data-type") && topSourceElement.parentElement.childElementCount === 2) {
        while (topSourceElement.parentElement && !topSourceElement.parentElement.classList.contains("protyle-wysiwyg")) {
            if ("NodeList" === topSourceElement.parentElement.getAttribute("data-type") && topSourceElement.parentElement.childElementCount === 2) {
                topSourceElement = topSourceElement.parentElement;
            } else if (topSourceElement.parentElement.getAttribute("data-type") === "NodeListItem" && topSourceElement.parentElement.childElementCount === 3) {
                topSourceElement = topSourceElement.parentElement;
            } else {
                topSourceElement = getTopAloneElement(topSourceElement, preserveCallout);
                break;
            }
        }
    }
    return topSourceElement;
};

export const hasNextSibling = (element: Node) => {
    let nextSibling = element.nextSibling;
    while (nextSibling) {
        if (nextSibling.textContent === "" && nextSibling.nodeType === 3) {
            nextSibling = nextSibling.nextSibling;
        } else {
            return nextSibling;
        }
    }
    return false;
};

export const isEndOfBlock = (range: Range) => {
    if (range.endContainer.nodeType === 3 &&
        range.endContainer.textContent.length !== range.endOffset &&
        range.endContainer.textContent !== Constants.ZWSP &&
        range.endContainer.textContent !== "\n") {
        return false;
    }

    let nextSibling = range.endContainer;
    if (range.endContainer.nodeType !== 3) {
        nextSibling = range.endContainer.childNodes[range.endOffset];
        if (!nextSibling) {
            // https://github.com/siyuan-note/siyuan/issues/16214
            if (range.endContainer.parentElement.getAttribute("spellcheck")) {
                nextSibling = range.endContainer;
            }
        } else if (nextSibling.nodeType === 3 && !range.endContainer.childNodes[range.endOffset + 1]) {
            // https://github.com/siyuan-note/siyuan/issues/16227
            return nextSibling.textContent === Constants.ZWSP || nextSibling.textContent === "\n";
        }
    }

    while (nextSibling) {
        if (hasNextSibling(nextSibling)) {
            return false;
        } else {
            if (nextSibling.nodeType === 1 && (nextSibling as Element).classList.contains("emoji")) {
                return false;
            }
            if (nextSibling.parentElement.getAttribute("spellcheck")) {
                return true;
            }
            nextSibling = nextSibling.parentElement;
        }
    }

    return true;
};

export const hasPreviousSibling = (element: Node) => {
    let previousSibling = element.previousSibling;
    while (previousSibling) {
        if (previousSibling.textContent === "" && previousSibling.nodeType === 3) {
            previousSibling = previousSibling.previousSibling;
        } else {
            return previousSibling;
        }
    }
    return false;
};

export const getNextFileLi = (current: Element) => {
    let nextElement = current.nextElementSibling;
    if (nextElement) {
        if (nextElement.tagName === "LI") {
            return nextElement;
        } else if (nextElement.tagName === "UL") {
            return nextElement.firstElementChild;
        }
        return false;
    }
    nextElement = current.parentElement;
    while (nextElement.tagName === "UL") {
        if (!nextElement.nextElementSibling) {
            nextElement = nextElement.parentElement;
        } else if (nextElement.nextElementSibling.tagName === "LI") {
            return nextElement.nextElementSibling;
        } else if (nextElement.nextElementSibling.tagName === "UL") {
            return nextElement.nextElementSibling.firstElementChild;
        }
    }
    return false;
};

export const getPreviousFileLi = (current: Element) => {
    let previousElement = current.previousElementSibling;
    if (previousElement) {
        if (previousElement.tagName === "LI") {
            return previousElement;
        } else if (previousElement.tagName === "UL") {
            return previousElement.lastElementChild;
        }
        return false;
    }
    previousElement = current.parentElement;
    while (previousElement.tagName === "UL") {
        if (!previousElement.previousElementSibling) {
            previousElement = previousElement.parentElement;
        } else if (previousElement.previousElementSibling.tagName === "LI") {
            return previousElement.previousElementSibling;
        } else if (previousElement.previousElementSibling.tagName === "UL") {
            const liElements = previousElement.previousElementSibling.querySelectorAll(".b3-list-item");
            return liElements[liElements.length - 1];
        }
    }
    return false;
};

// 相邻标签之间插入空格区隔，避免 SpinBlockDOM 解析时合并为一个标签 https://github.com/siyuan-note/siyuan/issues/18191
export const fixAdjacentTags = (editableElement: Element) => {
    if (!editableElement) {
        return;
    }
    let node: Node = editableElement.firstChild;
    while (node) {
        const next: Node = node.nextSibling;
        if (node.nodeType !== 3) {
            const tagSpan = node as HTMLElement;
            if (tagSpan.tagName === "SPAN" &&
                (tagSpan.getAttribute("data-type") || "").split(" ").includes("tag")) {
                // 向后查找，跳过光标边界文本节点和 <wbr>。
                let after = next;
                while (after && ((after.nodeType === 3 && getTextWithLegacyInlineBoundary(after) === Constants.ZWSP) ||
                    (after.nodeType === 1 && (after as HTMLElement).tagName === "WBR"))) {
                    after = after.nextSibling;
                }
                if (after && after.nodeType !== 3 && (after as HTMLElement).tagName === "SPAN" &&
                    ((after as HTMLElement).getAttribute("data-type") || "").split(" ").includes("tag")) {
                    tagSpan.after(" ");
                }
            }
        }
        node = next;
    }
};
