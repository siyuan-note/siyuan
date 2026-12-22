import {fetchPost, fetchSyncPost} from "../../util/fetch";
import type {APICallbackResponse, APIPOSTRoutes} from "../../types/api";
import {ContractFormData} from "../../util/contractFormData";
import {exitSiYuan} from "../../dialog/processSystem";
import {confirmDialog} from "../../dialog/confirmDialog";
import {clearReloadSnapshot} from "../../layout/reloadSnapshot";
import {showMessage} from "../../dialog/message";
import {runSettingsMaintenance} from "../setting/maintenance";
/// #if !MOBILE
import {suspendLayoutSaving} from "../../layout/util";
/// #endif

const layoutEndpoint = "/api/system/setUILayout";
const notebookEndpoint = "/api/notebook/setNotebookConf";
type NotebookRequest = APIPOSTRoutes[typeof notebookEndpoint]["request"];
type NotebookResponse = APICallbackResponse<APIPOSTRoutes[typeof notebookEndpoint]["response"]>;
type LayoutRequest = APIPOSTRoutes[typeof layoutEndpoint]["request"];
type LayoutResponse = APICallbackResponse<APIPOSTRoutes[typeof layoutEndpoint]["response"]>;

// 独立资源保留专用协议，统一请求构造，并沿用回调与同步调用各自的失败处理。
export const switchWorkspace = (path: string, onApplied = () => { void exitSiYuan(false); }) =>
    fetchPost("/api/system/setWorkspaceDir", {path}, () => {
        clearReloadSnapshot();
        onApplied();
    });

// 启动时尚未选定工作空间，移动端在本机所有工作空间之间共享此选项。
export const requestMobileWorkspaceSelection = async (enabled?: boolean) => {
    const result = enabled === undefined ?
        await fetchSyncPost("/api/system/getMobileWorkspaceSelection") :
        await fetchSyncPost("/api/system/setMobileWorkspaceSelection", {enabled});
    if (result.code !== 0) {
        throw new Error(result.msg);
    }
    return result.data;
};

export const saveUILayout = (layout: LayoutRequest["layout"], errorExit?: boolean,
                             onApplied?: (response: LayoutResponse) => void) => {
    // errorExit 仅供前端处理退出失败，不属于内核配置字段。
    const request: LayoutRequest & {errorExit?: boolean} = {layout, errorExit};
    return fetchPost(layoutEndpoint, request, onApplied);
};

export const resetUILayout = () => fetchSyncPost(layoutEndpoint, {layout: {}});

export const saveNotebookConf = (notebook: string, conf: NotebookRequest["conf"],
                                 onApplied?: (response: NotebookResponse) => void) =>
    fetchPost(notebookEndpoint, {notebook, conf}, onApplied);

export const saveNotebookConfSync = (notebook: string, conf: NotebookRequest["conf"]) =>
    fetchSyncPost(notebookEndpoint, {notebook, conf});

export const removeSearchCriterion = (name: string) => fetchPost("/api/storage/removeCriterion", {name});

export const removeSearchCriterionSync = (name: string) => fetchSyncPost("/api/storage/removeCriterion", {name});

export const saveOutlineState = (docID: string, expandIds: string[]) =>
    fetchPost("/api/storage/setOutlineStorage", {docID, val: {expandIds}});

export const importConfiguration = (file: File, prepareMaintenance = false) => {
    const importFile = async () => {
        let imported = false;
        let resumeLayout = () => {};
        /// #if !MOBILE
        resumeLayout = await suspendLayoutSaving();
        /// #endif
        try {
            await fetchPost("/api/system/importConf", new ContractFormData({file: [file]}), (response) => {
                if (response.code !== 0) {
                    showMessage(response.msg);
                    return;
                }
                imported = true;
                showMessage(window.siyuan.languages.imported);
                void exitSiYuan();
            });
        } finally {
            // 导入成功后保持暂停直到重启，失败时继续保存当前布局。
            if (!imported) resumeLayout();
        }
    };
    confirmDialog({
        titleIcon: "iconDownload",
        title: window.siyuan.languages.importConf,
        text: window.siyuan.languages.importConfTip,
        confirmLabel: window.siyuan.languages.import,
        confirm: () => prepareMaintenance ? runSettingsMaintenance(importFile) : importFile(),
    });
};
