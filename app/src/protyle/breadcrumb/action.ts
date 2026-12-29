/// #if !MOBILE
import {getAllModels, getAllWnds} from "../../layout/getAll";
/// #endif
import {addLoading} from "../ui/initUI";
import {showMessage} from "../../dialog/message";
import {registerEditorSave} from "../util/editorSave";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {Constants} from "../../constants";
import {hideAllElements, hideElements} from "../ui/hideElements";
import {hasClosestByClassName} from "../util/hasClosest";
import {resize} from "../util/resize";
import {disabledProtyle, enableProtyle} from "../util/onGet";
import {isWindow} from "../../util/functions";
import {Wnd} from "../../layout/Wnd";

const formattingDocuments = new Set<string>();

export const optimizeTypography = async (protyle: IProtyle) => {
    const id = protyle.block.rootID;
    if (!id || protyle.lite || protyle.disabled || formattingDocuments.has(id)) {
        return;
    }
    formattingDocuments.add(id);
    const current = () => protyle.block.rootID === id && protyle.element.isConnected;
    let status: HTMLElement;
    const timer = setTimeout(() => {
        if (!current()) {
            return;
        }
        status = document.createElement("div");
        // 复用加载标记，切换文档时由 removeLoading 一并清理。
        status.className = "protyle__formatting wysiwygLoading";
        status.setAttribute("role", "status");
        status.innerHTML = '<span class="b3-loading b3-loading--small" aria-hidden="true"></span>';
        status.append(window.siyuan.languages.optimizingTypography);
        protyle.element.append(status);
    }, Constants.TIMEOUT_LOAD);
    const save = registerEditorSave(protyle);
    let saved = false;
    try {
        hideElements(["toolbar"], protyle);
        await protyle.getInstance().flushPendingTransactions();
        await save.flush();
        saved = true;
        if (current() && !protyle.disabled) {
            await fetchSyncPost("/api/format/autoSpace", {id});
        }
    } catch (error) {
        console.error(error);
        showMessage(saved ? window.siyuan.languages.confirmActionFailed : window.siyuan.languages.settingsPendingSaveError, 5000, "error");
    } finally {
        save.dispose();
        clearTimeout(timer);
        status?.remove();
        formattingDocuments.delete(id);
    }
};

export const net2LocalAssets = (protyle: IProtyle, type: "Assets" | "Img") => {
    if (protyle.element.querySelector(".wysiwygLoading")) {
        return;
    }
    addLoading(protyle);
    hideElements(["toolbar"], protyle);
    fetchPost(`/api/format/net${type}2LocalAssets`, {
        id: protyle.block.rootID
    });
};

/// #if !BROWSER && !MOBILE
let endReviewFullscreen: () => void;

const setReviewFullscreen = (enter: boolean, button: Element) => {
    endReviewFullscreen?.();
    if (!enter) return;
    const root = document.documentElement;
    const body = document.body;
    // 原生窗口按钮不在页面内，只有进入系统全屏才能移除其点击区域。保留用户原先的全屏状态。
    const nativeControls = root.classList.contains("window-controls-overlay") || body.classList.contains("body--mac");
    const needsNativeFullscreen = nativeControls && !body.classList.contains("body--fullscreen") && !document.fullscreenElement;
    if (needsNativeFullscreen && (document.hidden || !root.requestFullscreen)) return;
    const request = needsNativeFullscreen && root.requestFullscreen();
    const onChange = () => {
        if (!document.fullscreenElement && button instanceof HTMLElement) {
            button.click();
        }
    };
    const cleanup = () => {
        endReviewFullscreen = undefined;
        body.classList.remove("body--card-fullscreen");
        document.removeEventListener("fullscreenchange", onChange);
        if (request && document.fullscreenElement === root) {
            void document.exitFullscreen().catch(() => {});
        }
    };
    endReviewFullscreen = cleanup;
    if (!request) {
        body.classList.add("body--card-fullscreen");
        return;
    }
    // 自动恢复复习面板时可能没有用户手势。等系统全屏成功后再释放原生窗口按钮的占位。
    void request.then(() => {
        if (endReviewFullscreen === cleanup) {
            body.classList.add("body--card-fullscreen");
            document.addEventListener("fullscreenchange", onChange);
        } else if (!endReviewFullscreen && document.fullscreenElement === root) {
            // 在切换完成前已经关闭了复习窗口。
            return document.exitFullscreen();
        }
    }).catch(() => {
        if (endReviewFullscreen === cleanup) cleanup();
    });
};
/// #endif

export const setFullscreen = (element: Element, enter: boolean, btnElement?: Element) => {
    if (element.classList.contains("fullscreen") === enter) {
        return false;
    }
    setTimeout(() => {
        hideAllElements(["gutter"]);
    }, Constants.TIMEOUT_TRANSITION);   // 等待页面动画结束

    if (enter) {
        element.classList.add("fullscreen");
        document.getElementById("drag")?.classList.add("fn__hidden");
    } else {
        element.classList.remove("fullscreen");
        document.getElementById("drag")?.classList.remove("fn__hidden");
    }
    /// #if !BROWSER && !MOBILE
    if (element.classList.contains("card__v2-session") || element.classList.contains("card__main")) {
        setReviewFullscreen(enter, btnElement);
    }
    /// #endif
    /// #if !MOBILE
    const isWindowMode = isWindow();
    const wndsTemp: Wnd[] = [];
    if (isWindowMode) {
        getAllWnds(window.siyuan.layout.layout, wndsTemp);
    } else if (window.siyuan.config.appearance.hideToolbar) {
        getAllWnds(window.siyuan.layout.centerLayout, wndsTemp);
    }
    wndsTemp.find(item => {
        const headerElement = item.headersElement.parentElement;
        if (headerElement.getBoundingClientRect().top <= 0) {
            ((headerElement.querySelector(".item--readonly .fn__flex-1") as HTMLElement).style as CSSStyleDeclarationElectron).WebkitAppRegion =
                enter ? "" : "drag";
            return true;
        }
    });
    /// #endif

    /// #if !MOBILE
    if (!document.body.classList.contains("body--mac") && !isWindow()) {
        // 桌面环境可把窗口按钮放在左侧，两侧按钮容器都需保持在全屏面板上方。
        if (enter) {
            window.siyuan.zIndex++;
        }
        document.querySelectorAll<HTMLElement>("#windowControls, #windowControlsLeft").forEach(item => {
            item.style.zIndex = enter ? window.siyuan.zIndex.toString() : "";
        });
    }
    /// #endif
    if (btnElement) {
        if (enter) {
            btnElement.querySelector("use").setAttribute("xlink:href", "#iconFullscreenExit");
        } else {
            btnElement.querySelector("use").setAttribute("xlink:href", "#iconFullscreen");
        }
        const dockLayoutElement = hasClosestByClassName(element, "layout--float");
        if (dockLayoutElement) {
            if (enter) {
                dockLayoutElement.setAttribute("data-temp", dockLayoutElement.style.transform);
                dockLayoutElement.style.transform = "none";
            } else {
                dockLayoutElement.style.transform = dockLayoutElement.getAttribute("data-temp");
                dockLayoutElement.removeAttribute("data-temp");
            }
        }
        return true;
    }
    /// #if !MOBILE
    if (element.classList.contains("protyle")) {
        window.siyuan.editorIsFullscreen = enter;
    }
    getAllModels().editor.forEach(item => {
        if (element !== item.element && item.element.classList.contains("fullscreen")) {
            item.element.classList.remove("fullscreen");
            resize(item.editor.protyle);
        }
    });
    /// #endif
    return true;
};

export const fullscreen = (element: Element, btnElement?: Element) => {
    setFullscreen(element, !element.classList.contains("fullscreen"), btnElement);
};

const pendingReadonly = new WeakSet<IProtyle>();

export const updateReadonly = async (target: Element, protyle: IProtyle) => {
    const config = window.siyuan.config;
    if (config.readonly || protyle.element.getAttribute("disabled-forever") === "true" || pendingReadonly.has(protyle)) {
        return;
    }
    const icon = target?.querySelector("use");
    if (!icon) {
        return;
    }
    const lock = icon.getAttribute("xlink:href") === "#iconUnlock";
    const id = protyle.block.rootID;
    const temporary = config.editor.readOnly;
    if (lock && protyle.title) {
        pendingReadonly.add(protyle);
        try {
            // 标题事务需要在文档仍可编辑时完成，否则只读后的关闭和导航会被未保存的标题阻止。
            await protyle.title.flushPendingInput();
        } catch (error) {
            showMessage(error instanceof Error ? error.message : window.siyuan.languages.settingsPendingSaveError, 6000, "error");
            return;
        } finally {
            pendingReadonly.delete(protyle);
        }
        if (!protyle.element.isConnected || protyle.block.rootID !== id || protyle.disabled ||
            window.siyuan.config.readonly || window.siyuan.config.editor.readOnly !== temporary ||
            protyle.element.getAttribute("disabled-forever") === "true") {
            return;
        }
    }
    if (temporary) {
        if (lock) {
            disabledProtyle(protyle);
        } else {
            enableProtyle(protyle);
        }
    } else {
        fetchPost("/api/attr/setBlockAttrs", {
            id,
            attrs: {[Constants.CUSTOM_SY_READONLY]: String(lock)}
        });
    }
};
