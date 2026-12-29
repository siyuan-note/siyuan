import type {SettingTabBuilder} from "../setting/builder";
import {isBrowser, isMobile} from "../../util/functions";
import {openFlashcardV2Presets} from "../../card/flashcardV2";
import {resolveFlashcardOpenMode} from "../../card/flashcardOpenMode";

/** 闪卡 Tab：各组注册实现（由 setting/tabs.ts 调用） */
const registerFlashcardCreationGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("creation", window.siyuan.languages.configGroupCardCreation);

    group.switch("flashcard.mark", {
        title: window.siyuan.languages.flashcardMark,
        desc: window.siyuan.languages.flashcardMarkTip,
    });
    group.switch("flashcard.list", {
        title: window.siyuan.languages.flashcardList,
        desc: window.siyuan.languages.flashcardListTip,
    });
    group.switch("flashcard.blockquote", {
        title: window.siyuan.languages.flashcardBlockquote,
        desc: window.siyuan.languages.flashcardBlockquoteTip,
    });
    group.switch("flashcard.callout", {
        title: window.siyuan.languages.flashcardCallout,
        desc: window.siyuan.languages.flashcardCalloutTip,
    });
    group.switch("flashcard.heading", {
        title: window.siyuan.languages.flashcardHeading,
        desc: window.siyuan.languages.flashcardHeadingTip,
    });
    group.switch("flashcard.superBlock", {
        title: window.siyuan.languages.flashcardSuperBlock,
        desc: window.siyuan.languages.flashcardSuperBlockTip,
    });
};

const registerFlashcardReviewGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("review", window.siyuan.languages.configGroupReview);

    if (!isMobile()) {
        group.select("flashcard.openMode", {
            title: window.siyuan.languages.flashcardOpenMode,
            readConfig: () => resolveFlashcardOpenMode(window.siyuan.config.flashcard.openMode, false, isBrowser()),
            options: [
                {value: 0, label: window.siyuan.languages.flashcardOpenDialog},
                {value: 1, label: window.siyuan.languages.openInNewTab},
                {value: 2, label: window.siyuan.languages.insertRight},
                ...(!isBrowser() ? [{value: 3, label: window.siyuan.languages.openByNewWindow}] : []),
            ],
        });
    }

    group.select("flashcard.ratingButtonSize", {
        title: window.siyuan.languages.flashcardRatingButtonSize,
        options: [
            {value: 0, label: window.siyuan.languages.large},
            {value: 1, label: window.siyuan.languages.medium},
            {value: 2, label: window.siyuan.languages.compact},
        ],
    });

    if (typeof window.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined") {
        group.switch("flashcard.autoRead", {
            title: window.siyuan.languages.flashcardAutoRead,
        });
        group.select("flashcard.speechRate", {
            title: window.siyuan.languages.flashcardSpeechRate,
            options: [
                {value: 0, label: window.siyuan.languages.default},
                ...[50, 75, 100, 125, 150, 175, 200].map(value => ({
                    value, label: (value / 100).toLocaleString(window.siyuan.config.appearance.lang) + "×",
                })),
            ],
        });
    }

    group.button({
        id: "openFlashcardSchedulingPresets",
        title: window.siyuan.languages.flashcardPreset,
        label: window.siyuan.languages.openBy,
        icon: "iconSettings",
        afterMount: (root) => {
            const button = root.querySelector<HTMLButtonElement>("#openFlashcardSchedulingPresets");
            if (!button) { return; }
            button.disabled = window.siyuan.config.readonly;
            button.addEventListener("click", () => openFlashcardV2Presets(button));
        },
    });
    group.number("flashcard.newCardLimit", {
        title: window.siyuan.languages.flashcardDefaultSessionNewLimit,
        desc: window.siyuan.languages.flashcardDefaultSessionLimitTip,
        min: 0,
    });
    group.number("flashcard.reviewCardLimit", {
        title: window.siyuan.languages.flashcardDefaultSessionReviewLimit,
        desc: window.siyuan.languages.flashcardDefaultSessionLimitTip,
        min: 0,
    });
};

const registerAnkiConnectGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("ankiConnect", window.siyuan.languages.ankiConnect);
    group.switch("flashcard.ankiConnectEnabled", {
        title: window.siyuan.languages.ankiConnect,
        desc: window.siyuan.languages.ankiConnectTip.replace("${url}", `${window.location.origin}/api/flashcard/ankiConnect`),
    });
    group.switch("flashcard.ankiConnectLocalWithoutKey", {
        title: window.siyuan.languages.ankiConnectLocalWithoutKey,
        desc: window.siyuan.languages.ankiConnectLocalWithoutKeyTip,
    });
    group.select("flashcard.ankiConnectNotebook", {
        title: window.siyuan.languages.targetNotebook,
        desc: window.siyuan.languages.ankiConnectNotebookTip,
        options: [
            {value: "", label: window.siyuan.languages.ankiConnectNotebookUnset},
            ...(window.siyuan.notebooks || []).filter((notebook) => !notebook.closed && !notebook.encrypted)
                .map((notebook) => ({value: notebook.id, label: notebook.name})),
        ],
    });
};

export const registerFlashcardTab = (tab: SettingTabBuilder) => {
    registerFlashcardCreationGroup(tab);
    registerFlashcardReviewGroup(tab);
    if (!isMobile()) {
        tab.group("management", window.siyuan.languages.flashcardManageCards).select("flashcard.managementOpenMode", {
            title: window.siyuan.languages.flashcardOpenMode,
            options: [
                {value: 0, label: window.siyuan.languages.flashcardOpenDialog},
                {value: 1, label: window.siyuan.languages.openInNewTab},
            ],
        });
    }
    registerAnkiConnectGroup(tab);
};
