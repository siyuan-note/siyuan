import {formatShortcut} from "../../util/shortcut";
import {fetchWithAppId} from "../../util/fetchWithAppId";
import {focusByRange} from "./selectionOffsets";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {Constants} from "../../constants";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif
import {getDefaultSubType, getDefaultType, normalizeSearchTypes} from "../../search/getDefault";
import {hideMessage, showMessage} from "../../dialog/message";
import {isEncryptedBox, isSiYuanUriProtocol} from "../../util/pathName";
import {getFrontend, isBrowser} from "../../util/functions";
import type {App} from "../../index";
import {genUUID} from "../../util/genID";
import {buildBlockDOMClipboardData} from "./blockDOMClipboard";
import {buildWebClipboardHTML, getTextSiyuanFromTextHTML} from "./clipboardData";
import {prepareExternalClipboardHTML} from "./richClipboard";
import {isIOSPlatform, isIPadOSPlatform} from "./browserCompatibility";
import {canOpenExternalURL, getHostCapabilities} from "../../util/hostCapabilities";
import {createDefaultMobileBottomBarConfig} from "../../mobile/util/mobileBottomBarConfig";

export {encodeBase64, getTextSiyuanFromTextHTML} from "./clipboardData";

export type TSaveExportFileResult = {
    status: "success" | "canceled" | "error";
    name?: string;
    message?: string;
};

const mobileExportFileRequests = new Map<string, (result: TSaveExportFileResult) => void>();

window.handleSaveExportFileResult = (requestID: string, resultJSON: string) => {
    const resolve = mobileExportFileRequests.get(requestID);
    if (!resolve) {
        return;
    }
    mobileExportFileRequests.delete(requestID);
    try {
        const result = JSON.parse(resultJSON) as TSaveExportFileResult;
        if (["success", "canceled", "error"].includes(result.status)) {
            resolve(result);
            return;
        }
    } catch (e) {
        console.error("parse saveExportFile result failed:", e);
    }
    resolve({status: "error"});
};

const waitMobileExportFile = (callback: (requestID: string) => void) => {
    return new Promise<TSaveExportFileResult>((resolve) => {
        const requestID = genUUID();
        mobileExportFileRequests.set(requestID, resolve);
        try {
            callback(requestID);
        } catch (e) {
            mobileExportFileRequests.delete(requestID);
            console.error("saveExportFile failed:", e);
            resolve({status: "error", message: String(e)});
        }
    });
};

export const isPhablet = () => {
    return /Android|webOS|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(navigator.userAgent) || isIPhone() || isIPad();
};

export const saveExportFile = async (uri: string, msgId?: string): Promise<TSaveExportFileResult> => {
    if (!getHostCapabilities().documentImportExport) {
        if (msgId) {
            hideMessage(msgId);
        }
        return {status: "error"};
    }
    if (!uri) {
        return {status: "error"};
    }
    /// #if !BROWSER
    if (getHostCapabilities().remoteKernel) {
        let result: TSaveExportFileResult;
        try {
            result = await ipcRenderer.invoke(Constants.SIYUAN_GET, {cmd: "saveRemoteExport", uri});
        } catch (error) {
            result = {status: "error"};
        }
        if (msgId) {
            hideMessage(msgId);
        }
        if (result.status === "success") {
            showMessage(window.siyuan.languages.exported);
        } else if (result.status === "error") {
            showMessage(window.siyuan.languages.exportFileSaveFailed, 0, "error");
        }
        return result;
    }
    let saveErrorMsgId: string | undefined;
    try {
        const resolved = new URL(uri, `${location.origin}/`);
        const pathSeg = resolved.pathname.substring(resolved.pathname.lastIndexOf("/") + 1);
        let fileName: string;
        try {
            fileName = decodeURIComponent(pathSeg);
        } catch {
            fileName = pathSeg;
        }
        if (!fileName) {
            fileName = "download";
        }
        let defaultPath = fileName;
        while (true) {
            const result = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
                cmd: "showSaveDialog",
                defaultPath,
                properties: ["showOverwriteConfirmation"],
            });
            if (result.canceled || !result.filePath) {
                if (msgId) {
                    hideMessage(msgId);
                }
                if (saveErrorMsgId) {
                    hideMessage(saveErrorMsgId);
                }
                return {status: "canceled"};
            }
            const copyResponse = await (await fetchWithAppId("/api/export/copyExportFile", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({
                    srcPath: resolved.pathname,
                    dest: result.filePath,
                }),
            })).json();
            if (copyResponse.code === 0) {
                break;
            }
            console.error("saveExportFile failed:", new Error(copyResponse.msg));
            if (saveErrorMsgId) {
                showMessage(window.siyuan.languages.exportFileSaveFailed, 0, "error", saveErrorMsgId);
            } else {
                saveErrorMsgId = showMessage(window.siyuan.languages.exportFileSaveFailed, 0, "error");
            }
            defaultPath = result.filePath;
        }
        if (msgId) {
            hideMessage(msgId);
        }
        if (saveErrorMsgId) {
            hideMessage(saveErrorMsgId);
        }
        showMessage(window.siyuan.languages.exported);
        return {status: "success", name: fileName};
    } catch (e) {
        if (msgId) {
            hideMessage(msgId);
        }
        console.error("saveExportFile failed:", e);
        if (saveErrorMsgId) {
            showMessage(window.siyuan.languages.exportFileSaveFailed, 0, "error", saveErrorMsgId);
        } else {
            showMessage(window.siyuan.languages.exportFileSaveFailed, 0, "error");
        }
        return {status: "error", message: String(e)};
    }
    /// #else
    try {
        let result: TSaveExportFileResult;
        let hasCompletionResult = false;
        if (isInAndroid()) {
            if (window.JSAndroid.saveExportFileV2) {
                result = await waitMobileExportFile((requestID) => {
                    window.JSAndroid.saveExportFileV2(uri, requestID);
                });
                hasCompletionResult = true;
            } else {
                window.JSAndroid.saveExportFile(uri);
                result = {status: "success"};
            }
        } else if (isInIOS()) {
            if (window.webkit.messageHandlers.saveExportFileV2) {
                result = await waitMobileExportFile((requestID) => {
                    window.webkit.messageHandlers.saveExportFileV2.postMessage({uri, requestID});
                });
                hasCompletionResult = true;
            } else {
                window.webkit.messageHandlers.saveExportFile.postMessage(uri);
                result = {status: "success"};
            }
        } else if (isInHarmony()) {
            if (window.JSHarmony.saveExportFileV2) {
                result = await waitMobileExportFile((requestID) => {
                    window.JSHarmony.saveExportFileV2(uri, requestID);
                });
                hasCompletionResult = true;
            } else {
                window.JSHarmony.saveExportFile(uri);
                result = {status: "success"};
            }
        } else {
            const openUrl = new URL(uri, `${location.origin}/`);
            openUrl.searchParams.set("download", "true");
            window.open(openUrl.href);
            result = {status: "success"};
        }
        if (msgId) {
            hideMessage(msgId);
        }
        if (hasCompletionResult && result.status === "success") {
            showMessage(window.siyuan.languages.exported);
        }
        return result;
    } catch (e) {
        if (msgId) {
            hideMessage(msgId);
        }
        showMessage("saveExportFile failed: " + e);
        return {status: "error", message: String(e)};
    }
    /// #endif
};

export const readText = (silent = false) => {
    if (isInAndroid()) {
        return window.JSAndroid.readClipboard();
    } else if (isInHarmony()) {
        return window.JSHarmony.readClipboard();
    }
    if (typeof navigator.clipboard === "undefined") {
        if (!silent) {
            alert(window.siyuan.languages.clipboardPermissionDenied);
        }
        return "";
    }
    return navigator.clipboard.readText().catch(() => {
        if (!silent) {
            alert(window.siyuan.languages.clipboardPermissionDenied);
        }
    }) || "";
};

/// #if !BROWSER
export const getLocalFiles = async () => {
    // 不再支持 PC 浏览器 https://github.com/siyuan-note/siyuan/issues/7206
    let localFiles: ILocalFiles[] = [];
    if (!getHostCapabilities().localFileSystem) {
        return localFiles;
    }
    if ("darwin" === window.siyuan.config.system.os) {
        const filePaths: string[] = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
            cmd: "clipboardReadFiles",
        });
        if (Array.isArray(filePaths)) {
            localFiles = filePaths.map((path): ILocalFiles => ({path, size: null}));
        }
    } else {
        const xmlString = await fetchSyncPost("/api/clipboard/readFilePaths", {});
        if (xmlString.code === 0 && Array.isArray(xmlString.data) && xmlString.data.length > 0) {
            localFiles = xmlString.data;
        }
    }
    return localFiles;
};
/// #endif

export const readClipboard = async () => {
    const text: IClipboardData = {textPlain: "", textHTML: "", siyuanHTML: ""};
    if (isInAndroid()) {
        text.textPlain = window.JSAndroid.readClipboard();
        text.textHTML = window.JSAndroid.readHTMLClipboard();
        const textObj = getTextSiyuanFromTextHTML(text.textHTML);
        text.textHTML = textObj.textHtml;
        text.siyuanHTML = textObj.textSiyuan;
        if (!text.siyuanHTML) {
            text.siyuanHTML = window.JSAndroid.readSiYuanHTMLClipboard();
        }
        return text;
    }
    if (isInHarmony()) {
        text.textPlain = window.JSHarmony.readClipboard();
        text.textHTML = window.JSHarmony.readHTMLClipboard();
        const textObj = getTextSiyuanFromTextHTML(text.textHTML, true);
        text.textHTML = textObj.textHtml;
        text.siyuanHTML = textObj.textSiyuan;
        if (!text.siyuanHTML) {
            text.siyuanHTML = window.JSHarmony.readSiYuanHTMLClipboard();
        }
        return text;
    }
    if (typeof navigator.clipboard === "undefined") {
        alert(window.siyuan.languages.clipboardPermissionDenied);
        return text;
    }
    try {
        const clipboardContents = await navigator.clipboard.read().catch(() => {
            alert(window.siyuan.languages.clipboardPermissionDenied);
        });
        if (!clipboardContents) {
            return text;
        }
        for (const item of clipboardContents) {
            if (item.types.includes("text/html")) {
                const blob = await item.getType("text/html");
                text.textHTML = await blob.text();
                const textObj = getTextSiyuanFromTextHTML(text.textHTML);
                text.textHTML = textObj.textHtml;
                text.siyuanHTML = textObj.textSiyuan;
            }
            if (item.types.includes("text/plain")) {
                const blob = await item.getType("text/plain");
                text.textPlain = await blob.text();
            }
            if (item.types.includes("image/png")) {
                const blob = await item.getType("image/png");
                text.files = [new File([blob], "image.png", {type: "image/png", lastModified: Date.now()})];
            }
        }
        /// #if !BROWSER
        if (!text.textHTML && !text.files) {
            text.localFiles = await getLocalFiles();
        }
        /// #endif
        return text;
    } catch (e) {
        return text;
    }
};

export const writeText = (text: string) => {
    let range: Range;
    if (getSelection().rangeCount > 0) {
        range = getSelection().getRangeAt(0).cloneRange();
    }
    try {
        // navigator.clipboard.writeText 抛出异常不进入 catch，这里需要先处理移动端复制
        if (isInAndroid()) {
            window.JSAndroid.writeClipboard(text);
            return;
        }
        if (isInHarmony()) {
            window.JSHarmony.writeClipboard(text);
            return;
        }
        if (isInIOS()) {
            window.webkit.messageHandlers.setClipboard.postMessage(text);
            return;
        }
        navigator.clipboard.writeText(text);
    } catch (e) {
        if (isInIOS()) {
            window.webkit.messageHandlers.setClipboard.postMessage(text);
        } else if (isInAndroid()) {
            window.JSAndroid.writeClipboard(text);
        } else if (isInHarmony()) {
            window.JSHarmony.writeClipboard(text);
        } else {
            const textElement = document.createElement("textarea");
            textElement.value = text;
            textElement.style.position = "fixed";  //avoid scrolling to bottom
            document.body.appendChild(textElement);
            textElement.focus();
            textElement.select();
            document.execCommand("copy");
            document.body.removeChild(textElement);
            if (range) {
                focusByRange(range);
            }
        }
    }
};

const writePlainTextFallback = async (text: string) => {
    try {
        if (isInAndroid()) {
            window.JSAndroid.writeClipboard(text);
            return true;
        }
        if (isInHarmony()) {
            return window.JSHarmony.writeClipboard(text) !== false;
        }
        if (isInIOS()) {
            window.webkit.messageHandlers.setClipboard.postMessage(text);
            return true;
        }
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (e) {
        console.log("Write plain text clipboard error:", e);
    }

    let range: Range;
    if (getSelection().rangeCount > 0) {
        range = getSelection().getRangeAt(0).cloneRange();
    }
    const textElement = document.createElement("textarea");
    textElement.value = text;
    textElement.style.position = "fixed";
    document.body.appendChild(textElement);
    textElement.focus();
    textElement.select();
    let copied = false;
    try {
        copied = document.execCommand("copy");
    } catch (e) {
        console.log("Copy plain text clipboard error:", e);
    }
    document.body.removeChild(textElement);
    if (range) {
        focusByRange(range);
    }
    return copied;
};

export interface IClipboardWriteData {
    textPlain: string;
    textHTML?: string;
    textSiyuan?: string;
}

export type TClipboardWriteStatus = "rich" | "plain" | "failed";

export interface IClipboardWriteResult {
    status: TClipboardWriteStatus;
    error?: unknown;
}

export interface IClipboardWriteOptions {
    fallbackToPlainText?: boolean;
}

export const writeClipboardData = async (data: IClipboardWriteData, options: IClipboardWriteOptions = {}): Promise<IClipboardWriteResult> => {
    const textPlain = data.textPlain || "";
    const textHTML = data.textHTML || "";
    const textSiyuan = data.textSiyuan || "";
    const fallbackToPlainText = options.fallbackToPlainText !== false;
    try {
        if (isInAndroid()) {
            if (textHTML || textSiyuan) {
                window.JSAndroid.writeHTMLClipboard(textPlain, buildWebClipboardHTML(textHTML, textSiyuan));
                return {status: "rich"};
            }
            window.JSAndroid.writeClipboard(textPlain);
            return {status: "plain"};
        }
        if (isInHarmony()) {
            if (textHTML || textSiyuan) {
                // 使用通用 HTML 注释封装，使旧版鸿蒙壳也不会写入可见的内部格式分隔符。
                if (window.JSHarmony.writeHTMLClipboard(textPlain, buildWebClipboardHTML(textHTML, textSiyuan)) === false) {
                    throw new Error(window.siyuan.languages.clipboardPermissionDenied);
                }
                return {status: "rich"};
            }
            if (window.JSHarmony.writeClipboard(textPlain) === false) {
                throw new Error(window.siyuan.languages.clipboardPermissionDenied);
            }
            return {status: "plain"};
        }
        if (isInIOS()) {
            window.webkit.messageHandlers.setClipboard.postMessage(textPlain || textHTML);
            return {status: "plain"};
        }
        if (textHTML && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
            const clipboardItem: Record<string, Blob> = {};
            if (textPlain) {
                clipboardItem["text/plain"] = new Blob([textPlain], {type: "text/plain"});
            }
            const webHTML = buildWebClipboardHTML(textHTML, textSiyuan);
            clipboardItem["text/html"] = new Blob([webHTML], {type: "text/html"});
            await navigator.clipboard.write([new ClipboardItem(clipboardItem)]);
            return {status: "rich"};
        }
        if (!textHTML && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(textPlain);
            return {status: "plain"};
        }
    } catch (error) {
        if (fallbackToPlainText && await writePlainTextFallback(textPlain || textHTML)) {
            return {status: "plain", error};
        }
        return {status: "failed", error};
    }
    if (fallbackToPlainText && await writePlainTextFallback(textPlain || textHTML)) {
        return {status: "plain"};
    }
    return {status: "failed"};
};

export const writeBlockDOMClipboard = async (lute: Lute, blockDOM: string, plainText?: string) => {
    const {textPlain, textHTML, textSiyuan} = buildBlockDOMClipboardData(lute, blockDOM, plainText);
    const result = await writeClipboardData({
        textPlain,
        textHTML: prepareExternalClipboardHTML(textHTML),
        textSiyuan,
    });
    if (result.error) {
        console.log("Write block DOM clipboard error:", result.error);
    }
    if (result.status === "failed") {
        showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
        return false;
    }
    return true;
};

export const copyPlainText = (text: string) => {
    text = text.replaceAll(Constants.ZWSP, ""); // `复制纯文本` 时移除所有零宽空格 https://github.com/siyuan-note/siyuan/issues/6674
    writeText(text);
};

// 用户 iPhone 点击延迟/需要双击的处理
export const getEventName = () => {
    if (isIPhone()) {
        return "touchstart";
    } else {
        return "click";
    }
};

export const isOnlyMeta = (event: KeyboardEvent | MouseEvent) => {
    if (isMac()) {
        // mac
        if (event.metaKey && !event.ctrlKey) {
            return true;
        }
        return false;
    } else {
        if (!event.metaKey && event.ctrlKey) {
            return true;
        }
        return false;
    }
};

export const isNotCtrl = (event: KeyboardEvent | MouseEvent) => {
    if (!event.metaKey && !event.ctrlKey) {
        return true;
    }
    return false;
};

export const isHuawei = () => {
    return window.siyuan.config.system.osPlatform.toLowerCase().indexOf("huawei") > -1;
};

export const isDisabledFeature = (feature: string): boolean => {
    return window.siyuan.config.system.disabledFeatures?.indexOf(feature) > -1;
};

export const isIPhone = () => {
    return navigator.userAgent.indexOf("iPhone") > -1;
};

export const isAndroid = () => {
    return /Android/i.test(navigator.userAgent);
};

export const isIOSDevice = () => {
    return isIOSPlatform(navigator);
};

export const isSafari = () => {
    const userAgent = navigator.userAgent;
    return userAgent.includes("Safari") && !userAgent.includes("Chrome") && !userAgent.includes("Chromium");
};

export const isIPad = () => {
    return isIPadOSPlatform(navigator);
};

export const isMac = () => {
    return navigator.platform.toUpperCase().indexOf("MAC") > -1;
};

export const isWin11 = async () => {
    if (!(navigator as any).userAgentData || !(navigator as any).userAgentData.getHighEntropyValues) {
        return false;
    }
    const ua = await (navigator as any).userAgentData.getHighEntropyValues(["platformVersion"]);
    if ((navigator as any).userAgentData.platform === "Windows") {
        if (parseInt(ua.platformVersion.split(".")[0]) >= 13) {
            return true;
        }
    }
    return false;
};

export const getScreenWidth = () => {
    if (isInAndroid()) {
        return window.JSAndroid.getScreenWidthPx();
    } else if (isInHarmony()) {
        return window.JSHarmony.getScreenWidthPx();
    }
    return window.outerWidth;
};

export const isWindows = () => {
    return navigator.platform.toUpperCase().indexOf("WIN") > -1;
};

export const isInAndroid = () => {
    return window.siyuan.config.system.container === "android" && window.JSAndroid;
};

export const isInIOS = () => {
    return window.siyuan.config.system.container === "ios" && window.webkit?.messageHandlers;
};

export const isInMobileApp = () => {
    if (isInAndroid() || isInHarmony() || isInIOS()) {
        return true;
    }
    return false;
};

export const isInHarmony = () => {
    return window.siyuan.config.system.container === "harmony" && window.JSHarmony;
};

export const isInEdge = () => {
    const ua = navigator.userAgent;
    return ua.indexOf("EdgA/") > -1 || ua.indexOf("Edge/") > -1;
};

export function isChromeBrowser(): boolean {
    const nav = window.navigator as Navigator & {
        userAgentData: {
            brands: {
                brand: string;
                version: string;
            }[]
        }
    };
    if (nav.userAgentData && Array.isArray(nav.userAgentData.brands)) {
        const brands = nav.userAgentData.brands.map((b) => b.brand);
        // Edge、Opera 等 Chromium 内核浏览器 brands 中同样包含 Chromium，需与 userAgent 回退逻辑一致排除
        if (brands.some((brand) => /Edge|Opera|OPR/i.test(brand))) {
            return false;
        }
        return brands.some((brand) => /Chrome|Chromium/i.test(brand));
    }
    // 回退到 userAgent
    const ua = nav.userAgent || "";
    const isChromium = /\bChrome\/\d+/i.test(ua) || /\bChromium\/\d+/i.test(ua);
    const isEdge = /\bEdg(e|A|iOS)?\/\d+/i.test(ua); // Edge Chromium
    const isOpera = /\b(OPR|Opera)\/\d+/i.test(ua);

    return isChromium && !isEdge && !isOpera;
}

// 鸿蒙 WebView 用 OpenHarmony 标识操作系统，部分浏览器 UA 还会带上兼容的操作系统名
// 因此该判断必须先于 Android 等平台判断，老版本 Android 内核鸿蒙不含此标识，按 Android 处理
const isHarmonyOS = () => {
    return /OpenHarmony/i.test(navigator.userAgent);
};

const PLATFORM_CLASSES = ["body--mac", "body--windows", "body--linux", "body--ios", "body--android", "body--harmony"];

// 当前前端所在平台，取值互斥；只依据前端自身信息判断，不受内核上报的运行容器影响
export const resolvePlatformClass = () => {
    if (isHarmonyOS()) {
        return "body--harmony";
    }
    if (isIOSDevice()) {
        return "body--ios";
    }
    if (isAndroid()) {
        return "body--android";
    }
    if (isMac()) {
        return "body--mac";
    }
    if (isWindows()) {
        return "body--windows";
    }
    return "body--linux";
};

// 平台类名集中在此写入，主窗口、独立窗口、设置窗口与移动端四个入口均需调用
export const applyPlatformClasses = () => {
    const platformClass = resolvePlatformClass();
    PLATFORM_CLASSES.forEach(item => {
        document.body.classList.toggle(item, item === platformClass);
    });
    // 前端形态标记供内置样式与第三方主题使用，在此提前写入，避免平台相关样式在首帧按浏览器端判断
    document.documentElement.setAttribute("data-frontend", getFrontend());
    // 下面两个类名仅供旧第三方主题使用，内置样式已改用上方平台类名，待主题迁移完成后移除
    document.body.classList.toggle("body--win32", !isBrowser() && !isMac());
    document.body.classList.toggle("body--win32-browser", isBrowser() && isWindows());
};

export const updateHotkeyAfterTip = (hotkey: string, split = " ") => {
    if (hotkey) {
        return split + updateHotkeyTip(hotkey);
    }
    return "";
};

// Mac，Windows 快捷键展示
export const updateHotkeyTip = (hotkey: string) => formatShortcut(hotkey, isMac());

export const getLocalStorage = (cb: () => void, onError?: (error: unknown) => void) => {
    fetchPost("/api/storage/getLocalStorage", undefined, (response) => {
        window.siyuan.storage = response.data;
        // 历史数据迁移
        const defaultStorage: any = {};
        defaultStorage[Constants.LOCAL_SEARCHASSET] = {
            keys: [],
            col: "",
            row: "",
            layout: 0,
            method: 0,
            types: {},
            sort: 0,
            k: "",
        };
        defaultStorage[Constants.LOCAL_SEARCHUNREF] = {
            col: "",
            row: "",
            layout: 0,
        };
        Constants.SIYUAN_ASSETS_SEARCH.forEach(type => {
            defaultStorage[Constants.LOCAL_SEARCHASSET].types[type] = true;
        });
        defaultStorage[Constants.LOCAL_SEARCHKEYS] = {
            keys: [],
            replaceKeys: [],
            col: "",
            row: "",
            layout: 0,
            colTab: "",
            rowTab: "",
            layoutTab: 0
        };
        defaultStorage[Constants.LOCAL_LAYOUTS] = [];   // {name: "", layout:{}, time: number, filespaths: IFilesPath[]}
        defaultStorage[Constants.LOCAL_PLUGIN_DOCKS] = {};  // { pluginName: {dockId: IPluginDockTab}}
        defaultStorage[Constants.LOCAL_PLUGINTOPUNPIN] = [];
        defaultStorage[Constants.LOCAL_FILEPOSITION] = {}; // {id: IScrollAttr}
        defaultStorage[Constants.LOCAL_DIALOGPOSITION] = {}; // {id: IPosition}
        defaultStorage[Constants.LOCAL_HISTORY] = {
            notebookId: "%",
            type: 0,
            operation: "all",
            sideWidth: "256px",
            sideDocWidth: "256px",
            sideDiffWidth: "256px",
        };
        defaultStorage[Constants.LOCAL_FLASHCARD] = {
            fullscreen: false
        };
        defaultStorage[Constants.LOCAL_BAZAAR] = {
            theme: "0",
            template: "0",
            icon: "0",
            widget: "0",
            downloadedPlugin: "1",
            downloadedTheme: "1",
            downloadedIcon: "1",
            downloadedTemplate: "1",
            downloadedWidget: "1",
        };
        defaultStorage[Constants.LOCAL_EXPORTWORD] = {
            removeAssets: false,
            mergeSubdocs: false,
            mergeDocHeadingMode: "flat",
            mergeContentHeadingMode: "preserve",
        };
        defaultStorage[Constants.LOCAL_EXPORTPDF] = {
            titleImage: true,
            landscape: false,
            marginType: "0",
            scale: 1,
            pageSize: "A4",
            removeAssets: true,
            keepFold: false,
            mergeSubdocs: false,
            mergeDocHeadingMode: "flat",
            mergeContentHeadingMode: "preserve",
            watermark: false,
            paged: true,
            headingPageBreakLevels: [],
        };
        defaultStorage[Constants.LOCAL_EXPORTIMG] = {
            titleImage: true,
            keepFold: false,
            watermark: false
        };
        defaultStorage[Constants.LOCAL_EXPORTPATH] = {
            path: ""
        };
        defaultStorage[Constants.LOCAL_DOCINFO] = {
            id: "",
        };
        defaultStorage[Constants.LOCAL_MOBILE_TABS] = {
            version: 1,
            tabs: [],
        };
        defaultStorage[Constants.LOCAL_MOBILE_BOTTOM_BAR] = createDefaultMobileBottomBarConfig();
        defaultStorage[Constants.LOCAL_MOBILE_SIDE_PANEL] = {
            version: 1,
            left: ["file", "bookmark", "tag", "inbox", "plugin"],
            right: ["outline", "backlink", "agent"],
        };
        defaultStorage[Constants.LOCAL_IMAGES] = {
            file: "1f4c4",
            note: "1f5c3",
            folder: "1f4d1"
        };
        defaultStorage[Constants.LOCAL_EMOJIS] = {
            currentTab: "emoji"
        };
        defaultStorage[Constants.LOCAL_FONTSTYLES] = [];
        defaultStorage[Constants.LOCAL_CLOSED_TABS] = [];
        defaultStorage[Constants.LOCAL_FILESPATHS] = [];    // IFilesPath[]
        defaultStorage[Constants.LOCAL_SEARCHDATA] = {
            removed: true,
            page: 1,
            sort: 0,
            group: 0,
            hasReplace: false,
            method: 0,
            hPath: "",
            idPath: [],
            k: "",
            r: "",
            types: getDefaultType(),
            subTypes: getDefaultSubType(),
            replaceTypes: Object.assign({}, Constants.SIYUAN_DEFAULT_REPLACETYPES),
        };
        defaultStorage[Constants.LOCAL_ZOOM] = 1;
        defaultStorage[Constants.LOCAL_MOVE_PATH] = {keys: [], k: ""};
        defaultStorage[Constants.LOCAL_AV_CALENDAR_MODES] = {};
        defaultStorage[Constants.LOCAL_TABS_READING] = {};
        defaultStorage[Constants.LOCAL_MINDMAP_VIEWPORTS] = {};

        [Constants.LOCAL_EXPORTIMG, Constants.LOCAL_EXPORTPATH, Constants.LOCAL_SEARCHKEYS, Constants.LOCAL_BAZAAR,
            Constants.LOCAL_EXPORTWORD, Constants.LOCAL_EXPORTPDF, Constants.LOCAL_DOCINFO, Constants.LOCAL_MOBILE_TABS,
            Constants.LOCAL_MOBILE_BOTTOM_BAR, Constants.LOCAL_MOBILE_SIDE_PANEL,
            Constants.LOCAL_FONTSTYLES,
            Constants.LOCAL_SEARCHDATA, Constants.LOCAL_ZOOM, Constants.LOCAL_LAYOUTS,
            Constants.LOCAL_PLUGINTOPUNPIN, Constants.LOCAL_SEARCHASSET, Constants.LOCAL_FLASHCARD,
            Constants.LOCAL_DIALOGPOSITION, Constants.LOCAL_SEARCHUNREF, Constants.LOCAL_HISTORY,
            Constants.LOCAL_FILEPOSITION, Constants.LOCAL_FILESPATHS, Constants.LOCAL_IMAGES,
            Constants.LOCAL_PLUGIN_DOCKS, Constants.LOCAL_EMOJIS, Constants.LOCAL_MOVE_PATH,
            Constants.LOCAL_CLOSED_TABS, Constants.LOCAL_AV_CALENDAR_MODES, Constants.LOCAL_TABS_READING,
            Constants.LOCAL_MINDMAP_VIEWPORTS].forEach((key) => {
            const value = response.data[key];
            if (typeof value === "string") {
                try {
                    const parseData = JSON.parse(value);
                    if (typeof parseData === "number") {
                        // https://github.com/siyuan-note/siyuan/issues/8852 Object.assign 会导致 number to Number
                        window.siyuan.storage[key] = parseData;
                    } else {
                        window.siyuan.storage[key] = Object.assign(defaultStorage[key], parseData);
                    }
                } catch (e) {
                    window.siyuan.storage[key] = defaultStorage[key];
                }
            } else if (typeof response.data[key] === "undefined") {
                window.siyuan.storage[key] = defaultStorage[key];
            }
        });
        // 只使用当前支持的缩放档位，确保窗口初始化能取得对应的按钮位置。
        if (!Constants.SIZE_ZOOM.some(item => item.zoom === window.siyuan.storage[Constants.LOCAL_ZOOM])) {
            window.siyuan.storage[Constants.LOCAL_ZOOM] = defaultStorage[Constants.LOCAL_ZOOM];
        }
        window.siyuan.storage[Constants.LOCAL_SEARCHDATA].types = normalizeSearchTypes(window.siyuan.storage[Constants.LOCAL_SEARCHDATA].types);
        // 搜索数据添加 replaceTypes 兼容
        if (!window.siyuan.storage[Constants.LOCAL_SEARCHDATA].replaceTypes ||
            Object.keys(window.siyuan.storage[Constants.LOCAL_SEARCHDATA].replaceTypes).length === 0) {
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA].replaceTypes = Object.assign({}, Constants.SIYUAN_DEFAULT_REPLACETYPES);
        }
        // 缺少子类型配置时补充默认值。
        if (!window.siyuan.storage[Constants.LOCAL_SEARCHDATA].subTypes) {
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA].subTypes = getDefaultSubType();
        }
        const closedTabs = window.siyuan.storage[Constants.LOCAL_CLOSED_TABS];
        const sanitizedClosedTabs = sanitizeClosedTabs(closedTabs);
        if (sanitizedClosedTabs !== closedTabs) {
            setStorageVal(Constants.LOCAL_CLOSED_TABS, sanitizedClosedTabs);
        }
        cb();
    }, undefined, onError ? response => onError(new Error(response.msg)) : undefined);
};

export const isSensitiveSearchConfig = (config?: Config.IUILayoutTabSearchConfig) => {
    if (!config) {
        return false;
    }
    if (config.sensitive) {
        return true;
    }
    return config.idPath?.some((item) => {
        const boxID = item.split("/")[0];
        return window.siyuan.notebooks?.some((notebook) => notebook.id === boxID && notebook.encrypted);
    }) || false;
};

export const isSensitiveLayoutData = (data?: {
    instance?: string,
    type?: string,
    notebookId?: string,
    config?: Config.IUILayoutTabSearchConfig,
    databaseRow?: {notebookID: string},
}) => {
    if (!data) {
        return false;
    }
    if (data.instance === "Editor") {
        return isEncryptedBox(data.notebookId) || isEncryptedBox(data.databaseRow?.notebookID);
    }
    if (data.instance === "Search") {
        return isSensitiveSearchConfig(data.config);
    }
    if (data.type === "local" && ["Backlink", "Graph", "Outline"].includes(data.instance)) {
        return !data.notebookId || isEncryptedBox(data.notebookId);
    }
    return false;
};

type ClosedTab = Pick<ILayoutJSON, "title" | "icon" | "docIcon"> & {
    children?: Omit<ILayoutJSON, "databaseRow"> & {databaseRow?: {notebookID: string}};
};

const CLOSED_TABS_MAX_BYTES = 8 * 1024 * 1024;

const compactClosedEditor = (tab: ClosedTab): ClosedTab => {
    const {instance, notebookId, blockId, rootId, mode, action, databaseRow} = tab.children;
    const reopenData: ClosedTab["children"] = {instance, notebookId, blockId, rootId, mode, action};
    if (databaseRow) {
        reopenData.databaseRow = {notebookID: databaseRow.notebookID};
    }
    // 恢复文档只需要打开参数，保留数据库所属笔记本用于加密检查。
    if (Object.keys(tab.children).every(key => Object.hasOwn(reopenData, key)) &&
        (!databaseRow || Object.keys(databaseRow).every(key => key === "notebookID"))) {
        return tab;
    }
    return {...tab, children: reopenData};
};

export const sanitizeClosedTabs = (tabs: ClosedTab[]) => {
    if (!Array.isArray(tabs)) {
        return [];
    }
    const retained: ClosedTab[] = [];
    const encoder = new TextEncoder();
    let bytes = 2;
    for (let index = tabs.length - 1; index >= 0 && retained.length < Constants.SIZE_UNDO; index--) {
        const tab = tabs[index];
        if (!tab?.children || isSensitiveLayoutData(tab.children)) {
            continue;
        }
        const entry = tab.children.instance === "Editor" ? compactClosedEditor(tab) : tab;
        let serialized: string;
        try {
            serialized = JSON.stringify(entry);
        } catch {
            // 插件自定义数据无法序列化时，仍允许关闭页签。
            continue;
        }
        if (!serialized || serialized.length > CLOSED_TABS_MAX_BYTES - 2) {
            continue;
        }
        const entryBytes = encoder.encode(serialized).byteLength;
        if (entryBytes > CLOSED_TABS_MAX_BYTES - 2) {
            continue;
        }
        bytes += entryBytes + (retained.length ? 1 : 0);
        if (bytes > CLOSED_TABS_MAX_BYTES) {
            break;
        }
        retained.push(entry);
    }
    retained.reverse();
    return retained.length === tabs.length && retained.every((tab, index) => tab === tabs[index]) ? tabs : retained;
};

const sanitizeSearchConfig = (config: Config.IUILayoutTabSearchConfig) => {
    if (!isSensitiveSearchConfig(config)) {
        return config;
    }
    const sanitized = JSON.parse(JSON.stringify(config)) as Config.IUILayoutTabSearchConfig;
    sanitized.k = "";
    sanitized.r = "";
    sanitized.query = "";
    sanitized.hPath = "";
    sanitized.idPath = [];
    sanitized.sensitive = false;
    return sanitized;
};

const sanitizeFilesPaths = (filesPaths: IFilesPath[]) => {
    if (!Array.isArray(filesPaths)) {
        return [];
    }
    return filesPaths.filter((item) => !isEncryptedBox(item.notebookId));
};

export const setStorageVal = (key: string, val: any, cb?: () => void, timeout = 0) => {
    let storageVal = val;
    if (key === Constants.LOCAL_CLOSED_TABS) {
        storageVal = window.siyuan.storage[key] = sanitizeClosedTabs(val);
    }
    if (window.siyuan.config.readonly || window.siyuan.isPublish) {
        return;
    }
    if (key === Constants.LOCAL_SEARCHDATA) {
        storageVal = window.siyuan.storage[key] = sanitizeSearchConfig(val);
    } else if (key === Constants.LOCAL_FILESPATHS) {
        storageVal = window.siyuan.storage[key] = sanitizeFilesPaths(val);
    }
    return fetchPost("/api/storage/setLocalStorageVal", {
        app: Constants.SIYUAN_APPID,
        key,
        val: storageVal,
    }, () => {
        if (cb) {
            cb();
        }
    }, undefined, undefined, undefined, timeout);
};

export const initWindowOpenOverride = (app: App, openExternal?: (url: string) => void) => {
    const originalOpen = window.open;
    window.open = function (url?: string | URL, target?: string, features?: string): WindowProxy | null {
        const urlStr = typeof url === "string" ? url : (url ? String(url) : "");
        if (isSiYuanUriProtocol(urlStr) && (!isBrowser() || isInMobileApp() || target !== "_blank")) {
            void import("../../util/uri").then(({processSiYuanUri}) => processSiYuanUri(app, urlStr));
            return null;
        }
        if (!canOpenExternalURL(urlStr)) {
            return null;
        }
        if (isInMobileApp() && urlStr && openExternal) {
            openExternal(urlStr);
            return null;
        }
        // 浏览器可通过 window.open("siyuan://blocks/20221031001313-rk7sd0e", "_blank") 打开本地客户端
        return originalOpen.call(window, url, target, features);
    };
};

/// #if !BROWSER
export const initNativeDialogOverride = () => {
    const originalAlert = window.alert;
    const originalConfirm = window.confirm;

    window.alert = function (message: string) {
        try {
            ipcRenderer.sendSync(Constants.SIYUAN_ALERT_DIALOG, {
                title: window.siyuan.languages.siyuanNote,
                message,
                buttons: [window.siyuan.languages.confirm],
                noLink: true,
            });
            return undefined;
        } catch (error) {
            return originalAlert.call(this, message);
        }
    };

    window.confirm = function (message: string): boolean {
        try {
            const buttonIndex = ipcRenderer.sendSync(Constants.SIYUAN_CONFIRM_DIALOG, {
                title: window.siyuan?.languages?.siyuanNote || "SiYuan",
                message,
                buttons: [window.siyuan?.languages?.cancel || "Cancel", window.siyuan?.languages?.confirm || "OK"],
                cancelId: 0,
                defaultId: 1,
                noLink: true,
            });
            return buttonIndex === 1;
        } catch (error) {
            return originalConfirm.call(this, message);
        }
    };
};
/// #endif
