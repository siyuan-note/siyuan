import {Tab} from "./Tab";
import {getInstanceById, newModelByInitData, resizeTopBar, saveLayout} from "./util";
import {getAllModels, getAllTabs, getAllWnds} from "./getAll";
import {hideAllElements, hideElements} from "../protyle/ui/hideElements";
import {pdfResize} from "../asset/renderAssets";
import type {App} from "../index";
import {Model} from "./Model";
import {Editor} from "../editor";
import {Asset} from "../asset";
import {Graph} from "./dock/Graph";
import {Files} from "./dock/Files";
import {Outline} from "./dock/Outline";
import {Backlink} from "./dock/Backlink";
import {Bookmark} from "./dock/Bookmark";
import {Tag} from "./dock/Tag";
import {Search} from "../search";
import {Custom} from "./dock/Custom";
import {updateHotkeyTip} from "../protyle/util/compatibility";
import {openSearch} from "../search/spread";
import {openRecentDocs} from "../business/openRecentDocs";
import {openHistory} from "../history/history";
import {newFile} from "../util/newFile";
import {mountHelp, newNotebook} from "../util/mount";
import {Constants} from "../constants";
import {fetchPost} from "../util/fetch";
import {isWindow} from "../util/functions";
import {Wnd} from "./Wnd";
import {requestResponsiveDockLayout} from "./dock/responsive";
import {cloneSearchConfig} from "../search/config";
import {fitAndroidTabletTabs, getAndroidTabletTabBounds} from "./androidTabletInsets";
import {setAndroidTabletTabStripGap} from "./androidTabletTabStrip";

const MIN_TAB_DRAG_WIDTH = 24;
const tabDragResizeTargets = new Set<HTMLElement>();
let tabDragResizeObserver: ResizeObserver;
let tabDragResizeFrame: number;

const observeTabDragResize = (targets: HTMLElement[]) => {
    if (targets.length && !tabDragResizeObserver) {
        tabDragResizeObserver = new ResizeObserver(() => {
            if (tabDragResizeFrame !== undefined) return;
            tabDragResizeFrame = requestAnimationFrame(() => {
                tabDragResizeFrame = undefined;
                setTabPosition(true);
            });
        });
    }
    const nextTargets = new Set(targets);
    tabDragResizeTargets.forEach(element => {
        if (nextTargets.has(element)) return;
        tabDragResizeObserver.unobserve(element);
        tabDragResizeTargets.delete(element);
    });
    nextTargets.forEach(element => {
        if (tabDragResizeTargets.has(element)) return;
        tabDragResizeObserver.observe(element);
        tabDragResizeTargets.add(element);
    });
};

export const setTabPosition = (onlyPadding = false, onlyClear = false) => {
    const isWindowMode = isWindow();
    const fused = window.siyuan.config.appearance.hideToolbar;
    const toolbarDragElement = document.getElementById("drag");
    const toolbar = toolbarDragElement?.parentElement;
    const gap = toolbar && !isWindowMode && document.documentElement.dataset.frontend === "desktop" &&
        document.body.matches(".body--windows, .body--linux, .body--mac") && toolbar.querySelector<HTMLElement>(".toolbar__window-gap");
    const wndsTemp: Wnd[] = [];
    if (isWindowMode) {
        getAllWnds(window.siyuan.layout.layout, wndsTemp);
    } else if ((fused || onlyClear) && window.siyuan.layout.centerLayout) {
        getAllWnds(window.siyuan.layout.centerLayout, wndsTemp);
    }

    const tabDrags = gap && fused ? wndsTemp.map(item => item.headersElement.parentElement
        .querySelector<HTMLElement>(".item--readonly .fn__flex-1")).filter(Boolean) : [];
    observeTabDragResize(tabDrags);
    if (gap && !tabDrags.length) gap.removeAttribute("data-tab-drag-available");
    if (wndsTemp.length === 0) {
        return;
    }

    const centerRect = (isWindowMode ? window.siyuan.layout.layout : window.siyuan.layout.centerLayout).element.getBoundingClientRect();
    if (!tabDrags.length) {
        positionTabHeaders(wndsTemp, centerRect, toolbarDragElement, isWindowMode, onlyPadding);
        return;
    }

    // 按不含兜底留白的布局测量，避免兜底区本身缩窄页签，让拖拽区无法恢复。
    const gapWasVisible = gap.getBoundingClientRect().width > 0;
    const scrollPositions = gapWasVisible ? wndsTemp.map(({headersElement}) => headersElement.scrollLeft) : [];
    gap.setAttribute("data-tab-drag-available", "");
    if (gapWasVisible && toolbar.querySelector('[data-hide="true"]')) resizeTopBar();
    positionTabHeaders(wndsTemp, centerRect, toolbarDragElement, isWindowMode, onlyPadding);
    const toolbarRect = toolbarDragElement.getBoundingClientRect();
    if (tabDrags.some(element => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.height > 0 && rect.top < toolbarRect.bottom && rect.bottom > toolbarRect.top &&
            style.visibility === "visible" && style.getPropertyValue("-webkit-app-region") === "drag" &&
            Math.min(rect.right, toolbarRect.right) - Math.max(rect.left, toolbarRect.left) >= MIN_TAB_DRAG_WIDTH;
    })) return;

    gap.removeAttribute("data-tab-drag-available");
    if (gap.getBoundingClientRect().width === 0) return;
    if (toolbar.scrollWidth > toolbar.clientWidth + 2) resizeTopBar();
    positionTabHeaders(wndsTemp, centerRect, toolbarDragElement, isWindowMode, true);
    scrollPositions.forEach((left, index) => {
        const {headersElement} = wndsTemp[index];
        if (headersElement.scrollLeft !== left) headersElement.scrollLeft = left;
    });
};

const positionTabHeaders = (wndsTemp: Wnd[], centerRect: DOMRect, toolbarDragElement: HTMLElement, isWindowMode: boolean,
                            onlyPadding: boolean) => {
    const toolbarDragRect = toolbarDragElement?.getBoundingClientRect() || {left: 0, right: 0};
    const tabletCutout = !isWindowMode && document.documentElement.hasAttribute("data-android-tablet-cutout");
    const toolbar = toolbarDragElement?.parentElement;
    if (tabletCutout && toolbar) {
        const top = toolbar.getBoundingClientRect().top;
        const rows = window.siyuan.config.appearance.hideToolbar ? wndsTemp.map(item => {
            const element = item.headersElement.parentElement;
            element.classList.remove("fn__none");
            return element.getBoundingClientRect();
        }).filter(rect => Math.abs(rect.top - top) < 1) : [];
        fitAndroidTabletTabs(rows, toolbarDragRect);
    }
    if (toolbarDragElement) {
        toolbarDragElement.style.setProperty("--b3-toolbar-drag-left", "8px");
        toolbarDragElement.style.setProperty("--b3-toolbar-drag-right", "8px");
    }
    const harmonyWindowControls = !isWindowMode && document.documentElement.hasAttribute("data-harmony-window-controls");
    wndsTemp.forEach(item => {
        const headerElement = item.headersElement.parentElement;
        // empty
        if (headerElement.classList.contains("fn__none")) {
            headerElement.classList.remove("fn__none");
        }
        const headerRect = headerElement.getBoundingClientRect();
        const atTop = tabletCutout && toolbar && window.siyuan.config.appearance.hideToolbar
            ? Math.abs(headerRect.top - toolbar.getBoundingClientRect().top) < 1
            : headerRect.top <= 0;
        if (tabletCutout || headerElement.hasAttribute("data-android-tablet-top-row")) {
            headerElement.toggleAttribute("data-android-tablet-top-row", tabletCutout && atTop);
        }
        headerElement.classList.toggle("layout-tab-row--harmony-controls", harmonyWindowControls && headerRect.top <= 0);
        headerElement.style.paddingLeft = "";
        headerElement.style.paddingRight = "";
        (headerElement.lastElementChild as HTMLElement).style.marginRight = "";
        headerElement.style.visibility = "";
        const actions = headerElement.lastElementChild as HTMLElement;
        const tabletBounds = tabletCutout && atTop &&
            getAndroidTabletTabBounds(headerRect, toolbarDragRect, parseFloat(getComputedStyle(actions).minWidth) || 71);
        if (tabletBounds) {
            headerElement.style.paddingLeft = Math.max(0, tabletBounds.left - headerRect.left) + "px";
            (headerElement.lastElementChild as HTMLElement).style.marginRight =
                Math.max(0, headerRect.right - tabletBounds.right) + "px";
        } else if (atTop) {
            // header padding
            if (isWindowMode) {
                if (headerRect.left === 0) {
                    headerElement.style.paddingLeft = (parseInt(getComputedStyle(document.body).getPropertyValue("--b3-toolbar-left-mac")) - 5) + "px";
                }
            } else {
                if (headerRect.left > toolbarDragRect.left && headerRect.left === centerRect.left) {
                    toolbarDragElement.style.setProperty("--b3-toolbar-drag-left", headerRect.left - toolbarDragRect.left + "px");
                } else if (headerRect.left < toolbarDragRect.left) {
                    headerElement.style.paddingLeft = (toolbarDragRect.left - headerRect.left) + "px";
                }
            }

            if (isWindowMode) {
                const toolbarRect = document.querySelector(".toolbar__window")?.getBoundingClientRect();
                if (toolbarRect && headerRect.right > toolbarRect.left) {
                    headerElement.style.paddingRight = headerRect.right - toolbarRect.left + "px";
                    if (headerElement.lastElementChild.getBoundingClientRect().right > toolbarRect.left + 0.5) {
                        headerElement.style.paddingRight = "";
                        headerElement.style.visibility = "hidden";
                    }
                }
            } else {
                const rightGap = toolbarDragRect.right - headerRect.right;
                if (rightGap > 0 && headerRect.right === centerRect.right) {
                    toolbarDragElement.style.setProperty("--b3-toolbar-drag-right", rightGap + "px");
                }
                if (rightGap < 0) {
                    // 不能取 clientWidth，因为设置了 min-width(64) 导致 clientWidth 大于实际宽度
                    if (64 - rightGap > headerRect.width) {
                        headerElement.style.visibility = "hidden";
                    } else {
                        (headerElement.lastElementChild as HTMLElement).style.marginRight = -rightGap + "px";
                    }
                }
            }
        }
        setAndroidTabletTabStripGap(item.headersElement, tabletBounds ? tabletBounds.gap : undefined);

        if (onlyPadding) {
            return;
        }

        item.element.classList.remove("layout__wnd--right", "layout__wnd--left", "layout__wnd--center");
        (item.element.querySelector(".layout-tab-container") as HTMLElement).style.backgroundColor = "";
        const dragElement = headerElement.querySelector(".item--readonly .fn__flex-1") as HTMLElement;
        if (atTop) {
            // header transparent
            item.element.classList.add("layout__wnd--center");
            if (!isWindowMode) {
                if (headerRect.left - 1 <= centerRect.left) {
                    item.element.classList.add("layout__wnd--left");
                }
                if (headerRect.right + 1 >= centerRect.right) {
                    item.element.classList.add("layout__wnd--right");
                }
            }
            dragElement.parentElement.parentElement.style.minWidth = "56px";
            // 用 flex 拉伸撑满行高，跟随界面密度和覆盖层高度变化，避免写死像素后无法回缩。
            dragElement.style.alignSelf = "stretch";
            dragElement.style.height = "";
            (dragElement.style as CSSStyleDeclarationElectron).WebkitAppRegion = "drag";
        } else {
            dragElement.parentElement.parentElement.style.minWidth = "";
            dragElement.style.alignSelf = "";
            dragElement.style.height = "";
            (dragElement.style as CSSStyleDeclarationElectron).WebkitAppRegion = "";
        }
    });
    if (harmonyWindowControls) {
        window.dispatchEvent(new Event("siyuan-harmony-tab-layout"));
    }
};

export const getActiveTab = (wndActive = true) => {
    const activeTabElement = document.querySelector(".layout__wnd--active .item--focus");
    let tab;
    if (activeTabElement) {
        tab = getInstanceById(activeTabElement.getAttribute("data-id")) as Tab;
    }
    if (!tab && !wndActive) {
        getAllTabs().find(item => {
            if (item.headElement?.classList.contains("item--focus")) {
                tab = item;
            }
        });
    }
    return tab;
};

export const switchTabByIndex = (index: number) => {
    const activeDockIcoElement = document.querySelector(".dock .dock__item--activefocus");
    if (activeDockIcoElement) {
        let indexElement = activeDockIcoElement.parentElement.children[index];
        if (index === -1) {
            // 最后一个
            indexElement = activeDockIcoElement.parentElement.lastElementChild;
            if (!indexElement.getAttribute("data-type")) {
                indexElement = indexElement.previousElementSibling;
            }
        } else if (index === -2) {
            // 上一个
            indexElement = activeDockIcoElement.previousElementSibling;
            if (!indexElement) {
                indexElement = activeDockIcoElement.parentElement.lastElementChild;
            }
        } else if (index === -3) {
            // 下一个
            indexElement = activeDockIcoElement.nextElementSibling;
            if (!indexElement) {
                indexElement = activeDockIcoElement.parentElement.firstElementChild;
            }
        }
        const type = indexElement?.getAttribute("data-type") as TDock;
        if (type) {
            getDockByType(type)?.toggleModel(type, true, false);
        }
        return;
    }
    const tab = getActiveTab(false);
    if (tab) {
        let indexElement = tab.parent.headersElement.children[index];
        if (index === -1) {
            // 最后一个
            indexElement = tab.parent.headersElement.lastElementChild;
        } else if (index === -2) {
            // 上一个
            indexElement = tab.headElement.previousElementSibling;
            if (!indexElement) {
                indexElement = tab.headElement.parentElement.lastElementChild;
            }
        } else if (index === -3) {
            // 下一个
            indexElement = tab.headElement.nextElementSibling;
            if (!indexElement) {
                indexElement = tab.headElement.parentElement.firstElementChild;
            }
        }
        if (indexElement) {
            tab.parent.switchTab(indexElement as HTMLElement, true);
            tab.parent.showHeading();
        }
    }
};

let resizeTimeout: number;
let resizeSaveLayout = false;
export const resizeTabs = (isSaveLayout = true) => {
    resizeSaveLayout = resizeSaveLayout || isSaveLayout;
    requestResponsiveDockLayout();
    hideAllElements(["gutter"]);
    clearTimeout(resizeTimeout);
    //  .layout .fn__flex-shrink {width .15s cubic-bezier(0, 0, .2, 1) 0ms} 时需要再次计算 padding
    // PDF 避免分屏多次调用后，页码跳转到1 https://github.com/siyuan-note/siyuan/issues/5646
    resizeTimeout = window.setTimeout(() => {
        const shouldSaveLayout = resizeSaveLayout;
        resizeSaveLayout = false;
        const models = getAllModels();
        models.editor.forEach((item) => {
            if (item.editor && item.editor.protyle &&
                item.element.parentElement && !item.element.classList.contains("fn__none")) {
                item.editor.resize();
            }
        });
        // https://github.com/siyuan-note/siyuan/issues/6250
        models.backlink.forEach(item => {
            const mTreeElement = item.element.querySelector(".backlinkMList") as HTMLElement;
            if (mTreeElement.style.height && mTreeElement.style.height !== "0px" && item.element.clientHeight !== 0) {
                mTreeElement.style.height = (item.element.clientHeight - mTreeElement.previousElementSibling.clientHeight * 2) + "px";
            }
            item.editors.forEach(editorItem => {
                hideElements(["gutter"], editorItem.protyle);
                editorItem.resize();
            });
        });
        models.search.forEach(item => {
            if (item.element.querySelector("#searchUnRefPanel").classList.contains("fn__none")) {
                item.editors.edit.resize();
            } else {
                item.editors.unRefEdit.resize();
            }
        });
        models.custom.forEach(item => {
            if (item.resize) {
                item.resize();
            }
        });
        pdfResize();
        hideAllElements(["gutter"]);
        if (shouldSaveLayout) {
            saveLayout();
        }
    }, 200);
};

export const getDockByType = (type: TDock | string) => {
    if (!window.siyuan.layout.leftDock) {
        return undefined;
    }
    if (window.siyuan.layout.leftDock.data[type]) {
        return window.siyuan.layout.leftDock;
    }
    if (window.siyuan.layout.rightDock.data[type]) {
        return window.siyuan.layout.rightDock;
    }
    if (window.siyuan.layout.bottomDock.data[type]) {
        return window.siyuan.layout.bottomDock;
    }
};

export const newCenterEmptyTab = (app: App) => {
    return new Tab({
        panel: `<div class="layout__empty">
    <img class="${!window.siyuan.config.readonly ? "fn__none" : ""}" src="/stage/icon.png" style="width: 256px;margin-top: -48px;">
    <div class="b3-list b3-list--background">
        <div class="b3-list-item" id="editorEmptySearch">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconSearch"></use></svg>
            <span>${window.siyuan.languages.search}</span>
            <kbd class="b3-list-item__meta fn__kbd">${updateHotkeyTip(window.siyuan.config.keymap.general.globalSearch.custom)}</kbd>
        </div>
        <div id="editorEmptyRecent" class="b3-list-item">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconRecentDocs"></use></svg>
            <span>${window.siyuan.languages.recentDocs}</span>
            <kbd class="b3-list-item__meta fn__kbd">${updateHotkeyTip(window.siyuan.config.keymap.general.recentDocs.custom)}</kbd>
        </div>
        <div id="editorEmptyHistory" class="b3-list-item${window.siyuan.config.readonly ? " fn__none" : ""}">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconHistory"></use></svg>
            <span>${window.siyuan.languages.dataHistory}</span>
            <kbd class="b3-list-item__meta fn__kbd">${updateHotkeyTip(window.siyuan.config.keymap.general.dataHistory.custom)}</kbd>
        </div>
        <div class="b3-list-item${window.siyuan.config.readonly ? " fn__none" : ""}" id="editorEmptyFile">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconAddDoc"></use></svg>
            <span>${window.siyuan.languages.newFile}</span>
            <kbd class="b3-list-item__meta fn__kbd">${updateHotkeyTip(window.siyuan.config.keymap.general.newFile.custom)}</kbd>
        </div>
        <div class="b3-list-item${window.siyuan.config.readonly ? " fn__none" : ""}" id="editorEmptyNewNotebook">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconNewNoteBook"></use></svg>
            <span>${window.siyuan.languages.newNotebook}</span>
        </div>
        <div class="b3-list-item${window.siyuan.config.readonly ? " fn__none" : ""}" id="editorEmptyHelp">
            <svg class="b3-list-item__graphic"><use xlink:href="#iconHelp"></use></svg>
            <span>${window.siyuan.languages.userGuide}</span>
        </div>
    </div>
</div>`,
        callback(tab: Tab) {
            tab.panelElement.addEventListener("click", (event) => {
                let target = event.target as HTMLElement;
                while (target && !target.isEqualNode(tab.panelElement)) {
                    if (target.id === "editorEmptySearch") {
                        openSearch({
                            app,
                            hotkey: Constants.DIALOG_GLOBALSEARCH,
                        });
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    } else if (target.id === "editorEmptyRecent") {
                        openRecentDocs();
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    } else if (target.id === "editorEmptyHistory") {
                        openHistory(app);
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    } else if (target.id === "editorEmptyFile") {
                        newFile(app);
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    } else if (target.id === "editorEmptyNewNotebook") {
                        newNotebook();
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    } else if (target.id === "editorEmptyHelp") {
                        mountHelp();
                        event.stopPropagation();
                        event.preventDefault();
                        break;
                    }
                    target = target.parentElement;
                }
            });
        }
    });
};

export const copyTab = (app: App, tab: Tab) => {
    return new Tab({
        icon: tab.icon,
        docIcon: tab.docIcon,
        title: tab.title,
        callback(newTab: Tab) {
            let model: Model;
            if (tab.model instanceof Editor) {
                const newAction: TProtyleAction[] = [];
                // https://github.com/siyuan-note/siyuan/issues/12132
                tab.model.editor.protyle.block.action.forEach(item => {
                    if (item !== Constants.CB_GET_APPEND && item !== Constants.CB_GET_BEFORE && item !== Constants.CB_GET_HTML) {
                        newAction.push(item);
                    }
                });
                model = new Editor({
                    app,
                    tab: newTab,
                    blockId: tab.model.editor.protyle.block.id,
                    rootId: tab.model.editor.protyle.block.rootID,
                    // https://github.com/siyuan-note/siyuan/issues/12150
                    action: newAction,
                    afterInitProtyle(editor) {
                        // https://github.com/siyuan-note/siyuan/issues/13851
                        if (tab.model instanceof Editor) {
                            const copyResizeTopElement = tab.model.editor.protyle.wysiwyg.element.querySelector("[data-resize-top]");
                            if (copyResizeTopElement) {
                                const newElement = editor.protyle.wysiwyg.element.querySelector(`[data-node-id="${copyResizeTopElement.getAttribute("data-node-id")}"]`);
                                if (newElement) {
                                    editor.protyle.observerLoad?.disconnect();
                                    newElement.scrollIntoView();
                                    editor.protyle.contentElement.scrollTop += parseInt(copyResizeTopElement.getAttribute("data-resize-top"));
                                }
                            }
                        }
                    }
                });
            } else if (tab.model instanceof Asset) {
                model = new Asset({
                    app,
                    tab: newTab,
                    path: tab.model.path
                });
            } else if (tab.model instanceof Graph) {
                model = new Graph({
                    app,
                    tab: newTab,
                    blockId: tab.model.blockId,
                    rootId: tab.model.rootId,
                    notebookId: tab.model.notebookId,
                    type: tab.model.type,
                });
            } else if (tab.model instanceof Files) {
                model = new Files({
                    app,
                    tab: newTab
                });
            } else if (tab.model instanceof Outline) {
                model = new Outline({
                    app,
                    tab: newTab,
                    blockId: tab.model.blockId,
                    notebookId: tab.model.notebookId,
                    type: tab.model.type,
                    isPreview: tab.model.isPreview
                });
            } else if (tab.model instanceof Backlink) {
                model = new Backlink({
                    app,
                    tab: newTab,
                    blockId: tab.model.blockId,
                    rootId: tab.model.rootId,
                    notebookId: tab.model.notebookId,
                    type: tab.model.type
                });
            } else if (tab.model instanceof Bookmark) {
                model = new Bookmark(app, newTab);
            } else if (tab.model instanceof Tag) {
                model = new Tag(app, newTab);
            } else if (tab.model instanceof Search) {
                model = new Search({
                    app,
                    tab: newTab,
                    config: cloneSearchConfig(tab.model.config)
                });
            } else if (tab.model instanceof Custom) {
                const custom = tab.model as Custom;
                model = newModelByInitData(app, newTab, {
                    instance: "Custom",
                    customModelType: custom.type,
                    customModelData: custom.data,
                });
            } else if (!tab.model && tab.headElement) {
                const initData = JSON.parse(tab.headElement.getAttribute("data-initdata") || "{}");
                if (initData) {
                    model = newModelByInitData(app, newTab, initData);
                }
            }
            newTab.addModel(model);
        }
    });
};

const pushRootID = (rootIDs: string[], item: Tab) => {
    let id;
    if (item.model instanceof Editor) {
        id = item.model.editor.protyle.block.rootID;
    } else if (!item.model) {
        const initTab = item.headElement.getAttribute("data-initdata");
        if (initTab) {
            try {
                const initTabData = JSON.parse(initTab);
                if (initTabData && initTabData.instance === "Editor" && initTabData.rootId) {
                    id = initTabData.rootId;
                }
            } catch (e) {
                console.warn("Failed to parse tab init data:", e);
            }
        }
    }
    if (id) {
        rootIDs.push(id);
    }
};

export const closeTabByType = async (tab: Tab, type: "closeOthers" | "closeAll" | "other", tabs?: Tab[]) => {
    const wnd = tab.parent;
    const closing: Promise<string[]>[] = [];
    const focusRemainingTab = () => {
        // A user may have switched tabs while title persistence was pending.
        if (wnd.children.some(item => item.headElement?.classList.contains("item--focus"))) return;
        const remaining = wnd.children.includes(tab) && tab.headElement ? tab :
            [...wnd.children].reverse().find(item => item.headElement);
        if (remaining) wnd.switchTab(remaining.headElement, true);
    };
    const close = async (item: Tab, animate: boolean) => {
        const rootIDs: string[] = [];
        pushRootID(rootIDs, item);
        const closed = await item.parent.removeTab(item.id, true, animate);
        if (closed) focusRemainingTab();
        return closed ? rootIDs : [];
    };
    if (type === "closeOthers") {
        // Closing may wait for title persistence or be blocked by an upload.
        for (const item of [...tab.parent.children]) {
            if (item.id !== tab.id && item.headElement && !item.headElement.classList.contains("item--pin")) {
                closing.push(close(item, false));
            }
        }
    } else if (type === "closeAll") {
        for (const item of [...tab.parent.children]) {
            if (item.headElement && !item.headElement.classList.contains("item--pin")) {
                closing.push(close(item, true));
            }
        }
    } else if (tabs?.length > 0) {
        for (const item of [...tabs]) {
            if (item.headElement && !item.headElement.classList.contains("item--pin")) {
                closing.push(Promise.resolve(item.parent.removeTab(item.id)).then((): string[] => []));
            }
        }
    }
    focusRemainingTab();
    const rootIDs = (await Promise.all(closing)).flat();
    // 批量更新文档关闭时间
    if (rootIDs.length > 0) {
        fetchPost("/api/storage/batchUpdateRecentDocCloseTime", {rootIDs});
    }
    focusRemainingTab();
};
