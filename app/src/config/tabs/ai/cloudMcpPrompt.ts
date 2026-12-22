import {AdaptiveDialog} from "../../../dialog/adaptiveDialog";
import {showMessage} from "../../../dialog/message";
import type {CloudMCPEntry} from "../../../types/api";
import {escapeHtmlTextAndAttr} from "../../../util/escape";
import {fetchSyncPost} from "../../../util/fetch";
import {isMobile} from "../../../util/functions";
import {CLOUD_USER_CHANGED_EVENT} from "../cloudUser";
import {canUseCloudMcp, cloudMcpClientHtml, cloudMcpWarningHtml, refreshCloudMcp} from "./cloudMcp";

const requests = new Set<string>();
let current: {id: string, dialog: AdaptiveDialog};
let version = 0;

const showPrompt = (entry: CloudMCPEntry) => {
    const lang = window.siyuan.languages;
    const escape = escapeHtmlTextAndAttr;
    const owner = window.siyuan.user.userId;
    const mobile = isMobile();
    const close = () => dialog.destroy();
    const dialog = new AdaptiveDialog({
        title: lang.cloudMCP,
        titleIcon: "iconHelp",
        content: `<div class="b3-dialog__content ft__breakword">
    ${cloudMcpClientHtml(entry.app, true)}
    ${cloudMcpWarningHtml(entry.app)}
    <div class="fn__hr"></div>
    <div class="ft__on-surface">${escape(lang.cloudMCPTools)}</div>
    <div class="fn__hr"></div>
    <div class="ft__on-surface">${escape(lang.cloudMCPLimits)}</div>
</div>
<div class="b3-dialog__action ${mobile ? "mobile-sheet-action-bar" : ""}">
    ${mobile ? '<div class="mobile-sheet-action-group">' : ""}
    <button type="button" class="b3-button b3-button--remove${mobile ? " b3-button--touch b3-button--wrap" : ""}" data-action="deny">${escape(lang.agentConfirmReject)}</button>
    ${mobile ? "" : '<div class="fn__space"></div>'}
    <button type="button" class="b3-button ${mobile ? "b3-button--touch b3-button--wrap" : "b3-button--text"}" data-action="accept">${escape(lang.mcpAuthorize)}</button>
    ${mobile ? "</div>" : ""}
</div>`,
        width: mobile ? "92vw" : "560px",
        destroyCallback: () => {
            window.clearTimeout(timer);
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, close);
            current = undefined;
            // 关闭只收起提示，仍可在设置中处理。下一项显示前重新核对有效期和状态。
            if (requests.size) {
                void onCloudMcpChanged();
            }
        },
    });
    current = {id: entry.id, dialog};
    const timer = window.setTimeout(close, entry.time - Date.now());
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, close);
    const buttons = dialog.element.querySelectorAll<HTMLButtonElement>("button[data-action]");
    buttons.forEach(button => {
        button.addEventListener("click", async () => {
            if (entry.time <= Date.now() || !canUseCloudMcp() || window.siyuan.user.userId !== owner || window.siyuan.config.readonly) {
                close();
                return;
            }
            await dialog.runPending(async () => {
                const action = button.dataset.action === "accept" ? "accept" : "deny";
                const response = await fetchSyncPost("/api/mcp/updateCloud", {action, id: entry.id});
                if (response.code !== 0) {
                    showMessage(response.msg);
                    return false;
                }
                return true;
            }, {failureMessage: lang.confirmActionFailed});
        });
    });
};

// 只有收到指定请求 ID 的窗口弹框，其他窗口同步列表和已处理的对话框。
export const onCloudMcpChanged = async (id?: string) => {
    refreshCloudMcp(document, true);
    const check = ++version;
    if (!canUseCloudMcp() || window.siyuan.config.readonly) {
        requests.clear();
        current?.dialog.destroy();
        return;
    }
    if (id && current?.id !== id) {
        requests.add(id);
    }
    if (!current && !requests.size) {
        return;
    }
    const owner = window.siyuan.user.userId;
    try {
        const response = await fetchSyncPost("/api/mcp/getCloud", {});
        if (check !== version) {
            return;
        }
        const status = response.code === 0 ? response.data : undefined;
        const pending = status?.enabled && status.state === "online" &&
            canUseCloudMcp() && window.siyuan.user.userId === owner ?
            (status.pending || []).filter(item => item.time > Date.now()) : [];
        for (const request of requests) {
            if (!pending.some(item => item.id === request)) {
                requests.delete(request);
            }
        }
        if (current) {
            if (!pending.some(item => item.id === current.id)) {
                current.dialog.destroy();
            }
            return;
        }
        const entry = pending.find(item => requests.has(item.id));
        if (entry) {
            requests.delete(entry.id);
            showPrompt(entry);
        }
    } catch {
        if (check === version) {
            showMessage(window.siyuan.languages.confirmActionFailed);
        }
    }
};
