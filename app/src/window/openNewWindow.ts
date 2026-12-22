import {layoutToJSON} from "../layout/util";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif
import {Constants} from "../constants";
import {Tab} from "../layout/Tab";
import {fetchSyncPost} from "../util/fetch";
import {showMessage} from "../dialog/message";
import {getAssetExtension, getAssetPathWithoutQuery, getDisplayName} from "../util/pathName";
import {getSearch} from "../util/functions";
import {isBrowserRenderableImagePath} from "../util/imageURL";
import {appendRemoteQuery} from "../util/hostCapabilities";
import type {IWindowGeometry} from "./geometry";
import {getWindowAppearance} from "./appearance";

interface windowOptions {
    position?: {
        x: number,
        y: number,
    },
    width?: number,
    height?: number,
    alwaysOnTop?: boolean,
}

const getWindowURL = (layout: unknown) => {
    const url = new URL("/stage/build/app/window.html", window.location.origin);
    url.searchParams.set("v", Constants.SIYUAN_VERSION);
    url.searchParams.set("json", JSON.stringify(layout));
    return appendRemoteQuery(url).href;
};

export const openNewWindowByWorkspace = (id: string, windowGeometry?: IWindowGeometry) => {
    /// #if !BROWSER
    const url = new URL(getWindowURL([]));
    url.searchParams.set("windowWorkspace", id);
    ipcRenderer.send(Constants.SIYUAN_OPEN_WINDOW, {
        ...getWindowAppearance(), url: url.href, alwaysOnTop: false, windowGeometry,
    });
    /// #endif
};

export const openNewWindow = (tab: Tab, options: windowOptions = {}) => {
    const json = {};
    layoutToJSON(tab, json);
    /// #if !BROWSER
    ipcRenderer.send(Constants.SIYUAN_OPEN_WINDOW, {
        ...getWindowAppearance(),
        position: options.position,
        width: options.width,
        height: options.height,
        alwaysOnTop: !!options.alwaysOnTop,
        url: getWindowURL([json]),
    });
    /// #endif
    tab.parent.removeTab(tab.id);
};

export const openNewWindowById = async (id: string | string[], options: windowOptions & {zoomIn?: boolean} = {}) => {
    let ids = id;
    if (typeof ids === "string") {
        ids = [ids];
    }
    const json = [];
    for (let i = 0; i < ids.length; i++) {
        const response = await fetchSyncPost("/api/block/getBlockInfo", {id: ids[i]});
        if (response.code === 3) {
            showMessage(response.msg);
            return;
        }
        if (response.code !== 0) {
            return;
        }
        const isRoot = response.data.rootID === ids[i];
        // 仅在引用跳转明确要求保留上下文时调整定位，其他调用仍默认聚焦非文档块。
        const inContext = !isRoot && options.zoomIn === false;
        json.push({
            title: response.data.rootTitle,
            docIcon: response.data.rootIcon,
            pin: false,
            active: true,
            instance: "Tab",
            action: "Tab",
            children: {
                notebookId: response.data.box,
                blockId: ids[i],
                rootId: response.data.rootID,
                mode: "wysiwyg",
                instance: "Editor",
                scrollPosition: inContext ? "start" : undefined,
                action: isRoot ? Constants.CB_GET_SCROLL : (inContext ? Constants.CB_GET_CONTEXT : Constants.CB_GET_ALL)
            }
        });
    }
    /// #if !BROWSER
    ipcRenderer.send(Constants.SIYUAN_OPEN_WINDOW, {
        ...getWindowAppearance(),
        position: options.position,
        width: options.width,
        height: options.height,
        alwaysOnTop: !!options.alwaysOnTop,
        url: getWindowURL(json),
    });
    /// #endif
};

export const openAssetNewWindow = (
    assetPath: string,
    options: windowOptions = {},
    page?: number | string,
) => {
    /// #if !BROWSER
    const suffix = getAssetExtension(assetPath).toLowerCase();
    if (Constants.SIYUAN_ASSETS_EXTS.includes(suffix) &&
        isBrowserRenderableImagePath(assetPath)) {
        let docIcon = "iconPDF";
        if (Constants.SIYUAN_ASSETS_IMAGE.includes(suffix)) {
            docIcon = "iconImage";
        } else if (Constants.SIYUAN_ASSETS_AUDIO.includes(suffix)) {
            docIcon = "iconRecord";
        } else if (Constants.SIYUAN_ASSETS_VIDEO.includes(suffix)) {
            docIcon = "iconVideo";
        }
        const json: any = [{
            title: getDisplayName(getAssetPathWithoutQuery(assetPath)),
            docIcon,
            pin: false,
            active: true,
            instance: "Tab",
            action: "Tab",
            children: {
                path: assetPath,
                page: page ?? parseInt(getSearch("page", assetPath)),
                instance: "Asset",
            }
        }];
        ipcRenderer.send(Constants.SIYUAN_OPEN_WINDOW, {
            ...getWindowAppearance(),
            position: options.position,
            width: options.width,
            height: options.height,
            alwaysOnTop: !!options.alwaysOnTop,
            url: getWindowURL(json),
        });
    }
    /// #endif
};
