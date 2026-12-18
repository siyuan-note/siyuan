import {Constants} from "../constants";
import {openLink} from "../editor/openLink";
import {escapeHtmlTextAndAttr as escape} from "../util/escape";
import {feedbackURL} from "../util/feedback";
import {getHostCapabilities} from "../util/hostCapabilities";
import {exportSystemLog} from "../util/exportSystemLog";

// 仅接受内核内置的仓库错误类别。旧内核或未知类别仍显示原始的本地化消息。
export const renderRepoNotice = (content: HTMLElement, metadata: string) => {
    if (typeof metadata !== "string") {
        return;
    }
    const match = /^(80|84);(23|48[7-9]|49\d|50[0-7]);(local|all|permission|retry|history);(SiYuan|S3|WebDAV|Local File System)$/.exec(metadata);
    if (!match) {
        return;
    }
    const [, operation, key, advice, provider] = match;
    const lang = window.siyuan.languages;
    const reason = lang._kernel[Number(key)];
    const title = operation === "80" ? lang.repoSyncFailed : lang.repoBackupFailed;
    const {importExport, remoteKernel} = getHostCapabilities();
    const tip = {
        local: remoteKernel ? lang.repoLogRemote : lang.repoLogLocal,
        all: remoteKernel ? lang.repoLogRemoteAll : lang.repoLogAll,
        permission: lang.repoReadAccess,
        retry: lang.repoRetryDownload,
        history: lang.repoKeepHistory,
    }[advice];
    if (!title || !reason || !tip) {
        return;
    }
    const service = provider === "Local File System" ? lang.localFileSystem : provider;
    const buttonClass = "b3-button b3-button--wrap b3-button--snackbar b3-snackbar__action";
    content.innerHTML = `<div class="b3-snackbar__actions b3-snackbar__actions--start">
    <div class="b3-snackbar__body b3-snackbar__body--stack">
        <div><strong>${escape(title)}</strong> <small class="b3-snackbar__hint" dir="ltr">${escape(service)} · v${escape(Constants.SIYUAN_VERSION)}</small></div>
        <div>${escape(reason)}</div>
        <div class="b3-snackbar__hint">${escape(tip)}</div>
    </div>
    ${importExport ? `<button type="button" class="${buttonClass} b3-button--snackbar-emphasis" data-action="export-log">
        <svg aria-hidden="true"><use xlink:href="#iconDownload"></use></svg>${escape(lang.exportSystemLog)}</button>` : ""}
    <button type="button" class="${buttonClass}" data-action="feedback">
        <svg aria-hidden="true"><use xlink:href="#iconOpen"></use></svg>${escape(lang.feedback)}</button>
</div>`;
    const button = content.querySelector<HTMLButtonElement>('[data-action="export-log"]');
    button?.addEventListener("click", () => exportSystemLog(button));
    content.querySelector('[data-action="feedback"]').addEventListener("click", () => {
        openLink(window.siyuan.ws.app, feedbackURL(window.siyuan.config.lang));
    });
};
