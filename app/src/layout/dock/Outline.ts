import {patchAppearancePreference} from "../../config/tabs/appearancePreferences";
import {saveOutlineState} from "../../config/util/resourceConfig";
import {toggleMenu} from "../../menus/menuToggle";
import {bindPanelSearch} from "./panelSearch";
import type {BlockBreadcrumbRequestInput} from "../../types/api";
import {Tab} from "../Tab";
import {Model} from "../Model";
import {Tree} from "../../util/Tree";
import {getInstanceById, setPanelFocus} from "../util";
import {getDockByType} from "../tabUtil";
import {fetchPost} from "../../util/fetch";
import {confirmBlockRef} from "../../util/checkBlockRef";
import {getAllModels} from "../getAll";
import {hasClosestBlock, hasClosestByClassName, hasTopClosestByClassName} from "../../protyle/util/hasClosest";
import {
    isPhablet,
    updateHotkeyAfterTip,
    writeBlockDOMClipboard
} from "../../protyle/util/compatibility";
import {invalidateOutlineRequest, openFileById} from "../../editor/util";
import {Constants} from "../../constants";
import {MenuItem} from "../../menus/Menu";
import {escapeHtml} from "../../util/escape";
import {getFileTreeIconHTML} from "../../emoji/fileTreeIcon";
import {getPreviousBlock} from "../../protyle/wysiwyg/getBlock";
import type {App} from "../../index";
import {checkFold} from "../../util/noRelyPCFunction";
import {transaction, turnsIntoTransaction} from "../../protyle/wysiwyg/transaction";
import {goHome} from "../../protyle/wysiwyg/commonHotkey";
import {isEncryptedBox} from "../../util/pathName";
import type {Editor} from "../../editor";
import {mathRender} from "../../protyle/render/mathRender";
import {genEmptyElement} from "../../block/util";
import {getHeadingLevel} from "../../block/headingLevel";
import {focusBlock, focusByWbr} from "../../protyle/util/selection";
import {dragOverScroll, stopScrollAnimation} from "../../boot/globalEvent/dragover";
import {getDocDisplayName} from "../../util/pathName";
import {
    operationsMayChangeOutline,
    transactionsMayChangeRootHeadingNumberSetting
} from "../../protyle/util/headingNumberCore";
import {applyHeadingLevelUpdates, getHeadingLevelUpdateOperations} from "../../protyle/util/headingTransform";
import {syncDocTitleIAL} from "../../protyle/util/docTitleIAL";
import {canBatchConvertHeadings, showHeadingBatchDialog} from "../../protyle/util/headingBatch";
import {waitForPendingTransactions} from "../../protyle/util/transactionQueue";
import {renderDocumentTitlePreview} from "../../protyle/header/documentTitlePreview";

export class Outline extends Model {
    private currentRequestID = 0;
    public tree: Tree;
    public element: HTMLElement;
    public headerElement: HTMLElement;
    public type: "pin" | "local";
    public blockId: string;
    public notebookId: string;
    public isPreview: boolean;
    public protyle: IProtyle;
    private preFilterExpandIds: string[] | null = null;
    private refreshId = 0;

    constructor(options: {
        app: App,
        tab: Tab,
        blockId: string,
        notebookId?: string,
        type: "pin" | "local",
        isPreview: boolean
    }) {
        super({app: options.app});
        this.connect({
            id: options.tab.id,
            type: "outline",
            callback: this.handleCallback.bind(this),
            msgCallback: this.handleMsgCallback.bind(this)
        });
        this.isPreview = options.isPreview;
        this.blockId = options.blockId;
        this.notebookId = options.notebookId || "";
        this.type = options.type;
        options.tab.panelElement.classList.add("fn__flex-column", "file-tree", "sy__outline", "dockPanel");
        if (options.type === "pin") {
            options.tab.panelElement.dataset.workspaceReviewOutline = "";
        }
        options.tab.panelElement.innerHTML = `<div class="block__icons fn__hidescrollbar">
    <div class="block__logo fn__flex-1">${window.siyuan.languages.outline}</div>
    <input spellcheck="false" class="b3-text-field search__label search__label--full fn__none" placeholder="${window.siyuan.languages.searchPlaceholder}" />
    <span data-type="search" class="block__icon ariaLabel" data-position="north" aria-label="${window.siyuan.languages.search}">
        <svg><use xlink:href='#iconSearch'></use></svg>
    </span>
    <span class="fn__space"></span>
    <span data-type="keepCurrentExpand" class="block__icon ariaLabel${window.siyuan.config.appearance.outlineKeepCurrentExpand ? " block__icon--active" : ""}" data-position="north" aria-label="${window.siyuan.languages.outlineKeepCurrentExpand}">
        <svg><use xlink:href="#iconFocus"></use></svg>
    </span>
    <span class="fn__space"></span>
    <span data-type="expandLevel" class="block__icon ariaLabel" data-position="north" aria-label="${window.siyuan.languages.expandLevel}">
        <svg><use xlink:href="#iconExpandLevel"></use></svg>
    </span>
    <span class="${this.type === "local" ? "fn__none " : ""}fn__space"></span>
    <span data-type="min" class="${this.type === "local" ? "fn__none " : ""}block__icon ariaLabel" data-position="north" aria-label="${window.siyuan.languages.min}${updateHotkeyAfterTip(window.siyuan.config.keymap.general.closeTab.custom)}">
        <svg><use xlink:href='#iconMin'></use></svg>
    </span>
</div>
<div class="b3-list-item fn__none"></div>
<div class="fn__flex-1" style="padding: 3px 0 8px"></div>`;
        this.element = options.tab.panelElement.lastElementChild as HTMLElement;
        this.headerElement = options.tab.panelElement.firstElementChild as HTMLElement;
        const inputElement = this.headerElement.querySelector("input.b3-text-field.search__label") as HTMLInputElement;
        const showSearch = bindPanelSearch(inputElement,
            this.headerElement.querySelector('[data-type="search"]'), () => this.setFilter(), {
                trim: false,
            });
        this.tree = new Tree({
            element: this.element,
            data: null,
            click: (element: HTMLElement, event?: MouseEvent) => {
                if (event) {
                    const actionElement = hasClosestByClassName(event.target as HTMLElement, "b3-list-item__action");
                    if (actionElement) {
                        this.showContextMenu(element, event);
                        return;
                    }
                }
                window.siyuan.menus.menu.remove();
                const id = element.getAttribute("data-node-id");
                if (this.isPreview) {
                    const headElement = document.getElementById(id);
                    if (headElement) {
                        const tabElement = hasTopClosestByClassName(headElement, "protyle");
                        if (tabElement) {
                            const tab = getInstanceById(tabElement.getAttribute("data-id")) as Tab;
                            tab.parent.switchTab(tab.headElement);
                        }
                        headElement.scrollIntoView();
                    } else {
                        openFileById({
                            app: options.app,
                            id: this.blockId,
                            mode: "preview",
                        });
                    }
                } else {
                    this.selectHeading(id);
                    checkFold(id, (zoomIn) => {
                        const action = isPhablet() ? Constants.CB_GET_HL : Constants.CB_GET_FOCUS;
                        openFileById({
                            app: options.app,
                            id,
                            scrollPosition: "start",
                            action: zoomIn ? [action, Constants.CB_GET_ALL, Constants.CB_GET_HTML, Constants.CB_GET_OUTLINE] : [action, Constants.CB_GET_OUTLINE, Constants.CB_GET_SETID, Constants.CB_GET_CONTEXT, Constants.CB_GET_HTML],
                        });
                    });
                }
            },
            ctrlClick: (element: HTMLElement, event) => {
                const arrowElement = hasClosestByClassName(event.target as Element, "b3-list-item__toggle");
                if (arrowElement && !arrowElement.classList.contains("fn__hidden")) {
                    this.collapseChildren(element);
                    return;
                }
                const id = element.getAttribute("data-node-id");
                openFileById({
                    app: options.app,
                    id,
                    action: [isPhablet() ? Constants.CB_GET_HL : Constants.CB_GET_FOCUS, Constants.CB_GET_ALL, Constants.CB_GET_HTML],
                    zoomIn: true,
                });
            },
            altClick: (element: HTMLElement, event: MouseEvent) => {
                // alt 点击箭头，切换同层级的所有标题的展开/折叠状态
                const arrowElement = hasClosestByClassName(event.target as HTMLElement, "b3-list-item__toggle");
                if (arrowElement) {
                    this.collapseSameLevel(element);
                }
            },
            rightClick: (element: HTMLElement, event: MouseEvent) => {
                this.showContextMenu(element, event);
            },
            toggleClick: (liElement) => {
                if (!liElement.nextElementSibling) {
                    return;
                }
                const svgElement = liElement.firstElementChild.firstElementChild;
                if (svgElement.classList.contains("b3-list-item__arrow--open")) {
                    svgElement.classList.remove("b3-list-item__arrow--open");
                    liElement.nextElementSibling.classList.add("fn__none");
                    if (liElement.nextElementSibling.nextElementSibling && liElement.nextElementSibling.nextElementSibling.tagName === "UL") {
                        liElement.nextElementSibling.nextElementSibling.classList.add("fn__none");
                    }
                } else {
                    svgElement.classList.add("b3-list-item__arrow--open");
                    liElement.nextElementSibling.classList.remove("fn__none");
                    if (liElement.nextElementSibling.nextElementSibling && liElement.nextElementSibling.nextElementSibling.tagName === "UL") {
                        liElement.nextElementSibling.nextElementSibling.classList.remove("fn__none");
                    }
                }
                this.saveExpendIds();
            },
            blockExtHTML: window.siyuan.config.readonly ? undefined : '<span class="b3-list-item__action"><svg><use xlink:href="#iconMore"></use></svg></span>',
            topExtHTML: window.siyuan.config.readonly ? undefined : '<span class="b3-list-item__action"><svg><use xlink:href="#iconMore"></use></svg></span>',
        });
        // 保持当前标题展开功能
        options.tab.panelElement.querySelector('[data-type="keepCurrentExpand"]').addEventListener("click", async (event: MouseEvent & {
            target: Element
        }) => {
            const iconElement = hasClosestByClassName(event.target, "block__icon");
            if (!iconElement) {
                return;
            }
            if (window.siyuan.config.readonly || window.siyuan.isPublish) return;
            await patchAppearancePreference("outlineKeepCurrentExpand", !window.siyuan.config.appearance.outlineKeepCurrentExpand);
            if (!window.siyuan.config.appearance.outlineKeepCurrentExpand) {
                iconElement.classList.remove("block__icon--active");
            } else {
                iconElement.classList.add("block__icon--active");
                let focusElement;
                getAllModels().editor.find(editItem => {
                    if (editItem.editor.protyle.block.rootID === this.blockId) {
                        const selection = getSelection();
                        if (selection.rangeCount > 0) {
                            const blockElement = hasClosestBlock(selection.getRangeAt(0).startContainer);
                            if (blockElement) {
                                focusElement = blockElement;
                                return true;
                            }
                        }
                    }
                });
                if (focusElement) {
                    this.setCurrent(focusElement);
                }
            }
        });
        options.tab.panelElement.addEventListener("click", (event: MouseEvent & { target: HTMLElement }) => {
            let target = event.target as HTMLElement;
            if (target.tagName === "INPUT") {
                return;
            }
            let isFocus = true;
            while (target && !target.isEqualNode(options.tab.panelElement)) {
                if (target.classList.contains("block__icon")) {
                    const type = target.getAttribute("data-type");
                    switch (type) {
                        case "min":
                            getDockByType("outline").toggleModel("outline", false, true);
                            isFocus = false;
                            break;
                        case "search":
                            showSearch();
                            break;
                        case "expandLevel":
                            this.showExpandLevelMenu(target);
                            event.preventDefault();
                            event.stopPropagation();
                            break;
                    }
                    break;
                } else if (this.blockId && (target === this.headerElement.nextElementSibling || target.classList.contains("block__icons"))) {
                    openFileById({
                        app: options.app,
                        id: this.blockId,
                        afterOpen: (model: Editor) => {
                            if (model) {
                                if (this.isPreview) {
                                    model.editor.protyle.preview.element.querySelector(".b3-typography").scrollTop = 0;
                                } else {
                                    goHome(model.editor.protyle);
                                }
                            }
                        }
                    });
                    isFocus = false;
                    break;
                }
                target = target.parentElement;
            }
            if (isFocus) {
                if (this.type === "local") {
                    setPanelFocus(options.tab.panelElement.parentElement.parentElement);
                } else {
                    setPanelFocus(options.tab.panelElement);
                }
            }
        });
        this.bindSort();

        const outlineParam: IObject = {
            id: this.blockId,
            preview: this.isPreview
        };
        const notebookId = this.getNotebookId();
        if (isEncryptedBox(notebookId)) {
            outlineParam.notebook = notebookId;
        }
        const refreshId = ++this.refreshId;
        const blockId = this.blockId;
        fetchPost("/api/outline/getDocOutline", outlineParam, response => {
            if (refreshId !== this.refreshId || blockId !== this.blockId) {
                return;
            }
            this.update(response);
            if (this.blockId) {
                this.updateDocTitle((options.tab.model as Editor)?.editor?.protyle?.background?.ial, Array.isArray(response.data) ? response.data.length : 0);
            }
        });
    }

    private handleCallback() {
        if (this.type === "local") {
            fetchPost("/api/block/checkBlockExist", {id: this.blockId}, existResponse => {
                if (!existResponse.data) {
                    this.parent.parent.removeTab(this.parent.id);
                }
            });
        }
    }

    private handleMsgCallback(data: IWebSocketData) {
        if (data) {
            switch (data.cmd) {
                case "savedoc":
                    this.onTransaction(data);
                    break;
                case "transactions":
                    if (transactionsMayChangeRootHeadingNumberSetting(data.data, this.blockId)) {
                        this.refresh();
                    }
                    break;
                case "rename":
                    if (this.blockId !== data.data.id) {
                        break;
                    }
                    if (this.type === "local") {
                        this.parent.updateTitle(getDocDisplayName(data.data.title, data.data.empty));
                        this.protyle.model.parent.updateTitle(getDocDisplayName(data.data.title, data.data.empty));
                    } else {
                        this.updateDocTitle(syncDocTitleIAL({
                            icon: Constants.ZWSP,
                        }, data.data.title, data.data.empty, Constants.CUSTOM_SY_TITLE_EMPTY), -1);
                    }
                    break;
                case "closeBox":
                case "removeBox":
                    if (this.type === "local") {
                        fetchPost("/api/block/checkBlockExist", {id: this.blockId}, existResponse => {
                            if (!existResponse.data) {
                                this.parent.parent.removeTab(this.parent.id);
                            }
                        });
                    }
                    break;
                case "removeDoc":
                    if (data.data.ids.includes(this.blockId) && this.type === "local") {
                        this.parent.parent.removeTab(this.parent.id);
                    }
                    break;
            }
        }
    }

    private bindSort() {
        this.element.addEventListener("mousedown", (event: MouseEvent) => {
            const item = hasClosestByClassName(event.target as HTMLElement, "b3-list-item");
            if (!item || item.tagName !== "LI" || this.element.getAttribute("data-loading") === "true") {
                return;
            }
            const documentSelf = document;
            documentSelf.ondragstart = () => false;
            let ghostElement: HTMLElement;
            let selectItem: HTMLElement;
            let editor: IProtyle;
            getAllModels().editor.find(editItem => {
                if (editItem.editor.protyle.block.rootID === this.blockId) {
                    editor = editItem.editor.protyle;
                    return true;
                }
            });
            const contentRect = this.element.getBoundingClientRect();
            documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                if (!editor || editor.disabled || Math.abs(moveEvent.clientY - event.clientY) < 3 &&
                    Math.abs(moveEvent.clientX - event.clientX) < 3) {
                    return;
                }
                moveEvent.preventDefault();
                moveEvent.stopPropagation();
                if (!ghostElement) {
                    item.style.opacity = "0.38";
                    ghostElement = item.cloneNode(true) as HTMLElement;
                    this.element.append(ghostElement);
                    ghostElement.setAttribute("id", "dragGhost");
                    ghostElement.firstElementChild.setAttribute("style", "padding-left:4px");
                    ghostElement.setAttribute("style", `border-radius: var(--b3-border-radius);background-color: var(--b3-list-hover);position: fixed; top: ${event.clientY}px; left: ${event.clientX}px; z-index:999997;`);
                }
                ghostElement.style.top = moveEvent.clientY + "px";
                ghostElement.style.left = moveEvent.clientX + "px";
                dragOverScroll(moveEvent, contentRect, this.element);
                if (!this.element.contains(moveEvent.target as Element)) {
                    this.element.querySelectorAll(".dragover__top, .dragover__bottom, .dragover, .dragover__current").forEach(item => {
                        item.classList.remove("dragover__top", "dragover__bottom", "dragover", "dragover__current");
                    });
                    return;
                }
                selectItem = hasClosestByClassName(moveEvent.target as HTMLElement, "b3-list-item") as HTMLElement;
                if (!selectItem || selectItem.tagName !== "LI" || selectItem.style.position === "fixed") {
                    return;
                }
                this.element.querySelectorAll(".dragover__top, .dragover__bottom, .dragover, .dragover__current").forEach(item => {
                    item.classList.remove("dragover__top", "dragover__bottom", "dragover", "dragover__current");
                });
                if (selectItem === item) {
                    selectItem.classList.add("dragover__current");
                    return;
                }
                const selectRect = selectItem.getBoundingClientRect();
                const dragHeight = selectRect.height * .2;
                if (moveEvent.clientY > selectRect.bottom - dragHeight) {
                    selectItem.classList.add("dragover__bottom");
                } else if (moveEvent.clientY < selectRect.top + dragHeight) {
                    selectItem.classList.add("dragover__top");
                } else {
                    selectItem.classList.add("dragover");
                }
            };

            documentSelf.onmouseup = () => {
                documentSelf.onmousemove = null;
                documentSelf.onmouseup = null;
                documentSelf.ondragstart = null;
                documentSelf.onselectstart = null;
                documentSelf.onselect = null;
                ghostElement?.remove();
                item.style.opacity = "";
                // 清理滚动动画
                stopScrollAnimation();
                if (!selectItem) {
                    selectItem = this.element.querySelector(".dragover__top, .dragover__bottom, .dragover");
                }
                let hasChange = true;
                if (selectItem && editor &&
                    (selectItem.classList.contains("dragover__top") || selectItem.classList.contains("dragover__bottom") || selectItem.classList.contains("dragover"))) {
                    let previousID;
                    let parentID;
                    const undoPreviousID = (item.previousElementSibling && item.previousElementSibling.tagName === "UL") ? item.previousElementSibling.previousElementSibling.getAttribute("data-node-id") : item.previousElementSibling?.getAttribute("data-node-id");
                    const undoParentID = item.parentElement.previousElementSibling?.getAttribute("data-node-id");
                    if (selectItem.classList.contains("dragover")) {
                        parentID = selectItem.getAttribute("data-node-id");
                        if (selectItem.nextElementSibling && selectItem.nextElementSibling.tagName === "UL") {
                            const children = selectItem.nextElementSibling;
                            const lastHeading = children.querySelector(":scope > li:last-of-type");
                            previousID = lastHeading?.getAttribute("data-node-id");
                            if (previousID === item.dataset.nodeId) {
                                hasChange = false;
                            } else {
                                children.insertAdjacentElement("beforeend", item);
                            }
                        } else {
                            selectItem.insertAdjacentHTML("afterend", `<ul>${item.outerHTML}</ul>`);
                            item.remove();
                        }
                    } else if (selectItem.classList.contains("dragover__top")) {
                        parentID = selectItem.parentElement.previousElementSibling?.getAttribute("data-node-id");
                        if (selectItem.previousElementSibling && selectItem.previousElementSibling.tagName === "UL") {
                            previousID = selectItem.previousElementSibling.previousElementSibling.getAttribute("data-node-id");
                        } else {
                            previousID = selectItem.previousElementSibling?.getAttribute("data-node-id");
                        }
                        if (previousID === item.dataset.nodeId || parentID === item.dataset.nodeId) {
                            hasChange = false;
                        } else {
                            selectItem.before(item);
                        }
                    } else if (selectItem.classList.contains("dragover__bottom")) {
                        previousID = selectItem.getAttribute("data-node-id");
                        if (previousID === item.previousElementSibling?.getAttribute("data-node-id")) {
                            hasChange = false;
                        } else {
                            selectItem.after(item);
                        }
                    }
                    if (hasChange) {
                        this.element.setAttribute("data-loading", "true");

                        transaction(editor, [{
                            action: "moveOutlineHeading",
                            id: item.dataset.nodeId,
                            previousID,
                            parentID,
                        }], [{
                            action: "moveOutlineHeading",
                            id: item.dataset.nodeId,
                            previousID: undoPreviousID,
                            parentID: undoParentID,
                        }]);

                        // https://github.com/siyuan-note/siyuan/issues/10828#issuecomment-2044099675
                        editor.wysiwyg.element.querySelectorAll('[data-type="NodeHeading"] [contenteditable="true"][spellcheck]').forEach(item => {
                            item.setAttribute("contenteditable", "false");
                        });
                        return true;
                    }
                }
                this.element.querySelectorAll(".dragover__top, .dragover__bottom, .dragover, .dragover__current").forEach(item => {
                    item.classList.remove("dragover__top", "dragover__bottom", "dragover", "dragover__current");
                });
            };
        });
    }

    public updateDocTitle(ial?: Record<string, string>, count?: number) {
        const docTitleElement = this.headerElement.nextElementSibling as HTMLElement;
        if (this.type === "pin") {
            if (!ial && typeof count === "undefined") {
                docTitleElement.innerHTML = "";
                docTitleElement.removeAttribute("title");
                docTitleElement.classList.add("fn__none");
                return;
            }
            if (ial) {
                let iconHTML = getFileTreeIconHTML(ial.icon, "file", "b3-list-item__graphic", true);
                if (ial.icon === Constants.ZWSP && docTitleElement.firstElementChild) {
                    iconHTML = docTitleElement.firstElementChild.outerHTML;
                }
                const title = getDocDisplayName(ial.title, ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
                const previous = docTitleElement.querySelector<HTMLElement>(".b3-list-item__text");
                const label = previous?.dataset.documentTitleId === this.blockId && this.blockId ? previous.outerHTML :
                    `<span class="b3-list-item__text">${escapeHtml(title)}</span>`;
                docTitleElement.innerHTML = `${iconHTML}${label}${docTitleElement.querySelector(".counter")?.outerHTML || ""}`;
                docTitleElement.setAttribute("title", title);
                docTitleElement.classList.remove("fn__none");
                if (this.blockId) {
                    const id = this.blockId;
                    docTitleElement.querySelector(".b3-list-item__text").classList.add("outline-document-title");
                    renderDocumentTitlePreview(docTitleElement.querySelector(".b3-list-item__text"), id,
                        this.getNotebookId(), () => this.blockId === id);
                }
            }
            // count 为 -1 时，不对数量进行更新
            if (typeof count === "number" && count !== -1) {
                const counterElement = docTitleElement.querySelector(".counter") as HTMLElement;
                if (count > 0) {
                    if (counterElement) {
                        counterElement.textContent = count.toString();
                    } else {
                        docTitleElement.insertAdjacentHTML("beforeend", `<span class="counter">${count.toString()}</span>`);
                    }
                } else {
                    counterElement?.remove();
                }
            }
        } else {
            docTitleElement.classList.add("fn__none");
        }
    }

    private onTransaction(data: IWebSocketData) {
        if (data.data.rootID !== this.blockId) {
            return;
        }
        const ops = data.data.sources[0];
        const headingIDs = new Set(Array.from(this.element.querySelectorAll<HTMLElement>(
            ".b3-list-item[data-node-id]"
        )).map(item => item.dataset.nodeId!));
        const needReload = operationsMayChangeOutline(ops.doOperations, headingIDs) ||
            operationsMayChangeOutline(ops.undoOperations, headingIDs);
        if (needReload) {
            const outlineParam: IObject = {
                id: this.blockId,
                preview: this.isPreview
            };
            const notebookId = this.getNotebookId();
            if (isEncryptedBox(notebookId)) {
                outlineParam.notebook = notebookId;
            }
            const refreshId = ++this.refreshId;
            fetchPost("/api/outline/getDocOutline", outlineParam, response => {
                // 文档切换后不再更新原有推送 https://github.com/siyuan-note/siyuan/issues/13409
                if (refreshId !== this.refreshId || data.data.rootID !== this.blockId) {
                    return;
                }
                this.update(response);
                this.updateDocTitle(null, Array.isArray(response.data) ? response.data.length : 0);
                // https://github.com/siyuan-note/siyuan/issues/8372
                if (getSelection().rangeCount > 0) {
                    const blockElement = hasClosestBlock(getSelection().getRangeAt(0).startContainer);
                    if (blockElement && blockElement.getAttribute("data-type") === "NodeHeading") {
                        this.setCurrent(blockElement);
                    }
                }
            });
        }
    }

    private selectHeading(id: string) {
        // 导航准备期间禁止旧的大纲重载和光标定位覆盖手动选择。
        invalidateOutlineRequest(this);
        this.setCurrentById(id, false);
    }

    public invalidateCurrent() {
        this.currentRequestID++;
    }

    public async setCurrent(nodeElement: HTMLElement) {
        const requestID = ++this.currentRequestID;
        if (!nodeElement) {
            this.setCurrentById("");
            return;
        }
        if (nodeElement.getAttribute("data-type") === "NodeHeading" &&
            !hasClosestByClassName(nodeElement, "bq") &&
            !hasClosestByClassName(nodeElement, "callout-content") &&
            !hasClosestByClassName(nodeElement, "tab-item")) {
            this.setCurrentById(nodeElement.getAttribute("data-node-id"));
        } else {
            let previousElement = getPreviousBlock(nodeElement);
            while (previousElement) {
                if (previousElement.getAttribute("data-type") === "NodeHeading" &&
                    !hasClosestByClassName(previousElement, "bq") &&
                    !hasClosestByClassName(previousElement, "callout-content") &&
                    !hasClosestByClassName(previousElement, "tab-item")) {
                    break;
                } else {
                    previousElement = getPreviousBlock(previousElement);
                }
            }
            if (previousElement) {
                this.setCurrentById(previousElement.getAttribute("data-node-id"));
            } else {
                const breadcrumbParam: BlockBreadcrumbRequestInput = {
                    id: nodeElement.getAttribute("data-node-id"),
                    excludeTypes: []
                };
                const notebookId = this.getNotebookId();
                if (notebookId) {
                    breadcrumbParam.notebook = notebookId;
                }
                const blockID = this.blockId;
                const protyle = getAllModels().editor.find(item =>
                    item.editor.protyle.block.rootID === blockID &&
                    item.editor.protyle.wysiwyg.element.contains(nodeElement))?.editor.protyle;
                const isCurrent = () => requestID === this.currentRequestID && blockID === this.blockId &&
                    nodeElement.isConnected;
                if (protyle) {
                    await waitForPendingTransactions(protyle);
                }
                if (!isCurrent()) {
                    return;
                }
                fetchPost("/api/block/getBlockBreadcrumb", breadcrumbParam, (response) => {
                    if (!isCurrent()) {
                        return;
                    }
                    const heading = response.data.reverse().find((item: IBreadcrumb) => item.type === "NodeHeading");
                    this.setCurrentById(heading?.id || "");
                });
            }
        }
    }

    public setCurrentByPreview(nodeElement: Element) {
        if (!nodeElement) {
            return;
        }
        let previousElement = nodeElement;
        while (previousElement && !previousElement.classList.contains("b3-typography")) {
            if (["H1", "H2", "H3", "H4", "H5", "H6"].includes(previousElement.tagName)) {
                break;
            } else {
                previousElement = previousElement.previousElementSibling || previousElement.parentElement;
            }
        }
        if (previousElement && previousElement.id) {
            this.setCurrentById(previousElement.id);
        }
    }

    public setCurrentById(id: string, scroll = true) {
        this.invalidateCurrent();
        this.element.querySelectorAll(".b3-list-item.b3-list-item--focus").forEach(item => {
            item.classList.remove("b3-list-item--focus");
        });
        let currentElement = this.element.querySelector(`.b3-list-item[data-node-id="${id}"]`) as HTMLElement;
        if (!currentElement) {
            return;
        }
        if (window.siyuan.config.appearance.outlineKeepCurrentExpand) {
            let ulElement = currentElement.parentElement;
            while (ulElement && !ulElement.classList.contains("b3-list") && ulElement.tagName === "UL") {
                ulElement.classList.remove("fn__none");
                ulElement.previousElementSibling.querySelector(".b3-list-item__arrow").classList.add("b3-list-item__arrow--open");
                ulElement = ulElement.parentElement;
            }
            this.saveExpendIds();
        } else {
            while (currentElement && currentElement.clientHeight === 0) {
                currentElement = currentElement.parentElement.previousElementSibling as HTMLElement;
            }
        }
        if (currentElement) {
            currentElement.classList.add("b3-list-item--focus");
            if (scroll) {
                const elementRect = this.element.getBoundingClientRect();
                const currentRect = currentElement.getBoundingClientRect();
                this.element.scrollTop += currentRect.bottom -
                    (elementRect.top + elementRect.height / 2);
            }
        }
    }

    public update(data: IWebSocketData, callbackId?: string, notebookId?: string) {
        let currentElement = this.element.querySelector(".b3-list-item--focus");
        let currentId;
        if (currentElement) {
            currentId = currentElement.getAttribute("data-node-id");
        }
        const scrollTop = this.element.scrollTop;
        if (typeof callbackId !== "undefined") {
            this.blockId = callbackId;
            this.notebookId = typeof notebookId === "undefined" ? "" : notebookId;
        }
        this.tree.updateData(data.data);

        if (this.isPreview) {
            this.tree.element.querySelectorAll(".popover__block").forEach(item => {
                item.classList.remove("popover__block");
            });
            this.element.scrollTop = scrollTop;
        } else if (this.blockId) {
            if ((this.headerElement.querySelector("input.b3-text-field.search__label") as HTMLInputElement).value) {
                this.setFilter();
            }
            this.element.scrollTop = scrollTop;
        }
        if (currentId) {
            currentElement = this.element.querySelector(`[data-node-id="${currentId}"]`);
            if (currentElement) {
                currentElement.classList.add("b3-list-item--focus");
            }
        }
        this.element.removeAttribute("data-loading");
    }

    private getNotebookId() {
        if (this.notebookId) {
            return this.notebookId;
        }
        getAllModels().editor.some(item => {
            if (item.editor.protyle.block.rootID === this.blockId) {
                this.notebookId = item.editor.protyle.notebookId;
                return true;
            }
        });
        return this.notebookId;
    }

    public refresh() {
        if (!this.blockId) {
            return;
        }
        const blockId = this.blockId;
        const refreshId = ++this.refreshId;
        const outlineParam: IObject = {
            id: blockId,
            preview: this.isPreview,
        };
        let protyle: IProtyle;
        getAllModels().editor.some(item => {
            if (item.editor.protyle.block.rootID === blockId) {
                protyle = item.editor.protyle;
                return true;
            }
        });
        const notebookId = this.getNotebookId();
        if (isEncryptedBox(notebookId)) {
            outlineParam.notebook = notebookId;
        }
        fetchPost("/api/outline/getDocOutline", outlineParam, response => {
            if (refreshId !== this.refreshId || blockId !== this.blockId) {
                return;
            }
            this.update(response);
            this.updateDocTitle(protyle?.background?.ial, Array.isArray(response.data) ? response.data.length : 0);
        });
    }

    public saveExpendIds() {
        if (window.siyuan.config.readonly || window.siyuan.isPublish) {
            return;
        }

        // 未打开文档时没有标题状态可持久化
        if (!this.blockId) {
            return;
        }

        if (!this.isPreview && this.type === "pin") {
            saveOutlineState(this.blockId, this.tree.getExpandIds());
        }
    }

    /**
     * 应用大纲筛选
     */
    private setFilter() {
        // 还原 display
        this.element.querySelectorAll('li.b3-list-item[style$="display: none;"]').forEach((item: HTMLElement) => {
            item.style.display = "";
        });
        this.element.querySelectorAll("ul.fn__none").forEach((item) => {
            item.previousElementSibling.querySelector(".b3-list-item__toggle").classList.remove("fn__hidden");
        });
        const keyword = (this.headerElement.querySelector("input.b3-text-field.search__label") as HTMLInputElement).value.toLowerCase();
        if (keyword) {
            // 首次筛选时记录折叠状态
            if (!this.preFilterExpandIds) {
                this.preFilterExpandIds = this.tree.getExpandIds();
            }
            const processUL = (ul: Element) => {
                let hasMatch = false;
                let hasChildMatch = false;
                const children = ul.querySelectorAll(":scope > li.b3-list-item");

                children.forEach((liItem: HTMLElement) => {
                    const nextUlElement = (liItem.nextElementSibling && liItem.nextElementSibling.tagName === "UL") ? liItem.nextElementSibling as HTMLElement : undefined;

                    let childResult = {hasMatch: false, hasChildMatch: false};
                    if (nextUlElement) {
                        childResult = processUL(nextUlElement);
                    }

                    const arrowElement = liItem.querySelector(".b3-list-item__arrow");
                    if ((liItem.querySelector(".b3-list-item__text")?.textContent || "").trim().toLowerCase().includes(keyword)) {
                        // 当前标题命中
                        liItem.style.display = "";
                        hasMatch = true;

                        if (nextUlElement) {
                            nextUlElement.classList.remove("fn__none");
                            if (childResult.hasMatch || childResult.hasChildMatch) {
                                // 子项也有命中
                                arrowElement.classList.add("b3-list-item__arrow--open");
                                nextUlElement.classList.remove("fn__none");
                            } else {
                                // 子项无命中，折叠所有子项
                                arrowElement.classList.remove("b3-list-item__arrow--open");
                                arrowElement.parentElement.classList.add("fn__hidden");
                                nextUlElement.classList.add("fn__none");
                            }
                        }
                    } else if (childResult.hasMatch || childResult.hasChildMatch) {
                        // 当前标题未命中，但子级有命中
                        liItem.style.display = "";
                        hasChildMatch = true;

                        if (nextUlElement) {
                            nextUlElement.classList.remove("fn__none");
                            arrowElement.classList.add("b3-list-item__arrow--open");
                        }
                    } else {
                        // 当前标题和子级都未命中，隐藏
                        liItem.style.display = "none";
                        if (nextUlElement) {
                            nextUlElement.classList.add("fn__none");
                        }
                    }
                });
                return {hasMatch, hasChildMatch};
            };

            processUL(this.element.firstElementChild);
            return;
        }
        // 恢复折叠状态
        this.tree.setExpandIds(this.preFilterExpandIds);
        this.preFilterExpandIds = null;
    }

    /**
     * 展开到指定标题级别
     * @param targetLevel 目标标题级别，1-6级（H1-H6），6级表示全部展开
     */
    private expandToLevel(targetLevel: number) {
        if (targetLevel >= 6) {
            // 全部展开
            this.tree.expandAll();
        } else {
            // 展开到指定标题级别
            this.element.querySelectorAll("li.b3-list-item").forEach(item => {
                const headingLevel = getHeadingLevel(item);
                const arrowElement = item.querySelector(".b3-list-item__arrow");
                if (item.nextElementSibling && item.nextElementSibling.tagName === "UL" && arrowElement) {
                    if (headingLevel > 0 && headingLevel < targetLevel) {
                        // 当前标题级别小于目标级别，展开
                        arrowElement.classList.add("b3-list-item__arrow--open");
                        item.nextElementSibling.classList.remove("fn__none");
                    } else if (headingLevel >= targetLevel) {
                        // 当前标题级别大于等于目标级别，折叠
                        arrowElement.classList.remove("b3-list-item__arrow--open");
                        item.nextElementSibling.classList.add("fn__none");
                    }
                }
            });
        }
        this.saveExpendIds();
    }

    public setAllExpanded(expanded: boolean) {
        if (expanded) {
            this.tree.expandAll();
        } else {
            this.tree.collapseAll();
        }
        this.saveExpendIds();
    }

    /**
     * 显示展开层级菜单
     */
    private showExpandLevelMenu(target: HTMLElement) {
        toggleMenu({
            target: target,
            build: (_menu, session) => {
                window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_OUTLINE_EXPAND_LEVEL);
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "expandAll",
                    icon: "iconExpand",
                    label: window.siyuan.languages.expandAll,
                    accelerator: window.siyuan.config.keymap.editor.general.expand.custom,
                    click: () => this.setAllExpanded(true)
                }).element);
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "foldAll",
                    icon: "iconContract",
                    label: window.siyuan.languages.foldAll,
                    accelerator: window.siyuan.config.keymap.editor.general.collapse.custom,
                    click: () => this.setAllExpanded(false)
                }).element);
                window.siyuan.menus.menu.append(new MenuItem({id: "separator_all", type: "separator"}).element);
                for (let i = 1; i <= 6; i++) {
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: `heading${i}`,
                        icon: `iconH${i}`,
                        label: window.siyuan.languages[`heading${i}`],
                        click: () => this.expandToLevel(i)
                    }).element);
                }
                const rect = target.getBoundingClientRect();
                session.show(() => window.siyuan.menus.menu.popup({
                    x: rect.left,
                    y: rect.bottom,
                    h: rect.height
                }));

            },
        });
    }

    /**
     * 切换同层级的所有标题的展开/折叠状态（基于标题级别而不是DOM层级）
     */
    private collapseSameLevel(element: HTMLElement, expand?: boolean) {
        // 获取所有相同标题级别的元素
        this.element.querySelectorAll(`li.b3-list-item[data-subtype="${element.getAttribute("data-subtype")}"]`).forEach(item => {
            const arrowElement = item.querySelector(".b3-list-item__arrow");
            if (typeof expand === "undefined") {
                expand = !element.querySelector(".b3-list-item__arrow").classList.contains("b3-list-item__arrow--open");
            }
            if (expand) {
                if (item.nextElementSibling && item.nextElementSibling.tagName === "UL") {
                    item.nextElementSibling.classList.remove("fn__none");
                    arrowElement.classList.add("b3-list-item__arrow--open");
                }
                let ulElement = item.parentElement;
                while (ulElement && !ulElement.classList.contains("b3-list") && ulElement.tagName === "UL") {
                    ulElement.classList.remove("fn__none");
                    ulElement.previousElementSibling.querySelector(".b3-list-item__arrow").classList.add("b3-list-item__arrow--open");
                    ulElement = ulElement.parentElement;
                }
            } else {
                if (item.nextElementSibling && item.nextElementSibling.tagName === "UL") {
                    item.nextElementSibling.classList.add("fn__none");
                    arrowElement.classList.remove("b3-list-item__arrow--open");
                }
            }
        });
        this.saveExpendIds();
    }

    private collapseChildren(element: HTMLElement, expand?: boolean) {
        const nextElement = element.nextElementSibling;
        if (!nextElement || nextElement.tagName !== "UL") {
            return;
        }
        const arrowElement = element.querySelector(".b3-list-item__arrow");
        if (typeof expand === "undefined") {
            expand = !arrowElement.classList.contains("b3-list-item__arrow--open");
        }
        if (expand) {
            arrowElement.classList.add("b3-list-item__arrow--open");
            nextElement.classList.remove("fn__none");
            nextElement.querySelectorAll("ul").forEach(item => {
                item.previousElementSibling.querySelector(".b3-list-item__arrow").classList.add("b3-list-item__arrow--open");
                item.classList.remove("fn__none");
            });
        } else {
            arrowElement.classList.remove("b3-list-item__arrow--open");
            nextElement.classList.add("fn__none");
        }
        this.saveExpendIds();
    }

    /**
     * 显示右键菜单
     */
    private showContextMenu(element: HTMLElement, event: MouseEvent) {
        toggleMenu({
            target: event.type === "contextmenu" ? element : (event.target as Element).closest(".b3-list-item__action") || element,
            toggle: event.type !== "contextmenu",
            build: (_menu, session) => {
                if (this.isPreview) {
                    return; // 预览模式下不显示右键菜单
                }
                const currentLevel = getHeadingLevel(element);

                window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_OUTLINE_CONTEXT);
                const id = element.getAttribute("data-node-id");
                if (!window.siyuan.config.readonly) {
                    // 升级
                    if (currentLevel > 1) {
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "upgrade",
                            icon: "iconUp",
                            label: window.siyuan.languages.upgrade,
                            click: () => {
                                const data = this.getProtyleAndBlockElement(element);
                                if (data) {
                                    turnsIntoTransaction({
                                        protyle: data.protyle,
                                        selectsElement: [data.blockElement],
                                        type: "Blocks2Hs",
                                        level: currentLevel - 1
                                    });
                                }
                            }
                        }).element);
                    }

                    // 降级
                    if (currentLevel < 6) {
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "downgrade",
                            icon: "iconDown",
                            label: window.siyuan.languages.downgrade,
                            click: () => {
                                const data = this.getProtyleAndBlockElement(element);
                                if (data) {
                                    turnsIntoTransaction({
                                        protyle: data.protyle,
                                        selectsElement: [data.blockElement],
                                        type: "Blocks2Hs",
                                        level: currentLevel + 1
                                    });
                                }
                            }
                        }).element);
                    }

                    // 带子标题转换
                    this.selectHeading(id);
                    checkFold(id, (zoomIn) => {
                        const action = isPhablet() ? Constants.CB_GET_HL : Constants.CB_GET_FOCUS;
                        openFileById({
                            app: this.app,
                            id,
                            scrollPosition: "start",
                            action: zoomIn ? [action, Constants.CB_GET_ALL, Constants.CB_GET_HTML, Constants.CB_GET_OUTLINE] : [action, Constants.CB_GET_OUTLINE, Constants.CB_GET_SETID, Constants.CB_GET_CONTEXT, Constants.CB_GET_HTML],
                        });
                    });
                    const headingSubMenu = [];
                    if (currentLevel !== 1) {
                        headingSubMenu.push(this.genHeadingTransform(id, 1));
                    }
                    if (currentLevel !== 2) {
                        headingSubMenu.push(this.genHeadingTransform(id, 2));
                    }
                    if (currentLevel !== 3) {
                        headingSubMenu.push(this.genHeadingTransform(id, 3));
                    }
                    if (currentLevel !== 4) {
                        headingSubMenu.push(this.genHeadingTransform(id, 4));
                    }
                    if (currentLevel !== 5) {
                        headingSubMenu.push(this.genHeadingTransform(id, 5));
                    }
                    if (currentLevel !== 6) {
                        headingSubMenu.push(this.genHeadingTransform(id, 6));
                    }

                    if (headingSubMenu.length > 0) {
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "tWithSubtitle",
                            type: "submenu",
                            icon: "iconRefresh",
                            label: window.siyuan.languages.tWithSubtitle,
                            submenu: headingSubMenu
                        }).element);
                    }

                    const rootID = this.blockId;
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "headingBatch",
                        icon: "iconHeadings",
                        label: window.siyuan.languages.headingBatch,
                        click: () => {
                            const protyle = getAllModels().editor.find(item =>
                                item.editor.protyle.block.rootID === rootID)?.editor.protyle;
                            if (canBatchConvertHeadings(protyle, rootID, this.isPreview)) {
                                void showHeadingBatchDialog(protyle, () => rootID === this.blockId &&
                                    canBatchConvertHeadings(protyle, rootID, this.isPreview) && protyle.element.isConnected);
                            }
                        }
                    }).element);
                    window.siyuan.menus.menu.append(new MenuItem({id: "separator_1", type: "separator"}).element);

                    // 在前面插入同级标题
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "insertSameLevelHeadingBefore",
                        icon: "iconBefore",
                        label: window.siyuan.languages.insertSameLevelHeadingBefore,
                        click: () => {
                            const data = this.getProtyleAndBlockElement(element);
                            if (!data) {
                                return;
                            }
                            const newId = Lute.NewNodeID();
                            const html = `<div data-subtype="h${currentLevel}" data-node-id="${newId}" data-type="NodeHeading" class="h${currentLevel}"><div contenteditable="true" spellcheck="false"><wbr></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
                            const previousID = data.blockElement.previousElementSibling?.getAttribute("data-node-id");
                            data.blockElement.insertAdjacentHTML("beforebegin", html);
                            const newElement = data.blockElement.previousElementSibling;
                            newElement.scrollIntoView();
                            focusByWbr(newElement, document.createRange());
                            transaction(data.protyle, [{
                                action: "insert",
                                data: html,
                                id: newId,
                                previousID,
                                parentID: data.blockElement.parentElement.getAttribute("data-node-id") || data.protyle.block.parentID,
                            }], [{
                                action: "delete",
                                id: newId
                            }]);
                        }
                    }).element);

                    // 在后面插入同级标题
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "insertSameLevelHeadingAfter",
                        icon: "iconAfter",
                        label: window.siyuan.languages.insertSameLevelHeadingAfter,
                        click: () => {
                            fetchPost("/api/block/getHeadingDeleteTransaction", {
                                id,
                            }, (deleteResponse) => {
                                const data = this.getProtyleAndBlockElement(element);
                                if (!data || !deleteResponse.data?.doOperations?.length) {
                                    return;
                                }
                                const previousID = deleteResponse.data.doOperations[deleteResponse.data.doOperations.length - 1].id;

                                const newId = Lute.NewNodeID();
                                const html = `<div data-subtype="h${currentLevel}" data-node-id="${newId}" data-type="NodeHeading" class="h${currentLevel}"><div contenteditable="true" spellcheck="false"><wbr></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
                                const previousElement = data.protyle.wysiwyg.element.querySelector(`[data-node-id="${previousID}"]`);
                                if (previousElement) {
                                    previousElement.insertAdjacentHTML("afterend", html);
                                    const newElement = previousElement.nextElementSibling;
                                    newElement.scrollIntoView();
                                    focusByWbr(newElement, document.createRange());
                                }
                                transaction(data.protyle, [{
                                    action: "insert",
                                    data: html,
                                    id: newId,
                                    previousID,
                                }], [{
                                    action: "delete",
                                    id: newId
                                }]);
                            });
                        }
                    }).element);

                    // 添加子标题
                    if (currentLevel < 6) { // 只有当前级别小于6时才能添加子标题
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "addChildHeading",
                            icon: "iconAdd",
                            label: window.siyuan.languages.addChildHeading,
                            click: () => {
                                fetchPost("/api/block/getHeadingDeleteTransaction", {
                                    id,
                                }, (deleteResponse) => {
                                    if (!deleteResponse.data?.doOperations?.length || !deleteResponse.data?.undoOperations) {
                                        return;
                                    }
                                    let previousID = deleteResponse.data.doOperations[deleteResponse.data.doOperations.length - 1].id;
                                    deleteResponse.data.undoOperations.find((operationsItem, index: number) => {
                                        if (typeof operationsItem.data !== "string") {
                                            return false;
                                        }
                                        const startIndex = operationsItem.data.indexOf(' data-subtype="h');
                                        if (index > 0 && startIndex > -1 && startIndex < 260 && parseInt(operationsItem.data.substring(startIndex + 16, startIndex + 17)) === currentLevel + 1) {
                                            previousID = deleteResponse.data.undoOperations[index - 1].id;
                                            return true;
                                        }
                                    });


                                    const data = this.getProtyleAndBlockElement(element);
                                    if (!data) {
                                        return;
                                    }
                                    const newId = Lute.NewNodeID();
                                    const html = `<div data-subtype="h${currentLevel + 1}" data-node-id="${newId}" data-type="NodeHeading" class="h${currentLevel + 1}"><div contenteditable="true" spellcheck="false"><wbr></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
                                    const previousElement = data.protyle.wysiwyg.element.querySelector(`[data-node-id="${previousID}"]`);
                                    if (previousElement) {
                                        previousElement.insertAdjacentHTML("afterend", html);
                                        const newElement = previousElement.nextElementSibling;
                                        newElement.scrollIntoView();
                                        focusByWbr(newElement, document.createRange());
                                    }
                                    transaction(data.protyle, [{
                                        action: "insert",
                                        data: html,
                                        id: newId,
                                        previousID,
                                    }], [{
                                        action: "delete",
                                        id: newId
                                    }]);
                                });
                            }
                        }).element);
                    }

                    window.siyuan.menus.menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
                }

                // 复制带子标题
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "copyHeadings1",
                    icon: "iconCopy",
                    label: `${window.siyuan.languages.copy} ${window.siyuan.languages.headings1}`,
                    click: () => {
                        const data = this.getProtyleAndBlockElement(element);
                        fetchPost("/api/block/getHeadingChildrenDOM", {
                            id,
                            removeFoldAttr: false
                        }, async (response) => {
                            await writeBlockDOMClipboard(data.protyle.lute, response.data);
                        });
                    }
                }).element);

                if (!window.siyuan.config.readonly) {
                    // 剪切带子标题
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "cutHeadings1",
                        icon: "iconCut",
                        label: `${window.siyuan.languages.cut} ${window.siyuan.languages.headings1}`,
                        click: () => {
                            const data = this.getProtyleAndBlockElement(element);
                            fetchPost("/api/block/getHeadingChildrenDOM", {
                                id,
                                removeFoldAttr: false
                            }, (response) => {
                                fetchPost("/api/block/getHeadingDeleteTransaction", {
                                    id,
                                }, async (deleteResponse) => {
                                    const headingTransaction: {doOperations: IOperation[], undoOperations: IOperation[]} = deleteResponse.data;
                                    const deletedIDs = headingTransaction.doOperations.map(
                                        (operation: IOperation) => operation.id);
                                    if (!await confirmBlockRef({
                                        scope: "blocks",
                                        ids: deletedIDs,
                                        deletedIDs,
                                        notebook: data.protyle.notebookId,
                                    }, data.protyle)) {
                                        return;
                                    }
                                    if (!data.protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`)) {
                                        return;
                                    }
                                    if (!await writeBlockDOMClipboard(data.protyle.lute, response.data)) {
                                        return;
                                    }
                                    if (!data.protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`)) {
                                        return;
                                    }
                                    headingTransaction.doOperations.forEach((operation: IOperation) => {
                                        data.protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${operation.id}"]`).forEach((itemElement: HTMLElement) => {
                                            itemElement.remove();
                                        });
                                    });
                                    if (data.protyle.wysiwyg.element.childElementCount === 0) {
                                        const newID = Lute.NewNodeID();
                                        const emptyElement = genEmptyElement(false, false, newID);
                                        data.protyle.wysiwyg.element.insertAdjacentElement("afterbegin", emptyElement);
                                        headingTransaction.doOperations.push({
                                            action: "insert",
                                            data: emptyElement.outerHTML,
                                            id: newID,
                                            parentID: data.protyle.block.parentID
                                        });
                                        headingTransaction.undoOperations.push({
                                            action: "delete",
                                            id: newID,
                                        });
                                        focusBlock(emptyElement);
                                    }
                                    transaction(data.protyle, headingTransaction.doOperations, headingTransaction.undoOperations);
                                });
                            });
                        }
                    }).element);

                    // 删除
                    window.siyuan.menus.menu.append(new MenuItem({
                        id: "deleteHeadings1",
                        icon: "iconTrashcan",
                        label: `${window.siyuan.languages.delete} ${window.siyuan.languages.headings1}`,
                        click: () => {
                            const data = this.getProtyleAndBlockElement(element);
                            fetchPost("/api/block/getHeadingDeleteTransaction", {
                                id,
                            }, async (response) => {
                                const headingTransaction: {doOperations: IOperation[], undoOperations: IOperation[]} = response.data;
                                const deletedIDs = headingTransaction.doOperations.map((operation: IOperation) => operation.id);
                                if (!await confirmBlockRef({
                                    scope: "blocks",
                                    ids: deletedIDs,
                                    deletedIDs,
                                    notebook: data.protyle.notebookId,
                                }, data.protyle)) {
                                    return;
                                }
                                if (!data.protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`)) {
                                    return;
                                }
                                headingTransaction.doOperations.forEach((operation: IOperation) => {
                                    data.protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${operation.id}"]`).forEach((itemElement: HTMLElement) => {
                                        itemElement.remove();
                                    });
                                });
                                if (data.protyle.wysiwyg.element.childElementCount === 0) {
                                    const newID = Lute.NewNodeID();
                                    const emptyElement = genEmptyElement(false, false, newID);
                                    data.protyle.wysiwyg.element.insertAdjacentElement("afterbegin", emptyElement);
                                    headingTransaction.doOperations.push({
                                        action: "insert",
                                        data: emptyElement.outerHTML,
                                        id: newID,
                                        parentID: data.protyle.block.parentID
                                    });
                                    headingTransaction.undoOperations.push({
                                        action: "delete",
                                        id: newID,
                                    });
                                    focusBlock(emptyElement);
                                }
                                transaction(data.protyle, headingTransaction.doOperations, headingTransaction.undoOperations);
                            });
                        }
                    }).element);
                }
                window.siyuan.menus.menu.append(new MenuItem({id: "separator_3", type: "separator"}).element);

                // 展开子标题
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "expandChildHeading",
                    icon: "iconExpand",
                    label: window.siyuan.languages.expandChildHeading,
                    accelerator: "⌘" + window.siyuan.languages.clickArrow,
                    click: () => this.collapseChildren(element, true)
                }).element);

                // 折叠子标题
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "foldChildHeading",
                    icon: "iconContract",
                    label: window.siyuan.languages.foldChildHeading,
                    accelerator: "⌘" + window.siyuan.languages.clickArrow,
                    click: () => this.collapseChildren(element, false)
                }).element);

                // 展开同级标题
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "expandSameLevelHeading",
                    icon: "iconExpand",
                    label: window.siyuan.languages.expandSameLevelHeading,
                    accelerator: "⌥" + window.siyuan.languages.clickArrow,
                    click: () => this.collapseSameLevel(element, true)
                }).element);

                // 折叠同级标题
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "foldSameLevelHeading",
                    icon: "iconContract",
                    label: window.siyuan.languages.foldSameLevelHeading,
                    accelerator: "⌥" + window.siyuan.languages.clickArrow,
                    click: () => this.collapseSameLevel(element, false)
                }).element);

                // 全部展开
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "expandAll",
                    icon: "iconExpand",
                    label: window.siyuan.languages.expandAll,
                    click: () => this.setAllExpanded(true)
                }).element);

                // 全部折叠
                window.siyuan.menus.menu.append(new MenuItem({
                    id: "foldAll",
                    icon: "iconContract",
                    label: window.siyuan.languages.foldAll,
                    click: () => this.setAllExpanded(false)
                }).element);

                const rect = element.getBoundingClientRect();
                session.show(() => window.siyuan.menus.menu.popup({
                    x: event.clientX,
                    y: rect.bottom,
                    h: rect.height,
                }));

            },
        });
    }

    private getProtyleAndBlockElement(element: HTMLElement) {
        const id = element.getAttribute("data-node-id");
        let protyle: IProtyle;
        let blockElement: HTMLElement;
        getAllModels().editor.find(editItem => {
            if (editItem.editor.protyle.block.rootID === this.blockId) {
                protyle = editItem.editor.protyle;
                blockElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`);
                return true;
            }
        });

        if (!protyle || !blockElement) {
            return;
        }
        return {
            protyle, blockElement
        };
    }

    /**
     * 生成标题级别转换菜单项
     */
    private genHeadingTransform(id: string, level: number) {
        return {
            id: "heading" + level,
            iconHTML: "",
            icon: "iconHeading" + level,
            label: window.siyuan.languages["heading" + level],
            click: () => {
                let protyle: IProtyle;
                getAllModels().editor.find(editItem => {
                    if (editItem.editor.protyle.block.rootID === this.blockId) {
                        protyle = editItem.editor.protyle;
                        return true;
                    }
                });

                if (!protyle) {
                    return;
                }

                fetchPost("/api/block/getHeadingLevelTransaction", {
                    id,
                    level
                }, (response) => {
                    if (!response.data?.doOperations?.length) {
                        return;
                    }
                    applyHeadingLevelUpdates(protyle, response.data.doOperations, mathRender);
                    const focusElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`);
                    if (focusElement) {
                        focusElement.scrollIntoView({behavior: "smooth", block: "center"});
                    }
                    const childUpdateOperations = getHeadingLevelUpdateOperations(response.data.doOperations, new Set([id]));
                    const hasUnfoldOperation = response.data.doOperations.some((operation: IOperation) =>
                        operation.action === "unfoldHeading");
                    transaction(protyle, response.data.doOperations, response.data.undoOperations, hasUnfoldOperation ? {
                        callback() {
                            applyHeadingLevelUpdates(protyle, childUpdateOperations, mathRender);
                        }
                    } : undefined);
                });
            }
        };
    }
}
