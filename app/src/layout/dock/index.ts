import {setStorageVal, updateHotkeyTip} from "../../protyle/util/compatibility";
import {Layout} from "../index";
import {isAbove} from "../../util/zIndex";
import {Wnd} from "../Wnd";
import {Tab} from "../Tab";
import {Files} from "./Files";
import {Outline} from "./Outline";
import {getAllModels, getAllTabs} from "../getAll";
import {Bookmark} from "./Bookmark";
import {PreRef} from "./PreRef";
import {Tag} from "./Tag";
import {Graph} from "./Graph";
import {Model} from "../Model";
import {adjustLayout, getWndByLayout, saveLayout, setPanelFocus} from "../util";
import {getDockByType, resizeTabs, setTabPosition} from "../tabUtil";
import {Inbox} from "./Inbox";
import {Protyle} from "../../protyle";
import {Backlink} from "./Backlink";
import {AgentChat} from "./agent/AgentChat";
import {adjustDockPadding, resetFloatDockSize} from "./util";
import {hasClosestByClassName} from "../../protyle/util/hasClosest";
import type {App} from "../../index";
import {Plugin} from "../../plugin";
import {Custom} from "./Custom";
import {clearBeforeResizeTop, recordBeforeResizeTop} from "../../protyle/util/resize";
import {Constants} from "../../constants";
import {
    type IPluginDockPlacementState,
    updatePluginDockPlacements,
    updatePluginDockShowStates,
} from "./pluginDockState";
import {getDockHotkey} from "./hotkey";
import {resolveDockPanelVisibility} from "./panelVisibility";
import {syncDockEntryOrders} from "../../config/entryVisibility/runtime";
import {isWindow} from "../../util/functions";
import {bindPanelTransitionGuard} from "../../util/panelTransition";
import {isTouchHoverInput} from "../../util/hoverInput";
import {getDockBarWidth, isDockBarPointerOver, setDockBarHover, setDockBarPointerOver,
    syncDockBarVisibility} from "./barVisibility";

const TYPES = ["file", "outline", "inbox", "bookmark", "tag", "graph", "globalGraph", "backlink", "preRef", "agentChat"];
const DEFAULT_DOCK_SIZE = 232;
const WIDE_DOCK_SIZE = 320;
const WIDE_DOCK_TYPES = ["graph", "globalGraph", "backlink", "inbox"];
type TDockTabData = Config.IUILayoutDockTab & {entryId?: string};

export class Dock {
    public elements: HTMLElement[];
    public layout: Layout;
    private position: TDockPosition;
    private app: App;
    public resizeElement: HTMLElement;
    public pin = true;
    public data: { [key in TDock | string]?: Model | boolean };
    private hideResizeTimeout: number;
    private showDockTimeout = 0;
    private hideDockTimeout = 0;
    private panelVisible = true;
    private collapsedPanelSize = "";
    private responsiveFloating = false;
    private responsiveManualOverride = false;
    private initializing = true;

    constructor(options: {
        app: App,
        data: {
            pin: boolean,
            data: Config.IUILayoutDockTab[][]
        },
        position: TDockPosition
    }) {
        switch (options.position) {
            case "Left":
                this.layout = window.siyuan.layout.layout.children[0].children[0] as Layout;
                this.resizeElement = this.layout.element.nextElementSibling as HTMLElement;
                this.layout.element.classList.add("layout__dockl");
                this.layout.element.insertAdjacentHTML("beforeend", '<div class="layout__dockresize layout__dockresize--lr"></div>');
                this.elements = Array.from(document.querySelectorAll(`#dock${options.position} .dock__items`));
                break;
            case "Right":
                this.layout = window.siyuan.layout.layout.children[0].children[2] as Layout;
                this.resizeElement = this.layout.element.previousElementSibling as HTMLElement;
                this.layout.element.classList.add("layout__dockr");
                this.layout.element.insertAdjacentHTML("beforeend", '<div class="layout__dockresize layout__dockresize--lr"></div>');
                this.elements = Array.from(document.querySelectorAll(`#dock${options.position} .dock__items`));
                break;
            case "Bottom":
                this.layout = window.siyuan.layout.layout.children[1] as Layout;
                this.resizeElement = this.layout.element.previousElementSibling as HTMLElement;
                this.layout.element.classList.add("layout__dockb");
                this.layout.element.insertAdjacentHTML("beforeend", '<div class="layout__dockresize"></div>');
                this.elements = [document.getElementById("dockLeft").lastElementChild as HTMLElement, document.getElementById("dockRight").lastElementChild as HTMLElement];
                break;
        }
        this.app = options.app;
        this.position = options.position;
        this.pin = options.data.pin;
        // 浮动面板完成定位前保持隐藏，避免恢复内容时覆盖启动遮罩。
        if (!this.pin) {
            this.layout.element.style.opacity = "0";
        }
        bindPanelTransitionGuard(this.layout.element, () => this.isFloating());
        this.data = {};
        if (options.data.data[0]) {
            this.genButton(options.data.data[0], 0);
        }
        if (options.data.data[1]) {
            this.genButton(options.data.data[1], 1);
        }
        const activeElements = [this.elements[0].querySelector(".dock__item--active"),
            this.elements[1].querySelector(".dock__item--active")];
        // 初始化文件树
        const fileElement = document.querySelector('.dock__item[data-type="file"]');
        if (fileElement && !fileElement.classList.contains("dock__item--active") &&
            (this.elements[0].contains(fileElement) || this.elements[1].contains(fileElement))) {
            this.toggleModel("file", true, false, false, false, false);
            this.toggleModel("file", false, false, false, false, false);
        }

        if (!activeElements[0] && !activeElements[1]) {
            this.resizeElement.classList.add("fn__none");
            // 如果没有打开的侧栏，隐藏 layout 的子元素
            if (this.layout.children.length > 1) {
                this.layout.children.forEach(child => {
                    child.element.classList.add("fn__none");
                });
                this.layout.children[0].element.nextElementSibling?.classList.add("fn__none");
            }
        } else {
            activeElements.forEach(item => {
                if (item) {
                    this.toggleModel(item.getAttribute("data-type") as TDock, true, false, false, false, false);
                }
            });
        }
        if (this.position !== "Bottom") {
            this.elements[0].parentElement.addEventListener("mousedown", (event: MouseEvent) => {
                // 按压图标栏即视为指针在栏上，收起面板时不隐藏停靠栏。
                setDockBarPointerOver(this.elements[0].parentElement, true);
                const item = hasClosestByClassName(event.target as HTMLElement, "dock__item");
                if (!item || !item.getAttribute("data-type")) {
                    return;
                }
                const documentSelf = document;
                documentSelf.ondragstart = () => false;
                let ghostElement: HTMLElement;
                let selectItem: HTMLElement;
                const moveItem = document.createElement("span");
                moveItem.classList.add("dock__item", "fn__none");
                moveItem.style.background = "var(--b3-theme-primary-light)";
                moveItem.innerHTML = "<svg></svg>";
                moveItem.id = "dockMoveItem";
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    if (window.siyuan.config.readonly ||
                        Math.abs(moveEvent.clientY - event.clientY) < Constants.SIZE_DRAG_THRESHOLD &&
                        Math.abs(moveEvent.clientX - event.clientX) < Constants.SIZE_DRAG_THRESHOLD) {
                        return;
                    }
                    moveEvent.preventDefault();
                    moveEvent.stopPropagation();
                    if (!ghostElement) {
                        document.querySelectorAll(".dock__split").forEach((splitItem: HTMLElement) => {
                            splitItem.style.setProperty("display", "block", "important");
                        });
                        item.style.opacity = "0.38";
                        ghostElement = item.cloneNode(true) as HTMLElement;
                        ghostElement.setAttribute("data-ghost-type", "dock");
                        this.elements[0].parentElement.append(ghostElement);
                        ghostElement.setAttribute("id", "dragGhost");
                        ghostElement.setAttribute("style", `pointer-events: none;background-color:var(--b3-theme-background-light);position: fixed; top: ${event.clientY}px; left: ${event.clientX}px; z-index:999997;`);
                    }

                    ghostElement.style.top = (moveEvent.clientY - 21) + "px";
                    ghostElement.style.left = (moveEvent.clientX - 21) + "px";

                    const targetItem = hasClosestByClassName(moveEvent.target as HTMLElement, "dock__item") ||
                        hasClosestByClassName(moveEvent.target as HTMLElement, "dock__split") as HTMLElement ||
                        hasClosestByClassName(moveEvent.target as HTMLElement, "dock__item--space") as HTMLElement;
                    if (targetItem && selectItem && targetItem === selectItem) {
                        if (selectItem.classList.contains("dock__item--space") ||
                            selectItem.classList.contains("dock__split")) {
                            const selectRect = selectItem.getBoundingClientRect();
                            if (moveEvent.clientY > selectRect.top + selectRect.height / 2) {
                                if (selectItem.nextElementSibling && item === selectItem.nextElementSibling.firstElementChild) {
                                    moveItem.classList.add("fn__none");
                                } else {
                                    selectItem.nextElementSibling.insertAdjacentElement("afterbegin", moveItem);
                                    moveItem.classList.remove("fn__none");
                                }
                            } else {
                                if (selectItem.nextElementSibling && item === selectItem.previousElementSibling.lastElementChild) {
                                    moveItem.classList.add("fn__none");
                                } else {
                                    selectItem.previousElementSibling.insertAdjacentElement("beforeend", moveItem);
                                    moveItem.classList.remove("fn__none");
                                }
                            }
                        } else if (selectItem.classList.contains("dock__item")) {
                            const selectRect = selectItem.getBoundingClientRect();
                            if (selectRect.top + selectRect.height / 2 > moveEvent.clientY) {
                                if (item.nextElementSibling && item.nextElementSibling === selectItem) {
                                    moveItem.classList.add("fn__none");
                                } else {
                                    moveItem.classList.remove("fn__none");
                                    selectItem.before(moveItem);
                                }
                            } else {
                                if (item.previousElementSibling && item.previousElementSibling === selectItem) {
                                    moveItem.classList.add("fn__none");
                                } else {
                                    moveItem.classList.remove("fn__none");
                                    selectItem.after(moveItem);
                                }
                            }
                        }
                        return;
                    }
                    if (!targetItem || targetItem.style.position === "fixed" || (targetItem === item) || targetItem.id === "dockMoveItem") {
                        if (targetItem && targetItem === item) {
                            moveItem.classList.add("fn__none");
                        }
                        return;
                    }
                    selectItem = targetItem;
                };

                documentSelf.onmouseup = () => {
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    ghostElement?.remove();
                    document.querySelectorAll(".dock__split").forEach((splitItem: HTMLElement) => {
                        splitItem.style.removeProperty("display");
                    });
                    if (item.style.opacity !== "0.38") {
                        return;
                    }
                    item.style.opacity = "";
                    if (!moveItem.classList.contains("fn__none")) {
                        let dock;
                        if (window.siyuan.layout.leftDock.elements[0].contains(moveItem) ||
                            window.siyuan.layout.leftDock.elements[1].contains(moveItem)) {
                            dock = window.siyuan.layout.leftDock;
                        } else if (window.siyuan.layout.rightDock.elements[0].contains(moveItem) ||
                            window.siyuan.layout.rightDock.elements[1].contains(moveItem)) {
                            dock = window.siyuan.layout.rightDock;
                        } else if (window.siyuan.layout.bottomDock.elements[0].contains(moveItem) ||
                            window.siyuan.layout.bottomDock.elements[1].contains(moveItem)) {
                            dock = window.siyuan.layout.bottomDock;
                        }
                        dock.add(dock.elements[0].contains(moveItem) ? 0 : 1,
                            item, moveItem.previousElementSibling?.getAttribute("data-type"));
                    }
                    moveItem.remove();
                };
            });
        }

        this.layout.element.addEventListener("mouseenter", () => {
            this.showDockByHover();
        });
        this.layout.element.addEventListener("mouseleave", (event: MouseEvent & { toElement: HTMLElement }) => {
            if (event.buttons !== 0 || !this.isFloating() || event.toElement?.classList.contains("b3-menu") ||
                event.toElement?.classList.contains("tooltip")) {
                return;
            }
            if (this.position !== "Bottom" && event.relatedTarget instanceof Node &&
                this.elements[0].parentElement.contains(event.relatedTarget)) {
                return;
            }
            if (this.position === "Bottom" && event.clientY > window.innerHeight - 73) {
                return;
            }
            this.hideDockByHover();
        });

        this.layout.element.querySelector(".layout__dockresize").addEventListener("mousedown", (event: MouseEvent) => {
            const documentSelf = document;
            const direction = this.position === "Bottom" ? "tb" : "lr";
            const x = event[direction === "lr" ? "clientX" : "clientY"];
            const currentSize = direction === "lr" ? this.layout.element.clientWidth : this.layout.element.clientHeight;
            let responsiveResizePrepared = false;
            documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                moveEvent.preventDefault();
                moveEvent.stopPropagation();
                let currentNowSize;
                if (this.position === "Left") {
                    currentNowSize = (currentSize + (moveEvent.clientX - x));
                } else if (this.position === "Right") {
                    currentNowSize = (currentSize + (x - moveEvent.clientX));
                } else {
                    currentNowSize = (currentSize + (x - moveEvent.clientY));
                }
                currentNowSize = Math.max(direction === "lr" ? this.getResponsiveMinimumSize() : 64, currentNowSize);
                if (currentNowSize === currentSize && !responsiveResizePrepared) {
                    return;
                }
                if (!responsiveResizePrepared) {
                    this.prepareForManualResize();
                    responsiveResizePrepared = true;
                }
                this.layout.element.style[direction === "lr" ? "width" : "height"] = currentNowSize + "px";
            };

            documentSelf.onmouseup = () => {
                documentSelf.onmousemove = null;
                documentSelf.onmouseup = null;
                documentSelf.ondragstart = null;
                documentSelf.onselectstart = null;
                documentSelf.onselect = null;
                this.setSize();
                [...this.elements[0].querySelectorAll(".dock__item--active"), ...this.elements[1].querySelectorAll(".dock__item--active")].forEach(item => {
                    const customModel = this.data[item.getAttribute("data-type") as TDock];
                    if (customModel && customModel instanceof Custom && customModel.resize) {
                        customModel.resize();
                    }
                });
            };
        });

        if (window.siyuan.config.uiLayout.hideDock) {
            this.elements[0].parentElement.classList.add("fn__none");
        }
        if (!this.pin) {
            setTimeout(() => {
                this.resetDockPosition(false);
                this.hideDock(true);
                this.layout.element.classList.add("layout--float");
                this.resizeElement.classList.add("fn__none");
                this.initializing = false;
            });   // 需等待所有 Dock 初始化完成后才有稳定布局，才可进行定位
        } else {
            this.initializing = false;
        }
    }

    public isFloating() {
        return !this.pin || this.responsiveFloating;
    }

    public isResponsiveFloating() {
        return this.responsiveFloating;
    }

    public hasResponsiveManualOverride() {
        return this.responsiveManualOverride;
    }

    public clearResponsiveManualOverride() {
        this.responsiveManualOverride = false;
    }

    public setResponsiveFloating(value: boolean, preferredSize: number) {
        const responsiveFloating = value && this.position !== "Bottom" && this.pin;
        if (this.responsiveFloating === responsiveFloating) {
            return false;
        }
        this.restoreResponsivePreferredSize(preferredSize);
        this.responsiveFloating = responsiveFloating;
        this.applyFloatingState(false, preferredSize);
        return true;
    }

    public adjustResponsiveCenterLayout() {
        adjustLayout(window.siyuan.layout.centerLayout);
    }

    public prepareForManualResize() {
        if (this.position === "Bottom") {
            return;
        }
        this.responsiveManualOverride = true;
        this.restoreResponsivePreferredSize();
    }

    public getResponsivePreferredSize() {
        const isBottom = this.position === "Bottom";
        if (!isBottom) {
            const responsiveWidth = parseInt(this.layout.element.getAttribute(Constants.ATTRIBUTE_DOCK_WIDTH));
            if (responsiveWidth > 0) {
                return responsiveWidth;
            }
        }
        const dimension = isBottom ? "height" : "width";
        const styleSize = parseInt(this.layout.element.style[dimension]);
        if (styleSize > 0) {
            return styleSize;
        }
        const clientSize = isBottom ? this.layout.element.clientHeight : this.layout.element.clientWidth;
        return clientSize || this.getMaxSize();
    }

    public getResponsiveMinimumSize() {
        if (this.position === "Bottom") {
            return 64;
        }
        const widePanel = Array.from(this.layout.element.querySelectorAll(".file-tree")).find((item) => {
            return (item.classList.contains("sy__backlink") || item.classList.contains("sy__graph") ||
                item.classList.contains("sy__globalGraph") || item.classList.contains("sy__inbox")) &&
                !item.classList.contains("fn__none") && !hasClosestByClassName(item, "fn__none");
        });
        return widePanel ? WIDE_DOCK_SIZE : DEFAULT_DOCK_SIZE;
    }

    private ensureMinimumWidth() {
        if (this.position === "Bottom" || !this.isPanelVisible()) {
            return;
        }
        const minimumWidth = this.getResponsiveMinimumSize();
        // 使用未受响应式压缩的宽度，保留用户设置的更大宽度。
        if (this.getResponsivePreferredSize() < minimumWidth) {
            this.restoreResponsivePreferredSize(minimumWidth);
            // 新面板需要更多空间时，允许响应式布局重新决定是否悬浮。
            this.clearResponsiveManualOverride();
        }
    }

    public isPanelVisible() {
        return this.panelVisible && this.hasActive();
    }

    public getCollapsedPanelSize() {
        return this.panelVisible || !this.collapsedPanelSize ? undefined : this.collapsedPanelSize;
    }

    public togglePanel(visible?: boolean) {
        const hasActive = this.hasActive();
        const resolution = resolveDockPanelVisibility(this.panelVisible, hasActive, visible);
        if (!hasActive) {
            // 空面板不保留隐藏状态，后续打开工具时应正常显示
            this.panelVisible = resolution.storedVisible;
            this.collapsedPanelSize = "";
            this.layout.element.classList.remove("fn__none");
            this.resizeElement.classList.add("fn__none");
            syncDockBarVisibility();
            return false;
        }

        if (!resolution.changed) {
            return resolution.visible;
        }

        if (!resolution.visible) {
            const fullscreenElement = this.layout.element.querySelector(".fullscreen");
            if (fullscreenElement && fullscreenElement.clientHeight > 0) {
                return true;
            }
        }
        const hadPanelFocus = Boolean(this.layout.element.querySelector(".layout__tab--active") ||
            document.activeElement && this.layout.element.contains(document.activeElement));
        if (!this.isFloating()) {
            recordBeforeResizeTop();
        }
        if (!resolution.visible) {
            this.collapsedPanelSize = this.getCurrentLayoutSize();
        } else {
            this.collapsedPanelSize = "";
        }
        this.panelVisible = resolution.storedVisible;
        this.layout.element.classList.toggle("fn__none", !resolution.visible);
        if (resolution.visible) {
            this.ensureMinimumWidth();
        }
        if (resolution.visible && !this.isFloating()) {
            adjustLayout();
            this.resizeElement.classList.remove("fn__none");
        } else {
            this.resizeElement.classList.add("fn__none");
        }
        if (!resolution.visible) {
            this.clearDockHoverTimeout();
            if (this.position === "Left" || this.position === "Right") {
                setDockBarHover(this.elements[0].parentElement, false);
            }
            window.clearTimeout(this.hideResizeTimeout);
            if (document.activeElement && this.layout.element.contains(document.activeElement)) {
                (document.activeElement as HTMLElement).blur();
            }
            if (hadPanelFocus) {
                const centerWnd = window.siyuan.layout.centerLayout && getWndByLayout(window.siyuan.layout.centerLayout);
                if (centerWnd) {
                    setPanelFocus(centerWnd.element.firstElementChild, false);
                } else {
                    document.querySelectorAll(".layout__tab--active").forEach(item => {
                        item.classList.remove("layout__tab--active");
                    });
                    document.querySelectorAll(".dock__item--activefocus").forEach(item => {
                        item.classList.remove("dock__item--activefocus");
                    });
                }
            }
        }
        syncDockBarVisibility();
        resizeTabs(false);
        setTabPosition(true);
        if (resolution.visible) {
            this.showDockAfterResponsiveLayout();
        }
        return this.isPanelVisible();
    }

    private showDockAfterResponsiveLayout() {
        // 响应式布局完成后展示主动打开的浮动面板。
        requestAnimationFrame(() => this.showDock());
    }

    public togglePin() {
        if (this.responsiveFloating) {
            this.responsiveFloating = false;
            this.responsiveManualOverride = true;
        } else {
            this.pin = !this.pin;
            this.responsiveManualOverride = this.pin;
        }
        this.restoreResponsivePreferredSize();
        this.applyFloatingState(true);
    }

    private applyFloatingState(isSaveLayout: boolean, preferredSize?: number) {
        this.clearDockHoverTimeout();
        window.clearTimeout(this.hideResizeTimeout);
        const hasActive = this.hasActive();
        this.resetDockPosition(hasActive, preferredSize);
        this.layout.element.style.opacity = "";
        if (this.isFloating()) {
            this.resizeElement.classList.add("fn__none");
            this.hideDock(true, preferredSize);
        } else {
            this.layout.element.style.transform = "";
            this.layout.element.removeAttribute("data-temp");
            this.layout.element.style.zIndex = "";
            if (hasActive && this.panelVisible) {
                this.resizeElement.classList.remove("fn__none");
            }
        }
        this.layout.element.classList.toggle("layout--float", this.isFloating());
        if (this.isFloating() && this.layout.element.querySelector(".fullscreen")) {
            this.showDock(true);
        }
        if (!hasActive && !this.isFloating()) {
            this.layout.element.style[this.position === "Bottom" ? "height" : "width"] = "0px";
        }
        syncDockBarVisibility();
        resizeTabs(isSaveLayout);
        setTabPosition(true);
    }

    private restoreResponsivePreferredSize(preferredSize?: number) {
        if (this.position === "Bottom") {
            return;
        }
        const responsiveWidth = typeof preferredSize === "number" && preferredSize > 0 ? preferredSize :
            parseInt(this.layout.element.getAttribute(Constants.ATTRIBUTE_DOCK_WIDTH));
        this.layout.element.style.maxWidth = "";
        this.layout.element.removeAttribute(Constants.ATTRIBUTE_DOCK_WIDTH);
        if (responsiveWidth > 0) {
            this.layout.element.style.width = responsiveWidth + "px";
        }
    }

    private resetDockPosition(show: boolean, preferredSize?: number) {
        const size = typeof preferredSize === "number" && preferredSize > 0 ? preferredSize : this.getCurrentSize();
        if (this.position === "Left") {
            this.layout.element.setAttribute("style", `${show ? "margin-right: var(--b3-layout-space);" : ""}width:${size}px;opacity:${show ? 1 : 0};min-height:8px;`);
        } else if (this.position === "Right") {
            this.layout.element.setAttribute("style", `${show ? "margin-left: var(--b3-layout-space);" : ""}width:${size}px;opacity:${show ? 1 : 0};min-height:8px;`);
        } else {
            this.layout.element.setAttribute("style", `${show ? "margin-top: var(--b3-layout-space);" : ""}height:${size}px;opacity:${show ? 1 : 0};`);
        }
    }

    public showDockByHover() {
        window.clearTimeout(this.hideDockTimeout);
        this.hideDockTimeout = 0;
        const canRevealBar = (this.position === "Left" || this.position === "Right") &&
            window.siyuan.config.appearance?.showFloatingDockBar !== false && window.siyuan.config.uiLayout.hideDock;
        const needsBar = canRevealBar && (!this.elements[0].parentElement.classList.contains("dock--float") ||
            this.elements[0].parentElement.classList.contains("dock--closing"));
        if (isTouchHoverInput() || this.showDockTimeout || !this.isFloating() ||
            !needsBar && (!this.panelVisible || this.layout.element.style.opacity === "1" || canRevealBar && !this.hasActive())) {
            return;
        }
        this.showDockTimeout = window.setTimeout(() => {
            this.showDockTimeout = 0;
            this.showDock();
            if (canRevealBar && window.siyuan.config.appearance?.showFloatingDockBar !== false &&
                window.siyuan.config.uiLayout.hideDock && this.isFloating()) {
                this.layout.element.style.zIndex = (++window.siyuan.zIndex).toString();
                setDockBarHover(this.elements[0].parentElement, true);
            }
        }, Constants.TIMEOUT_DOCK_TOGGLE);
    }

    public hideDockByHover() {
        window.clearTimeout(this.showDockTimeout);
        this.showDockTimeout = 0;
        const barVisible = (this.position === "Left" || this.position === "Right") &&
            this.elements[0].parentElement.classList.contains("dock--float");
        if (isTouchHoverInput() || this.hideDockTimeout || !this.isFloating() ||
            !barVisible && (!this.panelVisible || this.layout.element.style.opacity === "0")) {
            return;
        }
        this.hideDockTimeout = window.setTimeout(() => {
            this.hideDockTimeout = 0;
            this.hideDock();
        }, Constants.TIMEOUT_DOCK_TOGGLE);
    }

    public clearDockHoverTimeout() {
        window.clearTimeout(this.showDockTimeout);
        window.clearTimeout(this.hideDockTimeout);
        this.showDockTimeout = 0;
        this.hideDockTimeout = 0;
    }

    public showDock(reset = false) {
        if (!reset) {
            this.clearDockHoverTimeout();
        }
        if (this.initializing || !this.panelVisible || (!reset && (!this.isFloating() || this.layout.element.style.opacity === "1")) ||
            (!this.elements[0].querySelector(".dock__item--active") && !this.elements[1].querySelector(".dock__item--active"))
        ) {
            return;
        }
        if (!reset && (this.position === "Left" || this.position === "Right") &&
            this.layout.element.clientWidth === 0 && this.layout.element.style.width.startsWith("0")) {
            return;
        }
        if (!reset && this.position === "Bottom" &&
            this.layout.element.clientHeight === 0 && this.layout.element.style.height.startsWith("0")) {
            return;
        }
        if ((
            document.querySelector(".b3-dialog") ||
            document.querySelector(".block__popover") ||
            document.querySelector("#commonMenu:not(.fn__none)")
        ) && (
            window.siyuan.layout.leftDock?.layout.element.style.opacity === "1" ||
            window.siyuan.layout.rightDock?.layout.element.style.opacity === "1" ||
            window.siyuan.layout.bottomDock?.layout.element.style.opacity === "1"
        )) {
            return;
        }

        const barElement = this.elements[0].parentElement;
        // 停靠栏已浮出且未在收起时，面板直接从停靠栏右缘展开，避免从窗口外滑入扫过停靠栏造成回缩。
        const showFromBarEdge = !reset && this.position !== "Bottom" &&
            barElement.classList.contains("dock--float") && !barElement.classList.contains("dock--closing") &&
            Number(getComputedStyle(this.layout.element).opacity) < .01;
        if (!reset) {
            if (showFromBarEdge) {
                this.layout.element.style.transition = "none";
                this.layout.element.style.transform = `translateX(${
                    (this.position === "Left" ? 1 : -1) * getDockBarWidth(barElement)}px)`;
                void this.layout.element.offsetWidth;
                this.layout.element.style.transition = "";
            }
            this.layout.element.style.opacity = "1";
        }
        this.layout.element.style.zIndex = (++window.siyuan.zIndex).toString();
        syncDockBarVisibility();
        if (this.position === "Left") {
            this.layout.element.style.transform = `translateX(${getDockBarWidth(this.elements[0].parentElement)}px)`;
        } else if (this.position === "Right") {
            this.layout.element.style.transform = `translateX(-${getDockBarWidth(this.elements[0].parentElement)}px)`;
        } else if (this.position === "Bottom") {
            this.layout.element.style.transform = `translateY(-${document.getElementById("status").offsetHeight}px)`;
            this.layout.element.style.left = (window.siyuan.config.uiLayout.hideDock ? 0 : this.elements[0].clientWidth) + "px";
            this.layout.element.style.right = (window.siyuan.config.uiLayout.hideDock ? 0 : this.elements[1].clientWidth) + "px";
        }
        // 全屏面板以窗口定位，浮动位移保留到退出全屏时恢复。
        const fullscreenElement = this.layout.element.querySelector(".fullscreen");
        if (fullscreenElement && fullscreenElement.clientHeight > 0) {
            this.layout.element.setAttribute("data-temp", this.layout.element.style.transform);
            this.layout.element.style.transform = "none";
            // 窗口控制按钮保持在全屏浮动面板上方。
            if (!document.body.classList.contains("body--mac") && !isWindow()) {
                const zIndex = (++window.siyuan.zIndex).toString();
                document.querySelectorAll<HTMLElement>("#windowControls, #windowControlsLeft").forEach(item => {
                    item.style.zIndex = zIndex;
                });
            }
        }
    }

    public hideDock(reset = false, preferredSize?: number) {
        this.clearDockHoverTimeout();
        // 原生拖拽会触发指针离开事件，拖拽来源所在面板需保持可见以完成放置。
        if (!reset && this.layout.element.querySelector(".sy__file--disablehover, .tag-tree--dragging")) {
            return;
        }
        const barVisible = this.position !== "Bottom" && this.elements[0].parentElement.classList.contains("dock--float");
        if (!reset && (this.layout.element.style.opacity === "0" && !barVisible || !this.isFloating())) {
            return;
        }
        // 关系图全屏不应该退出 & https://github.com/siyuan-note/siyuan/issues/11775
        const fullscreenElement = this.layout.element.querySelector(".fullscreen");
        if (fullscreenElement && fullscreenElement.clientHeight > 0) {
            return;
        }
        // https://github.com/siyuan-note/siyuan/issues/7504
        if (document.activeElement && this.layout.element.contains(document.activeElement) &&
            (document.activeElement.classList.contains("b3-text-field") ||
                (document.activeElement as HTMLElement).getAttribute("contenteditable") === "true")) {
            return;
        }
        const dialogElement = document.querySelector(".b3-dialog") as HTMLElement;
        const blockElement = document.querySelector(".block__popover") as HTMLElement;
        const menuElement = document.querySelector("#commonMenu:not(.fn__none)") as HTMLElement;
        if (!reset && ((dialogElement && isAbove(dialogElement, this.layout.element)) ||  // 文档树上修改 emoji 时
            (blockElement && isAbove(blockElement, this.layout.element)) ||  // 文档树上弹出悬浮层
            (menuElement && isAbove(menuElement, this.layout.element)))  // 面板上弹出菜单时
        ) {
            return;
        }
        const size = typeof preferredSize === "number" && preferredSize > 0 ? preferredSize : this.getCurrentSize();
        if (this.position === "Left") {
            this.layout.element.style.transform = `translateX(-${size + 8}px)`;
        } else if (this.position === "Right") {
            this.layout.element.style.transform = `translateX(${size + 8}px)`;
        } else if (this.position === "Bottom") {
            this.layout.element.style.transform = `translateY(${size + 8}px)`;
        }
        if (reset) {
            return;
        }
        this.layout.element.style.opacity = "0";
        this.elements[0].querySelector(".dock__item--activefocus")?.classList.remove("dock__item--activefocus");
        this.elements[1].querySelector(".dock__item--activefocus")?.classList.remove("dock__item--activefocus");
        this.layout.element.querySelector(".layout__tab--active")?.classList.remove("layout__tab--active");
        if (this.position === "Left" || this.position === "Right") {
            const barElement = this.elements[0].parentElement;
            // 指针仍停在图标栏上时保留临时显示，否则随面板一起滑出。
            setDockBarHover(barElement, isDockBarPointerOver(barElement));
        } else {
            syncDockBarVisibility();
        }
    }

    public toggleModel(type: TDock | string, show = false, close = false, removeDock = false, isSaveLayout = true,
                       restorePanel = true) {
        if (!type) {
            return;
        }
        const target = document.querySelector(`.dock__item[data-type="${type}"]`) as HTMLElement;
        const index = parseInt(target.getAttribute("data-index"));
        const wnd = this.layout.children[index] as Wnd;
        let restoredPanel = false;
        if (!this.panelVisible && restorePanel && !removeDock) {
            this.togglePanel(true);
            restoredPanel = true;
            if (target.classList.contains("dock__item--active")) {
                Array.from(wnd.element.querySelector(".layout-tab-container").children).find(item => {
                    if (item.getAttribute("data-id") === target.getAttribute("data-id")) {
                        setPanelFocus(item);
                        return true;
                    }
                });
                if (document.activeElement) {
                    (document.activeElement as HTMLElement).blur();
                }
                this.showDock();
                return;
            }
        }
        if (!this.isFloating() && !restoredPanel) {
            recordBeforeResizeTop();
        }
        if (show && target.classList.contains("dock__item--active")) {
            target.classList.remove("dock__item--active", "dock__item--activefocus");
        }
        if (target.classList.contains("dock__item--active") || removeDock) {
            if (!close) {
                let needFocus = false;
                Array.from(wnd.element.querySelector(".layout-tab-container").children).find(item => {
                    if (item.getAttribute("data-id") === target.getAttribute("data-id")) {
                        if (!item.classList.contains("layout__tab--active")) {
                            setPanelFocus(item);
                            needFocus = true;
                        }
                        return true;
                    }
                });
                if (needFocus) {
                    if (document.activeElement) {
                        (document.activeElement as HTMLElement).blur();
                    }
                    clearBeforeResizeTop();
                    this.showDock();
                    return;
                }
            }

            target.classList.remove("dock__item--active", "dock__item--activefocus");
            // dock 隐藏
            if (!this.elements[0].querySelector(".dock__item--active") &&
                !this.elements[1].querySelector(".dock__item--active")) {
                this.panelVisible = true;
                this.collapsedPanelSize = "";
                this.layout.element.classList.remove("fn__none");
                if (this.position === "Left") {
                    this.layout.element.style.width = "0px";
                    this.layout.element.style.marginRight = "0px";
                } else if (this.position === "Right") {
                    this.layout.element.style.width = "0px";
                    this.layout.element.style.marginLeft = "0px";
                } else {
                    this.layout.element.style.height = "0px";
                    this.layout.element.style.marginTop = "0px";
                }
                this.resizeElement.classList.add("fn__none");
                clearTimeout(this.hideResizeTimeout);
                this.hideDock();
            }
            if (type === "graph" || type === "globalGraph" || type === "agentChat") {
                if (this.layout.element.querySelector(".fullscreen")) {
                    document.getElementById("drag")?.classList.remove("fn__hidden");
                }
            }
            if (type === "graph" || type === "globalGraph") {
                const graph = this.data[type] as Graph;
                graph.destroy();
            }
            // 关闭 dock 后设置光标，初始化的时候不能设置，否则关闭文档树且多页签时会请求两次 getDoc
            if (isSaveLayout && !document.querySelector(".layout__center .layout__wnd--active")) {
                const currentElement = document.querySelector(".layout__center ul.layout-tab-bar .item--focus");
                if (currentElement) {
                    getAllTabs().find(item => {
                        if (item.id === currentElement.getAttribute("data-id")) {
                            item.parent.switchTab(item.headElement, false, true, false);
                            return true;
                        }
                    });
                }
            }
        } else {
            this.elements[index].querySelectorAll(".dock__item--active").forEach(item => {
                item.classList.remove("dock__item--active", "dock__item--activefocus");
            });
            target.classList.add("dock__item--active", "dock__item--activefocus");
            if (!target.getAttribute("data-id")) {
                let editor: Protyle;
                const models = getAllModels();
                models.editor.find((item) => {
                    if (item.parent.headElement.classList.contains("item--focus") && item.editor?.protyle?.path) {
                        editor = item.editor;
                        return true;
                    }
                });
                let tab;
                switch (type) {
                    case "file":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Files({tab, app: this.app}));
                            }
                        });
                        break;
                    case "bookmark":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Bookmark(this.app, tab));
                            }
                        });
                        break;
                    case "preRef":
                        tab = new Tab({
                            callback: (tab: Tab) => tab.addModel(new PreRef(this.app, tab.panelElement,
                                () => this.toggleModel("preRef", false, true))),
                        });
                        break;
                    case "tag":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Tag(this.app, tab));
                            }
                        });
                        break;
                    case "outline":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                const outline = new Outline({
                                    app: this.app,
                                    type: "pin",
                                    tab,
                                    blockId: editor?.protyle?.block?.rootID,
                                    notebookId: editor?.protyle?.notebookId,
                                    isPreview: editor?.protyle?.preview ? !editor.protyle.preview.element.classList.contains("fn__none") : false
                                });
                                if (editor?.protyle?.block?.rootID) {
                                    outline.updateDocTitle(editor?.protyle?.background?.ial);
                                }
                                tab.addModel(outline);
                            }
                        });
                        break;
                    case "graph":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Graph({
                                    app: this.app,
                                    tab,
                                    blockId: editor?.protyle?.block?.rootID,
                                    notebookId: editor?.protyle?.notebookId,
                                    type: "pin"
                                }));
                            }
                        });
                        break;
                    case "globalGraph":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Graph({
                                    app: this.app,
                                    tab,
                                    type: "global"
                                }));
                            }
                        });
                        break;
                    case "backlink":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Backlink({
                                    app: this.app,
                                    type: "pin",
                                    tab,
                                    blockId: editor?.protyle?.block?.rootID,
                                    notebookId: editor?.protyle?.notebookId,
                                }));
                            }
                        });
                        break;
                    case "inbox":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new Inbox(this.app, tab));
                            }
                        });
                        break;
                    case "agentChat":
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                tab.addModel(new AgentChat(this.app, {
                                    element: tab.panelElement,
                                    close: () => this.toggleModel("agentChat", false, true),
                                    focus: () => setPanelFocus(tab.panelElement),
                                    reveal: () => this.toggleModel("agentChat", true, false),
                                }));
                            }
                        });
                        break;
                    default:
                        tab = new Tab({
                            callback: (tab: Tab) => {
                                let customModel;
                                this.app.plugins.find((item: Plugin) => {
                                    if (item.docks[type]) {
                                        customModel = item.docks[type].model({tab});
                                        return true;
                                    }
                                });
                                if (customModel) {
                                    tab.addModel(customModel);
                                }
                            }
                        });
                        break;
                }
                wnd.addTab(tab, false, false);
                target.setAttribute("data-id", tab.id);
                this.data[type] = tab.model;
                setPanelFocus(tab.panelElement);
            } else {
                // tab 切换
                Array.from(wnd.element.querySelector(".layout-tab-container").children).forEach(item => {
                    if (item.getAttribute("data-id") === target.getAttribute("data-id")) {
                        item.classList.remove("fn__none");
                        setPanelFocus(item);
                    } else {
                        item.classList.add("fn__none");
                    }
                });
            }
            // dock 显示
            if (this.position === "Left") {
                if (this.layout.element.style.width === "0px") {
                    this.layout.element.style.width = this.getMaxSize() + "px";
                }
                this.layout.element.style.marginRight = "var(--b3-layout-space)";
            } else if (this.position === "Right") {
                if (this.layout.element.style.width === "0px") {
                    this.layout.element.style.width = this.getMaxSize() + "px";
                }
                this.layout.element.style.marginLeft = "var(--b3-layout-space)";
            } else if (this.position === "Bottom") {
                if (this.layout.element.style.height === "0px") {
                    this.layout.element.style.height = this.getMaxSize() + "px";
                }
                this.layout.element.style.marginTop = "var(--b3-layout-space)";
            }
            if ((type === "graph" || type === "globalGraph" || type === "agentChat") && this.layout.element.querySelector(".fullscreen")) {
                document.getElementById("drag")?.classList.add("fn__hidden");
            }
            if (!this.isFloating()) {
                this.layout.element.style.opacity = "";
                this.hideResizeTimeout = window.setTimeout(() => {
                    if (this.panelVisible && this.hasActive() && !this.isFloating()) {
                        this.resizeElement.classList.remove("fn__none");
                        adjustLayout();
                    }
                }, Constants.TIMEOUT_TRANSITION);    // 需等待动画完毕后再出现，否则会出现滚动条 https://ld246.com/article/1676596622064
            }
            if (document.activeElement) {
                (document.activeElement as HTMLElement).blur();
            }
            this.showDock();
        }

        if (isSaveLayout) {
            this.saveLocalPluginShow(index);
        }

        // dock 中两个面板的显示关系
        const anotherIndex = index === 0 ? 1 : 0;
        const anotherWnd = this.layout.children[anotherIndex] as Wnd;
        const anotherHasActive = this.elements[anotherIndex].querySelectorAll(".dock__item--active").length > 0;
        const hasActive = this.elements[index].querySelectorAll(".dock__item--active").length > 0;
        if (hasActive && anotherHasActive) {
            let lastWnd = wnd;
            if (anotherIndex === 0) {
                anotherWnd.element.nextElementSibling.classList.remove("fn__none");
            } else {
                lastWnd = anotherWnd;
                anotherWnd.element.previousElementSibling.classList.remove("fn__none");
            }
            const lastActiveElement = this.elements[1].querySelector(".dock__item--active");
            if (this.position === "Left" || this.position === "Right") {
                const dataHeight = parseInt(lastActiveElement.getAttribute("data-height"));
                if (dataHeight !== 0 && !isNaN(dataHeight)) {
                    lastWnd.element.style.height = dataHeight + "px";
                    lastWnd.element.classList.remove("fn__flex-1");
                }
            } else {
                const dataWidth = parseInt(lastActiveElement.getAttribute("data-width"));
                if (dataWidth !== 0 && !isNaN(dataWidth)) {
                    lastWnd.element.style.width = dataWidth + "px";
                    lastWnd.element.classList.remove("fn__flex-1");
                }
            }
        } else {
            if (anotherIndex === 0) {
                anotherWnd.element.nextElementSibling.classList.add("fn__none");
            } else {
                anotherWnd.element.previousElementSibling.classList.add("fn__none");
            }
        }
        if (!anotherHasActive) {
            anotherWnd.element.classList.add("fn__none");
        } else {
            anotherWnd.element.classList.remove("fn__none");
        }
        if (hasActive) {
            wnd.element.classList.remove("fn__none");
        } else {
            wnd.element.classList.add("fn__none");
        }
        if (hasActive && !anotherHasActive) {
            wnd.element.classList.add("fn__flex-1");
            wnd.element.style.height = "";
            wnd.element.style.width = "";
        } else if (!hasActive && anotherHasActive) {
            anotherWnd.element.classList.add("fn__flex-1");
            anotherWnd.element.style.height = "";
            anotherWnd.element.style.width = "";
        }
        this.ensureMinimumWidth();
        syncDockBarVisibility();
        resizeTabs(isSaveLayout);
        if (target.classList.contains("dock__item--active") && !removeDock && this.panelVisible) {
            this.showDockAfterResponsiveLayout();
        }
        if (target.classList.contains("dock__item--active") && !removeDock && (type === "graph" || type === "globalGraph")) {
            const graph = this.data[type] as Graph;
            graph.onGraph();
        }

        // 等待 dock 面板动画结束
        if (!this.isFloating()) {
            let rafId: number;
            const updateTabPos = () => {
                setTabPosition(true);
                rafId = requestAnimationFrame(updateTabPos);
            };
            rafId = requestAnimationFrame(updateTabPos);

            const onTransitionEnd = (event: TransitionEvent) => {
                if (event.propertyName !== "width") return;
                cancelAnimationFrame(rafId);
                this.layout.element.removeEventListener("transitionend", onTransitionEnd);
                setTabPosition();
            };
            this.layout.element.addEventListener("transitionend", onTransitionEnd);
            window.setTimeout(() => {
                cancelAnimationFrame(rafId);
                this.layout.element.removeEventListener("transitionend", onTransitionEnd);
                setTabPosition();
            }, Constants.TIMEOUT_TRANSITION);
        }
    }

    public add(index: number, sourceElement: Element, previousType?: string, options: {
        syncEntryOrders?: boolean,
    } = {}) {
        const type = sourceElement.getAttribute("data-type") as TDock;
        const sourceDock = getDockByType(type);
        // 仅在左右轴与下轴之间跨轴移动时清除尺寸：左右侧之间或下侧内部移动，原有尺寸维度仍然有效
        const size: Partial<Config.IUILayoutDockPanelSize> = {};
        if ((sourceDock.position === "Left" || sourceDock.position === "Right") && this.position === "Bottom") {
            sourceElement.setAttribute("data-width", "");
            size.width = null;
        }
        if (sourceDock.position === "Bottom" && (this.position === "Left" || this.position === "Right")) {
            sourceElement.setAttribute("data-height", "");
            size.height = null;
        }
        if (sourceDock.elements[0].parentElement.querySelectorAll(".dock__item").length === 1) {
            sourceDock.elements[0].parentElement.classList.add("fn__none");
        }
        const sourceWnd = sourceDock.layout.children[parseInt(sourceElement.getAttribute("data-index"))] as Wnd;
        const sourceId = sourceElement.getAttribute("data-id");
        if (sourceId) {
            sourceWnd.removeTab(sourceElement.getAttribute("data-id"), false, true, false);
            sourceElement.removeAttribute("data-id");
        }
        const hasActive = sourceElement.classList.contains("dock__item--active");
        if (hasActive) {
            sourceDock.toggleModel(type, false, false, false, false, false);
        }
        delete sourceDock.data[type];
        // 目标处理
        sourceElement.setAttribute("data-index", index.toString());
        sourceElement.setAttribute("data-position", this.getTooltipPosition(index));
        if (previousType) {
            const previousElement = Array.from(this.elements[index].children)
                .find((item) => item.getAttribute("data-type") === previousType);
            if (previousElement) {
                previousElement.after(sourceElement);
            } else {
                this.elements[index].insertAdjacentElement("afterbegin", sourceElement);
            }
        } else {
            this.elements[index].insertAdjacentElement("afterbegin", sourceElement);
        }
        this.elements[0].parentElement.classList.remove("fn__none");
        resetFloatDockSize();
        this.data[type] = true;
        if (hasActive) {
            this.toggleModel(type, true, false, false, false, false);
        }
        // 保存布局需等待动画完毕 https://github.com/siyuan-note/siyuan/issues/13507
        setTimeout(() => {
            saveLayout();
        }, Constants.TIMEOUT_TRANSITION);
        const placements = sourceDock.getPluginDockPlacements();
        if (sourceDock !== this) {
            placements.push(...this.getPluginDockPlacements());
        }
        const movedPlacement = placements.find((item) => item.type === type);
        if (movedPlacement && Object.keys(size).length > 0) {
            movedPlacement.size = size;
        }
        if (updatePluginDockPlacements(
            placements,
            this.app.plugins,
            window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS],
        )) {
            setStorageVal(Constants.LOCAL_PLUGIN_DOCKS, window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS]);
        }
        adjustDockPadding();
        this.adjustSplit();
        sourceDock.adjustSplit();
        if (options.syncEntryOrders !== false) {
            syncDockEntryOrders();
        }
    }

    public remove(key: TDock | string) {
        // 移除插件停靠栏时保留用户的打开状态，供重新启用时恢复。
        this.toggleModel(key, false, true, true, false);
        this.elements[0].parentElement.querySelector(`[data-type="${key}"]`).remove();
        const custom = this.data[key] as Custom;
        if (custom.parent) {
            custom.parent.parent.removeTab(custom.parent.id);
        }
        if (!this.elements[0].parentElement.querySelector(".dock__item[data-type]")) {
            this.elements[0].parentElement.classList.add("fn__none");
            adjustDockPadding();
        }
        delete this.data[key];
        this.adjustSplit();
    }

    public setSize() {
        if (!this.panelVisible) {
            return;
        }
        const activesElement = [...this.elements[0].querySelectorAll(".dock__item--active"),
            ...this.elements[1].querySelectorAll(".dock__item--active")];
        const preferredWidth = this.layout.element.style.maxWidth ?
            this.getResponsivePreferredSize() : this.layout.element.clientWidth;
        activesElement.forEach((item) => {
            if (this.position === "Left" || this.position === "Right") {
                if (item.getAttribute("data-index") === "1" && activesElement.length > 1) {
                    const dockElement = (this.data[item.getAttribute("data-type") as TDock] as Model).parent.parent.element;
                    item.setAttribute("data-height", dockElement.style.height ? dockElement.clientHeight.toString() : "");
                }
                item.setAttribute("data-width", preferredWidth.toString());
            } else {
                if (item.getAttribute("data-index") === "1" && activesElement.length > 1) {
                    const dockElement = (this.data[item.getAttribute("data-type") as TDock] as Model).parent.parent.element;
                    item.setAttribute("data-width", dockElement.style.width ? dockElement.clientWidth.toString() : "");
                }
                item.setAttribute("data-height", this.layout.element.clientHeight.toString());
            }
            this.saveLocalPlugin(item.getAttribute("data-type"), {
                size: {
                    width: parseInt(item.getAttribute("data-width")) || null,
                    height: parseInt(item.getAttribute("data-height")) || null
                }
            });
        });
    }

    private getMaxSize() {
        let max = 0;
        [...this.elements[0].querySelectorAll(".dock__item--active"), ...this.elements[1].querySelectorAll(".dock__item--active")].forEach((item) => {
            let size;
            if (this.position === "Left" || this.position === "Right") {
                size = parseInt(item.getAttribute("data-width")) ||
                    (WIDE_DOCK_TYPES.includes(item.getAttribute("data-type")) ? WIDE_DOCK_SIZE : DEFAULT_DOCK_SIZE);
            } else {
                size = parseInt(item.getAttribute("data-height")) || DEFAULT_DOCK_SIZE;
            }
            if (size > max) {
                max = size;
            }
        });
        return max;
    }

    public hasActive() {
        return Boolean(this.elements[0].querySelector(".dock__item--active") ||
            this.elements[1].querySelector(".dock__item--active"));
    }

    private getCurrentSize() {
        const isBottom = this.position === "Bottom";
        const clientSize = isBottom ? this.layout.element.clientHeight : this.layout.element.clientWidth;
        if (clientSize > 0) {
            return clientSize;
        }
        const styleSize = parseInt(this.layout.element.style[isBottom ? "height" : "width"]);
        return styleSize || this.getMaxSize();
    }

    private getCurrentLayoutSize() {
        if (this.layout.element.style.maxWidth && this.position !== "Bottom") {
            const dockWidth = this.layout.element.getAttribute(Constants.ATTRIBUTE_DOCK_WIDTH);
            if (dockWidth) {
                return dockWidth + "px";
            }
        }
        const dimension = this.position === "Bottom" ? "height" : "width";
        const styleSize = this.layout.element.style[dimension];
        if (styleSize && parseFloat(styleSize) > 0) {
            return styleSize;
        }
        return this.getCurrentSize() + "px";
    }

    public genButton(data: TDockTabData[], index: number, tabIndex?: number) {
        let html = "";
        const tooltipPosition = this.getTooltipPosition(index);
        data.forEach(item => {
            if (typeof tabIndex === "undefined" && !TYPES.includes(item.type)) {
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/7976 历史兼容 3.6.5 -> 3.7.0
            if (item.type === "outline") {
                item.icon = "iconOutline";
            } else if (item.type === "tags") {
                item.icon = "iconTag";
            } else if (item.type === "preRef" && item.icon === "iconRef") {
                item.icon = "iconPreRef";
            }
            const hotkey = getDockHotkey(item);
            html += `<span data-height="${item.size.height}" data-width="${item.size.width}" data-type="${item.type}"${item.entryId ? ` data-entry-id="${item.entryId}"` : ""} data-index="${index}" data-hotkeylangid="${item.hotkeyLangId || ""}" data-title="${item.title}" data-position="${tooltipPosition}" class="dock__item${item.show ? " dock__item--active" : ""} ariaLabel" aria-label="<span style='white-space:pre'>${item.title} ${hotkey ? updateHotkeyTip(hotkey) : ""}${window.siyuan.languages.dockTip}</span>">
    <svg><use xlink:href="#${item.icon}"></use></svg>
</span>`;
            this.data[item.type] = true;
        });
        if (typeof tabIndex === "number") {
            if (this.elements[index].children[tabIndex]) {
                this.elements[index].children[tabIndex].insertAdjacentHTML("beforebegin", html);
            } else {
                this.elements[index].insertAdjacentHTML("beforeend", html);
            }
        } else {
            this.elements[index].innerHTML = html;
        }
        // https://github.com/siyuan-note/siyuan/issues/8614
        if (!window.siyuan.config.uiLayout.hideDock) {
            this.elements[0].parentElement.classList.remove("fn__none");
        }
        // plugin
        if (typeof tabIndex === "number") {
            if (!window.siyuan.config.uiLayout.hideDock) {
                adjustDockPadding();
            }
            if (data[0].show) {
                this.toggleModel(data[0].type, true, false, false, false, false);
            }
        }
        this.adjustSplit();
    }

    private getTooltipPosition(index: number) {
        if (this.position === "Left" || (this.position === "Bottom" && index === 0)) {
            return "8east";
        }
        return "8west";
    }

    private getPluginDockPlacements() {
        const states: IPluginDockPlacementState[] = [];
        [0, 1].forEach((index) => {
            const position: TPluginDockPosition = this.position === "Bottom"
                ? (index === 0 ? "BottomLeft" : "BottomRight")
                : this.position + (index === 0 ? "Top" : "Bottom") as TPluginDockPosition;
            let itemIndex = 0;
            this.elements[index].querySelectorAll(".dock__item").forEach((item) => {
                const type = item.getAttribute("data-type");
                if (!type) {
                    return;
                }
                states.push({
                    type,
                    position,
                    index: itemIndex,
                });
                itemIndex++;
            });
        });
        return states;
    }

    private adjustSplit() {
        if (this.position !== "Bottom") {
            if (this.elements[0].innerHTML && this.elements[1].innerHTML) {
                this.elements[0].nextElementSibling.classList.remove("fn__none");
            } else {
                this.elements[0].nextElementSibling.classList.add("fn__none");
            }
        }
    }

    private saveLocalPlugin(dockType: TDock | string, options: {
        position?: TPluginDockPosition,
        size?: Partial<Config.IUILayoutDockPanelSize>,
        index?: number,
        show?: boolean
    }) {
        this.app.plugins.find(pluginItem => {
            if (Object.keys(pluginItem.docks).includes(dockType)) {
                if (!window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS][pluginItem.name][dockType]) {
                    window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS][pluginItem.name][dockType] = pluginItem.docks[dockType].config;
                }
                const dockConfig = window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS][pluginItem.name][dockType];
                Object.keys(options).forEach((item: "position" | "size" | "index" | "show") => {
                    // size 需按字段合并，否则会整体覆盖、丢失用户已拖动的尺寸
                    if (item === "size") {
                        Object.assign(dockConfig.size, options.size);
                    } else {
                        dockConfig[item] = options[item];
                    }
                });
                setStorageVal(Constants.LOCAL_PLUGIN_DOCKS, window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS]);
                return true;
            }
        });
    }

    private saveLocalPluginShow(index: number) {
        const states: {type: string, show: boolean}[] = [];
        this.elements[index].querySelectorAll(".dock__item").forEach((item) => {
            const type = item.getAttribute("data-type");
            if (type) {
                states.push({
                    type,
                    show: item.classList.contains("dock__item--active"),
                });
            }
        });
        if (updatePluginDockShowStates(
            states,
            this.app.plugins,
            window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS],
        )) {
            setStorageVal(Constants.LOCAL_PLUGIN_DOCKS, window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS]);
        }
    }
}
