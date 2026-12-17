import {confirmDialog} from "../dialog/confirmDialog";
import {escapeHtmlTextAndAttr as escape} from "../util/escape";
import {getBuiltinAISession} from "./builtinAccount";
import {CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";

export class BuiltinAISendCancelled extends Error {}

export const confirmBuiltinAutomation = (scope: string, signal?: AbortSignal) => new Promise<boolean>(resolve => {
    const session = getBuiltinAISession();
    if (!session || signal?.aborted) {
        resolve(false);
        return;
    }
    const lang = window.siyuan.languages;
    const stop = () => dialog.destroy();
    const accountChanged = () => {
        if (session !== getBuiltinAISession()) stop();
    };
    const finish = (accepted: boolean) => {
        signal?.removeEventListener("abort", stop);
        window.removeEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
        resolve(accepted && session === getBuiltinAISession() && !signal?.aborted);
    };
    const dialog = confirmDialog({
        titleIcon: "iconInfo",
        title: escape(lang.aiBuiltinDisclosureTitle),
        text: `<div class="config-ai-wallet"><p>${escape(scope)}</p></div>`,
        confirmLabel: escape(lang.enable),
        confirm: () => finish(true),
        cancel: () => finish(false),
    });
    signal?.addEventListener("abort", stop, {once: true});
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
});
