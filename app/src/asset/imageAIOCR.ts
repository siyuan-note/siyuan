import {hideMessage, showMessage} from "../dialog/message";
import {fetchSyncPost} from "../util/fetch";
import {genUUID} from "../util/genID";
import {invalidateImageOCRStatus} from "./imageOCRStatus";
import {openImageOCR} from "./imageOCR";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {getBuiltinAISession, refreshBuiltinAIAccount} from "../ai/builtinAccount";
import {getBuiltinAIModels, getBuiltinAISelectionScope} from "../ai/builtinSelection";
import {lookupBuiltinAIRequest, trackBuiltinAIRequest} from "../ai/builtinPending";
import {escapeHtmlTextAndAttr as escape} from "../util/escape";

const pending = new Set<string>();
const choosing = new Set<string>();

export const reImageAIOCR = async (path: string, modelId?: string) => {
    if (pending.has(path)) {
        return;
    }
    pending.add(path);
    const session = modelId ? getBuiltinAISession() : "";
    let builtinRequestKey: string;
    const messageId = genUUID();
    let loading = false;
    try {
        if (modelId) {
            if (!session || !getBuiltinAIModels().some(model => model.id === modelId && model.capabilities.vision)) return;
            builtinRequestKey = genUUID();
            void trackBuiltinAIRequest(builtinRequestKey)?.catch((): void => {});
        }
        showMessage(window.siyuan.languages.loading, -1, "info", messageId);
        loading = true;
        const response = builtinRequestKey
            ? await fetchSyncPost("/api/ai/ocr", {path, modelId, builtinRequestKey}, {}, false)
            : await fetchSyncPost("/api/ai/ocr", {path});
        if (response.code === 0 && (!builtinRequestKey || session === getBuiltinAISession())) {
            openImageOCR(path);
        } else if (builtinRequestKey && session === getBuiltinAISession()) {
            showMessage(response.msg, 7000, "error");
        }
    } catch (error) {
        if (!modelId || session === getBuiltinAISession()) {
            showMessage(error.message, 7000, "error");
        }
    } finally {
        invalidateImageOCRStatus(path);
        pending.delete(path);
        if (loading) hideMessage(messageId);
        if (builtinRequestKey && session === getBuiltinAISession()) {
            void lookupBuiltinAIRequest(builtinRequestKey).catch((): void => {});
            void refreshBuiltinAIAccount();
        }
    }
};

export const selectImageAIOCRModel = async (path: string) => {
    if (pending.has(path) || choosing.has(path)) return;
    choosing.add(path);
    await refreshBuiltinAIAccount(false);
    const models = getBuiltinAIModels().filter(model => model.capabilities.vision);
    if (!models.length) {
        choosing.delete(path);
        await reImageAIOCR(path);
        return;
    }
    const scope = getBuiltinAISelectionScope();
    const lang = window.siyuan.languages;
    const dialog = new AdaptiveDialog({
        titleIcon: "iconOCR",
        title: escape(lang.ocrAIModel),
        content: `<div class="b3-dialog__content config-ai-wallet__list">
<button class="b3-button b3-button--outline b3-button--touch" type="button" data-ocr-ordinary>${escape(lang.defaultModel)}</button>
${models.map((model, index) => `<button class="b3-button b3-button--outline b3-button--touch" type="button" data-ocr-model="${index}">${escape(model.label)}</button>`).join("")}
</div>`,
        width: "min(460px, calc(100vw - 24px))",
        destroyCallback: () => { choosing.delete(path); },
    });
    dialog.element.querySelector<HTMLButtonElement>("[data-ocr-ordinary]").onclick = () => {
        dialog.destroy();
        void reImageAIOCR(path);
    };
    dialog.element.querySelectorAll<HTMLButtonElement>("[data-ocr-model]").forEach(button => {
        button.onclick = () => {
            const model = models[Number(button.dataset.ocrModel)];
            dialog.destroy();
            if (scope && scope === getBuiltinAISelectionScope()) void reImageAIOCR(path, model.id);
        };
    });
};
