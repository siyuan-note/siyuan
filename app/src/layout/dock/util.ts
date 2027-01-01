import {getAllDocks, getAllModels, getAllTabs} from "../getAll";
import {Tab} from "../Tab";
import {Graph} from "./Graph";
import {Outline} from "./Outline";
import {getInstanceById, getWndByLayout} from "../util";
import {getDockByType, resizeTabs, setTabPosition} from "../tabUtil";
import {Backlink} from "./Backlink";
import type {App} from "../../index";
import {Wnd} from "../Wnd";
import {fetchSyncPost} from "../../util/fetch";
import {Files} from "./Files";
import {Editor} from "../../editor";
import {Constants} from "../../constants";
import {getDocDisplayName, isEncryptedBox} from "../../util/pathName";
import {showMessage} from "../../dialog/message";
import {updateHotkeyTip} from "../../protyle/util/compatibility";
import {getDockHotkey} from "./hotkey";
import {syncDockBarVisibility} from "./barVisibility";
import {
    getFlashcardLocateBlockID,
    isCurrentFlashcardLocateTarget,
} from "../../card/flashcardLocate";

export {adjustDockPadding} from "./barVisibility";

export const openBacklink = async (options: {
    app: App,
    blockId: string,
    rootId?: string,
    notebookId?: string,
    title?: string,
    useBlockId?: boolean,
    reveal?: boolean,
}) => {
    const revealExisting = (blockId: string) => {
        const existing = getAllModels().backlink.find(item => item.blockId === blockId && item.type === "local");
        if (existing) {
            existing.parent.parent.switchTab(existing.parent.headElement, true);
            return true;
        }
        // 恢复工作区时，尚未激活的反链页签可能只有初始化数据。
        const restored = getAllTabs("Backlink").find(tab => {
            if (tab.model) return false;
            const data = JSON.parse(tab.headElement.getAttribute("data-initdata")) as {type?: string, blockId?: string};
            return data.type === "local" && data.blockId === blockId;
        });
        if (restored) {
            restored.parent.switchTab(restored.headElement, true);
            return true;
        }
        return false;
    };
    if (options.reveal) {
        const blockId = options.useBlockId || !options.rootId ? options.blockId : options.rootId;
        if (revealExisting(blockId)) return true;
    } else {
        const backlink = getAllModels().backlink.find(item => item.blockId === options.blockId && item.type === "local");
        if (backlink) {
            backlink.parent.parent.removeTab(backlink.parent.id);
            return true;
        }
    }
    let wnd: Wnd = undefined;
    const element = document.querySelector(".layout__wnd--active");
    if (element) {
        wnd = getInstanceById(element.getAttribute("data-id")) as Wnd;
    }
    if (!wnd) {
        wnd = getWndByLayout(window.siyuan.layout.centerLayout);
    }
    if (!options.rootId) {
        const response = await fetchSyncPost("/api/block/getDocInfo", {
            id: options.blockId,
            notebook: isEncryptedBox(options.notebookId) ? options.notebookId : undefined,
        });
        if (response.code !== 0) {
            return false;
        }
        options.rootId = response.data.rootID;
        options.useBlockId = response.data.rootID !== response.data.id;
        options.title = getDocDisplayName(response.data.name, response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
    } else if (!options.title) {
        const response = await fetchSyncPost("/api/block/getDocInfo", {
            id: options.blockId,
            notebook: isEncryptedBox(options.notebookId) ? options.notebookId : undefined,
        });
        if (response.code !== 0) {
            return false;
        }
        options.title = getDocDisplayName(response.data.name, response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
    }
    // 查询标题期间可能已有其他入口打开了同一反链页签。
    if (options.reveal && revealExisting(options.useBlockId ? options.blockId : options.rootId)) return true;
    const newWnd = wnd.split("lr");
    newWnd.addTab(new Tab({
        icon: "iconLink",
        title: options.title,
        callback(tab: Tab) {
            tab.addModel(new Backlink({
                app: options.app,
                type: "local",
                tab,
                // 通过搜索打开的包含上下文，但不是缩放，因此需要传 rootID https://ld246.com/article/1666786639708
                blockId: options.useBlockId ? options.blockId : options.rootId,
                rootId: options.rootId,
                notebookId: options.notebookId,
            }));
        }
    }));
    return true;
};

export const openGraph = async (options: {
    app: App,
    blockId: string,
    rootId?: string,
    notebookId?: string,
    title?: string,
    useBlockId?: boolean,
}) => {
    if (isEncryptedBox(options.notebookId)) {
        showMessage(window.siyuan.languages._kernel[392]);
        return;
    }
    const graph = getAllModels().graph.find(item => {
        if (item.blockId === options.blockId && item.type === "local") {
            item.parent.parent.removeTab(item.parent.id);
            return true;
        }
    });
    if (graph) {
        return;
    }
    let wnd: Wnd = undefined;
    const element = document.querySelector(".layout__wnd--active");
    if (element) {
        wnd = getInstanceById(element.getAttribute("data-id")) as Wnd;
    }
    if (!wnd) {
        wnd = getWndByLayout(window.siyuan.layout.centerLayout);
    }
    if (!options.rootId) {
        const response = await fetchSyncPost("/api/block/getDocInfo", {id: options.blockId});
        if (response.code === -1) {
            return;
        }
        options.rootId = response.data.rootID;
        options.useBlockId = response.data.rootID !== response.data.id;
        options.title = getDocDisplayName(response.data.name, response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
    } else if (!options.title) {
        const response = await fetchSyncPost("/api/block/getDocInfo", {id: options.blockId});
        if (response.code === -1) {
            return;
        }
        options.title = getDocDisplayName(response.data.name, response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
    }
    const newWnd = wnd.split("lr");
    newWnd.addTab(new Tab({
        icon: "iconGraph",
        title: options.title,
        callback(tab: Tab) {
            tab.addModel(new Graph({
                app: options.app,
                type: "local",
                tab,
                blockId: options.blockId,
                rootId: options.rootId,
                notebookId: options.notebookId,
            }));
        }
    }));
};

export const openOutline = async (options: {
    app: App,
    rootId: string,
    notebookId?: string,
    isPreview: boolean,
    title: string
}) => {
    const outlinePanel = getAllModels().outline.find(item => {
        if (item.blockId === options.rootId && item.type === "local") {
            item.parent.parent.removeTab(item.parent.id);
            return true;
        }
    });
    if (outlinePanel) {
        return;
    }
    let wnd: Wnd = undefined;
    const element = document.querySelector(".layout__wnd--active");
    if (element) {
        wnd = getInstanceById(element.getAttribute("data-id")) as Wnd;
    }
    if (!wnd) {
        wnd = getWndByLayout(window.siyuan.layout.centerLayout);
    }
    if (!options.title) {
        const response = await fetchSyncPost("/api/block/getDocInfo", {
            id: options.rootId,
            notebook: isEncryptedBox(options.notebookId) ? options.notebookId : undefined,
        });
        if (response.code !== 0) {
            return;
        }
        options.title = getDocDisplayName(response.data.name, response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true");
    }
    const newWnd = wnd.split("lr", false);
    if (newWnd !== wnd) {
        newWnd.element.style.width = Constants.SIYUAN_EMPTY_LAYOUT.left.data.flat()
            .find(item => item.type === "outline").size.width + "px";
        newWnd.element.classList.remove("fn__flex-1");
        wnd.element.style.width = "";
        wnd.element.classList.add("fn__flex-1");
    }
    newWnd.addTab(new Tab({
        icon: "iconOutline",
        title: options.title,
        callback(tab: Tab) {
            tab.addModel(new Outline({
                app: options.app,
                type: "local",
                tab,
                blockId: options.rootId,
                notebookId: options.notebookId,
                isPreview: options.isPreview,
            }));
        }
    }), false, true);
};

export const resetFloatDockSize = () => {
    if (window.siyuan.layout.leftDock.isFloating() && window.siyuan.layout.leftDock.layout.element.style.opacity === "1") {
        window.siyuan.layout.leftDock.showDock(true);
    }
    if (window.siyuan.layout.rightDock.isFloating() && window.siyuan.layout.rightDock.layout.element.style.opacity === "1") {
        window.siyuan.layout.rightDock.showDock(true);
    }
    if (window.siyuan.layout.bottomDock.isFloating() && window.siyuan.layout.bottomDock.layout.element.style.opacity === "1") {
        window.siyuan.layout.bottomDock.showDock(true);
    }
};

export const updateDockHotkeys = () => {
    const docks = getAllDocks();
    docks.forEach((item) => {
        const hotkey = getDockHotkey(item);
        document.querySelectorAll<HTMLElement>(`.dock__item[data-type="${CSS.escape(item.type)}"]`).forEach((element) => {
            element.setAttribute("aria-label", `<span style='white-space:pre'>${element.dataset.title || ""} ${
                hotkey ? updateHotkeyTip(hotkey) : ""
            }${window.siyuan.languages.dockTip}</span>`);
        });
    });
};

export const getDockBarToggleTip = () => {
    const label = window.siyuan.config.uiLayout.hideDock ? window.siyuan.languages.showDockBar : window.siyuan.languages.hideDockBar;
    const hotkey = updateHotkeyTip(window.siyuan.config.keymap.general.toggleDock.custom);
    return hotkey ? `${label} ${hotkey}` : label;
};

export const toggleDockBar = (useElement: Element) => {
    const dockIsShow = useElement.getAttribute("xlink:href") === "#iconHideDock";
    if (dockIsShow) {
        useElement.setAttribute("xlink:href", "#iconDock");
    } else {
        useElement.setAttribute("xlink:href", "#iconHideDock");
    }
    window.siyuan.config.uiLayout.hideDock = dockIsShow;
    useElement.closest("#barDock")?.setAttribute("aria-label", getDockBarToggleTip());
    syncDockBarVisibility();
    resizeTabs();
    resetFloatDockSize();
    setTabPosition();
};

export const clearOBG = () => {
    const models = getAllModels();
    models.outline.find(item => {
        if (item.type === "pin") {
            if ("" === item.blockId) {
                return;
            }
            item.isPreview = false;
            item.update({data: [], msg: "", code: 0}, "");
            item.updateDocTitle();
        }
    });
    models.graph.forEach(item => {
        if (item.type !== "global") {
            if (item.type === "local") {
                return;
            }
            if ("" === item.blockId) {
                return;
            }
            item.blockId = "";
            item.graphData = undefined;
            item.onGraph();
        }
    });
    models.backlink.forEach(item => {
        if (item.type !== "pin") {
            return;
        }
        if ("" === item.blockId) {
            return;
        }
        item.saveStatus();
        item.blockId = "";
        item.render(undefined);
    });
};

const getCurrentFlashcardElement = () => {
    const dialog = [...window.siyuan.dialogs].reverse().find((item) =>
        item.element.getAttribute("data-key") === Constants.DIALOG_OPENCARD &&
        item.element.classList.contains("b3-dialog--open"));
    if (dialog) {
        return dialog.element;
    }
    const activeWnd = document.querySelector(".layout__wnd--active");
    const wnd = activeWnd ? getInstanceById(activeWnd.getAttribute("data-id")) as Wnd :
        getWndByLayout(window.siyuan.layout.centerLayout);
    const panel = wnd?.children.find((tab) => tab.headElement?.classList.contains("item--focus"))?.panelElement;
    if (!panel?.isConnected || panel.classList.contains("fn__none")) {
        return;
    }
    return panel.getAttribute("data-key") === Constants.DIALOG_OPENCARD ? panel :
        panel.querySelector<HTMLElement>(`div[data-key="${Constants.DIALOG_OPENCARD}"]:not(.fn__none)`);
};

export const selectOpenTab = async () => {
    const dockFile = getDockByType("file");
    if (!dockFile) {
        return false;
    }
    const files = dockFile.data.file as Files;
    const flashcardElement = getCurrentFlashcardElement();
    if (flashcardElement) {
        const blockID = getFlashcardLocateBlockID(flashcardElement);
        if (blockID) {
            const response = await fetchSyncPost("/api/block/getBlockInfo", {id: blockID});
            if (response.code !== 0 || !response.data?.box || !response.data.path ||
                !isCurrentFlashcardLocateTarget(flashcardElement, blockID, getCurrentFlashcardElement())) {
                return;
            }
            await files.selectItem(response.data.box, response.data.path);
            if (!isCurrentFlashcardLocateTarget(flashcardElement, blockID, getCurrentFlashcardElement())) {
                return;
            }
            files.lastSelectedElement = files.element.querySelector(".b3-list-item--focus");
        }
        dockFile.toggleModel("file", true);
        return;
    }
    const element = document.querySelector(".layout__wnd--active > .fn__flex > .layout-tab-bar > .item--focus") ||
        document.querySelector("ul.layout-tab-bar > .item--focus");
    if (element) {
        const tab = getInstanceById(element.getAttribute("data-id")) as Tab;
        if (tab && tab.model instanceof Editor) {
            tab.model.editor.protyle.wysiwyg.element.blur();
            tab.model.editor.protyle.title.editElement.blur();
            await files.selectItem(tab.model.editor.protyle.notebookId, tab.model.editor.protyle.path);
        }
    }
    dockFile.toggleModel("file", true);
};
