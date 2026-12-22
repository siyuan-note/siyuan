import {Dialog} from "../dialog";
import {showMessage} from "../dialog/message";
import {flashcardConfigApi} from "../config/tabs/flashcardRuntime";
import {isMobile} from "../util/functions";
import type {IFlashcardQueryAST} from "./flashcardV2Query";
import {bindFlashcardV2ReviewOptions, flashcardV2ReviewOptionsHTML, flashcardV2StudyOrderHTML} from "./flashcardV2ReviewOptions";
import type {IFlashcardV2ReviewSessionOptions} from "./flashcardV2Session";

export const openFlashcardV2ReviewConfig = (name: string, defaultMode: IFlashcardV2ReviewSessionOptions["reviewMode"],
    start: (options: IFlashcardV2ReviewSessionOptions) => void, scope?: {label: string; query: IFlashcardQueryAST},
    variant?: "reinforcementOnly" | "documentTree") => {
    const lang = window.siyuan.languages;
    let submitted: IFlashcardV2ReviewSessionOptions | undefined;
    const dialog = new Dialog({
        titleIcon: "iconSettings",
        title: name,
        width: isMobile() ? "92vw" : "480px",
        destroyCallback: () => {
            if (submitted) { queueMicrotask(() => start(submitted)); }
        },
        content: `<div class="b3-dialog__content card__v2-form">
${scope ? `<label class="b3-label fn__flex-center"><input data-type="include-descendants" class="b3-switch" type="checkbox" checked><span class="fn__space"></span>${scope.label}</label>` : ""}
<label class="b3-label${variant === "reinforcementOnly" ? " fn__none" : ""}"><div class="b3-label__text">${lang.flashcardSessionMode}</div>
<select data-type="reviewMode" class="b3-select fn__block"><option value="normal">${lang.flashcardReviewNormal}</option><option value="reinforcement">${lang.flashcardReviewReinforcement}</option></select></label>
<div data-type="modeTip" class="ft__on-surface"></div>
${flashcardV2ReviewOptionsHTML()}
${flashcardV2StudyOrderHTML()}</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${lang.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${lang.confirm}</button>
</div>`,
    });
    const mode = dialog.element.querySelector<HTMLSelectElement>('[data-type="reviewMode"]');
    mode.value = variant === "documentTree" && window.siyuan.config.flashcard.documentReviewMode === "reinforcement" ?
        "reinforcement" : defaultMode;
    const getReviewOptions = bindFlashcardV2ReviewOptions(dialog.element, mode, variant === "documentTree" ? variant : undefined);
    const includeDescendants = dialog.element.querySelector<HTMLInputElement>('[data-type="include-descendants"]');
    const [cancel, confirm] = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action button");
    cancel.addEventListener("click", () => dialog.destroy());
    confirm.addEventListener("click", () => {
        submitted = getReviewOptions();
        if (variant === "documentTree") {
            if (submitted.reviewMode !== (window.siyuan.config.flashcard.documentReviewMode ?? "normal")) {
                void flashcardConfigApi.patch("documentReviewMode", submitted.reviewMode).catch(error => showMessage(error.message));
            }
            const normal = submitted.reviewMode === "normal";
            const key = normal ? "documentNormalOrder" : "documentReinforcementOrder";
            const order = (normal ? submitted.normalOrder : submitted.reinforcementOrder) ?? "default";
            if (order !== (window.siyuan.config.flashcard[key] ?? "default")) {
                void flashcardConfigApi.patch(key, order).catch(error => showMessage(error.message));
            }
        }
        if (includeDescendants && !includeDescendants.checked) {
            submitted.query = scope.query;
        }
        dialog.destroy();
    });
    dialog.element.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat || event.defaultPrevented ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            (event.target as HTMLElement).closest("select, button")) { return; }
        event.preventDefault();
        event.stopPropagation();
        confirm.click();
    });
};
