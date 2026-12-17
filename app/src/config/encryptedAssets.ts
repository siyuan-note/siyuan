import {confirmDialog} from "../dialog/confirmDialog";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {showMessage} from "../dialog/message";
import {forgetNotebookHistoryDialog, trackNotebookHistoryDialog} from "../history/notebookDialogs";
import {writeText} from "../protyle/util/compatibility";
import {escapeHtml} from "../util/escape";
import {fetchSyncPost} from "../util/fetch";
import {isMobile} from "../util/functions";
import {getNotebookName} from "../util/pathName";
import {AssetPreview} from "./assetPreview";
import {runSettingsMaintenance} from "./setting/maintenance";
import type {AssetUnusedItem} from "../types/api";

export const canCleanEncryptedNotebookAssets = (notebook: string) => !window.siyuan.config.readonly &&
    window.siyuan.notebooks.some(item => item.id === notebook && item.encrypted && !item.closed);

export const openEncryptedAssetsCleanup = (notebook: string) => {
    if (!canCleanEncryptedNotebookAssets(notebook)) {
        return;
    }
    const lang = window.siyuan.languages;
    const mobile = isMobile();
    let busy = false;
    let disposed = false;
    let items: AssetUnusedItem[] = [];
    const dialog = new AdaptiveDialog({
        titleIcon: "iconClear",
        title: `${escapeHtml(getNotebookName(notebook))} - ${lang.cleanUnusedAssets}`,
        width: "720px",
        height: "72vh",
        mobileSheet: {initiallyExpanded: true},
        content: `<div class="b3-dialog__content config-assets config-assets__cleanup${mobile ? " b3-list--mobile" : ""}">
    <div class="fn__flex">
        <button type="button" class="b3-button b3-button--outline" data-type="delete-all" disabled>
            <svg class="svg"><use xlink:href="#iconTrashcan"></use></svg>${lang.deleteAll}
        </button>
    </div>
    <div class="fn__hr"></div>
    <ul class="b3-list b3-list--background config-assets__list" data-type="list"></ul>
    <div class="config-assets__preview fn__none" data-type="preview"></div>
</div>`,
        destroyCallback: () => {
            disposed = true;
            items = [];
            list.replaceChildren();
            preview.clear();
            forgetNotebookHistoryDialog(dialog);
        },
    });
    trackNotebookHistoryDialog(dialog, [notebook]);
    const list = dialog.element.querySelector<HTMLElement>('[data-type="list"]');
    const removeAll = dialog.element.querySelector<HTMLButtonElement>('[data-type="delete-all"]');
    const previewElement = dialog.element.querySelector<HTMLElement>('[data-type="preview"]');
    const preview = new AssetPreview(previewElement);
    const active = () => !disposed && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
    const update = () => {
        removeAll.disabled = busy || items.length === 0;
        list.inert = busy;
    };
    const clearPreview = () => {
        preview.clear();
        previewElement.classList.add("fn__none");
    };
    const renderStatus = (message: string) => {
        list.innerHTML = `<li class="b3-list--empty">${escapeHtml(message)}</li>`;
    };
    const scan = async () => {
        if (busy || !active()) {
            return;
        }
        busy = true;
        items = [];
        clearPreview();
        renderStatus(lang.loading);
        update();
        try {
            const response = await fetchSyncPost("/api/asset/getUnusedEncryptedBoxAssets", {notebook});
            if (!active()) {
                return;
            }
            if (response.code !== 0) {
                renderStatus(response.msg);
                return;
            }
            items = response.data;
            if (!items.length) {
                renderStatus(lang.emptyContent);
                return;
            }
            list.innerHTML = items.map((item, index) => `<li class="b3-list-item${mobile ? "" : " b3-list-item--hide-action"}" data-index="${index}">
    <button type="button" class="b3-list-item__text" aria-pressed="false">${escapeHtml(item.name)}</button>
    <button type="button" class="ariaLabel b3-list-item__action" data-type="copy" aria-label="${lang.copy}">
        <svg><use xlink:href="#iconCopy"></use></svg>
    </button>
    <button type="button" class="ariaLabel b3-list-item__action" data-type="delete" aria-label="${lang.delete}">
        <svg><use xlink:href="#iconTrashcan"></use></svg>
    </button>
</li>`).join("");
        } catch (error) {
            if (active()) {
                renderStatus(String(error));
            }
        } finally {
            busy = false;
            if (active()) {
                update();
            }
        }
    };
    const confirmRemoval = (item?: AssetUnusedItem) => {
        const scanned = items;
        const paths = item ? [item.item] : scanned.map(asset => asset.item);
        const confirmation = confirmDialog({
            title: lang.deleteOpConfirm,
            text: item ? `${lang.delete} <b>${escapeHtml(item.name)}</b>` : lang.clearAll,
            isDelete: true,
            cancel: forgetNotebookHistoryDialog,
            confirm: confirmation => {
                forgetNotebookHistoryDialog(confirmation);
                if (!active() || busy || items !== scanned || !canCleanEncryptedNotebookAssets(notebook)) {
                    return;
                }
                busy = true;
                update();
                void runSettingsMaintenance(async () => {
                    const response = await fetchSyncPost("/api/asset/removeUnusedEncryptedBoxAssets", {notebook, paths});
                    if (response.code === 0 && active()) {
                        showMessage(lang.deleted);
                    }
                }).finally(async () => {
                    busy = false;
                    if (active()) {
                        await scan();
                    }
                });
            },
        });
        trackNotebookHistoryDialog(confirmation, [notebook]);
    };
    removeAll.addEventListener("click", () => {
        if (active() && !busy && items.length) {
            confirmRemoval();
        }
    });
    list.addEventListener("click", event => {
        if (!active() || busy) {
            return;
        }
        const target = event.target as Element;
        const row = target.closest<HTMLElement>("[data-index]");
        if (!row) {
            return;
        }
        const item = items[Number(row.dataset.index)];
        const action = target.closest<HTMLButtonElement>("button")?.dataset.type;
        if (action === "copy") {
            writeText(item.path);
            showMessage(lang.copied);
        } else if (action === "delete") {
            confirmRemoval(item);
        } else {
            const selected = list.querySelector(".b3-list-item--focus");
            selected?.classList.remove("b3-list-item--focus");
            selected?.querySelector(".b3-list-item__text")?.setAttribute("aria-pressed", "false");
            if (selected === row) {
                clearPreview();
            } else {
                row.classList.add("b3-list-item--focus");
                row.querySelector(".b3-list-item__text").setAttribute("aria-pressed", "true");
                previewElement.classList.remove("fn__none");
                // 加密资源的预览地址已包含 box，不能再附加 dataPath。
                preview.show(item.path);
            }
        }
    });
    void runSettingsMaintenance(scan);
};
