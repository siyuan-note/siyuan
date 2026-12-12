import {openInputDialog} from "../dialog/inputDialog";
import {Constants} from "../constants";
import {showMessage} from "../dialog/message";
import {isMobile} from "./functions";
import {fetchPost, fetchSyncPost} from "./fetch";
import {ContractFormData} from "./contractFormData";
import {AdaptiveDialog as Dialog} from "../dialog/adaptiveDialog";
import {getOpenNotebookCount} from "./pathName";
import {getDockByType} from "../layout/tabUtil";
import type {Files} from "../layout/dock/Files";
import {normalizeNotebookName, validateName} from "../editor/rename";
import {escapeHtml} from "../util/escape";
import {setStorageVal} from "../protyle/util/compatibility";
import {openFileById} from "../editor/util";
import {openMobileFileById} from "../mobile/editor";
import type {App} from "../index";
import {genNotebookOptionsHTML, getLastDailyNoteNotebookId} from "./dailyNote";
import {getHostCapabilities} from "./hostCapabilities";
import {fetchWithDocumentSelection} from "./documentSelectionRequest";
/// #if !BROWSER
import {ipcRenderer} from "electron";
import {importObsidianVault} from "../menus/importObsidian";
import * as path from "path";
/// #endif

const pendingDailyNotes = new Map<string, Promise<void>>();

export const fetchNewDailyNote = (app: App, notebook: string) => {
    const pending = pendingDailyNotes.get(notebook);
    if (pending) {
        return pending;
    }
    const request = fetchWithDocumentSelection(selection => fetchSyncPost("/api/filetree/createDailyNote", {
        selection,
        notebook,
        app: Constants.SIYUAN_APPID,
    }, undefined, false), {notebooks: [notebook]}).then(response => {
        if (!response || response.code !== 0 || !("id" in response.data)) {
            return;
        }
        /// #if MOBILE
        openMobileFileById(app, response.data.id, [Constants.CB_GET_SCROLL, Constants.CB_GET_FOCUS]);
        /// #else
        openFileById({app, id: response.data.id, action: [Constants.CB_GET_SCROLL, Constants.CB_GET_FOCUS]});
        /// #endif
    }).finally(() => pendingDailyNotes.delete(notebook));
    pendingDailyNotes.set(notebook, request);
    return request;
};

const openDailyNote = (app: App, useLastNotebook: boolean) => {
    const exit = window.siyuan.dialogs.find(item => {
        if (item.element.getAttribute("data-key") === Constants.DIALOG_DIALYNOTE) {
            item.destroy();
            return true;
        }
    });
    if (exit) {
        return;
    }
    const openCount = getOpenNotebookCount();
    if (openCount === 0) {
        showMessage(window.siyuan.languages.newFileTip);
        return;
    }
    if (openCount === 1) {
        let notebookId = "";
        window.siyuan.notebooks.find(item => {
            if (!item.closed) {
                notebookId = item.id;
            }
        });
        fetchNewDailyNote(app, notebookId);
        return;
    }
    const localNotebookId = window.siyuan.storage[Constants.LOCAL_DAILYNOTEID];
    const lastNotebookId = getLastDailyNoteNotebookId(window.siyuan.notebooks, localNotebookId);
    if (lastNotebookId && useLastNotebook) {
        fetchNewDailyNote(app, lastNotebookId);
    } else {
        selectDailyNoteNotebook(window.siyuan.notebooks, notebook => fetchNewDailyNote(app, notebook));
    }
};

export const selectDailyNoteNotebook = (notebooks: readonly {id: string, name: string, closed: boolean}[],
                                       callback: (notebook: string) => void) => {
    const optionsHTML = genNotebookOptionsHTML(notebooks);
    const dialog = new Dialog({
        positionId: Constants.DIALOG_DIALYNOTE,
        titleIcon: "iconNotebook",
        title: window.siyuan.languages.plsChoose,
        content: `<div class="b3-dialog__content">
    <select class="b3-select fn__block">${optionsHTML}</select>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_DIALYNOTE);
    const btnsElement = dialog.element.querySelectorAll(".b3-button");
    const selectElement = dialog.element.querySelector(".b3-select") as HTMLSelectElement;
    const localNotebookId = getLastDailyNoteNotebookId(notebooks, window.siyuan.storage[Constants.LOCAL_DAILYNOTEID]);
    if (localNotebookId) {
        selectElement.value = localNotebookId;
    }
    btnsElement[0].addEventListener("click", () => {
        dialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        const notebook = selectElement.value;
        if (!notebooks.some(item => item.id === notebook && !item.closed)) {
            return;
        }
        window.siyuan.storage[Constants.LOCAL_DAILYNOTEID] = notebook;
        setStorageVal(Constants.LOCAL_DAILYNOTEID, notebook);
        callback(notebook);
        dialog.destroy();
    });
};

export const newDailyNote = (app: App) => {
    openDailyNote(app, !isMobile());
};

export const newDailyNoteFromLastNotebook = (app: App) => {
    openDailyNote(app, true);
};

export const mountHelp = () => {
    const notebookId = Constants.HELP_PATH[window.siyuan.config.appearance.lang];
    fetchPost("/api/notebook/removeNotebook", {notebook: notebookId}, () => {
        const files = isMobile() ? window.siyuan.mobile?.docks?.file : window.siyuan.layout && getDockByType("file")?.data.file as Files;
        const cancelReveal = files?.docTree?.revealNotebookOnMount(notebookId);
        void fetchSyncPost("/api/notebook/openNotebook", {
            notebook: notebookId,
            app: Constants.SIYUAN_APPID,
        }).then(response => {
            if (response.code !== 0) {
                cancelReveal?.();
            }
        }).catch(error => {
            cancelReveal?.();
            console.warn("open user guide failed", error);
        });
    });
};

export const importNotebook = (file: File) => {
    if (!getHostCapabilities().documentImportExport) {
        return;
    }
    const formData = new ContractFormData({file});
    fetchPost("/api/import/importSYNotebook", formData);
};

export const newNotebook = () => {
    let nativeImportHTML = "";
    /// #if !BROWSER
    if (getHostCapabilities().localFileSystem) {
        nativeImportHTML = `<div class="b3-list-item fn__pointer" data-type="import-markdown-file" role="button" tabindex="0"><svg class="b3-list-item__graphic"><use xlink:href="#iconMarkdown"></use></svg><span class="b3-list-item__text">Markdown ${window.siyuan.languages.doc}</span></div>
        <div class="b3-list-item fn__pointer" data-type="import-markdown-folder" role="button" tabindex="0"><svg class="b3-list-item__graphic"><use xlink:href="#iconFolder"></use></svg><span class="b3-list-item__text">Markdown ${window.siyuan.languages.folder}</span></div>
        <div class="b3-list-item fn__pointer" data-type="import-obsidian" role="button" tabindex="0"><svg class="b3-list-item__graphic"><use xlink:href="#iconObsidian"></use></svg><span class="b3-list-item__text">Obsidian Vault</span></div>`;
    }
    /// #endif
    const importHTML = getHostCapabilities().documentImportExport ? `<div class="fn__hr"></div>
    <div class="b3-label__text fn__pointer fn__flex" style="align-items: center;gap: 4px" data-type="toggle-import" role="button" tabindex="0" aria-expanded="false"><svg class="b3-list-item__arrow" style="display: block;flex: none;height: 14px;width: 14px" data-type="import-arrow"><use xlink:href="#iconRight"></use></svg><span style="line-height: 20px">${window.siyuan.languages.importFromMoreApps}</span></div>
    <div class="b3-list--background fn__none" data-type="import-options" style="padding-top: 8px">
        <label class="b3-list-item fn__pointer" data-type="import-sy"><svg class="b3-list-item__graphic"><use xlink:href="#iconSiYuan"></use></svg><span class="b3-list-item__text">SiYuan .sy.zip</span><input class="b3-form__upload" type="file" accept="application/zip"></label>
        <label class="b3-list-item fn__pointer" data-type="import-markdown-zip"><svg class="b3-list-item__graphic"><use xlink:href="#iconMarkdown"></use></svg><span class="b3-list-item__text">Markdown .zip</span><input class="b3-form__upload" type="file" accept="application/zip"></label>
        ${nativeImportHTML}
    </div>` : "";
    const dialog = new Dialog({
        titleIcon: "iconNewNoteBook",
        title: window.siyuan.languages.newNotebook,
        content: `<div class="b3-dialog__content">
    <input placeholder="${window.siyuan.languages.notebookName}" class="b3-text-field fn__block" data-type="notebook-name">
    ${importHTML}
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel" data-type="cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text" data-type="confirm">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px"
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_CREATENOTEBOOK);
    const cancelElement = dialog.element.querySelector('[data-type="cancel"]');
    const confirmElement = dialog.element.querySelector('[data-type="confirm"]');
    const notebookNameElement = dialog.element.querySelector('[data-type="notebook-name"]') as HTMLInputElement;
    dialog.bindInput(notebookNameElement, () => {
        confirmElement.dispatchEvent(new CustomEvent("click"));
    });
    cancelElement.addEventListener("click", () => {
        dialog.destroy();
    });
    confirmElement.addEventListener("click", () => {
        let name = notebookNameElement.value;
        if (!validateName(name)) {
            return false;
        }
        name = normalizeNotebookName(name);
        if (isMobile()) {
            void dialog.runPending(async () => {
                const response = await fetchSyncPost("/api/notebook/createNotebook", {name});
                return response.code === 0;
            });
            return;
        }
        fetchPost("/api/notebook/createNotebook", {
            name
        });
        dialog.destroy();
    });
    if (!getHostCapabilities().documentImportExport) {
        return;
    }
    const createNotebookForImport = (fallbackName: string, callback: (notebookID: string) => void) => {
        let name = notebookNameElement.value.trim();
        if (!name) {
            name = fallbackName;
            notebookNameElement.value = name;
        }
        if (!validateName(name)) {
            dialog.focusWhenReady(() => notebookNameElement);
            return;
        }
        if (isMobile()) {
            let notebookID: string;
            void dialog.runPending(async () => {
                const response = await fetchSyncPost("/api/notebook/createNotebook", {name: normalizeNotebookName(name)});
                notebookID = response.code === 0 ? response.data?.notebook?.id : undefined;
                return !!notebookID;
            }).then(success => {
                if (success) callback(notebookID);
            });
            return;
        }
        fetchPost("/api/notebook/createNotebook", {name: normalizeNotebookName(name)}, (response) => {
            const notebookID = response.data?.notebook?.id as string | undefined;
            if (!notebookID) {
                return;
            }
            dialog.destroy();
            callback(notebookID);
        });
    };
    const toggleImportElement = dialog.element.querySelector('[data-type="toggle-import"]') as HTMLElement;
    const importOptionsElement = dialog.element.querySelector('[data-type="import-options"]') as HTMLElement;
    const importArrowElement = toggleImportElement.querySelector('[data-type="import-arrow"]') as SVGElement;
    const toggleImportOptions = () => {
        const expanded = importOptionsElement.classList.toggle("fn__none") === false;
        toggleImportElement.setAttribute("aria-expanded", expanded.toString());
        importArrowElement.classList.toggle("b3-list-item__arrow--open", expanded);
    };
    toggleImportElement.addEventListener("click", toggleImportOptions);
    toggleImportElement.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            toggleImportOptions();
        }
    });
    dialog.element.querySelector('[data-type="import-sy"] .b3-form__upload').addEventListener("change", (event: InputEvent & {
        target: HTMLInputElement
    }) => {
        if (!event.target.files?.[0]) {
            return;
        }
        dialog.destroy();
        importNotebook(event.target.files[0]);
    });
    dialog.element.querySelector('[data-type="import-markdown-zip"] .b3-form__upload').addEventListener("change", (event: InputEvent & {
        target: HTMLInputElement
    }) => {
        const file = event.target.files?.[0];
        if (!file) {
            return;
        }
        event.target.value = "";
        createNotebookForImport(file.name.replace(/\.zip$/i, ""), (notebookID) => {
            const formData = new ContractFormData({file, notebook: notebookID, toPath: "/", skipRoot: "true"});
            fetchPost("/api/import/importZipMd", formData);
        });
    });
    /// #if !BROWSER
    if (!getHostCapabilities().localFileSystem) {
        return;
    }
    const importMarkdown = async (isFile: boolean) => {
        const localPath = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
            cmd: "showOpenDialog",
            defaultPath: window.siyuan.config.system.homeDir,
            filters: isFile ? [{name: "Markdown", extensions: ["md", "markdown"]}] : [],
            properties: [isFile ? "openFile" : "openDirectory"],
        });
        if (localPath.filePaths.length === 0) {
            return;
        }
        const sourcePath = localPath.filePaths[0];
        const fallbackName = isFile ? path.basename(sourcePath, path.extname(sourcePath)) : path.basename(sourcePath);
        createNotebookForImport(fallbackName, (notebookID) => {
            fetchPost("/api/import/importStdMd", {
                notebook: notebookID,
                localPath: sourcePath,
                toPath: "/",
                skipRoot: !isFile,
            });
        });
    };
    const bindImportMarkdown = (type: string, isFile: boolean) => {
        const element = dialog.element.querySelector(`[data-type="${type}"]`) as HTMLElement;
        const selectMarkdown = (): void => {
            void importMarkdown(isFile);
        };
        element.addEventListener("click", selectMarkdown);
        element.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                selectMarkdown();
            }
        });
    };
    bindImportMarkdown("import-markdown-file", true);
    bindImportMarkdown("import-markdown-folder", false);
    const importObsidianElement = dialog.element.querySelector('[data-type="import-obsidian"]') as HTMLElement;
    let selectingObsidianVault = false;
    const selectObsidianVault = async () => {
        if (selectingObsidianVault) {
            return;
        }
        selectingObsidianVault = true;
        try {
            const localPath = await ipcRenderer.invoke(Constants.SIYUAN_GET, {
                cmd: "showOpenDialog",
                singleton: "obsidianVault",
                defaultPath: window.siyuan.config.system.homeDir,
                properties: ["openDirectory"],
            });
            if (localPath.filePaths.length === 0) {
                return;
            }
            dialog.destroy();
            importObsidianVault(localPath.filePaths[0]);
        } finally {
            selectingObsidianVault = false;
        }
    };
    importObsidianElement.addEventListener("click", selectObsidianVault);
    importObsidianElement.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectObsidianVault();
        }
    });
    /// #endif
};

let newEncryptedNotebookPending = false;

export const newEncryptedNotebook = () => {
    if (window.siyuan.dialogs.some((item) => item.element.getAttribute("data-key") === "newEncryptedNotebook")) {
        return;
    }
    if (newEncryptedNotebookPending) {
        return;
    }
    newEncryptedNotebookPending = true;
    // 先检查加密功能状态；未启用或需要恢复时提示用户前往设置页处理
    fetchPost("/api/notebook/getEncryptedNotebookStatus", {}, (response) => {
        if (response.data.state === "RecoveryRequired") {
            showMessage(window.siyuan.languages.encryptedNotebookRecoveryRequiredTip, 6000, "error");
            return;
        }
        if (response.data.state !== "Enabled") {
            showMessage(window.siyuan.languages.encryptedNotebookNotEnabledTip, 6000);
            return;
        }
        const dialog = new Dialog({
            titleIcon: "iconLock",
            title: window.siyuan.languages.newEncryptedNotebook,
            content: `<div class="b3-dialog__content">
    <input placeholder="${window.siyuan.languages.notebookName}" class="b3-text-field fn__block">
    <div class="fn__hr"></div>
    <input type="password" required placeholder="${window.siyuan.languages.enterMasterPassword}" class="b3-text-field fn__block">
    <div class="fn__hr--b"></div>
    <div>${window.siyuan.languages.encryptedNotebookRiskTip}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text" disabled>${window.siyuan.languages.confirm}</button>
</div>`,
            width: isMobile() ? "92vw" : "520px"
        });
        dialog.element.setAttribute("data-key", "newEncryptedNotebook");
        const [cancelButton, confirmButton] = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-button");
        const [nameInput, passwordInput] = dialog.element.querySelectorAll("input");
        let submitting = false;
        const updateConfirmButton = () => {
            confirmButton.disabled = submitting || !passwordInput.value || dialog.element.dataset.dialogClosing === "true";
        };
        passwordInput.addEventListener("input", updateConfirmButton);
        dialog.bindInput(nameInput, () => confirmButton.click());
        dialog.bindInput(passwordInput, () => confirmButton.click(), true, false);
        cancelButton.addEventListener("click", () => {
            dialog.destroy();
        });
        confirmButton.addEventListener("click", async () => {
            const name = nameInput.value;
            const password = passwordInput.value;
            if (confirmButton.disabled || !password || !validateName(name)) {
                return;
            }
            const submit = async () => {
                const response = await fetchSyncPost("/api/notebook/createEncryptedNotebook", {
                    name: normalizeNotebookName(name),
                    password,
                });
                return response.code === 0;
            };
            submitting = true;
            updateConfirmButton();
            try {
                if (isMobile()) {
                    await dialog.runPending(submit);
                } else if (await submit()) {
                    dialog.destroy();
                }
            } finally {
                submitting = false;
                updateConfirmButton();
            }
        });
    }).finally(() => {
        newEncryptedNotebookPending = false;
    });
};

export const openEncryptedNotebook = (app: App, notebookId: string, name: string) => {
    const dialogKey = "encryptedNotebook-" + notebookId;
    if (window.siyuan.dialogs.some((item) => item.element.getAttribute("data-key") === dialogKey)) {
        return;
    }
    const dialog = openInputDialog({
        titleIcon: "iconUnlock",
        title: window.siyuan.languages.unlockEncryptedNotebook.replace("${x}", escapeHtml(name)),
        value: "",
        type: "password",
        placeholder: window.siyuan.languages.masterPassword,
        description: window.siyuan.languages.encryptedNotebookRiskTip,
        awaitConfirm: true,
        onConfirm: async (password, dialog) => {
            const inputElement = dialog.element.querySelector<HTMLInputElement>("[data-dialog-input]");
            const confirmElement = dialog.element.querySelector<HTMLButtonElement>("[data-input-confirm]");
            if (!password) {
                return false;
            }
            confirmElement.disabled = true;
            // 原子化解锁并挂载：UnlockBox 成功后立即 Mount，Mount 失败则后端自动 LockBox 回滚，避免 DEK 残留
            const response = await fetchSyncPost("/api/notebook/unlockAndOpenNotebook", {
                notebook: notebookId,
                password
            });
            if (response.code === 0) {
                dialog.destroy();
                return true;
            } else {
                confirmElement.disabled = false;
                inputElement.value = "";
                if (isMobile()) dialog.focusWhenReady(() => inputElement);
                else inputElement.focus();
                return false;
            }
        },
    });
    dialog.element.setAttribute("data-key", dialogKey);
};
