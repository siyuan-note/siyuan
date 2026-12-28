import {isSameOriginAPIRequest, SIYUAN_APP_ID_HEADER} from "../../util/fetchAppId";
import {insertHTML} from "../util/insertHTML";
import {hideMessage, showMessage} from "../../dialog/message";
import {Constants} from "../../constants";
import {destroy} from "../util/destroy";
import {escapeHtml} from "../../util/escape";
import {attachLivePhotoVideo, getLivePhotoUploadPairs, ILivePhotoPair} from "./livePhotoPairs";
import {fetchSyncPost} from "../../util/fetch";
import {getEditorRange, getUndoFocusContext, restoreFocusContext} from "../util/selection";
import {pathPosix} from "../../util/pathName";
import {genAssetHTML, getAssetInsertType} from "../../asset/renderAssets";
import {hasClosestBlock, hasClosestByClassName} from "../util/hasClosest";
import {getContenteditableElement} from "../wysiwyg/getBlock";
import {scrollCenter} from "../../util/highlightById";
import {confirmDialog} from "../../dialog/confirmDialog";
import {filesize} from "filesize";
import {
    captureUploadDocument, createUploadInsertPosition, getAvailableUploadInsertRange,
    getUploadDocumentElement, isUploadDocumentAvailable
} from "./insertPosition";
import type {IUploadDocument, IUploadInsertPosition} from "./insertPosition";
import {
    type IAssetUploadEventContext,
    type IAssetUploadTask,
    prepareAssetUpload,
} from "./pluginEvent";
import {getAssetUploadResult, getAssetUploadSuccesses} from "./uploadResult";
import {AssetUploadHandlerTimeoutError, waitForUploadHandler} from "./uploadHandler";
import {getHostCapabilities} from "../../util/hostCapabilities";
import {isProtyleUploadDisabled} from "../runtimeCapabilities";

interface FileWithPath extends File {
    path: string;
}

export interface IUploadInsertOptions {
    document?: IUploadDocument;
    htmlAsIframe?: boolean;
    insertPosition?: IUploadInsertPosition;
    source?: TAssetUploadSource;
    target?: TAssetUploadTarget;
    position?: IAssetUploadPosition;
    /** 目标消费方要求的文件数量。 */
    requiredFileCount?: number;
    /** 目标消费方支持的输入类型。 */
    allowedInputKinds?: Array<IAssetUploadInput["kind"]>;
    /** 本机 HTML 粘贴需要沿用内核的敏感路径校验。 */
    fromHTMLPaste?: boolean;
    /** 原始文件对象随插件链排序，关联只依据实际上传索引及成功返回的路径。 */
    livePhotoPairs?: ILivePhotoPair[];
}

export class Upload {
    public element: HTMLElement;
    public isUploading: boolean;

    constructor() {
        this.isUploading = false;
        this.element = document.createElement("div");
        this.element.className = "protyle-upload";
    }
}

const validateFile = (protyle: IProtyle, files: File[]) => {
    const uploadFileList = [];
    const rejected: IAssetUploadRejection[] = [];
    let errorTip = "";
    let uploadingStr = "";

    for (let iMax = files.length, i = 0; i < iMax; i++) {
        const file = files[i];
        let validate = true;
        const reasons: TAssetUploadRejectionReason[] = [];

        if (!file.name) {
            errorTip += `<li>${window.siyuan.languages.nameEmpty}</li>`;
            validate = false;
            reasons.push("name-empty");
        }

        if (file.size > protyle.options.upload.max) {
            errorTip += `<li>${escapeHtml(file.name)} ${window.siyuan.languages.over} ${protyle.options.upload.max / 1024 / 1024}M</li>`;
            validate = false;
            reasons.push("size-limit");
        }

        const lastIndex = file.name.lastIndexOf(".");
        const fileExt = lastIndex === -1 ? "" : file.name.substr(lastIndex);
        const filename = lastIndex === -1 ? file.name : (protyle.options.upload.filename(file.name.substr(0, lastIndex)) + fileExt);

        if (protyle.options.upload.accept) {
            const isAccept = protyle.options.upload.accept.split(",").some((item) => {
                const type = item.trim();
                if (type.indexOf(".") === 0) {
                    if (fileExt.toLowerCase() === type.toLowerCase()) {
                        return true;
                    }
                } else {
                    if (file.type.split("/")[0] === type.split("/")[0]) {
                        return true;
                    }
                }
                return false;
            });

            if (!isAccept) {
                errorTip += `<li>${escapeHtml(file.name)} ${window.siyuan.languages.fileTypeError}</li>`;
                validate = false;
                reasons.push("type-not-accepted");
            }
        }

        if (validate) {
            uploadFileList.push(file);
            uploadingStr += `<li>${escapeHtml(filename)} ${window.siyuan.languages.uploading}</li>`;
        } else {
            rejected.push({index: i, name: file.name, reasons});
        }
    }
    let msgId;
    if (errorTip !== "" || uploadingStr !== "") {
        msgId = showMessage(`<ul>${errorTip}${uploadingStr}</ul>`, -1);
    }

    return {files: uploadFileList, rejected, msgId};
};

const genUploadedLabel = async (responseText: string, protyle: IProtyle, options?: IUploadInsertOptions, input?: IAssetUploadInput) => {
    const response = JSON.parse(responseText);
    let errorTip = "";

    if (response.code === 1) {
        errorTip = `${escapeHtml(String(response.msg))}`;
    }

    if (response.data.errFiles && response.data.errFiles.length > 0) {
        errorTip = `<ul><li>${errorTip}</li>`;
        response.data.errFiles.forEach((data: string) => {
            const lastIndex = data.lastIndexOf(".");
            const filename = lastIndex === -1 ? data : (protyle.options.upload.filename(data.substr(0, lastIndex)) + data.substr(lastIndex));
            errorTip += `<li>${escapeHtml(filename)} ${window.siyuan.languages.uploadError}</li>`;
        });
        errorTip += "</ul>";
    }

    if (errorTip) {
        showMessage(errorTip);
    }
    if ((options?.target || "editor") !== "editor") {
        return;
    }
    let insertBlock = true;
    const range = getUploadInsertRange(protyle, options?.insertPosition);
    if (!range) {
        showMessage(window.siyuan.languages.uploadInsertTargetUnavailable);
        return;
    }
    if (range.toString() === "" && range.startContainer.nodeType === 3 && protyle.toolbar.getCurrentType(range).length > 0) {
        // 防止链接插入其他元素中 https://ld246.com/article/1676003478664
        range.setEndAfter(range.startContainer.parentElement);
        range.collapse(false);
    }
    let successes = getAssetUploadSuccesses(response.data, input);
    const livePhotos = options?.livePhotoPairs && input?.kind === "files" ?
        getLivePhotoUploadPairs(options.livePhotoPairs, input.files, successes) : undefined;
    if (livePhotos) {
        successes = successes.filter(item => !livePhotos.hidden.has(item.index));
        if (livePhotos.incomplete) {
            showMessage(window.siyuan.languages.livePhotoPairUnavailable);
        }
    }
    // https://github.com/siyuan-note/siyuan/issues/7624
    const nodeElement = hasClosestBlock(range.startContainer);
    if (nodeElement) {
        if (nodeElement.classList.contains("table") || hasClosestByClassName(range.startContainer, "callout-title")) {
            insertBlock = false;
        } else {
            const editableElement = getContenteditableElement(nodeElement);
            if (editableElement && nodeElement.classList.contains("p") &&
                (editableElement.textContent !== "" || successes.length < 2)) {
                insertBlock = false;
            }
        }
    }
    let successFileText = "";
    // 插入多个资源文件时按文件名自然升序排列 Use natural ascending order when inserting multiple assets https://github.com/siyuan-note/siyuan/issues/14643
    successes.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}) || a.index - b.index);
    let hasImage = false;
    successes.forEach((success, index) => {
        const extension = pathPosix().extname(success.name).toLowerCase();
        const type = getAssetInsertType(extension, protyle, nodeElement);
        const filename = protyle.options.upload.filename(success.name);
        const name = filename.substring(0, filename.length - extension.length);
        hasImage = Constants.SIYUAN_ASSETS_IMAGE.includes(type);
        let label = genAssetHTML(type, success.path, name, filename,
            getHostCapabilities().localFileSystem && options?.htmlAsIframe,
            success.path.startsWith("assets/") ? window.siyuan.config.editor.uploadImgMaxWidthPercent : 0);
        if (hasImage && livePhotos?.videos.has(success.index)) {
            label = attachLivePhotoVideo(label, livePhotos.videos.get(success.index));
        }
        successFileText += label;
        if (!Constants.SIYUAN_ASSETS_AUDIO.includes(type) && !Constants.SIYUAN_ASSETS_VIDEO.includes(type) &&
            successes.length - 1 !== index) {
            if (nodeElement && nodeElement.classList.contains("table")) {
                successFileText += "<br>";
            } else if (insertBlock) {
                successFileText += "\n\n";
            } else {
                successFileText += "\n";
            }
        }
    });

    // 避免插入代码块中，其次因为都要独立成块 https://github.com/siyuan-note/siyuan/issues/7607
    if (options?.insertPosition) {
        protyle.toolbar.range = range;
        insertHTML(successFileText, protyle, insertBlock, true);
    } else {
        insertHTML(successFileText, protyle, insertBlock);
    }
    // 粘贴图片后定位不准确 https://github.com/siyuan-note/siyuan/issues/13336
    setTimeout(() => {
        scrollCenter(protyle, undefined, "nearest", "smooth");
    }, hasImage ? 0 : Constants.TIMEOUT_LOAD);
};

export const getUploadInsertRange = (protyle: IProtyle, position?: IUploadInsertPosition) => {
    return getAvailableUploadInsertRange(protyle.wysiwyg.element, position, context => {
        if (restoreFocusContext(protyle, context)) {
            return getEditorRange(protyle.wysiwyg.element).cloneRange();
        }
    });
};

interface IAssetUploadCallbacks {
    isTargetAvailable(): boolean;
    success(responseText: string, response: IWebSocketData | undefined,
            input: IAssetUploadInput,
            result: Omit<IAssetUploadResult, "requestId" | "input">): void | PromiseLike<void>;
    formatResponse?: (responseText: string, input: IAssetUploadInput) => string;
    complete?: (succeeded: boolean, result?: Omit<IAssetUploadResult, "requestId" | "input">) => void;
    reset?: () => void;
}

const getAssetUploadContext = (options?: IUploadInsertOptions): IAssetUploadEventContext => {
    const target = options?.target || "editor";
    return {
        source: options?.source || "programmatic",
        target,
        position: options?.position,
        requiredFileCount: options?.requiredFileCount ?? (target === "background" ? 1 : undefined),
        allowedInputKinds: options?.allowedInputKinds,
    };
};

const captureUploadInsertPosition = (protyle: IProtyle, options?: IUploadInsertOptions): IUploadInsertOptions => {
    const result = {...options, document: options?.document || captureUploadDocument(protyle)};
    if ((result.target || "editor") !== "editor" || result.insertPosition) {
        return result;
    }
    let range = protyle.toolbar?.range;
    if (!range || !protyle.wysiwyg.element.contains(range.startContainer) ||
        !protyle.wysiwyg.element.contains(range.endContainer)) {
        range = getEditorRange(protyle.wysiwyg.element);
    }
    if (range && protyle.wysiwyg.element.contains(range.startContainer) &&
        protyle.wysiwyg.element.contains(range.endContainer)) {
        result.insertPosition = createUploadInsertPosition(range,
            getUndoFocusContext(protyle.wysiwyg.element, range, true));
    }
    return result;
};

const getErrorMessage = (error: unknown) => {
    if (error instanceof Error && error.message) {
        return error.message;
    }
    return typeof error === "string" ? error : "";
};

const finishCallbacks = (callbacks: IAssetUploadCallbacks, succeeded: boolean,
                         result?: Omit<IAssetUploadResult, "requestId" | "input">) => {
    try {
        callbacks.complete?.(succeeded, result);
    } catch (error) {
        console.error(error);
    }
    try {
        callbacks.reset?.();
    } catch (error) {
        console.error(error);
    }
};

const finishUpload = (task: IAssetUploadTask | undefined, callbacks: IAssetUploadCallbacks,
                      result: Omit<IAssetUploadResult, "requestId" | "input">) => {
    if (task && !task.complete(result)) {
        return;
    }
    finishCallbacks(callbacks, result.status === "success", result);
};

const finishSuccessfulUpload = (task: IAssetUploadTask | undefined, callbacks: IAssetUploadCallbacks,
                                responseText: string, response: IWebSocketData | undefined,
                                input: IAssetUploadInput,
                                result: Omit<IAssetUploadResult, "requestId" | "input">) => {
    if (task && !task.complete(result)) {
        return;
    }
    try {
        // 完成通知可能触发插件切换文档，消费结果前再次核验原目标。
        if (!callbacks.isTargetAvailable()) {
            showMessage(window.siyuan.languages.uploadInsertTargetUnavailable);
            return;
        }
        const callbackResult = callbacks.success(responseText, response, input, result);
        if (callbackResult && typeof callbackResult.then === "function") {
            void Promise.resolve(callbackResult).catch(error => {
                console.error(error);
                try {
                    showMessage(getErrorMessage(error) || window.siyuan.languages.uploadError);
                } catch (messageError) {
                    console.error(messageError);
                }
            });
        }
    } catch (error) {
        console.error(error);
        try {
            showMessage(getErrorMessage(error) || window.siyuan.languages.uploadError);
        } catch (messageError) {
            console.error(messageError);
        }
    } finally {
        finishCallbacks(callbacks, result.status === "success", result);
    }
};

const uploadPreparedLocalFiles = (input: Extract<IAssetUploadInput, { kind: "local-files" }>,
                                  protyle: IProtyle, isUpload: boolean, callbacks: IAssetUploadCallbacks,
                                  task?: IAssetUploadTask, options?: IUploadInsertOptions) => {
    if (!getHostCapabilities().localFileSystem) {
        finishUpload(task, callbacks, {status: "canceled"});
        return;
    }
    let msg = "";
    const assetPaths: string[] = [];
    input.files.forEach(item => {
        if (item.size && Constants.SIZE_UPLOAD_TIP_SIZE <= item.size) {
            msg += window.siyuan.languages.uploadFileTooLarge.replace("${x}", escapeHtml(item.path)).replace("${y}", filesize(item.size, {standard: "iec"})) + "<br>";
        }
        assetPaths.push(item.path);
    });

    const upload = () => {
        void (async () => {
            let msgId: string | undefined;
            try {
                if (!callbacks.isTargetAvailable()) {
                    finishUpload(task, callbacks, {status: "canceled"});
                    return;
                }
                msgId = showMessage(window.siyuan.languages.uploading, 0);
                const response = await fetchSyncPost("/api/asset/insertLocalAssets", {
                    assetPaths,
                    isUpload,
                    id: options.document.rootID,
                    fromHTMLPaste: options?.fromHTMLPaste,
                });
                hideMessage(msgId);
                const detached = !document.body.contains(getUploadDocumentElement(protyle, options.document));
                if (detached) {
                    destroy(protyle);
                }
                if (!response.data?.succMap) {
                    finishUpload(task, callbacks, {
                        status: "failed",
                        error: String(response.msg || ""),
                    });
                    return;
                }
                let tip = "";
                getAssetUploadSuccesses(response.data).forEach(success => {
                    if (success.path.startsWith("file:")) {
                        tip += success.name + ", ";
                    }
                });
                if (tip) {
                    showMessage(window.siyuan.languages.dndFolderTip.replace("${x}",
                        `<b>${escapeHtml(tip.substring(0, tip.length - 2))}</b>`));
                }
                const responseText = JSON.stringify(response);
                const result = getAssetUploadResult(responseText, input);
                if (result.status === "failed" || detached) {
                    finishUpload(task, callbacks, result);
                } else {
                    finishSuccessfulUpload(task, callbacks, responseText, response, input, result);
                }
            } catch (error) {
                const errorMessage = getErrorMessage(error);
                finishUpload(task, callbacks, {status: "failed", error: errorMessage});
                try {
                    if (msgId) {
                        hideMessage(msgId);
                    }
                    showMessage(errorMessage || window.siyuan.languages["_kernel"][28]);
                } catch (messageError) {
                    console.error(messageError);
                }
            }
        })();
    };
    // 没有超限提示时不必打断用户，直接开始上传
    if (!msg) {
        upload();
        return;
    }
    confirmDialog({
        titleIcon: "iconUpload",
        title: window.siyuan.languages.upload,
        text: msg,
        confirm: upload,
        cancel: () => {
            finishUpload(task, callbacks, {status: "canceled"});
        },
    });
};

const uploadPreparedFiles = (input: Extract<IAssetUploadInput, { kind: "files" }>, protyle: IProtyle,
                             callbacks: IAssetUploadCallbacks, task: IAssetUploadTask, options: IUploadInsertOptions) => {
    const fileList = input.files;
    if (protyle.options.upload.handler) {
        const finishHandler = (result: string | null) => {
            if (typeof result === "string") {
                showMessage(result);
                finishUpload(task, callbacks, {status: "failed", error: result});
                return;
            }
            finishUpload(task, callbacks, {status: "success", acceptedInput: input});
        };
        const failHandler = (error: unknown) => {
            if (task.signal.aborted && !(error instanceof AssetUploadHandlerTimeoutError)) {
                finishUpload(task, callbacks, {status: "canceled"});
                return;
            }
            const errorMessage = getErrorMessage(error);
            finishUpload(task, callbacks, {status: "failed", error: errorMessage});
            showMessage(errorMessage || window.siyuan.languages.uploadError);
        };
        try {
            const handlerResult = protyle.options.upload.handler(fileList, {signal: task.signal});
            if (typeof handlerResult === "string" || handlerResult === null || handlerResult === undefined) {
                finishHandler(handlerResult as string | null);
            } else {
                void waitForUploadHandler(handlerResult, task.signal, undefined,
                    error => task.abort(error)).then(finishHandler, failHandler);
            }
        } catch (error) {
            failHandler(error);
        }
        return;
    }

    if (!protyle.options.upload.url || !protyle.upload) {
        showMessage("please config: options.upload.url");
        finishUpload(task, callbacks, {status: "failed"});
        return;
    }

    if (protyle.options.upload.validate) {
        const isValidate = protyle.options.upload.validate(fileList);
        if (typeof isValidate === "string") {
            showMessage(isValidate);
            finishUpload(task, callbacks, {status: "failed", error: isValidate});
            return;
        }
    }
    const validateResult = validateFile(protyle, fileList);
    if (validateResult.files.length === 0) {
        finishUpload(task, callbacks, {
            status: "failed",
            acceptedInput: {kind: "files", files: []},
            rejected: validateResult.rejected,
        });
        return;
    }
    const uploadedInput: IAssetUploadInput = {kind: "files", files: validateResult.files};

    const formData = new FormData();
    const extraData = protyle.options.upload.extraData;
    for (const key of Object.keys(extraData)) {
        formData.append(key, extraData[key]);
    }
    let msg = "";
    for (let i = 0, iMax = validateResult.files.length; i < iMax; i++) {
        formData.append(protyle.options.upload.fieldName, validateResult.files[i]);
        if (Constants.SIZE_UPLOAD_TIP_SIZE <= validateResult.files[i].size) {
            msg += window.siyuan.languages.uploadFileTooLarge.replace("${x}", escapeHtml(validateResult.files[i].name)).replace("${y}", filesize(validateResult.files[i].size, {standard: "iec"})) + "<br>";
        }
    }
    if (protyle.lite && !options.document.rootID) {
        formData.append("assetsDirPath", "/assets/");
    } else {
        formData.append("id", options.document.rootID);
    }
    const upload = () => {
        try {
            if (!callbacks.isTargetAvailable()) {
                hideMessage(validateResult.msgId);
                finishUpload(task, callbacks, {status: "canceled"});
                return;
            }
            const xhr = new XMLHttpRequest();
            xhr.open("POST", protyle.options.upload.url);
            if (isSameOriginAPIRequest(protyle.options.upload.url, document.baseURI, location.origin)) {
                xhr.setRequestHeader(SIYUAN_APP_ID_HEADER, Constants.SIYUAN_APPID);
            }
            if (protyle.options.upload.token) {
                xhr.setRequestHeader("X-Upload-Token", protyle.options.upload.token);
            }
            if (protyle.options.upload.withCredentials) {
                xhr.withCredentials = true;
            }

            protyle.upload.isUploading = true;
            xhr.onreadystatechange = () => {
                if (xhr.readyState !== XMLHttpRequest.DONE) {
                    return;
                }
                try {
                    protyle.upload.isUploading = false;
                    hideMessage(validateResult.msgId);
                    const detached = !document.body.contains(getUploadDocumentElement(protyle, options.document));
                    if (detached) {
                        // 网络较慢时，页签已经关闭
                        destroy(protyle);
                    }
                    if (xhr.status === 200) {
                        let responseText = xhr.responseText;
                        if (callbacks.formatResponse) {
                            responseText = callbacks.formatResponse(responseText, uploadedInput);
                        }
                        let response: IWebSocketData;
                        try {
                            response = JSON.parse(responseText);
                        } catch (error) {
                            response = undefined;
                        }
                        const result = getAssetUploadResult(responseText, uploadedInput, validateResult.rejected);
                        if (detached) {
                            finishUpload(task, callbacks, result);
                        } else {
                            finishSuccessfulUpload(task, callbacks, responseText, response, uploadedInput, result);
                        }
                    } else if (xhr.status === 0) {
                        showMessage(window.siyuan.languages["_kernel"][28]);
                        finishUpload(task, callbacks, {status: "failed"});
                    } else {
                        if (protyle.options.upload.error) {
                            protyle.options.upload.error(xhr.responseText);
                        } else {
                            showMessage(xhr.responseText);
                        }
                        finishUpload(task, callbacks, {status: "failed", error: xhr.responseText});
                    }
                } catch (error) {
                    const errorMessage = getErrorMessage(error);
                    console.error(error);
                    finishUpload(task, callbacks, {status: "failed", error: errorMessage});
                    showMessage(errorMessage || window.siyuan.languages.uploadError);
                } finally {
                    protyle.upload.element.style.display = "none";
                }
            };
            xhr.upload.onprogress = (event: ProgressEvent) => {
                if (!event.lengthComputable) {
                    return;
                }
                const progress = event.loaded / event.total * 100;
                protyle.upload.element.style.display = "block";
                const progressBar = protyle.upload.element;
                progressBar.style.width = progress + "%";
            };
            xhr.send(formData);
        } catch (error) {
            const errorMessage = getErrorMessage(error);
            finishUpload(task, callbacks, {status: "failed", error: errorMessage});
            try {
                protyle.upload.isUploading = false;
                hideMessage(validateResult.msgId);
                showMessage(errorMessage || window.siyuan.languages.uploadError);
            } catch (messageError) {
                console.error(messageError);
            }
        }
    };
    // 没有超限提示时不必打断用户，直接开始上传
    if (!msg) {
        upload();
        return;
    }
    confirmDialog({
        titleIcon: "iconUpload",
        title: window.siyuan.languages.upload,
        text: msg,
        confirm: upload,
        cancel: () => {
            try {
                hideMessage(validateResult.msgId);
            } catch (error) {
                console.error(error);
            } finally {
                finishUpload(task, callbacks, {status: "canceled"});
            }
        },
    });
};

const startPreparedAssetUpload = (prepared: Awaited<ReturnType<typeof prepareAssetUpload>>, protyle: IProtyle,
                                  callbacks: IAssetUploadCallbacks, options: IUploadInsertOptions) => {
    if (prepared.state !== "ready") {
        finishCallbacks(callbacks, false);
        if (prepared.state === "failed") {
            showMessage(prepared.error || window.siyuan.languages.uploadError);
        }
        return;
    }
    try {
        prepared.task.startUpload(prepared.task.input.kind === "files" && Boolean(protyle.options.upload.handler));
        if (prepared.task.input.files.length === 0) {
            finishUpload(prepared.task, callbacks, {status: "canceled"});
            return;
        }
        if (!callbacks.isTargetAvailable()) {
            finishUpload(prepared.task, callbacks, {status: "canceled"});
            return;
        }
        if (prepared.task.input.kind === "files") {
            const files = prepared.task.input.files;
            if (options.livePhotoPairs?.some(pair =>
                !files.includes(pair.photo) || !files.includes(pair.video))) {
                finishUpload(prepared.task, callbacks, {status: "failed", error: window.siyuan.languages.livePhotoPairUnavailable});
                showMessage(window.siyuan.languages.livePhotoPairUnavailable);
                return;
            }
            uploadPreparedFiles(prepared.task.input, protyle, callbacks, prepared.task, options);
        } else {
            uploadPreparedLocalFiles(prepared.task.input, protyle, true, callbacks, prepared.task, options);
        }
    } catch (error) {
        const errorMessage = getErrorMessage(error);
        console.error(error);
        finishUpload(prepared.task, callbacks, {status: "failed", error: errorMessage});
        showMessage(errorMessage || window.siyuan.languages.uploadError);
    }
};

const startAssetUpload = (input: IAssetUploadInput, protyle: IProtyle, options: IUploadInsertOptions,
                          callbacks: IAssetUploadCallbacks) => {
    try {
        if (!callbacks.isTargetAvailable()) {
            finishCallbacks(callbacks, false);
            return;
        }
        const prepared = prepareAssetUpload({
            plugins: [...(protyle.app?.plugins || [])],
            protyle,
            input,
            context: getAssetUploadContext(options),
        });
        if (prepared instanceof Promise) {
            void prepared.then(result => startPreparedAssetUpload(result, protyle, callbacks, options)).catch(error => {
                console.error(error);
                finishCallbacks(callbacks, false);
                showMessage(getErrorMessage(error) || window.siyuan.languages.uploadError);
            });
        } else {
            startPreparedAssetUpload(prepared, protyle, callbacks, options);
        }
    } catch (error) {
        console.error(error);
        finishCallbacks(callbacks, false);
        showMessage(getErrorMessage(error) || window.siyuan.languages.uploadError);
    }
};

export const uploadStandaloneAssetFiles = async (files: File[], options: {
    source: TAssetUploadSource;
    target: TAssetUploadTarget;
    requiredFileCount?: number;
    extraData?: Record<string, string | Blob>;
}) => {
    const prepared = await prepareAssetUpload({
        plugins: [...(window.siyuan.ws?.app?.plugins || [])],
        input: {kind: "files", files},
        context: {
            source: options.source,
            target: options.target,
            requiredFileCount: options.requiredFileCount,
            allowedInputKinds: ["files"],
        },
    });
    if (prepared.state !== "ready") {
        if (prepared.state === "failed") {
            showMessage(prepared.error || window.siyuan.languages.uploadError);
        }
        return;
    }
    prepared.task.startUpload();
    if (prepared.task.input.kind !== "files" || prepared.task.input.files.length === 0) {
        prepared.task.complete({status: "canceled"});
        return;
    }
    const input = prepared.task.input;
    const formData = new FormData();
    input.files.forEach(file => formData.append("file[]", file));
    Object.entries(options.extraData || {}).forEach(([key, value]) => formData.append(key, value));
    try {
        const response = await fetchSyncPost(Constants.UPLOAD_ADDRESS, formData);
        const responseText = JSON.stringify(response);
        const result = getAssetUploadResult(responseText, input);
        prepared.task.complete(result);
        if (getAssetUploadSuccesses(response.data).length === 0) {
            return;
        }
        return response;
    } catch (error) {
        const errorMessage = getErrorMessage(error);
        prepared.task.complete({status: "failed", error: errorMessage});
        showMessage(errorMessage || window.siyuan.languages.uploadError);
    }
};

export const uploadLocalFiles = (files: ILocalFiles[], protyle: IProtyle, isUpload: boolean,
                                 options?: IUploadInsertOptions, successCB?: (response: IWebSocketData,
                                     result: Omit<IAssetUploadResult, "requestId" | "input">) => void,
                                 completeCB?: IAssetUploadCallbacks["complete"]) => {
    if (isProtyleUploadDisabled(protyle)) {
        completeCB?.(false);
        return;
    }
    const uploadOptions = captureUploadInsertPosition(protyle, options);
    const callbacks: IAssetUploadCallbacks = {
        isTargetAvailable: () => isUploadDocumentAvailable(protyle, uploadOptions.document),
        success(responseText, response, _input, result) {
            if (successCB) {
                return successCB(response, result);
            } else {
                return genUploadedLabel(responseText, protyle, uploadOptions, _input);
            }
        },
        complete: completeCB,
    };
    const input: IAssetUploadInput = {kind: "local-files", files: Array.from(files)};
    if (!isUpload) {
        uploadPreparedLocalFiles(input, protyle, false, callbacks, undefined, uploadOptions);
        return;
    }
    const linkedFiles = input.files.filter(item => {
        const name = item.path.split(/[\\/]/).pop() || "";
        return item.isDir || item.size === 0 && !name.includes(".");
    });
    const assetFiles = input.files.filter(item => !linkedFiles.includes(item));
    if (linkedFiles.length > 0) {
        uploadPreparedLocalFiles({kind: "local-files", files: linkedFiles}, protyle, false, {
            isTargetAvailable: callbacks.isTargetAvailable,
            success: callbacks.success,
            complete: assetFiles.length === 0 ? callbacks.complete : undefined,
            reset: assetFiles.length === 0 ? callbacks.reset : undefined,
        }, undefined, uploadOptions);
    }
    if (assetFiles.length > 0) {
        startAssetUpload({kind: "local-files", files: assetFiles}, protyle, uploadOptions, callbacks);
    }
};

export const uploadFiles = (protyle: IProtyle, files: FileList | DataTransferItemList | File[], element?: HTMLInputElement,
                            successCB?: (res: string,
                                result: Omit<IAssetUploadResult, "requestId" | "input">) => void,
                            completeCB?: (succeeded: boolean) => void,
                            options?: IUploadInsertOptions) => {
    if (isProtyleUploadDisabled(protyle)) {
        completeCB?.(false);
        if (element) {
            element.value = "";
        }
        return;
    }
    const uploadOptions = captureUploadInsertPosition(protyle, options);
    let fileList: File[] = [];
    for (let i = 0; i < files.length; i++) {
        let fileItem = files[i];
        if (fileItem instanceof DataTransferItem) {
            fileItem = fileItem.getAsFile();
        }
        if (!fileItem) {
            continue;
        }
        if (0 === fileItem.size && "" === fileItem.type && -1 === fileItem.name.indexOf(".")) {
            // 文件夹
            uploadLocalFiles([{
                path: (fileItem as FileWithPath).path,
                size: null,
                isDir: true,
            }], protyle, false, uploadOptions);
        } else {
            fileList.push(fileItem);
        }
    }

    if (!protyle.options.upload.handler && protyle.options.upload.file) {
        try {
            fileList = protyle.options.upload.file(fileList);
        } catch (error) {
            const errorMessage = getErrorMessage(error);
            showMessage(errorMessage || window.siyuan.languages.uploadError);
            completeCB?.(false);
            if (element) {
                element.value = "";
            }
            return;
        }
    }

    if (fileList.length === 0) {
        completeCB?.(false);
        if (element) {
            element.value = "";
        }
        return;
    }

    const callbacks: IAssetUploadCallbacks = {
        isTargetAvailable: () => isUploadDocumentAvailable(protyle, uploadOptions.document),
        success(responseText, response, input, result) {
            if (protyle.options.upload.success) {
                return protyle.options.upload.success(protyle.wysiwyg.element, responseText);
            } else if (successCB) {
                return successCB(responseText, result);
            } else {
                return genUploadedLabel(responseText, protyle, uploadOptions, input);
            }
        },
        formatResponse: !protyle.options.upload.success && !successCB && protyle.options.upload.format ?
            (responseText, input) => input.kind === "files" ?
                protyle.options.upload.format(input.files, responseText) : responseText : undefined,
        complete: completeCB,
        reset() {
            if (element) {
                element.value = "";
            }
        },
    };
    startAssetUpload({kind: "files", files: fileList}, protyle, uploadOptions, callbacks);
};
