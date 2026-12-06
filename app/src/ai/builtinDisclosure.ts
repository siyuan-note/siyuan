import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {escapeHtmlTextAndAttr as escape} from "../util/escape";
import {genUUID} from "../util/genID";
import {BuiltinAIError, getBuiltinAISession, requestBuiltinAI, refreshBuiltinAIAccount} from "./builtinAccount";
import {getBuiltinAIModels} from "./builtinSelection";
import type {AIBuiltinPrepared} from "../types/api";
import {CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";

export class BuiltinAISendCancelled extends Error {}

type Scene = "editor" | "agent" | "modelTest" | "ocr" | "automaticOCR" | "memoryMaintain" | "memoryTranslate" | "automaticMemory";

const confirm = (scene: Scene, model: string, preview: AIBuiltinPrepared, signal?: AbortSignal) => new Promise<boolean>(resolve => {
    const lang = window.siyuan.languages;
    const scopeText: Partial<Record<Scene, string>> = {
        automaticOCR: lang.aiBuiltinAutomaticOCRScope,
        automaticMemory: lang.aiBuiltinAutomaticMemoryScope,
        memoryMaintain: lang.aiBuiltinMemoryMaintainScope,
    };
    const enabling = scene === "automaticOCR" || scene === "automaticMemory";
    const session = getBuiltinAISession();
    let accepted = false;
    const stop = () => dialog.destroy();
    const accountChanged = () => {
        if (session !== getBuiltinAISession()) {
            dialog.element.querySelector(".config-ai-wallet")?.replaceChildren();
            dialog.invalidate();
        }
    };
    const dialog = new AdaptiveDialog({
        title: escape(lang.aiBuiltinDisclosureTitle),
        content: `<div class="b3-dialog__content config-ai-wallet">
<p><strong>${escape(model)}</strong></p>
<p>${escape(scopeText[scene] || lang.aiBuiltinDisclosure)}</p>
${preview.previewText ? `<pre class="config-ai-wallet__preview">${escape(preview.previewText)}</pre>` : ""}
${scene === "agent" && preview.previewMemory ? `<p>${escape(lang.aiMemory)}</p><pre class="config-ai-wallet__preview">${escape(preview.previewMemory)}</pre>` : ""}
${/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(preview.previewImage || "") ?
            `<img class="config-ai-wallet__preview-image" src="${escape(preview.previewImage)}" alt="${escape(lang.ocrAIModel)}">` : ""}
<ul>${[
            preview.includesHistory && scene !== "automaticMemory" ? lang.aiBuiltinIncludesHistory : "",
            preview.includesAttachments ? lang.aiBuiltinIncludesAttachments : "",
            preview.includesTools || scene === "agent" ? lang.aiBuiltinIncludesTools : "",
            scene === "agent" ? lang.aiBuiltinIncludesAuxiliary : "",
        ].filter(Boolean).map(text => `<li>${escape(text)}</li>`).join("")}</ul>
</div><div class="b3-dialog__action">
<button type="button" class="b3-button b3-button--touch b3-button--cancel" data-ai-consent="back">${escape(lang.back)}</button>
<button type="button" class="b3-button b3-button--touch b3-button--text" data-ai-consent="send">${escape(enabling ? lang.enable : scene === "modelTest" ? lang.aiBuiltinAgreeTest : lang.aiBuiltinAgreeSend)}</button>
</div>`,
        width: "min(560px, calc(100vw - 24px))",
        destroyCallback: () => {
            signal?.removeEventListener("abort", stop);
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
            resolve(accepted);
        },
    });
    signal?.addEventListener("abort", stop, {once: true});
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
    dialog.element.querySelector<HTMLButtonElement>('[data-ai-consent="back"]').onclick = stop;
    dialog.element.querySelector<HTMLButtonElement>('[data-ai-consent="send"]').onclick = () => {
        accepted = session === getBuiltinAISession() && Date.now() < preview.expiresAt && !signal?.aborted;
        stop();
    };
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
    if (signal?.aborted || session !== getBuiltinAISession() || !await confirm(scene, model.label, preview, signal) ||
        session !== getBuiltinAISession() || signal?.aborted) {
        throw new BuiltinAISendCancelled();
    }
    return {snapshotId: preview.snapshotId, builtinRequestKey: genUUID()};
};
