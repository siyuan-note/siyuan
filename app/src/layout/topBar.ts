import {toggleMenu} from "../menus/menuToggle";
import {
    isInMobileApp,
    setStorageVal,
    updateHotkeyTip
} from "../protyle/util/compatibility";
import {exitSiYuan, processSync} from "../dialog/processSystem";
import {goBack, goForward} from "../util/backForward";
import {syncGuide} from "../sync/syncGuide";
import {mainMenu} from "../menus/mainMenu";
import {initTopBarMenu} from "../menus/topBar";
import {MenuItem} from "../menus/Menu";
import {hideTooltip} from "../dialog/tooltip";
import {setMode} from "../util/assets";
import {openSetting} from "../config";
import {openSearch} from "../search/spread";
import type {App} from "../index";
/// #if !BROWSER
import {ipcRenderer, webFrame} from "electron";
/// #endif
import {Constants} from "../constants";
import {isBrowser, isWindow, setToolbarLeftMac} from "../util/functions";
import {fetchPost} from "../util/fetch";
import {needSubscribe} from "../util/needSubscribe";
import dayjs from "dayjs";
import {exportLayout, resizeTopBar} from "./util";
import {setTabPosition} from "./tabUtil";
import {commandPanel} from "../boot/globalEvent/command/panel";
import {openTopBarMenu} from "../plugin/openTopBarMenu";
import {newDailyNote} from "../util/mount";
import {openCard} from "../card/openCard";
import {openFlashcardV2ToolbarMenu} from "../card/flashcardV2";
import {getWorkspaceName, setTitle} from "../util/processTitle";
import {bindTopBarDrag} from "./topBarDrag";
import {
    applyTopBarEntryVisibility,
    setEntryOrderValue,
} from "../config/entryVisibility/runtime";
import {TOP_BAR_ROOT_PATH} from "../config/entryVisibility/catalog";
import {escapeAttr} from "../util/escape";

const sendTrafficLightPosition = (zoom: number) => {
    /// #if !BROWSER
    const position = Constants.SIZE_ZOOM.find((item) => item.zoom === zoom).position;
    ipcRenderer.send(Constants.SIYUAN_CMD, {
        cmd: "setTrafficLightPosition",
        zoom,
        position: {
            x: position.x,
            y: ((window.siyuan.config.appearance.hideToolbar && !isWindow()) ? 5 * zoom : 0) + position.y,
        },
    });
    /// #endif
};

/** 同步顶栏隐藏后的布局（运行时切换 hideToolbar 时调用） */
export const syncHideToolbarLayout = () => {
    document.body.classList.toggle("body--toolbar-hide", window.siyuan.config.appearance.hideToolbar);
    resizeTopBar();
    /// #if !BROWSER
    if (!isWindow()) {
        sendTrafficLightPosition(window.siyuan.storage[Constants.LOCAL_ZOOM]);
        if (!window.siyuan.config.appearance.hideToolbar) {
            const tabHeader = document.querySelector('.layout__wnd--active .layout-tab-bar .item--focus[data-type="tab-header"]') ||
                document.querySelector('.layout-tab-bar .item--focus[data-type="tab-header"]');
            const title = tabHeader?.querySelector(".item__text")?.textContent || "";
            setTitle(title, !title, tabHeader?.querySelector(".item__icon"));
        }
    } else {
        return;
    }
    /// #endif
    setTabPosition(false, true);
};

export const updateBarModeIcon = () => {
    document.querySelector("#barMode use")?.setAttribute(
        "xlink:href",
        `#icon${window.siyuan.config.appearance.modeOS ? "Mode" : (window.siyuan.config.appearance.mode === 0 ? "Light" : "Dark")}`
    );
};

export const initBar = (app: App) => {
    const toolbarElement = document.getElementById("toolbar");
    const flashcardHotkey = updateHotkeyTip(window.siyuan.config.keymap.general.riffCard.custom);
    const flashcardLabel = `${window.siyuan.languages.riffCard} ${flashcardHotkey}`.trim();
    const flashcardTip = window.siyuan.languages.flashcardToolbarTip.replace("${hotkey}", flashcardHotkey ? " " + flashcardHotkey : "");
    toolbarElement.innerHTML = `
<div id="${Constants.MENU_BAR_MAIN_MENU}" class="ariaLabel toolbar__item" aria-label="${window.siyuan.languages.mainMenu} ${updateHotkeyTip(window.siyuan.config.keymap.general.mainMenu.custom)}">
    <span class="toolbar__text">${getWorkspaceName()}</span>
    <svg class="toolbar__svg"><use xlink:href="#iconDown"></use></svg>
</div>
<div id="barSync" data-topbar-entry="barSync" class="ariaLabel toolbar__item${window.siyuan.config.readonly ? " fn__none" : ""}">
    <svg><use xlink:href="#iconCloudSucc"></use></svg>
</div>
<button id="barDailyNote" data-topbar-entry="barDailyNote" class="ariaLabel toolbar__item${window.siyuan.config.readonly ? " fn__none" : ""}" aria-label="${window.siyuan.languages.dailyNote} ${updateHotkeyTip(window.siyuan.config.keymap.general.dailyNote.custom)}">
    <svg><use xlink:href="#iconCalendarPlus"></use></svg>
</button>
<button id="barRiffCard" data-topbar-entry="barRiffCard" class="ariaLabel toolbar__item${window.siyuan.config.readonly ? " fn__none" : ""}" aria-label="${escapeAttr(flashcardTip)}">
    <svg><use xlink:href="#iconRiffCard"></use></svg>
</button>
<button id="barBack" data-topbar-entry="barBack" class="ariaLabel toolbar__item toolbar__item--disabled" aria-label="${window.siyuan.languages.goBack} ${updateHotkeyTip(window.siyuan.config.keymap.general.goBack.custom)}">
    <svg><use xlink:href="#iconBack"></use></svg>
</button>
<button id="barForward" data-topbar-entry="barForward" class="ariaLabel toolbar__item toolbar__item--disabled" aria-label="${window.siyuan.languages.goForward} ${updateHotkeyTip(window.siyuan.config.keymap.general.goForward.custom)}">
    <svg><use xlink:href="#iconForward"></use></svg>
</button>
<div class="fn__flex-1 fn__ellipsis" id="drag"><span class="fn__none">开发版，使用前请进行备份 Development version, please backup before use</span></div>
<div id="toolbarVIP" data-topbar-entry="toolbarVIP" class="fn__flex${window.siyuan.config.readonly ? " fn__none" : ""}" aria-label="${window.siyuan.languages.accountDisplayVIP}"></div>
<div id="toolbarTitle" data-topbar-entry="toolbarTitle" class="fn__flex${window.siyuan.config.readonly ? " fn__none" : ""}" aria-label="${window.siyuan.languages.accountDisplayTitle}"></div>
<div id="barPlugins" data-topbar-entry="barPlugins" class="toolbar__item ariaLabel" aria-label="${window.siyuan.languages.plugin}">
    <svg><use xlink:href="#iconPlugin"></use></svg>
</div>
<div id="barCommand" data-topbar-entry="barCommand" class="toolbar__item ariaLabel" aria-label="${window.siyuan.languages.commandPanel} ${updateHotkeyTip(window.siyuan.config.keymap.general.commandPanel.custom)}">
    <svg><use xlink:href="#iconTerminal"></use></svg>
</div>
<div id="barSearch" data-topbar-entry="barSearch" class="toolbar__item ariaLabel" aria-label="${window.siyuan.languages.globalSearch} ${updateHotkeyTip(window.siyuan.config.keymap.general.globalSearch.custom)}">
    <svg><use xlink:href="#iconSearch"></use></svg>
</div>
<div id="barZoom" data-topbar-entry="barZoom" class="toolbar__item ariaLabel${(window.siyuan.storage[Constants.LOCAL_ZOOM] === 1 || isBrowser()) ? " fn__none" : ""}" aria-label="${window.siyuan.languages.zoom}">
    <svg><use xlink:href="#iconZoom${window.siyuan.storage[Constants.LOCAL_ZOOM] > 1 ? "In" : "Out"}"></use></svg>
</div>
<div id="barMode" data-topbar-entry="barMode" class="toolbar__item ariaLabel${window.siyuan.config.readonly ? " fn__none" : ""}" aria-label="${window.siyuan.languages.appearanceMode}">
    <svg><use xlink:href="#icon${window.siyuan.config.appearance.modeOS ? "Mode" : (window.siyuan.config.appearance.mode === 0 ? "Light" : "Dark")}"></use></svg>
</div>
${isInMobileApp() ? `<div id="barExit" data-topbar-entry="barExit" class="ft__error toolbar__item ariaLabel" aria-label="${window.siyuan.languages.safeQuit}">
    <svg><use xlink:href="#iconQuit"></use></svg>
</div>` : ""}
<div id="barMore" class="toolbar__item ariaLabel" aria-label="${window.siyuan.languages.more}">
    <svg><use xlink:href="#iconMore"></use></svg>
</div>
<div class="toolbar__window-gap" aria-hidden="true"></div>
<div class="fn__flex" id="windowControls"></div>`;
    applyTopBarEntryVisibility();
    bindTopBarDrag(toolbarElement, (order) => setEntryOrderValue(TOP_BAR_ROOT_PATH, order));
    const updateTopBarLayout = () => {
        applyTopBarEntryVisibility();
        resizeTopBar();
        setTabPosition(true);
    };
    window.addEventListener("siyuan-entry-visibility", updateTopBarLayout);
    window.addEventListener("siyuan-topbar-change", updateTopBarLayout);
    processSync();
    /// #if !BROWSER
    ipcRenderer.on(Constants.SIYUAN_TOPBAR_CONTEXT_MENU, (event, position: IPosition) => {
        hideTooltip();
        initTopBarMenu().popup(position);
    });
    /// #endif
    toolbarElement.addEventListener("click", (event: MouseEvent) => {
        let target = event.target as HTMLElement;
        if (typeof event.detail === "string") {
            target = toolbarElement.querySelector("#" + event.detail);
        }
        while (!target.classList.contains("toolbar")) {
            const targetId = typeof event.detail === "string" ? event.detail : target.id;
            if (targetId === "barBack") {
                goBack(app);
                event.stopPropagation();
                break;
            } else if (targetId === "barMore") {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_BAR_MORE);
                        (target.getAttribute("data-hideids") || "").split(",").forEach((itemId) => {
                            // data-hideids 可能为空字符串，split(",") 会得到 [""]，导致 querySelector("#") 抛出无效选择器异常
                            if (!itemId) {
                                return;
                            }
                            const hideElement = document.getElementById(itemId);
                            const useElement = hideElement.querySelector("use");
                            const menuOptions: IMenu = {
                                label: itemId === "barRiffCard" ? flashcardLabel : hideElement.getAttribute("aria-label"),
                                icon: itemId === "toolbarVIP" || itemId === "toolbarTitle" ? "iconAccount" :
                                    (useElement ? useElement.getAttribute("xlink:href").substring(1) : undefined),
                                click: () => {
                                    if (itemId.startsWith("plugin")) {
                                        hideElement.dispatchEvent(new CustomEvent("click"));
                                    } else {
                                        toolbarElement.dispatchEvent(new CustomEvent("click", {detail: itemId}));
                                    }
                                }
                            };
                            if (!useElement && hideElement.querySelector("svg")) {
                                const svgElement = hideElement.querySelector("svg").cloneNode(true) as HTMLElement;
                                svgElement.classList.add("b3-menu__icon");
                                menuOptions.iconHTML = svgElement.outerHTML;
                            }
                            window.siyuan.menus.menu.append(new MenuItem(menuOptions).element);
                        });
                        const rect = target.getBoundingClientRect();
                        session.show(() => window.siyuan.menus.menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true}));

                    },
                });
            event.stopPropagation();
                break;
            } else if (targetId === "barForward") {
                goForward(app);
                event.stopPropagation();
                break;
            } else if (targetId === "barDailyNote") {
                newDailyNote(app);
                event.stopPropagation();
                break;
            } else if (targetId === "barRiffCard") {
                openCard(app, true);
                event.stopPropagation();
                break;
            } else if (targetId === "barSync") {
                syncGuide(app);
                event.stopPropagation();
                break;
            } else if (targetId === Constants.MENU_BAR_MAIN_MENU) {
                mainMenu(app, target.getBoundingClientRect(), false, target);
                event.stopPropagation();
                break;
            } else if (targetId === "barExit") {
                event.stopPropagation();
                exportLayout({
                    errorExit: true,
                    cb: exitSiYuan,
                });
                break;
            } else if (targetId === "barMode") {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_BAR_MODE);
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "themeLight",
                            label: window.siyuan.languages.themeLight,
                            icon: "iconLight",
                            current: window.siyuan.config.appearance.mode === 0 && !window.siyuan.config.appearance.modeOS,
                            click: () => {
                                setMode(0);
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "themeDark",
                            label: window.siyuan.languages.themeDark,
                            current: window.siyuan.config.appearance.mode === 1 && !window.siyuan.config.appearance.modeOS,
                            icon: "iconDark",
                            click: () => {
                                setMode(1);
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "themeOS",
                            label: window.siyuan.languages.themeOS,
                            current: window.siyuan.config.appearance.modeOS,
                            icon: "iconMode",
                            click: () => {
                                setMode(2);
                            }
                        }).element);
                        let rect = target.getBoundingClientRect();
                        if (rect.width === 0) {
                            rect = toolbarElement.querySelector("#barMore").getBoundingClientRect();
                        }
                        session.show(() => window.siyuan.menus.menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true}));

                    },
                });
            event.stopPropagation();
                break;
            } else if (targetId === "toolbarVIP" || targetId === "toolbarTitle") {
                if (!window.siyuan.config.readonly) {
                    openSetting(app, "sync");
                }
                event.stopPropagation();
                break;
            } else if (targetId === "barSearch") {
                openSearch({
                    app,
                    hotkey: Constants.DIALOG_GLOBALSEARCH
                });
                event.stopPropagation();
                break;
            } else if (targetId === "barPlugins") {
                openTopBarMenu(app, target);
                event.stopPropagation();
                break;
            } else if (targetId === "barCommand") {
                // 命令面板在桌面端是独立对话框，不自建共享菜单，因此不接入共享菜单的开关状态，开关由面板自身处理
                commandPanel(app);
                event.stopPropagation();
                break;
            } else if (targetId === "barZoom") {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_BAR_ZOOM);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.zoomIn,
                            icon: "iconZoomIn",
                            accelerator: "⌘=",
                            click: () => {
                                setZoom("zoomIn");
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.zoomOut,
                            accelerator: "⌘-",
                            icon: "iconZoomOut",
                            click: () => {
                                setZoom("zoomOut");
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.reset,
                            icon: "iconRefresh",
                            accelerator: "⌘0",
                            click: () => {
                                setZoom("restore");
                            }
                        }).element);
                        let rect = target.getBoundingClientRect();
                        if (rect.width === 0) {
                            rect = toolbarElement.querySelector("#barMore").getBoundingClientRect();
                        }
                        session.show(() => window.siyuan.menus.menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true}));

                    },
                });
            event.stopPropagation();
                break;
            }
            target = target.parentElement;
        }
    });
    toolbarElement.addEventListener("contextmenu", event => {
        const anchor = (event.target as HTMLElement).closest<HTMLElement>("#barRiffCard");
        if (anchor) {
            event.preventDefault();
            event.stopPropagation();
            openFlashcardV2ToolbarMenu(app, anchor);
        }
    });
    const barSyncElement = toolbarElement.querySelector("#barSync");
    const syncNowLabel = window.siyuan.languages.syncNow + " " + updateHotkeyTip(window.siyuan.config.keymap.general.syncNow.custom);
    barSyncElement.addEventListener("mouseenter", (event) => {
        event.stopPropagation();
        event.preventDefault();
        fetchPost("/api/sync/getSyncInfo", {}, (response) => {
            let html = response.data.stat;
            if (window.siyuan.config.sync.enabled && (0 !== window.siyuan.config.sync.provider || !needSubscribe(""))) {
                if (response.data.synced > 0) {
                    html = window.siyuan.languages._kernel[82].replace("%s", dayjs(response.data.synced).format("YYYY-MM-DD HH:mm")) + "<br>&emsp;" + html;
                }
                if (response.data.kernels.length > 0) {
                    if (html) {
                        html += "<br>";
                    }
                    html += window.siyuan.languages.currentKernel + "<br>";
                    html += "&emsp;" + response.data.kernel + "/" + window.siyuan.config.system.kernelVersion + " (" + window.siyuan.config.system.os + "/" + window.siyuan.config.system.name + ")<br>";
                    html += window.siyuan.languages.otherOnlineKernels + "<br>";
                    response.data.kernels.forEach((item: {
                        os: string;
                        ver: string;
                        hostname: string;
                        id: string;
                    }) => {
                        html += `&emsp;${item.id}/${item.ver} (${item.os}/${item.hostname}) <br>`;
                    });
                }
            }
            barSyncElement.setAttribute("aria-label", html || syncNowLabel);
        });
    });
    barSyncElement.setAttribute("aria-label", window.siyuan.config.sync.stat || syncNowLabel);
    if (window.siyuan.config.appearance.hideToolbar) {
        document.body.classList.add("body--toolbar-hide");
    }
};

export const setZoom = (type: "zoomIn" | "zoomOut" | "restore") => {
    /// #if !BROWSER
    let zoom = 1;
    if (type === "zoomIn") {
        Constants.SIZE_ZOOM.find((item, index) => {
            if (item.zoom === window.siyuan.storage[Constants.LOCAL_ZOOM]) {
                zoom = Constants.SIZE_ZOOM[index + 1]?.zoom || 3;
                return true;
            }
        });
    } else if (type === "zoomOut") {
        Constants.SIZE_ZOOM.find((item, index) => {
            if (item.zoom === window.siyuan.storage[Constants.LOCAL_ZOOM]) {
                zoom = Constants.SIZE_ZOOM[index - 1]?.zoom || 0.67;
                return true;
            }
        });
    }

    webFrame.setZoomFactor(zoom);
    setToolbarLeftMac(zoom);
    sendTrafficLightPosition(zoom);
    window.siyuan.storage[Constants.LOCAL_ZOOM] = zoom;
    setStorageVal(Constants.LOCAL_ZOOM, zoom);
    if (!isWindow()) {
        const barZoomElement = document.getElementById("barZoom");
        if (zoom === 1) {
            barZoomElement.classList.add("fn__none");
        } else {
            if (zoom > 1) {
                barZoomElement.querySelector("use").setAttribute("xlink:href", "#iconZoomIn");
            } else {
                barZoomElement.querySelector("use").setAttribute("xlink:href", "#iconZoomOut");
            }
            barZoomElement.classList.remove("fn__none");
        }
    }
    /// #endif
};
