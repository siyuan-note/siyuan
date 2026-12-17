import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {openInputDialog} from "../dialog/inputDialog";
import {showMessage} from "../dialog/message";
import {confirmDialog} from "../dialog/confirmDialog";
import {Constants} from "../constants";
import {Protyle} from "../protyle";
import {disabledProtyle, onGet} from "../protyle/util/onGet";
import dayjs from "dayjs";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {isMobile} from "../util/functions";
import type {App} from "../index";
import type {APIPOSTRoutes, APITransportError} from "../types/api";
import {resizeSide} from "./resizeSide";
import {escapeHtml} from "../util/escape";
import {renderRepoFile, renderRepoFileList, rollbackRepoFile, saveRepoFile} from "./repoFile";
import {mountDocVersionDiff, showDocVersionDiff, type IDocVersionRef} from "./docDiff";
import {findPreviousHistoryTime} from "./docDiffCore";
import {DocHistorySnapshots, getDocHistorySnapshots} from "./docSnapshots";
import {forgetNotebookHistoryDialog, trackNotebookHistoryDialog} from "./notebookDialogs";

const repoHistoryEditors = new WeakMap<HTMLElement, Protyle>();

const filePreviewModes = ["historyPreviewOriginal", "historyPreviewDiff", "historyPreviewCompare"] as const;
type FilePreviewMode = typeof filePreviewModes[number];
type HistorySelection = IDocVersionRef & {historyOp?: string};

const genCurrentVersionItem = () => `<li class="b3-list-item history__current-version" data-type="currentVersionItem">
    <span class="b3-list-item__text">${window.siyuan.languages.currentVer}</span>
    <span class="fn__space"></span>
    <button type="button" class="block__icon block__icon--show block__icon--tap block__icon--touch ariaLabel" data-type="selectCurrentVersion" data-position="west" aria-pressed="true" aria-label="${window.siyuan.languages.currentVer}">
        <svg aria-hidden="true"><use xlink:href="#iconCheck"></use></svg>
    </button>
</li>`;

const renderDoc = (element: HTMLElement, currentPage: number, id: string, readonly: boolean) => {
    getDocHistorySnapshots(element)?.reset();
    element.dispatchEvent(new Event("historyFilePageChanging"));
    const request = (Number(element.dataset.historyRequest) || 0) + 1;
    element.dataset.historyRequest = String(request);
    const previousElement = element.querySelector('[data-type="docprevious"]');
    const nextElement = element.querySelector('[data-type="docnext"]');
    if (currentPage > 1) {
        previousElement.removeAttribute("disabled");
    } else {
        previousElement.setAttribute("disabled", "disabled");
    }
    const opElement = element.querySelector('.b3-select[data-type="opselect"]') as HTMLSelectElement;
    const listElement = element.querySelector(".b3-list--background");
    element.querySelector(".protyle-title__input").classList.add("fn__none");
    element.querySelector('.history__text[data-type="docPanel"]').classList.add("fn__none");
    element.querySelector('.history__text[data-type="mdPanel"]').classList.add("fn__none");
    fetchPost("/api/history/searchHistory", {
        query: id,
        page: currentPage,
        op: opElement.value,
        type: 3
    }, (response) => {
        if (!element.isConnected || element.dataset.historyRequest !== String(request)) {
            return;
        }
        if (currentPage < response.data.pageCount) {
            nextElement.removeAttribute("disabled");
        } else {
            nextElement.setAttribute("disabled", "disabled");
        }
        const pageNumElement = element.querySelector('[data-type="jumpRepoPage"]');
        if (response.data.pageCount > 1) {
            pageNumElement.removeAttribute("disabled");
        } else {
            pageNumElement.setAttribute("disabled", "disabled");
        }
        pageNumElement.setAttribute("data-totalpage", response.data.pageCount.toString());
        pageNumElement.textContent = currentPage.toString();
        const pageInfoElement = nextElement.nextElementSibling.nextElementSibling;
        pageInfoElement.classList.remove("fn__none");
        pageInfoElement.textContent = window.siyuan.languages.pageCountAndHistoryCount.replace("${x}", String(response.data.pageCount)).replace("${y}", String(response.data.totalCount));
        const histories = response.data.histories || [];
        if (histories.length === 0) {
            listElement.innerHTML = `${genCurrentVersionItem()}<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;
            element.dispatchEvent(new CustomEvent("versionListRendered"));
            return;
        }
        let logsHTML = genCurrentVersionItem();
        histories.forEach((item: string) => {
            logsHTML += `<li class="b3-list-item b3-list-item--hide-action" data-created="${item}">
    <div class="fn__flex-1 fn__flex-column"><span class="b3-list-item__text">${dayjs(parseInt(item) * 1000).format("YYYY-MM-DD HH:mm:ss")}</span><span data-history-tags="${item}"></span></div>
    <span class="fn__space"></span>
    ${readonly ? "" : `<span class="b3-list-item__action b3-tooltips b3-tooltips__w" data-type="rollback" aria-label="${window.siyuan.languages.rollback}">
        <svg><use xlink:href="#iconUndo"></use></svg>
    </span>`}
    <button type="button" class="block__icon block__icon--show block__icon--tap block__icon--touch ariaLabel" data-type="selectVersion" data-position="west" aria-pressed="false" aria-label="${window.siyuan.languages.compare}">
        <svg aria-hidden="true"><use xlink:href="#iconUncheck"></use></svg>
    </button>
</li>`;
        });
        listElement.innerHTML = logsHTML;
        element.dispatchEvent(new CustomEvent("versionListRendered"));
        void getDocHistorySnapshots(element)?.load(histories, opElement.value);
    });
};

const renderRepo = async (element: HTMLElement, currentPage: number, id: string, readonly: boolean) => {
    if (element.getAttribute("data-loading") === "true") {
        return;
    }
    getDocHistorySnapshots(element)?.reset();
    const previousElement = element.querySelector('[data-type="snapshotprevious"]');
    const nextElement = element.querySelector('[data-type="snapshotnext"]');
    const pageNumElement = element.querySelector('[data-type="jumpSnapshotPage"]');
    const pageInfoElement = nextElement.nextElementSibling.nextElementSibling;
    const listElement = element.querySelector(".b3-list--background");
    const previewElement = element.querySelector('[data-type="repoPanel"]');
    repoHistoryEditors.get(element)?.destroy();
    repoHistoryEditors.delete(element);
    element.querySelector(".protyle-title__input").classList.add("fn__none");
    previewElement.classList.add("fn__none");
    previewElement.removeAttribute("data-request-id");
    previewElement.innerHTML = "";
    element.setAttribute("data-loading", "true");
    element.setAttribute("data-page", currentPage.toString());
    pageNumElement.textContent = currentPage.toString();
    previousElement.setAttribute("disabled", "disabled");
    nextElement.setAttribute("disabled", "disabled");
    listElement.innerHTML = '<li style="position: relative;height: 100%;"><div class="fn__loading"><span class="b3-loading" aria-hidden="true"></span></div></li>';

    let response: APIPOSTRoutes["/api/repo/getRepoDocHistory"]["response"] | APITransportError;
    try {
        response = await fetchSyncPost("/api/repo/getRepoDocHistory", {
            id,
            page: currentPage
        });
    } catch (e) {
        if (!element.isConnected) {
            return;
        }
        console.warn("get repo doc history failed", e);
        element.removeAttribute("data-loading");
        listElement.innerHTML = `${genCurrentVersionItem()}<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;
        element.dispatchEvent(new CustomEvent("versionListRendered"));
        return;
    }
    if (!element.isConnected) {
        return;
    }
    if (response.code !== 0) {
        element.removeAttribute("data-loading");
        listElement.innerHTML = `${genCurrentVersionItem()}<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;
        element.dispatchEvent(new CustomEvent("versionListRendered"));
        return;
    }

    element.setAttribute("data-init", "true");
    element.removeAttribute("data-loading");
    const pageCount = response.data.pageCount || 0;
    if (currentPage > 1) {
        previousElement.removeAttribute("disabled");
    }
    if (currentPage < pageCount) {
        nextElement.removeAttribute("disabled");
    }
    pageNumElement.setAttribute("data-totalpage", Math.max(pageCount, 1).toString());
    pageInfoElement.textContent = window.siyuan.languages.pageCountAndSnapshotCount
        .replace("${x}", String(pageCount))
        .replace("${y}", String(response.data.totalCount));
    pageInfoElement.classList.remove("fn__none");
    renderRepoFileList(response.data.files, listElement, false, true, !readonly);
    listElement.insertAdjacentHTML("afterbegin", genCurrentVersionItem());
    getDocHistorySnapshots(element)?.setEntries(response.data.files.map(file => ({
        created: file.fileID, historyPath: "", snapshots: file.snapshots || []
    })));
    element.dispatchEvent(new CustomEvent("versionListRendered"));
};

export const openDocHistory = (options: {
    app: App,
    id: string,
    notebookId: string,
    pathString: string,
    readonly?: boolean
}) => {
    const readonly = options.readonly || window.siyuan.config.readonly;
    let historyEditor: Protyle;
    let isLoading = false;
    let diffView: ReturnType<typeof mountDocVersionDiff>;
    let selectedHistoryRow: HTMLElement;
    let previewRequest = 0;
    let previewMode: FilePreviewMode = "historyPreviewOriginal";
    let snapshotCompareRequest = 0;
    const getHistoryPath = (target: Element, op: string, id: string, cb: (item: {path: string, title: string}) => void) => {
        isLoading = true;
        const created = target.getAttribute("data-created");
        fetchPost("/api/history/getHistoryItems", {query: id, op, type: 3, created}, response => {
            if (!target.isConnected || !historyEditor || !response.data?.items.length) {
                isLoading = false;
                return;
            }
            cb(response.data.items[0]);
        });
    };
    const currentVersion = {
        type: "current" as const,
        id: options.id,
        label: window.siyuan.languages.currentVer,
        created: Number.MAX_SAFE_INTEGER,
    };
    const selectedVersions: HistorySelection[] = [currentVersion];
    const contentHTML = `<div class="fn__flex-column" style="height: 100%;">
    <div class="layout-tab-bar fn__flex" ${isMobile() ? "" : 'style="border-radius: var(--b3-border-radius-b) var(--b3-border-radius-b) 0 0"'}>
        <div data-type="doc" class="item item--full item--focus"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.fileHistory}</span><span class="fn__flex-1"></span></div>
        <div data-type="repo" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.dataSnapshot}</span><span class="fn__flex-1"></span></div>
    </div>
    <div class="fn__flex-1 fn__flex" id="docHistoryContainer">
        <div data-type="doc" class="history__repo fn__block" data-init="true">
            <div class="history__action history__file-toolbar">
                <div class="block__icons">
                    <span data-type="docprevious" class="block__icon block__icon--show b3-tooltips b3-tooltips__e" disabled="disabled" aria-label="${window.siyuan.languages.previousLabel}"><svg><use xlink:href="#iconLeft"></use></svg></span>
                    <button class="b3-button b3-button--text ft__selectnone" data-type="jumpRepoPage" disabled>1</button>
                    <span data-type="docnext" class="block__icon block__icon--show b3-tooltips b3-tooltips__e" disabled="disabled" aria-label="${window.siyuan.languages.nextLabel}"><svg><use xlink:href="#iconRight"></use></svg></span>
                    <span class="fn__space"></span>
                    <span class="ft__on-surface fn__flex-shrink ft__selectnone fn__none">${window.siyuan.languages.pageCountAndHistoryCount}</span>
                    <span class="fn__space"></span>
                    <div class="history__file-modes">
                        <button type="button" data-type="historyPreviewOriginal" class="b3-button b3-button--outline" aria-pressed="true">${window.siyuan.languages.historyOriginal}</button>
                        <button type="button" data-type="historyPreviewDiff" class="b3-button b3-button--outline" aria-pressed="false">${window.siyuan.languages.historyDifference}</button>
                        <button type="button" data-type="historyPreviewCompare" class="b3-button b3-button--outline" aria-pressed="false">${window.siyuan.languages.historyCompareSelected}</button>
                    </div>
                    <span class="fn__space"></span>
                    <div class="fn__flex-1"></div>
                    <select data-type="opselect" class="b3-select">
                        <option value="all" selected>${window.siyuan.languages.allOp}</option>
                        <option value="update">${window.siyuan.languages.historyUpdate}</option>
                        <option value="format">${window.siyuan.languages.historyFormat}</option>
                        <option value="sync">${window.siyuan.languages.historySync}</option>
                        <option value="replace">${window.siyuan.languages.historyReplace}</option>
                        <option value="outline">${window.siyuan.languages.historyOutline}</option>
                    </select>
                </div>
            </div>
            <div class="fn__flex fn__flex-1 history__panel history__file-panel">
                <ul class="b3-list b3-list--background history__side" ${isMobile() ? "" : `style="width: ${window.siyuan.storage[Constants.LOCAL_HISTORY].sideDocWidth}"`}>
                    <li class="fn__loading"><span class="b3-loading" aria-hidden="true"></span></li>
                </ul>
                <div class="history__resize"></div>
                <div class="fn__flex-1 fn__flex-column history__file-preview">
                    <div class="protyle-title__input fn__none ft__center ft__breakword"></div>
                    <textarea class="fn__flex-1 history__text fn__none" readonly data-type="mdPanel"></textarea>
                    <div class="fn__flex-1 history__text fn__none" style="padding: 0" data-type="docPanel"></div>
                    <div class="fn__flex-1 fn__none history__file-diff" data-type="historyDiffPanel"></div>
                </div>
            </div>
        </div>
        <div data-type="repo" class="fn__none history__repo">
            <div class="history__action">
                <div class="block__icons">
                    <span data-type="snapshotprevious" class="block__icon block__icon--show b3-tooltips b3-tooltips__e" disabled="disabled" aria-label="${window.siyuan.languages.previousLabel}"><svg><use xlink:href="#iconLeft"></use></svg></span>
                    <button class="b3-button b3-button--text ft__selectnone" data-type="jumpSnapshotPage" data-totalpage="1">1</button>
                    <span data-type="snapshotnext" class="block__icon block__icon--show b3-tooltips b3-tooltips__e" disabled="disabled" aria-label="${window.siyuan.languages.nextLabel}"><svg><use xlink:href="#iconRight"></use></svg></span>
                    <span class="fn__space"></span>
                    <span class="ft__on-surface fn__flex-shrink ft__selectnone fn__none">${window.siyuan.languages.pageCountAndSnapshotCount}</span>
                    <span class="fn__space"></span>
                    <button class="b3-button b3-button--outline" data-type="compareVersions" disabled>${window.siyuan.languages.compare}</button>
                    <span class="fn__space"></span>
                    <div class="fn__flex-1"></div>
                </div>
            </div>
            <div class="fn__flex fn__flex-1 history__panel">
                <ul class="b3-list b3-list--background history__side" ${isMobile() ? "" : `style="width: ${window.siyuan.storage[Constants.LOCAL_HISTORY].sideDocWidth}"`}>
                    <li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>
                </ul>
                <div class="history__resize"></div>
                <div class="fn__flex-1 fn__flex-column">
                    <div class="protyle-title__input fn__none ft__center ft__breakword"></div>
                    <div class="fn__flex-1 history__text fn__none" style="padding: 0" data-type="repoPanel"></div>
                </div>
            </div>
        </div>
    </div>
</div>`;
    const dialog = new AdaptiveDialog({
        titleIcon: "iconHistory",
        title: escapeHtml(options.pathString),
        content: contentHTML,
        mobileSheet: {initiallyExpanded: true},
        width: isMobile() ? "100vw" : "90vw",
        height: isMobile() ? "100dvh" : "80vh",
        containerClassName: "b3-dialog__container--theme",
        destroyCallback() {
            forgetNotebookHistoryDialog(dialog);
            getDocHistorySnapshots(fileElement)?.destroy();
            getDocHistorySnapshots(repoElement)?.destroy();
            previewRequest++;
            snapshotCompareRequest++;
            diffView?.destroy();
            historyEditor?.destroy();
            historyEditor = undefined;
            repoHistoryEditors.get(repoElement)?.destroy();
            repoHistoryEditors.delete(repoElement);
        }
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_HISTORYDOC);
    trackNotebookHistoryDialog(dialog, [options.notebookId]);

    const versionKey = (version: IDocVersionRef) => `${version.type}:${version.id || version.path || ""}`;
    const syncVersionSelection = () => {
        const selectedKeys = new Set(selectedVersions.map(versionKey));
        dialog.element.querySelectorAll('[data-type="selectCurrentVersion"]').forEach((item) => {
            const selected = selectedKeys.has(versionKey(currentVersion));
            item.setAttribute("aria-pressed", selected.toString());
            item.querySelector("use").setAttribute("xlink:href", selected ? "#iconCheck" : "#iconUncheck");
        });
        dialog.element.querySelectorAll('[data-type="selectVersion"]').forEach((item) => {
            const row = item.closest(".b3-list-item");
            const type = row.getAttribute("data-type") === "searchFileItem" ? "snapshot" : "history";
            const id = type === "snapshot" ? row.getAttribute("data-id") : row.getAttribute("data-created");
            const selected = selectedKeys.has(`${type}:${id}`);
            item.setAttribute("aria-pressed", selected.toString());
            item.querySelector("use").setAttribute("xlink:href", selected ? "#iconCheck" : "#iconUncheck");
        });
        dialog.element.querySelectorAll('[data-type="compareVersions"]').forEach((item) => {
            if (selectedVersions.length === 2) {
                item.removeAttribute("disabled");
            } else {
                item.setAttribute("disabled", "disabled");
            }
        });
    };
    const toggleVersionSelection = (version: HistorySelection) => {
        const key = versionKey(version);
        const index = selectedVersions.findIndex((item) => versionKey(item) === key);
        if (index > -1) {
            selectedVersions.splice(index, 1);
        } else {
            if (selectedVersions.length === 2) {
                selectedVersions.shift();
            }
            selectedVersions.push(version);
        }
        snapshotCompareRequest++;
        syncVersionSelection();
        if (previewMode === "historyPreviewCompare") {
            void previewHistoryFile();
        }
    };

    const fileElement = dialog.element.querySelector('#docHistoryContainer [data-type="doc"]') as HTMLElement;
    const historySnapshots = new DocHistorySnapshots(options.app, fileElement, options.id);
    const repoElement = dialog.element.querySelector('#docHistoryContainer [data-type="repo"]') as HTMLElement;
    const repoSnapshots = new DocHistorySnapshots(options.app, repoElement, options.id, options.notebookId);
    fileElement.addEventListener("versionListRendered", syncVersionSelection);
    repoElement.addEventListener("versionListRendered", syncVersionSelection);
    const opElement = fileElement.querySelector(".b3-select") as HTMLSelectElement;
    const historyRef = (row: HTMLElement): HistorySelection => {
        const id = row.getAttribute("data-created");
        return {
            type: "history", id, created: Number(id) * 1000, historyOp: opElement.value,
            label: dayjs(Number(id) * 1000).format("YYYY-MM-DD HH:mm:ss"),
        };
    };
    opElement.addEventListener("change", () => {
        renderDoc(fileElement, 1, options.id, readonly);
    });
    const docElement = fileElement.querySelector('.history__text[data-type="docPanel"]') as HTMLElement;
    const mdElement = fileElement.querySelector('.history__text[data-type="mdPanel"]') as HTMLTextAreaElement;
    const repoPreviewElement = repoElement.querySelector('[data-type="repoPanel"]') as HTMLElement;
    const repoTitleElement = repoElement.querySelector(".protyle-title__input") as HTMLElement;
    renderDoc(fileElement, 1, options.id, readonly);
    historyEditor = new Protyle(options.app, docElement, {
        blockId: "",
        history: {
            created: ""
        },
        action: [Constants.CB_GET_HISTORY],
        render: {
            background: false,
            gutter: false,
            breadcrumb: false,
            breadcrumbDocName: false,
        },
        typewriterMode: false,
    });
    disabledProtyle(historyEditor.protyle);
    const pageNumElement = fileElement.querySelector('[data-type="jumpRepoPage"]');
    const titleElement = fileElement.querySelector(".protyle-title__input");
    const diffHost = fileElement.querySelector<HTMLElement>('[data-type="historyDiffPanel"]');
    const fileToolbar = fileElement.querySelector(".history__file-toolbar");
    const hideOriginal = () => {
        titleElement.classList.add("fn__none");
        mdElement.classList.add("fn__none");
        docElement.classList.add("fn__none");
    };
    fileElement.addEventListener("historyFilePageChanging", () => {
        selectedHistoryRow = undefined;
        if (previewMode === "historyPreviewCompare") {
            return;
        }
        previewRequest++;
        diffView?.clear();
    });

    const readItems = async (time: string, op: string) => {
        const response = await fetchSyncPost("/api/history/getHistoryItems", {
            query: options.id, type: 3, op, created: time,
        });
        if (response.code !== 0) {
            throw new Error(response.msg);
        }
        const item = response.data.items?.[0];
        if (!item) {
            throw new Error(window.siyuan.languages.emptyContent);
        }
        return item;
    };
    const resolveVersion = async (version: HistorySelection): Promise<IDocVersionRef> => {
        if (version.type !== "history") {
            return version;
        }
        const {historyOp, ...ref} = version;
        return {...ref, path: (await readItems(version.id, historyOp || "all")).path};
    };
    const compareFromSnapshots = async () => {
        const request = ++snapshotCompareRequest;
        try {
            const [first, second] = await Promise.all(selectedVersions.map(resolveVersion));
            if (request === snapshotCompareRequest && repoElement.isConnected && !repoElement.classList.contains("fn__none")) {
                showDocVersionDiff(options.app, first, second);
            }
        } catch (error) {
            if (request === snapshotCompareRequest) {
                showMessage((error instanceof Error && error.message) || window.siyuan.languages.emptyContent);
            }
        }
    };

    const previewHistoryFile = async () => {
        const row = selectedHistoryRow;
        const request = ++previewRequest;
        const diffMode = previewMode !== "historyPreviewOriginal";
        hideOriginal();
        diffHost.classList.toggle("fn__none", !diffMode);
        if (diffMode) {
            diffView ??= mountDocVersionDiff(options.app, diffHost, true);
            diffView.clear();
        } else {
            diffView?.clear();
        }
        const comparingSelection = previewMode === "historyPreviewCompare";
        const current = () => request === previewRequest && fileElement.isConnected &&
            (comparingSelection || !!row?.isConnected);
        try {
            if (comparingSelection) {
                if (selectedVersions.length !== 2) {
                    diffView.clear(window.siyuan.languages.historySelectTwoVersions);
                    return;
                }
                const [first, second] = await Promise.all(selectedVersions.map(resolveVersion));
                if (current()) {
                    diffView.compare(first, second);
                }
                return;
            }
            if (!row?.isConnected) {
                return;
            }
            const created = row.getAttribute("data-created");
            const item = created ? await readItems(created, opElement.value) : undefined;
            if (!current()) {
                return;
            }
            if (diffMode) {
                const previous = await findPreviousHistoryTime(created || String(currentVersion.created), async (page) => {
                    const response = await fetchSyncPost("/api/history/searchHistory", {
                        query: options.id, type: 3, op: "all", page,
                    });
                    if (response.code !== 0) {
                        throw new Error(response.msg);
                    }
                    return {...response.data, histories: response.data.histories || []};
                }, current);
                if (!current()) {
                    return;
                }
                if (!previous) {
                    diffView.clear(window.siyuan.languages.historyNoPrevious);
                    return;
                }
                const older = await readItems(previous, "all");
                if (current()) {
                    const ref = (time: string, path: string): IDocVersionRef => ({
                        type: "history", id: time, path, created: Number(time) * 1000,
                        label: dayjs(Number(time) * 1000).format("YYYY-MM-DD HH:mm:ss"),
                    });
                    diffView.compare(ref(previous, older.path), created ? ref(created, item.path) : currentVersion);
                }
                return;
            }
            if (!created) {
                const response = await fetchSyncPost("/api/filetree/getDoc", {
                    id: options.id, notebook: options.notebookId, includeDocInfo: true, highlight: false,
                });
                if (!current()) {
                    return;
                }
                if (response.code !== 0) {
                    throw new Error(response.msg);
                }
                historyEditor.protyle.options.history.created = "";
                docElement.classList.remove("fn__none");
                onGet({
                    data: response,
                    protyle: historyEditor.protyle,
                    action: [Constants.CB_GET_HISTORY, Constants.CB_GET_HTML],
                    isValid: current,
                });
                titleElement.textContent = response.data.docInfo?.name || window.siyuan.languages.currentVer;
                titleElement.classList.remove("fn__none");
                return;
            }
            const response = await fetchSyncPost("/api/history/getDocHistoryContent", {
                historyPath: item.path,
            });
            if (!current()) {
                return;
            }
            if (!("data" in response) || response.code !== 0 || !response.data) {
                throw new Error(response.msg);
            }
            if (response.data.isLargeDoc) {
                mdElement.value = response.data.content;
                mdElement.classList.remove("fn__none");
            } else {
                historyEditor.protyle.options.history.created = created;
                docElement.classList.remove("fn__none");
                onGet({
                    data: response,
                    protyle: historyEditor.protyle,
                    action: [Constants.CB_GET_HISTORY, Constants.CB_GET_HTML],
                    isValid: current,
                });
            }
            titleElement.textContent = item.title;
            titleElement.classList.remove("fn__none");
        } catch (error) {
            if (current()) {
                const message = (error instanceof Error && error.message) || window.siyuan.languages.emptyContent;
                if (diffMode) {
                    diffView.clear(message);
                } else {
                    showMessage(message);
                }
            }
        }
    };

    const previewRepoFile = (element: Element) => {
        repoSnapshots.select(element.getAttribute("data-id"));
        repoHistoryEditors.get(repoElement)?.destroy();
        repoHistoryEditors.delete(repoElement);
        repoTitleElement.textContent = element.getAttribute("data-title") ||
            element.querySelector(".b3-list-item__text").textContent.trim();
        repoTitleElement.classList.remove("fn__none");
        repoPreviewElement.classList.remove("fn__none");
        renderRepoFile(options.app, element, repoPreviewElement, (editor) => {
            repoHistoryEditors.set(repoElement, editor);
        });
        element.parentElement.querySelector(".b3-list-item--focus")?.classList.remove("b3-list-item--focus");
        element.classList.add("b3-list-item--focus");
    };
    dialog.element.addEventListener("click", (event) => {
        let target = event.target as HTMLElement;
        while (target && !target.isEqualNode(dialog.element)) {
            const type = target.getAttribute("data-type");
            const repoFileElement = target.closest('[data-type="searchFileItem"]');
            if (type === "rollback" && (readonly || window.siyuan.config.readonly)) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (target.classList.contains("item")) {
                snapshotCompareRequest++;
                target.parentElement.querySelector(".item--focus").classList.remove("item--focus");
                Array.from(dialog.element.querySelector("#docHistoryContainer").children).forEach((item: HTMLElement) => {
                    if (item.getAttribute("data-type") === type) {
                        item.classList.remove("fn__none");
                        item.classList.add("fn__block");
                        target.classList.add("item--focus");
                        if (type === "repo" && item.getAttribute("data-init") !== "true" &&
                            item.getAttribute("data-loading") !== "true") {
                            renderRepo(item, 1, options.id, readonly);
                        }
                    } else {
                        item.classList.add("fn__none");
                        item.classList.remove("fn__block");
                    }
                });
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "rollback" && repoFileElement) {
                rollbackRepoFile(repoFileElement);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "saveAs" && repoFileElement) {
                saveRepoFile(repoFileElement);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "selectVersion" && repoFileElement) {
                const created = parseInt(repoFileElement.getAttribute("data-created"));
                toggleVersionSelection({
                    type: "snapshot",
                    id: repoFileElement.getAttribute("data-id"),
                    snapshot: repoFileElement.getAttribute("data-snapshot"),
                    label: `${window.siyuan.languages.dataSnapshot} ${dayjs(created).format("YYYY-MM-DD HH:mm:ss")}`,
                    created,
                });
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "view" && repoFileElement) {
                previewRepoFile(repoFileElement);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "selectVersion" && previewMode === "historyPreviewCompare") {
                toggleVersionSelection(historyRef(target.parentElement));
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "selectCurrentVersion") {
                if (!fileElement.contains(target) || previewMode === "historyPreviewCompare") {
                    toggleVersionSelection(currentVersion);
                }
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "historyPreviewOriginal" || type === "historyPreviewDiff" || type === "historyPreviewCompare") {
                if (type !== previewMode) {
                    previewMode = type;
                    fileElement.classList.toggle("history__file-compare-mode", type === "historyPreviewCompare");
                    filePreviewModes.forEach(mode => fileToolbar.querySelector(`[data-type="${mode}"]`)
                        .setAttribute("aria-pressed", String(mode === type)));
                    syncVersionSelection();
                    void previewHistoryFile();
                }
                event.stopPropagation();
                break;
            } else if (type === "compareVersions" && target.getAttribute("disabled") !== "disabled" &&
                selectedVersions.length === 2) {
                void compareFromSnapshots();
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (target.classList.contains("b3-list-item") && type === "currentVersionItem") {
                if (fileElement.contains(target)) {
                    if (previewMode === "historyPreviewCompare") {
                        toggleVersionSelection(currentVersion);
                    } else {
                        historySnapshots.select("");
                        selectedHistoryRow = target;
                        target.parentElement.querySelector(".b3-list-item--focus")?.classList.remove("b3-list-item--focus");
                        target.classList.add("b3-list-item--focus");
                        void previewHistoryFile();
                    }
                } else {
                    repoSnapshots.select("");
                    toggleVersionSelection(currentVersion);
                }
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "rollback" && !isLoading) {
                const historyItemElement = target.parentElement;
                getHistoryPath(historyItemElement, opElement.value, options.id, (item) => {
                    const dataPath = item.path;
                    isLoading = false;
                    const confirmTip = window.siyuan.languages.rollbackConfirm.replace("${name}", escapeHtml(item.title))
                        .replace("${time}", historyItemElement.querySelector(".b3-list-item__text").textContent.trim());
                    confirmDialog({
                        titleIcon: "iconTriangleAlert",
                        title: window.siyuan.languages.rollback,
                        text: confirmTip,
                        confirm: async () => {
                            const response = await fetchSyncPost("/api/history/rollbackDocHistory", {
                                historyPath: dataPath
                            });
                            return response.code === 0;
                        },
                    });
                });
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (target.classList.contains("b3-list-item") &&
                target.getAttribute("data-type") === "searchFileItem") {
                previewRepoFile(target);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (target.classList.contains("b3-list-item") &&
                target.hasAttribute("data-created") && fileElement.contains(target)) {
                historySnapshots.select(target.getAttribute("data-created"));
                if (previewMode === "historyPreviewCompare") {
                    toggleVersionSelection(historyRef(target));
                } else {
                    selectedHistoryRow = target;
                    target.parentElement.querySelector(".b3-list-item--focus")?.classList.remove("b3-list-item--focus");
                    target.classList.add("b3-list-item--focus");
                    void previewHistoryFile();
                }
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if ((type === "docprevious" || type === "docnext") && target.getAttribute("disabled") !== "disabled") {
                const currentPage = parseInt(pageNumElement.textContent);
                renderDoc(fileElement, type === "docprevious" ? currentPage - 1 : currentPage + 1, options.id, readonly);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "jumpRepoPage") {
                const totalPage = parseInt(target.getAttribute("data-totalpage") || "1");
                openInputDialog({
                    titleIcon: "iconJumpTo",
                    title: window.siyuan.languages.jumpToPage.replace("${x}", String(totalPage)),
                    value: String(pageNumElement.textContent),
                    type: "number",
                    min: "1",
                    max: String(totalPage),
                    onConfirm: (value, dialog) => {
                        if (!Number.isFinite(parseInt(value))) {
                            showMessage(window.siyuan.languages.jumpToPage.replace("${x}", String(totalPage)));
                            return;
                        }
                        renderDoc(fileElement, Math.max(1, Math.min(parseInt(value), totalPage)), options.id, readonly);
                        dialog.destroy();
                    },
                });
            } else if ((type === "snapshotprevious" || type === "snapshotnext") &&
                target.getAttribute("disabled") !== "disabled") {
                const currentPage = parseInt(repoElement.getAttribute("data-page") || "1");
                renderRepo(repoElement, type === "snapshotprevious" ? currentPage - 1 : currentPage + 1, options.id, readonly);
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "jumpSnapshotPage") {
                const totalPage = parseInt(target.getAttribute("data-totalpage") || "1");
                openInputDialog({
                    titleIcon: "iconJumpTo",
                    title: window.siyuan.languages.jumpToPage.replace("${x}", String(totalPage)),
                    value: String(target.textContent),
                    type: "number",
                    min: "1",
                    max: String(totalPage),
                    onConfirm: (value, dialog) => {
                        if (!Number.isFinite(parseInt(value))) {
                            showMessage(window.siyuan.languages.jumpToPage.replace("${x}", String(totalPage)));
                            return;
                        }
                        renderRepo(repoElement, Math.max(1, Math.min(parseInt(value), totalPage)), options.id, readonly);
                        dialog.destroy();
                    },
                });
            }
            target = target.parentElement;
        }
    });
    resizeSide(fileElement.querySelector(".history__resize"), fileElement.querySelector(".history__side"), "sideDocWidth");
    resizeSide(repoElement.querySelector(".history__resize"), repoElement.querySelector(".history__side"), "sideDocWidth");
};
