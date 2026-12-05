import {showMessage} from "../dialog/message";
import {Constants} from "../constants";
import type {App} from "../index";
import {fetchPost} from "../util/fetch";
import {genUUID} from "../util/genID";
import {toggleMenu} from "../menus/menuToggle";
import {transaction} from "../protyle/wysiwyg/transaction";
import {renderFlashcardV2Badge} from "./flashcardV2Badge";
import {
    openFlashcardV2AdvancedSource,
    openFlashcardV2BasicSource,
    openFlashcardV2DocumentTree,
    openFlashcardV2ScopeSettings,
} from "./flashcardV2";

export const flashcardDocumentTreeMenuItems = (app: App, id: string, onOpen?: () => void): IMenu[] => [
    ...([
        ["review", "flashcardReviewDocumentTree"],
        ["manage", "flashcardManageDocumentTree"],
        ["statistics", "flashcardStatisticsDocumentTree"],
    ] as const).map(([mode, key]) => ({
        id: key,
        label: window.siyuan.languages[mode === "review" ? "flashcardCustomReview" : key],
        accelerator: mode === "review" ? window.siyuan.config.keymap.editor.general.flashcardReviewDocumentTree?.custom : undefined,
        iconHTML: "",
        click: () => {
            openFlashcardV2DocumentTree(app, id, mode);
            onOpen?.();
        },
    })),
    {
        id: "flashcardScopeSettings",
        label: window.siyuan.languages.flashcardDocumentSettings,
        iconHTML: "",
        click: () => {
            openFlashcardV2ScopeSettings("document", id);
            onOpen?.();
        },
    },
];

const createBlockFlashcards = (blockIDs: string[]) => {
    if (blockIDs.length === 0) {
        return;
    }
    fetchPost("/api/flashcard/getMigrationStatus", {}, (statusResponse) => {
        if (statusResponse.data.state === "Legacy") {
            transaction(undefined, [{
                action: "addFlashcards",
                deckID: Constants.QUICK_DECK_ID,
                blockIDs,
            }]);
            return;
        }
        fetchPost("/api/flashcard/createQuickSources", {
            operationID: genUUID(),
            blockIDs,
            createdAt: Date.now(),
            toggle: true,
        }, (response) => {
            if (response.data.markedBlockIDs) {
                const marked = new Set(response.data.markedBlockIDs);
                for (const id of blockIDs) {
                    const block = `[data-node-id="${CSS.escape(id)}"]`;
                    document.querySelectorAll(`.protyle-title${block}, .protyle-wysiwyg ${block}`).forEach(element => {
                        if (marked.has(id)) {
                            element.setAttribute(Constants.DATA_FLASHCARD_SOURCE, "true");
                        } else if (element.hasAttribute(Constants.CUSTOM_RIFF_DECKS)) {
                            element.setAttribute(Constants.DATA_FLASHCARD_SOURCE, "false");
                        } else {
                            element.removeAttribute(Constants.DATA_FLASHCARD_SOURCE);
                        }
                        renderFlashcardV2Badge(element);
                    });
                }
            }
            if (response.data.action === "removed") {
                showMessage(window.siyuan.languages.quickMakeCardCanceled);
            } else if (response.data.cardIDs.length === 0) {
                showMessage(window.siyuan.languages.quickMakeCardEmpty);
            }
        });
    });
};

const flashcardCreationMenuItems = (blockIDs: string[]): IMenu[] => {
    const lang = window.siyuan.languages;
    return [{
        id: "quickMakeCard",
        icon: "iconRiffCard",
        label: lang.flashcardBlockCard,
        ignore: blockIDs.length === 0,
        click: () => createBlockFlashcards(blockIDs),
    }, {
        id: "basic",
        icon: "iconBoth",
        label: lang.flashcardQA,
        ignore: blockIDs.length < 2,
        click: () => openFlashcardV2BasicSource(blockIDs),
    }, {
        id: "advanced",
        icon: "iconSettings",
        label: lang.configGroupAdvanced,
        ignore: blockIDs.length === 0,
        click: () => openFlashcardV2AdvancedSource(blockIDs),
    }];
};

export const flashcardCreationMenu = (blockIDs: string[]): IMenu => ({
    id: "addToDeck",
    icon: "iconRiffCard",
    label: window.siyuan.languages.configGroupCardCreation,
    submenu: flashcardCreationMenuItems(blockIDs),
    ignore: blockIDs.length === 0,
});

export const openFlashcardCreationMenu = (blockIDs: string[], rect?: DOMRect) => {
    if (blockIDs.length === 0) {
        return;
    }
    toggleMenu({
        toggle: false,
        build: (menu, session) => {
            flashcardCreationMenuItems(blockIDs).forEach((item, index) => {
                const element = menu.addItem(item);
                if (index === 0) {
                    element?.classList.add("b3-menu__item--current");
                }
            });
            session.show(() => menu.popup({x: rect?.left ?? 0, y: rect?.bottom ?? 0}, session.isCurrent));
        },
    });
};
