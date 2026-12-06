import {hideMessage, showMessage} from "../dialog/message";
import {fetchSyncPost} from "../util/fetch";
import {genUUID} from "../util/genID";
import {invalidateImageOCRStatus} from "./imageOCRStatus";
import {openImageOCR} from "./imageOCR";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {getBuiltinAISession, refreshBuiltinAIAccount} from "../ai/builtinAccount";
import {getBuiltinAIModels, getBuiltinAISelectionScope} from "../ai/builtinSelection";
import {BuiltinAISendCancelled, prepareBuiltinAISend} from "../ai/builtinDisclosure";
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
    let paid: Awaited<ReturnType<typeof prepareBuiltinAISend>>;
    const messageId = genUUID();
    let loading = false;
    try {
        if (modelId) {
            paid = await prepareBuiltinAISend("ocr", modelId, {assetPath: path});
            if (!session || session !== getBuiltinAISession()) return;
            await trackBuiltinAIRequest(paid.builtinRequestKey);
            if (!session || session !== getBuiltinAISession()) return;
        }
        showMessage(window.siyuan.languages.loading, -1, "info", messageId);
        loading = true;
        const response = paid
            ? await fetchSyncPost("/api/ai/ocr", {path, modelId, ...paid}, {}, false)
            : await fetchSyncPost("/api/ai/ocr", {path});
        if (response.code === 0 && (!paid || session === getBuiltinAISession())) {
            openImageOCR(path);
        } else if (paid && session === getBuiltinAISession()) {
            showMessage(response.msg, 7000, "error");
        }
    } catch (error) {
        if (!modelId || (!(error instanceof BuiltinAISendCancelled) && session === getBuiltinAISession())) {
            showMessage(error.message, 7000, "error");
        }
    } finally {
        invalidateImageOCRStatus(path);
        pending.delete(path);
        if (loading) hideMessage(messageId);
        if (paid && session === getBuiltinAISession()) {
            void lookupBuiltinAIRequest(paid.builtinRequestKey).catch((): void => {});
            void refreshBuiltinAIAccount();
        }
    }
};

export const selectImageAIOCRModel = async (path: string) => {
    if (pending.has(path) || choosing.has(path)) return;
    choosing.add(path);
    await refreshBuiltinAIAccount();
    const models = getBuiltinAIModels().filter(model => model.capabilities.vision);
    if (!models.length) {
        choosing.delete(path);
        await reImageAIOCR(path);
        return;
    }
    const scope = getBuiltinAISelectionScope();
    const lang = window.siyuan.languages;
    const dialog = new AdaptiveDialog({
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
