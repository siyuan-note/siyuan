import {toggleMenu} from "../menus/menuToggle";
/// #if !MOBILE
import {syncStatusBarVisibility} from "./statusHover";
import {getDockByType} from "./tabUtil";
import {applyStatusBarEntryVisibility} from "../config/entryVisibility/runtime";
import {getDockBarToggleTip, toggleDockBar} from "./dock/util";
import {hasClosestByClassName} from "../protyle/util/hasClosest";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {openFileById} from "../editor/util";
import {mountHelp} from "../util/mount";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif
/// #endif
import {MenuItem} from "../menus/Menu";
import {Constants} from "../constants";
import {escapeAriaLabel, escapeHtml} from "../util/escape";
import {openLink} from "../editor/openLink";
import {feedbackURL} from "../util/feedback";
import {waitForPendingTransactions} from "../protyle/util/transactionQueue";

export const initStatus = (isWindow = false) => {
    /// #if !MOBILE
    let barDockHTML = "";
    if (!isWindow) {
        barDockHTML = `<div id="barDock" data-statusbar-entry="barDock" class="toolbar__item ariaLabel${window.siyuan.config.readonly || isWindow ? " fn__none" : ""}" aria-label="${escapeAriaLabel(getDockBarToggleTip())}">
    <svg>
        <use xlink:href="#${window.siyuan.config.uiLayout.hideDock ? "iconDock" : "iconHideDock"}"></use>
    </svg>
</div>`;
    }
    document.getElementById("status").innerHTML = `${barDockHTML}
<div data-statusbar-entry="message" class="status__msg"></div>
<div data-statusbar-entry="spacer" class="fn__flex-1"></div>
<div data-statusbar-entry="backgroundTask" class="status__backgroundtask fn__none"></div>
<div data-statusbar-entry="counter" class="status__counter"></div>
<div id="statusHelp" data-statusbar-entry="statusHelp" class="toolbar__item ariaLabel" aria-label="${window.siyuan.languages.help}">
    <svg><use xlink:href="#iconHelp"></use></svg>
</div>`;
    applyStatusBarEntryVisibility();
    document.querySelector("#status").addEventListener("click", (event) => {
        let target = event.target as HTMLElement | null;
        while (target && target.id !== "status") {
            if (target.id === "barDock") {
                toggleDockBar(target.firstElementChild.firstElementChild);
                event.stopPropagation();
                break;
            } else if (target.classList.contains("status__backgroundtask")) {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_STATUS_BACKGROUND_TASK);
                        JSON.parse(target.getAttribute("data-tasks")).forEach((item: {action: string}) => {
                            window.siyuan.menus.menu.append(new MenuItem({
                                type: "readonly",
                                iconHTML: "",
                                label: item.action
                            }).element);
                        });
                        const rect = target.getBoundingClientRect();
                        session.show(() => window.siyuan.menus.menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true}));

                    },
                });
            event.stopPropagation();
                break;
            } else if (target.id === "statusHelp") {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_STATUS_HELP);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.userGuide,
                            icon: "iconHelp",
                            ignore: window.siyuan.config.readonly,
                            click: () => {
                                mountHelp();
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.feedback,
                            icon: "iconFeedback",
                            click: () => {
                                openLink(window.siyuan.ws.app, feedbackURL(window.siyuan.config.lang));
                            }
                        }).element);
                        /// #if !BROWSER
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages.debug,
                            icon: "iconBug",
                            click: () => {
                                ipcRenderer.send(Constants.SIYUAN_CMD, "toggleDevTools");
                            }
                        }).element);
                        /// #endif
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages["_trayMenu"].officialWebsite,
                            icon: "iconSiYuan",
                            click: () => {
                                openLink(window.siyuan.ws.app, "https://b3log.org/siyuan");
                            }
                        }).element);
                        window.siyuan.menus.menu.append(new MenuItem({
                            label: window.siyuan.languages["_trayMenu"].openSource,
                            icon: "iconGithub",
                            click: () => {
                                openLink(window.siyuan.ws.app, "https://github.com/siyuan-note/siyuan");
                            }
                        }).element);
                        const rect = target.getBoundingClientRect();
                        session.show(() => window.siyuan.menus.menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true}));

                    },
                });
            event.stopPropagation();
                break;
            } else if (target.classList.contains("b3-menu__item")) {
                const type = target.getAttribute("data-type");
                getDockByType(type).toggleModel(type);
                if (type === "file" && getSelection().rangeCount > 0) {
                    const range = getSelection().getRangeAt(0);
                    const wysiwygElement = hasClosestByClassName(range.startContainer, "protyle-wysiwyg", true);
                    if (wysiwygElement) {
                        wysiwygElement.blur();
                    }
                }
                target.parentElement.classList.add("fn__none");
                event.stopPropagation();
                break;
            }
            target = target.parentElement;
        }
    });
    syncStatusBarVisibility();
    document.getElementById("status").addEventListener("mouseleave", () => {
        document.getElementById("status").classList.remove("status--floating-open");
    });
    /// #endif
};

let countTimeout: number;
let countAbortController: AbortController | null = null;
let lastRootId: string;

const scheduleStatusStat = (rootID: string, content?: string, ids?: string[], protyle?: IProtyle) => {
    clearTimeout(countTimeout);
    if (countAbortController) {
        countAbortController.abort();
        countAbortController = null;
    }
    countTimeout = window.setTimeout(async () => {
        countAbortController = new AbortController();
        const signal = countAbortController.signal;
        const capturedController = countAbortController;

        const finishRequest = () => {
            if (countAbortController === capturedController) {
                countAbortController = null;
            }
        };
        const onFetched = (response: IWebSocketData) => {
            if (signal.aborted) {
                return;
            }
            if (response.code !== 0 || !response.data?.stat) {
                finishRequest();
                return;
            }
            renderStatusbarCounter(response.data.stat);
            finishRequest();
        };

        if (!content && protyle) {
            await waitForPendingTransactions(protyle);
            if (signal.aborted || rootID !== protyle.block.rootID) {
                finishRequest();
                return;
            }
        }
        if (content) {
            fetchPost("/api/block/getContentWordCount", {content}, onFetched, undefined, undefined, signal);
            lastRootId = null;
        } else if (ids && ids.length > 0) {
            fetchPost("/api/block/getBlocksWordCount", {ids}, onFetched, undefined, undefined, signal);
            lastRootId = null;
        } else if (rootID && lastRootId !== rootID) {
            lastRootId = rootID;
            fetchPost("/api/block/getTreeStat", {id: rootID, notebook: protyle?.notebookId}, (response) => {
                if (signal.aborted) {
                    return;
                }
                if (response.code !== 0 || !response.data?.stat) {
                    lastRootId = null;
                    finishRequest();
                    return;
                }
                if (protyle && protyle.block.rootID !== rootID) {
                    finishRequest();
                    return;
                }
                renderStatusbarCounter(response.data.stat, undefined, undefined, protyle);
                if (!response.data.containsEmbed) {
                    finishRequest();
                    return;
                }
                fetchPost("/api/block/getTreeStat", {id: rootID, notebook: protyle?.notebookId, includeEmbed: true}, (embedResponse) => {
                    if (signal.aborted) {
                        return;
                    }
                    if (embedResponse.code !== 0 || !embedResponse.data?.stat || (protyle && protyle.block.rootID !== rootID)) {
                        lastRootId = null;
                        finishRequest();
                        return;
                    }
                    renderStatusbarCounter(
                        embedResponse.data.stat,
                        embedResponse.data.statWithEmbed,
                        embedResponse.data.embedStat,
                        protyle
                    );
                    finishRequest();
                }, undefined, undefined, signal);
            }, undefined, undefined, signal);
        } else {
            lastRootId = null;
            finishRequest();
        }
    }, Constants.TIMEOUT_COUNT);
};

export const countSelectWord = (range: Range, context?: string | IProtyle) => {
    /// #if !MOBILE
    if (typeof context === "object" && context.lite) {
        return;
    }
    const rootID = typeof context === "object" ? context.block.rootID : context;
    if (document.getElementById("status").classList.contains("fn__none")) {
        return;
    }
    scheduleStatusStat(rootID, range.toString(), undefined, typeof context === "object" ? context : undefined);
    /// #endif
};

export const countBlockWord = (ids: string[], context?: string | IProtyle, clearCache = false) => {
    /// #if !MOBILE
    if (typeof context === "object" && context.lite) {
        return;
    }
    const rootID = typeof context === "object" ? context.block.rootID : context;
    if (document.getElementById("status").classList.contains("fn__none")) {
        return;
    }
    if (clearCache) {
        lastRootId = null;
    }
    if (ids.length > 0) {
        scheduleStatusStat(rootID, undefined, ids, typeof context === "object" ? context : undefined);
        return;
    }
    const selectText = getSelection().rangeCount > 0 ? getSelection().getRangeAt(0).toString() : "";
    if (selectText) {
        scheduleStatusStat(rootID, selectText);
        return;
    }
    scheduleStatusStat(rootID, undefined, undefined, typeof context === "object" ? context : undefined);
    /// #endif
};

export const clearCounter = () => {
    lastRootId = null;
    clearTimeout(countTimeout);
    if (countAbortController) {
        countAbortController.abort();
        countAbortController = null;
    }
    document.querySelector("#status .status__counter").innerHTML = "";
};

export interface IBlockStat {
    runeCount: number;
    wordCount: number;
    linkCount: number;
    imageCount: number;
    refCount: number;
    blockCount: number;
}

export interface IEmbedStat {
    complete: boolean;
    queryEmbedCount: number;
    jsEmbedCount: number;
    resultCount: number;
    failedQueryCount: number;
    failedResultCount: number;
    truncatedQueryCount: number;
    cycleCount: number;
    depthLimitCount: number;
}

export const genEmbedStatTip = (label: string, value: number, embedStat?: IEmbedStat) => {
    const prefix = embedStat && !embedStat.complete ? "≈" : "";
    const incompleteTip = embedStat && !embedStat.complete ? ` ${window.siyuan.languages.embedStatIncomplete}` : "";
    return `${prefix}${label} ${value}${incompleteTip}`;
};

/// #if !MOBILE
const showStatLocations = (target: HTMLButtonElement, protyle: IProtyle, rootID: string) => {
    const kind = target.dataset.stat;
    const notebook = protyle.notebookId;
    const isCurrent = () => target.isConnected && protyle.block.rootID === rootID && protyle.notebookId === notebook;
    if (!isCurrent()) {
        return;
    }
    void toggleMenu({
        target,
        build: async (menu, session) => {
            await waitForPendingTransactions(protyle);
            if (!session.isCurrent() || !isCurrent()) {
                return;
            }
            const response = await fetchSyncPost("/api/block/getTreeStat", {id: rootID, notebook, includeLocations: true})
                .catch((): undefined => undefined);
            if (!session.isCurrent() || !isCurrent() || response?.code !== 0) {
                return;
            }
            const locations = response.data.locations?.filter(item => item.kind === kind) || [];
            // 一次插入所有条目，避免逐项刷新整份菜单的分组样式。
            const fragment = document.createDocumentFragment();
            if (!locations.length) {
                fragment.append(new MenuItem({type: "readonly", label: window.siyuan.languages.emptyContent}).element);
            }
            locations.forEach((item, index) => {
                fragment.append(new MenuItem({
                    icon: kind === "image" ? "iconImage" : "iconRef",
                    label: escapeHtml(item.text || item.blockID),
                    accelerator: String(index + 1),
                    click: () => {
                        void openFileById({
                            app: protyle.app,
                            id: item.blockID,
                            notebookId: notebook,
                            forceCurrentWindow: true,
                            action: [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT],
                        });
                    },
                }).element);
            });
            menu.element.dataset.name = "status-locations";
            menu.element.lastElementChild.append(fragment);
            const rect = target.getBoundingClientRect();
            session.show(() => menu.popup({x: rect.right, y: rect.bottom, h: rect.height, isLeft: true, target}));
        },
    });
};
/// #endif

export const renderStatusbarCounter = (stat: IBlockStat, statWithEmbed?: IBlockStat, embedStat?: IEmbedStat, protyle?: IProtyle) => {
    if (!stat) {
        return;
    }
    const runeEmbedAttrs = statWithEmbed ? ` class="ft__on-surface ariaLabel" data-position="north" aria-label="${escapeAriaLabel(genEmbedStatTip(window.siyuan.languages.runeCountWithEmbed, statWithEmbed.runeCount, embedStat))}"` : " class=\"ft__on-surface\"";
    const wordEmbedAttrs = statWithEmbed ? ` class="ft__on-surface ariaLabel" data-position="north" aria-label="${escapeAriaLabel(genEmbedStatTip(window.siyuan.languages.wordCountWithEmbed, statWithEmbed.wordCount, embedStat))}"` : " class=\"ft__on-surface\"";
    let html = `<span${runeEmbedAttrs}>${window.siyuan.languages.runeCount}</span>&nbsp;${stat.runeCount}<span class="fn__space"></span>
<span${wordEmbedAttrs}>${window.siyuan.languages.wordCount}</span>&nbsp;${stat.wordCount}<span class="fn__space"></span>`;
    if (0 < stat.linkCount) {
        html += `<span class="ft__on-surface">${window.siyuan.languages.linkCount}</span>&nbsp;${stat.linkCount}<span class="fn__space"></span>`;
    }
    // 选区、选块统计及发布只读会话没有整篇文档的定位明细。
    const counter = (kind: string, label: string, count: number) => {
        if (!count) {
            return "";
        }
        if (!protyle || window.siyuan.isPublish) {
            return `<span class="ft__on-surface">${label}</span>&nbsp;${count}<span class="fn__space"></span>`;
        }
        return `<button type="button" class="b3-button b3-button--neutral b3-button--small status__location" data-stat="${kind}" aria-haspopup="menu">
<span>${label}</span>&nbsp;<span class="ft__on-background">${count}</span></button><span class="fn__space"></span>`;
    };
    html += counter("image", window.siyuan.languages.imgCount, stat.imageCount);
    html += counter("ref", window.siyuan.languages.refCount, stat.refCount);
    if (0 < stat.blockCount) {
        html += `<span class="ft__on-surface">${window.siyuan.languages.blockCount}</span>&nbsp;${stat.blockCount}<span class="fn__space"></span>`;
    }
    const element = document.querySelector("#status .status__counter");
    element.innerHTML = html;
    /// #if !MOBILE
    if (protyle) {
        const rootID = protyle.block.rootID;
        element.querySelectorAll<HTMLButtonElement>("[data-stat]").forEach(button => {
            button.addEventListener("click", () => showStatLocations(button, protyle, rootID));
        });
    }
    /// #endif
};
