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

const FLASHCARD_ANSWERS: Array<[keyof FlashcardCreationConfig, string, string]> = [
    ["mark", "card__block--hidemark", "span[data-type~=\"mark\"]"],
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

export const hasFlashcardAnswer = (wysiwygElement: Element, config: FlashcardCreationConfig) => {
    return FLASHCARD_ANSWERS.some(([key, , selector]) => {
        return config[key] && Boolean(wysiwygElement.querySelector(selector));
    });
};

export const removeHiddenFlashcardAnswers = (copy: Element, surface: Element) => {
    FLASHCARD_ANSWERS.forEach(([, className, selector]) => {
        if (surface.classList.contains(className)) {
            copy.querySelectorAll(selector).forEach(answer => answer.remove());
        }
    });
};

export const shouldShowFlashcardRatingsImmediately = (hasProgressiveReveal: boolean, hasInternalAnswer: boolean,
    hasRenderedAnswer: boolean) => !hasProgressiveReveal && !hasInternalAnswer && !hasRenderedAnswer;

export const showFlashcardAnswer = (element: Element) => {
    element.classList.remove(...FLASHCARD_HIDE_CLASSES);
};

export const hideFlashcardAnswer = (element: Element, config: FlashcardCreationConfig) => {
    showFlashcardAnswer(element);
    FLASHCARD_ANSWERS.forEach(([key, className]) => {
        if (config[key]) {
            element.classList.add(className);
        }
    });
};
