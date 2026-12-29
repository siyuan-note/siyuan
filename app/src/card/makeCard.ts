import {withFlashcardLoading} from "./flashcardLoading";
import {showMessage} from "../dialog/message";
import {Constants} from "../constants";
import type {App} from "../index";
import {fetchPost} from "../util/fetch";
import {genUUID} from "../util/genID";
import {toggleMenu} from "../menus/menuToggle";
import {transaction} from "../protyle/wysiwyg/transaction";
import {markFlashcardV2SourceBlock} from "./flashcardV2Badge";
import {
    confirmFlashcardV2RemovalByBlocks,
    openFlashcardV2AdvancedSource,
    openFlashcardV2BasicSource,
    openFlashcardV2BlockScope,
    openFlashcardV2ManagementByBlocks,
    openFlashcardV2DocumentTree,
    openFlashcardV2ScopeSettings,
} from "./flashcardV2";

export const flashcardDocumentTreeMenuItems = (app: App, id: string, onOpen?: () => void): IMenu[] => [
    ...([
        ["review", "flashcardReviewDocumentTree"],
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
    void withFlashcardLoading(fetchPost("/api/flashcard/getMigrationStatus", {}, (statusResponse) => {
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
                blockIDs.forEach(id => markFlashcardV2SourceBlock(id, marked.has(id)));
            }
            if (response.data.action === "removed") {
                showMessage(window.siyuan.languages.quickMakeCardCanceled);
            } else if (response.data.cardIDs.length === 0) {
                showMessage(window.siyuan.languages.quickMakeCardEmpty);
            }
        });
    }));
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

export const flashcardBlockMenu = (blockIDs: string[], block?: {app: App, type: string}): IMenu => {
    const lang = window.siyuan.languages;
    const actions: IMenu[] = block ? [{
        id: "flashcardReviewSubtree",
        icon: "iconPlayOutline",
        label: lang.flashcardReviewCards,
        click: () => openFlashcardV2BlockScope(block.app, blockIDs[0], block.type, "review"),
    }, {
        id: "flashcardManageSubtree",
        icon: "iconList",
        label: lang.flashcardManageCards,
        click: () => openFlashcardV2BlockScope(block.app, blockIDs[0], block.type, "manage"),
    }] : [{
        id: "flashcardManageSelectedBlocks",
        icon: "iconList",
        label: lang.flashcardManageSelectedBlocks,
        click: () => openFlashcardV2ManagementByBlocks(blockIDs, lang.flashcardManageSelectedBlocks),
    }];
    return {
        id: "riffCard",
        icon: "iconRiffCard",
        label: lang.riffCard,
        type: "submenu",
        ignore: blockIDs.length === 0,
        submenu: [
            ...flashcardCreationMenuItems(blockIDs),
            {id: "separator_manage", type: "separator"},
            ...actions,
            {id: "separator_remove", type: "separator"},
            {
                id: "removeCard",
                icon: "iconTrashcan",
                label: lang.removeCard,
                click: () => confirmFlashcardV2RemovalByBlocks(blockIDs),
            },
        ],
    };
};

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
