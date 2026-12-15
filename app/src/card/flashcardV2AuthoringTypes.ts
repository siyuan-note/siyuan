export const FLASHCARD_SLASH_TYPES = [
    {id: "flashcardQA", mode: "qa", label: "flashcardQA"},
    {id: "flashcardMultiLine", mode: "multiLineSteps", label: "flashcardMultiLine"},
    {id: "flashcardTypedAnswer", mode: "typedAnswer", label: "flashcardTypedAnswer"},
    {id: "flashcardChoiceSingle", mode: "choiceSingle", label: "flashcardChoiceSingle"},
    {id: "flashcardChoiceMultiple", mode: "choiceMultiple", label: "flashcardChoiceMultiple"},
    {id: "flashcardImageOcclusion", mode: "imageOcclusion", label: "flashcardImageOcclusion"},
] as const;

export type TFlashcardAuthoringMode = Exclude<typeof FLASHCARD_SLASH_TYPES[number]["mode"], "imageOcclusion"> | "cloze";

export interface IFlashcardV2ClozeDraft {
    blockID: string;
    occlusionID: string;
    dom: string;
    save: (dom: string) => Promise<boolean>;
    isCurrent: () => boolean;
    canRestore: () => boolean;
    restore: () => Promise<boolean>;
}

export interface IFlashcardV2SlashDraft {
    isCurrent: () => boolean;
    cancelled: () => void;
    failed: () => void;
    restore: () => Promise<void>;
    bindPoints?: (message: HTMLElement, save: (ids: string[]) => Promise<void>, close: () => void) => () => Promise<void>;
}
