import type {TFlashcardV2StudyOrder} from "./flashcardV2Study";
import type {IFlashcardV2ReviewSessionOptions} from "./flashcardV2Session";

const inclusionFields = [
    ["includeSuspended", "flashcardIncludeSuspended"],
    ["includeBuried", "flashcardIncludeBuried"],
    ["includePaused", "flashcardIncludePaused"],
] as const;

export const flashcardV2ReviewOptionsHTML = () => `<div data-type="reinforcementOptions" class="fn__none card__v2-form-section">
${inclusionFields.map(([field, label]) => `<label class="b3-label fn__flex-center"><input data-type="${field}" class="b3-switch fn__flex-center" type="checkbox"><span class="fn__space"></span>${window.siyuan.languages[label]}</label>`).join("")}
</div>`;

export const flashcardV2StudyOrderHTML = () => {
    const lang = window.siyuan.languages;
    return `<label data-type="orderField" class="b3-label fn__none"><div class="b3-label__text">${lang.sort}</div>
<select data-type="order" class="b3-select fn__block"><option value="selected">${lang.sortDefault}</option><option value="random">${lang.random}</option><option value="due">${lang.flashcardStudyDueFirst}</option><option value="difficulty">${lang.flashcardStudyDifficultFirst}</option><option value="lapses">${lang.flashcardStudyLapsesFirst}</option></select></label>`;
};

export const bindFlashcardV2ReviewOptions = (element: HTMLElement, mode: HTMLSelectElement, scope?: HTMLSelectElement): () =>
    Pick<IFlashcardV2ReviewSessionOptions, "reviewMode" | "includeSuspended" | "includeBuried" | "includePaused" | "reinforcementOrder"> => {
    const tip = element.querySelector('[data-type="modeTip"]');
    const inclusions = element.querySelector('[data-type="reinforcementOptions"]');
    const order = element.querySelector<HTMLSelectElement>('[data-type="order"]');
    const update = () => {
        const reinforcement = mode.value === "reinforcement";
        inclusions.classList.toggle("fn__none", !reinforcement);
        order?.closest('[data-type="orderField"]').classList.toggle("fn__none", !reinforcement && scope?.value !== "selected");
        tip.textContent = window.siyuan.languages[reinforcement ? "flashcardReviewReinforcementTip" : "flashcardReviewNormalTip"];
    };
    mode.addEventListener("change", update);
    scope?.addEventListener("change", update);
    update();
    return () => mode.value === "reinforcement" ? {
        reviewMode: "reinforcement",
        includeSuspended: inclusions.querySelector<HTMLInputElement>('[data-type="includeSuspended"]').checked,
        includeBuried: inclusions.querySelector<HTMLInputElement>('[data-type="includeBuried"]').checked,
        includePaused: inclusions.querySelector<HTMLInputElement>('[data-type="includePaused"]').checked,
        reinforcementOrder: scope?.value !== "selected" && order && order.value !== "selected" ?
            order.value as Exclude<TFlashcardV2StudyOrder, "selected"> : undefined,
    } : {reviewMode: "normal"};
};
