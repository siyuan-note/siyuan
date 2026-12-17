import {adjustLayout, exportLayout, JSONToLayout, resetLayout, resizeTopBar} from "../layout/util";
import {initAndroidTabletInsets} from "../layout/androidTabletInsets";
import {resizeTabs, setTabPosition} from "../layout/tabUtil";
/// #if BROWSER
import {initHarmonyWindowControls} from "./harmonyWindowControls";
/// #endif
import {applyPlatformClasses, initWindowOpenOverride, isMac, setStorageVal, updateHotkeyTip} from "../protyle/util/compatibility";
/// #if !BROWSER
import {initNativeDialogOverride} from "../protyle/util/compatibility";
/// #endif
/// #if !BROWSER
import {ipcRenderer, webFrame} from "electron";
import * as path from "path";
import {afterExport} from "../protyle/export/util";
import {savePDF} from "../protyle/export/savePDF";
import {onWindowsMsg} from "../window/onWindowsMsg";
import {
    applyWindowState,
    initWindowControls,
    loadWindowButtonLayout,
    observeLeftWindowControls,
    observeRightWindowControls
} from "./windowControls";
import {observeMacWindowButtonPosition} from "./macWindowButtons";
import {dispatchEditorHistory} from "../protyle/undo/menuHistory";
/// #endif
import {Constants} from "../constants";
import {appearanceConfigApi} from "../config/tabs/appearanceRuntime";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {enqueueAppearanceUpdate, initAssets, setInlineStyle} from "../util/assets";
import {renderSnippet} from "../config/util/snippets";
import {openFile} from "../editor/util";
import {exitSiYuan} from "../dialog/processSystem";
import {isWindow, setToolbarLeftMac} from "../util/functions";
import {initStatus} from "../layout/status";
import {showMessage} from "../dialog/message";
import {initBar} from "../layout/topBar";
import {openSetting} from "../config";
import {mountHelp} from "../util/mount";
import {openChangelog} from "./openChangelog";
import type {App} from "../index";
import {initWindowEvent} from "./globalEvent/event";
import {sendGlobalShortcut} from "./globalEvent/globalShortcut";
import {closeWindow} from "../window/closeWin";
import {correctHotkey, syncAppMenuShortcuts} from "./globalEvent/commonHotkey";
import {syncMarkdownKeymap} from "../markdown/keymapSync";
import {recordBeforeResizeTop} from "../protyle/util/resize";
import {processSiYuanUri} from "../util/uri";
import {getAllEditor} from "../layout/getAll";
import {openDesktopOnboarding} from "../onboarding";
import {ensureUILayout} from "../util/ensureUILayout";
import {dispatchPluginGlobalShortcut} from "../plugin/globalShortcut";
import {requestResponsiveDockLayout} from "../layout/dock/responsive";
import {getHostCapabilities, setHostConnection, type TKernelConnection} from "../util/hostCapabilities";
import {setLastExportPath} from "../protyle/export/path";

export const loadDesktopHostConnection = async () => {
    /// #if !BROWSER
    try {
        // 加载扩展前先读取主进程的连接能力，信任状态不从远程配置或页面参数获取。
        setHostConnection(await ipcRenderer.invoke(Constants.SIYUAN_GET, {cmd: "kernelConnection"}));
    } catch (error) {
        console.error("load desktop host connection failed:", error);
    }
    /// #endif
};

export const initDesktopHost = async () => {
    /// #if !BROWSER
    try {
        const connection = await ipcRenderer.invoke(Constants.SIYUAN_INIT, {
            languages: window.siyuan.languages["_trayMenu"],
            workspaceDir: getHostCapabilities().workspaces ? window.siyuan.config.system.workspaceDir : "",
            port: location.port,
            remote: getHostCapabilities().remoteKernel,
        }) as TKernelConnection | undefined;
        setHostConnection(connection);
    } catch (error) {
        console.error("initialize desktop host failed:", error);
    }
    /// #endif
};

export const onGetConfig = async (isStart: boolean, app: App) => {
    correctHotkey(app);
    applyPlatformClasses();
    /// #if !BROWSER
    await initDesktopHost();
    webFrame.setZoomFactor(window.siyuan.storage[Constants.LOCAL_ZOOM]);
    /// #endif
    ensureUILayout();
    initWindowEvent(app);
    const snippetReady = renderSnippet(Constants.TIMEOUT_SNIPPET_LOAD);
    const layoutReady = new Promise<void>((resolve) => {
        fetchPost("/api/system/getEmojiConf", {}, response => {
            window.siyuan.emojis = response.data as IEmoji[];
            snippetReady.then(() => {
                try {
                    JSONToLayout(app, isStart);
                    /// #if !BROWSER
                    sendGlobalShortcut(app);
                    /// #endif
                    openChangelog();
                } catch (e) {
                    resetLayout();
                }
                openDesktopOnboarding(app);
                resolve();
            });
        });
    });
    initBar(app);
    initStatus();
    /// #if BROWSER
    initAndroidTabletInsets(() => {
        resizeTopBar();
        setTabPosition(true);
    });
    /// #endif
    const windowReady = initWindow(app);
    initWindowOpenOverride(app);
    /// #if !BROWSER
    initNativeDialogOverride();
    /// #endif
    appearanceConfigApi.apply(window.siyuan.config.appearance);
    initAssets(true);
    const inlineStyleReady = enqueueAppearanceUpdate(async () => {
        await setInlineStyle();
    });
    if (window.siyuan.config.system.safeMode) {
        // 安全模式已禁用代码片段、插件、自定义主题和图标
        showMessage(window.siyuan.languages.safeModeTip);
    }
    let resizeTimeout = 0;
    let firstResize = true;
    window.addEventListener("resize", () => {
        requestResponsiveDockLayout();
        if (firstResize) {
            recordBeforeResizeTop();
            firstResize = false;
        }
        window.clearTimeout(resizeTimeout);
        resizeTimeout = window.setTimeout(() => {
            adjustLayout();
            resizeTabs();
            resizeTopBar();
            setTabPosition(true);
            window.siyuan.menus.menu.resetPosition();
            firstResize = true;
            if (window.siyuan.menus.menu.element.classList.contains("fn__none") &&
                getSelection().rangeCount > 0) {
                const range = getSelection().getRangeAt(0);
                getAllEditor().forEach(item => {
                    if (item.protyle.wysiwyg.element.contains(range.startContainer)) {
                        item.protyle.toolbar.render(item.protyle, range);
                    }
                });
            }
            window.siyuan.dialogs.forEach(item => {
                item.resize();
            });
        }, Constants.TIMEOUT_RESIZE);
    });
    /// #if BROWSER
    initHarmonyWindowControls();
    /// #endif
    await Promise.all([layoutReady, windowReady, inlineStyleReady]);
    adjustLayout();
    /// #if !BROWSER
    observeMacWindowButtonPosition(document.getElementById("toolbar"));
    /// #endif
};

export const initWindow = async (app: App) => {
    /// #if !BROWSER
    // 主窗口和独立窗口都先同步本地化菜单，不依赖后续异步窗口状态查询。
    syncAppMenuShortcuts();
    syncMarkdownKeymap(true);
    ipcRenderer.send(Constants.SIYUAN_CMD, {
        cmd: "setSpellCheckerLanguages",
        languages: window.siyuan.config.editor.spellcheckLanguages
    });
    const winOnClose = (close = false) => {
        exportLayout({
            cb() {
                if (window.siyuan.config.appearance.closeButtonBehavior === 1 && !close) {
                    // 最小化
                    if ("windows" === window.siyuan.config.system.os) {
                        ipcRenderer.send(Constants.SIYUAN_CONFIG_TRAY, {
                            languages: window.siyuan.languages["_trayMenu"],
                        });
                    } else {
                        ipcRenderer.send(Constants.SIYUAN_CMD, "closeButtonBehavior");
                    }
                } else {
                    exitSiYuan();
                }
            },
            errorExit: true
        });
    };

    ipcRenderer.on(Constants.SIYUAN_EVENT, (event, cmd) => {
        if (cmd === "undo" || cmd === "redo") {
            if (!dispatchEditorHistory(cmd)) {
                ipcRenderer.send(Constants.SIYUAN_CMD, cmd);
            }
            return;
        }
        applyWindowState(cmd);
        if (cmd === "focus") {
            // 由于 https://github.com/siyuan-note/siyuan/issues/10060 和新版 electron 应用切出再切进会保持光标，故移除 focus
            window.siyuan.altIsPressed = false;
            window.siyuan.ctrlIsPressed = false;
            window.siyuan.shiftIsPressed = false;
        } else if (cmd === "enter-full-screen") {
            setTabPosition();
        } else if (cmd === "leave-full-screen") {
            setTabPosition();
        }
    });
    if (!isWindow()) {
        void import("../card/flashcardV2ManagementWindow").then(({bindFlashcardManagementMainWindow}) =>
            bindFlashcardManagementMainWindow());
        ipcRenderer.on(Constants.SIYUAN_OPEN_URL, (event, url) => {
            processSiYuanUri(app, url);
        });
    }
    ipcRenderer.on(Constants.SIYUAN_OPEN_FILE, (event, data) => {
        if (!data.app) {
            data.app = app;
        }
        openFile(data);
    });
    ipcRenderer.on(Constants.SIYUAN_OPEN_SETTING, () => {
        openSetting(app);
    });
    ipcRenderer.on(Constants.SIYUAN_OPEN_HELP, () => {
        mountHelp();
    });
    ipcRenderer.on(Constants.SIYUAN_SAVE_CLOSE, (event, close) => {
        if (isWindow()) {
            closeWindow(app);
        } else {
            winOnClose(close);
        }
    });
    ipcRenderer.send(Constants.SIYUAN_EVENT, {appMenuHistory: true});
    ipcRenderer.on(Constants.SIYUAN_SEND_WINDOWS, (e, ipcData: IWebSocketData) => {
        onWindowsMsg(ipcData);
    });
    ipcRenderer.on(Constants.SIYUAN_HOTKEY, (e, data) => {
        if (Array.isArray(data.newlyFailed)) {
            if (data.newlyFailed.length) {
                showMessage(window.siyuan.languages.keymapSystemScope + " " + window.siyuan.languages.conflict +
                    " [" + data.newlyFailed.map(updateHotkeyTip).join("] [") + "]");
            }
        } else if (!isWindow()) {
            dispatchPluginGlobalShortcut(app.plugins, data.hotkey, window.siyuan.config.keymap.plugin, isMac());
        }
    });
    ipcRenderer.on(Constants.SIYUAN_EXPORT_PDF, async (e, ipcData) => {
        if (!getHostCapabilities().importExport) {
            return;
        }
        const pdfFilePath = ipcData.filePath;
        if (!pdfFilePath) {
            return;
        }
        const savePath = path.dirname(pdfFilePath);
        setLastExportPath(savePath);
        const msgId = showMessage(window.siyuan.languages.exporting, -1);
        window.siyuan.storage[Constants.LOCAL_EXPORTPDF] = {
            titleImage: ipcData.titleImage !== false,
            addTitle: ipcData.addTitle ?? window.siyuan.storage[Constants.LOCAL_EXPORTPDF]?.addTitle,
            removeAssets: ipcData.removeAssets,
            keepFold: ipcData.keepFold,
            mergeSubdocs: ipcData.mergeSubdocs,
            mergeDocHeadingMode: ipcData.mergeDocHeadingMode,
            mergeContentHeadingMode: ipcData.mergeContentHeadingMode,
            watermark: ipcData.watermark,
            landscape: ipcData.pdfOptions.landscape,
            marginType: ipcData.pdfOptions.marginType,
            pageSize: ipcData.pageSize,
            scale: ipcData.pdfOptions.scale,
            marginTop: ipcData.pdfOptions.margins.top,
            marginRight: ipcData.pdfOptions.margins.right,
            marginBottom: ipcData.pdfOptions.margins.bottom,
            marginLeft: ipcData.pdfOptions.margins.left,
            paged: ipcData.paged,
            headingPageBreakLevels: ipcData.headingPageBreakLevels,
        };
        setStorageVal(Constants.LOCAL_EXPORTPDF, window.siyuan.storage[Constants.LOCAL_EXPORTPDF]);
        try {
            if (window.siyuan.config.export.pdfFooter.trim()) {
                const response = await fetchSyncPost("/api/template/renderSprig", {template: window.siyuan.config.export.pdfFooter});
                if (response.code !== 0) {
                    throw new Error(response.msg);
                }
                ipcData.pdfOptions.displayHeaderFooter = true;
                ipcData.pdfOptions.headerTemplate = "<span></span>";
                ipcData.pdfOptions.footerTemplate = `<div style="text-align:center;width:100%;font-size:10px;line-height:12px;">
${response.data.replace("%pages", "<span class=totalPages></span>").replace("%page", "<span class=pageNumber></span>")}
</div>`;
            }
            const pdfData = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
                cmd: "printToPDF",
                pdfOptions: ipcData.pdfOptions,
                webContentsId: ipcData.webContentsId
            });
            const saved = await savePDF(pdfFilePath, pdfData, async (temporaryPath) => {
                const processed = await fetchSyncPost("/api/export/processPDF", {
                    id: ipcData.rootId,
                    exportAssets: true,
                    merge: ipcData.mergeSubdocs,
                    mergeDocHeadingMode: ipcData.mergeDocHeadingMode,
                    mergeContentHeadingMode: ipcData.mergeContentHeadingMode,
                    path: temporaryPath,
                    removeAssets: ipcData.removeAssets,
                    watermark: ipcData.watermark
                });
                if (processed.code !== 0) {
                    showMessage(processed.msg, 0, "error", msgId);
                    return false;
                }
                return true;
            });
            if (!saved) {
                return;
            }
            ipcRenderer.send(Constants.SIYUAN_CMD, {cmd: "destroy", webContentsId: ipcData.webContentsId});
            afterExport(pdfFilePath, msgId);
        } catch (e) {
            console.error(e);
            showMessage(window.siyuan.languages._kernel[290], 0, "error", msgId);
            ipcRenderer.send(Constants.SIYUAN_CMD, {cmd: "destroy", webContentsId: ipcData.webContentsId});
        }
        ipcRenderer.send(Constants.SIYUAN_CMD, {cmd: "hide", webContentsId: ipcData.webContentsId});
    });

    if (isWindow()) {
        const isAlwaysOnTop = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
            cmd: "isAlwaysOnTop",
        });
        document.body.insertAdjacentHTML("beforeend", `<div class="toolbar__window">
<div class="toolbar__window-drag"></div>
<div class="toolbar__item ariaLabel" data-window-topbar-entry="pinWindow" aria-label="${window.siyuan.languages[isAlwaysOnTop ? "unpinWindow" : "pinWindow"]}" id="pinWindow">
    <svg>
        <use xlink:href="#icon${isAlwaysOnTop ? "Unpin" : "Pin"}"></use>
    </svg>
</div></div>`);
        const pinElement = document.getElementById("pinWindow");
        await import("../window/workspace").then(({initWindowWorkspace}) => initWindowWorkspace());
        pinElement.addEventListener("click", () => {
            if (pinElement.getAttribute("aria-label") === window.siyuan.languages.pinWindow) {
                pinElement.querySelector("use").setAttribute("xlink:href", "#iconUnpin");
                pinElement.setAttribute("aria-label", window.siyuan.languages.unpinWindow);
                ipcRenderer.send(Constants.SIYUAN_CMD, "setAlwaysOnTopTrue");
            } else {
                pinElement.querySelector("use").setAttribute("xlink:href", "#iconPin");
                pinElement.setAttribute("aria-label", window.siyuan.languages.pinWindow);
                ipcRenderer.send(Constants.SIYUAN_CMD, "setAlwaysOnTopFalse");
            }
        });
    }

    const isFullScreen = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
        cmd: "isFullScreen",
    });
    if (isFullScreen) {
        document.body.classList.add("body--fullscreen");
    }
    // 全屏状态恢复后再同步一次，避免启动时按缩放设置的补偿覆盖 body--fullscreen 的 5px
    setToolbarLeftMac(window.siyuan.storage[Constants.LOCAL_ZOOM]);
    const isMaximized = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
        cmd: "isMaximized",
    });
    if (isMaximized) {
        document.body.classList.add("body--maximize");
    }

    if (!isMac()) {
        const controls = isWindow() ? document.querySelector<HTMLElement>(".toolbar__window") : document.getElementById("windowControls");
        if (!isWindow()) controls.replaceChildren();
        // 先取得桌面环境的按钮布局，避免按钮以默认位置渲染后再跳动。
        const buttonLayout = await loadWindowButtonLayout();
        initWindowControls(controls, () => {
            if (isWindow()) {
                closeWindow(app);
            } else {
                winOnClose();
            }
        }, () => {
            let left = document.getElementById("windowControlsLeft");
            if (!left) {
                left = document.createElement("div");
                left.id = "windowControlsLeft";
                if (isWindow()) {
                    // 独立窗口的右侧按钮栏固定在右上角，左侧按钮栏对称固定在左上角，并保留拖拽区域。
                    left.className = "toolbar__window toolbar__window--left";
                    left.innerHTML = '<div class="toolbar__window-drag"></div>';
                    document.body.append(left);
                } else {
                    left.className = "fn__flex";
                    document.getElementById("toolbar").prepend(left);
                }
                observeLeftWindowControls(left);
            }
            return left;
        });
        if (buttonLayout) {
            if (isWindow()) {
                // 隐藏置顶和工作空间入口后，右侧按钮仍需撑满标题栏。
                controls.classList.add("toolbar__window--kde");
            } else {
                observeRightWindowControls(controls);
            }
        }
    }
    /// #else
    if (!isWindow()) {
        document.querySelector(".toolbar").classList.add("toolbar--browser");
    }
    /// #endif
};
