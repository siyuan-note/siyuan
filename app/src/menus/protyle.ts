import {clearTagReference} from "../protyle/util/tagReference";
import {openPreBlockRef} from "../protyle/hint/preBlockRefDialog";
import {appendTagNavigation} from "../util/tagNavigation";
import {canCreateFlashcardFromImage, createFlashcardFromImage} from "../card/flashcardV2ImageEntry";
import {createImageOCRMenu} from "./imageOCRMenu";
import {toggleMenu, IMenuSession} from "./menuToggle";
import {escapeHtmlTextAndAttr} from "../util/escape";
import {highlightSearchText} from "../util/searchHighlight";
import {getBlockLinkID} from "../util/nodeID";
import type {FileTreeGetDocRequestInput} from "../types/api";
import {
    hasClosestBlock,
    hasClosestByAttribute,
    hasClosestByClassName,
    hasClosestByTag,
    hasTopClosestByClassName,
    isInEmbedBlock
} from "../protyle/util/hasClosest";
import {MenuItem} from "./Menu";
import {getTableCellVerticalAlignmentMenus, setTableCellStyle} from "../protyle/util/tableControl";
import {createTableHeightMenu} from "../protyle/util/tableHeight";
import {focusBlock, focusByOffset, focusByWbr, getEditorRange, selectAll} from "../protyle/util/selection";
import {focusByRange} from "../protyle/util/selectionOffsets";
import {getViewFoldOccurrenceID, hasViewFoldContext, setViewFoldTransient} from "../protyle/util/viewFold";
import {
    deleteColumn,
    deleteRow,
    getColIndex,
    insertColumn,
    insertRow,
    insertRowAbove,
    insertTableHeaderRow,
    isTableHeaderEnabled,
    moveColumnToLeft,
    moveColumnToRight,
    moveRowToDown,
    moveRowToUp,
    setTableAlign,
    splitTableCell,
    toggleTableHeader,
    transposeTable,
    updateTableTitle
} from "../protyle/util/table";
import {mathRender} from "../protyle/render/mathRender";
import {transaction, updateTransaction} from "../protyle/wysiwyg/transaction";
import {openMenu} from "./commonMenuItem";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {Constants} from "../constants";
import {copyPlainText, isDisabledFeature, isIOSDevice, isPhablet, setStorageVal, updateHotkeyTip, writeText} from "../protyle/util/compatibility";
import {usesNativeTextMenu} from "../protyle/wysiwyg/nativeTextMenu";
import {onGet} from "../protyle/util/onGet";
import {getAllModels} from "../layout/getAll";
import {pasteAndKeepSourceFormat, pasteAsPlainText, pasteEscaped, pasteFromMenu} from "../protyle/util/paste";
/// #if !MOBILE
import {openFileById, updateBacklinkGraph} from "../editor/util";
import {openNewWindowById} from "../window/openNewWindow";
import {openBacklink, openGraph} from "../layout/dock/util";
/// #endif
import {getSearch, isMobile} from "../util/functions";
import dayjs from "dayjs";
import {blockRender} from "../protyle/render/blockRender";
import {renameAsset} from "../editor/rename";
import {renderImageDisplay} from "../protyle/render/imageDisplay";
import {renderImageActions} from "../protyle/render/imageActions";
import {getImageTitle, setImageTitle} from "../protyle/render/imageTitle";
import {electronUndo} from "../protyle/undo";
import {pushBack} from "../mobile/util/MobileBackFoward";
import {copyPNGByLink, getAssetExportItems, getAssetShareItem, getMediaAssetExportItems, writeAssetToClipboard} from "./util";
import {removeInlineType} from "../protyle/toolbar/util";
import {alignImgCenter, alignImgLeft} from "../protyle/wysiwyg/commonHotkey";
import {checkReferenceFold, genTagList, renameTag} from "../util/noRelyPCFunction";
import {hideElements} from "../protyle/ui/hideElements";
import {emitOpenMenu} from "../plugin/EventBus";
import {openMobileFileById} from "../mobile/editor";
/// #if MOBILE
import {openMobileReference} from "../mobile/util/openReference";
/// #endif
import {genAssetHTML, getUploadImgMaxWidth, renderAssetsPreview} from "../asset/renderAssets";
import {insertHTML} from "../protyle/util/insertHTML";
import {upDownHint} from "../util/upDownHint";
import {hintRenderAssets} from "../protyle/hint/extend";
import {Menu} from "../plugin/Menu";
import {getContenteditableElement, getFirstBlock} from "../protyle/wysiwyg/getBlock";
import {showMessage} from "../dialog/message";
import {img3115} from "../boot/compatibleVersion";
import {hideTooltip} from "../dialog/tooltip";
import {base64ToURL, showBase64ImageSizeLimit} from "../protyle/upload/base64";
import {setPosition} from "../util/setPosition";
import {setFold} from "../protyle/util/blockFold";
import {getAssetExtension, getAssetName, isEncryptedBox} from "../util/pathName";
import {getHTMLAssetIFrameSrc, isLocalHTMLAssetPath} from "../asset/html";
import {getHostCapabilities, sanitizeKernelHTML} from "../util/hostCapabilities";
import {
    getDistributedTableColumnWidth,
    isDefaultTableColumnWidth,
    TABLE_DEFAULT_COLUMN_WIDTH,
} from "../protyle/util/tableColumnWidth";
import {getParentDocumentID} from "../protyle/util/parentDocument";
import {prepareInlineElementBoundaryMutation} from "../protyle/util/inlineElementBoundary";
import {getZoomFocusScrollAttr, shouldFocusAfterZoom} from "../protyle/util/focusRestore";
import {scrollCenter} from "../util/highlightById";
import {
    getSemanticInlineVisibleText,
    normalizeSemanticInlineElement,
    removeSemanticInlineExternalBoundaries,
    stripSemanticMarkersFromRangeText,
} from "../protyle/util/inlineElementMarker";

const renderAssetPreview = (element: HTMLElement, path: string) => {
    if (element.dataset.assetPreviewPath === path) {
        return;
    }
    element.dataset.assetPreviewPath = path;
    element.innerHTML = path ? renderAssetsPreview(path) : window.siyuan.languages.emptyContent;
};

const renderAssetList = (element: Element, k: string, position: IPosition, exts: string[] = [], session?: IMenuSession,
                         initial = false) => {
    fetchPost("/api/search/searchAsset", {
        k,
        exts,
        includeMetadata: true
    }, (response) => {
        if (session && !session.isCurrent()) {
            return;
        }
        let searchHTML = "";
        response.data.forEach((item, index) => {
            const name = getAssetName(item.path) + getAssetExtension(item.path);
            const label = highlightSearchText(name, k, window.siyuan.config.search.caseSensitive);
            searchHTML += `<div data-value="${escapeHtmlTextAndAttr(item.path)}" class="b3-list-item${index === 0 ? " b3-list-item--focus" : ""}"><div class="b3-list-item__text">${label}</div></div>`;
        });

        const listElement = element.querySelector(".b3-list");
        const previewElement = element.querySelector<HTMLElement>("#preview");
        const inputElement = element.querySelector("input");
        listElement.innerHTML = searchHTML || `<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;
        renderAssetPreview(previewElement, response.data[0]?.path || "");
        const show = () => {
            /// #if MOBILE
            if (initial) {
                window.siyuan.menus.menu.fullscreen();
            }
            /// #else
            window.siyuan.menus.menu.popup(position);
            /// #endif
        };
        if (session) {
            session.show(show);
        } else {
            show();
        }
        if (!k && !isMobile()) {
            inputElement.select();
        }
    });
};

export const assetMenu = (protyle: IProtyle, position: IPosition, callback?: (url: string, name: string) => void,
                          exts?: string[], independent = false) => {
    if (independent || !position.target) {
        buildAssetMenu(protyle, position, callback, exts, independent);
        return;
    }
    toggleMenu({
        target: position.target,
        build: (_menu, session) => buildAssetMenu(protyle, position, callback, exts, false, session),
    });
};

const buildAssetMenu = (protyle: IProtyle, position: IPosition, callback?: (url: string, name: string) => void,
                        exts?: string[], independent = false, session?: IMenuSession) => {
    const menu = new Menu(Constants.MENU_BACKGROUND_ASSET, undefined, independent);
    if (menu.isOpen) {
        return;
    }
    const showPreview = !isMobile() && window.outerWidth >= window.outerWidth / 2 + 260;
    menu.addItem({
        iconHTML: "",
        type: "readonly",
        label: `<div class="fn__flex${showPreview ? " asset-menu--preview" : ""}" style="max-height: ${isMobile() ? "80" : "50"}vh">
<div class="fn__flex-column" style="${isMobile() ? "width:100%" : "min-width: 260px;max-width:420px"}">
    <div class="fn__flex" style="margin: 0 8px 4px 8px">
        <input class="b3-text-field fn__flex-1"/>
        <span class="fn__space"></span>
        <span data-type="previous" class="block__icon block__icon--show"><svg><use xlink:href="#iconLeft"></use></svg></span>
        <span class="fn__space"></span>
        <span data-type="next" class="block__icon block__icon--show"><svg><use xlink:href="#iconRight"></use></svg></span>
    </div>
    <div class="b3-list fn__flex-1 b3-list--background" style="position: relative"><div class="fn__flex" style="height:64px;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div></div>
</div>
<div id="preview" style="width: 360px;display: ${showPreview ? "flex" : "none"};min-height: 0;padding: 8px;overflow: auto;justify-content: center;align-items: center;word-break: break-all;"></div>
</div>`,
        bind(element) {
            element.style.maxWidth = "none";
            const listElement = element.querySelector(".b3-list");
            const previewElement = element.querySelector<HTMLElement>("#preview");
            listElement.addEventListener("mouseover", (event) => {
                const target = event.target as HTMLElement;
                const hoverItemElement = hasClosestByClassName(target, "b3-list-item");
                if (!hoverItemElement) {
                    return;
                }
                renderAssetPreview(previewElement, hoverItemElement.getAttribute("data-value"));
            });
            const inputElement = element.querySelector("input");
            inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                if (event.isComposing) {
                    return;
                }
                const isEmpty = element.querySelector(".b3-list--empty");
                if (!isEmpty) {
                    const currentElement = upDownHint(listElement, event);
                    if (currentElement) {
                        renderAssetPreview(previewElement, currentElement.getAttribute("data-value"));
                        event.stopPropagation();
                    }
                }

                if (event.key === "Enter") {
                    if (!isEmpty) {
                        const currentElement = element.querySelector(".b3-list-item--focus");
                        if (callback) {
                            callback(currentElement.getAttribute("data-value"), currentElement.textContent);
                            if (independent) {
                                menu.close();
                            }
                        } else {
                            hintRenderAssets(currentElement.getAttribute("data-value"), protyle);
                            window.siyuan.menus.menu.remove();
                        }
                    } else if (!callback) {
                        window.siyuan.menus.menu.remove();
                        focusByRange(protyle.toolbar.range);
                    }
                    // 空行处插入 mp3 会多一个空的 mp3 块
                    event.preventDefault();
                    event.stopPropagation();
                } else if (event.key === "Escape") {
                    if (!callback) {
                        focusByRange(protyle.toolbar.range);
                    }
                }
            });
            inputElement.addEventListener("input", (event: InputEvent) => {
                if (event.isComposing) {
                    return;
                }
                event.stopPropagation();
                renderAssetList(element, inputElement.value, position, exts, session);
            });
            inputElement.addEventListener("compositionend", (event: InputEvent) => {
                event.stopPropagation();
                renderAssetList(element, inputElement.value, position, exts, session);
            });
            element.lastElementChild.addEventListener("click", (event) => {
                const target = event.target as HTMLElement;
                const previousElement = hasClosestByAttribute(target, "data-type", "previous");
                if (previousElement) {
                    inputElement.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp"}));
                    event.stopPropagation();
                    return;
                }
                const nextElement = hasClosestByAttribute(target, "data-type", "next");
                if (nextElement) {
                    inputElement.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown"}));
                    event.stopPropagation();
                    return;
                }
                const listItemElement = hasClosestByClassName(target, "b3-list-item");
                if (listItemElement) {
                    event.stopPropagation();
                    const currentURL = listItemElement.getAttribute("data-value");
                    if (callback) {
                        callback(currentURL, listItemElement.textContent);
                        if (independent) {
                            menu.close();
                        }
                    } else {
                        hintRenderAssets(currentURL, protyle);
                        window.siyuan.menus.menu.remove();
                    }
                }
            });
            renderAssetList(element, "", position, exts, session, true);
        }
    });
};

export const fileAnnotationRefMenu = (protyle: IProtyle, refElement: HTMLElement) => {
    const nodeElement = hasClosestBlock(refElement);
    if (!nodeElement) {
        return;
    }
    hideElements(["util", "toolbar", "hint"], protyle);
    let oldHTML = nodeElement.outerHTML;
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_FILE_ANNOTATION_REF);
    let anchorElement: HTMLTextAreaElement;
    window.siyuan.menus.menu.append(new MenuItem({
        id: "idAndAnchor",
        iconHTML: "",
        type: "readonly",
        label: `<div>ID</div><textarea spellcheck="false" rows="1" style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" class="b3-text-field" readonly></textarea><div class="fn__hr"></div><div>${window.siyuan.languages.anchor}</div><textarea rows="1" style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" class="b3-text-field"></textarea>`,
        bind(menuItemElement) {
            menuItemElement.style.maxWidth = "none";
            const fields = menuItemElement.querySelectorAll("textarea");
            fields[0].value = refElement.getAttribute("data-id") || "";
            anchorElement = fields[1];
            anchorElement.value = refElement.textContent;
            const inputEvent = () => {
                if (anchorElement.value) {
                    refElement.innerHTML = escapeHtmlTextAndAttr(anchorElement.value);
                } else {
                    refElement.innerHTML = "*";
                }
            };
            anchorElement.addEventListener("input", (event: KeyboardEvent) => {
                if (event.isComposing) {
                    return;
                }
                inputEvent();
                event.stopPropagation();
            });
            anchorElement.addEventListener("compositionend", (event: KeyboardEvent) => {
                if (event.isComposing) {
                    return;
                }
                inputEvent();
                event.stopPropagation();
            });
            anchorElement.addEventListener("keydown", (event: KeyboardEvent) => {
                if (event.isComposing) {
                    return;
                }
                if (event.key === "Enter" && !event.isComposing) {
                    window.siyuan.menus.menu.remove();
                } else if (electronUndo(event)) {
                    return;
                }
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({id: "separator_turnInto", type: "separator"}).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "turnInto",
        label: window.siyuan.languages.turnInto,
        icon: "iconTurnInto",
        submenu: [{
            id: "text",
            iconHTML: "",
            label: window.siyuan.languages.text,
            click() {
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                removeInlineType(refElement, "file-annotation-ref", protyle.toolbar.range);
                updateTransaction(protyle, nodeElement, oldHTML);
                oldHTML = nodeElement.outerHTML;
            }
        }, {
            id: "text*",
            iconHTML: "",
            label: window.siyuan.languages.text + " *",
            click() {
                refElement.insertAdjacentHTML("beforebegin", refElement.innerHTML + " ");
                refElement.textContent = "*";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                oldHTML = nodeElement.outerHTML;
            }
        }]
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "remove",
        icon: "iconTrashcan",
        label: window.siyuan.languages.remove,
        click() {
            refElement.insertAdjacentHTML("afterend", "<wbr>");
            refElement.remove();
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            updateTransaction(protyle, nodeElement, oldHTML);
            focusByWbr(nodeElement, protyle.toolbar.range);
            oldHTML = nodeElement.outerHTML;
        }
    }).element);

    if (protyle) {
        emitOpenMenu({
            type: "open-menu-fileannotationref",
            detail: {
                protyle,
                element: refElement,
            },
            separatorPosition: "top",
        });
    }
    /// #if MOBILE
    window.siyuan.menus.menu.fullscreen();
    /// #else
    const rect = refElement.getBoundingClientRect();
    window.siyuan.menus.menu.popup({
        x: rect.left,
        y: rect.top + 26,
        h: 26
    });
    /// #endif
    const popoverElement = hasTopClosestByClassName(protyle.element, "block__popover", true);
    window.siyuan.menus.menu.element.setAttribute("data-from", popoverElement ? popoverElement.dataset.level + "popover" : "app");
    anchorElement.select();
    window.siyuan.menus.menu.removeCB = () => {
        if (nodeElement.outerHTML !== oldHTML) {
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            updateTransaction(protyle, nodeElement, oldHTML);
        }

        const currentRange = getSelection().rangeCount === 0 ? undefined : getSelection().getRangeAt(0);
        if (currentRange && !protyle.element.contains(currentRange.startContainer)) {
            protyle.toolbar.range.selectNodeContents(refElement);
            protyle.toolbar.range.collapse(false);
            focusByRange(protyle.toolbar.range);
        }
    };
};

export const refMenu = (protyle: IProtyle, element: HTMLElement) => {
    let nodeElement = hasClosestBlock(element) as HTMLElement;
    if (!nodeElement) {
        return;
    }
    hideElements(["util", "toolbar", "hint"], protyle);
    const refBlockId = element.getAttribute("data-id");
    const id = nodeElement.getAttribute("data-node-id");
    let oldHTML = nodeElement.outerHTML;
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_REF);
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "anchor",
            iconHTML: "",
            type: "readonly",
            label: `<input ${Constants.ATTRIBUTE_MENU_KEYMAP}="true" style="margin: 4px 0" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.anchor}">`,
            bind(menuItemElement) {
                const inputElement = menuItemElement.querySelector("input");
                inputElement.value = element.getAttribute("data-subtype") === "d" ? "" : element.textContent;
                inputElement.addEventListener("input", () => {
                    if (inputElement.value) {
                        // 不能使用 textContent，否则 < 会变为 &lt;
                        element.innerHTML = escapeHtmlTextAndAttr(inputElement.value.trim() || refBlockId);
                    } else {
                        const type = element.dataset.type;
                        fetchPost("/api/block/getRefText", {id: refBlockId}, (response) => {
                            if (element.dataset.type === type && element.dataset.id === refBlockId && !inputElement.value) {
                                element.innerHTML = sanitizeKernelHTML(response.data);
                            }
                        });
                    }
                    element.setAttribute("data-subtype", inputElement.value ? "s" : "d");
                });
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "separator_1",
            type: "separator"
        }).element);
    }
    /// #if !MOBILE
    window.siyuan.menus.menu.append(new MenuItem({
        id: "openBy",
        label: window.siyuan.languages.openBy,
        icon: "iconOpen",
        accelerator: window.siyuan.config.keymap.editor.general.openBy.custom + "/" + window.siyuan.languages.click,
        click() {
            checkReferenceFold(refBlockId, (zoomIn, action, isRoot) => {
                if (!isRoot) {
                    action.push(Constants.CB_GET_HL);
                }
                openFileById({
                    app: protyle.app,
                    id: refBlockId,
                    action,
                    zoomIn
                });
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "refTab",
        label: window.siyuan.languages.refTab,
        icon: "iconEyeoff",
        accelerator: window.siyuan.config.keymap.editor.general.refTab.custom + "/" + updateHotkeyTip("⌘" + window.siyuan.languages.click),
        click() {
            checkReferenceFold(refBlockId, (zoomIn) => {
                openFileById({
                    app: protyle.app,
                    id: refBlockId,
                    action: zoomIn ? [Constants.CB_GET_HL, Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL],
                    keepCursor: true,
                    zoomIn
                });
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "insertRight",
        label: window.siyuan.languages.insertRight,
        icon: "iconLayoutRight",
        accelerator: window.siyuan.config.keymap.editor.general.insertRight.custom +
            (window.siyuan.config.keymap.editor.general.insertRight.custom ? "/" : "") +
            updateHotkeyTip("⌥" + window.siyuan.languages.click),
        click() {
            checkReferenceFold(refBlockId, (zoomIn, action, isRoot) => {
                if (!isRoot) {
                    action.push(Constants.CB_GET_HL);
                }
                openFileById({
                    app: protyle.app,
                    id: refBlockId,
                    position: "right",
                    action,
                    zoomIn
                });
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "insertBottom",
        label: window.siyuan.languages.insertBottom,
        icon: "iconLayoutBottom",
        accelerator: window.siyuan.config.keymap.editor.general.insertBottom.custom + (window.siyuan.config.keymap.editor.general.insertBottom.custom ? "/" : "") + updateHotkeyTip("⇧" + window.siyuan.languages.click),
        click() {
            checkReferenceFold(refBlockId, (zoomIn, action, isRoot) => {
                if (!isRoot) {
                    action.push(Constants.CB_GET_HL);
                }
                openFileById({
                    app: protyle.app,
                    id: refBlockId,
                    position: "bottom",
                    action,
                    zoomIn
                });
            });
        }
    }).element);
    /// #if !BROWSER
    window.siyuan.menus.menu.append(new MenuItem({
        id: "openByNewWindow",
        label: window.siyuan.languages.openByNewWindow,
        icon: "iconOpenWindow",
        click() {
            checkReferenceFold(refBlockId, zoomIn => openNewWindowById(refBlockId, {zoomIn}));
        }
    }).element);
    /// #endif
    window.siyuan.menus.menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "backlinks",
        icon: "iconLink",
        label: window.siyuan.languages.backlinks,
        accelerator: window.siyuan.config.keymap.editor.general.backlinks.custom,
        click: () => {
            openBacklink({
                app: protyle.app,
                blockId: refBlockId,
                notebookId: protyle.notebookId,
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "graphView",
        icon: "iconGraph",
        label: window.siyuan.languages.graphView,
        accelerator: window.siyuan.config.keymap.editor.general.graphView.custom,
        click: () => {
            openGraph({
                app: protyle.app,
                blockId: refBlockId,
                notebookId: protyle.notebookId,
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({id: "separator_3", type: "separator"}).element);
    /// #endif
    if (!protyle.disabled) {
        let submenu: IMenu[] = [];
        if (element.getAttribute("data-subtype") === "s") {
            submenu.push({
                id: "turnToDynamic",
                iconHTML: "",
                label: window.siyuan.languages.turnToDynamic,
                click() {
                    element.setAttribute("data-subtype", "d");
                    fetchPost("/api/block/getRefText", {id: refBlockId}, (response) => {
                        element.innerHTML = sanitizeKernelHTML(response.data);
                        nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                        updateTransaction(protyle, nodeElement, oldHTML);
                        oldHTML = nodeElement.outerHTML;
                    });
                    focusByRange(protyle.toolbar.range);
                }
            });
        } else {
            submenu.push({
                id: "turnToStatic",
                iconHTML: "",
                label: window.siyuan.languages.turnToStatic,
                click() {
                    element.setAttribute("data-subtype", "s");
                    nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                    updateTransaction(protyle, nodeElement, oldHTML);
                    focusByRange(protyle.toolbar.range);
                    oldHTML = nodeElement.outerHTML;
                }
            });
        }
        submenu = submenu.concat([{
            id: "text",
            iconHTML: "",
            label: window.siyuan.languages.text,
            click() {
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                removeInlineType(element, "block-ref", protyle.toolbar.range);
                updateTransaction(protyle, nodeElement, oldHTML);
                oldHTML = nodeElement.outerHTML;
            }
        }, {
            id: "*",
            iconHTML: "",
            label: "*",
            click() {
                element.setAttribute("data-subtype", "s");
                element.textContent = "*";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                focusByRange(protyle.toolbar.range);
                oldHTML = nodeElement.outerHTML;
            }
        }, {
            id: "text*",
            iconHTML: "",
            label: window.siyuan.languages.text + " *",
            click() {
                element.insertAdjacentHTML("beforebegin", element.innerHTML + " ");
                element.setAttribute("data-subtype", "s");
                element.textContent = "*";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                focusByRange(protyle.toolbar.range);
                oldHTML = nodeElement.outerHTML;
            }
        }, {
            id: "link",
            label: window.siyuan.languages.hyperlink,
            iconHTML: "",
            click() {
                element.outerHTML = `<span data-type="a" data-href="siyuan://blocks/${escapeHtmlTextAndAttr(refBlockId)}">${element.innerHTML}</span><wbr>`;
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                focusByWbr(nodeElement, protyle.toolbar.range);
                oldHTML = nodeElement.outerHTML;
            }
        }]);
        if (element.parentElement.textContent.trim() === element.textContent.trim() && element.parentElement.tagName === "DIV") {
            submenu.push({
                id: "blockEmbed",
                iconHTML: "",
                label: window.siyuan.languages.blockEmbed,
                click() {
                    const query = `select * from blocks where id='${refBlockId.replaceAll("'", "''")}'`;
                    nodeElement.insertAdjacentHTML("afterend", `<div data-content="${escapeHtmlTextAndAttr(query)}" data-node-id="${escapeHtmlTextAndAttr(id)}" data-type="NodeBlockQueryEmbed" class="render-node" updated="${dayjs().format("YYYYMMDDHHmmss")}">${nodeElement.querySelector(".protyle-attr").outerHTML}</div>`);
                    nodeElement = nodeElement.nextElementSibling as HTMLElement;
                    nodeElement.previousElementSibling.remove();
                    updateTransaction(protyle, nodeElement, oldHTML);
                    blockRender(protyle, protyle.wysiwyg.element);
                    oldHTML = nodeElement.outerHTML;
                }
            });
        }
        if (!protyle.lite) {
            submenu.push({
                id: "defBlock",
                iconHTML: "",
                label: window.siyuan.languages.defBlock,
                submenu: [false, true].map((originalToEmbed) => ({
                    id: originalToEmbed ? "originalToEmbed" : "originalToRef",
                    iconHTML: "",
                    label: originalToEmbed ? window.siyuan.languages.originalToEmbed : window.siyuan.languages.originalToRef,
                    click() {
                        protyle.wysiwyg.flushPendingInput();
                        transaction(protyle, [{
                            action: "swapBlockRef",
                            id,
                            blockID: refBlockId,
                            data: {includeChildren: false, originalToEmbed}
                        }], []);
                    }
                }))
            });
            submenu.push({
                id: "defBlockChildren",
                iconHTML: "",
                label: window.siyuan.languages.defBlockChildren,
                submenu: [false, true].map((originalToEmbed) => ({
                    id: originalToEmbed ? "originalToEmbed" : "originalToRef",
                    iconHTML: "",
                    label: originalToEmbed ? window.siyuan.languages.originalToEmbed : window.siyuan.languages.originalToRef,
                    click() {
                        protyle.wysiwyg.flushPendingInput();
                        transaction(protyle, [{
                            action: "swapBlockRef",
                            id,
                            blockID: refBlockId,
                            data: {includeChildren: true, originalToEmbed}
                        }], []);
                    }
                }))
            });
        }
        const canConvertToTag = () => !protyle.disabled && !protyle.lite && protyle.notebookId &&
            !isEncryptedBox(protyle.notebookId) && refBlockId && element.dataset.id === refBlockId &&
            element.matches('span[data-type~="block-ref"]:not([data-type~="tag"])') &&
            protyle.wysiwyg.element.contains(nodeElement) && nodeElement.contains(element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "turnInto",
            label: window.siyuan.languages.turnInto,
            icon: "iconTurnInto",
            submenu,
            loadSubmenu: canConvertToTag() ? async () => {
                const response = await fetchSyncPost("/api/block/getBlockInfo", {id: refBlockId}, undefined, false).catch((): undefined => undefined);
                if (response?.code !== 0 || !response.data) {
                    return submenu;
                }
                const {box, rootID, rootTitle, rootTitleEmpty} = response.data;
                if (!box || isEncryptedBox(box) || rootID !== refBlockId || rootTitleEmpty || !rootTitle?.trim() || !canConvertToTag()) {
                    return submenu;
                }
                return submenu.concat({
                    id: "tagReference",
                    iconHTML: "",
                    label: window.siyuan.languages.tagReference,
                    click() {
                        if (!canConvertToTag()) {
                            return;
                        }
                        // 沿用已选文档 ID 和完整标题，避免按同名标签重新匹配。关闭菜单时与锚文本编辑一起提交。
                        element.dataset.type = element.dataset.type.replace("block-ref", "tag block-ref");
                        element.dataset.subtype = "d";
                        element.textContent = rootTitle;
                        normalizeSemanticInlineElement(element);
                        protyle.toolbar.range.selectNodeContents(element);
                        protyle.toolbar.range.collapse(false);
                        focusByRange(protyle.toolbar.range);
                    }
                });
            } : undefined,
        }).element);
    }
    window.siyuan.menus.menu.append(new MenuItem({
        id: "copy",
        label: window.siyuan.languages.copy,
        icon: "iconCopy",
        click() {
            writeText(protyle.lute.BlockDOM2StdMd(element.outerHTML).trim());
        }
    }).element);
    /// #if MOBILE
    window.siyuan.menus.menu.append(new MenuItem({
        id: "viewRefContent",
        label: window.siyuan.languages.viewRefContent,
        icon: "iconPreview",
        click: () => {
            void openMobileReference(protyle, refBlockId);
        }
    }).element);
    /// #endif
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "cut",
            label: window.siyuan.languages.cut,
            icon: "iconCut",
            click() {
                writeText(protyle.lute.BlockDOM2StdMd(element.outerHTML));

                element.insertAdjacentHTML("afterend", "<wbr>");
                element.remove();
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                focusByWbr(nodeElement, protyle.toolbar.range);
                oldHTML = nodeElement.outerHTML;
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "remove",
            label: window.siyuan.languages.remove,
            icon: "iconTrashcan",
            click() {
                element.insertAdjacentHTML("afterend", "<wbr>");
                element.remove();
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
                focusByWbr(nodeElement, protyle.toolbar.range);
                oldHTML = nodeElement.outerHTML;
            }
        }).element);
    }
    if (protyle) {
        emitOpenMenu({
            type: "open-menu-blockref",
            detail: {
                protyle,
                element: element,
            },
            separatorPosition: "top",
        });
    }

    /// #if MOBILE
    window.siyuan.menus.menu.fullscreen();
    /// #else
    const rect = element.getBoundingClientRect();
    window.siyuan.menus.menu.popup({
        x: rect.left,
        y: rect.top + 26,
        h: 26
    });
    /// #endif
    const popoverElement = hasTopClosestByClassName(protyle.element, "block__popover", true);
    window.siyuan.menus.menu.data = element;
    window.siyuan.menus.menu.element.setAttribute("data-from", popoverElement ? popoverElement.dataset.level + "popover" : "app");
    if (!protyle.disabled) {
        if (!isMobile()) {
            window.siyuan.menus.menu.element.querySelector("input").select();
        }
        window.siyuan.menus.menu.removeCB = () => {
            if (nodeElement.outerHTML !== oldHTML) {
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, oldHTML);
            }
            const currentRange = getSelection().rangeCount === 0 ? undefined : getSelection().getRangeAt(0);
            if (currentRange && !protyle.element.contains(currentRange.startContainer)) {
                protyle.toolbar.range.selectNodeContents(element);
                protyle.toolbar.range.collapse(false);
                focusByRange(protyle.toolbar.range);
            }
        };
    }
};

export const contentMenu = (protyle: IProtyle, nodeElement: Element) => {
    const range = getEditorRange(nodeElement);
    /// #if MOBILE
    const rangeTarget = range.startContainer.nodeType === Node.ELEMENT_NODE ?
        range.startContainer as HTMLElement : range.startContainer.parentElement;
    if (isIOSDevice() && rangeTarget && !isInEmbedBlock(rangeTarget) &&
        usesNativeTextMenu(rangeTarget, protyle.wysiwyg.element)) {
        // 所有正文菜单入口统一交给系统，避免异步菜单在选区切换后短暂覆盖文字。
        protyle.toolbar.subElement.classList.add("fn__none");
        return;
    }
    /// #endif
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_CONTEXT);
    /// #if !MOBILE
    const oldHTML = nodeElement.outerHTML;
    const captionElement = hasClosestByTag(range.startContainer, "CAPTION");
    if (range.toString() !== "" || (range.cloneContents().childNodes[0] as HTMLElement)?.classList?.contains("emoji")) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "copy",
            icon: "iconCopy",
            accelerator: "⌘C",
            label: window.siyuan.languages.copy,
            click() {
                // range 需要重新计算 https://ld246.com/article/1644979219025
                focusByRange(getEditorRange(nodeElement));
                document.execCommand("copy");
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "copyRichText",
            label: window.siyuan.languages.copyRichText,
            accelerator: window.siyuan.config.keymap.editor.general.copyRichText.custom,
            click() {
                focusByRange(getEditorRange(nodeElement));
                protyle.wysiwyg.copyRichText();
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "copyPlainText",
            label: window.siyuan.languages.copyPlainText,
            accelerator: window.siyuan.config.keymap.editor.general.copyPlainText.custom,
            click() {
                focusByRange(getEditorRange(nodeElement));
                copyPlainText(stripSemanticMarkersFromRangeText(getSelection().getRangeAt(0)));
            }
        }).element);
        if (protyle.disabled || captionElement) {
            return;
        }
        if (nodeElement.classList.contains("code-block") && getContenteditableElement(nodeElement)?.contains(range.commonAncestorContainer) &&
            range.toString().replaceAll(Constants.ZWSP, "").trim() && protyle.block.rootID && !isInEmbedBlock(nodeElement) &&
            !isEncryptedBox(protyle.notebookId) && !isDisabledFeature("ai") && !window.siyuan.config.readonly && !window.siyuan.isPublish) {
            const selection = range.cloneRange();
            window.siyuan.menus.menu.append(new MenuItem({
                id: "agentQuote",
                icon: "iconQuote",
                label: window.siyuan.languages.agentQuote,
                async click() {
                    const {quoteEditorSelection} = await import("../ai/editorAgent");
                    await quoteEditorSelection(protyle, selection);
                }
            }).element);
        }
        window.siyuan.menus.menu.append(new MenuItem({
            id: "cut",
            icon: "iconCut",
            accelerator: "⌘X",
            label: window.siyuan.languages.cut,
            click() {
                focusByRange(getEditorRange(nodeElement));
                document.execCommand("cut");
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "delete",
            icon: "iconTrashcan",
            accelerator: "⌫",
            label: window.siyuan.languages.delete,
            click() {
                const currentRange = getEditorRange(nodeElement);
                prepareInlineElementBoundaryMutation(currentRange);
                currentRange.insertNode(document.createElement("wbr"));
                currentRange.extractContents();
                focusByWbr(nodeElement, currentRange);
                focusByRange(currentRange);
                updateTransaction(protyle, nodeElement, oldHTML);
            }
        }).element);
    } else {
        // https://github.com/siyuan-note/siyuan/issues/9630
        const inlineElement = hasClosestByTag(range.startContainer, "SPAN");
        if (inlineElement) {
            const inlineTypes = protyle.toolbar.getCurrentType(range);
            if (inlineTypes.includes("code") || inlineTypes.includes("kbd")) {
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "copy",
                    label: window.siyuan.languages.copy,
                    icon: "iconCopy",
                    click() {
                        writeText(protyle.lute.BlockDOM2StdMd(inlineElement.outerHTML));
                    }
                }).element);
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "copyPlainText",
                    label: window.siyuan.languages.copyPlainText,
                    click() {
                        copyPlainText(getSemanticInlineVisibleText(inlineElement));
                    }
                }).element);
                if (!protyle.disabled) {
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "cut",
                        icon: "iconCut",
                        label: window.siyuan.languages.cut,
                        click() {
                            writeText(protyle.lute.BlockDOM2StdMd(inlineElement.outerHTML));

                            inlineElement.insertAdjacentHTML("afterend", "<wbr>");
                            inlineElement.remove();
                            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, protyle.toolbar.range);
                        }
                    }).element);
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "remove",
                        icon: "iconTrashcan",
                        label: window.siyuan.languages.remove,
                        click() {
                            inlineElement.insertAdjacentHTML("afterend", "<wbr>");
                            inlineElement.remove();
                            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                            updateTransaction(protyle, nodeElement, oldHTML);
                            focusByWbr(nodeElement, protyle.toolbar.range);
                        }
                    }).element);
                }
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "separator_paste",
                    type: "separator",
                }).element);
            }
        }
    }
    if (!protyle.disabled && !captionElement) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "paste",
            label: window.siyuan.languages.paste,
            icon: "iconPaste",
            accelerator: "⌘V",
            async click(_element, event) {
                focusByRange(getEditorRange(nodeElement));
                try {
                    await pasteFromMenu(protyle, nodeElement as HTMLElement, event?.isTrusted === true);
                } catch (error) {
                    console.log(error);
                }
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "pasteAndKeepSourceFormat",
            label: window.siyuan.languages.pasteAndKeepSourceFormat,
            click() {
                focusByRange(getEditorRange(nodeElement));
                pasteAndKeepSourceFormat(protyle, nodeElement as HTMLElement);
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "pasteAsPlainText",
            label: window.siyuan.languages.pasteAsPlainText,
            accelerator: "⇧⌘V",
            click() {
                focusByRange(getEditorRange(nodeElement));
                pasteAsPlainText(protyle);
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "pasteEscaped",
            label: window.siyuan.languages.pasteEscaped,
            click() {
                focusByRange(getEditorRange(nodeElement));
                pasteEscaped(protyle, nodeElement);
            }
        }).element);
    }
    if (!captionElement) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "selectAll",
            label: window.siyuan.languages.selectAll,
            icon: "iconSelectAll",
            accelerator: "⌘A",
            click() {
                selectAll(protyle, nodeElement, range);
            }
        }).element);
    }
    const cellContext = getTableCellRichContext(protyle);
    if ((nodeElement.classList.contains("table") || cellContext) && !protyle.disabled && !cellContext?.owner.disabled) {
        const cellElement = cellContext?.cell || hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
        if (cellElement) {
            const tableRange = cellContext ? document.createRange() : range;
            if (cellContext) {
                tableRange.selectNodeContents(cellElement);
                tableRange.collapse(true);
            }
            const tableMenus = tableMenu(cellContext?.owner || protyle,
                cellContext ? cellElement.closest('[data-type="NodeTable"]') : nodeElement,
                cellElement as HTMLTableCellElement, tableRange);
            if (cellContext) {
                prepareTableCellMenuItems([...tableMenus.insertMenus, ...tableMenus.removeMenus,
                    ...tableMenus.otherMenus, ...tableMenus.other2Menus], () => {
                    cellContext.finish();
                    tableRange.selectNodeContents(cellElement);
                    tableRange.collapse(true);
                });
            }
            if (tableMenus.insertMenus.length > 0) {
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "separator_1",
                    type: "separator",
                }).element);
                tableMenus.insertMenus.forEach((menuItem) => {
                    window.siyuan.menus.menu.append(new MenuItem(menuItem).element);
                });
            }
            if (tableMenus.removeMenus.length > 0) {
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "separator_2",
                    type: "separator",
                }).element);
                tableMenus.removeMenus.forEach((menuItem) => {
                    window.siyuan.menus.menu.append(new MenuItem(menuItem).element);
                });
            }
            window.siyuan.menus.menu.append(new MenuItem({
                id: "separator_3",
                type: "separator",
            }).element);
            window.siyuan.menus.menu.append(new MenuItem({
                id: "more",
                type: "submenu",
                icon: "iconMore",
                label: window.siyuan.languages.more,
                submenu: tableMenus.otherMenus.concat(tableMenus.other2Menus)
            }).element);
        }
    }
    /// #endif
    let pluginMenus: IMenu[] = [];
    if (protyle) {
        pluginMenus = emitOpenMenu({
            type: "open-menu-content",
            detail: {
                protyle,
                range,
                element: nodeElement,
            },
            separatorPosition: "top",
            appendToMenu: !isMobile(),
        });
    }
    /// #if MOBILE
    protyle.toolbar.showContent(protyle, range, nodeElement, pluginMenus);
    /// #endif
};

export const enterBack = (protyle: IProtyle, id: string, focusPosition?: { start: number, end: number }) => {
    if (protyle.lite) {
        return;
    }
    if (!protyle.block.showAll) {
        const parentDocumentID = getParentDocumentID({
            path: protyle.path,
            notebookID: protyle.notebookId,
            rootID: protyle.block.rootID,
            boxDocEnabled: window.siyuan.config.fileTree.boxDocEnabled,
        });
        if (parentDocumentID) {
            /// #if MOBILE
            openMobileFileById(protyle.app, parentDocumentID, [Constants.CB_GET_SCROLL]);
            /// #else
            openFileById({
                app: protyle.app,
                id: parentDocumentID,
                action: isPhablet() ? [Constants.CB_GET_SCROLL] : [Constants.CB_GET_FOCUS, Constants.CB_GET_SCROLL]
            });
            /// #endif
        }
    } else {
        zoomOut({protyle, id: protyle.block.parent2ID, focusId: id, focusPosition, suppressFocus: isPhablet()});
    }
};

export const zoomOut = (options: {
    protyle: IProtyle,
    id: string,
    focusId?: string,
    focusPosition?: { start: number, end: number },
    isPushBack?: boolean,
    callback?: () => void,
    reload?: boolean,
    suppressFocus?: boolean,
    dataDocType?: string
}) => {
    if (options.protyle.lite || options.protyle.options.backlinkData) {
        return;
    }
    // 浏览跳转不唤起输入法；带定位目标的编辑恢复和主动重载仍可恢复光标。
    const suppressFocus = options.suppressFocus ?? (isPhablet() && !options.focusId && !options.reload);
    if (options.id !== options.protyle.block.rootID) {
        options.protyle.breadcrumb?.element.parentElement.querySelector('[data-type="context"]')
            ?.classList.remove("block__icon--active");
    }
    if (typeof options.isPushBack === "undefined") {
        options.isPushBack = true;
    }
    if (typeof options.reload === "undefined") {
        options.reload = false;
    }
    const blockPanelElement = hasClosestByClassName(options.protyle.element, "block__popover", true);
    if (blockPanelElement) {
        const pingElement = blockPanelElement.querySelector('[data-type="pin"]');
        if (pingElement && blockPanelElement.getAttribute("data-pin") !== "true") {
            pingElement.setAttribute("aria-label", window.siyuan.languages.unpin);
            pingElement.querySelector("use").setAttribute("xlink:href", "#iconUnpin");
            blockPanelElement.setAttribute("data-pin", "true");
        }
    }
    const breadcrumbHLElement = options.protyle.breadcrumb?.element.querySelector(".protyle-breadcrumb__item--active");
    if (!options.reload && breadcrumbHLElement && breadcrumbHLElement.getAttribute("data-node-id") === options.id &&
        (options.id !== options.protyle.block.rootID || !options.protyle.block.showAll)) {
        if (options.id === options.protyle.block.rootID) {
            return;
        }
        const focusElement = options.protyle.wysiwyg.element.querySelector(`[data-node-id="${options.focusId || options.id}"]`);
        if (focusElement) {
            if (!suppressFocus) {
                focusBlock(focusElement, undefined, true, true);
            }
            focusElement.scrollIntoView();
            return;
        }
    }
    if (window.siyuan.mobile?.editor) {
        window.siyuan.storage[Constants.LOCAL_DOCINFO] = {
            id: isEncryptedBox(options.protyle.notebookId) ? "" : options.id,
        };
        setStorageVal(Constants.LOCAL_DOCINFO, window.siyuan.storage[Constants.LOCAL_DOCINFO]);
        if (options.isPushBack) {
            pushBack();
        }
    }
    const getDocParam: FileTreeGetDocRequestInput = {
        id: options.id,
        size: options.id === options.protyle.block.rootID ? window.siyuan.config.editor.dynamicLoadBlocks : Constants.SIZE_GET_MAX,
    };
    if (isEncryptedBox(options.protyle.notebookId)) {
        getDocParam.notebook = options.protyle.notebookId;
    }
    fetchPost("/api/filetree/getDoc", getDocParam, async (getResponse) => {
        // 退出聚焦时先确定可见的折叠祖先，使滚动和延迟恢复光标使用同一目标。
        if (options.focusId && options.id === options.protyle.block.rootID) {
            const unfoldResponse = await fetchSyncPost("/api/block/getUnfoldedParentID", {id: options.focusId});
            if (unfoldResponse.code === 0 && unfoldResponse.data.parentID &&
                unfoldResponse.data.parentID !== options.focusId) {
                options.focusId = unfoldResponse.data.parentID;
                options.focusPosition = undefined;
            }
        }
        const action: TProtyleAction[] = [Constants.CB_GET_HTML];
        if (!options.isPushBack) {
            action.push(Constants.CB_GET_UNUNDO);
        }
        if (options.id !== options.protyle.block.rootID) {
            action.push(Constants.CB_GET_ALL);
        }
        const focusAfterZoom = shouldFocusAfterZoom({
            focusId: options.focusId,
            id: options.id,
            rootID: options.protyle.block.rootID,
            isPushBack: options.isPushBack,
        });
        if (focusAfterZoom) {
            action.push(Constants.CB_GET_FOCUS);
        }
        onGet({
            data: getResponse,
            protyle: options.protyle,
            action,
            scrollAttr: getZoomFocusScrollAttr(options.id, options.focusId, options.focusPosition),
            scrollPosition: options.focusId ? "start" : undefined,
            afterCB: () => {
                /// #if MOBILE
                if (window.siyuan.mobile?.editor?.protyle === options.protyle) {
                    window.siyuan.mobile.docks.backlink?.update();
                }
                /// #endif
                options.callback?.();
            },
            dataDocType: options.dataDocType,
            focusAfterZoom,
            suppressFocus,
        });
        // https://github.com/siyuan-note/siyuan/issues/4874
        if (options.focusId) {
            let focusElement = options.protyle.wysiwyg.element.querySelector(`[data-node-id="${options.focusId}"]`);
            if (!focusElement) {
                const unfoldResponse = await fetchSyncPost("/api/block/getUnfoldedParentID", {id: options.focusId});
                if (unfoldResponse.code === 0) {
                    options.focusId = unfoldResponse.data.parentID;
                    focusElement = options.protyle.wysiwyg.element.querySelector(`[data-node-id="${unfoldResponse.data.parentID}"]`);
                }
            }
            if (focusElement) {
                // 退出聚焦后块在折叠中 https://github.com/siyuan-note/siyuan/issues/10746
                let showElement = focusElement;
                while (showElement.getBoundingClientRect().height === 0) {
                    showElement = showElement.parentElement;
                }
                if (showElement.classList.contains("protyle-wysiwyg")) {
                    // 闪卡退出聚焦元素被隐藏 https://github.com/siyuan-note/siyuan/issues/10058#issuecomment-2029524211
                    showElement = focusElement.previousElementSibling || focusElement.nextElementSibling;
                } else {
                    showElement = getFirstBlock(showElement);
                }
                if (suppressFocus) {
                    scrollCenter(options.protyle, showElement, "start");
                } else if (showElement === focusElement && options.focusPosition) {
                    focusByOffset(showElement, options.focusPosition.start, options.focusPosition.end);
                } else {
                    focusBlock(showElement, undefined, true, true);
                }
            } else if (!options.focusId) {
                const getDocParam: FileTreeGetDocRequestInput = {
                    id: options.protyle.block.rootID,
                    size: window.siyuan.config.editor.dynamicLoadBlocks,
                };
                if (isEncryptedBox(options.protyle.notebookId)) {
                    getDocParam.notebook = options.protyle.notebookId;
                }
                fetchPost("/api/filetree/getDoc", getDocParam, getFocusResponse => {
                    onGet({
                        data: getFocusResponse,
                        protyle: options.protyle,
                        action: options.isPushBack ? [Constants.CB_GET_FOCUS] : [Constants.CB_GET_FOCUS, Constants.CB_GET_UNUNDO],
                        dataDocType: options.dataDocType,
                        focusAfterZoom: true,
                        suppressFocus,
                    });
                });
                return;
            } else if (options.id === options.protyle.block.rootID) { // 聚焦返回后，该块是动态加载的，但是没加载出来
                const getDocParam: FileTreeGetDocRequestInput = {
                    id: options.focusId,
                    mode: 3,
                    size: window.siyuan.config.editor.dynamicLoadBlocks,
                };
                if (isEncryptedBox(options.protyle.notebookId)) {
                    getDocParam.notebook = options.protyle.notebookId;
                }
                fetchPost("/api/filetree/getDoc", getDocParam, getFocusResponse => {
                    onGet({
                        data: getFocusResponse,
                        protyle: options.protyle,
                        action: options.isPushBack ? [Constants.CB_GET_FOCUS] : [Constants.CB_GET_FOCUS, Constants.CB_GET_UNUNDO],
                        scrollAttr: {
                            rootId: options.id,
                            focusId: options.focusId
                        },
                        dataDocType: options.dataDocType,
                        focusAfterZoom: true,
                        suppressFocus,
                    });
                });
                return;
            }
        } else if (options.id !== options.protyle.block.rootID &&
            !window.siyuan.config.editor.backlinkShowBottom) {
            options.protyle.wysiwyg.element.classList.add("protyle-wysiwyg--animate");
            setTimeout(() => {
                options.protyle.wysiwyg.element.classList.remove("protyle-wysiwyg--animate");
            }, 365);
        }
        /// #if !MOBILE
        if (options.protyle.model) {
            const allModels = getAllModels();
            allModels.outline.forEach(item => {
                if (item.blockId === options.protyle.block.rootID) {
                    item.setCurrent(options.protyle.wysiwyg.element.querySelector(`[data-node-id="${options.focusId || options.id}"]`));
                }
            });
            updateBacklinkGraph(allModels, options.protyle);
        }
        /// #endif
    });
};

export const imgMenu = (protyle: IProtyle, range: Range, assetElement: HTMLElement, position: {
    clientX: number,
    clientY: number
}) => {
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_IMG);
    const nodeElement = hasClosestBlock(assetElement);
    if (!nodeElement) {
        return;
    }
    hideElements(["util", "toolbar", "hint"], protyle);
    const id = nodeElement.getAttribute("data-node-id");
    const imgElement = assetElement.querySelector("img");
    const titleElement = assetElement.querySelector(".protyle-action__title span") as HTMLElement;
    const html = nodeElement.outerHTML;
    const src = imgElement.getAttribute("src") || "";
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "imageUrlAndTitleAndTooltipText",
            iconHTML: "",
            type: "readonly",
            label: `<div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.imageURL}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea spellcheck="false" style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" rows="1" class="b3-text-field"></textarea><div class="fn__hr"></div><div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.title}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" rows="1" class="b3-text-field"></textarea><div class="fn__hr"></div><div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.tooltipText}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" rows="1" class="b3-text-field"></textarea>`,
            bind(element) {
                element.style.maxWidth = "none";
                const textElements = element.querySelectorAll("textarea");
                textElements[0].value = src;
                textElements[0].addEventListener("input", (event: InputEvent) => {
                    const value = (event.target as HTMLInputElement).value.replace(/\n|\r\n|\r|\u2028|\u2029/g, "").trim();
                    imgElement.setAttribute("src", value);
                    imgElement.setAttribute("data-src", value);
                    const imgNetElement = assetElement.querySelector(".img__net");
                    if (value.startsWith("assets/") || value.startsWith("data:image/")) {
                        if (imgNetElement) {
                            imgNetElement.remove();
                        }
                    } else if (window.siyuan.config.editor.displayNetImgMark && !imgNetElement) {
                        assetElement.querySelector(".protyle-action__drag").insertAdjacentHTML("afterend", '<span class="img__net"><svg><use xlink:href="#iconGlobe"></use></svg></span>');
                    }
                });
                textElements[1].value = getImageTitle(imgElement);
                textElements[1].addEventListener("input", (event) => {
                    const value = (event.target as HTMLInputElement).value;
                    setImageTitle(imgElement, value);
                    titleElement.innerText = value;
                    mathRender(titleElement);
                });
                textElements[2].value = imgElement.getAttribute("alt") || "";
                element.addEventListener("click", (event) => {
                    let target = event.target as HTMLElement;
                    while (target) {
                        if (target.dataset.action === "copy") {
                            writeText((target.parentElement.nextElementSibling as HTMLTextAreaElement).value);
                            showMessage(window.siyuan.languages.copied);
                            break;
                        }
                        target = target.parentElement;
                    }
                });
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({id: "separator_1", type: "separator"}).element);
    }
    window.siyuan.menus.menu.append(new MenuItem({
        id: "copy",
        label: window.siyuan.languages.copy,
        accelerator: "⌘C",
        icon: "iconCopy",
        click() {
            let content = protyle.lute.BlockDOM2StdMd(assetElement.outerHTML);
            // The file name encoding is abnormal after copying the image and pasting it https://github.com/siyuan-note/siyuan/issues/11246
            content = content.replace(/%20/g, " ");
            writeText(content);
            showMessage(window.siyuan.languages.copied);
        }
    }).element);
    if (protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "copyImageURL",
            label: window.siyuan.languages.copy + " " + window.siyuan.languages.imageURL,
            icon: "iconLink",
            click() {
                writeText(imgElement.getAttribute("src"));
            }
        }).element);
    }
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "cut",
            icon: "iconCut",
            accelerator: "⌘X",
            label: window.siyuan.languages.cut,
            click() {
                let content = protyle.lute.BlockDOM2StdMd(assetElement.outerHTML);
                // The file name encoding is abnormal after copying the image and pasting it https://github.com/siyuan-note/siyuan/issues/11246
                content = content.replace(/%20/g, " ");
                writeText(content);
                (assetElement as HTMLElement).outerHTML = "<wbr>";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, html);
                focusByWbr(protyle.wysiwyg.element, range);
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "delete",
            icon: "iconTrashcan",
            accelerator: "⌫",
            label: window.siyuan.languages.delete,
            click: function () {
                (assetElement as HTMLElement).outerHTML = "<wbr>";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, html);
                focusByWbr(protyle.wysiwyg.element, range);
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
        const imagePath = imgElement.getAttribute("data-src");
        if (imagePath.startsWith("assets/")) {
            window.siyuan.menus.menu.append(new MenuItem({
                id: "rename",
                label: window.siyuan.languages.rename,
                icon: "iconEdit",
                click() {
                    renameAsset(imagePath);
                }
            }).element);
        }
        window.siyuan.menus.menu.append(new MenuItem(createImageOCRMenu(imgElement, protyle.notebookId)).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "alignCenter",
            icon: "iconAlignCenter",
            label: window.siyuan.languages.alignCenter,
            accelerator: window.siyuan.config.keymap.editor.general.alignCenter.custom,
            click() {
                alignImgCenter(protyle, nodeElement, [assetElement], id, html);
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "alignLeft",
            icon: "iconAlignLeft",
            label: window.siyuan.languages.alignLeft,
            accelerator: window.siyuan.config.keymap.editor.general.alignLeft.custom,
            click() {
                alignImgLeft(protyle, nodeElement, [assetElement], id, html);
            }
        }).element);
        let rangeElement: HTMLInputElement;
        window.siyuan.menus.menu.append(new MenuItem({
            id: "width",
            icon: "iconWidth",
            label: window.siyuan.languages.width,
            submenu: [{
                id: "widthInput",
                iconHTML: "",
                type: "readonly",
                label: `<div class="fn__flex"><input class="b3-text-field fn__flex-1" style="margin: 4px 8px 4px 0" value="${imgElement.parentElement.style.width.endsWith("px") ? parseInt(imgElement.parentElement.style.width) : ""}" type="number" placeholder="${window.siyuan.languages.width}"><span class="fn__flex-center">px</span></div>`,
                bind(element) {
                    const inputElement = element.querySelector("input");
                    let edited = false;
                    inputElement.addEventListener("input", () => {
                        edited = true;
                        rangeElement.value = "0";
                        rangeElement.parentElement.setAttribute("aria-label", inputElement.value ? (inputElement.value + "px") : window.siyuan.languages.default);
                        setImageSize(imgElement, inputElement.value ? inputElement.value + "px" : "", "");
                    });
                    inputElement.addEventListener("blur", () => {
                        if (!edited) {
                            return;
                        }
                        nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                        updateTransaction(protyle, nodeElement, html);
                        window.siyuan.menus.menu.remove();
                        focusBlock(nodeElement);
                    });
                }
            },
                genImageWidthMenu("25%", imgElement, protyle, id, nodeElement, html),
                genImageWidthMenu("33%", imgElement, protyle, id, nodeElement, html),
                genImageWidthMenu("50%", imgElement, protyle, id, nodeElement, html),
                genImageWidthMenu("67%", imgElement, protyle, id, nodeElement, html),
                genImageWidthMenu("75%", imgElement, protyle, id, nodeElement, html),
                genImageWidthMenu("100%", imgElement, protyle, id, nodeElement, html), {
                    id: "separator_1",
                    type: "separator",
                }, {
                    id: "widthDrag",
                    iconHTML: "",
                    type: "readonly",
                    label: `<div style="margin: 4px 0;" aria-label="${imgElement.parentElement.style.width ? imgElement.parentElement.style.width.replace("vw", "%").replace("calc(", "").replace(" - 8px)", "") : window.siyuan.languages.default}" class="b3-tooltips b3-tooltips__n"><input style="box-sizing: border-box" value="${(imgElement.parentElement.style.width.indexOf("%") > -1 || imgElement.parentElement.style.width.endsWith("vw")) ? parseInt(imgElement.parentElement.style.width.replace("calc(", "")) : 0}" class="b3-slider fn__block" max="100" min="1" step="1" type="range"></div>`,
                    bind(element) {
                        rangeElement = element.querySelector("input");
                        rangeElement.addEventListener("input", () => {
                            setImageSize(imgElement, `calc(${rangeElement.value}% - 8px)`, "");
                            rangeElement.parentElement.setAttribute("aria-label", `${rangeElement.value}%`);
                        });
                        rangeElement.addEventListener("change", () => {
                            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                            updateTransaction(protyle, nodeElement, html);
                            window.siyuan.menus.menu.remove();
                            focusBlock(nodeElement);
                        });
                    }
                }, {
                    id: "separator_2",
                    type: "separator",
                },
                genImageWidthMenu(window.siyuan.languages.default, imgElement, protyle, id, nodeElement, html),
            ]
        }).element);
        let rangeHeightElement: HTMLInputElement;
        window.siyuan.menus.menu.append(new MenuItem({
            id: "height",
            icon: "iconHeight",
            label: window.siyuan.languages.height,
            submenu: [{
                id: "heightInput",
                iconHTML: "",
                type: "readonly",
                label: `<div class="fn__flex"><input class="b3-text-field fn__flex-1" value="${imgElement.style.height.endsWith("px") ? parseInt(imgElement.style.height) : ""}" type="number" style="margin: 4px 8px 4px 0" placeholder="${window.siyuan.languages.height}"><span class="fn__flex-center">px</span></div>`,
                bind(element) {
                    const inputElement = element.querySelector("input");
                    let edited = false;
                    inputElement.addEventListener("input", () => {
                        edited = true;
                        rangeHeightElement.value = "0";
                        rangeHeightElement.parentElement.setAttribute("aria-label", inputElement.value ? (inputElement.value + "px") : window.siyuan.languages.default);
                        setImageSize(imgElement, "", inputElement.value ? inputElement.value + "px" : "");
                    });
                    inputElement.addEventListener("blur", () => {
                        if (!edited) {
                            return;
                        }
                        nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                        updateTransaction(protyle, nodeElement, html);
                        window.siyuan.menus.menu.remove();
                        focusBlock(nodeElement);
                    });
                }
            },
                genImageHeightMenu("25%", imgElement, protyle, id, nodeElement, html),
                genImageHeightMenu("33%", imgElement, protyle, id, nodeElement, html),
                genImageHeightMenu("50%", imgElement, protyle, id, nodeElement, html),
                genImageHeightMenu("67%", imgElement, protyle, id, nodeElement, html),
                genImageHeightMenu("75%", imgElement, protyle, id, nodeElement, html),
                genImageHeightMenu("100%", imgElement, protyle, id, nodeElement, html), {
                    id: "separator_1",
                    type: "separator",
                }, {
                    id: "heightDrag",
                    iconHTML: "",
                    type: "readonly",
                    label: `<div style="margin: 4px 0;" aria-label="${imgElement.style.height ? imgElement.style.height.replace("vh", "%") : window.siyuan.languages.default}" class="b3-tooltips b3-tooltips__n"><input style="box-sizing: border-box" value="${imgElement.style.height.endsWith("vh") ? parseInt(imgElement.style.height) : 0}" class="b3-slider fn__block" max="100" min="1" step="1" type="range"></div>`,
                    bind(element) {
                        rangeHeightElement = element.querySelector("input");
                        rangeHeightElement.addEventListener("input", () => {
                            setImageSize(imgElement, "", rangeHeightElement.value + "vh");
                            rangeHeightElement.parentElement.setAttribute("aria-label", `${rangeHeightElement.value}%`);
                        });
                        rangeHeightElement.addEventListener("change", () => {
                            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                            updateTransaction(protyle, nodeElement, html);
                            window.siyuan.menus.menu.remove();
                            focusBlock(nodeElement);
                        });
                    }
                }, {
                    id: "separator_2",
                    type: "separator",
                },
                genImageHeightMenu(window.siyuan.languages.default, imgElement, protyle, id, nodeElement, html),
            ]
        }).element);
    }
    const imgSrc = imgElement.getAttribute("src");
    if (imgSrc) {
        window.siyuan.menus.menu.append(new MenuItem({id: "separator_3", type: "separator"}).element);
        openMenu(protyle.app, imgSrc, false, false);
    }
    const dataSrc = imgElement.getAttribute("data-src");
    if (dataSrc && dataSrc.startsWith("assets/")) {
        getMediaAssetExportItems(dataSrc).forEach(item => window.siyuan.menus.menu.append(new MenuItem(item).element));
        window.siyuan.menus.menu.append(new MenuItem(writeAssetToClipboard(dataSrc)).element);
    }
    if (!protyle.disabled && canCreateFlashcardFromImage(imgElement)) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "flashcardImageOcclusion",
            icon: "iconRiffCard",
            label: window.siyuan.languages.flashcardImageOcclusion,
            click: () => createFlashcardFromImage(imgElement),
        }).element);
    }
    window.siyuan.menus.menu.append(new MenuItem({
        id: "copyAsPNG",
        label: window.siyuan.languages.copyAsPNG,
        accelerator: window.siyuan.config.keymap.editor.general.copyBlockRef.custom,
        icon: "iconImage",
        click() {
            copyPNGByLink(imgElement.getAttribute("src"));
        }
    }).element);
    if (protyle) {
        emitOpenMenu({
            type: "open-menu-image",
            detail: {
                protyle,
                element: assetElement,
            },
            separatorPosition: "top",
        });
    }
    /// #if MOBILE
    window.siyuan.menus.menu.fullscreen();
    /// #else
    window.siyuan.menus.menu.popup({x: position.clientX, y: position.clientY});
    /// #endif
    const popoverElement = hasTopClosestByClassName(protyle.element, "block__popover", true);
    window.siyuan.menus.menu.element.setAttribute("data-from", popoverElement ? popoverElement.dataset.level + "popover" : "app");
    if (!protyle.disabled) {
        const textElements = window.siyuan.menus.menu.element.querySelectorAll("textarea");
        const initialValues = [textElements[0].value, textElements[1].value, textElements[2].value];
        if (textElements[0].value) {
            textElements[1].select();
        } else {
            textElements[0].select();
        }
        window.siyuan.menus.menu.removeCB = async () => {
            if (initialValues.every((value, index) => value === textElements[index].value)) {
                return;
            }
            const newSrc = textElements[0].value;
            if (src !== newSrc && newSrc.startsWith("data:image/")) {
                let base64Src: Array<string | undefined>;
                try {
                    base64Src = await base64ToURL([newSrc], protyle, {
                        source: "programmatic",
                        target: "editor",
                    });
                } catch (error) {
                    if (showBase64ImageSizeLimit(error)) {
                        return;
                    }
                    throw error;
                }
                if (base64Src[0]) {
                    imgElement.setAttribute("src", base64Src[0]);
                    imgElement.setAttribute("data-src", base64Src[0]);
                    assetElement.querySelector(".img__net")?.remove();
                }
            }

            imgElement.setAttribute("alt", textElements[2].value.replace(/\n|\r\n|\r|\u2028|\u2029/g, ""));
            renderImageDisplay(assetElement);
            renderImageActions(assetElement);
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            updateTransaction(protyle, nodeElement, html);
        };
    }
};

export const linkMenu = (protyle: IProtyle, linkElement: HTMLElement, focusText = false) => {
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_A);
    const nodeElement = hasClosestBlock(linkElement);
    if (!nodeElement) {
        return;
    }
    hideTooltip();
    hideElements(["util", "toolbar", "hint"], protyle);
    let html = nodeElement.outerHTML;
    const linkAddress = linkElement.getAttribute("data-href") || "";
    let inputElements: NodeListOf<HTMLTextAreaElement>;
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "linkAndAnchorAndTitle",
            iconHTML: "",
            type: "readonly",
            label: `<div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.link}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea spellcheck="false" rows="1"
style="margin:4px 0;width: ${isMobile() ? "100%" : "360px"}" class="b3-text-field"></textarea><div class="fn__hr"></div><div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.anchor}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea style="width: ${isMobile() ? "100%" : "360px"};margin: 4px 0;" rows="1" class="b3-text-field"></textarea><div class="fn__hr"></div><div class="fn__flex">
    <span class="fn__flex-center">${window.siyuan.languages.title}</span>
    <span class="fn__space"></span>
    <span data-action="copy" class="block__icon block__icon--show b3-tooltips b3-tooltips__e fn__flex-center" aria-label="${window.siyuan.languages.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </span>
</div><textarea style="width: ${isMobile() ? "100%" : "360px"};margin: 4px 0;" rows="1" class="b3-text-field"></textarea>`,
            bind(element) {
                element.style.maxWidth = "none";
                inputElements = element.querySelectorAll("textarea");
                inputElements[0].value = Lute.UnEscapeHTMLStr(linkAddress) || "";
                inputElements[0].addEventListener("keydown", (event) => {
                    if ((event.key === "Enter" || event.key === "Escape") && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        window.siyuan.menus.menu.remove();
                    } else if (event.key === "Tab" && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        inputElements[1].focus();
                    } else if (electronUndo(event)) {
                        return;
                    }
                });

                // https://github.com/siyuan-note/siyuan/issues/6798
                let anchor = linkElement.textContent.replace(Constants.ZWSP, "");
                if (!anchor && linkAddress) {
                    anchor = decodeURIComponent(linkAddress.replace("https://", "").replace("http://", ""));
                    if (anchor.length > Constants.SIZE_LINK_TEXT_MAX) {
                        anchor = anchor.substring(0, Constants.SIZE_LINK_TEXT_MAX) + "...";
                    }
                    linkElement.innerHTML = escapeHtmlTextAndAttr(anchor);
                }
                inputElements[1].value = anchor;
                inputElements[1].addEventListener("compositionend", () => {
                    linkElement.innerHTML = escapeHtmlTextAndAttr(inputElements[1].value.replace(/\n|\r\n|\r|\u2028|\u2029/g, "").trim() || "*");
                });
                inputElements[1].addEventListener("input", (event: KeyboardEvent) => {
                    if (!event.isComposing) {
                        // https://github.com/siyuan-note/siyuan/issues/4511
                        linkElement.innerHTML = escapeHtmlTextAndAttr(inputElements[1].value.replace(/\n|\r\n|\r|\u2028|\u2029/g, "").trim()) || "*";
                    }
                });
                inputElements[1].addEventListener("keydown", (event) => {
                    if ((event.key === "Enter" || event.key === "Escape") && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        window.siyuan.menus.menu.remove();
                    } else if (event.key === "Tab" && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (event.shiftKey) {
                            inputElements[0].focus();
                        } else {
                            inputElements[2].focus();
                        }
                    } else if (electronUndo(event)) {
                        return;
                    }
                });

                inputElements[2].value = Lute.UnEscapeHTMLStr(linkElement.getAttribute("data-title") || "");
                inputElements[2].addEventListener("keydown", (event) => {
                    if ((event.key === "Enter" || event.key === "Escape") && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        window.siyuan.menus.menu.remove();
                    } else if (event.key === "Tab" && event.shiftKey && !event.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        inputElements[1].focus();
                    } else if (electronUndo(event)) {
                        return;
                    }
                });

                element.addEventListener("click", (event) => {
                    let target = event.target as HTMLElement;
                    while (target) {
                        if (target.dataset.action === "copy") {
                            writeText((target.parentElement.nextElementSibling as HTMLTextAreaElement).value);
                            showMessage(window.siyuan.languages.copied);
                            break;
                        }
                        target = target.parentElement;
                    }
                });
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({id: "separator_1", type: "separator"}).element);
    }
    window.siyuan.menus.menu.append(new MenuItem({
        id: "copy",
        label: window.siyuan.languages.copy,
        icon: "iconCopy",
        click() {
            const range = document.createRange();
            range.selectNode(linkElement);
            focusByRange(range);
            document.execCommand("copy");
        }
    }).element);
    if (protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "copyAHref",
            label: window.siyuan.languages.copyAHref,
            icon: "iconLink",
            click() {
                writeText(linkAddress);
            }
        }).element);
    }
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "cut",
            icon: "iconCut",
            label: window.siyuan.languages.cut,
            click() {
                const range = document.createRange();
                range.selectNode(linkElement);
                focusByRange(range);
                document.execCommand("cut");
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "remove",
            icon: "iconTrashcan",
            label: window.siyuan.languages.remove,
            click() {
                linkElement.insertAdjacentHTML("afterend", "<wbr>");
                linkElement.remove();
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, html);
                focusByWbr(nodeElement, protyle.toolbar.range);
                html = nodeElement.outerHTML;
            }
        }).element);
        if (linkAddress?.startsWith("assets/")) {
            window.siyuan.menus.menu.append(new MenuItem({
                id: "rename",
                label: window.siyuan.languages.rename,
                icon: "iconEdit",
                click() {
                    renameAsset(linkAddress);
                }
            }).element);
        }
        if (linkAddress && isLocalHTMLAssetPath(linkAddress)) {
            window.siyuan.menus.menu.append(new MenuItem({
                id: "embedHTMLFileBelow",
                label: window.siyuan.languages.embedHTMLFileBelow,
                icon: "iconHTML5",
                click() {
                    window.siyuan.menus.menu.remove();
                    const range = document.createRange();
                    range.selectNodeContents(linkElement);
                    range.collapse(false);
                    protyle.toolbar.range = range;
                    insertHTML(genAssetHTML("", linkAddress, "", linkAddress, true),
                        protyle, true, true, false, "after");
                }
            }).element);
        }
        if (getBlockLinkID(linkAddress)) {
            window.siyuan.menus.menu.append(new MenuItem({
                id: "turnIntoRef",
                label: `${window.siyuan.languages.turnInto} <b>${window.siyuan.languages.ref}</b>`,
                icon: "iconTurnInto",
                click() {
                    const target = getBlockLinkID(inputElements[0].value);
                    if (!target) {
                        return;
                    }
                    linkElement.setAttribute("data-subtype", "s");
                    const types = linkElement.getAttribute("data-type").split(" ");
                    types.push("block-ref");
                    types.splice(types.indexOf("a"), 1);
                    linkElement.setAttribute("data-type", types.join(" "));
                    linkElement.setAttribute("data-id", target);
                    inputElements[0].value = "";
                    inputElements[2].value = "";
                    linkElement.removeAttribute("data-href");
                    linkElement.removeAttribute("data-title");
                    nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                    updateTransaction(protyle, nodeElement, html);
                    protyle.toolbar.range.selectNode(linkElement);
                    protyle.toolbar.range.collapse(false);
                    focusByRange(protyle.toolbar.range);
                    html = nodeElement.outerHTML;
                }
            }).element);
        }
        window.siyuan.menus.menu.append(new MenuItem({
            id: "turnIntoText",
            label: `${window.siyuan.languages.turnInto} <b>${window.siyuan.languages.text}</b>`,
            icon: "iconTurnInto",
            click() {
                inputElements[0].value = "";
                inputElements[2].value = "";
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                removeInlineType(linkElement, "a", protyle.toolbar.range);
                updateTransaction(protyle, nodeElement, html);
                html = nodeElement.outerHTML;
            }
        }).element);
    }

    if (linkAddress) {
        window.siyuan.menus.menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
        openMenu(protyle.app, linkAddress, false, true);
        if (linkAddress?.startsWith("assets/")) {
            getAssetExportItems(linkAddress).forEach(item => window.siyuan.menus.menu.append(new MenuItem(item).element));
            window.siyuan.menus.menu.append(new MenuItem(writeAssetToClipboard(linkAddress)).element);
        }
    }

    if (!protyle.disabled) {
        emitOpenMenu({
            type: "open-menu-link",
            detail: {
                protyle,
                element: linkElement,
            },
            separatorPosition: "top",
        });
    }
    /// #if MOBILE
    window.siyuan.menus.menu.fullscreen();
    /// #else
    const rect = linkElement.getBoundingClientRect();
    window.siyuan.menus.menu.popup({
        x: rect.left,
        y: rect.top + 26,
        h: 26
    });
    /// #endif

    const popoverElement = hasTopClosestByClassName(protyle.element, "block__popover", true);
    window.siyuan.menus.menu.element.setAttribute("data-from", popoverElement ? popoverElement.dataset.level + "popover" : "app");
    if (protyle.disabled) {
        return;
    }
    if (focusText || protyle.lute.GetLinkDest(linkAddress) || linkAddress?.startsWith("assets/")) {
        inputElements[1].select();
    } else {
        inputElements[0].select();
    }
    window.siyuan.menus.menu.removeCB = () => {
        if (inputElements[2].value) {
            linkElement.setAttribute("data-title", inputElements[2].value.replace(/\n|\r\n|\r|\u2028|\u2029/g, ""));
        } else {
            linkElement.removeAttribute("data-title");
        }
        if (linkElement.getAttribute("data-type").indexOf("a") > -1) {
            linkElement.setAttribute("data-href", inputElements[0].value.replace(/\n|\r\n|\r|\u2028|\u2029/g, ""));
        } else {
            linkElement.removeAttribute("data-href");
        }
        if (!inputElements[1].value && (inputElements[0].value || inputElements[2].value)) {
            linkElement.textContent = "*";
        }
        const currentRange = getSelection().rangeCount === 0 ? undefined : getSelection().getRangeAt(0);
        if (currentRange && !protyle.element.contains(currentRange.startContainer)) {
            protyle.toolbar.range.selectNodeContents(linkElement);
            protyle.toolbar.range.collapse(false);
            focusByRange(protyle.toolbar.range);
        }
        if (!inputElements[1].value && !inputElements[0].value && !inputElements[2].value) {
            linkElement.remove();
        }
        if (html !== nodeElement.outerHTML) {
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            updateTransaction(protyle, nodeElement, html);
        }
    };
};

const appendTagActions = (protyle: IProtyle, tagElement: HTMLElement) => {
    const menu = window.siyuan.menus.menu;
    appendTagNavigation(protyle.app, getSemanticInlineVisibleText(tagElement));
    if (protyle.disabled) return;

    const pending = tagElement.matches('[data-type~="pre-block-ref"]');
    const reference = pending || tagElement.matches('[data-type~="block-ref"]');
    const edit = (change: (block: HTMLElement) => void) => {
        if (protyle.disabled || !protyle.wysiwyg.element.contains(tagElement) || !tagElement.matches('[data-type~="tag"]')) return;
        const block = hasClosestBlock(tagElement);
        if (!block) return;
        const oldHTML = block.outerHTML;
        change(block);
        block.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
        updateTransaction(protyle, block, oldHTML);
    };
    if (reference) {
        menu.append(new MenuItem({
            id: pending ? "preBlockRef" : "ref",
            icon: "iconLink",
            label: pending ? window.siyuan.languages.preBlockRef : window.siyuan.languages.ref,
            click() {
                if (pending) {
                    openPreBlockRef(protyle, tagElement);
                } else {
                    refMenu(protyle, tagElement);
                }
            },
        }).element);
    }
    menu.append(new MenuItem({
        id: "rename",
        label: window.siyuan.languages.rename,
        icon: "iconEdit",
        click() {
            const tagName = getSemanticInlineVisibleText(tagElement);
            menu.remove();
            renameTag(tagName);
        }
    }).element);
    menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
    if (reference) {
        menu.append(new MenuItem({
            id: "convertToRegularTag",
            icon: "iconTag",
            label: window.siyuan.languages.convertToRegularTag,
            click() {
                if (tagElement.matches('[data-type~="block-ref"], [data-type~="pre-block-ref"]')) {
                    edit(() => clearTagReference(tagElement));
                }
            },
        }).element);
    }
    menu.append(new MenuItem({
        id: "turnIntoText",
        label: `${window.siyuan.languages.turnInto} <b>${window.siyuan.languages.text}</b>`,
        icon: "iconTurnInto",
        click() {
            edit(() => {
                if (reference) clearTagReference(tagElement);
                removeInlineType(tagElement, "tag", protyle.toolbar.range);
            });
        }
    }).element);
    for (const action of ["copy", "cut"] as const) {
        menu.append(new MenuItem({
            id: action,
            label: window.siyuan.languages[action],
            icon: action === "copy" ? "iconCopy" : "iconCut",
            click() {
                const range = document.createRange();
                range.selectNode(tagElement);
                focusByRange(range);
                document.execCommand(action);
            }
        }).element);
    }
    menu.append(new MenuItem({
        id: "remove",
        icon: "iconTrashcan",
        label: window.siyuan.languages.remove,
        click() {
            edit(block => {
                const scrollTop = protyle.contentElement.scrollTop;
                removeSemanticInlineExternalBoundaries(tagElement);
                tagElement.insertAdjacentHTML("afterend", "<wbr>");
                tagElement.remove();
                focusByWbr(block, protyle.toolbar.range);
                protyle.contentElement.scrollTop = scrollTop;
            });
        }
    }).element);

    emitOpenMenu({
        type: "open-menu-tag",
        detail: {
            protyle,
            element: tagElement,
        },
        separatorPosition: "top",
    });
};

export const tagReferenceMenu = (protyle: IProtyle, target: HTMLElement, position: IPosition) => {
    toggleMenu({
        target,
        toggle: false,
        build: menu => {
            menu.element.setAttribute("data-name", Constants.MENU_INLINE_TAG);
            appendTagActions(protyle, target);
        },
        show: menu => menu.popup(position),
    });
};

export const tagMenu = (protyle: IProtyle, tagElement: HTMLElement) => {
    window.siyuan.menus.menu.remove();
    const nodeElement = hasClosestBlock(tagElement);
    if (!nodeElement) {
        return;
    }
    hideElements(["util", "toolbar", "hint"], protyle);
    let inputElement: HTMLInputElement;
    const oldHTML = nodeElement.outerHTML;
    window.siyuan.menus.menu.removeCB = () => {
        // 菜单动作可能替换或删除标签，此时关闭菜单只清理状态。
        if (!nodeElement.contains(tagElement) || !tagElement.matches('[data-type~="tag"]')) {
            return;
        }
        tagElement.textContent = Constants.WORD_JOINER + (inputElement.value || "");
        if (!inputElement.value) {
            removeSemanticInlineExternalBoundaries(tagElement);
            tagElement.insertAdjacentHTML("afterend", "<wbr>");
            tagElement.remove();
            focusByWbr(nodeElement, protyle.toolbar.range);
        } else {
            normalizeSemanticInlineElement(tagElement);
            protyle.toolbar.range.selectNodeContents(tagElement);
            protyle.toolbar.range.collapse(false);
            focusByRange(protyle.toolbar.range);
        }
        if (nodeElement.outerHTML !== oldHTML) {
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            updateTransaction(protyle, nodeElement, oldHTML);
        }
    };
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_TAG);
    window.siyuan.menus.menu.append(new MenuItem({
        id: "tag",
        iconHTML: "",
        type: "readonly",
        label: `<input ${Constants.ATTRIBUTE_MENU_KEYMAP}="true" class="b3-text-field fn__block" style="margin: 4px 0" placeholder="${window.siyuan.languages.tag}">
<div class="fn__none b3-list fn__flex-1 b3-list--background protyle-hint" style="position: fixed"></div>`,
        bind(element) {
            const listElement = element.querySelector(".b3-list") as HTMLElement;
            inputElement = element.querySelector("input");
            inputElement.value = getSemanticInlineVisibleText(tagElement);
            inputElement.addEventListener("compositionend", () => {
                genTagList(listElement, inputElement.value.trim());
                setPosition(listElement, inputElementRect.right + 8, inputElementRect[isMobile() ? "bottom" : "top"], inputElementRect.height);
            });
            inputElement.addEventListener("input", (event: KeyboardEvent) => {
                if (!event.isComposing) {
                    listElement.classList.remove("fn__none");
                    genTagList(listElement, inputElement.value.trim());
                    setPosition(listElement, inputElementRect.right + 8, inputElementRect[isMobile() ? "bottom" : "top"], inputElementRect.height);
                }
            });
            inputElement.addEventListener("keydown", (event) => {
                if (event.isComposing) {
                    return;
                }
                if (!listElement.classList.contains("fn__none")) {
                    upDownHint(listElement, event);
                    if (event.key === "Enter" || event.key === "Escape") {
                        listElement.classList.add("fn__none");
                    }
                    if (event.key === "Enter") {
                        const currentElement = listElement.querySelector(".b3-list-item--focus") as HTMLElement;
                        inputElement.value = currentElement.dataset.type === "new" ? currentElement.querySelector("mark").textContent.trim() : currentElement.textContent.trim();
                    }
                    event.stopPropagation();
                    return;
                }
                if (event.key === "Escape") {
                    window.siyuan.menus.menu.removeCB = null;
                }
            });
            listElement.addEventListener("click", (event) => {
                const target = event.target as HTMLElement;
                const listItemElement = hasClosestByClassName(target, "b3-list-item");
                if (!listItemElement) {
                    return;
                }
                inputElement.value = listItemElement.dataset.type === "new" ? listItemElement.querySelector("mark").textContent.trim() : listItemElement.textContent.trim();
                listElement.classList.add("fn__none");
            });
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({id: "separator_1", type: "separator"}).element);

    appendTagActions(protyle, tagElement);

    /// #if MOBILE
    window.siyuan.menus.menu.fullscreen();
    /// #else
    const rect = tagElement.getBoundingClientRect();
    window.siyuan.menus.menu.popup({
        x: rect.left,
        y: rect.top + 26,
        h: 26
    });
    /// #endif
    const popoverElement = hasTopClosestByClassName(protyle.element, "block__popover", true);
    window.siyuan.menus.menu.element.setAttribute("data-from", popoverElement ? popoverElement.dataset.level + "popover" : "app");
    inputElement.select();
    const inputElementRect = inputElement.getBoundingClientRect();
};

export const inlineMathMenu = (protyle: IProtyle, element: Element) => {
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_INLINE_MATH);
    const nodeElement = hasClosestBlock(element);
    if (!nodeElement) {
        return;
    }
    const html = nodeElement.outerHTML;
    window.siyuan.menus.menu.append(new MenuItem({
        id: "copy",
        label: window.siyuan.languages.copy,
        icon: "iconCopy",
        click() {
            const range = document.createRange();
            range.selectNode(element);
            focusByRange(range);
            document.execCommand("copy");
        }
    }).element);
    if (!protyle.disabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            id: "cut",
            icon: "iconCut",
            label: window.siyuan.languages.cut,
            click() {
                const range = document.createRange();
                range.selectNode(element);
                focusByRange(range);
                document.execCommand("cut");
            }
        }).element);
        window.siyuan.menus.menu.append(new MenuItem({
            id: "remove",
            icon: "iconTrashcan",
            label: window.siyuan.languages.remove,
            click() {
                element.insertAdjacentHTML("afterend", "<wbr>");
                element.remove();
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, html);
                focusByWbr(nodeElement, protyle.toolbar.range);
            }
        }).element);
    }
    const rect = element.getBoundingClientRect();
    window.siyuan.menus.menu.popup({
        x: rect.left,
        y: rect.top + 26,
        h: 26
    });
};

const setImageSize = (imgElement: HTMLElement, width: string, height: string) => {
    const container = imgElement.parentElement;
    img3115(container.parentElement);
    container.style.maxWidth = width || height ? "" : getUploadImgMaxWidth(window.siyuan.config.editor.uploadImgMaxWidthPercent);
    container.style.width = width;
    imgElement.style.height = height;
};

const genImageWidthMenu = (label: string, imgElement: HTMLElement, protyle: IProtyle, id: string, nodeElement: HTMLElement, html: string) => {
    return {
        id: label === window.siyuan.languages.default ? "default" : "width_" + label,
        iconHTML: "",
        label,
        click() {
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            setImageSize(imgElement, label === window.siyuan.languages.default ? "" : `calc(${label} - 8px)`, "");
            updateTransaction(protyle, nodeElement, html);
            focusBlock(nodeElement);
        }
    };
};

const genImageHeightMenu = (label: string, imgElement: HTMLElement, protyle: IProtyle, id: string, nodeElement: HTMLElement, html: string) => {
    return {
        id: label === window.siyuan.languages.default ? "default" : "width_" + label,
        iconHTML: "",
        label,
        click() {
            nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            setImageSize(imgElement, "", label === window.siyuan.languages.default ? "" : parseInt(label) + "vh");
            updateTransaction(protyle, nodeElement, html);
            focusBlock(nodeElement);
        }
    };
};

export const iframeMenu = (protyle: IProtyle, nodeElement: Element) => {
    if (getHostCapabilities().remoteKernel) {
        return [];
    }
    const iframeElement = nodeElement.querySelector("iframe");
    let html = nodeElement.outerHTML;
    const subMenus: IMenu[] = [{
        id: "asset",
        iconHTML: "",
        type: "readonly",
        label: `<textarea spellcheck="false" rows="1" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.link}" style="margin: 4px 0"></textarea>`,
        bind(element) {
            element.style.maxWidth = "none";
            const field = element.querySelector("textarea");
            field.value = iframeElement.getAttribute("src") || "";
            field.addEventListener("change", (event) => {
                const value = (event.target as HTMLTextAreaElement).value.replace(/\n|\r\n|\r|\u2028|\u2029/g, "").trim();
                const biliMatch = value.match(/(?:www\.|\/\/)bilibili\.com\/video\/(\w+)/);
                if (value.indexOf("bilibili.com") > -1 && (value.indexOf("bvid=") > -1 || (biliMatch && biliMatch[1]))) {
                    const params: IObject = {
                        bvid: getSearch("bvid", value) || (biliMatch && biliMatch[1]),
                        page: "1",
                        high_quality: "1",
                        as_wide: "1",
                        allowfullscreen: "true",
                        autoplay: "0"
                    };
                    // `//player.bilibili.com/player.html?aid=895154192&bvid=BV1NP4y1M72N&cid=562898119&page=1`
                    // `https://www.bilibili.com/video/BV1ys411472E?t=3.4&p=4`
                    new URL(value.startsWith("http") ? value : "https:" + value).search.split("&").forEach((item, index) => {
                        if (!item) {
                            return;
                        }
                        if (index === 0) {
                            item = item.substr(1);
                        }
                        const keyValue = item.split("=");
                        params[keyValue[0]] = keyValue[1];
                    });
                    let src = "https://player.bilibili.com/player.html?";
                    const keys = Object.keys(params);
                    keys.forEach((key, index) => {
                        src += `${key}=${params[key]}`;
                        if (index < keys.length - 1) {
                            src += "&";
                        }
                    });
                    iframeElement.setAttribute("src", src);
                    iframeElement.setAttribute("sandbox", "allow-top-navigation-by-user-activation allow-same-origin allow-forms allow-scripts allow-popups allow-storage-access-by-user-activation");
                    if (!iframeElement.style.height) {
                        iframeElement.style.height = "360px";
                    }
                    if (!iframeElement.style.width) {
                        iframeElement.style.width = "640px";
                    }
                } else {
                    const src = getHTMLAssetIFrameSrc(value);
                    iframeElement.setAttribute("src", src);
                    (event.target as HTMLTextAreaElement).value = src;
                }

                updateTransaction(protyle, nodeElement, html);
                html = nodeElement.outerHTML;
                event.stopPropagation();
            });
        }
    }];
    const iframeSrc = iframeElement.getAttribute("src");
    if (iframeSrc) {
        subMenus.push({
            id: "separator_openBy",
            type: "separator"
        });
        subMenus.push(...openMenu(protyle.app, iframeSrc, true, false) as IMenu[]);
        const shareItem = getAssetShareItem(iframeSrc);
        if (shareItem) {
            subMenus.push(shareItem);
        }
    }
    return subMenus;
};

export const videoMenu = (protyle: IProtyle, nodeElement: Element, type: string): IMenu[] => {
    const videoElement = nodeElement.querySelector(type === "NodeVideo" ? "video" : "audio");
    const src = videoElement.getAttribute("src");
    const getExportItems = type === "NodeVideo" ? getMediaAssetExportItems : getAssetExportItems;
    if (protyle.disabled) {
        return src?.startsWith("assets/") ? getExportItems(src) : [];
    }
    let html = nodeElement.outerHTML;
    const subMenus: IMenu[] = [{
        id: "asset",
        iconHTML: "",
        type: "readonly",
        label: `<textarea spellcheck="false" rows="1" style="margin: 4px 0" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.link}"></textarea>`,
        bind(element) {
            element.style.maxWidth = "none";
            const field = element.querySelector("textarea");
            field.value = src || "";
            field.addEventListener("change", (event) => {
                videoElement.setAttribute("src", (event.target as HTMLTextAreaElement).value.replace(/\n|\r\n|\r|\u2028|\u2029/g, "").trim());
                updateTransaction(protyle, nodeElement, html);
                html = nodeElement.outerHTML;
                event.stopPropagation();
            });
        }
    }];
    if (type === "NodeVideo") {
        subMenus.push({
            id: "loop",
            icon: "iconRefresh",
            label: window.siyuan.languages.videoLoop,
            checked: videoElement.hasAttribute("loop"),
            click() {
                videoElement.toggleAttribute("loop");
                updateTransaction(protyle, nodeElement, html);
                html = nodeElement.outerHTML;
            }
        });
    }
    if (src && src.startsWith("assets/")) {
        subMenus.push({
            id: "separator_rename",
            type: "separator"
        });
        subMenus.push({
            id: "rename",
            label: window.siyuan.languages.rename,
            icon: "iconEdit",
            click() {
                renameAsset(src);
            }
        });
    }
    if (src) {
        subMenus.push({
            id: "openBy",
            label: window.siyuan.languages.openBy,
            icon: "iconOpen",
            submenu: openMenu(protyle.app, src, true, false) as IMenu[]
        });
    }
    if (src && src.startsWith("assets/")) {
        subMenus.push(...getExportItems(src));
        subMenus.push(writeAssetToClipboard(src));
    }
    return subMenus;
};

export const tableMenu = (protyle: IProtyle, nodeElement: Element, cellElement: HTMLTableCellElement, range: Range,
                          alignWholeTable = false) => {
    const otherMenus: IMenu[] = [];
    const colIndex = getColIndex(cellElement);
    const tableElement = nodeElement.querySelector("table");
    const fitWidth = nodeElement.getAttribute(Constants.CUSTOM_SY_TABLE_FIT_WIDTH) === "true";
    if (cellElement.rowSpan > 1 || cellElement.colSpan > 1) {
        otherMenus.push({
            id: "cancelMerged",
            icon: "iconTableCellsSplit",
            label: window.siyuan.languages.cancelMerged,
            click: () => {
                if (protyle.wysiwyg.tableControl) {
                    protyle.wysiwyg.tableControl.splitCell(cellElement);
                    return;
                }
                const oldHTML = nodeElement.outerHTML;
                splitTableCell(cellElement);
                focusByRange(range);
                updateTransaction(protyle, nodeElement, oldHTML);
            }
        });
    }
    const columns = Array.from(tableElement.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col"));
    const thMatchElement = columns[colIndex];
    if (thMatchElement) {
        otherMenus.push({
            id: "useDefaultWidth",
            label: window.siyuan.languages.useDefaultWidth,
            disabled: fitWidth || isDefaultTableColumnWidth(thMatchElement.style.width, thMatchElement.style.minWidth),
            click: () => {
                const html = nodeElement.outerHTML;
                thMatchElement.style.width = "";
                thMatchElement.style.minWidth = `${TABLE_DEFAULT_COLUMN_WIDTH}px`;
                updateTransaction(protyle, nodeElement, html);
            }
        });
    }
    if (alignWholeTable) {
        otherMenus.push({
            id: "distributeAllColWidths",
            icon: "iconScale",
            label: window.siyuan.languages.distributeAllColWidths,
            disabled: fitWidth || columns.length < 2,
            click: () => {
                const html = nodeElement.outerHTML;
                const width = getDistributedTableColumnWidth(columns.map(column =>
                    column.getBoundingClientRect().width || TABLE_DEFAULT_COLUMN_WIDTH));
                columns.forEach(column => {
                    column.style.width = `${width}px`;
                    column.style.removeProperty("min-width");
                });
                updateTransaction(protyle, nodeElement, html);
            }
        });
        otherMenus.push({
            id: "useDefaultWidthForAllColumns",
            label: window.siyuan.languages.useDefaultWidthForAllColumns,
            disabled: fitWidth || columns.length === 0 || columns.every(column =>
                isDefaultTableColumnWidth(column.style.width, column.style.minWidth)),
            click: () => {
                const html = nodeElement.outerHTML;
                columns.forEach(column => {
                    column.style.width = "";
                    column.style.minWidth = `${TABLE_DEFAULT_COLUMN_WIDTH}px`;
                });
                updateTransaction(protyle, nodeElement, html);
            }
        });
    }
    otherMenus.push({
        id: "tableFitWidth",
        label: window.siyuan.languages.tableFitWidth,
        checked: fitWidth,
        click: () => {
            const id = nodeElement.getAttribute("data-node-id");
            if (!id || !nodeElement.isConnected || protyle.disabled) {
                return;
            }
            const name = Constants.CUSTOM_SY_TABLE_FIT_WIDTH;
            const prior = nodeElement.getAttribute(name) || "";
            const next = prior === "true" ? "" : "true";
            if (next) {
                nodeElement.setAttribute(name, next);
            } else {
                nodeElement.removeAttribute(name);
            }
            transaction(protyle, [{action: "setAttrs", id, data: JSON.stringify({[name]: next})}],
                [{action: "setAttrs", id, data: JSON.stringify({[name]: prior})}]);
        }
    });
    if (!alignWholeTable) {
        const height = createTableHeightMenu(protyle, [nodeElement]);
        if (height) {
            otherMenus.push({...height, id: "tableHeight"});
        }
    }
    const isPinHead = nodeElement.getAttribute("custom-pinthead");
    otherMenus.push({
        id: isPinHead ? "unpinTableHead" : "pinTableHead",
        icon: isPinHead ? "iconUnpin" : "iconPin",
        label: isPinHead ? window.siyuan.languages.unpinTableHead : window.siyuan.languages.pinTableHead,
        click: () => {
            const html = nodeElement.outerHTML;
            if (isPinHead) {
                nodeElement.removeAttribute("custom-pinthead");
            } else {
                nodeElement.setAttribute("custom-pinthead", "true");
            }
            updateTransaction(protyle, nodeElement, html);
        }
    });
    const pinColumn = nodeElement.getAttribute(Constants.CUSTOM_SY_TABLE_PIN_COLUMN) === "true";
    otherMenus.push({
        id: pinColumn ? "unpinTableHeaderColumn" : "pinTableHeaderColumn",
        icon: pinColumn ? "iconUnpin" : "iconPin",
        label: pinColumn ? window.siyuan.languages.unpinTableHeaderColumn : window.siyuan.languages.pinTableHeaderColumn,
        click: () => {
            const html = nodeElement.outerHTML;
            if (pinColumn) {
                nodeElement.removeAttribute(Constants.CUSTOM_SY_TABLE_PIN_COLUMN);
            } else {
                nodeElement.setAttribute(Constants.CUSTOM_SY_TABLE_PIN_COLUMN, "true");
            }
            updateTransaction(protyle, nodeElement, html);
        }
    });
    otherMenus.push({
        id: "tableHeaderRow",
        label: window.siyuan.languages.tableHeaderRow,
        checked: isTableHeaderEnabled(nodeElement, "row"),
        click: () => toggleTableHeader(protyle, nodeElement, "row")
    });
    otherMenus.push({
        id: "tableHeaderColumn",
        label: window.siyuan.languages.tableHeaderColumn,
        checked: isTableHeaderEnabled(nodeElement, "column"),
        click: () => toggleTableHeader(protyle, nodeElement, "column")
    });
    otherMenus.push({
        id: "title",
        icon: "iconHeadings",
        label: window.siyuan.languages.title,
        click: () => {
            updateTableTitle(protyle, nodeElement);
        }
    });
    if (alignWholeTable) {
        otherMenus.push({
            id: "transposeTable",
            label: window.siyuan.languages.transposeTable,
            click: () => {
                transposeTable(protyle, nodeElement, range);
            }
        });
    }
    otherMenus.push({id: "separator_1", type: "separator"});
    const horizontalCells = [cellElement];
    const alignmentMenus: IMenu[] = [{
        id: "alignLeft",
        icon: "iconAlignLeft",
        accelerator: window.siyuan.config.keymap.editor.general.alignLeft.custom,
        label: window.siyuan.languages.alignLeft,
        click: () => {
            setTableAlign(protyle, horizontalCells, nodeElement, "left", range, alignWholeTable);
        }
    }, {
        id: "alignCenter",
        icon: "iconAlignCenter",
        label: window.siyuan.languages.alignCenter,
        accelerator: window.siyuan.config.keymap.editor.general.alignCenter.custom,
        click: () => {
            setTableAlign(protyle, horizontalCells, nodeElement, "center", range, alignWholeTable);
        }
    }, {
        id: "alignRight",
        icon: "iconAlignRight",
        label: window.siyuan.languages.alignRight,
        accelerator: window.siyuan.config.keymap.editor.general.alignRight.custom,
        click: () => {
            setTableAlign(protyle, horizontalCells, nodeElement, "right", range, alignWholeTable);
        }
    }, {
        id: "useDefaultAlign",
        icon: "",
        label: window.siyuan.languages.useDefaultAlign,
        click: () => {
            setTableAlign(protyle, horizontalCells, nodeElement, "", range, alignWholeTable);
        }
    }];
    if (alignWholeTable) {
        alignmentMenus.push({id: "separator_verticalAlign", type: "separator"});
        const cells = Array.from(tableElement.querySelectorAll<HTMLTableCellElement>("th, td"));
        alignmentMenus.push(...getTableCellVerticalAlignmentMenus(cells, (property, value) => {
            setTableCellStyle(protyle, nodeElement as HTMLElement, cells, property, value);
        }));
        otherMenus.push({
            id: "alignment",
            icon: "iconAlignSettings",
            label: window.siyuan.languages.alignment,
            type: "submenu",
            submenu: alignmentMenus,
        });
    } else {
        otherMenus.push(...alignmentMenus);
    }
    const menus: IMenu[] = [];
    menus.push(...otherMenus);
    menus.push({
        id: "separator_insert",
        type: "separator"
    });
    const hasNone = cellElement.parentElement.querySelector(".fn__none");
    let hasColSpan = false;
    let hasRowSpan = false;
    Array.from(cellElement.parentElement.children).forEach((item: HTMLTableCellElement) => {
        if (item.colSpan > 1) {
            hasColSpan = true;
        }
        if (item.rowSpan > 1) {
            hasRowSpan = true;
        }
    });
    let previousHasNone: false | Element = false;
    let previousHasColSpan = false;
    let previousHasRowSpan = false;
    let previousRowElement = cellElement.parentElement.previousElementSibling;
    if (!previousRowElement && cellElement.parentElement.parentElement.tagName === "TBODY") {
        previousRowElement = tableElement.querySelector("thead").lastElementChild;
    }
    if (previousRowElement) {
        previousHasNone = previousRowElement.querySelector(".fn__none");
        Array.from(previousRowElement.children).forEach((item: HTMLTableCellElement) => {
            if (item.colSpan > 1) {
                previousHasColSpan = true;
            }
            if (item.rowSpan > 1) {
                previousHasRowSpan = true;
            }
        });
    }
    let nextHasNone: false | Element = false;
    let nextHasColSpan = false;
    let nextHasRowSpan = false;
    let nextRowElement = cellElement.parentElement.nextElementSibling;
    if (!nextRowElement && cellElement.parentElement.parentElement.tagName === "THEAD") {
        nextRowElement = tableElement.querySelector("tbody")?.firstElementChild;
    }
    if (nextRowElement) {
        nextHasNone = nextRowElement.querySelector(".fn__none");
        Array.from(nextRowElement.children).forEach((item: HTMLTableCellElement) => {
            if (item.colSpan > 1) {
                nextHasColSpan = true;
            }
            if (item.rowSpan > 1) {
                nextHasRowSpan = true;
            }
        });
    }
    let colIsPure = true;
    Array.from(tableElement.rows).find(item => {
        const cellElement = item.cells[colIndex];
        if (cellElement.classList.contains("fn__none") || cellElement.colSpan > 1 || cellElement.rowSpan > 1) {
            colIsPure = false;
            return true;
        }
    });
    let nextColIsPure = true;
    Array.from(tableElement.rows).find(item => {
        const cellElement = item.cells[colIndex + 1];
        if (cellElement && (cellElement.classList.contains("fn__none") || cellElement.colSpan > 1 || cellElement.rowSpan > 1)) {
            nextColIsPure = false;
            return true;
        }
    });
    let previousColIsPure = true;
    Array.from(tableElement.rows).find(item => {
        const cellElement = item.cells[colIndex - 1];
        if (cellElement && (cellElement.classList.contains("fn__none") || cellElement.colSpan > 1 || cellElement.rowSpan > 1)) {
            previousColIsPure = false;
            return true;
        }
    });
    const insertMenus = [];
    if (cellElement.parentElement.parentElement.tagName === "THEAD") {
        insertMenus.push({
            id: "insertTableHeaderRow",
            icon: "iconBefore",
            label: window.siyuan.languages.insertTableHeaderRow,
            click: () => insertTableHeaderRow(protyle, range, cellElement, nodeElement),
        });
    }
    insertMenus.push({
        id: "insertRowAbove",
        icon: "iconBefore",
        label: `<div class="fn__flex" style="align-items: center;">${window.siyuan.languages.insertRowBefore.replace("${x}", `<span class="fn__space"></span><input type="number" step="1" min="1" value="1" placeholder="${window.siyuan.languages.enterKey}" class="b3-text-field b3-text-field--size"><span class="fn__space"></span>`)}
</div>`,
        accelerator: window.siyuan.config.keymap.editor.table.insertRowAbove.custom,
        bind(element: HTMLElement) {
            const inputElement = element.querySelector("input");
            element.addEventListener("click", () => {
                if (document.activeElement === inputElement) {
                    return;
                }
                insertRowAbove(protyle, range, cellElement, nodeElement, parseInt(element.querySelector("input").value));
                window.siyuan.menus.menu.remove();
            });
            inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                if (!event.isComposing && event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    insertRowAbove(protyle, range, cellElement, nodeElement, parseInt(element.querySelector("input").value));
                    window.siyuan.menus.menu.remove();
                }
            });
        }
    });
    if (!nextHasNone || (nextHasNone && !nextHasRowSpan && nextHasColSpan)) {
        insertMenus.push({
            id: "insertRowBelow",
            icon: "iconAfter",
            label: `<div class="fn__flex" style="align-items: center;">${window.siyuan.languages.insertRowAfter.replace("${x}", `<span class="fn__space"></span><input type="number" step="1" min="1" value="1" placeholder="${window.siyuan.languages.enterKey}" class="b3-text-field b3-text-field--size"><span class="fn__space"></span>`)}
</div>`,
            accelerator: window.siyuan.config.keymap.editor.table.insertRowBelow.custom,
            bind(element: HTMLElement) {
                const inputElement = element.querySelector("input");
                element.addEventListener("click", () => {
                    if (document.activeElement === inputElement) {
                        return;
                    }
                    insertRow(protyle, range, cellElement, nodeElement, parseInt(element.querySelector("input").value));
                    window.siyuan.menus.menu.remove();
                });
                inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                    if (!event.isComposing && event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        insertRow(protyle, range, cellElement, nodeElement, parseInt(element.querySelector("input").value));
                        window.siyuan.menus.menu.remove();
                    }
                });
            }
        });
    }
    if (colIsPure || previousColIsPure) {
        insertMenus.push({
            id: "insertColumnLeft",
            icon: "iconInsertLeft",
            label: `<div class="fn__flex" style="align-items: center;">${window.siyuan.languages.insertColumnLeft1.replace("${x}", `<span class="fn__space"></span><input type="number" step="1" min="1" value="1" placeholder="${window.siyuan.languages.enterKey}" class="b3-text-field b3-text-field--size"><span class="fn__space"></span>`)}
</div>`,
            accelerator: window.siyuan.config.keymap.editor.table.insertColumnLeft.custom,
            bind(element: HTMLElement) {
                const inputElement = element.querySelector("input");
                element.addEventListener("click", () => {
                    if (document.activeElement === inputElement) {
                        return;
                    }
                    insertColumn(protyle, nodeElement, cellElement, "beforebegin", range, parseInt(element.querySelector("input").value));
                    window.siyuan.menus.menu.remove();
                });
                inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                    if (!event.isComposing && event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        insertColumn(protyle, nodeElement, cellElement, "beforebegin", range, parseInt(element.querySelector("input").value));
                        window.siyuan.menus.menu.remove();
                    }
                });
            }
        });
    }
    if (colIsPure || nextColIsPure) {
        insertMenus.push({
            id: "insertColumnRight",
            icon: "iconInsertRight",
            label: `<div class="fn__flex" style="align-items: center;">${window.siyuan.languages.insertColumnRight1.replace("${x}", `<span class="fn__space"></span><input type="number" step="1" min="1" value="1" placeholder="${window.siyuan.languages.enterKey}" class="b3-text-field b3-text-field--size"><span class="fn__space"></span>`)}
</div>`,
            accelerator: window.siyuan.config.keymap.editor.table.insertColumnRight.custom,
            bind(element: HTMLElement) {
                const inputElement = element.querySelector("input");
                element.addEventListener("click", () => {
                    if (document.activeElement === inputElement) {
                        return;
                    }
                    insertColumn(protyle, nodeElement, cellElement, "afterend", range, parseInt(element.querySelector("input").value));
                    window.siyuan.menus.menu.remove();
                });
                inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                    if (!event.isComposing && event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        insertColumn(protyle, nodeElement, cellElement, "afterend", range, parseInt(element.querySelector("input").value));
                        window.siyuan.menus.menu.remove();
                    }
                });
            }
        });
    }
    menus.push(...insertMenus);
    const other2Menus: IMenu[] = [];
    if (((!hasNone || (hasNone && !hasRowSpan && hasColSpan)) &&
            (!previousHasNone || (previousHasNone && !previousHasRowSpan && previousHasColSpan))) ||
        ((!hasNone || (hasNone && !hasRowSpan && hasColSpan)) &&
            (!nextHasNone || (nextHasNone && !nextHasRowSpan && nextHasColSpan))) ||
        (colIsPure && previousColIsPure) ||
        (colIsPure && nextColIsPure)
    ) {
        other2Menus.push({
            id: "separator_2",
            type: "separator"
        });
    }

    if ((!hasNone || (hasNone && !hasRowSpan && hasColSpan)) &&
        (!previousHasNone || (previousHasNone && !previousHasRowSpan && previousHasColSpan))) {
        other2Menus.push({
            id: "moveToUp",
            icon: "iconUp",
            label: window.siyuan.languages.moveToUp,
            accelerator: window.siyuan.config.keymap.editor.table.moveToUp.custom,
            click: () => {
                moveRowToUp(protyle, range, cellElement, nodeElement);
            }
        });
    }
    if ((!hasNone || (hasNone && !hasRowSpan && hasColSpan)) &&
        (!nextHasNone || (nextHasNone && !nextHasRowSpan && nextHasColSpan))) {
        other2Menus.push({
            id: "moveToDown",
            icon: "iconDown",
            label: window.siyuan.languages.moveToDown,
            accelerator: window.siyuan.config.keymap.editor.table.moveToDown.custom,
            click: () => {
                moveRowToDown(protyle, range, cellElement, nodeElement);
            }
        });
    }
    if (colIsPure && previousColIsPure) {
        other2Menus.push({
            id: "moveToLeft",
            icon: "iconLeft",
            label: window.siyuan.languages.moveToLeft,
            accelerator: window.siyuan.config.keymap.editor.table.moveToLeft.custom,
            click: () => {
                moveColumnToLeft(protyle, range, cellElement, nodeElement);
            }
        });
    }
    if (colIsPure && nextColIsPure) {
        other2Menus.push({
            id: "moveToRight",
            icon: "iconRight",
            label: window.siyuan.languages.moveToRight,
            accelerator: window.siyuan.config.keymap.editor.table.moveToRight.custom,
            click: () => {
                moveColumnToRight(protyle, range, cellElement, nodeElement);
            }
        });
    }
    menus.push(...other2Menus);
    menus.push({
        id: "separator_delete",
        type: "separator"
    });
    const removeMenus = [];
    removeMenus.push({
        id: "deleteRow",
        icon: "iconDeleteRow",
        label: window.siyuan.languages["delete-row"],
        accelerator: window.siyuan.config.keymap.editor.table["delete-row"].custom,
        click: () => {
            deleteRow(protyle, range, cellElement, nodeElement);
        }
    });
    removeMenus.push({
        id: "deleteColumn",
        icon: "iconDeleteColumn",
        label: window.siyuan.languages["delete-column"],
        accelerator: window.siyuan.config.keymap.editor.table["delete-column"].custom,
        click: () => {
            deleteColumn(protyle, range, nodeElement, cellElement);
        }
    });
    menus.push(...removeMenus);
    return {menus, removeMenus, insertMenus, otherMenus, other2Menus};
};

export const setFoldById = (data: {
    id: string,
    currentNodeID: string,
}, protyle: IProtyle) => {
    Array.from(protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${data.id}"]`)).find((item: Element) => {
        if (!isInEmbedBlock(item)) {
            const operations = setFold(protyle, item, true, false, true);
            if (hasViewFoldContext(protyle)) {
                const occurrenceID = getViewFoldOccurrenceID(protyle, item);
                void setViewFoldTransient(protyle, item, false, undefined, true).then(() => {
                    const focusElement = Array.from(protyle.wysiwyg.element.querySelectorAll(
                        `[data-node-id="${data.currentNodeID}"]`
                    )).find(element => getViewFoldOccurrenceID(protyle, element) === occurrenceID);
                    if (focusElement) {
                        focusBlock(focusElement);
                    }
                }).catch(error => console.error(error));
                return true;
            }
            if (operations.doOperations.length === 0) {
                return true;
            }
            operations.doOperations[0].context = {
                focusId: data.currentNodeID,
            };
            transaction(protyle, operations.doOperations, operations.undoOperations);
            return true;
        }
    });
};
import {getTableCellRichContext, prepareTableCellMenuItems} from "../protyle/util/tableCellRichContext";
