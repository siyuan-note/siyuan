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

const studyOrder = (value?: string) => {
    if (value === "due" || value === "random" || value === "difficulty" || value === "lapses") {
        return value;
    }
};

export const bindFlashcardV2ReviewOptions = (element: HTMLElement, mode: HTMLSelectElement, source?: HTMLSelectElement | "documentTree"): () =>
    Pick<IFlashcardV2ReviewSessionOptions, "reviewMode" | "includeSuspended" | "includeBuried" | "includePaused" | "normalOrder" | "reinforcementOrder"> => {
    const tip = element.querySelector('[data-type="modeTip"]');
    const inclusions = element.querySelector('[data-type="reinforcementOptions"]');
    const order = element.querySelector<HTMLSelectElement>('[data-type="order"]');
    // 切换模式时保留各自的未提交选择，确认后只保存本次使用的排序。
    const scope = source === "documentTree" ? undefined : source;
    const orders = source === "documentTree" ? {
        normal: studyOrder(window.siyuan.config.flashcard.documentNormalOrder),
        reinforcement: studyOrder(window.siyuan.config.flashcard.documentReinforcementOrder),
    } : undefined;
    if (orders) {
        order.addEventListener("change", () => {
            orders[mode.value === "reinforcement" ? "reinforcement" : "normal"] = studyOrder(order.value);
        });
    }
    const update = () => {
        const reinforcement = mode.value === "reinforcement";
        inclusions.classList.toggle("fn__none", !reinforcement);
        order?.closest('[data-type="orderField"]').classList.toggle("fn__none", !orders && !reinforcement && scope?.value !== "selected");
        if (orders) {
            order.value = (reinforcement ? orders.reinforcement : orders.normal) ?? "selected";
        }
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
        reinforcementOrder: scope?.value !== "selected" ? studyOrder(order?.value) : undefined,
    } : {reviewMode: "normal", ...(orders ? {normalOrder: studyOrder(order.value)} : {})};
};
