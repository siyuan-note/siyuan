import {renderDialogTitle} from "../dialog";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {confirmDialog} from "../dialog/confirmDialog";
import {openInputDialog} from "../dialog/inputDialog";
import {config as configApi} from "../config/util/configApi";
import {isPaidUser, needSubscribe} from "../util/needSubscribe";
import {showMessage} from "../dialog/message";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {isMobile} from "../util/functions";
import {processSync} from "../dialog/processSystem";
import {cancelManualSync, openSyncCheckoutProgress, withManualSyncProgress} from "./checkoutProgress";
import {getProgressContentHTML, updateProgressContent} from "../dialog/progress";
import type {PerformSyncRequestInput, SyncCheckoutState, SyncSourceState} from "../types/api";
/// #if !MOBILE
import {openSetting} from "../config";
/// #endif
import type {App} from "../index";
import {Constants} from "../constants";
import {getCloudURL} from "../config/util/about";
import {sanitizeKernelHTML} from "../util/hostCapabilities";
import {escapeHtml} from "../util/escape";

const pendingCloudLists = new WeakSet<Element>();
const cloudListRequests = new WeakMap<Element, object>();
const cloudListReady = new WeakMap<Element, boolean>();

const runCloudListAction = async (element: Element, action: () => Promise<boolean>, cb?: (ready: boolean) => void) => {
    if (pendingCloudLists.has(element)) return false;
    pendingCloudLists.add(element);
    const inert = element.hasAttribute("inert");
    element.setAttribute("inert", "");
    element.setAttribute("aria-busy", "true");
    try {
        cb?.(false);
        return await action();
    } catch (error) {
        showMessage(error?.message || window.siyuan.languages.loadingError);
        return false;
    } finally {
        pendingCloudLists.delete(element);
        if (!inert) element.removeAttribute("inert");
        element.removeAttribute("aria-busy");
        cb?.(cloudListReady.get(element) === true);
    }
};

const openSyncSetting = (app?: App) => {
    if (!app) {
        return;
    }
    /// #if MOBILE
    void import("../mobile/menu").then(({openMobileSetting}) => openMobileSetting(app, "sync"));
    /// #else
    openSetting(app, "sync");
    /// #endif
};

export const addCloudName = (cloudListElement: Element, cb?: (ready: boolean) => void) => {
    const dialog = openInputDialog({
        awaitConfirm: true,
        showConfirmSpinner: true,
        titleIcon: "iconFolder",
        title: window.siyuan.languages.cloudSyncDir,
        value: "main",
        description: window.siyuan.languages.reposTip,
        onConfirm: value => runCloudListAction(cloudListElement, async () => {
            const response = await fetchSyncPost("/api/sync/createCloudSyncDir", {name: value});
            if (response.code !== 0) return false;
            if (cloudListElement.isConnected) renderSyncCloudList(cloudListElement, true, cb);
            return true;
        }, cb),
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_SYNCADDCLOUDDIR);
};

export const bindSyncCloudListEvent = (cloudListElement: Element, cb?: (ready: boolean) => void) => {
    cloudListElement.addEventListener("click", (event) => {
        if (window.siyuan.config.sync.provider === 2) {
            return;
        }
        let target = event.target as HTMLElement;
        while (target && !target.isEqualNode(cloudListElement)) {
            const type = target.getAttribute("data-type");
            if (type) {
                switch (type) {
                    case "addCloud":
                        addCloudName(cloudListElement, cb);
                        break;
                    case "retryCloud":
                        renderSyncCloudList(cloudListElement, true, cb);
                        break;
                    case "removeCloud":
                        confirmDialog({
                            title: window.siyuan.languages.deleteOpConfirm,
                            text: `${window.siyuan.languages.confirmDeleteCloudDir} <i>${target.parentElement.getAttribute("data-name")}</i>`,
                            confirm: () => runCloudListAction(cloudListElement, async () => {
                                const response = await fetchSyncPost("/api/sync/removeCloudSyncDir", {name: target.parentElement.getAttribute("data-name")});
                                if (response.code !== 0) return false;
                                window.siyuan.config.sync.cloudName = response.data;
                                if (cloudListElement.isConnected) renderSyncCloudList(cloudListElement, true, cb);
                                return true;
                            }, cb),
                            isDelete: true,
                        });
                        break;
                    case "selectCloud":
                        void runCloudListAction(cloudListElement, async () => {
                            await configApi.set("sync.cloudName", target.getAttribute("data-name"), () => {
                                if (cloudListElement.isConnected) renderSyncCloudList(cloudListElement, true, cb);
                            });
                            return true;
                        }, cb);
                        break;
                }
                event.preventDefault();
                event.stopPropagation();
                break;
            }
            target = target.parentElement;
        }
    });
};

export const renderSyncCloudList = (cloudListElement: Element, reload = false, cb?: (ready: boolean) => void) => {
    const provider = window.siyuan.config.sync.provider;
    const updateReady = (ready: boolean) => {
        cloudListReady.set(cloudListElement, ready);
        cb?.(ready);
    };
    const request = {};
    cloudListRequests.set(cloudListElement, request);
    const isCurrent = () => cloudListElement.isConnected && provider === window.siyuan.config.sync.provider &&
        cloudListRequests.get(cloudListElement) === request;
    const failed = (message: string, configure = false) => {
        if (!isCurrent()) return;
        cloudListElement.innerHTML = `<ul><li class="b3-list--empty ft__error">${sanitizeKernelHTML(message || window.siyuan.languages.loadingError)}</li>${configure ? `<li class="b3-list--empty">${window.siyuan.languages.cloudConfigTip}</li>` : ""}</ul>
<button class="b3-button b3-button--outline" data-type="retryCloud">${window.siyuan.languages.retry}</button>`;
        updateReady(false);
    };
    if (provider === 2) {
        // S3 使用配置的存储桶，不依赖列出所有存储桶的权限；实际访问错误由同步请求报告。
        const s3 = window.siyuan.config.sync.s3;
        const ready = !!s3 && [s3.endpoint, s3.accessKey, s3.secretKey, s3.bucket, s3.region]
            .every(value => !!value?.trim());
        // S3 不使用云端同步目录，仅为与其他提供商保持一致的列表样式而显示唯一的固定项
        cloudListElement.innerHTML = ready ? `<div class="fn__hr"></div><ul class="b3-list b3-list--background" style="overflow: auto;">
    <li class="b3-list-item b3-list-item--narrow b3-list-item--hide-action">
        <input type="radio" name="cloudName" checked/><span class="fn__space"></span><span>${escapeHtml(s3.bucket)}</span>
    </li>
</ul>` : `<ul><li class="b3-list--empty">${window.siyuan.languages.cloudConfigTip}</li></ul>`;
        updateReady(ready);
        return;
    }
    if (!reload && cloudListElement.querySelector("ul")) {
        return;
    }
    const canManage = provider === 0 || provider === 4;
    updateReady(false);
    cloudListElement.innerHTML = '<div class="fn__flex" style="height:100%;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div>';
    void fetchSyncPost("/api/sync/listCloudSyncDir", {}, undefined, false).then(response => {
        if (!isCurrent()) return;
        if (response.code !== 0) {
            failed(response.msg, response.code === 1);
            return;
        }
        let ready = false;
        const syncListParts: string[] = ["<div class=\"fn__hr\"></div><ul class=\"b3-list b3-list--background\" style=\"overflow: auto;\">"];
        if (response.data.syncDirs.length === 0) {
            syncListParts.push(`<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`);
        }
        response.data.syncDirs.forEach((item: { hSize: string, cloudName: string, updated: string }) => {
            const checked = item.cloudName === response.data.checkedSyncDir;
            ready = ready || checked;
            const rowAttributes = ` data-type="selectCloud" data-name="${item.cloudName}"`;
            const radioHTML = `<input type="radio" name="cloudName"${checked ? " checked" : ""}/><span class="fn__space"></span>`;
            /// #if MOBILE
            syncListParts.push(`<li${rowAttributes} class="b3-list-item b3-list-item--two">
<div class="b3-list-item__first" data-name="${item.cloudName}">
    ${radioHTML}
    <span>${item.cloudName}</span>
    <span class="fn__flex-1 fn__space"></span>
    ${canManage ? `<span data-type="removeCloud" class="b3-list-item__action">
        <svg><use xlink:href="#iconTrashcan"></use></svg>
    </span>` : ""}
</div>
<div class="b3-list-item__meta fn__flex">
    <span class="fn__space"></span>
    <span class="fn__space"></span>
    <span class="fn__space"></span>
    <span>${item.hSize}</span>
    <span class="fn__space"></span>
    <span>${item.updated}</span>
</div>
</li>`);
            /// #else
            syncListParts.push(`<li${rowAttributes} class="b3-list-item b3-list-item--narrow b3-list-item--hide-action">
${radioHTML}
<span>${item.cloudName}</span>
<span class="fn__space"></span>
<span class="ft__on-surface">${item.hSize}</span>
<span class="b3-list-item__meta">${item.updated}</span>
<span class="fn__flex-1 fn__space"></span>
${canManage ? `<span data-type="removeCloud" class="b3-tooltips b3-tooltips__w b3-list-item__action" aria-label="${window.siyuan.languages.delete}">
<svg><use xlink:href="#iconTrashcan"></use></svg>
</span>` : ""}</li>`);
            /// #endif
        });
        syncListParts.push("</ul>");
        if (canManage) {
            syncListParts.push(`<div class="fn__hr"></div>
<div class="fn__flex">
<button class="b3-button b3-button--outline" data-type="addCloud"><svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.addAttr}</button>
<div class="fn__flex-1"></div>
</div>`);
        }
        cloudListElement.innerHTML = syncListParts.join("");
        updateReady(ready);
    }).catch(error => failed(error?.message));
};

/** S3 直接展示配置的存储桶，其他提供者通过“配置”按钮展开目录列表 */
export const refreshSyncCloudDirBlock = (root: Element) => {
    const blockElement = root.querySelector("#syncCloudDirBlock");
    const listElement = root.querySelector("#syncCloudList");
    if (!blockElement || !listElement) {
        return;
    }
    const isS3 = window.siyuan.config.sync.provider === 2;
    blockElement.querySelector('[data-action="config"]')?.classList.toggle("fn__none", isS3);
    listElement.innerHTML = "";
    listElement.classList.toggle("fn__none", !isS3);
    if (isS3) {
        renderSyncCloudList(listElement, true);
    }
};

export const syncGuide = (app?: App, openSettings = () => openSyncSetting(app)) => {
    if (openSyncCheckoutProgress()) return;
    if (window.siyuan.config.readonly) {
        return;
    }
    if (app && document.querySelector("#barSync")?.classList.contains("toolbar__item--active")) {
        return;
    }
    if (window.siyuan.config.sync.provider === 0 && needSubscribe()) {
        openSettings();
        showMessage(window.siyuan.languages._kernel[29].replaceAll("${accountServer}", getCloudURL("")));
        return;
    } else if (!isPaidUser()) {
        openSettings();
        showMessage(window.siyuan.languages._kernel[214].replaceAll("${accountServer}", getCloudURL("")));
        return;
    }
    if (!window.siyuan.config.sync.enabled && window.siyuan.config.sync.provider !== 0) {
        openSettings();
        return;
    }
    if (!window.siyuan.config.repo.key) {
        setKey(true);
        return;
    }
    if (!window.siyuan.config.sync.enabled) {
        setSync();
        return;
    }
    syncNow();
};

const syncNoticeHeaders = () => ({[Constants.SIYUAN_SYNC_NOTICE_HEADER]: "2"});

const requestSync = async (request: PerformSyncRequestInput) => {
    let code: number | undefined;
    await fetchPost("/api/sync/performSync", request, response => {
        code = response.code;
    }, syncNoticeHeaders());
    return code;
};

const requestSyncSourceState = (ready: (state: SyncSourceState) => void) =>
    fetchPost("/api/sync/getSyncSourceState", {}, response => ready(response.data), syncNoticeHeaders());

const syncNow = () => {
    if (window.siyuan.config.sync.mode === 3) {
        if (!document.querySelector(`[data-key="${Constants.DIALOG_SYNCCHOOSEDIRECTION}"]:not([data-dialog-closing])`)) {
            chooseSyncDirection();
        }
        return;
    }
    void requestSyncSourceState(state => {
        if (state.source && !state.cloudID) {
            void requestSync({upload: true, source: state.source,
                localID: state.localID, cloudID: ""}).then(result => {
                if (result === 2) chooseSyncDirection(state, true);
            });
            return;
        }
        if (!state.pending) {
            void requestSync({});
            return;
        }
        chooseSyncDirection(state);
    });
};

const chooseSyncDirection = (state?: SyncSourceState, refresh = false) => {
    const manual = !state;
    const hasPreview = () => state?.pending || manual && !!state?.source;
    const renderPreview = () => {
        if (!hasPreview()) return "";
        const values: Record<string, string | number> = {
            local: state.localFiles, cloud: state.cloudFiles, time: new Date(state.cloudCreated).toLocaleString(),
            device: state.cloudDevice, upload: state.uploadFiles, overwrite: state.overwriteFiles, remove: state.removeFiles,
        };
        const template = state.pending ? window.siyuan.languages.syncSourcePreview : window.siyuan.languages.syncManualPreview;
        return template.replace(/\$\{(\w+)\}/g, (_match: string, key: string) => escapeHtml(String(values[key])));
    };
    const labelClass = manual ? "sync-manual__row" : "b3-label";
    const optionClass = manual ? "sync-manual__row sync-manual__option" : "fn__flex b3-label";
    let previewReady = !!state;
    let busy = false;
    const manualDialog = new AdaptiveDialog({
        beforeClose: () => !busy,
        containerClassName: manual ? "sync-manual" : undefined,
        titleIcon: "iconCloud",
        title: manual ? window.siyuan.languages.sync : window.siyuan.languages.chooseSyncDirection,
        content: `<div class="b3-dialog__content" data-type="sync-direction">
    <div class="${labelClass}${hasPreview() ? "" : " fn__none"}" data-type="sync-source-preview">${renderPreview()}</div>
    <div class="${labelClass} ft__error fn__none" data-type="sync-source-notice" role="status" aria-live="polite"></div>
    <label class="${optionClass}">
        <input type="radio" name="upload" value="true">
        <span class="fn__space"></span>
        <div>
            ${window.siyuan.languages.uploadData2Cloud}
            <div class="b3-label__text">${window.siyuan.languages.uploadData2CloudTip}</div>
        </div>
    </label>
    <label class="${optionClass}">
        <input type="radio" name="upload" value="false"${state?.source && !state.cloudID ? " disabled" : ""}>
        <span class="fn__space"></span>
        <div>
            ${window.siyuan.languages.downloadDataFromCloud}
            <div class="b3-label__text">${window.siyuan.languages.downloadDataFromCloudTip}</div>
        </div>
    </label>
</div>
${manual ? `<div class="b3-dialog__content sync-manual__status fn__none" data-type="sync-progress">
    <div class="sync-manual__checking" role="status">
        <span class="b3-dialog__icon sync-manual__indicator" aria-hidden="true"><span class="b3-loading b3-loading--small"></span></span>
        <span>${window.siyuan.languages.syncCheckingData}</span>
    </div>
    <div class="sync-manual__progress">${getProgressContentHTML()}</div>
</div>` : ""}
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
    });
    const root = manualDialog.element;
    root.setAttribute("data-key", Constants.DIALOG_SYNCCHOOSEDIRECTION);
    const btnsElement = root.querySelectorAll<HTMLButtonElement>(".b3-button");
    const setStage = (stage: "checking" | "direction" | "syncing") => {
        busy = stage !== "direction";
        root.setAttribute("aria-busy", String(busy));
        root.querySelector(".b3-dialog__header").innerHTML = renderDialogTitle(
            busy ? window.siyuan.languages.sync : window.siyuan.languages.chooseSyncDirection, "iconCloud");
        root.querySelector('[data-type="sync-direction"]').classList.toggle("fn__none", busy);
        root.querySelector('[data-type="sync-progress"]').classList.toggle("fn__none", !busy);
        root.querySelector(".sync-manual__checking").classList.toggle("fn__none", stage !== "checking");
        root.querySelector(".sync-manual__progress").classList.toggle("fn__none", stage !== "syncing");
        btnsElement[0].disabled = busy;
        btnsElement[1].disabled = busy;
        btnsElement[1].classList.toggle("fn__none", busy);
        root.querySelector(".b3-dialog__action .fn__space")?.classList.toggle("fn__none", busy);
        manualDialog.focusWhenReady(() => root.querySelector(".b3-dialog__container"));
    };
    const updateProgress = (task?: SyncCheckoutState) => {
        btnsElement[0].disabled = !task || task.canceling;
        const progress = root.querySelector(".sync-manual__progress");
        if (task && !progress.classList.contains("fn__none")) {
            updateProgressContent(progress, task.message || window.siyuan.languages._kernel[81], task.current, task.total, "percent");
        }
    };
    const refreshPreview = async (initial = false) => {
        previewReady = false;
        root.querySelectorAll<HTMLInputElement>("input[name=upload]").forEach(input => {
            input.checked = false;
        });
        const previewElement = root.querySelector<HTMLElement>('[data-type="sync-source-preview"]');
        previewElement.textContent = "";
        previewElement.classList.add("fn__none");
        const notice = root.querySelector<HTMLElement>('[data-type="sync-source-notice"]');
        notice.textContent = initial ? "" : window.siyuan.languages._kernel[464];
        notice.classList.toggle("fn__none", initial);
        let timer: number;
        if (manual) {
            setStage("checking");
            if (initial) {
                // 短预览只展示方向选择；等待期间对话框仍拦截底层输入。
                root.classList.add("sync-manual--waiting");
                timer = window.setTimeout(() => root.classList.remove("sync-manual--waiting"), 500);
            }
        }
        try {
            let preview: SyncSourceState;
            const request = () => requestSyncSourceState(data => { preview = data; });
            if (manual) {
                await withManualSyncProgress(root, updateProgress, request);
            } else {
                await request();
            }
            if (!preview || !root.isConnected) return;
            state = preview;
            if (!state.source && !manual) {
                manualDialog.invalidate();
                return;
            }
            root.querySelector<HTMLInputElement>('input[name="upload"][value="false"]').disabled =
                !!state.source && !state.cloudID;
            previewElement.innerHTML = renderPreview();
            previewElement.classList.toggle("fn__none", !hasPreview());
            previewReady = true;
        } finally {
            if (manual) {
                window.clearTimeout(timer);
                if (initial && !previewReady) {
                    busy = false;
                    manualDialog.destroy();
                } else {
                    root.classList.remove("sync-manual--waiting");
                    setStage("direction");
                }
            }
            btnsElement[1].textContent = previewReady ? window.siyuan.languages.confirm : window.siyuan.languages.refresh;
        }
    };
    btnsElement[0].addEventListener("click", () => {
        if (busy) cancelManualSync();
        else manualDialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        if (busy || !root.isConnected || root.dataset.dialogClosing === "true") {
            return;
        }
        if (!previewReady) {
            if (manual) {
                void refreshPreview();
                return;
            }
            void manualDialog.runPending(async () => {
                await refreshPreview();
                return false;
            });
            return;
        }
        const uploadElement = root.querySelector<HTMLInputElement>("input[name=upload]:checked");
        if (!uploadElement) {
            showMessage(window.siyuan.languages.plsChoose);
            return;
        }
        const upload = uploadElement.value === "true";
        const request = state.source ? {upload, source: state.source, localID: state.localID, cloudID: state.cloudID} : {upload};
        if (manual) {
            setStage("syncing");
            updateProgressContent(root.querySelector(".sync-manual__progress"), window.siyuan.languages._kernel[81]);
            void withManualSyncProgress(root, updateProgress, () => requestSync(request)).then(code => {
                if (code === 2) {
                    void refreshPreview();
                } else if (state.pending && code !== 0 && code !== Constants.SYNC_RESULT_CLOUD_PENDING) {
                    setStage("direction");
                } else {
                    busy = false;
                    manualDialog.destroy();
                }
            });
            return;
        }
        if (!state.source) {
            manualDialog.destroy();
            void requestSync(request).then(code => {
                if (code === 2) chooseSyncDirection(state, true);
            });
            return;
        }
        void manualDialog.runPending(async () => {
            const code = await requestSync(request);
            if (code === 2) {
                await refreshPreview();
                return false;
            }
            return code === 0 || code === Constants.SYNC_RESULT_CLOUD_PENDING;
        });
    });
    if (manual) {
        void refreshPreview(true);
    } else if (refresh) {
        void manualDialog.runPending(async () => {
            await refreshPreview();
            return false;
        });
    }
};

const setSync = (key?: string, dialog?: AdaptiveDialog) => {
    if (key) {
        window.siyuan.config.repo.key = key;
    }
    if (!window.siyuan.config.sync.enabled) {
        const listHTML = `<div class="b3-dialog__content">
    <div class="ft__on-surface">${window.siyuan.languages.syncConfGuide3}</div>
    <div style="display: flex;flex-direction: column;${isMobile() ? "max-height" : "height"}: 40vh;">
        <div class="fn__flex" style="height:100%;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div>
    </div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button" disabled>${window.siyuan.languages.openSyncTip1}</button>
</div>`;
        if (dialog) {
            dialog.element.querySelector(".b3-dialog__header").innerHTML = renderDialogTitle(window.siyuan.languages.cloudSyncDir, "iconFolder");
            dialog.element.querySelector(".b3-dialog__body").innerHTML = listHTML;
        } else {
            dialog = new AdaptiveDialog({
                titleIcon: "iconFolder",
                title: window.siyuan.languages.cloudSyncDir,
                content: listHTML,
                width: isMobile() ? "92vw" : "520px",
            });
        }
        dialog.element.setAttribute("data-key", Constants.DIALOG_SYNCCHOOSEDIR);
        const contentElement = dialog.element.querySelector(".b3-dialog__content").lastElementChild;
        const btnElement = dialog.element.querySelector(".b3-button") as HTMLButtonElement;
        const updateOpenSyncBtn = (ready: boolean) => {
            btnElement.disabled = !ready;
        };
        bindSyncCloudListEvent(contentElement, updateOpenSyncBtn);
        renderSyncCloudList(contentElement, false, updateOpenSyncBtn);
        btnElement.addEventListener("click", () => {
            void dialog.runPending(async () => {
                await configApi.set("sync.enabled", true, () => {
                    window.siyuan.config.sync.enabled = true;
                    processSync();
                });
                return window.siyuan.config.sync.enabled;
            }, {close: false}).then(success => {
                if (!success) return;
                dialog.destroy();
                confirmDialog({
                    titleIcon: "iconCloud",
                    title: window.siyuan.languages.syncConfGuide4,
                    text: window.siyuan.languages.syncConfGuide5,
                    confirm: () => {
                        syncNow();
                    },
                });
            });
        });
    } else {
        if (dialog) {
            dialog.destroy();
        }
        confirmDialog({
            titleIcon: "iconCloud",
            title: window.siyuan.languages.syncConfGuide4,
            text: window.siyuan.languages.syncConfGuide5,
            confirm: () => {
                syncNow();
            },
        });
    }
};

export const setKey = (isSync: boolean, cb?: () => void) => {
    const dialog = new AdaptiveDialog({
        titleIcon: "iconKey",
        title: window.siyuan.languages.syncConfGuide1,
        content: `<div class="b3-dialog__content ft__center">
    <img style="width: 260px" src="/stage/images/sync-guide.svg"/>
    <div class="fn__hr--b"></div>
    <div class="ft__on-surface">${window.siyuan.languages.syncConfGuide2}</div>
    <div class="fn__hr--b"></div>
    <input class="b3-text-field fn__block ft__center" placeholder="${window.siyuan.languages.passphrase}">
    <div class="fn__hr"></div>
    <input class="b3-text-field fn__block ft__center" placeholder="${window.siyuan.languages.reEnterPassphrase}">
</div>
<div class="b3-dialog__action">
    <label style="display: inline-flex; align-items: center; cursor: pointer;">
        <input type="checkbox" id="confirmPassword">
        <span class="fn__space"></span>
        ${window.siyuan.languages.confirmPassword}
    </label>
    <span class="fn__flex-1"></span>
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button>
    <span class="fn__space"></span>
    <button class="b3-button b3-button--text" id="initKeyByPW" disabled>
        ${window.siyuan.languages.confirm}
    </button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_SETPASSWORD);
    dialog.element.querySelector(".b3-button--cancel").addEventListener("click", () => {
        dialog.destroy();
    });
    const genBtnElement = dialog.element.querySelector("#initKeyByPW");
    dialog.element.querySelector("#confirmPassword").addEventListener("change", function () {
        if (this.checked) {
            genBtnElement.removeAttribute("disabled");
        } else {
            genBtnElement.setAttribute("disabled", "disabled");
        }
    });
    const inputElements = dialog.element.querySelectorAll(".b3-text-field") as NodeListOf<HTMLInputElement>;
    genBtnElement.addEventListener("click", () => {
        if (!inputElements[0].value || !inputElements[1].value) {
            showMessage(window.siyuan.languages._kernel[142]);
            return;
        }
        if (inputElements[0].value !== inputElements[1].value) {
            showMessage(window.siyuan.languages.passwordNoMatch);
            return;
        }
        confirmDialog({
            titleIcon: "iconKey",
            title: window.siyuan.languages.genKeyByPW,
            text: window.siyuan.languages.initRepoKeyTip,
            confirm: () => {
                if (isMobile()) {
                    void dialog.runPending(async () => {
                        const response = await fetchSyncPost("/api/repo/initRepoKeyFromPassphrase", {pass: inputElements[0].value});
                        if (response.code !== 0) return false;
                        window.siyuan.config.repo.key = response.data.key;
                        cb?.();
                        return true;
                    }, {close: false}).then(success => {
                        if (!success) return;
                        if (isSync) setSync(window.siyuan.config.repo.key, dialog);
                        else dialog.destroy();
                    });
                    return;
                }
                if (!isSync) {
                    dialog.destroy();
                }
                fetchPost("/api/repo/initRepoKeyFromPassphrase", {pass: inputElements[0].value}, (response) => {
                    window.siyuan.config.repo.key = response.data.key;
                    if (cb) {
                        cb();
                    }
                    if (isSync) {
                        setSync(response.data.key, dialog);
                    }
                });
            },
        });
    });
    dialog.focusWhenReady(() => inputElements[0]);
};
