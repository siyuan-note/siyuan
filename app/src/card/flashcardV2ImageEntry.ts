import {isEncryptedBox} from "../util/pathName";
import {Constants} from "../constants";
import {canShowFlashcardImageOutline, showFlashcardImageOutline} from "./flashcardV2ImageOutline";

export const bindFlashcardImageOutline = (image: HTMLImageElement) => {
    const wrapper = image.closest(".img");
    let request: AbortController | undefined;
    const hide = () => {
        request?.abort();
        request = undefined;
    };
    const show = () => {
        const block = image.closest<HTMLElement>("[data-node-id]");
        const asset = image.getAttribute("data-src");
        if (request || !canShowFlashcardImageOutline(image) || block?.getAttribute(Constants.DATA_FLASHCARD_SOURCE) !== "true") {
            return;
        }
        const controller = new AbortController();
        request = controller;
        void import("./flashcardV2").then(async ({loadFlashcardV2ImageCandidates}) => {
            if (controller.signal.aborted) {
                return;
            }
            const candidates = await loadFlashcardV2ImageCandidates(block.dataset.nodeId, asset);
            if (image.getAttribute("data-src") === asset && image.closest("[data-node-id]") === block) {
                showFlashcardImageOutline(image, candidates?.flatMap(({edit}) => edit.generationConfig.shapes || []) || [],
                    controller.signal);
            }
        }).catch(() => {
            if (request === controller) {
                hide();
            }
        });
    };
    wrapper?.addEventListener("pointerenter", event => {
        if ((event as PointerEvent).pointerType !== "touch") {
            show();
        }
    });
    wrapper?.addEventListener("pointerleave", () => {
        if (!wrapper.contains(document.activeElement)) {
            hide();
        }
    });
    wrapper?.addEventListener("focusin", show);
    wrapper?.addEventListener("focusout", event => {
        if (!wrapper.matches(":hover") && !wrapper.contains((event as FocusEvent).relatedTarget as Node)) {
            hide();
        }
    });
};

export const canCreateFlashcardFromImage = (image: HTMLImageElement) => {
    const editor = image.closest(".protyle-wysiwyg");
    const src = image.getAttribute("data-src");
    return Boolean(editor?.closest(".protyle") && editor.getAttribute("data-readonly") !== "true" &&
        !window.siyuan.isPublish && !window.siyuan.config.readonly &&
        !isEncryptedBox(image.closest("[data-notebook-id]")?.getAttribute("data-notebook-id")) &&
        src?.startsWith("assets/") && !/[?&]box=/.test(src) && image.closest("[data-node-id]"));
};

export const createFlashcardFromImage = (image: HTMLImageElement) => {
    if (!canCreateFlashcardFromImage(image)) {
        return;
    }
    const blockID = image.closest<HTMLElement>("[data-node-id]").dataset.nodeId;
    const src = image.getAttribute("data-src");
    void import("./flashcardV2").then(({openFlashcardV2ImageSource}) => openFlashcardV2ImageSource(blockID, src));
};
