import type {App} from "../index";
import type {Tab} from "../layout/Tab";
import {Custom} from "../layout/dock/Custom";
import type {IFlashcardManagementTabData} from "./flashcardV2";

export const newFlashcardManagementModel = (app: App, tab: Tab, data: IFlashcardManagementTabData) => {
    const controller = new AbortController();
    // 筛选和滚动快照仅用于从弹窗转入页签。
    const savedData = data?.pendingEdits ? {...data, pendingEdits: true} : data;
    return new Custom({
        app,
        tab,
        data: savedData,
        type: "siyuan-card-management",
        init() {
            const host = this.element as HTMLElement;
            host.classList.add("fn__flex-column");
            host.textContent = window.siyuan.languages.loading;
            void import("./flashcardV2").then(({bindFlashcardReviewManagementTab, mountFlashcardManagement}) => {
                if (controller.signal.aborted) { return; }
                const mount = {element: host, signal: controller.signal, close: () => this.tab.parent.removeTab(this.tab.id),
                    setTitle: (title: string) => this.tab.updateTitle(title)};
                if (data?.reviewSessionID) {
                    bindFlashcardReviewManagementTab(data.reviewSessionID, mount);
                    return;
                }
                mountFlashcardManagement((data?.filterKey || data?.pendingEdits || data?.cleanup) && data.name ? data : {
                    filterKey: "global", reviewSetID: "", name: window.siyuan.languages.flashcardManageCards, scope: {},
                }, mount);
            }).catch(error => {
                if (!controller.signal.aborted) {
                    host.textContent = window.siyuan.languages.flashcardLoadFailed;
                    console.error(error);
                }
            });
        },
        destroy() {
            controller.abort();
        },
    });
};
