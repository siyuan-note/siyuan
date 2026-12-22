import {fetchWithAppId} from "./fetchWithAppId";
import {Constants} from "../constants";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif
import {processMessage} from "./processMessage";
import {kernelError} from "./kernelFault";
import {withFetchTimeout} from "./fetchTimeout";
import type {FetchGet, FetchPost, FetchSyncPost} from "../types/api";
import {trackSettingRequest} from "../config/setting/pending";
import {trackEditorSaveRequest} from "../protyle/util/editorSave";
import {showMessage} from "../dialog/message";

// 仓库提示通过私有响应头传递，与 WebSocket 共用操作建议，不改动 API 的响应体。
const readRepoNotice = (url: string, response: Response) => {
    if (url === "/api/sync/performSync" || url === "/api/sync/getSyncSourceState" || url === "/api/repo/uploadCloudSnapshot") {
        return response.headers.get("X-Siyuan-Repo-Notice");
    }
};

const beginTemplateHTTPRequest = (url: string, data: {id?: string; blockID?: string},
                                  headers?: Record<string, string>, signal?: AbortSignal) => {
    if (url === "/api/transactions" && window.siyuan.ws?.ws) {
        const {getTemplateHTTPWindow}: typeof import("../template/http") = require("../template/http");
        const owner = getTemplateHTTPWindow();
        if (owner) return {headers: {...headers, "X-Siyuan-Template-App": owner.app, "X-Siyuan-Template-Session": owner.session},
            signal, isCurrent: () => true, finish: () => {}};
        return undefined;
    }
    if (!["/api/template/render", "/api/av/renderAttributeView", "/api/av/getAttributeViewKeys", "/api/av/runAttributeViewAutomation", "/api/filetree/createDailyNote"].includes(url)) {
        return undefined;
    }
    const {beginTemplateHTTPRequest: begin}: typeof import("../template/http") = require("../template/http");
    return begin(url, data, headers, signal);
};

const scheduleAutomaticHTTP = (url: string, response: IWebSocketData) => {
    if (url !== "/api/transactions" || response.code !== 0 || !Array.isArray(response.data)) return;
    const jobs = response.data.flatMap((transaction: import("../types/api").Transaction) => transaction.httpAutomationJobs || []);
    if (jobs.length) {
        const {scheduleAutomaticHTTP: schedule}: typeof import("../protyle/render/av/automaticHTTP") = require("../protyle/render/av/automaticHTTP");
        schedule(jobs);
    }
};

const reportTransactionFailure = (url: string, error: Error) => {
    if (url !== "/api/transactions" || error?.name === "AbortError") {
        return;
    }
    // 保留当前编辑内容并提示核对保存结果，避免重发已在内核执行的事务。
    showMessage(window.siyuan.languages.transactionSaveUnconfirmed, 0, "error", "transaction-save-unconfirmed");
    void kernelError();
};

export const fetchPost = ((
    url: string,
    data?: any,
    cb?: (response: IWebSocketData) => void,
    headers?: Record<string, string>,
    failCallback?: (response: IWebSocketData) => void,
    signal?: AbortSignal,
    timeout = url === "/api/system/exit" || url === "/api/system/setWorkspaceDir" ||
        (url === "/api/system/setUILayout" && data?.errorExit) ? 30000 : 0) => {
    const templateRequest = beginTemplateHTTPRequest(url, data, headers, signal);
    headers = templateRequest?.headers || headers;
    signal = templateRequest?.signal || signal;
    const init: RequestInit = {
        method: "POST",
    };
    if (data) {
        if (["/api/search/searchRefBlock", "/api/graph/getGraph", "/api/graph/getLocalGraph"].includes(url)) {
            window.siyuan.reqIds[url] = Date.now();
            if (data.type === "local" && url === "/api/graph/getLocalGraph") {
                // 当打开文档A的关系图、关系图、文档A后刷新，由于防止请求重复处理，文档A关系图无法渲染。
            } else {
                data.reqId = window.siyuan.reqIds[url];
            }
        }
        // 并发导出后端接受顺序不一致
        if (url === "/api/transactions") {
            data.reqId = Date.now();
        }
        if (data instanceof FormData) {
            init.body = data;
        } else {
            init.body = JSON.stringify(data);
        }
    }
    if (headers) {
        init.headers = headers;
    }
    if (signal) {
        init.signal = signal;
    }
    let isGetFile202 = false;
    let syncNotice: string;
    let repoNotice: string;
    return trackEditorSaveRequest(url, data, trackSettingRequest(url, withFetchTimeout((requestSignal) => fetchWithAppId(url, {...init, signal: requestSignal}).then((response): Promise<IWebSocketData | string> | IWebSocketData => {
        switch (response.status) {
            case 403:
            case 404:
                return {
                    data: null,
                    msg: response.statusText,
                    code: -response.status,
                };
            case 401:
                // 返回鉴权失败的话直接刷新页面，避免用户在当前页面操作 https://github.com/siyuan-note/siyuan/issues/15163
                setTimeout(() => {
                    window.location.reload();
                }, 3000);
                return {
                    data: null,
                    msg: response.statusText,
                    code: -response.status,
                };
            default:
                // /api/file/getFile 接口返回202时表示文件没有正常读取
                if (response.status === 202 && url === "/api/file/getFile") {
                    isGetFile202 = true;
                }
                if (response.headers.get("content-type")?.indexOf("application/json") > -1) {
                    repoNotice = readRepoNotice(url, response);
                    if ((url === "/api/sync/performSync" || url === "/api/sync/getSyncSourceState") &&
                        headers?.[Constants.SIYUAN_SYNC_NOTICE_HEADER] === "2") {
                        syncNotice = response.headers.get(Constants.SIYUAN_SYNC_NOTICE_HEADER);
                    }
                    return response.json();
                } else {
                    return response.text();
                }
        }
    }), signal, timeout), url === "/api/storage/setLocalStorageVal" && data?.key === Constants.LOCAL_SLASH_USAGE)).catch(error => {
        reportTransactionFailure(url, error);
        throw error;
    }).then((response: IWebSocketData) => {
        if (signal?.aborted || (templateRequest && !templateRequest.isCurrent())) {
            return;
        }
        if (failCallback && url === "/api/file/getFile" && isGetFile202) {
            failCallback(response);
            return;
        }
        if (typeof response === "string") {
            if (cb) {
                cb(response);
            }
            return;
        }
        if (["/api/search/searchRefBlock", "/api/graph/getGraph", "/api/graph/getLocalGraph"].includes(url)) {
            if (response.data?.reqId && window.siyuan.reqIds[url] && window.siyuan.reqIds[url] > response.data.reqId) {
                return;
            }
        }
        if (typeof response === "object" && typeof response.msg === "string" && typeof response.code === "number") {
            if (response.code === -1) {
                if (syncNotice === "pending" && url === "/api/sync/performSync") {
                    cb?.({...response, code: Constants.SYNC_RESULT_CLOUD_PENDING});
                    return;
                }
                const notice = syncNotice?.match(/^(sync-notice-[a-z0-9]{16});(0|-1);(\d+)$/);
                if (notice) {
                    processMessage({cmd: "msg", msg: response.msg, code: Number(notice[2]),
                        data: {id: notice[1], closeTimeout: Number(notice[3])}}, repoNotice);
                    return;
                }
            }
            if (processMessage(response, repoNotice) && cb) {
                cb(response);
            }
        } else if (cb) {
            cb(response);
        }
        scheduleAutomaticHTTP(url, response);
    }).catch((e) => {
        if (e?.name === "AbortError" || (templateRequest && !templateRequest.isCurrent())) {
            return;
        }
        if (failCallback) {
            failCallback({
                data: null,
                msg: e.message,
                code: 400,
            });
            return;
        }
        console.warn("fetch post failed [" + e + "], url [" + url + "]");
        /// #if !BROWSER
        if (url === "/api/system/setWorkspaceDir" || (
            ["/api/system/setUILayout"].includes(url) && data.errorExit // 内核中断，点关闭处理
        )) {
            ipcRenderer.send(Constants.SIYUAN_QUIT, location.port);
        }
        /// #endif
    }).finally(() => templateRequest?.finish());
}) as FetchPost<IWebSocketData>;

export const fetchSyncPost = (async (url: string, data?: any, headers?: Record<string, string>, process = true,
                                    signal?: AbortSignal) => {
    const templateRequest = beginTemplateHTTPRequest(url, data, headers, signal);
    headers = templateRequest?.headers || headers;
    signal = templateRequest?.signal || signal;
    const init: RequestInit = {
        method: "POST",
        signal,
    };
    if (headers) {
        init.headers = headers;
    }
    if (data) {
        if (data instanceof FormData) {
            init.body = data;
        } else {
            init.body = JSON.stringify(data);
        }
    }
    let repoNotice: string;
    return trackSettingRequest(url, trackEditorSaveRequest(url, data,
        fetchWithAppId(url, init).then(res => {
            repoNotice = readRepoNotice(url, res);
            return res.json() as Promise<IWebSocketData>;
        })).catch(error => {
        if (templateRequest && (signal?.aborted || !templateRequest.isCurrent())) {
            const cancelled: IWebSocketData = {code: -1, msg: "", data: null};
            return cancelled;
        }
        reportTransactionFailure(url, error);
        throw error;
    }).then(res2 => {
        if (signal?.aborted || (templateRequest && !templateRequest.isCurrent())) {
            const cancelled: IWebSocketData = {code: -1, msg: "", data: null};
            return cancelled;
        }
        if (process) {
            processMessage(res2, repoNotice);
        }
        scheduleAutomaticHTTP(url, res2);
        return res2;
    }), url === "/api/storage/setLocalStorageVal" && data?.key === Constants.LOCAL_SLASH_USAGE)
        .finally(() => templateRequest?.finish());
}) as FetchSyncPost<IWebSocketData>;

export const fetchGet = ((url: string, cb: (response: IWebSocketData | IObject | string) => void) => {
    fetchWithAppId(url, {cache: "no-store"}).then((response) => {
        if (response.headers.get("content-type")?.indexOf("application/json") > -1) {
            return response.json();
        } else {
            return response.text();
        }
    }).then((response) => {
        cb(response);
    });
}) as FetchGet<IWebSocketData | IObject | string>;
