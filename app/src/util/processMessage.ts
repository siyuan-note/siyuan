/// #if !MOBILE
import {reloadUI} from "../layout/util";
import {closeSettingsWindow} from "../config/setting/windowContext";
/// #else
import {reloadMobileUI} from "../mobile/util/reloadUI";
/// #endif
import {hideMessage, rememberSnapshotRollback, showMessage} from "../dialog/message";
import {fetchPost} from "./fetch";
import {isBrowser} from "./functions";
import {applySettingTask} from "../config/setting/taskBlocker";
import {notifyOCRChanged} from "../config/ocrRuntime";

const shownSyncNotices = new Set<string>();

export const processMessage = (response: IWebSocketData, repoNotice?: string) => {
    if (response.cmd === "notebookIconChanged") {
        const {updateNotebookBreadcrumbIcon}: typeof import("../protyle/breadcrumb/iconRefresh") = require("../protyle/breadcrumb/iconRefresh");
        updateNotebookBreadcrumbIcon(response.data.boxID, response.data.icon);
    }
    if (response.cmd === "closeBox" || response.cmd === "removeBox") {
        const {clearTemplateHTTPConfirmations}: typeof import("../template/httpConfirmHandoff") = require("../template/httpConfirmHandoff");
        clearTemplateHTTPConfirmations();
        const {invalidateRelatedAVSecurity}: typeof import("../protyle/render/av/relatedView") = require("../protyle/render/av/relatedView");
        invalidateRelatedAVSecurity();
    }
    if (response.cmd === "cloudMCPChanged") {
        const {onCloudMcpChanged}: typeof import("../config/tabs/ai/cloudMcpPrompt") = require("../config/tabs/ai/cloudMcpPrompt");
        void onCloudMcpChanged(response.data);
        return false;
    }
    if (response.cmd === "templateHTTPConfirm" || response.cmd === "templateHTTPStatus") {
        const {processTemplateHTTPEvent}: typeof import("../template/http") = require("../template/http");
        processTemplateHTTPEvent(response.cmd, response.data);
        return false;
    }
    if (response.cmd === "assetContentIndexCompleted" && response.code === 0) {
        const {refreshAssetContentSearch}: typeof import("../search/assets") = require("../search/assets");
        refreshAssetContentSearch();
        return false;
    }
    if (response.cmd === "ocrChanged") {
        notifyOCRChanged();
        return false;
    }
    if (response.cmd === "prepareSettingsReset") {
        void import("../config/setting/reset").then(reset => reset.prepareSettingsReset(response.data));
        return false;
    }
    if (response.cmd === "cancelSettingsReset") {
        void import("../config/setting/reset").then(reset => reset.cancelSettingsReset(response.data));
        return false;
    }
    if (response.cmd === "settingsReset") {
        void import("../config/setting/reset").then(reset => reset.completeSettingsReset(response.data));
        return false;
    }
    if (response.cmd === "settingTask") {
        applySettingTask(response.data);
        return false;
    }
    if ("msg" === response.cmd) {
        const noticeId = response.data.id;
        const syncNotice = typeof noticeId === "string" && /^sync-notice-[a-z0-9]{16}$/.test(noticeId);
        if (syncNotice && shownSyncNotices.has(noticeId)) {
            return false;
        }
        const metadata = repoNotice || (syncNotice ? response.data.repoNotice : undefined);
        const id = metadata && response.code === -1 ?
            showMessage(response.msg, response.data.closeTimeout, "error", noticeId, metadata) :
            showMessage(response.msg, response.data.closeTimeout, response.code === 0 ? "info" : "error", noticeId);
        if (syncNotice) {
            shownSyncNotices.add(noticeId);
            if (shownSyncNotices.size > 256) {
                shownSyncNotices.delete(shownSyncNotices.values().next().value);
            }
        }
        document.querySelector("#message #addMicrosoftDefenderExclusion")?.addEventListener("click", (event) => {
            const button = event.currentTarget as HTMLButtonElement;
            if (button.disabled) {
                return;
            }
            const content = button.innerHTML;
            button.disabled = true;
            button.innerHTML = '<svg class="fn__rotate" style="margin-right: 0;"><use xlink:href="#iconRefresh"></use></svg>';
            fetchPost("/api/system/addMicrosoftDefenderExclusion", {}, () => {
                hideMessage(id);
            }).finally(() => {
                button.disabled = false;
                button.innerHTML = content;
            });
        });
        document.querySelector("#message #ignoreAddMicrosoftDefenderExclusion")?.addEventListener("click", () => {
            hideMessage(id);
            fetchPost("/api/system/ignoreAddMicrosoftDefenderExclusion");
        }, {once: true});
        return false;
    }
    if ("cmsg" === response.cmd) {
        hideMessage(response.data.id);
        return false;
    }
    if ("cprogress" === response.cmd) {
        const progressElement = document.getElementById("progress");
        if (progressElement) {
            progressElement.remove();
        }
        return false;
    }
    if ("reloadui" === response.cmd) {
        /// #if !MOBILE
        if (closeSettingsWindow()) return false;
        /// #endif
        if (response.data?.snapshotRolledBack === true) rememberSnapshotRollback();
        /// #if MOBILE
        void reloadMobileUI(!!response.data?.resetScroll);
        /// #else
        void reloadUI(!!response.data?.resetScroll);
        /// #endif
        return false;
    }
    if ("reloadpublishpage" === response.cmd) {
        if (window.siyuan.isPublish) {
            window.location.reload();
        }
        return false;
    }
    if ("closepublishpage" === response.cmd) {
        handlePublishServiceClosed(response.msg);
        return false;
    }

    // 小于 0 为提示：-2 提示；-1 报错，大于 0 的错误需处理，等于 0 的为正常操作
    if (response.code < 0) {
        if (repoNotice && response.code === -1) {
            showMessage(response.msg, 0, "error", undefined, repoNotice);
        } else {
            showMessage(response.msg, response.data ? (response.data.closeTimeout || 0) : 0, response.code === -1 ? "error" : "info");
        }
        return false;
    }

    return response;
};

export const handlePublishServiceClosed = (msg: string) => {
    if (isBrowser()) {
        sessionStorage.setItem("siyuanPublishServiceClosed", msg || "");
        window.location.reload();
    }
};

export const checkPublishServiceClosed = (): boolean => {
    if (isBrowser()) {
        const publishServiceClosedMsg = sessionStorage.getItem("siyuanPublishServiceClosed");
        if (publishServiceClosedMsg) {
            sessionStorage.removeItem("siyuanPublishServiceClosed");
            document.body.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100vh">${publishServiceClosedMsg}</div>`;
            return true;
        }
    }
    return false;
};
