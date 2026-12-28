export type FlashcardCreationConfig = Pick<Config.IFlashCard,
    "blockquote" | "callout" | "heading" | "list" | "mark" | "superBlock">;

export interface IFlashcardRevealState {
    generation: number,
    pendingGeneration?: number,
}

export const createFlashcardRevealState = (): IFlashcardRevealState => ({
    generation: 0,
});

export const beginFlashcardLoad = (state: IFlashcardRevealState) => {
    state.generation++;
    state.pendingGeneration = undefined;
    return state.generation;
};

export const isCurrentFlashcardLoad = (state: IFlashcardRevealState, generation: number) => {
    return state.generation === generation;
};

export const revealFlashcardAfterUnfold = (options: {
    state: IFlashcardRevealState,
    generation: number,
    unfold?: (done: () => void) => void,
    reveal: () => void,
}) => {
    if (!isCurrentFlashcardLoad(options.state, options.generation) ||
        options.state.pendingGeneration === options.generation) {
        return false;
    }
    if (!options.unfold) {
        options.reveal();
        return true;
    }

    options.state.pendingGeneration = options.generation;
    let finished = false;
    options.unfold(() => {
        if (finished) {
            return;
        }
        finished = true;
        if (options.state.pendingGeneration === options.generation) {
            options.state.pendingGeneration = undefined;
        }
        if (isCurrentFlashcardLoad(options.state, options.generation)) {
            options.reveal();
        }
    });
    return true;
};

const MARK_SELECTOR = "span[data-type~=\"mark\"]";
const MARK_CONTINUATION_CLASS = "card__block-mark-continuation";
const FLASHCARD_ANSWERS: Array<[keyof FlashcardCreationConfig, string, string]> = [
    ["mark", "card__block--hidemark", MARK_SELECTOR],
    ["list", "card__block--hideli", ".list[custom-riff-decks] .li > .list, .li[custom-riff-decks] > .list, " +
        "[data-flashcard-block-card] > .list .li > .list, [data-flashcard-block-card] > .li > .list"],
    ["superBlock", "card__block--hidesb", ":scope > .sb[custom-riff-decks] > div:nth-of-type(n+2):not(.protyle-attr), " +
        ":scope > [data-flashcard-block-card] > .sb > div:nth-of-type(n+2):not(.protyle-attr)"],
    ["blockquote", "card__block--hidebq", ":scope > .bq[custom-riff-decks] > [data-node-id] ~ [data-node-id], " +
        ":scope > [data-flashcard-block-card] > .bq > [data-node-id] ~ [data-node-id]"],
    ["callout", "card__block--hidecallout", ":scope > .callout[custom-riff-decks] > .callout-content > [data-node-id], " +
        ":scope > [data-flashcard-block-card] > .callout > .callout-content > [data-node-id]"],
    ["heading", "card__block--hideh", ":scope > div[data-type=\"NodeHeading\"][custom-riff-decks] ~ div, " +
        ":scope > [data-flashcard-block-card] > div[data-type=\"NodeHeading\"] ~ div"],
];

const FLASHCARD_HIDE_CLASSES = FLASHCARD_ANSWERS.map(([, className]) => className);

export const prepareFlashcardBlockReference = (reference: Element) => {
    reference.setAttribute("data-flashcard-block-card", "true");
    // 卡面展开源列表项，子列表的答案由闪卡复习流程控制。
    const item = reference.querySelector(':scope > .li[data-type="NodeListItem"][fold="1"]');
    if (item && item.getAttribute("data-node-id") === reference.getAttribute("data-flashcard-reference")) {
        item.removeAttribute("fold");
    }
};

export const hasFlashcardAnswer = (wysiwygElement: Element, config: FlashcardCreationConfig) => {
    return FLASHCARD_ANSWERS.some(([key, , selector]) => {
        return config[key] && Boolean(wysiwygElement.querySelector(selector));
    });
};

export const getHiddenFlashcardAnswers = (face: Element, surface: Element) => {
    const hidden = new Set<Element>();
    FLASHCARD_ANSWERS.forEach(([, className, selector]) => {
        if (surface.classList.contains(className)) {
            face.querySelectorAll(selector).forEach(answer => hidden.add(answer));
        }
    });
    return hidden;
};

export const shouldShowFlashcardRatingsImmediately = (hasProgressiveReveal: boolean, hasInternalAnswer: boolean,
    hasRenderedAnswer: boolean) => !hasProgressiveReveal && !hasInternalAnswer && !hasRenderedAnswer;

export const showFlashcardAnswer = (element: Element) => {
    if (element.classList.contains("card__block--hidemark")) {
        element.querySelectorAll(`.${MARK_CONTINUATION_CLASS}`).forEach(mark => mark.classList.remove(MARK_CONTINUATION_CLASS));
    }
    element.classList.remove(...FLASHCARD_HIDE_CLASSES);
};

export const hideFlashcardAnswer = (element: Element, config: FlashcardCreationConfig) => {
    showFlashcardAnswer(element);
    if (config.mark) {
        element.querySelectorAll(MARK_SELECTOR).forEach(mark => {
            if (mark.previousSibling === mark.previousElementSibling && mark.previousElementSibling?.matches(MARK_SELECTOR)) {
                mark.classList.add(MARK_CONTINUATION_CLASS);
            }
        });
    }
    FLASHCARD_ANSWERS.forEach(([key, className]) => {
        if (config[key]) {
            element.classList.add(className);
        }
    });
};
