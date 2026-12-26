import type {App} from "../index";
import {openAllFlashcards, openCard} from "./openCard";
import {
    openFlashcardV2AnkiPreview,
    openFlashcardV2Management,
    openFlashcardV2Presets,
    openFlashcardV2ReviewPicker,
    openFlashcardV2ReviewSets,
    openFlashcardV2TagManager,
    resumePreviousFlashcardReview,
    openFlashcardV2Statistics,
} from "./flashcardV2";

import {availableFlashcardV2ReviewResume} from "./flashcardV2Resume";

export const flashcardMenuActions: {id: string; label: string; icon: string; run: (app: App) => void;
    keymap?: string; mobileOnly?: boolean; hidden?: () => boolean}[] = [
    {id: "spaceRepetition", label: "flashcardReviewPreferredDeck", icon: "iconPlayOutline", keymap: "riffCard", run: app => openCard(app)},
    {id: "flashcardReviewAll", label: "flashcardReviewAll", icon: "iconRiffCard", keymap: "flashcardReviewAll",
        run: app => openAllFlashcards(app)},
    {id: "resumeReview", label: "flashcardResumePreviousReview", icon: "iconPlayOutline", keymap: "flashcardResumePreviousReview",
        run: app => resumePreviousFlashcardReview(app), hidden: () => !availableFlashcardV2ReviewResume()},
    {id: "chooseDeck", label: "flashcardChooseDeck", icon: "iconDeck", run: app => openFlashcardV2ReviewPicker(app), mobileOnly: true},
    {id: "manage", label: "flashcardManageCards", icon: "iconList", keymap: "flashcardManageCards",
        run: () => openFlashcardV2Management()},
    {id: "reviewSets", label: "flashcardManageDecks", icon: "iconDeck", run: app => openFlashcardV2ReviewSets(app)},
    {id: "manageTags", label: "flashcardManageTags", icon: "iconTag", run: () => openFlashcardV2TagManager()},
    {id: "presets", label: "flashcardPreset", icon: "iconSettings", run: () => openFlashcardV2Presets()},
    {id: "statistics", label: "flashcardStatistics", icon: "iconChartColumnIncreasing", run: () => openFlashcardV2Statistics()},
    {id: "anki", label: "flashcardImportAnki", icon: "iconUpload", run: () => openFlashcardV2AnkiPreview()},
];
