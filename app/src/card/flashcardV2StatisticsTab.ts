import type {App} from "../index";
import type {Tab} from "../layout/Tab";
import {Custom} from "../layout/dock/Custom";
import type {IFlashcardStatisticsTabData} from "./flashcardV2Statistics";

export const newFlashcardStatisticsModel = (app: App, tab: Tab, data: IFlashcardStatisticsTabData) => {
    const controller = new AbortController();
    return new Custom({
        app,
        tab,
        data,
        type: "siyuan-card-statistics",
        init() {
            const element = this.element as HTMLElement;
            element.classList.add("fn__flex-column");
            element.textContent = window.siyuan.languages.loading;
            void import("./flashcardV2").then(({mountFlashcardStatistics}) => {
                if (!controller.signal.aborted) {
                    mountFlashcardStatistics(data ?? {reviewSetID: ""}, {element, signal: controller.signal});
                }
            }).catch(error => {
                if (!controller.signal.aborted) {
                    element.textContent = window.siyuan.languages.flashcardLoadFailed;
                    console.error(error);
                }
            });
        },
        destroy() {
            controller.abort();
        },
    });
};
