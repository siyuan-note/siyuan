import {hasAVKeyGroup} from "../render/av/capabilities";
import {dropSubItems} from "../render/av/subItemsDrag";
import type {FileTreeGetDocRequestInput} from "../../types/api";
import {cleanupDragIndicators, createListDragTarget} from "./listDragTarget";
import {focusBlock, getRangeByPoint} from "./selection";
import {focusByRange} from "./selectionOffsets";
import {
    getContenteditableElement,
    getNextBlockSibling,
    getParentBlock,
    getPreviousBlockSibling,
    getSbChildBlockCount,
    getTopAloneElement
} from "../wysiwyg/getBlock";
import {hideCaretLine, hideDragTip, setDragTipGhost, showCaretLine, showDragTip} from "./dragTip";
import {
    hasClosestBlock,
    hasClosestByAttribute,
    hasClosestByClassName,
    hasClosestByTag,
    hasTopClosestByAttribute,
    isInEmbedBlock
} from "./hasClosest";
import {Constants} from "../../constants";
import {paste} from "./paste";
import {
    cancelSB,
    genEmptyElement,
    genSBElement,
    getCancelSBOperations,
    insertEmptyBlock,
    refreshSbAndPersistWidth,
    refreshSbResize
} from "../../block/util";
import {transaction, turnsIntoOneTransaction} from "../wysiwyg/transaction";
import {getOrderedListStart, updateListOrder} from "../wysiwyg/list";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {onGet} from "./onGet";
/// #if !MOBILE
import {getAllEditor} from "../../layout/getAll";
import {updatePanelByEditor} from "../../editor/util";
/// #endif
import {blockRender} from "../render/blockRender";
/// #else
import {uploadLocalFiles} from "../upload";
import {getLocalDropFiles, hasDataTransferFiles} from "../upload/localDropFiles";
import {insertHTML} from "./insertHTML";
import {isBrowser} from "../../util/functions";
import {hideElements} from "../ui/hideElements";
import {insertAttrViewBlockAnimation} from "../render/av/row";
import dayjs from "dayjs";
import {zoomOut} from "../../menus/protyle";
import {isFoldedHeading, shouldUnfoldMovedHeading} from "./foldHeadingMove";
/// #if !BROWSER
import {webUtils} from "electron";
import {dragUpload} from "../render/av/asset";
/// #endif
import {dragUploadFiles} from "../render/av/asset";
import {addDragFill, getTypeByCellElement} from "../render/av/cell";
import {insertGalleryItemAnimation} from "../render/av/gallery/item";
import {clearSelect} from "./clear";
import {dragoverTab} from "../render/av/view";
import {setFold} from "./blockFold";
import {isEncryptedBox} from "../../util/pathName";
import {getHostCapabilities} from "../../util/hostCapabilities";
import {
    getAVRowDropTarget,
    getBlockDragInsertPosition,
    getBlockDragoverTarget,
    getMissingDragIds,
    getSameSuperBlockEdgeTarget,
    getSuperBlockResizeDropTarget,
    getTabsContentDropTarget,
    getTopListDragTarget,
    isAttributeViewTitleTarget,
    isCopyBlockDrag,
    isFragmentBlockDrag,
    isDragTargetInSource,
    isSameDragEditor,
    isSameSiblingMove,
    parseBlockDragData,
    replaceDragUndoOperation,
    shouldKeepListBlockDragTarget,
    uniqueDragIds
} from "./dragDocument";
import {getAVFilteredTipContext, getAVViewID} from "../render/av/filteredTip";
import {getAVData, getAVPreviousItemID, getAVSelectedItemPoints} from "../render/av/virtualScroll";
import {getCaretRect} from "./caretRect";
import {isBlockRefDropTargetDisabled} from "./blockRefDrop";
import {appendCancelSuperBlockOperations} from "../../block/cancelSuperBlock";
import {preserveTabTask, remapTabsDOMIDs} from "./tabsCopy";
import {remapListMindmapIDs} from "../render/listMindmap/model";
import {getTabItems, getTabTask} from "../render/tabsRender";
import {repairActiveTab} from "../wysiwyg/tabsRemoval";
import {sortAVRows} from "../render/av/rowSort";
import {isProtyleBlockDropAsReference} from "../runtimeCapabilities";

const KANBAN_GROUP_DRAG_TYPE = `${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}Group${Constants.ZWSP}`;
const SHIFT_EMBED_INSERT_TARGET_TYPES = ["NodeParagraph", "NodeHeading", "NodeCodeBlock", "NodeAttributeView"];
const DRAG_SOURCE_NOTEBOOK_ID = "data-drag-source-notebook-id";
const DRAG_SOURCE_ROOT_ID = "data-drag-source-root-id";

const convertListItemSubtype = (listItem: Element, subtype: string) => {
    const actionElement = listItem.querySelector(".protyle-action");
    if (!actionElement || !["u", "o", "t"].includes(subtype)) {
        return;
    }
    if (subtype === "o") {
        actionElement.outerHTML = '<div contenteditable="false" draggable="true" class="protyle-action protyle-action--order">1.</div>';
        listItem.setAttribute("data-marker", "1.");
        listItem.removeAttribute("data-task");
    } else if (subtype === "t") {
        actionElement.outerHTML = '<div class="protyle-action protyle-action--task" draggable="true"><svg><use xlink:href="#iconUncheck"></use></svg></div>';
        listItem.setAttribute("data-marker", "*");
        listItem.setAttribute("data-task", " ");
    } else {
        actionElement.outerHTML = '<div class="protyle-action" draggable="true"><svg><use xlink:href="#iconDot"></use></svg></div>';
        listItem.setAttribute("data-marker", "*");
        listItem.removeAttribute("data-task");
    }
    listItem.setAttribute("data-subtype", subtype);
    listItem.classList.remove("protyle-task--done");
    listItem.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
};

const getTargetListItem = (targetElement: Element, isBottom: boolean) => {
    if (targetElement.classList.contains("li")) {
        return targetElement as HTMLElement;
    }
    if (targetElement.classList.contains("list")) {
        const listItems = targetElement.querySelectorAll(":scope > .li");
        return (isBottom ? listItems[listItems.length - 1] : listItems[0]) as HTMLElement;
    }
    return targetElement.closest(".li") as HTMLElement;
};

type TDragSourcePosition = {
    nextID?: string,
    previousID: string,
    parentID: string
};

const getDragSourceNextID = (element: Element, sources: Element[]) => {
    let current = element;
    while (current) {
        let next = getNextBlockSibling(current);
        // 折叠标题下辖块与其他源块都会移动，撤销锚点必须留在原容器中。
        while (next && shouldUnfoldMovedHeading(current, next)) {
            next = getNextBlockSibling(next);
        }
        if (!next || !sources.includes(next)) {
            return next?.getAttribute("data-node-id") || "";
        }
        current = next;
    }
    return "";
};

type TDragSourceContainerSnapshot = {
    operation: IOperation,
    placeholderID: string
};

const genDragListItemPlaceholder = (lute: Lute, subtype: string) => {
    let marker = "*";
    if (subtype === "o") {
        marker = "1.";
    } else if (subtype === "t") {
        marker = "* [ ]";
    }
    const template = document.createElement("template");
    // 零宽非连接符会被 Lute 保留，可确保占位列表项在事务处理中不会被规范化为空段落。
    template.innerHTML = lute.Md2BlockDOM(`${marker} \u200C`);
    return template.content.querySelector("[data-type='NodeListItem']");
};

const getDragSourceParentID = async (protyle: IProtyle, element: Element) => {
    const parentBlock = getParentBlock(element);
    const parentID = parentBlock?.getAttribute("data-node-id");
    if (parentID) {
        return parentID;
    }
    if (parentBlock === protyle.wysiwyg.element) {
        return protyle.block.parentID || protyle.block.rootID;
    }
    let sourceRootID = "";
    /// #if !MOBILE
    const sourceEditor = getAllEditor().find(editor => editor.protyle.wysiwyg.element === parentBlock);
    sourceRootID = sourceEditor?.protyle?.block?.rootID || "";
    /// #endif
    if (sourceRootID) {
        return sourceRootID;
    }
    const dragSourceElement = element.closest(`[${DRAG_SOURCE_ROOT_ID}]`);
    sourceRootID = dragSourceElement?.getAttribute(DRAG_SOURCE_ROOT_ID) || "";
    if (sourceRootID) {
        return sourceRootID;
    }
    const response = await fetchSyncPost("/api/block/getBlockInfo", {
        id: element.getAttribute("data-node-id"),
        notebook: dragSourceElement?.getAttribute(DRAG_SOURCE_NOTEBOOK_ID) || "",
    });
    return response.code === 0 ? response.data.rootID : "";
};

const cancelDetachedSourceSB = async (nodeElement: Element, excludedChildIDs: Set<string>) => {
    const sourceElement = nodeElement.closest(`[${DRAG_SOURCE_ROOT_ID}]`);
    const notebookID = sourceElement?.getAttribute(DRAG_SOURCE_NOTEBOOK_ID) || "";
    const relevantIDs = await fetchSyncPost("/api/block/getBlockRelevantIDs", {
        id: nodeElement.getAttribute("data-node-id"),
        notebook: notebookID,
    });
    if (relevantIDs.code !== 0) {
        throw new Error(relevantIDs.msg);
    }
    const operationData = await getCancelSBOperations(nodeElement, {
        notebookID,
        previousID: relevantIDs.data.previousID,
        parentID: relevantIDs.data.parentID || sourceElement?.getAttribute(DRAG_SOURCE_ROOT_ID) || "",
        fallbackParentID: sourceElement?.getAttribute(DRAG_SOURCE_ROOT_ID) || "",
        excludedChildIDs,
    });
    if (operationData.doOperations.length > 0) {
        nodeElement.querySelectorAll(".sb__resize").forEach(handle => handle.remove());
        nodeElement.lastElementChild.remove();
        nodeElement.replaceWith(...nodeElement.children);
    }
    return operationData;
};

const cancelDragSourceSB = async (nodeElement: Element, excludedChildIDs: Set<string>) => {
    /// #if !MOBILE
    const sourceProtyleElement = hasClosestByClassName(nodeElement, "protyle", true);
    const sourceEditor = getAllEditor().find(item => item.protyle.element === sourceProtyleElement);
    if (sourceEditor) {
        return cancelSB(sourceEditor.protyle, nodeElement);
    }
    /// #endif
    return cancelDetachedSourceSB(nodeElement, excludedChildIDs);
};

const wrapInRowSB = async (protyle: IProtyle, elements: Element[]) => {
    const firstElement = elements[0];
    const sourcePosition: TDragSourcePosition = {
        nextID: getDragSourceNextID(firstElement, elements),
        previousID: getPreviousBlockSibling(firstElement)?.getAttribute("data-node-id") || "",
        parentID: await getDragSourceParentID(protyle, firstElement)
    };
    const operations = await turnsIntoOneTransaction({
        protyle,
        selectsElement: elements,
        type: "BlocksMergeSuperBlock",
        level: "row",
        unfocus: true,
        getOperations: true,
        parentID: sourcePosition.parentID
    });
    return {
        element: firstElement.parentElement,
        doOperations: operations.doOperations,
        undoOperations: operations.undoOperations,
        sourcePosition
    };
};

const genRowSBElement = (firstChild: Element) => {
    const sbElement = genSBElement("row");
    const childElement = firstChild as HTMLElement;
    if (childElement.style.width) {
        (sbElement as HTMLElement).style.width = childElement.style.width;
        (sbElement as HTMLElement).style.flex = childElement.style.flex;
    }
    return sbElement;
};

const clearColumnWidth = (element: Element) => {
    const htmlElement = element as HTMLElement;
    if (!htmlElement.style.width) {
        return false;
    }
    htmlElement.style.width = "";
    htmlElement.style.flex = "";
    return true;
};

const clearCopiedColumnWidth = (sbElement: Element, operations: IOperation[]) => {
    const childElement = Array.from(sbElement.querySelectorAll<HTMLElement>("[data-node-id]")).find(item => item.style.width);
    if (!childElement || !clearColumnWidth(childElement)) {
        return;
    }
    const insertOperation = operations.find(item => item.action === "insert" &&
        item.id === childElement.getAttribute("data-node-id"));
    if (insertOperation) {
        insertOperation.data = childElement.outerHTML;
    }
};

// position: afterbegin 为拖拽成超级块; "afterend", "beforebegin" 一般拖拽
const moveTo = async (protyle: IProtyle, sourceElements: Element[], targetElement: Element,
                      isSameEditor: boolean, position: InsertPosition, isCopy: boolean,
                      sourcePositions = new Map<string, TDragSourcePosition>()) => {
    const doOperations: IOperation[] = [];
    const undoOperations: IOperation[] = [];
    const copyFoldHeadingIds: { newId: string, oldId: string }[] = [];
    const removedSourceIDs = new Set(sourceElements.map(item => item.getAttribute("data-node-id"))
        .filter((id): id is string => !!id));
    const targetId = targetElement.classList.contains("tab-item-content") ?
        targetElement.parentElement.getAttribute("data-node-id") : targetElement.getAttribute("data-node-id");
    const newSourceElements: Element[] = [];
    let tempTargetElement = targetElement;
    let isSameLi = true;
    sourceElements.find(item => {
        if (!item.classList.contains("li") || !targetElement.classList.contains("li")) {
            isSameLi = false;
            return true;
        }
    });
    let newListElement: Element;
    let newListId: string;
    let tabsPlaceholderID: string;
    const orderListElements: { [key: string]: { element: Element, start?: number } } = {};
    const sourceTabs = new Map<HTMLElement, {ids: string[], active: string}>();
    const sourceTabItems = new Set<HTMLElement>();
    if (!isCopy) {
        sourceElements.forEach(item => {
            const tabItem = item.closest<HTMLElement>(".tab-item");
            if (tabItem?.parentElement?.getAttribute("data-type") === "NodeTabs") {
                sourceTabItems.add(tabItem);
            }
        });
        sourceElements.filter(item => item.getAttribute("data-type") === "NodeTabItem").forEach(item => {
            const tabs = item.parentElement;
            if (tabs.getAttribute("data-type") !== "NodeTabs") {
                return;
            }
            sourceTabs.set(tabs, {ids: getTabItems(tabs).map(tab => tab.dataset.nodeId),
                active: tabs.getAttribute("tabs-active-id")});
        });
    }
    // 在 DOM 移动前显式捕获每个源块的位置，供 undoOperations 使用。
    // 不能依赖循环内 getParentBlock(item)（移动后 item 的父已变），否则撤销会移到错误位置。
    // 关键：对于文档顶层块，getParentBlock 返回 .protyle-wysiwyg 容器（无 data-node-id），
    // 不能用目标 protyle 的 rootID（跨文档拖拽时这是错误的文档），必须用源 DOM 所属文档 rootID。
    if (!isCopy) {
        for (const item of sourceElements) {
            const id = item.getAttribute("data-node-id");
            if (id && !sourcePositions.has(id)) {
                sourcePositions.set(id, {
                    nextID: getDragSourceNextID(item, sourceElements),
                    previousID: getPreviousBlockSibling(item)?.getAttribute("data-node-id") || "",
                    parentID: await getDragSourceParentID(protyle, item)
                });
            }
        }
    }
    for (let index = sourceElements.length - 1; index >= 0; index--) {
        const item = sourceElements[index];
        const originalSubtype = item.getAttribute("data-subtype");
        const id = item.getAttribute("data-node-id");
        const parentID = getParentBlock(item).getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID;
        const isTabItem = item.getAttribute("data-type") === "NodeTabItem";
        const targetParent = position === "afterbegin" ? targetElement : targetElement.parentElement;
        const inheritedTask = isTabItem && item.parentElement !== targetParent && !item.hasAttribute("tabs-task") ?
            getTabTask(item) : null;
        const needsTabs = isTabItem && (position === "afterbegin" ?
            targetElement.getAttribute("data-type") !== "NodeTabs" :
            targetElement.parentElement.getAttribute("data-type") !== "NodeTabs");
        if (!newListId && (needsTabs || (item.getAttribute("data-type") === "NodeListItem" && !isSameLi))) {
            newListId = Lute.NewNodeID();
            newListElement = document.createElement("div");
            newListElement.innerHTML = needsTabs ?
                `<div data-node-id="${newListId}" data-type="NodeTabs" class="tabs"><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>` :
                `<div data-subtype="${item.getAttribute("data-subtype")}" data-node-id="${newListId}" data-type="NodeList" class="list"><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
            newListElement = newListElement.firstElementChild;
            if (needsTabs) {
                const template = document.createElement("template");
                template.innerHTML = protyle.lute.Md2BlockDOM("::: tabs\n@tab\n\n:::\n");
                const placeholder = template.content.querySelector<HTMLElement>(".tab-item");
                tabsPlaceholderID = placeholder.dataset.nodeId;
                newListElement.prepend(placeholder);
            }
            doOperations.push({
                action: "insert",
                data: newListElement.outerHTML,
                id: newListId,
                nextID: position === "beforebegin" ? tempTargetElement.getAttribute("data-node-id") : undefined,
                previousID: position === "afterend" ? targetId : undefined,
                parentID: position === "afterbegin" ? targetId : (getParentBlock(tempTargetElement)?.getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID),
            });
            undoOperations.push({
                action: "delete",
                id: newListId
            });
            tempTargetElement.insertAdjacentElement(position, newListElement);
            newSourceElements.push(newListElement);
        }
        const copyNewId = Lute.NewNodeID();
        if (isCopy && item.getAttribute("data-type") === "NodeHeading" && item.getAttribute("fold") === "1") {
            copyFoldHeadingIds.push({
                newId: copyNewId,
                oldId: id
            });
        }

        let copyElement;
        let undoMoveOperation: IOperation;
        const moveGroupID = Lute.NewNodeID();
        if (isCopy) {
            undoOperations.push({
                action: "delete",
                id: copyNewId,
            });
        } else {
            // 用 DOM 移动前预捕获的源位置构造撤销操作，避免移动后 item 的父/兄弟已变导致撤销移到错误位置
            const srcPos = sourcePositions.get(id) || {nextID: "", previousID: "", parentID};
            undoMoveOperation = {
                action: "move",
                id,
                nextID: srcPos.nextID,
                previousID: srcPos.previousID,
                parentID: srcPos.parentID,
                context: {moveGroupID},
            };
            undoOperations.push(undoMoveOperation);
        }
        if (!isSameEditor && !isCopy) {
            // 打开两个相同的文档
            const sameElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`);
            if (sameElement) {
                sameElement.remove();
            }
        }
        if (isCopy) {
            copyElement = item.cloneNode(true) as HTMLElement;
            preserveTabTask(item, copyElement);
            const copiedIDs = new Map<string, string>([[id, copyNewId]]);
            copyElement.setAttribute("data-node-id", copyNewId);
            copyElement.querySelectorAll("[data-node-id]").forEach((e) => {
                const newId = Lute.NewNodeID();
                copiedIDs.set(e.getAttribute("data-node-id"), newId);
                e.setAttribute("data-node-id", newId);
                e.setAttribute("updated", newId.split("-")[0]);
            });
            remapTabsDOMIDs(copyElement, copiedIDs);
            remapListMindmapIDs(copyElement, copiedIDs);
            const targetSubtype = targetElement.getAttribute("data-subtype");
            if (copyElement.getAttribute("data-type") === "NodeListItem" &&
                targetElement.getAttribute("data-type") === "NodeListItem" && targetSubtype &&
                copyElement.getAttribute("data-subtype") !== targetSubtype) {
                convertListItemSubtype(copyElement, targetSubtype);
            }
            if (newListId) {
                newListElement.insertAdjacentElement("afterbegin", copyElement);
                doOperations.push({
                    action: "insert",
                    id: copyNewId,
                    data: copyElement.outerHTML,
                    parentID: newListId,
                });
            } else {
                tempTargetElement.insertAdjacentElement(position, copyElement);
                doOperations.push({
                    action: "insert",
                    id: copyNewId,
                    data: copyElement.outerHTML,
                    nextID: position === "beforebegin" ? tempTargetElement.getAttribute("data-node-id") : undefined,
                    previousID: position === "afterend" ? targetId : undefined,
                    parentID: position === "afterbegin" ? targetId : (getParentBlock(copyElement)?.getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID),
                });
                newSourceElements.push(copyElement);
            }
        } else {
            let topSourceElement = getTopAloneElement(item);
            const oldSourceParentElement = getParentBlock(item);
            const sourceContainerSnapshots = new Map<Element, TDragSourceContainerSnapshot>();
            if (topSourceElement !== item) {
                let sourceContainer = oldSourceParentElement;
                while (sourceContainer) {
                    const sourceContainerID = sourceContainer.getAttribute("data-node-id");
                    if (sourceContainerID) {
                        const sourceContainerClone = sourceContainer.cloneNode(true) as Element;
                        const movedItemClone = sourceContainerClone.querySelector(`[data-node-id="${id}"]`);
                        if (movedItemClone) {
                            const placeholderElement = item.getAttribute("data-type") === "NodeListItem" ?
                                genDragListItemPlaceholder(protyle.lute, movedItemClone.getAttribute("data-subtype")) :
                                genEmptyElement(false, false, Lute.NewNodeID());
                            const placeholderID = placeholderElement?.getAttribute("data-node-id");
                            if (!placeholderElement || !placeholderID) {
                                break;
                            }
                            movedItemClone.replaceWith(placeholderElement);
                            sourceContainerSnapshots.set(sourceContainer, {
                                operation: {
                                    action: "insert",
                                    data: sourceContainerClone.outerHTML,
                                    id: sourceContainerID,
                                    previousID: getPreviousBlockSibling(sourceContainer)?.getAttribute("data-node-id"),
                                    parentID: await getDragSourceParentID(protyle, sourceContainer)
                                },
                                placeholderID
                            });
                        }
                    }
                    if (sourceContainer === topSourceElement) {
                        break;
                    }
                    sourceContainer = getParentBlock(sourceContainer);
                }
            }
            if (item.classList.contains("li") && item.getAttribute("data-subtype") === "o") {
                const listElement = item.parentElement;
                const listID = listElement.getAttribute("data-node-id");
                if (listID && !orderListElements[listID]) {
                    orderListElements[listID] = {
                        element: listElement,
                        start: getOrderedListStart(listElement),
                    };
                }
            }
            if (inheritedTask !== null) {
                item.setAttribute("tabs-task", inheritedTask);
                doOperations.push({action: "setAttrs", id, data: JSON.stringify({"tabs-task": inheritedTask})});
                undoOperations.push({action: "setAttrs", id, data: JSON.stringify({"tabs-task": ""})});
            }
            if (newListId) {
                newListElement.insertAdjacentElement("afterbegin", item);
                doOperations.push({
                    action: "move",
                    id,
                    parentID: newListId,
                    context: {moveGroupID},
                });
            } else {
                tempTargetElement.insertAdjacentElement(position, item);
                doOperations.push({
                    action: "move",
                    id,
                    nextID: position === "beforebegin" ? tempTargetElement.getAttribute("data-node-id") : undefined,
                    previousID: position === "afterend" ? targetId : undefined,
                    parentID: position === "afterbegin" ? targetId : (getParentBlock(item)?.getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID),
                    context: {moveGroupID},
                });
                newSourceElements.push(item);
            }

            if (topSourceElement !== item) {
                if (topSourceElement.contains(item)) {
                    topSourceElement = getTopAloneElement(oldSourceParentElement);
                }
                // 拖拽后剩下空元素
                doOperations.push({
                    action: "delete",
                    id: topSourceElement.getAttribute("data-node-id"),
                });
                const sourceContainerSnapshot = sourceContainerSnapshots.get(topSourceElement);
                if (sourceContainerSnapshot && undoMoveOperation) {
                    // 占位块保持容器快照有效，撤销时恢复容器、移回原块，再删除占位块。
                    replaceDragUndoOperation(undoOperations, undoMoveOperation, [
                        {
                            action: "delete",
                            id: sourceContainerSnapshot.placeholderID,
                        },
                        undoMoveOperation,
                        sourceContainerSnapshot.operation
                    ]);
                } else {
                    undoOperations.push({
                        action: "insert",
                        data: topSourceElement.outerHTML,
                        id: topSourceElement.getAttribute("data-node-id"),
                        previousID: getPreviousBlockSibling(topSourceElement)?.getAttribute("data-node-id"),
                        parentID: getParentBlock(topSourceElement)?.getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID
                    });
                }
                const topSourceParentElement = topSourceElement.parentElement;
                const topSourceID = topSourceElement.getAttribute("data-node-id");
                if (topSourceID) {
                    removedSourceIDs.add(topSourceID);
                }
                topSourceElement.remove();
                if (!isSameEditor) {
                    // 打开两个相同的文档
                    const sameElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${topSourceElement.getAttribute("data-node-id")}"]`);
                    if (sameElement) {
                        sameElement.remove();
                    }
                }
                if (topSourceParentElement.classList.contains("sb") && getSbChildBlockCount(topSourceParentElement) === 1) {
                    // 拖拽后，sb 只剩下一个元素
                    if (isSameEditor) {
                        const sbData = await cancelSB(protyle, topSourceParentElement);
                        appendCancelSuperBlockOperations(doOperations, undoOperations, sbData);
                    } else {
                        const sbData = await cancelDragSourceSB(topSourceParentElement, removedSourceIDs);
                        appendCancelSuperBlockOperations(doOperations, undoOperations, sbData);
                    }
                }
            } else if (oldSourceParentElement.classList.contains("sb") && getSbChildBlockCount(oldSourceParentElement) === 1) {
                // 拖拽后，sb 只剩下一个元素
                if (isSameEditor) {
                    const sbData = await cancelSB(protyle, oldSourceParentElement);
                    appendCancelSuperBlockOperations(doOperations, undoOperations, sbData);
                } else {
                    const sbData = await cancelDragSourceSB(oldSourceParentElement, removedSourceIDs);
                    appendCancelSuperBlockOperations(doOperations, undoOperations, sbData);
                }
            } else if (oldSourceParentElement.classList.contains("protyle-wysiwyg") && oldSourceParentElement.childElementCount === 0) {
                /// #if !MOBILE
                // 拖拽后，根文档原内容为空
                getAllEditor().find(item => {
                    if (item.protyle.wysiwyg.element === oldSourceParentElement) {
                        if (!item.protyle.block.showAll) {
                            const newId = Lute.NewNodeID();
                            doOperations.splice(0, 0, {
                                action: "insert",
                                id: newId,
                                data: genEmptyElement(false, false, newId).outerHTML,
                                parentID: item.protyle.block.parentID
                            });
                            undoOperations.splice(0, 0, {
                                action: "delete",
                                id: newId,
                            });
                        } else {
                            zoomOut({protyle: item.protyle, id: item.protyle.block.rootID});
                        }
                        return true;
                    }
                });
                /// #endif
            }
        }

        if (!isCopy && item.getAttribute("data-type") === "NodeListItem" && targetElement.getAttribute("data-type") === "NodeListItem") {
            const targetSubtype = targetElement.getAttribute("data-subtype");
            if (targetSubtype && item.getAttribute("data-subtype") !== targetSubtype) {
                const originalHTML = item.outerHTML;
                convertListItemSubtype(item, targetSubtype);
                doOperations.push({
                    action: "update",
                    id,
                    data: item.outerHTML,
                });
                undoOperations.push({
                    action: "update",
                    id,
                    data: originalHTML,
                });
            }
        }

        if (newListId && (index === 0 ||
            sourceElements[index - 1].getAttribute("data-type") !== item.getAttribute("data-type") ||
            sourceElements[index - 1].getAttribute("data-subtype") !== originalSubtype)
        ) {
            if (tabsPlaceholderID) {
                newListElement.querySelector(`[data-node-id="${tabsPlaceholderID}"]`).remove();
                doOperations.push({action: "delete", id: tabsPlaceholderID});
                tabsPlaceholderID = undefined;
            }
            if (position === "beforebegin") {
                tempTargetElement = newListElement;
            }
            newListId = null;
            if (newListElement.getAttribute("data-subtype") === "o" && newListElement.firstElementChild.getAttribute("data-marker") !== "1.") {
                Array.from(newListElement.children).forEach((listItem) => {
                    if (listItem.classList.contains("protyle-attr")) {
                        return;
                    }
                    undoOperations.push({
                        action: "update",
                        id: listItem.getAttribute("data-node-id"),
                        data: listItem.outerHTML
                    });
                });
                updateListOrder(newListElement, 1);
                Array.from(newListElement.children).forEach((listItem) => {
                    if (listItem.classList.contains("protyle-attr")) {
                        return;
                    }
                    doOperations.push({
                        action: "update",
                        id: listItem.getAttribute("data-node-id"),
                        data: listItem.outerHTML
                    });
                });
                updateListOrder(newListElement, 1);
            }
        } else if (position === "beforebegin") {
            tempTargetElement = isCopy ? copyElement : item;
        }
    }
    sourceTabItems.forEach(tabItem => {
        const content = tabItem.querySelector<HTMLElement>(":scope > .tab-item-content");
        if (!content || content.querySelector(":scope > [data-node-id]")) {
            return;
        }
        const paragraph = genEmptyElement(false, false);
        content.appendChild(paragraph);
        doOperations.push({action: "insert", id: paragraph.dataset.nodeId,
            parentID: tabItem.dataset.nodeId, data: paragraph.outerHTML});
        undoOperations.push({action: "delete", id: paragraph.dataset.nodeId});
    });
    sourceTabs.forEach(({ids, active}, tabs) => {
        if (!tabs.isConnected) {
            return;
        }
        const before = tabs.cloneNode(true) as HTMLElement;
        // 撤销先恢复合法容器，再移回原页签项，最后移除临时占位项。
        if (getTabItems(tabs).length === 0) {
            const template = document.createElement("template");
            template.innerHTML = protyle.lute.Md2BlockDOM("::: tabs\n@tab\n\n:::\n");
            const placeholder = template.content.querySelector<HTMLElement>(".tab-item");
            before.insertBefore(placeholder, before.querySelector(":scope > .protyle-attr"));
            undoOperations.unshift({action: "delete", id: placeholder.dataset.nodeId});
        }
        repairActiveTab(tabs, ids, active);
        doOperations.push({action: "update", id: tabs.dataset.nodeId, data: tabs.outerHTML});
        if (active) {
            undoOperations.unshift({action: "setAttrs", id: before.dataset.nodeId,
                data: JSON.stringify({"tabs-active-id": active})});
        }
        undoOperations.push({action: "update", id: before.dataset.nodeId, data: before.outerHTML});
    });
    Object.keys(orderListElements).forEach(key => {
        const orderList = orderListElements[key];
        Array.from(orderList.element.children).forEach((item) => {
            if (item.classList.contains("protyle-attr")) {
                return;
            }
            undoOperations.push({
                action: "update",
                id: item.getAttribute("data-node-id"),
                data: item.outerHTML
            });
        });
        updateListOrder(orderList.element, orderList.start);
        Array.from(orderList.element.children).forEach((item) => {
            if (item.classList.contains("protyle-attr")) {
                return;
            }
            doOperations.push({
                action: "update",
                id: item.getAttribute("data-node-id"),
                data: item.outerHTML
            });
        });
    });
    undoOperations.reverse();
    for (let j = 0; j < copyFoldHeadingIds.length; j++) {
        const childrenItem = copyFoldHeadingIds[j];
        const responseTransaction = await fetchSyncPost("/api/block/getHeadingInsertTransaction", {id: childrenItem.oldId});
        if (responseTransaction.code !== 0) {
            throw new Error(responseTransaction.msg);
        }
        responseTransaction.data.doOperations.splice(0, 1);
        responseTransaction.data.doOperations[0].previousID = childrenItem.newId;
        responseTransaction.data.undoOperations.splice(0, 1);
        doOperations.push(...responseTransaction.data.doOperations);
        undoOperations.push(...responseTransaction.data.undoOperations);
    }
    return {
        doOperations,
        undoOperations,
        newSourceElements
    };
};

const dragSb = async (protyle: IProtyle, sourceElements: Element[], targetElement: Element, isBottom: boolean,
                      direct: "col" | "row", isCopy: boolean) => {
    if (!isCopy && isDragTargetInSource(sourceElements, targetElement)) {
        return;
    }
    // 底部反链 Protyle 嵌套在正文 Protyle 中，仅 wysiwyg 包含关系能表示同一编辑器。
    const isSameEditor = isSameDragEditor(protyle.wysiwyg.element, sourceElements[0]);
    // 移动前记录源块所在的超级块，移动后刷新其手柄（移出后需重建）https://github.com/siyuan-note/siyuan/issues/9521
    const originSbSet = new Set<Element>();
    sourceElements.forEach(el => {
        const sb = el.closest('[data-type="NodeSuperBlock"]');
        if (sb && sb !== targetElement.closest('[data-type="NodeSuperBlock"]')) {
            // 目标本身不在该超级块内（否则是 SB 内部重排，不必重建）
            originSbSet.add(sb);
        }
    });
    // 把列表块中的唯一一个列表项块拖拽到列表块的左侧 https://github.com/siyuan-note/siyuan/issues/16315
    if (isSameEditor && sourceElements[0].classList.contains("li") && targetElement === sourceElements[0].parentElement &&
        targetElement.childElementCount === sourceElements.length + 1) {
        const outLiElement = sourceElements.find((element) => {
            if (!targetElement.contains(element)) {
                return true;
            }
        });
        if (!outLiElement) {
            return;
        }
    }
    const focusSourceElement = sourceElements[0];
    const sourceHasFoldHeading = sourceElements.some(isFoldedHeading);
    const wrapDoOperations: IOperation[] = [];
    const wrapUndoOperations: IOperation[] = [];
    const sourcePositions = new Map<string, TDragSourcePosition>();
    // 先在原标题位置完成纵向分组，避免新外层超级块落入 HeadingChildren 后形成循环父子关系。
    if (direct === "col" && sourceHasFoldHeading && !isCopy) {
        const sourceWrap = await wrapInRowSB(protyle, sourceElements);
        wrapDoOperations.push(...sourceWrap.doOperations);
        wrapUndoOperations.splice(0, 0, ...sourceWrap.undoOperations);
        sourceElements = [sourceWrap.element];
        sourcePositions.set(sourceWrap.element.getAttribute("data-node-id"), sourceWrap.sourcePosition);
    }
    if (direct === "col" && isFoldedHeading(targetElement)) {
        const targetID = targetElement.getAttribute("data-node-id");
        const targetWrap = await wrapInRowSB(protyle, [targetElement]);
        wrapDoOperations.push(...targetWrap.doOperations);
        wrapUndoOperations.splice(0, 0, ...targetWrap.undoOperations);
        targetElement = targetWrap.element;
        sourcePositions.forEach(position => {
            if (position.nextID === targetID) {
                position.nextID = targetElement.getAttribute("data-node-id");
            }
            if (position.previousID === targetID) {
                position.previousID = targetElement.getAttribute("data-node-id");
            }
        });
    }
    const undoOperations: IOperation[] = [];
    const targetMoveGroupID = Lute.NewNodeID();
    const targetMoveUndo: IOperation = {
        action: "move",
        context: {
            removeFold: "true",
            moveGroupID: targetMoveGroupID,
        },
        id: targetElement.getAttribute("data-node-id"),
        previousID: getPreviousBlockSibling(targetElement)?.getAttribute("data-node-id"),
        parentID: getParentBlock(targetElement)?.getAttribute("data-node-id") || protyle.block.parentID || protyle.block.rootID
    };
    const sbElement = genSBElement(direct);
    targetElement.parentElement.replaceChild(sbElement, targetElement);
    const doOperations: IOperation[] = [...wrapDoOperations, {
        action: "insert",
        data: sbElement.outerHTML,
        id: sbElement.getAttribute("data-node-id"),
        // 目标块稍后才会移入新超级块，先用它作为同级锚点可避免外层超级块误插入源折叠标题的纵向分组。
        nextID: targetElement.getAttribute("data-node-id"),
        parentID: targetMoveUndo.parentID
    }];
    // 临时插入，防止后面计算错误，最终再移动矫正
    sbElement.lastElementChild.before(targetElement);
    // 复制折叠标题时原块不移动，可直接在目标外层超级块中创建纵向分组。
    let sourceRowElement: Element;
    if (direct === "col" && sourceHasFoldHeading && isCopy) {
        sourceRowElement = genRowSBElement(sourceElements[0]);
        sbElement.lastElementChild.before(sourceRowElement);
        doOperations.push({
            action: "insert",
            data: sourceRowElement.outerHTML,
            id: sourceRowElement.getAttribute("data-node-id"),
            parentID: sbElement.getAttribute("data-node-id")
        });
    }
    const moveToResult = await moveTo(protyle, sourceElements, sourceRowElement || sbElement,
        isSameEditor, "afterbegin", isCopy, sourcePositions);
    if (sourceRowElement && isCopy) {
        clearCopiedColumnWidth(sourceRowElement, moveToResult.doOperations);
    }
    doOperations.push(...moveToResult.doOperations);
    const sourceUndoOperations = [...moveToResult.undoOperations];
    const newSourceParentElement = moveToResult.newSourceElements;
    // 横向超级块A内两个元素拖拽成纵向超级块B，取消超级块A会导致 targetElement 被删除，需先移动再删除 https://github.com/siyuan-note/siyuan/issues/16292
    let removeIndex = doOperations.length;
    doOperations.find((item, index) => {
        // 横向超级块A内两个元素拖拽成纵向超级块B，取消超级块A会导致 targetElement 被删除，需先移动再删除 https://github.com/siyuan-note/siyuan/issues/16292
        if (item.action === "delete" && item.id === targetMoveUndo.parentID) {
            removeIndex = index;
        }
        // 超级块内有两个块，拖拽其中一个到超级块外 https://github.com/siyuan-note/siyuan/issues/16292#issuecomment-3523600155
        if (item.action === "delete" && item.id === targetElement.getAttribute("data-node-id")) {
            targetElement = sbElement.querySelector(`[data-node-id="${doOperations[index - 1].id}"]`);
        }
    });

    const sourcePreviousID = (sourceRowElement || newSourceParentElement[0]).getAttribute("data-node-id");
    const targetOperations: IOperation[] = [];
    if (isBottom) {
        // 拖拽到超级块 col 下方，其他块右侧
        sbElement.insertAdjacentElement("afterbegin", targetElement);
        targetOperations.push({
            action: "move",
            id: targetElement.getAttribute("data-node-id"),
            parentID: sbElement.getAttribute("data-node-id"),
            context: {moveGroupID: targetMoveGroupID},
        });
    } else {
        sbElement.lastElementChild.insertAdjacentElement("beforebegin", targetElement);
        targetOperations.push({
            action: "move",
            id: targetElement.getAttribute("data-node-id"),
            previousID: sourcePreviousID,
            context: {moveGroupID: targetMoveGroupID},
        });
    }
    doOperations.splice(removeIndex, 0, ...targetOperations);
    const targetUndoOperations = [targetMoveUndo];
    // 目标原本紧跟源块时，需要先恢复作为 previousID 的源块，再恢复目标块。
    let targetUndoIndex = 0;
    if (!isCopy && targetMoveUndo.previousID) {
        const previousSourceUndoIndex = sourceUndoOperations.findIndex(item =>
            ["insert", "move"].includes(item.action) && item.id === targetMoveUndo.previousID);
        if (previousSourceUndoIndex > -1) {
            targetUndoIndex = previousSourceUndoIndex + 1;
        }
    }
    undoOperations.push(
        ...sourceUndoOperations.slice(0, targetUndoIndex),
        ...targetUndoOperations,
        ...sourceUndoOperations.slice(targetUndoIndex)
    );
    undoOperations.push({
        action: "delete",
        id: sbElement.getAttribute("data-node-id"),
    });
    undoOperations.push(...wrapUndoOperations);
    if (!sourceRowElement && newSourceParentElement.length > 1 && direct === "col") {
        const mergeOperations = await turnsIntoOneTransaction({
            protyle,
            selectsElement: newSourceParentElement.reverse(),
            type: "BlocksMergeSuperBlock",
            level: "row",
            unfocus: true,
            getOperations: true
        });
        doOperations.push(...mergeOperations.doOperations);
        undoOperations.splice(0, 0, ...mergeOperations.undoOperations);
    }
    refreshSbResize(sbElement);
    originSbSet.forEach(sb => {
        refreshSbAndPersistWidth(sb, doOperations, undoOperations);
    });
    // 跨文档移动为可逆条目：全局撤销栈按 rootID 分栈联动，撤销时经 mutatedRootIDs 判定弹确认
    transaction(protyle, doOperations, undoOperations);
    if (document.contains(focusSourceElement)) {
        focusBlock(focusSourceElement);
    } else {
        focusBlock(targetElement);
    }
};

const dragSame = async (protyle: IProtyle, sourceElements: Element[], targetElement: Element, isBottom: boolean, isCopy: boolean) => {
    if (!isCopy && isDragTargetInSource(sourceElements, targetElement)) {
        return;
    }
    const intoEmptyTab = targetElement.classList.contains("tab-item-content");
    const siblingElements = Array.from((intoEmptyTab ? targetElement : targetElement.parentElement).children)
        .filter(item => item.hasAttribute("data-node-id"));
    if (!isCopy && isSameSiblingMove(siblingElements, sourceElements, targetElement, isBottom)) {
        return;
    }
    const isSameEditor = isSameDragEditor(protyle.wysiwyg.element, sourceElements[0]);
    const focusSourceElement = sourceElements[0];
    const doOperations: IOperation[] = [];
    const undoOperations: IOperation[] = [];
    // 移动前记录源块所在的超级块，移动后刷新其手柄（移出后需重建）
    const originSbSet = new Set<Element>();
    sourceElements.forEach(el => {
        const sb = el.closest('[data-type="NodeSuperBlock"]');
        if (sb) {
            originSbSet.add(sb);
        }
    });

    const sourceHasFoldHeading = sourceElements.some(isFoldedHeading);
    const targetParentElement = intoEmptyTab ? targetElement : targetElement.parentElement;
    const isColumnDrop = targetParentElement.classList.contains("sb") &&
        targetParentElement.getAttribute("data-sb-layout") === "col";
    const wrapUndoOperations: IOperation[] = [];
    const sourcePositions = new Map<string, TDragSourcePosition>();
    let sourceRowElement: Element;
    if (sourceHasFoldHeading && isColumnDrop && !isCopy) {
        const sourceWrap = await wrapInRowSB(protyle, sourceElements);
        doOperations.push(...sourceWrap.doOperations);
        wrapUndoOperations.splice(0, 0, ...sourceWrap.undoOperations);
        sourceElements = [sourceWrap.element];
        sourcePositions.set(sourceWrap.element.getAttribute("data-node-id"), sourceWrap.sourcePosition);
    }
    if (isColumnDrop && isFoldedHeading(targetElement)) {
        const targetID = targetElement.getAttribute("data-node-id");
        const targetWrap = await wrapInRowSB(protyle, [targetElement]);
        doOperations.push(...targetWrap.doOperations);
        wrapUndoOperations.splice(0, 0, ...targetWrap.undoOperations);
        targetElement = targetWrap.element;
        sourcePositions.forEach(position => {
            if (position.nextID === targetID) {
                position.nextID = targetElement.getAttribute("data-node-id");
            }
            if (position.previousID === targetID) {
                position.previousID = targetElement.getAttribute("data-node-id");
            }
        });
    }
    if (sourceHasFoldHeading && isColumnDrop && isCopy) {
        // 复制折叠标题时原块不移动，可直接在目标横向超级块中创建纵向分组。
        sourceRowElement = genRowSBElement(sourceElements[0]);
        const sourceRowData = sourceRowElement.outerHTML;
        targetElement.insertAdjacentElement(isBottom ? "afterend" : "beforebegin", sourceRowElement);
        doOperations.push({
            action: "insert",
            data: sourceRowData,
            id: sourceRowElement.getAttribute("data-node-id"),
            nextID: isBottom ? undefined : targetElement.getAttribute("data-node-id"),
            previousID: isBottom ? targetElement.getAttribute("data-node-id") : undefined,
            parentID: targetParentElement.getAttribute("data-node-id")
        });
    }
    const targetListStart = targetElement.getAttribute("data-type") === "NodeListItem" &&
        targetElement.getAttribute("data-subtype") === "o" ? getOrderedListStart(targetElement.parentElement) : undefined;
    const previousBlockElement = getPreviousBlockSibling(targetElement);
    const moveToResult = await moveTo(protyle, sourceElements, sourceRowElement || targetElement, isSameEditor,
        sourceRowElement || intoEmptyTab ? "afterbegin" : (isBottom ? "afterend" : "beforebegin"), isCopy, sourcePositions);
    if (sourceRowElement && isCopy) {
        clearCopiedColumnWidth(sourceRowElement, moveToResult.doOperations);
    }
    doOperations.push(...moveToResult.doOperations);
    const sourceUndoOperations = [...moveToResult.undoOperations];
    undoOperations.push(...sourceUndoOperations);
    if (sourceRowElement) {
        undoOperations.push({
            action: "delete",
            id: sourceRowElement.getAttribute("data-node-id")
        });
    }
    undoOperations.push(...wrapUndoOperations);
    const newSourceParentElement = moveToResult.newSourceElements;
    const unfoldHeadingElements = new Set<Element>();
    if (!isColumnDrop && isBottom &&
        targetElement.getAttribute("data-type") === "NodeHeading" &&
        targetElement.getAttribute("fold") === "1") {
        unfoldHeadingElements.add(targetElement);
    } else if (!isColumnDrop && !isBottom &&
        previousBlockElement?.getAttribute("data-type") === "NodeHeading" &&
        previousBlockElement.getAttribute("fold") === "1") {
        unfoldHeadingElements.add(previousBlockElement);
    }
    if (!isColumnDrop) {
        // 同一落点可由相邻块的上方或下方命中，统一展开会吸收目标内容的源标题。
        newSourceParentElement.forEach(item => {
            if (shouldUnfoldMovedHeading(item, getNextBlockSibling(item))) {
                unfoldHeadingElements.add(item);
            }
        });
    }
    unfoldHeadingElements.forEach(item => {
        const foldData = setFold(protyle, item, true, false, true);
        if (!foldData.doOperations?.length) {
            return;
        }
        foldData.doOperations[0].context = {
            focusId: sourceElements[0].getAttribute("data-node-id"),
        };
        doOperations.push(...foldData.doOperations);
        undoOperations.push(...foldData.undoOperations);
    });
    if (targetElement.getAttribute("data-type") === "NodeListItem" &&
        targetElement.getAttribute("data-subtype") === "o") {
        // https://github.com/siyuan-note/insider/issues/536
        Array.from(targetElement.parentElement.children).forEach((item) => {
            if (item.classList.contains("protyle-attr")) {
                return;
            }
            undoOperations.splice(0, 0, {
                action: "update",
                id: item.getAttribute("data-node-id"),
                data: item.outerHTML
            });
        });
        updateListOrder(targetElement.parentElement, targetListStart);
        Array.from(targetElement.parentElement.children).forEach((item) => {
            if (item.classList.contains("protyle-attr")) {
                return;
            }
            doOperations.push({
                action: "update",
                id: item.getAttribute("data-node-id"),
                data: item.outerHTML
            });
        });
    }
    // 移入/移出超级块后刷新拖拽手柄并重新分配宽度（如 A 拖到超级块内 B 前面，需在 A、B 间补手柄）
    const dragSbSet = new Set<Element>(originSbSet);
    if (isColumnDrop) {
        dragSbSet.add(targetParentElement);
    }
    [newSourceParentElement[0], targetElement].forEach(el => {
        const sb = el?.closest('[data-type="NodeSuperBlock"]');
        if (sb) {
            dragSbSet.add(sb);
        }
    });
    dragSbSet.forEach(sb => {
        refreshSbAndPersistWidth(sb, doOperations, undoOperations);
    });
    if (!sourceRowElement && newSourceParentElement.length > 1 &&
        newSourceParentElement[0].parentElement.classList.contains("sb") &&
        newSourceParentElement[0].parentElement.getAttribute("data-sb-layout") === "col") {
        // 合并到同一个 transaction，避免新超级块 id 在第二个 transaction 中找不到
        const mergeOperations = await turnsIntoOneTransaction({
            protyle,
            selectsElement: newSourceParentElement.reverse(),
            type: "BlocksMergeSuperBlock",
            level: "row",
            unfocus: true,
            getOperations: true
        });
        doOperations.push(...mergeOperations.doOperations);
        undoOperations.splice(0, 0, ...mergeOperations.undoOperations);
    }
    // 跨文档移动为可逆条目：全局撤销栈按 rootID 分栈联动，撤销时经 mutatedRootIDs 判定弹确认
    transaction(protyle, doOperations, undoOperations);
    if (document.contains(focusSourceElement)) {
        focusBlock(focusSourceElement);
    } else {
        focusBlock(targetElement);
    }
};

export const dropEvent = (protyle: IProtyle, editorElement: HTMLElement) => {
    let dragoverElement: Element;
    let kanbanGroupDragoverElement: HTMLElement;
    let kanbanGroupDragoverPosition: "left" | "right";
    let kanbanGroupDragHeight = "";
    const isLiteTabDrag = (event: DragEvent) => protyle.lite &&
        event.dataTransfer.types.includes(Constants.SIYUAN_DROP_TAB);
    const shouldCopyBlockDrag = (event: DragEvent) => isCopyBlockDrag(protyle.lite, event.ctrlKey,
        protyle.wysiwyg.element, window.siyuan.dragElement);
    const getReferenceGutterType = (event: DragEvent) => {
        const types = event.dataTransfer.types;
        if (isProtyleBlockDropAsReference(protyle) && types.includes(Constants.SIYUAN_DROP_BLOCK) &&
            !isFragmentBlockDrag(window.siyuan.dragElement)) {
            return types.find(type => type.startsWith(Constants.SIYUAN_DROP_GUTTER));
        }
    };
    const clearKanbanGroupDragover = () => {
        if (kanbanGroupDragoverElement) {
            kanbanGroupDragoverElement.classList.remove("dragover__left", "dragover__right");
            kanbanGroupDragoverElement.style.removeProperty("--b3-av-kanban-drag-height");
            kanbanGroupDragoverElement = undefined;
            kanbanGroupDragoverPosition = undefined;
        }
    };
    const clearBlockDragoverTarget = (scope: ParentNode = editorElement) => {
        cleanupDragIndicators(scope);
        dragoverElement = undefined;
    };
    editorElement.addEventListener("dragstart", (event) => {
        if (protyle.disabled) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        let target = event.target as HTMLElement;
        if (target.classList?.contains("av__gallery-img")) {
            target = hasClosestByClassName(target, "av__gallery-item") as HTMLElement;
        }
        if (!target) {
            return;
        }
        if (target.tagName === "IMG") {
            window.siyuan.dragElement = undefined;
            event.preventDefault();
            return;
        }
        const kanbanTitleElement = hasClosestByClassName(target, "av__group-title") as HTMLElement;

        if (target.classList) {
            if (hasClosestByClassName(target, "protyle-wysiwyg__embed")) {
                window.siyuan.dragElement = undefined;
                event.preventDefault();
            } else if (target.parentElement.parentElement.classList.contains("av__views")) {
                window.siyuan.dragElement = target;
                target.style.width = target.clientWidth + "px";
                target.style.opacity = ".36";
                event.dataTransfer.setData(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}ViewTab${Constants.ZWSP}${[target.previousElementSibling?.getAttribute("data-id")]}`,
                    target.outerHTML);
                return;
            } else if (target.classList.contains("protyle-action")) {
                target.parentElement.classList.add("protyle-wysiwyg--select");
                const ghostElement = document.createElement("div");
                ghostElement.className = protyle.wysiwyg.element.className;
                // 浏览器起拖时会再次命中检测，预览及其子元素不能遮挡圆点。
                ghostElement.inert = true;
                const cloneElement = target.parentElement.cloneNode(true) as Element;
                cloneElement.querySelectorAll(".iframe").forEach(item => {
                    item.remove();
                });
                ghostElement.append(cloneElement);
                ghostElement.setAttribute("style", `position:fixed;opacity:.1;width:${target.parentElement.clientWidth}px;padding:0;`);
                document.body.append(ghostElement);
                setDragTipGhost(ghostElement, 0, 0);
                event.dataTransfer.setDragImage(ghostElement, 0, 0);
                if (window.siyuan.touchDragActive) {
                    // 触屏保留 DOM ghost 供 touchDragBridge 跟随手指
                    window.siyuan.touchDragGhost = ghostElement;
                } else {
                    setTimeout(() => {
                        ghostElement.remove();
                    });
                }
                window.siyuan.dragTitle = getContenteditableElement(target.parentElement)?.textContent?.trim() || "";

                window.siyuan.dragElement = protyle.wysiwyg.element;
                event.dataTransfer.setData(Constants.SIYUAN_DROP_BLOCK, Constants.SIYUAN_DROP_BLOCK);
                event.dataTransfer.setData(`${Constants.SIYUAN_DROP_GUTTER}NodeListItem${Constants.ZWSP}${target.parentElement.getAttribute("data-subtype")}${Constants.ZWSP}${[target.parentElement.getAttribute("data-node-id")]}`,
                    protyle.wysiwyg.element.innerHTML);
                return;
            } else if (target.classList.contains("av__cell--header")) {
                window.siyuan.dragElement = target;
                event.dataTransfer.setData(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}Col${Constants.ZWSP}${[target.getAttribute("data-col-id")]}`,
                    target.outerHTML);
                return;
            } else if (kanbanTitleElement && kanbanTitleElement.getAttribute("draggable") === "true") {
                const groupElement = kanbanTitleElement.parentElement;
                const groupRect = groupElement.getBoundingClientRect();
                const ghostElement = document.createElement("div");
                ghostElement.className = groupElement.className;
                ghostElement.innerHTML = kanbanTitleElement.outerHTML;
                ghostElement.setAttribute("style", `left:1px;top:100vh;position:fixed;opacity:.1;padding:8px;z-index:8;width:${groupRect.width}px;`);
                document.body.append(ghostElement);
                event.dataTransfer.setDragImage(ghostElement, -10, -10);
                if (window.siyuan.touchDragActive) {
                    window.siyuan.touchDragGhost = ghostElement;
                } else {
                    setTimeout(() => {
                        ghostElement.remove();
                    });
                }
                let maxGroupHeight = groupRect.height;
                groupElement.parentElement.querySelectorAll(":scope > .av__kanban-group").forEach((item: HTMLElement) => {
                    maxGroupHeight = Math.max(maxGroupHeight, item.offsetHeight);
                });
                kanbanGroupDragHeight = `${maxGroupHeight}px`;
                groupElement.style.opacity = ".38";
                window.siyuan.dragElement = groupElement;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(`${KANBAN_GROUP_DRAG_TYPE}${groupElement.dataset.groupId}`, groupElement.outerHTML);
                return;
            } else if (target.classList.contains("av__gallery-item")) {
                const blockElement = hasClosestBlock(target);
                if (blockElement) {
                    const isSelected = target.classList.contains("av__gallery-item--select");
                    const groupID = (hasClosestByClassName(target, "av__body") as HTMLElement).dataset.groupId;
                    const selectIds = isSelected ? getAVSelectedItemPoints(blockElement).map(item =>
                        item.itemID + (item.groupID ? `@${item.groupID}` : "")) :
                        [target.dataset.id + (groupID ? `@${groupID}` : "")];
                    const ghostElement = document.createElement("div");
                    ghostElement.className = "protyle-wysiwyg protyle-wysiwyg--attr";
                    const isKanban = blockElement.getAttribute("data-av-type") === "kanban";
                    if (isKanban) {
                        ghostElement.innerHTML = `<div class="${blockElement.querySelector(".av__kanban").className}"></div>`;
                    }
                    let galleryElement: HTMLElement;
                    let cloneGalleryElement = document.createElement("div");
                    const selectElements = isSelected ?
                        Array.from(blockElement.querySelectorAll(".av__gallery-item--select")) : [target];
                    selectElements.forEach(item => {
                        if (!galleryElement || !galleryElement.contains(item)) {
                            galleryElement = item.parentElement;
                            cloneGalleryElement = document.createElement("div");
                            if (isKanban) {
                                cloneGalleryElement.className = "av__kanban-group";
                                cloneGalleryElement.setAttribute("style", item.parentElement.parentElement.parentElement.getAttribute("style"));
                                cloneGalleryElement.innerHTML = '<div class="av__gallery"></div>';
                                ghostElement.firstElementChild.appendChild(cloneGalleryElement);
                            } else {
                                cloneGalleryElement.classList.add("av__gallery");
                                cloneGalleryElement.setAttribute("style", `width: 100vw;margin-bottom: 16px;grid-template-columns: repeat(auto-fill, ${selectElements[0].clientWidth}px);`);
                                ghostElement.appendChild(cloneGalleryElement);
                            }
                        }
                        const cloneItem = item.cloneNode(true) as Element;
                        cloneItem.setAttribute("style", `height:${item.clientHeight}px;`);
                        cloneItem.classList.remove("av__gallery-item--select");
                        if (isKanban) {
                            cloneGalleryElement.firstElementChild.appendChild(cloneItem);
                        } else {
                            cloneGalleryElement.appendChild(cloneItem);
                        }
                    });
                    ghostElement.setAttribute("style", "left: 1px;top:100vh;position:fixed;opacity:.1;padding:0;z-index: 8");
                    document.body.append(ghostElement);
                    event.dataTransfer.setDragImage(ghostElement, -10, -10);
                    if (window.siyuan.touchDragActive) {
                        window.siyuan.touchDragGhost = ghostElement;
                    } else {
                        setTimeout(() => {
                            ghostElement.remove();
                        });
                    }
                    window.siyuan.dragElement = target;
                    event.dataTransfer.setData(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}GalleryItem${Constants.ZWSP}${selectIds}`,
                        ghostElement.outerHTML);
                }
                return;
            }
        }
        // 选中编辑器中的文字进行拖拽
        event.dataTransfer.setData(Constants.SIYUAN_DROP_EDITOR, Constants.SIYUAN_DROP_EDITOR);
        protyle.element.style.userSelect = "auto";
        document.onmousemove = null;
        document.onmouseup = null;
    });
    const insertBlockRefs = async (ids: string[]) => {
        let markdown = "";
        for (let i = 0; i < ids.length; i++) {
            if (ids.length > 1) {
                markdown += "- ";
            }
            const response = await fetchSyncPost("/api/block/getRefText", {id: ids[i]});
            markdown += `((${ids[i]} '${response.data}'))`;
            if (ids.length > 1 && i !== ids.length - 1) {
                markdown += "\n";
            }
        }
        insertHTML(protyle.lute.Md2BlockDOM(markdown), protyle);
    };
    const getAdjustedDragTarget = (event: DragEvent) => {
        const contentRect = protyle.contentElement.getBoundingClientRect();
        const editorStyle = getComputedStyle(editorElement);
        const editorLeft = contentRect.left + (parseFloat(editorStyle.paddingLeft) || 0);
        const editorRight = contentRect.left + protyle.contentElement.clientWidth -
            (parseFloat(editorStyle.paddingRight) || 0);
        const x = event.clientX < editorLeft ? editorLeft :
            (event.clientX >= editorRight ? editorRight - 6 : event.clientX);
        return document.elementFromPoint(x, event.clientY);
    };
    const getAttributeViewDropTarget = (event: DragEvent) => {
        const targets = [event.target as Node, getAdjustedDragTarget(event)];
        const hasTargetClass = (className: string) => targets.some(item => hasClosestByClassName(item, className));
        return {
            isAttributeView: hasTargetClass("av"),
            isItem: hasTargetClass("av__row") || hasTargetClass("av__row--util") ||
                hasTargetClass("av__gallery-item") || hasTargetClass("av__gallery-add"),
        };
    };
    const isAttributeViewTitleDrop = (event: DragEvent, range?: Range) => {
        const attributeViewTarget = getAttributeViewDropTarget(event);
        if (attributeViewTarget.isAttributeView && !attributeViewTarget.isItem) {
            return true;
        }
        const point = {x: event.clientX, y: event.clientY};
        if (isAttributeViewTitleTarget(event.target as Node, point) ||
            isAttributeViewTitleTarget(range?.startContainer || null, point)) {
            return true;
        }
        const probeOffset = 12;
        return [[0, 0], [probeOffset, 0], [-probeOffset, 0], [0, probeOffset], [0, -probeOffset]].some((offset) =>
            isAttributeViewTitleTarget(document.elementFromPoint(point.x + offset[0], point.y + offset[1]), point));
    };
    const focusBlockRefDrop = (event: DragEvent) => {
        if (event.y > protyle.wysiwyg.element.lastElementChild.getBoundingClientRect().bottom) {
            insertEmptyBlock(protyle, "afterend", protyle.wysiwyg.element.lastElementChild.getAttribute("data-node-id"));
            return true;
        }
        const range = getRangeByPoint(event.clientX, event.clientY);
        if (!range || isAttributeViewTitleDrop(event, range) ||
            isBlockRefDropTargetDisabled([event.target as Node, range.startContainer])) {
            return false;
        }
        focusByRange(range);
        return true;
    };
    const renderBlockRefDragover = (event: DragEvent) => {
        clearBlockDragoverTarget();
        editorElement.querySelectorAll("[select-start], [select-end]").forEach((item: HTMLElement) => {
            item.removeAttribute("select-start");
            item.removeAttribute("select-end");
        });
        const isWithinEditor = event.y <= protyle.wysiwyg.element.lastElementChild.getBoundingClientRect().bottom;
        const range = isWithinEditor ? getRangeByPoint(event.clientX, event.clientY) : undefined;
        if (isAttributeViewTitleDrop(event, range)) {
            event.dataTransfer.dropEffect = "none";
            hideDragTip();
            hideCaretLine();
            event.preventDefault();
            return;
        }
        if (range && isBlockRefDropTargetDisabled([event.target as Node, range.startContainer])) {
            event.dataTransfer.dropEffect = "none";
            hideDragTip();
            hideCaretLine();
            event.preventDefault();
            return;
        }
        if (isWithinEditor) {
            let caretLineShown = false;
            if (range) {
                const eventCellElement = hasClosestByTag(event.target as Node, "TD") ||
                    hasClosestByTag(event.target as Node, "TH");
                const rangeCellElement = hasClosestByTag(range.startContainer, "TD") ||
                    hasClosestByTag(range.startContainer, "TH");
                const cellElement = (eventCellElement || rangeCellElement) as HTMLElement | false;
                const cellRect = cellElement ? cellElement.getBoundingClientRect() : undefined;
                const blockElement = hasClosestBlock(range.startContainer) || hasClosestBlock(event.target as HTMLElement);
                const editableElement = hasClosestByAttribute(range.startContainer, "contenteditable", "true") ||
                    getContenteditableElement(blockElement as HTMLElement);
                const editableStyle = editableElement ? getComputedStyle(editableElement) : undefined;
                const rect = getCaretRect(range, editableStyle?.direction === "rtl");
                // 空单元格的 Range 可能返回整张表的矩形，需要确认光标矩形仍位于目标单元格内。
                const rectInCell = !cellRect || !rect || (
                    rect.left >= cellRect.left - 1 && rect.left <= cellRect.right + 1 &&
                    rect.top >= cellRect.top - 1 && rect.top + rect.height <= cellRect.bottom + 1
                );
                if (rect && rectInCell) {
                    showCaretLine(rect.left, rect.top, rect.height);
                    caretLineShown = true;
                } else if (cellElement && cellRect) {
                    const cellStyle = getComputedStyle(cellElement);
                    const paddingTop = parseFloat(cellStyle.paddingTop) || 0;
                    const paddingRight = parseFloat(cellStyle.paddingRight) || 0;
                    const paddingBottom = parseFloat(cellStyle.paddingBottom) || 0;
                    const paddingLeft = parseFloat(cellStyle.paddingLeft) || 0;
                    const contentLeft = cellRect.left + paddingLeft;
                    const contentRight = cellRect.right - paddingRight;
                    const contentHeight = Math.max(0, cellRect.height - paddingTop - paddingBottom);
                    const lineHeight = parseFloat(cellStyle.lineHeight) || contentHeight;
                    const height = Math.min(lineHeight, contentHeight);
                    let left = contentLeft;
                    if (cellStyle.textAlign === "center") {
                        left = (contentLeft + contentRight) / 2;
                    } else if (cellStyle.textAlign === "right" || cellStyle.textAlign === "-webkit-right" ||
                        (cellStyle.textAlign === "start" && cellStyle.direction === "rtl") ||
                        (cellStyle.textAlign === "end" && cellStyle.direction !== "rtl")) {
                        left = contentRight - 2;
                    }
                    let top = cellRect.top + paddingTop;
                    if (cellStyle.verticalAlign === "middle") {
                        top += (contentHeight - height) / 2;
                    } else if (cellStyle.verticalAlign === "bottom") {
                        top += contentHeight - height;
                    }
                    if (height > 0) {
                        showCaretLine(left, top, height);
                        caretLineShown = true;
                    }
                } else if (editableElement && editableStyle) {
                    const editableRect = editableElement.getBoundingClientRect();
                    const lineHeight = parseFloat(editableStyle.lineHeight) || editableRect.height;
                    const height = Math.min(lineHeight, editableRect.height);
                    if (height > 0) {
                        const left = editableStyle.direction === "rtl" ? editableRect.right - 2 : editableRect.left;
                        showCaretLine(left, editableRect.top + (editableRect.height - height) / 2, height);
                        caretLineShown = true;
                    }
                }
            }
            if (!caretLineShown) {
                hideCaretLine();
            }
        } else {
            hideCaretLine();
            const lastBlock = protyle.wysiwyg.element.lastElementChild as HTMLElement;
            if (lastBlock?.hasAttribute("data-node-id")) {
                lastBlock.classList.add("dragover__bottom");
            }
        }
        event.preventDefault();
    };
    editorElement.addEventListener("drop", async (event: DragEvent & { target: HTMLElement }) => {
        const isCopyDrag = shouldCopyBlockDrag(event);
        counter = 0;
        hideDragTip();
        window.siyuan.dragTitle = "";
        if (protyle.disabled || isLiteTabDrag(event) || event.dataTransfer.getData(Constants.SIYUAN_DROP_EDITOR)) {
            // 只读模式、lite 模式中的页签拖拽或编辑器内选中文字拖拽
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        const referenceGutterType = getReferenceGutterType(event);
        if (referenceGutterType || event.dataTransfer.types.includes(Constants.SIYUAN_DROP_BLOCK_REF)) {
            event.preventDefault();
            event.stopPropagation();
            const currentWorkspace = window.siyuan.config.system.workspaceDir.toLowerCase();
            let ids: unknown[] = [];
            if (referenceGutterType) {
                const [, , blockIDs, workspaceDir] = referenceGutterType.slice(Constants.SIYUAN_DROP_GUTTER.length).split(Constants.ZWSP);
                if (blockIDs && (!workspaceDir || workspaceDir === currentWorkspace)) {
                    ids = blockIDs.split(",");
                }
            } else {
                try {
                    const data = JSON.parse(event.dataTransfer.getData(Constants.SIYUAN_DROP_BLOCK_REF));
                    if (data.workspaceDir?.toLowerCase() === currentWorkspace && Array.isArray(data.ids)) {
                        ids = data.ids;
                    }
                } catch (e) {
                    console.warn("parse block reference drop data failed", e);
                }
            }
            const blockIDs = uniqueDragIds(ids.filter((id): id is string => typeof id === "string" && /^\d{14}-[0-9a-z]{7}$/.test(id)));
            const canInsert = blockIDs.length > 0 && !hasClosestByClassName(event.target, "av") && focusBlockRefDrop(event);
            hideCaretLine();
            clearBlockDragoverTarget();
            if (canInsert) {
                await insertBlockRefs(blockIDs);
            }
            return;
        }
        let gutterType = "";
        for (const type of event.dataTransfer.types) {
            if (type.startsWith(Constants.SIYUAN_DROP_GUTTER)) {
                gutterType = type;
            }
        }
        if (gutterType.startsWith(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}ViewTab${Constants.ZWSP}`.toLowerCase())) {
            const blockElement = hasClosestBlock(window.siyuan.dragElement);
            if (blockElement) {
                const avID = blockElement.getAttribute("data-av-id");
                const blockID = blockElement.getAttribute("data-node-id");
                const id = window.siyuan.dragElement.getAttribute("data-id");
                transaction(protyle, [{
                    action: "sortAttrViewView",
                    avID,
                    blockID,
                    id,
                    previousID: window.siyuan.dragElement.previousElementSibling?.getAttribute("data-id"),
                    data: "unRefresh"   // 不需要重新渲染
                }], [{
                    action: "sortAttrViewView",
                    avID,
                    blockID,
                    id,
                    previousID: gutterType.split(Constants.ZWSP).pop()
                }]);
            }
            return;
        }
        if (gutterType.startsWith(KANBAN_GROUP_DRAG_TYPE.toLowerCase())) {
            event.preventDefault();
            event.stopPropagation();
            const sourceElement = window.siyuan.dragElement as HTMLElement;
            const sourceKanbanElement = sourceElement?.parentElement;
            const targetElement = kanbanGroupDragoverElement;
            const targetKanbanElement = targetElement?.parentElement;
            if (sourceElement && targetElement && sourceElement !== targetElement &&
                sourceKanbanElement?.classList.contains("av__kanban") && sourceKanbanElement === targetKanbanElement) {
                const blockElement = hasClosestBlock(sourceElement);
                const sourceGroupID = sourceElement.dataset.groupId;
                const oldPreviousID = sourceElement.dataset.previousGroupId || "";
                let previousID = targetElement.classList.contains("dragover__left") ?
                    targetElement.dataset.previousGroupId || "" : targetElement.dataset.groupId;
                if (previousID === sourceGroupID) {
                    previousID = oldPreviousID;
                }
                if (blockElement && sourceGroupID && previousID !== oldPreviousID) {
                    let oldGroup: IAVGroup;
                    try {
                        oldGroup = JSON.parse(sourceElement.dataset.groupConfig);
                    } catch (e) {
                        console.warn("parse attribute view group config failed", e);
                    }
                    const undoOperations: IOperation[] = oldGroup && oldGroup.order !== 2 ? [{
                        action: "setAttrViewGroup",
                        avID: blockElement.getAttribute("data-av-id"),
                        blockID: blockElement.getAttribute("data-node-id"),
                        data: oldGroup,
                    }] : [{
                        action: "sortAttrViewGroup",
                        avID: blockElement.getAttribute("data-av-id"),
                        blockID: blockElement.getAttribute("data-node-id"),
                        previousID: oldPreviousID,
                        id: sourceGroupID,
                    }];
                    transaction(protyle, [{
                        action: "sortAttrViewGroup",
                        avID: blockElement.getAttribute("data-av-id"),
                        blockID: blockElement.getAttribute("data-node-id"),
                        previousID,
                        id: sourceGroupID,
                    }], undoOperations);
                }
            }
            if (sourceElement) {
                sourceElement.style.opacity = "";
            }
            clearKanbanGroupDragover();
            kanbanGroupDragHeight = "";
            window.siyuan.dragElement = undefined;
            return;
        }
        let targetElement = getBlockDragoverTarget(editorElement, dragoverElement);
        if (targetElement) {
            targetElement.classList.remove("dragover");
            targetElement.removeAttribute("select-start");
            targetElement.removeAttribute("select-end");
        }
        if (gutterType) {
            // 片段中的临时块不能作为正文的引用或嵌入查询目标。
            if ((event.altKey || event.shiftKey) && isFragmentBlockDrag(window.siyuan.dragElement)) {
                event.preventDefault();
                event.stopPropagation();
                clearBlockDragoverTarget();
                return;
            }
            // gutter 或反链面板拖拽
            const sourceElements: Element[] = [];
            const gutterTypes = gutterType.replace(Constants.SIYUAN_DROP_GUTTER, "").split(Constants.ZWSP);
            const selectedIds = uniqueDragIds(gutterTypes[2].split(","));
            let insertPosition: "before" | "after";
            if ((event.altKey || (event.shiftKey && protyle.lite)) &&
                isAttributeViewTitleDrop(event)) {
                event.preventDefault();
                event.stopPropagation();
                hideCaretLine();
                clearBlockDragoverTarget();
                return;
            }
            if (event.altKey || event.shiftKey) {
                if (event.y > protyle.wysiwyg.element.lastElementChild.getBoundingClientRect().bottom) {
                    insertEmptyBlock(protyle, "afterend", protyle.wysiwyg.element.lastElementChild.getAttribute("data-node-id"));
                } else {
                    const range = getRangeByPoint(event.clientX, event.clientY);
                    if ((event.altKey || (event.shiftKey && protyle.lite)) &&
                        isAttributeViewTitleDrop(event, range)) {
                        event.preventDefault();
                        event.stopPropagation();
                        hideCaretLine();
                        clearBlockDragoverTarget();
                        return;
                    }
                    if (isBlockRefDropTargetDisabled([event.target as Node, range.startContainer])) {
                        return;
                    } else {
                        // 嵌入块为块级插入，需按拖拽指示线统一目标与方向，避免光标命中块上半区时插入到下方。
                        if (event.shiftKey && SHIFT_EMBED_INSERT_TARGET_TYPES.includes(targetElement?.getAttribute("data-type"))) {
                            const editableElement = getContenteditableElement(targetElement);
                            const dragInsertPosition = getBlockDragInsertPosition(targetElement);
                            if (editableElement && dragInsertPosition) {
                                range.selectNodeContents(editableElement);
                                range.collapse(dragInsertPosition === "before");
                                insertPosition = dragInsertPosition;
                            }
                        }
                        focusByRange(range);
                    }
                }
            }
            if (event.altKey || (event.shiftKey && protyle.lite)) {
                // 引用：getRefText → Md2BlockDOM((id 'text'))
                // lite 模式下 Shift（原嵌入块）也走引用，避免依赖后端 SQL 查询的嵌入块。
                await insertBlockRefs(selectedIds);
            } else if (event.shiftKey) {
                let html = "";
                selectedIds.forEach(item => {
                    html += `{{select * from blocks where id='${item}'}}\n`;
                });
                insertHTML(protyle.lute.SpinBlockDOM(html), protyle, true, false, false, insertPosition);
                blockRender(protyle, protyle.wysiwyg.element);
            } else if (targetElement && targetElement.className.indexOf("dragover__") > -1) {
                let queryClass = "";
                selectedIds.forEach(item => {
                    queryClass += `[data-node-id="${item}"],`;
                });
                const sourceElementIds = new Set<string>();
                const appendSourceElement = (elementItem: Element) => {
                    const id = elementItem.getAttribute("data-node-id");
                    if (!id || sourceElementIds.has(id) || isInEmbedBlock(elementItem)) {
                        return;
                    }
                    sourceElementIds.add(id);
                    sourceElements.push(elementItem);
                };
                if (window.siyuan.dragElement) {
                    window.siyuan.dragElement.querySelectorAll(queryClass.substring(0, queryClass.length - 1)).forEach(elementItem => {
                        appendSourceElement(elementItem);
                    });
                }
                const missingSourceIds = getMissingDragIds(selectedIds, sourceElementIds);
                if (missingSourceIds.length > 0 &&
                    window.siyuan.config.system.workspaceDir.toLowerCase() === gutterTypes[3]) {
                    // 跨窗口拖拽或动态加载卸载源块时，从拖拽快照中补齐源块
                    // 不能跨工作区域拖拽 https://github.com/siyuan-note/siyuan/issues/13582
                    const dragData = parseBlockDragData(event.dataTransfer.getData(gutterType));
                    const sourceProtyleElement = document.createElement("div");
                    sourceProtyleElement.setAttribute(DRAG_SOURCE_NOTEBOOK_ID, dragData.notebookID);
                    sourceProtyleElement.setAttribute(DRAG_SOURCE_ROOT_ID, dragData.rootID);
                    sourceProtyleElement.innerHTML = dragData.html;
                    const missingSourceSelector = missingSourceIds.map(id => `[data-node-id="${id}"]`).join(",");
                    sourceProtyleElement.querySelectorAll(missingSourceSelector).forEach(elementItem => {
                        appendSourceElement(elementItem);
                    });
                }

                const sourceIds: string [] = [];
                const srcs: IOperationSrcs[] = [];
                sourceElements.forEach(item => {
                    item.classList.remove("protyle-wysiwyg--hl");
                    item.removeAttribute("select-start");
                    item.removeAttribute("select-end");
                    // 反链提及有高亮，如果拖拽到正文的话，应移除
                    item.querySelectorAll('[data-type="search-mark"]').forEach(markItem => {
                        markItem.outerHTML = markItem.innerHTML;
                    });
                    const id = item.getAttribute("data-node-id");
                    sourceIds.push(id);
                    srcs.push({
                        itemID: Lute.NewNodeID(),
                        id,
                        isDetached: false,
                    });
                });

                hideElements(["gutter"], protyle);

                const targetClass = targetElement.className.split(" ");
                targetElement.classList.remove("dragover__bottom", "dragover__top", "dragover__left", "dragover__right",
                    "dragover__bottom--sibling", "dragover__top--sibling", "dragover__bottom--child", "dragover__top--child");
                (targetElement as HTMLElement).style.removeProperty("--drag-indent");
                (targetElement as HTMLElement).style.removeProperty("--drag-guides");
                (targetElement as HTMLElement).style.removeProperty("--drag-line-left");
                (targetElement as HTMLElement).style.removeProperty("--drag-base-bg");
                (targetElement as HTMLElement).style.removeProperty("--drag-base-bg");

                if (targetElement.classList.contains("av__cell")) {
                    const blockElement = hasClosestBlock(targetElement);
                    if (blockElement) {
                        const avID = blockElement.getAttribute("data-av-id");
                        let previousID = "";
                        if (targetClass.includes("dragover__left")) {
                            if (targetElement.previousElementSibling) {
                                if (targetElement.previousElementSibling.classList.contains("av__colsticky")) {
                                    previousID = targetElement.previousElementSibling.lastElementChild.getAttribute("data-col-id");
                                } else {
                                    previousID = targetElement.previousElementSibling.getAttribute("data-col-id");
                                }
                            }
                        } else {
                            previousID = targetElement.getAttribute("data-col-id");
                        }
                        let oldPreviousID = "";
                        const rowElement = hasClosestByClassName(targetElement, "av__row");
                        if (rowElement) {
                            const oldPreviousElement = rowElement.querySelector(`[data-col-id="${gutterTypes[2]}"`)?.previousElementSibling;
                            if (oldPreviousElement) {
                                if (oldPreviousElement.classList.contains("av__colsticky")) {
                                    oldPreviousID = oldPreviousElement.lastElementChild.getAttribute("data-col-id");
                                } else {
                                    oldPreviousID = oldPreviousElement.getAttribute("data-col-id");
                                }
                            }
                        }
                        if (previousID !== oldPreviousID && previousID !== gutterTypes[2]) {
                            transaction(protyle, [{
                                action: "sortAttrViewCol",
                                avID,
                                previousID,
                                id: gutterTypes[2],
                                blockID: blockElement.dataset.nodeId,
                            }], [{
                                action: "sortAttrViewCol",
                                avID,
                                previousID: oldPreviousID,
                                id: gutterTypes[2],
                                blockID: blockElement.dataset.nodeId,
                            }]);
                        }
                    }
                } else if (targetElement.classList.contains("av__row")) {
                    // 拖拽到属性视图 table 内
                    const blockElement = hasClosestBlock(targetElement);
                    if (blockElement) {
                        let previousID = "";
                        if (targetClass.includes("dragover__bottom")) {
                            previousID = targetElement.getAttribute("data-id") || "";
                        } else {
                            previousID = getAVPreviousItemID(
                                hasClosestByClassName(targetElement, "av__body"), targetElement.getAttribute("data-id"));
                        }
                        const avID = blockElement.getAttribute("data-av-id");
                        if (gutterTypes[0] === "nodeattributeviewrowmenu") {
                            if (dropSubItems(protyle, blockElement, targetElement as HTMLElement, selectedIds, targetClass)) {
                                window.siyuan.dragElement = undefined;
                                return;
                            }
                            // 行内拖拽
                            const doOperations: IOperation[] = [];
                            const undoOperations: IOperation[] = [];
                            const targetGroupID = targetElement.parentElement.getAttribute("data-group-id");
                            selectedIds.reverse().forEach(item => {
                                const items = item.split("@");
                                const id = items[0];
                                const groupID = items[1] || "";
                                const sourceRowElement = blockElement.querySelector(
                                    `.av__body${groupID ? `[data-group-id="${groupID}"]` : ""} .av__row[data-id="${id}"]`);
                                const undoPreviousId = getAVPreviousItemID(
                                    hasClosestByClassName(sourceRowElement, "av__body"), id);
                                if (previousID !== id && undoPreviousId !== previousID || (
                                    (undoPreviousId === "" && previousID === "" && targetGroupID !== groupID)
                                )) {
                                    doOperations.push({
                                        action: "sortAttrViewRow",
                                        avID,
                                        previousID,
                                        id,
                                        blockID: blockElement.dataset.nodeId,
                                        groupID,
                                        targetGroupID,
                                    });
                                    undoOperations.push({
                                        action: "sortAttrViewRow",
                                        avID,
                                        previousID: undoPreviousId,
                                        id,
                                        blockID: blockElement.dataset.nodeId,
                                        groupID: targetGroupID,
                                        targetGroupID: groupID,
                                    });
                                }
                            });
                            sortAVRows(protyle, blockElement, selectedIds, targetGroupID, previousID,
                                targetClass.includes("dragover__bottom") ? "" : targetElement.getAttribute("data-id") || "",
                                doOperations, undoOperations);
                        } else {
                            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
                            const bodyElement = hasClosestByClassName(targetElement, "av__body");
                            const groupID = bodyElement && bodyElement.getAttribute("data-group-id");
                            transaction(protyle, [{
                                action: "insertAttrViewBlock",
                                avID,
                                previousID,
                                srcs,
                                blockID: blockElement.dataset.nodeId,
                                groupID,
                                viewID: getAVViewID(blockElement),
                                context: getAVFilteredTipContext("target", protyle),
                            }, {
                                action: "doUpdateUpdated",
                                id: blockElement.dataset.nodeId,
                                data: newUpdated,
                            }], [{
                                action: "removeAttrViewBlock",
                                srcIDs: sourceIds,
                                avID,
                            }, {
                                action: "doUpdateUpdated",
                                id: blockElement.dataset.nodeId,
                                data: blockElement.getAttribute("updated")
                            }]);
                            blockElement.setAttribute("updated", newUpdated);
                            insertAttrViewBlockAnimation({
                                protyle,
                                blockElement,
                                srcIDs: sourceIds,
                                previousId: previousID,
                                groupID
                            });
                        }
                    }
                } else if (targetElement.classList.contains("av__gallery-item") || targetElement.classList.contains("av__gallery-add")) {
                    // 拖拽到属性视图 gallery 内
                    const blockElement = hasClosestBlock(targetElement);
                    if (blockElement) {
                        let previousID = "";
                        if (targetClass.includes("dragover__right") || targetClass.includes("dragover__bottom")) {
                            previousID = targetElement.getAttribute("data-id") || "";
                        } else if (targetClass.includes("dragover__top") || targetClass.includes("dragover__left")) {
                            previousID = targetElement.previousElementSibling?.getAttribute("data-id") || "";
                        }
                        const avID = blockElement.getAttribute("data-av-id");
                        if (gutterTypes[1] === "galleryitem" && gutterTypes[0] === "nodeattributeview") {
                            // gallery item 内部拖拽
                            const doOperations: IOperation[] = [];
                            const undoOperations: IOperation[] = [];
                            const targetGroupID = targetElement.parentElement.parentElement.getAttribute("data-group-id");
                            selectedIds.reverse().forEach(item => {
                                const items = item.split("@");
                                const id = items[0];
                                const groupID = items[1] || "";
                                const undoPreviousId = getAVPreviousItemID(
                                    blockElement.querySelector<HTMLElement>(`.av__body[data-group-id="${groupID}"]`), id);
                                if (previousID !== item && undoPreviousId !== previousID || (
                                    (undoPreviousId === "" && previousID === "" && targetGroupID !== groupID)
                                )) {
                                    doOperations.push({
                                        action: "sortAttrViewRow",
                                        avID,
                                        previousID,
                                        id,
                                        blockID: blockElement.dataset.nodeId,
                                        groupID,
                                        targetGroupID,
                                    });
                                    undoOperations.push({
                                        action: "sortAttrViewRow",
                                        avID,
                                        previousID: undoPreviousId,
                                        id,
                                        blockID: blockElement.dataset.nodeId,
                                        groupID: targetGroupID,
                                        targetGroupID: groupID,
                                    });
                                }
                            });
                            sortAVRows(protyle, blockElement, selectedIds, targetGroupID, previousID,
                                targetClass.includes("dragover__top") || targetClass.includes("dragover__left") ?
                                    targetElement.getAttribute("data-id") || "" : "",
                                doOperations, undoOperations);
                        } else {
                            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
                            const bodyElement = hasClosestByClassName(targetElement, "av__body");
                            transaction(protyle, [{
                                action: "insertAttrViewBlock",
                                avID,
                                previousID,
                                srcs,
                                blockID: blockElement.dataset.nodeId,
                                groupID: bodyElement && bodyElement.getAttribute("data-group-id"),
                                viewID: getAVViewID(blockElement),
                                context: getAVFilteredTipContext("target", protyle),
                            }, {
                                action: "doUpdateUpdated",
                                id: blockElement.dataset.nodeId,
                                data: newUpdated,
                            }], [{
                                action: "removeAttrViewBlock",
                                srcIDs: sourceIds,
                                avID,
                            }, {
                                action: "doUpdateUpdated",
                                id: blockElement.dataset.nodeId,
                                data: blockElement.getAttribute("updated")
                            }]);
                            blockElement.setAttribute("updated", newUpdated);
                            insertGalleryItemAnimation({
                                protyle,
                                blockElement,
                                srcIDs: sourceIds,
                                previousId: previousID,
                                groupID: targetElement.parentElement.getAttribute("data-group-id")
                            });
                        }
                    }
                } else if (sourceElements.length > 0) {
                    if (targetElement.classList.contains("tab-item-content")) {
                        await dragSame(protyle, sourceElements, targetElement, false, isCopyDrag);
                        dragoverElement = undefined;
                        return;
                    }
                    const isChild = targetClass.some((c: string) => c.indexOf("--child") > -1);
                    const isBottom = targetClass.some((c: string) => c.indexOf("dragover__bottom") === 0);

                    // 列表项/列表块拖到自身、子孙、或原位置时无操作，避免源被移出形成单独列表
                    const isListItemSource = gutterTypes[0] === "nodelistitem" || gutterTypes[0] === "nodelist";
                    if (isListItemSource) {
                        // 源列表项在目标列表容器内部时无操作（子列表项拖到父列表底部/顶部）
                        if (targetElement.classList.contains("list") &&
                            sourceElements.some(s => targetElement.contains(s))) {
                            dragoverElement = undefined;
                            return;
                        }
                        // targetElement 可能是列表项的子块（如 .p）或列表容器（.list），需找到对应 .li 再判断
                        const targetLi = getTargetListItem(targetElement, isBottom);
                        if (targetLi) {
                            const isNoOpDrop = sourceElements.some(source =>
                                source === targetLi ||                                              // 拖到自身
                                source.contains(targetLi) ||                                        // 拖到子孙中
                                (!isChild && isBottom && source === targetLi.nextElementSibling) ||  // 底部同级：源原本就在目标后面
                                (!isChild && !isBottom && source === targetLi.previousElementSibling)); // 顶部同级：源原本就在目标前面
                            // Ctrl(复制)/Shift(嵌入)/Alt(引用) 走各自的 drop 分支，不进此移动 no-op；此处仅纯移动需拦截
                            if (isNoOpDrop && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                                dragoverElement = undefined;
                                return;
                            }
                        } else {
                            // 列表项/列表块拖到列表外紧邻块或父列表时无操作（含多级嵌套），避免源被移出形成独立列表
                            const sourceSelected = sourceElements[0];
                            if (sourceSelected && (sourceSelected.classList.contains("li") || sourceSelected.classList.contains("list"))) {
                                // 源在目标列表容器内部时无操作
                                if (targetElement.classList.contains("list") && targetElement.contains(sourceSelected)) {
                                    dragoverElement = undefined;
                                    return;
                                }
                                let current: Element = sourceSelected;
                                while (current && current !== editorElement) {
                                    if (current.classList.contains("list") || current.classList.contains("li")) {
                                        const checkSiblings = (container: Element) => {
                                            let prevSibling = container.previousElementSibling;
                                            while (prevSibling && prevSibling.classList.contains("protyle-attr")) {
                                                prevSibling = prevSibling.previousElementSibling;
                                            }
                                            let nextSibling = container.nextElementSibling;
                                            while (nextSibling && nextSibling.classList.contains("protyle-attr")) {
                                                nextSibling = nextSibling.nextElementSibling;
                                            }
                                            return targetElement === prevSibling || targetElement === nextSibling;
                                        };
                                        if (checkSiblings(current)) {
                                            // 源列表本身是文档顶层块、目标是其顶层紧邻块时，属合法顶层重排
                                            // （moveTo 会为新位置新建合法列表包装），不拦截
                                            if (current.parentElement === editorElement) {
                                                break;
                                            }
                                            dragoverElement = undefined;
                                            return;
                                        }
                                    }
                                    current = current.parentElement;
                                }
                            }
                        }
                    }

                    // 完整列表的边界指示表示块间插入；列表项的同级、子级指示才表示合并到列表内。
                    const isColSbChildList = targetElement.parentElement?.getAttribute("data-type") === "NodeSuperBlock" &&
                        targetElement.parentElement?.getAttribute("data-sb-layout") === "col";
                    const keepListBlockTarget = shouldKeepListBlockDragTarget(gutterTypes[0], targetClass,
                        isColSbChildList);
                    if (isListItemSource && targetElement.classList.contains("list") &&
                        !keepListBlockTarget) {
                        const targetListItem = getTargetListItem(targetElement, isBottom);
                        if (targetListItem) {
                            targetElement = targetListItem;
                        }
                    }

                    if (targetElement.getAttribute("data-type") === "NodeListItem") {
                        const expandedElements: Element[] = [];
                        sourceElements.forEach(item => {
                            if (item.getAttribute("data-type") === "NodeList") {
                                Array.from(item.children).forEach((li) => {
                                    if (li.classList.contains("li")) {
                                        expandedElements.push(li);
                                    }
                                });
                            } else {
                                expandedElements.push(item);
                            }
                        });
                        if (expandedElements.length > 0) {
                            sourceElements.length = 0;
                            sourceElements.push(...expandedElements);
                        }
                    }
                    const hasContentBlockSource = sourceElements.some(item =>
                        !["NodeList", "NodeListItem"].includes(item.getAttribute("data-type")));
                    const isRightSuperBlockEdge = targetClass.includes("dragover__right");
                    const sameSuperBlockEdgeTarget = targetClass.includes("dragover__left") || isRightSuperBlockEdge ?
                        getSameSuperBlockEdgeTarget(sourceElements, targetElement, isRightSuperBlockEdge) : undefined;

                    // 非列表项源（如段落）拖到子列表首项上方间隙：列表只能包含列表项，段落无法成为 .li 的同级，
                    // 而该间隙的语义实为"插入到父列表项内容末尾（子列表之前）"，故锚点改为父列表项，
                    // 将段落作为父列表项内容插到子列表之前。命中后立即结束落盘，避免后续通用分支重复移动。
                    if (hasContentBlockSource && !isChild && targetElement.getAttribute("data-type") === "NodeListItem") {
                        const parentLi = targetElement.parentElement?.parentElement;
                        if (targetClass.some((c: string) => c.indexOf("dragover__top--sibling") === 0) &&
                            parentLi?.classList.contains("li")) {
                            const contentLi = parentLi as HTMLElement;
                            const contentBlocks = Array.from(contentLi.children).filter(
                                c => c.hasAttribute("data-node-id") && !c.classList.contains("list"));
                            const anchorBlock = contentBlocks.length > 0 ? contentBlocks[contentBlocks.length - 1] : null;
                            if (anchorBlock) {
                                // 插到最后一个内容块之后：moveTo 会把段落放在子列表之前，形成列表项内容
                                await dragSame(protyle, sourceElements, anchorBlock, true, isCopyDrag);
                            } else {
                                await dragSame(protyle, sourceElements, contentLi, isBottom, isCopyDrag);
                            }
                            dragoverElement = undefined;
                            return;
                        }
                    }

                    if (hasContentBlockSource && !isChild &&
                        targetElement.getAttribute("data-type") === "NodeListItem") {
                        // 普通内容块不能成为列表块的直接子节点。
                        dragoverElement = undefined;
                        return;
                    }

                    if (isChild && targetElement.getAttribute("data-type") === "NodeListItem") {
                        const nestedList = Array.from(targetElement.children).find(c => c.classList.contains("list"));
                        let nestedTarget: Element;
                        if (nestedList) {
                            const liChildren = Array.from(nestedList.children).filter(c => c.classList.contains("li"));
                            if (isBottom) {
                                nestedTarget = liChildren.length > 0 ? liChildren[liChildren.length - 1] : null;
                            } else {
                                nestedTarget = liChildren.length > 0 ? liChildren[0] : null;
                            }
                        }
                        if (nestedTarget) {
                            // 拖拽自身子列表项到父项位置时，nestedTarget 可能就是源项自身，需跳过避免自己拖到自己
                            if (!sourceElements.includes(nestedTarget)) {
                                dragSame(protyle, sourceElements, nestedTarget, isBottom, isCopyDrag);
                            }
                        } else {
                            // 目标列表项无嵌套子列表：定位其最后一个内容块，在其后插入，
                            // moveTo 会自动创建嵌套列表包装源列表项，形成子项结构
                            const contentBlocks = Array.from(targetElement.children).filter(
                                c => c.hasAttribute("data-node-id") && !c.classList.contains("list"));
                            const lastContentBlock = contentBlocks[contentBlocks.length - 1];
                            if (lastContentBlock) {
                                // 嵌套列表始终创建在最后一个内容块之后
                                dragSame(protyle, sourceElements, lastContentBlock, true, isCopyDrag);
                            } else {
                                dragSame(protyle, sourceElements, targetElement, isBottom, isCopyDrag);
                            }
                        }
                    } else if (sameSuperBlockEdgeTarget) {
                        dragSame(protyle, sourceElements, sameSuperBlockEdgeTarget, isRightSuperBlockEdge, isCopyDrag);
                    } else if (targetElement.parentElement.getAttribute("data-type") === "NodeSuperBlock" &&
                        targetElement.parentElement.getAttribute("data-sb-layout") === "col") {
                        if (targetClass.includes("dragover__left") || targetClass.includes("dragover__right")) {
                            // Mac 上 ⌘ 无法进行拖拽
                            dragSame(protyle, sourceElements, targetElement, targetClass.includes("dragover__right"), isCopyDrag);
                        } else {
                            dragSb(protyle, sourceElements, targetElement, isBottom, "row", isCopyDrag);
                        }
                    } else {
                        // 列表项拖到列表容器边缘时禁止形成横向超级块（列表块拖到列表边缘可形成超级块）
                        const isListItemOnlySource = gutterTypes[0] === "nodelistitem";
                        const isListTarget = targetElement.classList.contains("list");
                        if (isListItemOnlySource && isListTarget &&
                            (targetClass.includes("dragover__left") || targetClass.includes("dragover__right"))) {
                            // 列表项拖到列表左右边缘：无操作
                        } else if (targetClass.includes("dragover__left") || targetClass.includes("dragover__right")) {
                            dragSb(protyle, sourceElements, targetElement, targetClass.includes("dragover__right"), "col", isCopyDrag);
                        } else {
                            dragSame(protyle, sourceElements, targetElement, isBottom, isCopyDrag);
                        }
                    }

                    // https://github.com/siyuan-note/siyuan/issues/10528#issuecomment-2205165824
                    editorElement.querySelectorAll(".protyle-wysiwyg--empty").forEach(item => {
                        item.classList.remove("protyle-wysiwyg--empty");
                    });
                }
                dragoverElement = undefined;
            }
        } else if (event.dataTransfer.getData(Constants.SIYUAN_DROP_FILE)?.split("-").length > 1) {
            // 文件树拖拽
            const ids = event.dataTransfer.getData(Constants.SIYUAN_DROP_FILE).split(",");
            const attributeViewTarget = getAttributeViewDropTarget(event);
            if (!event.altKey && attributeViewTarget.isAttributeView && !attributeViewTarget.isItem) {
                event.preventDefault();
                event.stopPropagation();
                hideCaretLine();
                clearBlockDragoverTarget();
                return;
            }
            if (!event.altKey && (!targetElement || (
                !targetElement.classList.contains("av__row") && !targetElement.classList.contains("av__gallery-item") &&
                !targetElement.classList.contains("av__gallery-add")
            ))) {
                if (!focusBlockRefDrop(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    hideCaretLine();
                    clearBlockDragoverTarget();
                    return;
                }
                await insertBlockRefs(ids);
            } else if (targetElement && !protyle.options.backlinkData && targetElement.className.indexOf("dragover__") > -1) {
                const scrollTop = protyle.contentElement.scrollTop;
                if (targetElement.classList.contains("av__row") ||
                    targetElement.classList.contains("av__gallery-item") ||
                    targetElement.classList.contains("av__gallery-add")) {
                    // 拖拽到属性视图内
                    const blockElement = hasClosestBlock(targetElement);
                    if (blockElement) {
                        const bodyElement = hasClosestByClassName(targetElement, "av__body");
                        const position = getBlockDragInsertPosition(targetElement);
                        const targetID = targetElement.getAttribute("data-id") || "";
                        const parentID = blockElement.hasAttribute("data-sub-items-nested") ?
                            targetElement.getAttribute("data-parent-id") ?? undefined : undefined;
                        const nextID = parentID !== undefined && position === "before" &&
                            !getAVData(blockElement)?.view.sorts?.length ? targetID : undefined;
                        const previousID = position === "after" ? targetID :
                            position === "before" ? getAVPreviousItemID(bodyElement, targetID) : "";
                        const avID = blockElement.getAttribute("data-av-id");
                        const newUpdated = dayjs().format("YYYYMMDDHHmmss");
                        const srcs: IOperationSrcs[] = [];
                        const groupID = bodyElement && bodyElement.getAttribute("data-group-id");
                        ids.forEach(id => {
                            srcs.push({
                                itemID: Lute.NewNodeID(),
                                id,
                                isDetached: false,
                            });
                        });
                        transaction(protyle, [{
                            action: "insertAttrViewBlock",
                            avID,
                            parentID,
                            previousID,
                            nextID,
                            srcs,
                            blockID: blockElement.dataset.nodeId,
                            groupID,
                            viewID: getAVViewID(blockElement),
                            context: getAVFilteredTipContext("target", protyle),
                        }, {
                            action: "doUpdateUpdated",
                            id: blockElement.dataset.nodeId,
                            data: newUpdated,
                        }], [{
                            action: "removeAttrViewBlock",
                            srcIDs: srcs.map(src => src.itemID),
                            avID,
                        }, {
                            action: "doUpdateUpdated",
                            id: blockElement.dataset.nodeId,
                            data: blockElement.getAttribute("updated")
                        }]);
                        if (parentID === undefined) {
                            insertAttrViewBlockAnimation({
                                protyle,
                                blockElement,
                                srcIDs: ids,
                                previousId: previousID,
                                groupID
                            });
                        }
                        blockElement.setAttribute("updated", newUpdated);
                    }
                } else {
                    if (targetElement.classList.contains("dragover__bottom")) {
                        for (let i = ids.length - 1; i > -1; i--) {
                            if (ids[i]) {
                                await fetchSyncPost("/api/filetree/doc2Heading", {
                                    srcID: ids[i],
                                    after: true,
                                    targetID: targetElement.getAttribute("data-node-id"),
                                });
                            }
                        }
                    } else {
                        for (let i = 0; i < ids.length; i++) {
                            if (ids[i]) {
                                await fetchSyncPost("/api/filetree/doc2Heading", {
                                    srcID: ids[i],
                                    after: false,
                                    targetID: targetElement.getAttribute("data-node-id"),
                                });
                            }
                        }
                    }

                    const getDocParam: FileTreeGetDocRequestInput = {
                        id: protyle.block.id,
                        size: window.siyuan.config.editor.dynamicLoadBlocks,
                    };
                    if (isEncryptedBox(protyle.notebookId)) {
                        getDocParam.notebook = protyle.notebookId;
                    }
                    fetchPost("/api/filetree/getDoc", getDocParam, getResponse => {
                        onGet({data: getResponse, protyle});
                        /// #if !MOBILE
                        // 文档标题互转后，需更新大纲
                        updatePanelByEditor({
                            protyle,
                            focus: false,
                            pushBackStack: false,
                            reload: true,
                            resize: false,
                        });
                        /// #endif
                        // 文档标题互转后，编辑区会跳转到开头 https://github.com/siyuan-note/siyuan/issues/2939
                        setTimeout(() => {
                            protyle.contentElement.scrollTop = scrollTop;
                            protyle.scroll.lastScrollTop = scrollTop - 1;
                        }, Constants.TIMEOUT_LOAD);
                    });
                }
                targetElement.classList.remove("dragover__bottom", "dragover__top", "dragover__left", "dragover__right");
            }
        } else if (!window.siyuan.dragElement && (
            event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes("text/html")
        )) {
            event.preventDefault();
            // 外部文件拖入编辑器中或者编辑器内选中文字拖拽
            // https://github.com/siyuan-note/siyuan/issues/9544
            const avElement = hasClosestByClassName(event.target, "av");
            if (!avElement) {
                const range = getRangeByPoint(event.clientX, event.clientY);
                protyle.toolbar.range = range;
                focusByRange(range);
                if (event.dataTransfer.types.includes("Files") && !isBrowser() &&
                    getHostCapabilities().localFileSystem) {
                    const files = getLocalDropFiles(event.dataTransfer.files, file => webUtils.getPathForFile(file));
                    if (!files) {
                        paste(protyle, event, {
                            htmlAsIframe: window.siyuan.config.editor.dragHTMLFileToIframe && !event.altKey,
                        });
                    } else if (files.length > 0) {
                        uploadLocalFiles(files, protyle, !event.altKey, {
                            htmlAsIframe: window.siyuan.config.editor.dragHTMLFileToIframe && !event.altKey,
                            source: "drop",
                            target: "editor",
                            position: {x: event.clientX, y: event.clientY},
                        });
                    }
                } else {
                    paste(protyle, event, {
                        htmlAsIframe: event.dataTransfer.types.includes("Files") &&
                            window.siyuan.config.editor.dragHTMLFileToIframe && !event.altKey,
                    });
                }
                clearSelect(["av", "img"], protyle.wysiwyg.element);
            } else {
                const cellElement = hasClosestByClassName(event.target, "av__cell");
                if (cellElement) {
                    if (getTypeByCellElement(cellElement) === "mAsset" && hasDataTransferFiles(event.dataTransfer.types)) {
                        /// #if !BROWSER
                        if (!getHostCapabilities().localFileSystem) {
                            focusBlock(hasClosestBlock(cellElement) as HTMLElement);
                            dragUploadFiles(event.dataTransfer.files, protyle, cellElement,
                                {x: event.clientX, y: event.clientY});
                        } else {
                            const files = getLocalDropFiles(event.dataTransfer.files,
                                file => webUtils.getPathForFile(file));
                            if (!files) {
                                focusBlock(hasClosestBlock(cellElement) as HTMLElement);
                                dragUploadFiles(event.dataTransfer.files, protyle, cellElement,
                                    {x: event.clientX, y: event.clientY});
                            } else {
                                dragUpload(files, protyle, cellElement, {x: event.clientX, y: event.clientY});
                            }
                        }
                        /// #else
                        focusBlock(hasClosestBlock(cellElement) as HTMLElement);
                        dragUploadFiles(event.dataTransfer.files, protyle, cellElement,
                            {x: event.clientX, y: event.clientY});
                        /// #endif
                    }
                }
            }
        }
        if (window.siyuan.dragElement) {
            window.siyuan.dragElement.style.opacity = "";
            window.siyuan.dragElement = undefined;
        }
        // Clean up all drag indicators unconditionally after drop/cancel
        clearKanbanGroupDragover();
        kanbanGroupDragHeight = "";
        clearBlockDragoverTarget(document);
    });
    const getListDragTarget = createListDragTarget();
    let disabledPosition: string;
    const getDragTargetText = (element: HTMLElement) => {
        const text = getContenteditableElement(element)?.textContent?.trim() || "";
        const characters = Array.from(text);
        return characters.length > 20 ? characters.slice(0, 20).join("") + "..." : text;
    };
    // 列表项目标的插入点与提示处理：设置 class、CSS 变量、showDragTip
    const applyLiTarget = (htmlTarget: HTMLElement, event: DragEvent, canDropAsSibling = true): void => {
        clearBlockDragoverTarget();
        const {position, isChild, apply} = getListDragTarget(htmlTarget, event);
        if (!canDropAsSibling && !isChild) {
            hideDragTip();
            return;
        }
        // 源列表项拖到自身、子孙中、或原位置时不显示高亮与提示
        const sourceElements = Array.from(editorElement.querySelectorAll(".protyle-wysiwyg--select")) as HTMLElement[];
        const isNoOp = sourceElements.some(source =>
            source === htmlTarget ||                                    // 拖到自身
            source.contains(htmlTarget) ||                              // 拖到子孙中
            (!isChild && position === "bottom" && source === htmlTarget.nextElementSibling) ||  // 底部同级：源原本就在目标后面
            (position === "top" && source === htmlTarget.previousElementSibling));              // 顶部同级：源原本就在目标前面
        if (isNoOp) {
            clearBlockDragoverTarget();
            hideDragTip();
            return;
        }

        apply();
        dragoverElement = htmlTarget;
        highlightByLevel(editorElement, htmlTarget);
        // 提示文案：修饰键显示对应操作，无修饰键显示插入位置
        const targetText = getDragTargetText(htmlTarget);
        let action: string;
        if (event.altKey || (event.shiftKey && protyle.lite)) {
            // Alt=引用；lite 模式 Shift 也为引用
            action = window.siyuan.languages.dragTipRef;
        } else if (event.shiftKey) {
            action = window.siyuan.languages.dragTipEmbed;
        } else if (shouldCopyBlockDrag(event)) {
            action = window.siyuan.languages.duplicateCopy;
        } else if (isChild) {
            action = window.siyuan.languages.dragTipListItemChild;
        } else {
            const key = position === "bottom" ? "dragTipListItemAfter" : "dragTipListItemBefore";
            action = window.siyuan.languages[key];
        }
        showDragTip(window.siyuan.dragTitle || "", action, event.clientX, event.clientY, targetText);
    };
    // 缓存当前目标的文本和列布局判断，避免优化路径每次 dragover 重复计算
    let cachedTargetText = "";
    let cachedIsCol = false;
    editorElement.addEventListener("dragover", (event: DragEvent & { target: HTMLElement }) => {
        if (protyle.disabled || isLiteTabDrag(event) ||
            ((event.altKey || event.shiftKey) && isFragmentBlockDrag(window.siyuan.dragElement)) ||
            event.dataTransfer.types.includes(Constants.SIYUAN_DROP_EDITOR)) {
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "none";
            hideDragTip();
            clearBlockDragoverTarget();
            return;
        }
        if (getReferenceGutterType(event) || event.dataTransfer.types.includes(Constants.SIYUAN_DROP_BLOCK_REF)) {
            if (hasClosestByClassName(event.target, "av")) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "none";
                hideDragTip();
                clearBlockDragoverTarget();
                return;
            }
            event.dataTransfer.dropEffect = "copy";
            showDragTip(window.siyuan.dragTitle || "", window.siyuan.languages.dragTipRef,
                event.clientX, event.clientY);
            renderBlockRefDragover(event);
            return;
        }
        let gutterType = "";
        for (const type of event.dataTransfer.types) {
            if (type.startsWith(Constants.SIYUAN_DROP_GUTTER)) {
                gutterType = type;
            }
        }
        if (gutterType.startsWith(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}ViewTab${Constants.ZWSP}`.toLowerCase())) {
            dragoverTab(event);
            event.preventDefault();
            return;
        }
        // 解析 gutter 类型数组，区分普通块、AV 块、AV 子类型
        const gutterTypes = gutterType ? gutterType.replace(Constants.SIYUAN_DROP_GUTTER, "").split(Constants.ZWSP) : [];
        const isKanbanGroupDrag = gutterTypes[0] === "nodeattributeview" && gutterTypes[1] === "group";
        if (isKanbanGroupDrag) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            hideDragTip();
            const sourceElement = window.siyuan.dragElement as HTMLElement;
            const sourceKanbanElement = sourceElement?.parentElement;
            const kanbanElement = hasClosestByClassName(event.target, "av__kanban") as HTMLElement;
            if (!sourceElement || !sourceKanbanElement?.classList.contains("av__kanban") ||
                kanbanElement !== sourceKanbanElement) {
                clearKanbanGroupDragover();
                return;
            }
            let targetGroupElement = hasClosestByClassName(event.target, "av__kanban-group") as HTMLElement;
            if (targetGroupElement === sourceElement) {
                clearKanbanGroupDragover();
                return;
            }
            if (!targetGroupElement) {
                const sourceRect = sourceElement.getBoundingClientRect();
                if (event.clientX >= sourceRect.left && event.clientX <= sourceRect.right) {
                    clearKanbanGroupDragover();
                    return;
                }
                const groupElements = Array.from(kanbanElement.querySelectorAll(":scope > .av__kanban-group"))
                    .filter(item => item !== sourceElement) as HTMLElement[];
                targetGroupElement = groupElements.find(item => {
                    const rect = item.getBoundingClientRect();
                    return event.clientX < rect.left + rect.width / 2;
                }) || groupElements[groupElements.length - 1];
            }
            if (!targetGroupElement) {
                clearKanbanGroupDragover();
                return;
            }
            const targetRect = targetGroupElement.getBoundingClientRect();
            const position = event.clientX < targetRect.left + targetRect.width / 2 ? "left" : "right";
            const oldVisiblePreviousID = (sourceElement.previousElementSibling as HTMLElement)?.dataset.groupId || "";
            let visiblePreviousID = position === "left" ?
                (targetGroupElement.previousElementSibling as HTMLElement)?.dataset.groupId || "" :
                targetGroupElement.dataset.groupId;
            if (visiblePreviousID === sourceElement.dataset.groupId) {
                visiblePreviousID = oldVisiblePreviousID;
            }
            if (visiblePreviousID === oldVisiblePreviousID) {
                clearKanbanGroupDragover();
                return;
            }
            const oldPreviousID = sourceElement.dataset.previousGroupId || "";
            let previousID = position === "left" ?
                targetGroupElement.dataset.previousGroupId || "" : targetGroupElement.dataset.groupId;
            if (previousID === sourceElement.dataset.groupId) {
                previousID = oldPreviousID;
            }
            if (previousID === oldPreviousID) {
                clearKanbanGroupDragover();
                return;
            }
            if (kanbanGroupDragoverElement === targetGroupElement && kanbanGroupDragoverPosition === position) {
                return;
            }
            clearKanbanGroupDragover();
            targetGroupElement.style.setProperty("--b3-av-kanban-drag-height", kanbanGroupDragHeight);
            targetGroupElement.classList.add(`dragover__${position}`);
            kanbanGroupDragoverElement = targetGroupElement;
            kanbanGroupDragoverPosition = position;
            return;
        }
        const isAvSubType = gutterTypes[0] === "nodeattributeviewrowmenu" ||
            gutterTypes[0] === "nodeattributeviewrow" ||
            (gutterTypes[0] === "nodeattributeview" && ["viewtab", "col", "galleryitem", "group"].includes(gutterTypes[1] || ""));
        // 操作提示：上半=操作对象名称，下半=操作文案
        const attributeViewTarget = getAttributeViewDropTarget(event);
        const isAvTarget = attributeViewTarget.isItem;
        const isFileTreeDrag = event.dataTransfer.types.includes(Constants.SIYUAN_DROP_FILE);
        const fileTreeIds = isFileTreeDrag ? window.siyuan.dragElement?.innerText ||
            event.dataTransfer.getData(Constants.SIYUAN_DROP_FILE) : "";
        if (isFileTreeDrag) {
            // 文档面板拖拽文档到编辑器
            if (attributeViewTarget.isAttributeView && !isAvTarget) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "none";
                hideDragTip();
                hideCaretLine();
                clearBlockDragoverTarget();
                return;
            }
            showDragTip(window.siyuan.dragTitle || "",
                isAvTarget ? window.siyuan.languages.addToDatabase :
                    (event.altKey ? window.siyuan.languages.dragTip2Heading : window.siyuan.languages.dragTipRef),
                event.clientX, event.clientY);
        } else if (gutterType && !isAvSubType && !(event.altKey && isInEmbedBlock(event.target))) {
            // 普通块（段落/标题/列表/引用/AV块等，排除 AV 行/列/视图/卡片）拖入编辑器
            // Alt 拖到嵌入块上不支持插入引用，跳过提示
            let action: string;
            if (isAvTarget) {
                // 拖到数据库视图：绑定为记录
                action = window.siyuan.languages.addToDatabase;
            } else if (event.altKey || (event.shiftKey && protyle.lite)) {
                // Alt=引用；lite 模式 Shift 也为引用
                action = window.siyuan.languages.dragTipRef;
            } else if (event.shiftKey) {
                action = window.siyuan.languages.dragTipEmbed;
            } else if (shouldCopyBlockDrag(event)) {
                action = window.siyuan.languages.duplicateCopy;
            } else {
                action = window.siyuan.languages.move;
            }
            showDragTip(window.siyuan.dragTitle || "", action, event.clientX, event.clientY);
        } else {
            hideDragTip();
        }
        let targetElement: HTMLElement | false;
        // 设置了的话 drop 就无法监听 shift/control event.dataTransfer.dropEffect = "move";
        if (event.dataTransfer.types.includes("Files")) {
            targetElement = hasClosestByClassName(event.target, "av__cell");
            if (targetElement && targetElement.getAttribute("data-dtype") === "mAsset" &&
                !targetElement.classList.contains("av__cell--header")) {
                event.preventDefault(); // 不使用导致无法触发 drop
                if (dragoverElement && targetElement === dragoverElement) {
                    return;
                }
                const blockElement = hasClosestBlock(targetElement);
                if (blockElement) {
                    clearSelect(["cell", "row"], protyle.wysiwyg.element);
                    targetElement.classList.add("av__cell--select");
                    if (blockElement.getAttribute("data-av-type") !== "gallery") {
                        addDragFill(targetElement);
                    }
                    dragoverElement = targetElement;
                }
            }
            // 使用 event.preventDefault(); 会导致无光标 https://github.com/siyuan-note/siyuan/issues/12857
            return;
        }

        if (!gutterType && !window.siyuan.dragElement && !fileTreeIds) {
            // https://github.com/siyuan-note/siyuan/issues/6436
            event.preventDefault();
            return;
        }
        const isFileTreeRef = fileTreeIds.indexOf("-") > -1 && !event.altKey && !isAvTarget;
        if (isFileTreeRef || (event.altKey && fileTreeIds.indexOf("-") === -1)) {
            // 插入引用（行级）时走光标定位语义，清除全部块级拖拽指示。
            // 统一清理列表专属指示类（--sibling/--child）、--drag-* 变量和缓存目标，
            // 否则切换到引用语义时列表指示线会冻结在原处不动（仅清通用类不足以移除列表指示）。
            // 块标拖拽时保留源块 .protyle-wysiwyg--select 不移除——该类仅在 dragstart 添加一次，
            // 移除后永不恢复；松开修饰键回到普通拖拽时，no-op 守卫需靠它识别源块，
            // 否则源项可被"移动"回自身原位。引用语义不依赖该类（用 gutterTypes[2] 的 id）。
            renderBlockRefDragover(event);
            return;
        }
        // 非 Alt 路径：清除可能残留的 Alt 竖线指示
        hideCaretLine();
        // 编辑器内文字拖拽或资源文件拖拽或按住 alt/shift 拖拽反链图标进入编辑器时不能运行 event.preventDefault()， 否则无光标; 需放在 !window.siyuan.dragElement 之后
        event.preventDefault();
        const superBlockResizeElement = hasClosestByClassName(event.target, "sb__resize");
        const superBlockResizeTarget = getSuperBlockResizeDropTarget(superBlockResizeElement);
        targetElement = superBlockResizeTarget || hasClosestByClassName(event.target, "av__gallery-item") || hasClosestByClassName(event.target, "av__gallery-add") ||
            hasClosestByClassName(event.target, "av__row") || hasClosestByClassName(event.target, "av__row--util") ||
            hasClosestBlock(event.target);
        targetElement = getAVRowDropTarget(targetElement);
        const directTargetElement = targetElement;
        if (targetElement && ["gallery", "kanban"].includes(targetElement.getAttribute("data-av-type")) && event.target.classList.contains("av__gallery")) {
            // 拖拽到属性视图 gallery 内，但没选中 item
            return;
        }
        // 横排超级块的调整手柄位于两个直接子块之间，拖拽块经过时表示插入到前一列之后。
        const point = {x: event.clientX, y: event.clientY, className: superBlockResizeTarget ? "dragover__right" : ""};

        // 超级块中有a，b两个段落块，移动到 ab 之间的间隙 targetElement 会变为超级块，需修正为 a
        if (targetElement && (targetElement.classList.contains("bq") || targetElement.classList.contains("sb") || targetElement.classList.contains("list") || targetElement.classList.contains("li"))) {
            let prevElement = hasClosestBlock(document.elementFromPoint(point.x, point.y - 6));
            while (prevElement && targetElement.contains(prevElement)) {
                if (getNextBlockSibling(prevElement)) {
                    targetElement = prevElement;
                }
                prevElement = prevElement.parentElement;
            }
        }
        if (!targetElement) {
            if (event.clientY > editorElement.lastElementChild.getBoundingClientRect().bottom) {
                // 命中底部
                targetElement = editorElement.lastElementChild as HTMLElement;
                point.className = "dragover__bottom";
            } else if (event.clientY < editorElement.firstElementChild.getBoundingClientRect().top) {
                // 命中顶部
                targetElement = editorElement.firstElementChild as HTMLElement;
                point.className = "dragover__top";
            } else {
                const contentRect = protyle.contentElement.getBoundingClientRect();
                const editorStyle = getComputedStyle(editorElement);
                const editorPosition = {
                    left: contentRect.left + parseFloat(editorStyle.paddingLeft),
                    right: contentRect.left + protyle.contentElement.clientWidth - parseFloat(editorStyle.paddingRight)
                };
                if (event.clientX < editorPosition.left) {
                    // 左侧
                    point.x = editorPosition.left;
                    point.className = "dragover__left";
                } else if (event.clientX >= editorPosition.right) {
                    // 右侧
                    point.x = editorPosition.right - 6;
                    point.className = "dragover__right";
                }
                targetElement = document.elementFromPoint(point.x, point.y) as HTMLElement;
                // 命中间隙时逐步向上探测，找到最近的块级元素（解决深层列表项下方间隙无法命中问题）
                let probeOffset = 6;
                while (targetElement.classList.contains("protyle-wysiwyg") && probeOffset < 100) {
                    targetElement = document.elementFromPoint(point.x, point.y - probeOffset) as HTMLElement;
                    probeOffset += 6;
                }
                // 超级块右侧/左侧间隙：向内（水平）探测找到超级块
                let hProbed = false;
                if (targetElement.classList.contains("protyle-wysiwyg")) {
                    const editorRect = editorElement.getBoundingClientRect();
                    const editorCenter = editorRect.left + editorRect.width / 2;
                    let hProbe = 6;
                    while (targetElement.classList.contains("protyle-wysiwyg") && hProbe < 100) {
                        // 右侧间隙向左探测，左侧间隙向右探测
                        const probeX = point.x > editorCenter ? point.x - hProbe : point.x + hProbe;
                        targetElement = document.elementFromPoint(probeX, point.y) as HTMLElement;
                        hProbe += 6;
                    }
                    hProbed = !targetElement.classList.contains("protyle-wysiwyg");
                }
                // 列表项源优先深层 .li（精确插入），其他源（含列表块）用顶层块（支持超级块）
                if (gutterTypes[0] === "nodelistitem") {
                    let closestLiFromPoint: HTMLElement;
                    if (targetElement.classList.contains("li")) {
                        closestLiFromPoint = targetElement;
                    } else if (targetElement.classList.contains("list")) {
                        // 命中列表容器：取最后一个 .li，表示插到列表末尾之后
                        const lis = targetElement.querySelectorAll(":scope > .li");
                        closestLiFromPoint = lis.length > 0 ? lis[lis.length - 1] as HTMLElement : targetElement.closest(".li") as HTMLElement;
                    } else {
                        closestLiFromPoint = targetElement.closest(".li") as HTMLElement;
                    }
                    targetElement = closestLiFromPoint || hasTopClosestByAttribute(targetElement, "data-node-id", null) as HTMLElement;
                } else {
                    targetElement = hasTopClosestByAttribute(targetElement, "data-node-id", null) as HTMLElement;
                }
                if (targetElement && targetElement.classList.contains("sb") && targetElement.getAttribute("data-sb-layout") === "col") {
                    // 鼠标在编辑器左右边缘或水平探测找到时保持整个超级块，否则改为子块
                    if (point.className !== "dragover__left" && point.className !== "dragover__right" && !hProbed) {
                        const childElement = targetElement.querySelectorAll("[data-node-id]");
                        targetElement = childElement[point.className === "dragover__left" ? 0 : childElement.length - 1] as HTMLElement;
                    }
                }
            }
        } else if (targetElement && targetElement.classList.contains("list")) {
            // 列表项和列表块拖拽统一处理，使命中子列表容器时行为一致
            targetElement = hasClosestBlock(document.elementFromPoint(event.clientX, event.clientY - 6));
        }
        if (gutterType && gutterType.startsWith(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}Col${Constants.ZWSP}`.toLowerCase())) {
            // 表头只能拖拽到当前 av 的表头中
            targetElement = hasClosestByClassName(event.target, "av__cell");
            if (targetElement) {
                const targetRowElement = hasClosestByClassName(targetElement, "av__row--header");
                const dragRowElement = hasClosestByClassName(window.siyuan.dragElement, "av__row--header");
                if (targetElement === window.siyuan.dragElement || !targetRowElement || !dragRowElement ||
                    (targetRowElement && dragRowElement && targetRowElement !== dragRowElement)
                ) {
                    targetElement = false;
                }
            }
        } else if (targetElement && gutterType && gutterType.startsWith(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeViewRowMenu${Constants.ZWSP}`.toLowerCase())) {
            if ((!targetElement.classList.contains("av__row") && !targetElement.classList.contains("av__row--util")) ||
                (window.siyuan.dragElement && !window.siyuan.dragElement.contains(targetElement))) {
                // 行只能拖拽当前 av 中
                targetElement = false;
            } else {
                const bodyElement = hasClosestByClassName(targetElement, "av__body");
                if (bodyElement) {
                    const blockElement = hasClosestBlock(bodyElement) as HTMLElement;
                    const groupID = bodyElement.getAttribute("data-group-id");
                    // 模板渲染结果及无法回填的字段作为分组方式时不允许跨分组拖拽
                    // https://github.com/siyuan-note/siyuan/issues/15553
                    const isTCU = getAVData(blockElement)?.view.group?.valueSource === "rendered" ||
                        hasAVKeyGroup(bodyElement.getAttribute("data-dtype"), "renderAutoFill");
                    gutterTypes[2].split(",").find(item => {
                        const sourceGroupID = item ? item.split("@")[1] : "";
                        if (sourceGroupID !== groupID && isTCU) {
                            targetElement = false;
                            return true;
                        }
                    });
                }
            }
        } else if (targetElement && gutterType && gutterType.startsWith(`${Constants.SIYUAN_DROP_GUTTER}NodeAttributeView${Constants.ZWSP}GalleryItem${Constants.ZWSP}`.toLowerCase())) {
            const containerElement = hasClosestByClassName(event.target, "av__container");
            if (targetElement.classList.contains("av") || !containerElement ||
                !containerElement.contains(window.siyuan.dragElement) || targetElement === window.siyuan.dragElement) {
                // gallery item 只能拖拽当前 av 中
                targetElement = false;
            } else {
                const bodyElement = hasClosestByClassName(targetElement, "av__body");
                if (bodyElement) {
                    const blockElement = hasClosestBlock(bodyElement) as HTMLElement;
                    const groupID = bodyElement.getAttribute("data-group-id");
                    // 模板渲染结果及无法回填的字段作为分组方式时不允许跨分组拖拽
                    // https://github.com/siyuan-note/siyuan/issues/15553
                    const isTCU = getAVData(blockElement)?.view.group?.valueSource === "rendered" ||
                        hasAVKeyGroup(bodyElement.getAttribute("data-dtype"), "renderAutoFill");
                    gutterTypes[2].split(",").find(item => {
                        const sourceGroupID = item ? item.split("@")[1] : "";
                        if (sourceGroupID !== groupID && isTCU) {
                            targetElement = false;
                            return true;
                        }
                    });
                }
            }
        }

        if (targetElement && gutterType && !isAvSubType && gutterTypes[0] !== "nodetabitem") {
            // 页签标题栏和空白正文区指向当前页签的正文块，避免把普通块移为页签项的兄弟。
            targetElement = getTabsContentDropTarget(targetElement, event.target);
        }

        if (!targetElement) {
            clearBlockDragoverTarget();
            hideDragTip();
            return;
        }
        const subItemsBlock = hasClosestBlock(targetElement);
        if (gutterTypes[0] === "nodeattributeviewrowmenu" && targetElement.classList.contains("av__row") &&
            subItemsBlock && subItemsBlock.hasAttribute("data-sub-items-nested")) {
            const rect = targetElement.getBoundingClientRect();
            const position = event.clientY - rect.top;
            const className = position < rect.height / 4 ? "dragover__top" :
                position > rect.height * 3 / 4 ? "dragover__bottom" : "dragover__bottom--child";
            clearBlockDragoverTarget();
            targetElement.classList.add(className);
            dragoverElement = targetElement;
            const tip = className === "dragover__bottom--child" ? "dragTipListItemChild" :
                className === "dragover__top" ? "dragTipListItemBefore" : "dragTipListItemAfter";
            const targetText = targetElement.querySelector('.av__cell[data-dtype="block"] .av__celltext')?.textContent?.trim() || "";
            showDragTip(window.siyuan.dragTitle || "", window.siyuan.languages[tip], event.clientX, event.clientY, targetText);
            return;
        }
        // 不允许拖拽到嵌入块中（嵌入块本身或其内部任意内容均不可作为拖拽目标）
        // 例外：嵌入块是文档首块/末块且光标在其顶/底边外时，允许作为"嵌入块上/下方"落点（before/afterend 插入）
        if (targetElement.getAttribute("data-type") === "NodeBlockQueryEmbed") {
            if (editorElement.firstElementChild === targetElement &&
                event.clientY < targetElement.getBoundingClientRect().top) {
                point.className = "dragover__top";
            } else if (editorElement.lastElementChild === targetElement &&
                event.clientY > targetElement.getBoundingClientRect().bottom) {
                point.className = "dragover__bottom";
            } else {
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
        } else if (isInEmbedBlock(targetElement)) {
            clearBlockDragoverTarget();
            hideDragTip();
            return;
        }
        if (targetElement.classList.contains("tab-item-content")) {
            const isSelf = !event.ctrlKey && !event.shiftKey && !event.altKey && gutterTypes[2]?.split(",").some(id =>
                id && hasClosestByAttribute(targetElement as HTMLElement, "data-node-id", id));
            if (isSelf) {
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            if (dragoverElement !== targetElement || !targetElement.classList.contains("dragover__bottom")) {
                clearBlockDragoverTarget();
                targetElement.classList.add("dragover__bottom");
                dragoverElement = targetElement;
            }
            return;
        }
        const isNotAvItem = !targetElement.classList.contains("av__row") &&
            !targetElement.classList.contains("av__row--util") &&
            !targetElement.classList.contains("av__gallery-item") &&
            !targetElement.classList.contains("av__gallery-add");
        // targetElement 在超级块内时：仅超级块最外侧子块的边缘（第一个子块左/最后一个子块右）算超级块操作
        if (!targetElement.classList.contains("sb")) {
            const ancestorSb = targetElement.closest('[data-type="NodeSuperBlock"]') as HTMLElement;
            if (ancestorSb) {
                const sbChildBlocks = Array.from(ancestorSb.querySelectorAll("[data-node-id]"));
                const firstBlock = sbChildBlocks[0] as HTMLElement;
                const lastBlock = sbChildBlocks[sbChildBlocks.length - 1] as HTMLElement;
                const isFirstBlock = targetElement === firstBlock || firstBlock.contains(targetElement);
                const isLastBlock = targetElement === lastBlock || lastBlock.contains(targetElement);
                const childRect = targetElement.getBoundingClientRect();
                if ((isFirstBlock && event.clientX < childRect.left + 8) ||
                    (isLastBlock && event.clientX > childRect.right - 8)) {
                    targetElement = ancestorSb;
                }
                // 整个列表块（NodeList）拖到 col 超级块内时，列表块本身是一列单元。
                // 命中点落在某列 .list 的后代（.li/.p）时需把 targetElement 提升为该 .list，
                // 否则左右边缘指示线会错误地落在内部列表项前（无法表达"插入到该列左/右"）
                if (gutterTypes[0] === "nodelist" &&
                    ancestorSb.getAttribute("data-sb-layout") === "col" &&
                    targetElement !== ancestorSb) {
                    const colList = targetElement.closest(".list") as HTMLElement;
                    if (colList && ancestorSb === colList.parentElement) {
                        targetElement = colList;
                    }
                }
            }
        }
        const isListSource = gutterTypes[0] === "nodelistitem" || gutterTypes[0] === "nodelist";
        const isContentBlockSource = !!gutterType && !isListSource && !isAvSubType;
        // 仅真正命中列表项内部内容块时保留精确目标；由列表项间隙修正出的内容块仍按列表项处理。
        const keepLiContentTarget = targetElement === directTargetElement && isContentBlockSource &&
            targetElement.parentElement?.getAttribute("data-type") === "NodeListItem";
        // 命中子列表容器或列表项内部内容块时不解析为 liTarget，走通用分支处理。
        let liTarget = targetElement.classList.contains("list") || keepLiContentTarget ? null :
            (targetElement.getAttribute("data-type") === "NodeListItem"
                ? targetElement : targetElement.parentElement?.getAttribute("data-type") === "NodeListItem"
                    ? targetElement.parentElement : null);
        // 列表项或列表块拖到列表外紧邻块时无操作，避免源被移出形成独立列表（含多级嵌套）
        if (isListSource && !liTarget) {
            const sourceSelected = editorElement.querySelector(".protyle-wysiwyg--select") as HTMLElement;
            if (sourceSelected && (sourceSelected.classList.contains("li") || sourceSelected.classList.contains("list"))) {
                // 源列表项/列表块在目标列表容器内部时无操作
                if (targetElement.classList.contains("list") && targetElement.contains(sourceSelected)) {
                    clearBlockDragoverTarget();
                    hideDragTip();
                    return;
                }
                // 从源向上遍历，检查目标是否为任一层级 .list 或其所在 .li 的紧邻兄弟
                let current: Element = sourceSelected;
                while (current && current !== editorElement) {
                    if (current.classList.contains("list") || current.classList.contains("li")) {
                        const checkSiblings = (container: Element) => {
                            let prevSibling = container.previousElementSibling;
                            while (prevSibling && prevSibling.classList.contains("protyle-attr")) {
                                prevSibling = prevSibling.previousElementSibling;
                            }
                            let nextSibling = container.nextElementSibling;
                            while (nextSibling && nextSibling.classList.contains("protyle-attr")) {
                                nextSibling = nextSibling.nextElementSibling;
                            }
                            return targetElement === prevSibling || targetElement === nextSibling;
                        };
                        if (checkSiblings(current)) {
                            // 源列表本身是文档顶层块、目标是其顶层紧邻块时，属合法顶层重排
                            // （moveTo 会为新位置新建合法列表包装），不拦截
                            if (current.parentElement === editorElement) {
                                break;
                            }
                            clearBlockDragoverTarget();
                            hideDragTip();
                            return;
                        }
                    }
                    current = current.parentElement;
                }
            }
        }
        // 从文档树拖拽文档到编辑器时，默认禁止拖入（需按 Alt 才能作为引用插入），且不能拖入文档自身
        if (liTarget && fileTreeIds.indexOf("-") > -1 && isNotAvItem) {
            if (!event.altKey) {
                return;
            } else if (fileTreeIds.split(",").includes(protyle.block.rootID) && event.altKey) {
                return;
            }
        }
        // 列表项/列表块拖到列表容器底部/顶部时，若源在列表内部或源就是列表末尾/开头的项，则为无操作
        if (isListSource && targetElement.classList.contains("list")) {
            const sourceSelected = editorElement.querySelector(".protyle-wysiwyg--select");
            // 源在目标列表容器内部（子列表项/列表块拖到父列表），无操作
            if (sourceSelected && targetElement.contains(sourceSelected)) {
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            const lis = targetElement.querySelectorAll(":scope > .li");
            const lastLi = lis[lis.length - 1];
            const firstLi = lis[0];
            const listRect = targetElement.getBoundingClientRect();
            const isListBottom = event.clientY > listRect.top + listRect.height / 2;
            const sourceIds = Array.from(editorElement.querySelectorAll(".protyle-wysiwyg--select"))
                .map((e: HTMLElement) => e.getAttribute("data-node-id"));
            const isNoOpList = (isListBottom && lastLi && sourceIds.includes(lastLi.getAttribute("data-node-id"))) ||
                (!isListBottom && firstLi && sourceIds.includes(firstLi.getAttribute("data-node-id")));
            if (isNoOpList) {
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
        }
        // 列表项目标无论是否命中优化分支都需立即处理，避免拖到列表标记符（.protyle-action）上时提示和插入点缺失
        if (liTarget) {
            // 向上找顶层列表容器，用于判断整个列表的左右边缘（而非子列表）
            const topList = getTopListDragTarget(liTarget as HTMLElement) as HTMLElement;
            const topListRect = topList.getBoundingClientRect();
            const isLeftEdge = event.clientX < topListRect.left + 32;
            const isRightEdge = event.clientX > topListRect.right - 32;
            if (gutterTypes[0] === "nodelistitem") {
                // 列表项拖拽：右侧边缘不触发超级块（清理后 return），左侧边缘和中间走 applyLiTarget
                if (isRightEdge) {
                    clearBlockDragoverTarget();
                    return;
                }
                applyLiTarget(liTarget as HTMLElement, event);
                return;
            }
            // 非列表项源：边缘不进入 applyLiTarget，清空 liTarget 让后续通用分支处理横向超级块
            if (isLeftEdge || isRightEdge) {
                targetElement = topList;
                liTarget = null;
            } else {
                applyLiTarget(liTarget as HTMLElement, event, !isContentBlockSource);
                return;
            }
        }
        if (targetElement && dragoverElement && targetElement === dragoverElement) {
            // 性能优化，目标为同一个元素不再进行校验
            const nodeRect = targetElement.getBoundingClientRect();
            cleanupDragIndicators(editorElement);
            editorElement.querySelectorAll("[select-start], [select-end]").forEach((item: HTMLElement) => {
                item.removeAttribute("select-start");
                item.removeAttribute("select-end");
            });
            // 文档树拖拽限制
            if (fileTreeIds.indexOf("-") > -1 && isNotAvItem) {
                if (!event.altKey) {
                    return;
                } else if (fileTreeIds.split(",").includes(protyle.block.rootID) && event.altKey) {
                    return;
                }
            }
            if (targetElement.getAttribute("data-type") === "NodeAttributeView" && hasClosestByTag(event.target, "TD")) {
                return;
            }
            // 拖到自身/子孙且为纯移动（无修饰键）时为无效移动：松开 Ctrl/Shift/Alt 后恢复成"拖拽自身"状态，不显示移动指示线
            // Ctrl(复制)/Shift(嵌入)/Alt(引用) 允许落在源自身位置（创建副本/嵌入块/引用），不拦截
            const isSelfFast = !event.ctrlKey && !event.shiftKey && !event.altKey && gutterTypes[2]?.split(",").some((item: string) =>
                item && hasClosestByAttribute(targetElement as HTMLElement, "data-node-id", item));
            if (isSelfFast && "nodeattributeviewrowmenu" !== gutterTypes[0]) {
                hideDragTip();
                return;
            }
            if (point.className && !liTarget && !targetElement.classList.contains("sb")) {
                // 列表项拖拽不触发横向超级块，列表边缘不显示插入指示
                if (!(gutterTypes[0] === "nodelistitem" && targetElement.classList.contains("list") &&
                    (point.className === "dragover__left" || point.className === "dragover__right"))) {
                    targetElement.classList.add(point.className);
                    addDragover(targetElement);
                    // .list 目标无 contenteditable 元素，用第一个列表项的文字作为提示名
                    let displayText = cachedTargetText;
                    if (!displayText && targetElement.classList.contains("list")) {
                        const firstLi = targetElement.querySelector(":scope > .li");
                        displayText = getDragTargetText(firstLi as HTMLElement);
                    }
                    // 默认移动（无修饰键、非 AV 目标、普通块源、非超级块本身）时，更新下半为带目标名的位置文案
                    if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && !targetElement.classList.contains("sb")) {
                        const isFront = point.className === "dragover__top" || point.className === "dragover__left";
                        const isBack = point.className === "dragover__bottom" || point.className === "dragover__right";
                        if ((isFront || isBack) && displayText) {
                            // left/right 始终用前方/后方，top/bottom 根据 col 布局判断
                            const isHorizontal = point.className === "dragover__left" || point.className === "dragover__right";
                            const key = (isHorizontal || cachedIsCol)
                                ? (isFront ? window.siyuan.languages.dragTipMoveTargetFront : window.siyuan.languages.dragTipMoveTargetBack)
                                : (isFront ? window.siyuan.languages.dragTipMoveTargetAbove : window.siyuan.languages.dragTipMoveTargetBelow);
                            showDragTip(window.siyuan.dragTitle || "", key,
                                event.clientX, event.clientY, displayText);
                        }
                    }
                }
                return;
            }

            if (targetElement.classList.contains("av__cell")) {
                if (event.clientX < nodeRect.left + nodeRect.width / 2 && event.clientX > nodeRect.left &&
                    !targetElement.classList.contains("av__row") && targetElement.previousElementSibling !== window.siyuan.dragElement) {
                    targetElement.classList.add("dragover__left");
                } else if (event.clientX > nodeRect.right - nodeRect.width / 2 && event.clientX <= nodeRect.right + 1 &&
                    !targetElement.classList.contains("av__row") && targetElement !== window.siyuan.dragElement.previousElementSibling) {
                    if (window.siyuan.dragElement.previousElementSibling.classList.contains("av__colsticky") &&
                        targetElement === window.siyuan.dragElement.previousElementSibling.lastElementChild) {
                        // 拖拽到固定列的最后一个元素
                    } else {
                        targetElement.classList.add("dragover__right");
                    }
                }
                return;
            }
            // gallery & kanban
            if (targetElement.classList.contains("av__gallery-item")) {
                if (hasClosestByClassName(targetElement, "av__kanban-group")) {
                    const midTop = nodeRect.top + nodeRect.height / 2;
                    if (event.clientY < midTop && event.clientY > nodeRect.top - 13) {
                        targetElement.classList.add("dragover__top");
                    } else if (event.clientY > midTop && event.clientY <= nodeRect.bottom + 13) {
                        targetElement.classList.add("dragover__bottom");
                    }
                } else {
                    const midLeft = nodeRect.left + nodeRect.width / 2;
                    if (event.clientX < midLeft && event.clientX > nodeRect.left - 13) {
                        targetElement.classList.add("dragover__left");
                    } else if (event.clientX > midLeft && event.clientX <= nodeRect.right + 13) {
                        targetElement.classList.add("dragover__right");
                    }
                }
                return;
            }
            if (targetElement.classList.contains("av__gallery-add")) {
                if (hasClosestByClassName(targetElement, "av__kanban-group")) {
                    targetElement.classList.add("dragover__top");
                } else {
                    targetElement.classList.add("dragover__left");
                }
                return;
            }

            // 超级块本身：左右边缘显示整个超级块的插入点，非边缘走通用判断（和段落一致）
            if (targetElement.classList.contains("sb")) {
                const sbRect = targetElement.getBoundingClientRect();
                const isSbLeftEdge = point.className === "dragover__left" || event.clientX < sbRect.left + 32;
                const isSbRightEdge = point.className === "dragover__right" || event.clientX > sbRect.right - 32;
                if (isSbLeftEdge || isSbRightEdge) {
                    const edgeClass = isSbLeftEdge ? "dragover__left" : "dragover__right";
                    targetElement.classList.add(edgeClass);
                    addDragover(targetElement);
                    const sbFirstBlock = targetElement.querySelector("[data-node-id]") as HTMLElement;
                    const sbText = getDragTargetText(sbFirstBlock);
                    if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && sbText) {
                        const key = isSbLeftEdge
                            ? window.siyuan.languages.dragTipMoveTargetFront
                            : window.siyuan.languages.dragTipMoveTargetBack;
                        showDragTip(window.siyuan.dragTitle || "", key,
                            event.clientX, event.clientY, sbText);
                    }
                    return;
                }
                // 非边缘：不 return，继续走通用判断
            }

            // 减小两个列表之间左侧间距，以便拖拽到其中 https://github.com/siyuan-note/siyuan/issues/15672
            if (event.clientX < nodeRect.left + (targetElement.classList.contains("list") ? 8 : 32) &&
                event.clientX >= nodeRect.left - 1 &&
                !targetElement.classList.contains("av__row")) {
                targetElement.classList.add("dragover__left");
                addDragover(targetElement);
                // 默认移动时，更新下半为带目标名的位置文案（超级块本身跳过）
                if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && !targetElement.classList.contains("sb") && cachedTargetText) {
                    showDragTip(window.siyuan.dragTitle || "",
                        window.siyuan.languages.dragTipMoveTargetFront,
                        event.clientX, event.clientY, cachedTargetText);
                }
            } else if (event.clientX > nodeRect.right - 32 && event.clientX < nodeRect.right &&
                !targetElement.classList.contains("av__row")) {
                targetElement.classList.add("dragover__right");
                addDragover(targetElement);
                // 默认移动时，更新下半为带目标名的位置文案（超级块本身跳过）
                if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && !targetElement.classList.contains("sb") && cachedTargetText) {
                    showDragTip(window.siyuan.dragTitle || "",
                        window.siyuan.languages.dragTipMoveTargetBack,
                        event.clientX, event.clientY, cachedTargetText);
                }
            } else if (targetElement.classList.contains("av__row--header")) {
                targetElement.classList.add("dragover__bottom");
            } else {
                if (event.clientY > nodeRect.top + nodeRect.height / 2 && disabledPosition !== "bottom") {
                    targetElement.classList.add("dragover__bottom");
                    addDragover(targetElement);
                    // 默认移动时，更新下半为带目标名的位置文案（超级块本身跳过）
                    if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && !targetElement.classList.contains("sb") && cachedTargetText) {
                        showDragTip(window.siyuan.dragTitle || "",
                            cachedIsCol ? window.siyuan.languages.dragTipMoveTargetBack : window.siyuan.languages.dragTipMoveTargetBelow,
                            event.clientX, event.clientY, cachedTargetText);
                    }
                } else if (disabledPosition !== "top") {
                    targetElement.classList.add("dragover__top");
                    addDragover(targetElement);
                    // 默认移动时，更新下半为带目标名的位置文案（超级块本身跳过）
                    if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && !isAvTarget && !targetElement.classList.contains("sb") && cachedTargetText) {
                        showDragTip(window.siyuan.dragTitle || "",
                            cachedIsCol ? window.siyuan.languages.dragTipMoveTargetFront : window.siyuan.languages.dragTipMoveTargetAbove,
                            event.clientX, event.clientY, cachedTargetText);
                    }
                }
            }
            return;
        }

        if (fileTreeIds.indexOf("-") > -1) {
            if (fileTreeIds.split(",").includes(protyle.block.rootID) && isNotAvItem && event.altKey) {
                clearBlockDragoverTarget();
                editorElement.querySelectorAll("[select-start], [select-end]").forEach((item: HTMLElement) => {
                    item.removeAttribute("select-start");
                    item.removeAttribute("select-end");
                });
            } else {
                dragoverElement = targetElement;
            }
            return;
        }

        if (gutterType) {
            disabledPosition = "";
            // gutter 文档内拖拽限制
            // 排除自己及子孙
            if (gutterTypes[0] === "nodeattributeview" && gutterTypes[1] === "col" && targetElement.getAttribute("data-id") === gutterTypes[2]) {
                // 表头不能拖到自己上
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            if (gutterTypes[0] === "nodeattributeviewrowmenu" && gutterTypes[2].split("@")[0] === targetElement.getAttribute("data-id")) {
                // 行不能拖到自己上
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            const isSelf = gutterTypes[2].split(",").find((item: string) => {
                if (item && hasClosestByAttribute(targetElement as HTMLElement, "data-node-id", item)) {
                    return true;
                }
            });
            if (isSelf && "nodeattributeviewrowmenu" !== gutterTypes[0] && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                // 拖到自身/子孙且为纯移动时无操作；Ctrl(复制)/Shift(嵌入)/Alt(引用) 允许落在源自身位置（创建副本/嵌入块/引用），不拦截
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            if (gutterTypes[0] === "nodelistitem" && "NodeListItem" === targetElement.getAttribute("data-type")) {
                // 选中非列表不能拖拽到列表中 https://github.com/siyuan-note/siyuan/issues/13822
                const notLiItem = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select")).find((item: HTMLElement) => {
                    if (!item.classList.contains("li")) {
                        return true;
                    }
                });
                if (notLiItem) {
                    clearBlockDragoverTarget();
                    hideDragTip();
                    return;
                }
            }
            if (!["nodelistitem", "nodelist"].includes(gutterTypes[0]) && targetElement.getAttribute("data-type") === "NodeListItem") {
                // 非列表项不能拖入列表项周围
                clearBlockDragoverTarget();
                hideDragTip();
                return;
            }
            if (gutterTypes[0] === "nodelistitem" && targetElement.parentElement.classList.contains("li") &&
                targetElement.previousElementSibling?.classList.contains("protyle-action")) {
                // 列表项不能拖入列表项中第一个元素之上
                disabledPosition = "top";
            }
            if (gutterTypes[0] === "nodelistitem" &&
                targetElement.nextElementSibling?.classList.contains("list") &&
                // https://github.com/siyuan-note/siyuan/issues/15672
                targetElement.parentElement?.classList.contains("li")) {
                // 列表项不能拖入列表上方块的下面
                disabledPosition = "bottom";
            }
            if (targetElement && targetElement.classList.contains("av__row--header")) {
                // 块不能拖在表头上
                disabledPosition = "top";
            }
            if (dragoverElement && dragoverElement !== targetElement) {
                cleanupDragIndicators(editorElement);
            }
            dragoverElement = targetElement;
            // 目标变化时更新缓存
            cachedTargetText = getDragTargetText(targetElement as HTMLElement);
            cachedIsCol = !!hasClosestByAttribute(targetElement as HTMLElement, "data-sb-layout", "col");
            highlightColColumn(targetElement as HTMLElement);
        }
        // 默认移动（无修饰键、非 AV 目标、普通块源）时，更新下半为带目标名的位置文案
        if (!event.altKey && !event.shiftKey && !event.ctrlKey && gutterType && !isAvSubType && targetElement && !isAvTarget && point.className) {
            const targetText = getDragTargetText(targetElement as HTMLElement);
            const isFront = point.className === "dragover__top" || point.className === "dragover__left";
            const isBack = point.className === "dragover__bottom" || point.className === "dragover__right";
            if (targetText && (isFront || isBack)) {
                const isCol = hasClosestByAttribute(targetElement as HTMLElement, "data-sb-layout", "col");
                const key = isCol
                    ? (isFront ? window.siyuan.languages.dragTipMoveTargetFront : window.siyuan.languages.dragTipMoveTargetBack)
                    : (isFront ? window.siyuan.languages.dragTipMoveTargetAbove : window.siyuan.languages.dragTipMoveTargetBelow);
                showDragTip(window.siyuan.dragTitle || "", key,
                    event.clientX, event.clientY, targetText);
            }
        }
    });
    let counter = 0;
    editorElement.addEventListener("dragleave", (event: DragEvent & { target: HTMLElement }) => {
        if (protyle.disabled) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        counter--;
        if (counter === 0) {
            clearKanbanGroupDragover();
            clearBlockDragoverTarget();
            hideDragTip();
        }
    });
    editorElement.addEventListener("dragenter", (event: DragEvent) => {
        event.preventDefault();
        if (!event.isTrusted) {
            // 合成拖拽会在动态加载后重新命中节点，不依赖已被移除节点的 dragleave 来平衡计数。
            counter = 0;
        }
        counter++;
    });
    editorElement.addEventListener("dragend", () => {
        counter = 0;
        if (window.siyuan.dragElement) {
            window.siyuan.dragElement.style.opacity = "";
            window.siyuan.dragElement = undefined;
            document.onmousemove = null;
        }
        // Clean up all drag indicators on cancel
        clearKanbanGroupDragover();
        kanbanGroupDragHeight = "";
        clearBlockDragoverTarget();
        hideDragTip();
        window.siyuan.dragTitle = "";
    });
    // 拖拽可能在编辑器外结束，销毁时也要解除尚未触发的文档监听。
    const onDocumentDragEnd = () => {
        clearKanbanGroupDragover();
        kanbanGroupDragHeight = "";
        clearBlockDragoverTarget(document);
    };
    document.addEventListener("dragend", onDocumentDragEnd, {once: true});
    return () => document.removeEventListener("dragend", onDocumentDragEnd);
};

const highlightByLevel = (editorElement: HTMLElement, liElement: HTMLElement) => {
    editorElement.querySelectorAll(".dragover").forEach((item: HTMLElement) => {
        item.classList.remove("dragover");
    });
    liElement.classList.add("dragover");
};

const addDragover = (element: HTMLElement) => {
    if (element.classList.contains("sb") ||
        element.classList.contains("li") ||
        element.classList.contains("list") ||
        element.classList.contains("bq")) {
        element.classList.add("dragover");
    }
    highlightColColumn(element);
};

const highlightColColumn = (element: HTMLElement) => {
    // col 布局中点亮所在列（列级 sb），方便区分左右列
    // 仅当目标本身就是 col 超级块时才高亮，子块操作不高亮整个超级块
    if (element.getAttribute("data-sb-layout") === "col") {
        element.classList.add("dragover");
    }
};
