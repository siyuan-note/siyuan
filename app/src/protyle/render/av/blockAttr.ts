import {confirmDialog} from "../../../dialog/confirmDialog";
import {guardTemplateHTTPRequest} from "../../../template/http";
import {clearAVAttributeDropTarget, getAVAttributeDropTarget, getAVAttributePreviousID, getAVAttributeSort, IAVAttributeDropTarget} from "./attributePanelDrag";
import {observeAVAttributeLayout, updateAVAttributeLayout} from "./attributePanelLayout";
import {isAVTextType} from "./capabilities";
import {fetchPost} from "../../../util/fetch";
import {addCol, getColIconByType} from "./col";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../../../util/escape";
import {cellValueIsEmpty, copyAVCell, openAVCellIcon, popTextCell, updateCellsValue} from "./cell";
import {hasClosestBlock, hasClosestByAttribute, hasClosestByClassName} from "../../util/hasClosest";
import {unicode2Emoji} from "../../../emoji";
import {transaction} from "../../wysiwyg/transaction";
import {openMenuPanel} from "./openMenuPanel";
import {openLink} from "../../../editor/openLink";
import {dragUpload, dragUploadFiles, editAssetItem, uploadFilesToAssetCell} from "./asset";
import {previewImages} from "../../preview/image";
/// #if !BROWSER
import {webUtils} from "electron";
/// #endif
import {isBrowser} from "../../../util/functions";
import {Constants} from "../../../constants";
import {removeCompressURL} from "../../../util/image";
import {openDatabaseRowByData} from "./openDatabaseRow";
import {openAVBindBlock} from "./bindBlock";
import {preserveAVBindingRange} from "./binding";
import {
    createEmptyAVValue,
    genAVAttributeRowHTML,
    genAVValueHTML,
    getAVTemplateInteractiveElement,
    isAVTemplateLink
} from "./attributeValue";
import {getLocalDropFiles, hasDataTransferFiles} from "../../upload/localDropFiles";
import {cloneAVCellValueSnapshot} from "./cellValue";
import {getEditorFocusRange, restoreEditorFocusRange} from "../../util/editorFocus";
import {getHostCapabilities} from "../../../util/hostCapabilities";
import {getAVRichTextSafeURL, renderAVRichTextElements} from "./richText";
import {mountRelatedAVViews, preserveRelatedAVViews, syncRelatedAVViews} from "./relatedView";
/// #if !MOBILE
import {openGlobalSearch} from "../../../search/util";
import {openFileById} from "../../../editor/util";
import {checkFold} from "../../../util/noRelyPCFunction";
/// #else
import {popSearch} from "../../../mobile/menu/search";
/// #endif

interface IAVAttributeTableData {
    avID: string;
    blockIDs: string[];
    itemPositions?: {
        viewID: string;
        previousID: string;
        groups?: {
            groupID: string;
            previousID: string;
        }[];
    }[];
    keyValues: {
        key: {
            id: string;
            type: TAVCol;
        };
        values?: IAVCellValue[];
    }[];
}

const attributeTableData = new WeakMap<HTMLElement, IAVAttributeTableData>();

let attributeViewRenderID = 0;

const handleTemplateInteraction = (protyle: IProtyle, event: MouseEvent) => {
    const templateInteractiveElement = getAVTemplateInteractiveElement(event.target);
    if (!templateInteractiveElement) {
        return false;
    }
    if (isAVTemplateLink(templateInteractiveElement)) {
        const link = templateInteractiveElement.getAttribute("data-href") ||
            templateInteractiveElement.getAttribute("href");
        if (link) {
            openLink(protyle.app, link, event, event.ctrlKey || event.metaKey);
            event.preventDefault();
        }
    }
    event.stopPropagation();
    return true;
};

const handleRichTextInteraction = (protyle: IProtyle, event: MouseEvent) => {
    const target = event.target as HTMLElement;
    const richTextElement = target.closest(".av__celltext--rich");
    if (!richTextElement) {
        return false;
    }
    const blockRefElement = target.closest<HTMLElement>('[data-type~="block-ref"][data-id]');
    const fileAnnotationElement = target.closest<HTMLElement>('[data-type~="file-annotation-ref"][data-id]');
    const tagElement = target.closest<HTMLElement>('[data-type~="tag"]');
    const linkElement = target.closest<HTMLElement>('[data-type~="a"][data-href], a[href]');
    if (blockRefElement && richTextElement.contains(blockRefElement)) {
        const link = getAVRichTextSafeURL(`siyuan://blocks/${blockRefElement.dataset.id}`);
        if (link) {
            openLink(protyle.app, link, event, event.ctrlKey || event.metaKey);
        }
    } else if (fileAnnotationElement && richTextElement.contains(fileAnnotationElement)) {
        const link = getAVRichTextSafeURL(fileAnnotationElement.dataset.id);
        if (link) {
            openLink(protyle.app, link, event, event.ctrlKey || event.metaKey);
        }
    } else if (tagElement && richTextElement.contains(tagElement)) {
        /// #if !MOBILE
        openGlobalSearch(protyle.app, `#${tagElement.textContent}#`, true, {method: 0});
        /// #else
        popSearch(protyle.app, {
            hasReplace: false,
            method: 0,
            hPath: "",
            idPath: [],
            k: `#${tagElement.textContent}#`,
            r: "",
            page: 1,
        });
        /// #endif
    } else if (linkElement && richTextElement.contains(linkElement)) {
        const link = getAVRichTextSafeURL(linkElement.dataset.href || linkElement.getAttribute("href"), false, true);
        if (link) {
            openLink(protyle.app, link, event, event.ctrlKey || event.metaKey);
        }
    } else {
        return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
};

export const renderAVAttribute = (element: HTMLElement, id: string, protyle: IProtyle, cb?: (element: HTMLElement) => void,
                                  row?: { avID: string, itemID: string, valueID: string, databaseBlockID: string },
                                  lifecycle?: {owner: Element, isCurrent: () => boolean}, automaticRefresh = false) => {
    const renderID = (++attributeViewRenderID).toString();
    element.dataset.avAttributeRenderId = renderID;
    const owner = lifecycle?.owner || element;
    const requestGuard = protyle.disabled || protyle.options.history?.created || protyle.options.history?.snapshot ?
        undefined : guardTemplateHTTPRequest(() => owner.isConnected &&
            element.dataset.avAttributeRenderId === renderID && (lifecycle?.isCurrent() ?? true), owner);
    fetchPost("/api/av/getAttributeViewKeys", row ? {id, avID: row.avID, itemID: row.itemID, valueID: row.valueID,
        blockID: row.databaseBlockID, automaticRefresh} : {id, automaticRefresh}, (response) => {
        if (element.dataset.avAttributeRenderId !== renderID) {
            return;
        }
        const restoreBindingRange = preserveAVBindingRange(protyle, element);
        preserveRelatedAVViews(element);
        let html = "";
        const tables = Array.isArray(response.data) ? response.data : [];
        const globalFields = new Set<string>();
        tables.forEach((table) => {
            // 条目 ID 仅用于读取行数据，编辑菜单和更新时间使用真实数据库载体块。
            const blockID = row ? row.databaseBlockID : id;
            const primaryValue = table.keyValues.find(item => item.key.type === "block")?.values?.[0] || table.keyValues[0]?.values?.[0];
            const hasHiddenFields = table.keyValues.some(item => ["hide", "hide-empty"].includes(item.key.attributePanelVisibility));
            const showAll = hasHiddenFields && element.querySelector<HTMLElement>(`[data-av-id="${table.avID}"]`)?.dataset.panelShowAll === "true";
            let innerHTML = `<div class="custom-attr__avheader">
    <div class="block__logo block__logo--icon popover__block" style="max-width:calc(100% - 40px)" data-id="${escapeHtmlTextAndAttr(JSON.stringify(table.blockIDs))}">
        <svg class="block__logoicon"><use xlink:href="#iconDatabase"></use></svg>
        <span class="fn__ellipsis">${table.avName ? escapeHtmlTextAndAttr(table.avName) : window.siyuan.languages.database}</span>
    </div>
    <div class="fn__flex-1"></div>
    ${element.classList.contains("protyle-db-attr__body") ? "" : `<button type="button" data-type="toggle-panel-visibility" class="block__icon block__icon--show ariaLabel${hasHiddenFields ? "" : " fn__none"}" data-position="4west" aria-label="${window.siyuan.languages.edit}" aria-pressed="${showAll}"><svg><use xlink:href="#iconEdit"></use></svg></button>`}
    <span data-type="remove" data-row-id="${escapeHtmlTextAndAttr(primaryValue?.blockID || "")}" class="block__icon block__icon--warning block__icon--show b3-tooltips__w b3-tooltips" aria-label="${window.siyuan.languages.removeAV}"><svg><use xlink:href="#iconTrashcan"></use></svg></span>
</div>`;
            table.keyValues?.forEach(item => {
                if (!row && item.key.globalID) {
                    if (globalFields.has(item.key.globalID)) return;
                    globalFields.add(item.key.globalID);
                }
                const value = Object.assign(
                    createEmptyAVValue(item.key.id, item.key.type, primaryValue?.blockID),
                    item.values?.[0] || {}
                );
                innerHTML += genAVAttributeRowHTML({
                    nodeID: id,
                    avID: table.avID,
                    keyID: item.key.id,
                    type: item.key.type,
                    name: item.key.name,
                    desc: item.key.desc,
                    icon: item.key.icon,
                    typeIcon: getColIconByType(item.key.type),
                    selectOptions: item.key.options,
                    dateFormat: item.key.dateFormat,
                    renderTemplate: item.key.renderTemplate,
                    value,
                    empty: cellValueIsEmpty(value, true, item.key.renderTemplate),
                    attributePanelVisibility: item.key.attributePanelVisibility,
                });
            });
            innerHTML += `<div class="fn__hr"></div>
<button data-type="addColumn" class="b3-button b3-button--cancel"><svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.newCol}</button>
<div class="fn__hr--b"></div><div class="fn__hr--b"></div>`;
            const tableHTML = `<div data-av-id="${escapeHtmlTextAndAttr(table.avID)}" data-panel-show-all="${showAll}" data-av-type="table" data-node-id="${escapeHtmlTextAndAttr(blockID)}" data-attribute-id="${escapeHtmlTextAndAttr(id)}" data-type="NodeAttributeView">${innerHTML}</div>`;
            html += tableHTML;

            if (element.innerHTML) {
                // 防止 blockElement 找不到
                const blockElement = element.querySelector<HTMLElement>(`[data-attribute-id="${id}"][data-av-id="${table.avID}"]`);
                if (blockElement) {
                    blockElement.dataset.nodeId = blockID;
                    blockElement.dataset.panelShowAll = String(showAll);
                    blockElement.innerHTML = innerHTML;
                } else {
                    element.insertAdjacentHTML("beforeend", tableHTML);
                }
            }
        });
        if (element.innerHTML === "") {
            let dragBlockElement: HTMLElement;
            let dropTarget: IAVAttributeDropTarget;
            let draggedElement: HTMLElement;
            let dragPreviousElement: Element;
            let dragNextElement: Element;
            let undoPreviousID: string;
            let removeEditorRange: Range | undefined;
            const finishDrag = (restore: boolean) => {
                if (draggedElement) {
                    if (restore && dragBlockElement?.isConnected && draggedElement.parentElement === dragBlockElement) {
                        if (dragNextElement?.parentElement === dragBlockElement) {
                            dragNextElement.before(draggedElement);
                        } else if (dragPreviousElement?.parentElement === dragBlockElement) {
                            dragPreviousElement.after(draggedElement);
                        }
                        updateAVAttributeLayout(dragBlockElement);
                    }
                    draggedElement.style.opacity = "";
                    delete draggedElement.dataset.avDragPreview;
                    if (window.siyuan.dragElement === draggedElement) window.siyuan.dragElement = undefined;
                }
                draggedElement = undefined;
                dragBlockElement = undefined;
                dropTarget = undefined;
                counter = 0;
                clearAVAttributeDropTarget(element);
            };
            const insertDragged = (target: IAVAttributeDropTarget) => {
                if (getAVAttributeSort(draggedElement, target)) {
                    if (target.before) target.element.before(draggedElement);
                    else target.element.after(draggedElement);
                    updateAVAttributeLayout(dragBlockElement);
                }
            };
            element.addEventListener("dragstart", (event: DragEvent) => {
                if (protyle.disabled) {
                    event.preventDefault();
                    return;
                }
                const target = (event.target as HTMLElement).closest<HTMLElement>('.av__row > [draggable="true"]');
                if (!target || !element.contains(target)) {
                    return;
                }
                finishDrag(true);
                draggedElement = target.parentElement;
                window.siyuan.dragElement = draggedElement;
                draggedElement.style.opacity = ".38";
                dragBlockElement = hasClosestBlock(draggedElement) as HTMLElement;
                dragPreviousElement = draggedElement.previousElementSibling;
                dragNextElement = draggedElement.nextElementSibling;
                undoPreviousID = getAVAttributePreviousID(draggedElement);
                target.addEventListener("dragend", () => finishDrag(true), {once: true});

                const ghostElement = document.createElement("div");
                ghostElement.className = "block__icons";
                ghostElement.innerHTML = target.nextElementSibling.outerHTML;
                ghostElement.setAttribute("style", "width: 160px;position:fixed;opacity:.1;");
                document.body.append(ghostElement);
                event.dataTransfer.setDragImage(ghostElement, 0, 0);
                setTimeout(() => {
                    ghostElement.remove();
                });
            });
            element.addEventListener("drop", (event) => {
                counter = 0;
                clearAVAttributeDropTarget(element);
                if (protyle.disabled) {
                    finishDrag(true);
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                dropTarget = dragBlockElement && draggedElement && hasClosestBlock(event.target as HTMLElement) === dragBlockElement ?
                    getAVAttributeDropTarget(dragBlockElement, draggedElement, event.clientX, event.clientY,
                        (event.target as HTMLElement).closest<HTMLElement>(".av__row")) : undefined;
                if (dropTarget) {
                    insertDragged(dropTarget);
                    const previousID = getAVAttributePreviousID(draggedElement);
                    if (previousID !== undoPreviousID) {
                        const id = draggedElement.dataset.colId;
                        transaction(protyle, [{
                            action: "sortAttrViewKey", avID: dragBlockElement.dataset.avId, previousID, id,
                        }], [{
                            action: "sortAttrViewKey", avID: dragBlockElement.dataset.avId, previousID: undoPreviousID, id,
                        }]);
                    }
                    finishDrag(false);
                    event.preventDefault();
                    event.stopPropagation();
                } else if (!window.siyuan.dragElement && hasDataTransferFiles(event.dataTransfer.types)) {
                    const cellElement = element.querySelector(".custom-attr__avvalue--active") as HTMLElement;
                    if (cellElement) {
                        const position = {x: event.clientX, y: event.clientY};
                        if (!isBrowser() && getHostCapabilities().localFileSystem) {
                            /// #if !BROWSER
                            const files = getLocalDropFiles(event.dataTransfer.files,
                                file => webUtils.getPathForFile(file));
                            if (files) {
                                dragUpload(files, protyle, cellElement, position);
                            } else {
                                dragUploadFiles(event.dataTransfer.files, protyle, cellElement, position);
                            }
                            /// #endif
                        } else {
                            dragUploadFiles(event.dataTransfer.files, protyle, cellElement, position);
                        }
                    }
                }
                finishDrag(true);
            });
            element.addEventListener("dragover", (event: DragEvent) => {
                clearAVAttributeDropTarget(element);
                dropTarget = undefined;
                if (protyle.disabled) {
                    return;
                }
                const target = event.target as HTMLElement;
                let targetElement: HTMLElement | false;
                if (event.dataTransfer.types.includes("Files")) {
                    element.querySelectorAll(".custom-attr__avvalue--active").forEach((item: HTMLElement) => {
                        item.classList.remove("custom-attr__avvalue--active");
                    });
                    targetElement = hasClosestByClassName(target, "custom-attr__avvalue");
                    if (targetElement && targetElement.getAttribute("data-type") === "mAsset") {
                        targetElement.classList.add("custom-attr__avvalue--active");
                        event.preventDefault();
                    }
                    return;
                }
                if (!dragBlockElement || !draggedElement || hasClosestBlock(target) !== dragBlockElement) {
                    return;
                }
                dropTarget = getAVAttributeDropTarget(dragBlockElement, draggedElement, event.clientX, event.clientY,
                    target.closest<HTMLElement>(".av__row"));
                if (!dropTarget) {
                    return;
                }
                event.preventDefault();
                if (dropTarget.horizontal) {
                    insertDragged(dropTarget);
                    draggedElement.dataset.avDragPreview = "true";
                } else if (getAVAttributeSort(draggedElement, dropTarget)) {
                    dropTarget.element.classList.add(dropTarget.before ? "dragover__top" : "dragover__bottom");
                }
            });
            let counter = 0;
            element.addEventListener("dragleave", () => {
                counter--;
                if (counter <= 0) {
                    counter = 0;
                    clearAVAttributeDropTarget(element);
                    dropTarget = undefined;
                }
            });
            element.addEventListener("dragenter", (event) => {
                event.preventDefault();
                counter++;
            });
            element.addEventListener("dragend", () => finishDrag(true));
            element.addEventListener("paste", (event) => {
                if (protyle.disabled) {
                    return;
                }
                const files = event.clipboardData.files;
                const assetCellElement = element.querySelector<HTMLElement>('.custom-attr__avvalue[data-type="mAsset"][data-active="true"]');
                if (assetCellElement && document.querySelector(".av__panel .b3-form__upload")) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (files && files.length > 0) {
                        uploadFilesToAssetCell(files, protyle, assetCellElement, {source: "paste"});
                    } else {
                        const textPlain = event.clipboardData.getData("text/plain");
                        const blockElement = hasClosestBlock(assetCellElement);
                        if (blockElement && textPlain) {
                            updateCellsValue(protyle, blockElement as HTMLElement, textPlain, [assetCellElement],
                                undefined, protyle.lute.Md2BlockDOM(textPlain));
                            document.querySelector(".av__panel")?.remove();
                        }
                    }
                }
            });
            element.addEventListener("mousedown", (event) => {
                if ((event.target as HTMLElement).closest('[data-type="av-bind-document"], [data-type="av-attribute-copy"]')) {
                    event.preventDefault();
                    return;
                }
                if (!hasClosestByAttribute(event.target as HTMLElement, "data-type", "remove")) {
                    return;
                }
                const selection = document.getSelection();
                const currentRange = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
                removeEditorRange = getEditorFocusRange(protyle.wysiwyg.element, currentRange,
                    protyle.toolbar.range);
                event.preventDefault();
            });
            element.addEventListener("click", (event) => {
                const copy = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-type="av-attribute-copy"]');
                if (copy?.parentElement.hasAttribute("data-cell-value")) {
                    event.preventDefault();
                    event.stopPropagation();
                    copyAVCell(copy.parentElement);
                    return;
                }
                const showAllElement = (event.target as HTMLElement).closest<HTMLElement>('[data-type="av-relation-show-all"]');
                if (showAllElement?.parentElement.matches('.custom-attr__avvalue[data-type="relation"]')) {
                    const cellElement = showAllElement.parentElement;
                    const value = JSON.parse(decodeURIComponent(cellElement.dataset.cellValue)) as IAVCellValue;
                    cellElement.dataset.relationExpanded = "true";
                    cellElement.innerHTML = genAVValueHTML(value);
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const visibilityElement = (event.target as HTMLElement).closest<HTMLElement>('[data-type="toggle-panel-visibility"]');
                if (visibilityElement) {
                    const databaseElement = visibilityElement.closest<HTMLElement>("[data-av-id]");
                    const showAll = databaseElement.dataset.panelShowAll !== "true";
                    databaseElement.dataset.panelShowAll = String(showAll);
                    visibilityElement.setAttribute("aria-pressed", String(showAll));
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (handleTemplateInteraction(protyle, event) || handleRichTextInteraction(protyle, event)) {
                    return;
                }
                const relationRefElement = (event.target as HTMLElement).closest<HTMLElement>(
                    '.av__cell--relation [data-type~="block-ref"][data-id]');
                if (relationRefElement?.dataset.id) {
                    event.preventDefault();
                    event.stopPropagation();
                    /// #if !MOBILE
                    if (event.altKey || event.shiftKey) {
                        checkFold(relationRefElement.dataset.id, (zoomIn, action, isRoot) => {
                            if (!isRoot) {
                                action.push(Constants.CB_GET_HL);
                            }
                            openFileById({
                                app: protyle.app,
                                id: relationRefElement.dataset.id,
                                position: event.shiftKey ? "bottom" : "right",
                                action,
                                zoomIn,
                                scrollPosition: "start"
                            });
                        });
                        return;
                    }
                    /// #endif
                    openLink(protyle.app, `siyuan://blocks/${relationRefElement.dataset.id}`, event,
                        event.ctrlKey || event.metaKey);
                    return;
                }
                const urlElement = (event.target as HTMLElement).closest<HTMLAnchorElement>(
                    '[data-av-id][data-type="url"] > a.block__icon');
                if (urlElement) {
                    const url = urlElement.parentElement.querySelector<HTMLInputElement>("input")?.value;
                    if (url) {
                        openLink(protyle.app, url, event, event.ctrlKey || event.metaKey);
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const databaseElement = hasClosestByClassName(event.target as HTMLElement, "popover__block");
                if (databaseElement && hasClosestByClassName(databaseElement, "custom-attr__avheader")) {
                    const blockElement = hasClosestBlock(databaseElement);
                    const table = blockElement && attributeTableData.get(blockElement as HTMLElement);
                    const databaseBlockID = table ? [...table.blockIDs].sort()[0] : "";
                    if (databaseBlockID) {
                        event.preventDefault();
                        event.stopPropagation();
                        const dialogElement = hasClosestByClassName(databaseElement, "b3-dialog--open", true);
                        if (dialogElement) {
                            window.siyuan.dialogs.find(item => item.element === dialogElement)?.destroy();
                        }
                        openLink(protyle.app, `siyuan://blocks/${databaseBlockID}`, event);
                        return;
                    }
                }
                const backlinkToggleElement = hasClosestByAttribute(event.target as HTMLElement, "data-type", "av-backlinks-toggle");
                if (backlinkToggleElement) {
                    const backlinksElement = hasClosestByClassName(backlinkToggleElement, "custom-attr__avbacklinks");
                    if (backlinksElement) {
                        const expanded = backlinksElement.dataset.expanded !== "true";
                        backlinksElement.dataset.expanded = expanded.toString();
                        backlinkToggleElement.setAttribute("aria-expanded", expanded.toString());
                        backlinkToggleElement.querySelector("use").setAttribute("xlink:href", expanded ? "#iconDown" : "#iconRight");
                        event.stopPropagation();
                        return;
                    }
                }
                const backlinkOpenElement = hasClosestByAttribute(event.target as HTMLElement, "data-type", "av-backlink-open");
                if (backlinkOpenElement) {
                    openDatabaseRowByData(protyle, {
                        avID: backlinkOpenElement.dataset.avId,
                        databaseBlockID: backlinkOpenElement.dataset.databaseBlockId,
                        notebookID: backlinkOpenElement.dataset.boxId,
                        itemID: backlinkOpenElement.dataset.itemId,
                        valueID: backlinkOpenElement.dataset.valueId,
                        title: backlinkOpenElement.dataset.title,
                        boundBlockID: backlinkOpenElement.dataset.boundBlockId,
                        isDetached: backlinkOpenElement.dataset.detached === "true",
                    });
                    event.stopPropagation();
                    return;
                }
                const bindElement = hasClosestByAttribute(event.target as HTMLElement, "data-type", "av-bind-document");
                if (bindElement) {
                    const field = bindElement.closest<HTMLElement>("[data-row-id][data-col-id]");
                    if (field) {
                        openAVBindBlock(protyle, field);
                    }
                    event.stopPropagation();
                    return;
                }
                const removeElement = hasClosestByAttribute(event.target as HTMLElement, "data-type", "remove");
                if (removeElement) {
                    if (protyle.disabled) {
                        return;
                    }
                    const selection = document.getSelection();
                    const currentRange = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
                    const editorRange = removeEditorRange || getEditorFocusRange(protyle.wysiwyg.element,
                        currentRange, protyle.toolbar.range);
                    removeEditorRange = undefined;
                    const blockElement = hasClosestBlock(removeElement);
                    if (blockElement) {
                        const table = attributeTableData.get(blockElement as HTMLElement);
                        const rowID = removeElement.dataset.rowId;
                        const avID = blockElement.dataset.avId;
                        const primaryKeyValues = table?.keyValues.find(item => item.key.type === "block");
                        const primaryValue = primaryKeyValues?.values.find(item => item.blockID === rowID) || primaryKeyValues?.values[0];
                        if (!table || !rowID || !avID || !primaryValue || !table.blockIDs[0]) {
                            event.stopPropagation();
                            return;
                        }
                        const isDetached = primaryValue?.isDetached === true || !primaryValue?.block?.id;
                        const restoreBlockID = primaryValue?.block?.id || Lute.NewNodeID();
                        const undoOperations: IOperation[] = [];
                        undoOperations.push({
                            action: "insertAttrViewBlock",
                            avID,
                            blockID: table.blockIDs[0],
                            ignoreDefaultFill: true,
                            srcs: [{
                                itemID: rowID,
                                id: restoreBlockID,
                                isDetached,
                                content: primaryValue.block?.content || "",
                            }],
                        });
                        table.keyValues.forEach(item => {
                            const value = item.values.find(itemValue => itemValue.blockID === rowID) || item.values[0];
                            if (!value || item.key.type === "rollup") {
                                return;
                            }
                            const valueData = cloneAVCellValueSnapshot(value);
                            undoOperations.push({
                                action: "updateAttrViewCell",
                                avID,
                                keyID: item.key.id,
                                rowID,
                                data: valueData,
                            });
                        });
                        table.itemPositions?.forEach(position => {
                            undoOperations.push({
                                action: "sortAttrViewRow",
                                avID,
                                viewID: position.viewID,
                                id: rowID,
                                previousID: position.previousID,
                            });
                            position.groups?.forEach(group => {
                                undoOperations.push({
                                    action: "sortAttrViewRow",
                                    avID,
                                    viewID: position.viewID,
                                    id: rowID,
                                    previousID: group.previousID,
                                    groupID: group.groupID,
                                    targetGroupID: group.groupID,
                                });
                            });
                        });
                        const doOperations: IOperation[] = [{
                            action: "removeAttrViewBlock",
                            srcIDs: [rowID],
                            avID,
                        }];
                        const restoreEditorRange = () => restoreEditorFocusRange(protyle.wysiwyg.element,
                            editorRange);
                        confirmDialog({
                            title: window.siyuan.languages.removeAV,
                            text: window.siyuan.languages.confirmDelete + "?",
                            confirm: () => {
                                if (protyle.disabled) {
                                    return;
                                }
                                removeElement.setAttribute("disabled", "true");
                                transaction(protyle, doOperations, undoOperations.length > 0 ? undoOperations : undefined, {
                                    callback: () => {
                                        blockElement.remove();
                                        protyle.databaseAttributePanel?.refresh();
                                        if (!element.querySelector("[data-av-id]")) {
                                            window.siyuan.dialogs.find(item => {
                                                if (item.element.getAttribute("data-key") === Constants.DIALOG_ATTR) {
                                                    item.destroy();
                                                    return true;
                                                }
                                            });
                                        }
                                    }
                                });
                                restoreEditorRange();
                            },
                            cancel: restoreEditorRange,
                            isDelete: true,
                        });
                    }
                    event.stopPropagation();
                    return;
                }
                openEdit(protyle, element, event);
            });
            element.addEventListener("contextmenu", (event) => {
                openEdit(protyle, element, event);
            });
            element.innerHTML = html;
        }
        renderAVRichTextElements(element);
        restoreBindingRange(element);
        element.dataset.readonly = String(Boolean(protyle.disabled));
        element.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach(item => {
            item.readOnly = Boolean(protyle.disabled);
        });
        element.querySelectorAll<HTMLButtonElement>('[data-type="av-bind-document"]').forEach(item => {
            item.disabled = Boolean(protyle.disabled || window.siyuan.isPublish ||
                protyle.options.history?.created || protyle.options.history?.snapshot);
        });
        tables.forEach((table: IAVAttributeTableData) => {
            const blockElement = element.querySelector<HTMLElement>(`[data-attribute-id="${id}"][data-av-id="${table.avID}"]`);
            if (blockElement) {
                attributeTableData.set(blockElement, table);
            }
        });
        if (element.dataset.avInputBound !== "true") {
            element.dataset.avInputBound = "true";
            element.addEventListener("input", (event) => {
                const item = event.target as HTMLInputElement;
                if (item.classList.contains("b3-text-field--text") && item.parentElement.dataset.avId) {
                    const copy = item.parentElement.querySelector<HTMLButtonElement>(':scope > [data-type="av-attribute-copy"]');
                    if (copy) {
                        copy.disabled = !item.value;
                    }
                }
            });
            element.addEventListener("change", (event) => {
                if (protyle.disabled) {
                    return;
                }
                const item = event.target as HTMLInputElement | HTMLTextAreaElement;
                if (!item.classList.contains("b3-text-field--text") || !item.parentElement.dataset.avId) {
                    return;
                }
                const blockElement = hasClosestBlock(item);
                if (blockElement) {
                    updateCellsValue(protyle, blockElement as HTMLElement, item.value, [item.parentElement]);
                }
            });
        }
        observeAVAttributeLayout(element);
        mountRelatedAVViews(element, tables, protyle, row ? row.databaseBlockID : id, automaticRefresh);
        renderAttributeViewBacklinks(element, id, renderID, row, rendered => {
            cb?.(rendered);
            syncRelatedAVViews(element);
            updateAVAttributeLayout(element);
        });
    }, undefined, undefined, requestGuard?.signal).finally(() => requestGuard?.dispose());
};

const renderAttributeViewBacklinks = (element: HTMLElement, id: string, renderID: string,
                                      row?: { avID: string, itemID: string, valueID: string, databaseBlockID: string },
                                      cb?: (element: HTMLElement) => void) => {
    const oldBacklinksElement = element.querySelector<HTMLElement>(".custom-attr__avbacklinks");
    const expanded = oldBacklinksElement?.dataset.expanded === "true";
    fetchPost("/api/av/getAttributeViewBacklinks", row ? {
        id,
        avID: row.avID,
        itemID: row.itemID,
        valueID: row.valueID,
        blockID: row.databaseBlockID,
    } : {id}, (response) => {
        if (element.dataset.avAttributeRenderId !== renderID) {
            return;
        }
        const currentBacklinksElement = element.querySelector<HTMLElement>(".custom-attr__avbacklinks");
        const currentExpanded = currentBacklinksElement ? currentBacklinksElement.dataset.expanded === "true" : expanded;
        currentBacklinksElement?.remove();
        const data = response.data as {
            total: number,
            items: {
                avID: string,
                avName: string,
                databaseBlockID: string,
                boxID: string,
                databasePath: string,
                itemID: string,
                valueID: string,
                title: string,
                icon: string,
                boundBlockID: string,
                isDetached: boolean,
            }[]
        };
        if (data?.total > 0) {
            const countLabel = window.siyuan.languages.avBacklinks.replace("${count}", data.total.toString());
            let itemsHTML = "";
            data.items.forEach((item) => {
                const title = item.title || window.siyuan.languages.untitled;
                const databasePath = item.databasePath ? `${item.databasePath} / ${item.avName}` : item.avName;
                itemsHTML += `<button type="button" class="custom-attr__avbacklink" data-type="av-backlink-open" data-av-id="${escapeAttr(item.avID)}" data-database-block-id="${escapeAttr(item.databaseBlockID)}" data-box-id="${escapeAttr(item.boxID)}" data-item-id="${escapeAttr(item.itemID)}" data-value-id="${escapeAttr(item.valueID)}" data-title="${escapeAttr(title)}" data-bound-block-id="${escapeAttr(item.boundBlockID)}" data-detached="${item.isDetached}">
    ${item.icon ? `<span class="custom-attr__avbacklinkicon">${unicode2Emoji(item.icon, "", true)}</span>` : ""}
    <span class="fn__flex-1 fn__ellipsis">
        <span class="custom-attr__avbacklinktitle fn__ellipsis">${escapeHtml(title)}</span>
        <span class="custom-attr__avbacklinkpath fn__ellipsis">${escapeHtml(databasePath || window.siyuan.languages.database)}</span>
    </span>
    <span class="custom-attr__avbacklinkopen b3-tooltips b3-tooltips__w" aria-label="${escapeAttr(window.siyuan.languages.openBy)}"><svg><use xlink:href="#iconOpen"></use></svg></span>
</button>`;
            });
            element.insertAdjacentHTML("afterbegin", `<div class="custom-attr__avbacklinks" data-expanded="${currentExpanded}">
    <button type="button" class="custom-attr__avbacklinks-toggle" data-type="av-backlinks-toggle" aria-expanded="${currentExpanded}">
        <svg><use xlink:href="${currentExpanded ? "#iconDown" : "#iconRight"}"></use></svg>
        <svg><use xlink:href="#iconLink"></use></svg>
        <span class="fn__flex-1">${escapeHtml(countLabel)}</span>
    </button>
    <div class="custom-attr__avbacklinks-body">
        ${itemsHTML}
    </div>
</div>`);
        }
        cb?.(element);
    });
};

const openEdit = (protyle: IProtyle, element: HTMLElement, event: MouseEvent) => {
    let target = event.target as HTMLElement;
    if (protyle.disabled) {
        const assetElement = target.closest<HTMLElement>(".av__celltext--url, .av__cellassetimg");
        if (event.type === "click" && assetElement) {
            if (assetElement.tagName === "IMG") {
                previewImages([removeCompressURL(assetElement.getAttribute("src"))]);
            } else if (assetElement.dataset.url) {
                openLink(protyle.app, assetElement.dataset.url, event, event.ctrlKey || event.metaKey);
            }
            event.preventDefault();
            event.stopPropagation();
        }
        return;
    }
    const valueElement = hasClosestByClassName(target, "custom-attr__avvalue");
    const blockElement = hasClosestBlock(valueElement || target);
    if (!blockElement) {
        return;
    }
    while (target && element !== target) {
        const type = target.getAttribute("data-type");
        if (target.classList.contains("b3-menu__avemoji")) {
            openAVCellIcon(protyle, target);
            event.preventDefault();
            event.stopPropagation();
            return true;
        } else if (target.classList.contains("av__celltext--url") || target.classList.contains("av__cellassetimg")) {
            if (event.type === "contextmenu" || (!target.dataset.url && target.tagName !== "IMG")) {
                let index = 0;
                Array.from(target.parentElement.children).find((item, i) => {
                    if (item === target) {
                        index = i;
                        return true;
                    }
                });
                editAssetItem({
                    protyle,
                    cellElements: [target.parentElement],
                    blockElement: hasClosestBlock(target) as HTMLElement,
                    content: target.tagName === "IMG" ? target.getAttribute("src") : target.getAttribute("data-url"),
                    type: target.tagName === "IMG" ? "image" : "file",
                    name: target.tagName === "IMG" ? "" : target.getAttribute("data-name"),
                    index,
                    rect: target.getBoundingClientRect()
                });
            } else {
                if (target.tagName === "IMG") {
                    previewImages([removeCompressURL(target.getAttribute("src"))]);
                } else {
                    openLink(protyle.app, target.dataset.url, event, event.ctrlKey || event.metaKey);
                }
            }
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if ((isAVTextType(type) && type !== "template") &&
            (target.querySelector(":scope > .av__celltext--template, :scope > .av__primary-container > .av__cellprimary > .av__celltext--template") ||
                ((type === "text" || type === "block") && target.querySelector(":scope > .av__celltext")))) {
            popTextCell(protyle, [target], type as TAVCol);
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "location") {
            popTextCell(protyle, [target], "location");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "date") {
            popTextCell(protyle, [target], "date");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "number") {
            popTextCell(protyle, [target], "number");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "select" || type === "mSelect") {
            popTextCell(protyle, [target], target.getAttribute("data-type") as TAVCol);
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "mAsset") {
            document.querySelectorAll('.custom-attr__avvalue[data-type="mAsset"][data-active="true"]').forEach(item => {
                item.removeAttribute("data-active");
            });
            target.setAttribute("data-active", "true");
            target.tabIndex = -1;
            target.focus({preventScroll: true});
            popTextCell(protyle, [target], "mAsset");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "checkbox") {
            popTextCell(protyle, [target], "checkbox");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "relation") {
            popTextCell(protyle, [target], "relation");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "template") {
            popTextCell(protyle, [target], "template");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "rollup") {
            popTextCell(protyle, [target], "rollup");
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "addColumn") {
            if (protyle.databaseAttributePanel?.element.contains(target)) {
                protyle.databaseAttributePanel.displayEmptyFields();
            }
            const rowElements = blockElement.querySelectorAll(".av__row");
            const addMenu = addCol(protyle, blockElement, rowElements[rowElements.length - 1].getAttribute("data-col-id"));
            const addRect = target.getBoundingClientRect();
            addMenu.open({
                x: addRect.left,
                y: addRect.bottom,
                h: addRect.height
            });
            event.stopPropagation();
            event.preventDefault();
            break;
        } else if (type === "editCol") {
            openMenuPanel({
                protyle,
                blockElement,
                type: "edit",
                colId: target.parentElement.dataset.colId
            });
            event.stopPropagation();
            event.preventDefault();
            break;
        }
        target = target.parentElement;
    }
};

export const isCustomAttr = (cellElement: Element) => {
    return !!cellElement.getAttribute("data-av-id");
};
