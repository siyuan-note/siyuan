import {confirmDialog} from "../dialog/confirmDialog";
import {escapeHtmlTextAndAttr as escape} from "../util/escape";
import {genUUID} from "../util/genID";
import {BuiltinAIError, getBuiltinAISession, requestBuiltinAI, refreshBuiltinAIAccount} from "./builtinAccount";
import {getBuiltinAIModels} from "./builtinSelection";
import type {AIBuiltinPrepared} from "../types/api";
import {CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";

export class BuiltinAISendCancelled extends Error {}

type Scene = "editor" | "agent" | "modelTest" | "ocr" | "automaticOCR" | "memoryMaintain" | "memoryTranslate" | "automaticMemory";

const confirm = (scene: Exclude<Scene, "agent">, model: string, preview: AIBuiltinPrepared, signal?: AbortSignal) => new Promise<boolean>(resolve => {
    const lang = window.siyuan.languages;
    const scopeText: Partial<Record<Scene, string>> = {
        automaticOCR: lang.aiBuiltinAutomaticOCRScope,
        automaticMemory: lang.aiBuiltinAutomaticMemoryScope,
        memoryMaintain: lang.aiBuiltinMemoryMaintainScope,
    };
    const enabling = scene === "automaticOCR" || scene === "automaticMemory";
    const testing = scene === "modelTest";
    const session = getBuiltinAISession();
    const stop = () => dialog.destroy();
    const finish = (accepted: boolean) => {
        signal?.removeEventListener("abort", stop);
        window.removeEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
        resolve(accepted);
    };
    const accountChanged = () => {
        if (session !== getBuiltinAISession()) {
            dialog.element.querySelector(".config-ai-wallet")?.replaceChildren();
            stop();
        }
    };
    const scopes = [
        preview.includesHistory && scene !== "automaticMemory" ? lang.aiBuiltinIncludesHistory : "",
        preview.includesAttachments ? lang.aiBuiltinIncludesAttachments : "",
        preview.includesTools ? lang.aiBuiltinIncludesTools : "",
    ].filter(Boolean);
    const dialog = confirmDialog({
        title: escape(testing ? lang.testConnection : lang.aiBuiltinDisclosureTitle),
        text: `<div class="config-ai-wallet">
<p><strong>${escape(model)}</strong></p>
<p>${escape(testing ? lang.aiBuiltinModelTestScope : scopeText[scene] || lang.aiBuiltinDisclosure)}</p>
${!testing && preview.previewText ? `<pre class="config-ai-wallet__preview">${escape(preview.previewText)}</pre>` : ""}
${/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(preview.previewImage || "") ?
            `<img class="config-ai-wallet__preview-image" src="${escape(preview.previewImage)}" alt="${escape(lang.ocrAIModel)}">` : ""}
${scopes.length ? `<ul class="fn__list">${scopes.map(text => `<li>${escape(text)}</li>`).join("")}</ul>` : ""}
</div>`,
        confirmLabel: escape(enabling ? lang.enable : testing ? lang.aiBuiltinAgreeTest : lang.aiBuiltinAgreeSend),
        confirm: () => finish(session === getBuiltinAISession() && Date.now() < preview.expiresAt && !signal?.aborted),
        cancel: () => finish(false),
    });
    signal?.addEventListener("abort", stop, {once: true});
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
});

export const prepareBuiltinAISend = async (scene: Scene, modelID: string, body?: Record<string, unknown>, signal?: AbortSignal) => {
    const session = getBuiltinAISession();
    const model = getBuiltinAIModels().find(item => item.id === modelID);
    if (!session || !model || signal?.aborted) {
        throw new BuiltinAISendCancelled();
    }
    const effort = body?.reasoningEffort;
    const reasoningEffort = effort === "none" ? "disabled" : effort === "low" || effort === "max" ? effort : "high";
    const modelInput = {providerKey: model.providerKey, modelKey: model.modelKey, reasoningEffort, scene};
    let preview: AIBuiltinPrepared;
    try {
        const input = scene === "ocr" ? body : body && scene !== "automaticOCR" && scene !== "automaticMemory" ? {[scene]: body} : {};
        preview = await requestBuiltinAI("prepare", {...modelInput, ...input}, signal);
    } catch (error) {
        if (error instanceof BuiltinAIError && error.reason) void refreshBuiltinAIAccount();
        throw error;
    }
    if (signal?.aborted || session !== getBuiltinAISession() ||
        (scene !== "agent" && (!await confirm(scene, model.label, preview, signal) ||
            session !== getBuiltinAISession() || signal?.aborted))) {
        throw new BuiltinAISendCancelled();
    }
    return {snapshotId: preview.snapshotId, builtinRequestKey: genUUID()};
};
