import {getDocTreeItem} from "../layout/dock/docTree/rowData";
import {BlockPanel} from "./Panel";
import {isAbove} from "../util/zIndex";
import {hasClosestByAttribute, hasClosestByClassName,} from "../protyle/util/hasClosest";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {controlTooltip, hideTooltip, isInteractiveTooltipTarget, showTooltip} from "../dialog/tooltip";
import {isEncryptedBox, isLocalPath, parseSiYuanUriInfo} from "../util/pathName";
import type {App} from "../index";
import {Constants} from "../constants";
import {getCellText} from "../protyle/render/av/cell";
import {
    hasAVCellContentOverflow,
    shouldMeasureAVCellContentOverflow,
} from "../protyle/render/av/cellOverflow";
import {isTouchDevice} from "../util/functions";
import {escapeAriaLabel, escapeHtml, escapeLessThans, escapeHtmlTextAndAttr} from "../util/escape";
import {isListItemActionElement} from "../protyle/wysiwyg/listContext";
import {getImageTooltip} from "../protyle/render/imageTooltip";
import {getImageOCRResult} from "../asset/imageOCRStatus";
import type {ImageOCRTextData} from "../types/api";
import {
    cancelPendingPopover,
    getPopoverGeneration,
    isPopoverMenuBlocked,
    setPopoverCancellationHandler,
} from "./popoverLifecycle";
import {isBlockPanelTargetAvailable} from "./panelOwnership";
import {isTouchHoverInput} from "../util/hoverInput";
import {sanitizeInlineMemoContent} from "../protyle/util/inlineMemo";
/// #if !MOBILE
import {getInstanceById} from "../layout/util";
import {Editor} from "../editor";
import {Tab} from "../layout/Tab";
/// #endif

let popoverTargetElement: HTMLElement;
let popoverGeneration = 0;
const popoverInteractions = new Set<HTMLElement>();

const isPopoverSuspended = () => window.siyuan.dragElement || document.onmousemove || popoverInteractions.size > 0;

export const suspendBlockPopover = (root: HTMLElement, event: PointerEvent) => {
    popoverInteractions.add(root);
    popoverGeneration++;
    cancelPendingPopover(false);
    tooltipAbortController?.abort();
    tooltipAbortController = null;
    hideTooltip();
    if (window.siyuan.menus) {
        hidePopover(event, root);
    }
    return () => popoverInteractions.delete(root);
};

const getPopoverNotebookId = () => {
    const notebookId = getDocTreeItem(popoverTargetElement)?.notebookId || popoverTargetElement?.closest("[data-notebook-id]")?.getAttribute("data-notebook-id") || "";
    return isEncryptedBox(notebookId) ? notebookId : "";
};
// 异步获取信息后再显示 tooltip，鼠标已移走时需中断请求 https://github.com/siyuan-note/siyuan/issues/14823
let tooltipAbortController: AbortController | null = null;
export const initBlockPopover = (app: App) => {
    let timeout: number;
    let timeoutHide: number;
    let penTimeout: number;
    let penTimeoutHide: number;
    const cancelPopoverTimers = () => {
        clearTimeout(timeout);
        clearTimeout(timeoutHide);
        clearTimeout(penTimeout);
        clearTimeout(penTimeoutHide);
    };
    let waitForMove = false;
    let pointerX: number;
    let pointerY: number;
    setPopoverCancellationHandler(requireMove => {
        cancelPopoverTimers();
        if (requireMove) {
            waitForMove = true;
        }
    });
    const cancelOnPress = (event: MouseEvent) => {
        if (event.type !== "contextmenu") {
            pointerX = event.clientX;
            pointerY = event.clientY;
        }
        cancelPendingPopover();
    };
    document.addEventListener("pointerdown", (event) => {
        cancelOnPress(event);
        // 按下时也会取消延迟隐藏，需在开始选字前按当前位置判断是否关闭浮窗。
        if (event.pointerType === "mouse" && event.button === 0 && window.siyuan.menus && window.siyuan.blockPanels.length > 0) {
            hidePopover(event);
        }
    }, {capture: true, passive: true});
    document.addEventListener("mousedown", cancelOnPress, {capture: true, passive: true});
    document.addEventListener("contextmenu", cancelOnPress, {capture: true, passive: true});
    /// #if !MOBILE
    document.addEventListener("click", (event: MouseEvent & {target: HTMLElement}) => {
        if (!isTouchHoverInput() || event.button !== 0 || !(event.target instanceof Element) ||
            !window.siyuan.config || !window.siyuan.menus) {
            return;
        }
        const counter = hasClosestByClassName(event.target, "protyle-attr--refcount") ||
            hasClosestByClassName(event.target, "counter");
        if (!counter || (!counter.classList.contains("protyle-attr--refcount") &&
            counter.parentElement?.getAttribute("data-type") !== "navigation-file")) {
            return;
        }
        if (getTarget(event, false)) {
            event.preventDefault();
            event.stopPropagation();
            cancelPopoverTimers();
            showPopover(app);
        }
    }, {capture: true});
    /// #endif
    document.addEventListener("pointermove", (event: PointerEvent & {target: HTMLElement}) => {
        const moved = pointerX !== event.clientX || pointerY !== event.clientY;
        pointerX = event.clientX;
        pointerY = event.clientY;
        if (!waitForMove || !moved || event.buttons !== 0 || event.pointerType === "touch" ||
            !window.siyuan.config || !window.siyuan.menus || isPopoverSuspended() ||
            isPopoverMenuBlocked(event.target)) {
            return;
        }
        waitForMove = false;
        const aElement = hasClosestByAttribute(event.target, "data-type", "a", true) ||
            hasClosestByClassName(event.target, "av__cell");
        if (event.pointerType === "pen" && window.JSAndroid) {
            if (window.siyuan.config.editor.floatWindowMode === 0 && !window.siyuan.shiftIsPressed) {
                penTimeout = window.setTimeout(() => {
                    if (getTarget(event, aElement)) {
                        showPopover(app, false, true);
                    }
                }, window.siyuan.config.editor.floatWindowDelay);
            }
        } else if (window.siyuan.config.editor.floatWindowMode === 0 && !window.siyuan.shiftIsPressed) {
            timeout = window.setTimeout(() => {
                if (getTarget(event, aElement) && !isTouchDevice()) {
                    showPopover(app, false, true);
                }
            }, window.siyuan.config.editor.floatWindowDelay);
        }
    }, {capture: true, passive: true});
    let lastPointerMoveLogTime = 0;
    const logAndroidInputEvent = (event: MouseEvent | PointerEvent) => {
        if (!window.JSAndroid?.logInputEvent) {
            return;
        }
        const target = event.target instanceof Element ? event.target : undefined;
        const pointerEvent = event as PointerEvent;
        const targetClasses = target?.getAttribute("class")?.trim().split(/\s+/).slice(0, 4).join(".") || "";
        const targetDetails = target ? [
            target.tagName.toLowerCase(),
            target.getAttribute("data-type") ? `data-type=${target.getAttribute("data-type")}` : "",
            targetClasses ? `class=${targetClasses}` : "",
        ].filter(Boolean).join(" ") : "unknown";
        window.JSAndroid.logInputEvent([
            `type=${event.type}`,
            `pointerType=${pointerEvent.pointerType || "unavailable"}`,
            `buttons=${event.buttons}`,
            `button=${event.button}`,
            `pressure=${typeof pointerEvent.pressure === "number" ? pointerEvent.pressure : "unavailable"}`,
            `primary=${typeof pointerEvent.isPrimary === "boolean" ? pointerEvent.isPrimary : "unavailable"}`,
            `client=(${Math.round(event.clientX)},${Math.round(event.clientY)})`,
            `target=${targetDetails}`,
            `touchDevice=${isTouchDevice()}`,
            `floatWindowMode=${window.siyuan.config?.editor.floatWindowMode ?? "unavailable"}`,
        ].join(", "));
    };
    // 编辑器内容块引用/backlinks/tag/bookmark/套娃中使用
    document.addEventListener("mouseover", (event: MouseEvent & { target: HTMLElement, path: HTMLElement[] }) => {
        logAndroidInputEvent(event);
        if (isTouchHoverInput() && isInteractiveTooltipTarget(event.target)) {
            cancelPopoverTimers();
            tooltipAbortController?.abort();
            tooltipAbortController = null;
            return;
        }
        if (!waitForMove) {
            pointerX = event.clientX;
            pointerY = event.clientY;
        }
        if (isTouchHoverInput() || !window.siyuan.config || !window.siyuan.menus ||
            // 拖拽时禁止
            isPopoverSuspended()) {
            cancelPopoverTimers();
            tooltipAbortController?.abort();
            tooltipAbortController = null;
            hideTooltip();
            return;
        }
        // 鼠标进入新元素时中断上一轮尚未完成的 tooltip 信息请求
        if (tooltipAbortController) {
            tooltipAbortController.abort();
            tooltipAbortController = null;
        }
        const listItemActionElement = hasClosestByClassName(event.target, "protyle-action");
        const isListItemAction = isListItemActionElement(listItemActionElement);
        if (isListItemAction && ((listItemActionElement as HTMLElement).closest(".protyle")?.getAttribute("data-protyle-lite") === "true" ||
            (listItemActionElement as HTMLElement).closest(".protyle-lite-fragment"))) {
            hideTooltip();
            return;
        }
        const image = event.target instanceof HTMLImageElement && event.target.closest(".img") ? event.target : null;
        if (image?.closest("[data-flashcard-face], .card__v2-preview, .card__v2-image-preview-scroll")) {
            hideTooltip();
            return;
        }
        const shortcutElement = hasClosestByAttribute(event.target, "data-tooltip-shortcut", null);
        const aElement = image || (isListItemAction && listItemActionElement) ||
            hasClosestByAttribute(event.target, "data-type", "a", true) ||
            shortcutElement ||
            hasClosestByClassName(event.target, "ariaLabel") ||
            hasClosestByAttribute(event.target, "data-type", "tab-header") ||
            hasClosestByAttribute(event.target, "data-type", "inline-memo") ||
            hasClosestByClassName(event.target, "av__calc--ashow") ||
            hasClosestByAttribute(event.target, "data-type", "setRelationCell", true) ||
            hasClosestByClassName(event.target, "av__cell");
        if (aElement) {
            const hasShortcut = aElement === shortcutElement;
            const aElementParent = aElement.parentElement;
            let tooltipClass = "";
            let tooltipTarget = aElement as Element;
            let tooltipPositionOverride = isListItemAction ? "north" : undefined;
            let tip = image ? getImageTooltip(image) : isListItemAction ? window.siyuan.languages.listItemActionTip :
                hasShortcut ? controlTooltip(aElement) : aElement.getAttribute("aria-label") || "";
            const imagePath = image?.getAttribute("data-src") || image?.getAttribute("src") || "";
            if (image && !window.siyuan.isPublish && isLocalPath(imagePath) && !/[?&]box=/.test(imagePath) &&
                !isEncryptedBox(image.closest("[data-notebook-id]")?.getAttribute("data-notebook-id"))) {
                tooltipAbortController = new AbortController();
                const capturedController = tooltipAbortController;
                let size: string;
                let ocrResult: ImageOCRTextData;
                const updateImageTooltip = () => {
                    if (!capturedController.signal.aborted && image.isConnected &&
                        (image.getAttribute("data-src") || image.getAttribute("src")) === imagePath) {
                        showTooltip(getImageTooltip(image, size, ocrResult?.text, ocrResult?.failed), image, undefined, event);
                    }
                };
                const ocr = window.siyuan.config.ocr;
                if (imagePath.startsWith("assets/") && (ocr?.showText !== false || ocr?.showEmpty || ocr?.showError)) {
                    getImageOCRResult(imagePath).then(result => {
                        ocrResult = result;
                        updateImageTooltip();
                    });
                }
                fetchPost("/api/asset/statAsset", {path: imagePath}, (response) => {
                    if (capturedController.signal.aborted || !image.isConnected) {
                        return;
                    }
                    if (response.code === 0 && response.data) {
                        size = response.data.hSize;
                        updateImageTooltip();
                    }
                }, undefined, undefined, capturedController.signal);
            }
            if (aElement.classList.contains("av__cell") && !aElement.classList.contains("ariaLabel")) {
                if (aElement.classList.contains("av__cell--header")) {
                    const textElement = aElement.querySelector(".av__celltext");
                    const desc = aElement.getAttribute("data-desc");
                    if (textElement.scrollWidth > textElement.clientWidth + 0.5 || desc) {
                        if (desc) {
                            tip = `${getCellText(aElement, "display")}<div class='ft__on-surface'>${escapeAriaLabel(desc)}</div>`;
                        } else {
                            tip = getCellText(aElement, "display");
                        }
                    }
                } else {
                    if (aElement.firstElementChild?.getAttribute("data-type") === "url") {
                        if (aElement.firstElementChild.textContent.indexOf("...") > -1) {
                            tip = escapeHtmlTextAndAttr(aElement.firstElementChild.getAttribute("data-href"));
                            tooltipClass = "href";
                        }
                    }
                    tip = "";
                    const richTextElement = aElement.querySelector<HTMLElement>(".av__celltext--rich");
                    if (!tip && shouldMeasureAVCellContentOverflow(aElement.dataset.wrap, Boolean(richTextElement)) &&
                        event.target.dataset.type !== "block-more" &&
                        !hasClosestByClassName(event.target, "block__icon")) {
                        aElement.style.overflow = "auto";
                        if (hasAVCellContentOverflow(aElement, richTextElement)) {
                            tip = escapeHtmlTextAndAttr(getCellText(aElement, "display"));
                        }
                        aElement.style.overflow = "";
                    }
                }
            } else if (aElementParent?.parentElement?.classList.contains("av__views") &&
                aElementParent.classList.contains("layout-tab-bar")) {
                const textElement = aElement.querySelector(".item__text");
                const desc = aElement.getAttribute("data-desc");
                if (textElement.scrollWidth > textElement.clientWidth + 0.5 || desc) {
                    if (desc) {
                        tip = `${textElement.textContent}<div class='ft__on-surface'>${escapeAriaLabel(desc)}</div>`;
                    } else {
                        tip = textElement.textContent;
                    }
                }
            } else if (aElement.classList.contains("av__celltext--url")) {
                const title = aElement.getAttribute("data-name") || "";
                tip = tip ? `<span style="word-break: break-all">${tip.substring(0, Constants.SIZE_TITLE)}</span>${title ? "<br><span>" + title + "</span>" : ""}` : title;
                tooltipClass = "href";
            } else if (aElement.classList.contains("av__calc--ashow") && aElement.clientWidth + 2 < aElement.scrollWidth) {
                tip = aElement.lastChild.textContent + " " + aElement.firstElementChild.textContent;
            } else if (aElement.getAttribute("data-type") === "setRelationCell") {
                const cellElement = hasClosestByClassName(event.target, "av__relation-table-cell") || null;
                const textElement = cellElement?.querySelector(".b3-menu__label, .av__celltext") as HTMLElement;
                if (cellElement && (cellElement.clientWidth + 0.5 < cellElement.scrollWidth ||
                        (textElement && textElement.clientWidth + 0.5 < textElement.scrollWidth))) {
                    tip = escapeHtmlTextAndAttr(cellElement.querySelector(".b3-menu__label")?.textContent ||
                        getCellText(cellElement, "display"));
                    tooltipTarget = cellElement;
                    tooltipPositionOverride = "north";
                }
            } else if (aElement.classList.contains("protyle-attr--memo")) {
                tip = escapeHtml(tip);
            }
            let tooltipSpace: number | undefined;
            if (!tip && aElement.getAttribute("data-type")?.includes("inline-memo")) {
                tip = sanitizeInlineMemoContent(aElement.getAttribute("data-inline-memo-content") || "");
                tooltipClass = "memo"; // 为行级备注添加 class https://github.com/siyuan-note/siyuan/issues/6161
                tooltipSpace = 0; // tooltip 和备注元素之间不能有空隙 https://github.com/siyuan-note/siyuan/issues/14796#issuecomment-3649757267
            }
            if (!tip && !image) {
                if (aElement.getAttribute("data-type")?.includes("a")) {
                    tooltipClass = "href"; // 为超链接添加 class https://github.com/siyuan-note/siyuan/issues/11440#issuecomment-2119080691
                    tooltipSpace = 0;
                }
                const href = aElement.getAttribute("data-href") || "";
                // 链接地址强制换行 https://github.com/siyuan-note/siyuan/issues/11539
                if (href) {
                    tip = `<span style="word-break: break-all">${href.substring(0, Constants.SIZE_TITLE)}</span>`;
                }
                const title = aElement.getAttribute("data-title");
                if (!window.siyuan.isPublish && tip && isLocalPath(href) && !aElement.classList.contains("b3-tooltips")) {
                    let assetTip = tip;
                    tooltipAbortController = new AbortController();
                    const signal = tooltipAbortController.signal;
                    const capturedController = tooltipAbortController;
                    fetchPost("/api/asset/statAsset", {path: href}, (response) => {
                        if (signal.aborted) {
                            return;
                        }
                        if (response.code === 1) {
                            if (title) {
                                assetTip += "<br><span>" + title + "</span>";
                            }
                        } else {
                            assetTip += ` ${response.data.hSize}${title ? "<br><span>" + title + "</span>" : ""}<br>${window.siyuan.languages.modifiedAt} ${response.data.hUpdated}<br>${window.siyuan.languages.createdAt} ${response.data.hCreated}`;
                        }
                        try {
                            showTooltip(decodeURIComponent(assetTip), aElement, tooltipClass, event, tooltipSpace);
                        } catch (e) {
                            showTooltip(assetTip, aElement, tooltipClass, event, tooltipSpace);
                        }
                        if (tooltipAbortController === capturedController) {
                            tooltipAbortController = null;
                        }
                    }, undefined, undefined, signal);
                    tip = "";
                } else if (title) {
                    tip = (tip ? (tip + "<br>") : "") + "<span>" + title + "</span>";
                }
            }

            /// #if !MOBILE
            const tabElement = hasClosestByAttribute(event.target, "data-type", "tab-header");
            if (tabElement) {
                const tab = getInstanceById(tabElement.getAttribute("data-id"));
                if (tab instanceof Tab) {
                    let id = "";
                    if (tab.model instanceof Editor && tab.model.editor?.protyle?.block?.rootID) {
                        id = (tab.model as Editor).editor.protyle.block.rootID;
                    } else if (!tab.model) {
                        const initData = JSON.parse(tab.headElement.getAttribute("data-initdata") || "{}");
                        if (initData && initData.instance === "Editor") {
                            id = initData.blockId;
                        }
                    }
                    if (id) {
                        tooltipAbortController = new AbortController();
                        const signal = tooltipAbortController.signal;
                        const capturedController = tooltipAbortController;
                        fetchPost("/api/filetree/getFullHPathByID", {
                            id
                        }, (response) => {
                            if (signal.aborted) {
                                return;
                            }
                            showTooltip(escapeLessThans(response.data), tab.headElement, undefined, event);
                            tab.headElement.setAttribute("aria-label", escapeLessThans(response.data));
                            if (tooltipAbortController === capturedController) {
                                tooltipAbortController = null;
                            }
                        }, undefined, undefined, signal);
                    } else {
                        tab.headElement.setAttribute("aria-label", escapeLessThans(tab.title));
                    }
                }
            }
            /// #endif

            const notebookItemElement = hasClosestByClassName(event.target, "b3-list-item__text");
            if (notebookItemElement && notebookItemElement.parentElement.getAttribute("data-type") === "navigation-root") {
                tooltipAbortController = new AbortController();
                const signal = tooltipAbortController.signal;
                const capturedController = tooltipAbortController;
                fetchPost("/api/notebook/getNotebookInfo", {notebook: getDocTreeItem(notebookItemElement)?.notebookId}, (response) => {
                    if (signal.aborted || !notebookItemElement.isConnected) {
                        return;
                    }
                    const boxData = response.data.boxInfo;
                    const tip = `${boxData.name} <small class='ft__on-surface'>${boxData.hSize}</small>${boxData.docCount !== 0 ? window.siyuan.languages.includeSubFile.replace("x", String(boxData.docCount)) : ""}<br>${window.siyuan.languages.modifiedAt} ${boxData.hMtime}<br>${window.siyuan.languages.createdAt} ${boxData.hCtime}`;
                    showTooltip(tip, notebookItemElement as Element, undefined, event);
                    (notebookItemElement as HTMLElement).setAttribute("aria-label", tip);
                    if (tooltipAbortController === capturedController) {
                        tooltipAbortController = null;
                    }
                }, undefined, undefined, signal);
            }

            if (tip && !aElement.classList.contains("b3-tooltips")) {
                // https://github.com/siyuan-note/siyuan/issues/11294
                try {
                    if (image || hasShortcut) {
                        showTooltip(tip, tooltipTarget, tooltipClass, event, tooltipSpace, tooltipPositionOverride);
                    } else {
                        showTooltip(decodeURIComponent(tip), tooltipTarget, tooltipClass, event, tooltipSpace,
                            tooltipPositionOverride);
                    }
                } catch (e) {
                    // https://ld246.com/article/1718235737991
                    showTooltip(tip, tooltipTarget, tooltipClass, event, tooltipSpace, tooltipPositionOverride);
                }
                event.stopPropagation();
            } else {
                hideTooltip();
            }
        } else if (!aElement) {
            const tipElement = hasClosestByAttribute(event.target, "id", "tooltip", true);
            if (!tipElement || tipElement.clientHeight >= tipElement.scrollHeight) {
                hideTooltip(event.target);
            }
        }
        if (window.siyuan.config.editor.floatWindowMode === 1 || window.siyuan.shiftIsPressed) {
            clearTimeout(timeoutHide);
            timeoutHide = window.setTimeout(() => {
                hidePopover(event);
            }, Constants.TIMEOUT_INPUT);

            if (!getTarget(event, aElement)) {
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/9007
            if (event.relatedTarget && !document.contains(event.relatedTarget as Node)) {
                return;
            }
            if (window.siyuan.ctrlIsPressed) {
                clearTimeout(timeoutHide);
                showPopover(app);
            } else if (window.siyuan.shiftIsPressed) {
                clearTimeout(timeoutHide);
                showPopover(app, true);
            }
            return;
        }

        clearTimeout(timeout);
        clearTimeout(timeoutHide);
        timeoutHide = window.setTimeout(() => {
            if (!hidePopover(event)) {
                return;
            }
            if (!popoverTargetElement && !aElement) {
                clearTimeout(timeout);
            }
        }, Constants.TIMEOUT_INPUT);
        if (waitForMove || event.buttons !== 0 || isPopoverMenuBlocked(event.target)) {
            return;
        }
        timeout = window.setTimeout(() => {
            if (!getTarget(event, aElement) || isTouchDevice()) {
                return;
            }
            clearTimeout(timeoutHide);
            showPopover(app, false, true);
        }, window.siyuan.config.editor.floatWindowDelay);
    });
    if (window.JSAndroid) {
        // Android 平板通过 Pointer Events 单独处理悬停笔浮窗。
        document.addEventListener("pointerover", (event: PointerEvent & {
            target: HTMLElement,
            path: HTMLElement[]
        }) => {
            logAndroidInputEvent(event);
            if (event.pointerType !== "pen") {
                return;
            }
            clearTimeout(penTimeout);
            clearTimeout(penTimeoutHide);
            if (event.buttons !== 0 ||
                !window.siyuan.config || !window.siyuan.menus ||
                isPopoverSuspended() ||
                waitForMove || isPopoverMenuBlocked(event.target) ||
                window.siyuan.config.editor.floatWindowMode !== 0 || window.siyuan.shiftIsPressed) {
                return;
            }
            const aElement = hasClosestByAttribute(event.target, "data-type", "a", true) ||
                hasClosestByClassName(event.target, "ariaLabel") ||
                hasClosestByAttribute(event.target, "data-type", "tab-header") ||
                hasClosestByAttribute(event.target, "data-type", "inline-memo") ||
                hasClosestByClassName(event.target, "av__calc--ashow") ||
                hasClosestByClassName(event.target, "av__cell");
            penTimeoutHide = window.setTimeout(() => {
                if (!hidePopover(event)) {
                    return;
                }
                if (!popoverTargetElement && !aElement) {
                    clearTimeout(penTimeout);
                }
            }, Constants.TIMEOUT_INPUT);
            penTimeout = window.setTimeout(() => {
                if (!getTarget(event, aElement)) {
                    return;
                }
                clearTimeout(penTimeoutHide);
                clearTimeout(timeoutHide);
                showPopover(app, false, true);
            }, window.siyuan.config.editor.floatWindowDelay);
        }, {capture: true, passive: true});
        document.addEventListener("pointermove", (event: PointerEvent) => {
            const now = performance.now();
            if (now - lastPointerMoveLogTime < 250) {
                return;
            }
            lastPointerMoveLogTime = now;
            logAndroidInputEvent(event);
        }, {capture: true, passive: true});
        const cancelPenHover = (event: PointerEvent) => {
            logAndroidInputEvent(event);
            if (event.pointerType === "pen") {
                cancelPendingPopover(false);
                clearTimeout(penTimeout);
                clearTimeout(penTimeoutHide);
            }
        };
        const handlePenPointerDown = (event: PointerEvent & { path: HTMLElement[] }) => {
            logAndroidInputEvent(event);
            if (event.pointerType !== "pen") {
                return;
            }
            cancelPenHover(event);
            if (window.siyuan.menus) {
                hidePopover(event);
            }
        };
        document.addEventListener("pointerout", cancelPenHover, {capture: true, passive: true});
        document.addEventListener("pointerdown", handlePenPointerDown, {capture: true, passive: true});
        document.addEventListener("pointercancel", cancelPenHover, {capture: true, passive: true});
    }
};

const hidePopover = (event: MouseEvent & { path?: HTMLElement[] }, interactionRoot?: HTMLElement) => {
    // pad 端点击后 event.target 不会更新。
    const target = interactionRoot || (isTouchDevice() ? document.elementFromPoint(event.clientX, event.clientY) : event.target as HTMLElement);
    if (!target) {
        return false;
    }
    if ((target.id && target.tagName !== "svg" && (target.id.startsWith("minder_node") || target.id.startsWith("kity_") || target.id.startsWith("node_")))
        || target.classList.contains("counter")
        || target.tagName === "circle"
        || target.closest('.protyle-icon[data-action="openFloat"]')
    ) {
        // gutter & mindmap & 文件树上的数字 & 关系图节点不处理
        return false;
    }

    const dialogElement = hasClosestByAttribute(target, "data-popover-oid", null, true);
    const dialogPopoverOID = dialogElement ? dialogElement.dataset.popoverOid : undefined;
    const dialogPopoverLevel = Number(dialogElement ? dialogElement.dataset.popoverLevel : undefined);
    const keepPopoverForDialog = (item: BlockPanel, itemLevel: number) => {
        return Boolean(dialogPopoverOID) &&
            dialogPopoverOID === item.element.dataset.oid &&
            Number.isInteger(dialogPopoverLevel) &&
            itemLevel <= dialogPopoverLevel;
    };
    const avPanelElement = hasClosestByClassName(target, "av__panel") || hasClosestByClassName(target, "av__mask");
    if (avPanelElement) {
        // 浮窗上点击 av 操作，浮窗不能消失
        const blockPanel = window.siyuan.blockPanels.find((item) => {
            if (isAbove(avPanelElement, item.element)) {
                return true;
            }
        });
        if (blockPanel) {
            return false;
        }
    } else {
        // 浮窗上点击菜单，浮窗不能消失 https://ld246.com/article/1632668091023
        const menuElement = hasClosestByClassName(target, "b3-menu");
        if (menuElement && menuElement.getAttribute("data-name") !== Constants.MENU_DOC_TREE_MORE) {
            const blockPanel = window.siyuan.blockPanels.find((item) => {
                if (isAbove(menuElement, item.element)) {
                    return true;
                }
            });
            if (blockPanel) {
                return false;
            }
        }
    }
    popoverTargetElement = hasClosestByAttribute(target, "data-type", "block-ref") as HTMLElement ||
        hasClosestByAttribute(target, "data-type", "virtual-block-ref") as HTMLElement;
    if (popoverTargetElement && popoverTargetElement.classList.contains("b3-tooltips")) {
        popoverTargetElement = undefined;
    }
    if (!popoverTargetElement) {
        popoverTargetElement = hasClosestByClassName(target, "popover__block") as HTMLElement;
    }
    const linkElement = hasClosestByAttribute(target, "data-type", "a", true);
    if (!popoverTargetElement && linkElement && linkElement.getAttribute("data-href")?.startsWith("siyuan://blocks")) {
        popoverTargetElement = linkElement;
    }
    if (!popoverTargetElement || (popoverTargetElement && window.siyuan.menus.menu.data && window.siyuan.menus.menu.data === popoverTargetElement)) {
        // 移动到弹窗的 loading 元素上，但经过 settimeout 后 loading 已经被移除了
        // https://ld246.com/article/1673596577519/comment/1673767749885#comments
        let targetElement = target;
        if (!targetElement.parentElement && event.path && event.path[1]) {
            targetElement = event.path[1];
        }
        const blockElement = hasClosestByClassName(targetElement, "block__popover", true);
        const maxEditLevels: { [key: string]: number } = {oid: 0};
        window.siyuan.blockPanels.forEach((item) => {
            if ((item.targetElement || typeof item.x === "number") && item.element.getAttribute("data-pin") === "true") {
                const level = parseInt(item.element.getAttribute("data-level"));
                const oid = item.element.getAttribute("data-oid");
                if (maxEditLevels[oid]) {
                    if (level > maxEditLevels[oid]) {
                        maxEditLevels[oid] = level;
                    }
                } else {
                    maxEditLevels[oid] = level; // 不能为1，否则 pin 住第三层，第二层会消失
                }
            }
        });
        const menuLevel = parseInt(window.siyuan.menus.menu.element.dataset.from);
        if (blockElement) {
            for (let i = window.siyuan.blockPanels.length - 1; i >= 0; i--) {
                const item = window.siyuan.blockPanels[i];
                const itemLevel = parseInt(item.element.getAttribute("data-level"));
                if ((item.targetElement || typeof item.x === "number") &&
                    itemLevel > (maxEditLevels[item.element.getAttribute("data-oid")] || 0) &&
                    item.element.getAttribute("data-pin") === "false" &&
                    itemLevel > parseInt(blockElement.getAttribute("data-level"))) {
                    if (keepPopoverForDialog(item, itemLevel)) {
                        continue;
                    }
                    if (menuLevel && menuLevel >= itemLevel) {
                        // 有 gutter 菜单时不隐藏
                        break;
                    } else {
                        const hasToolbar = item.editors.find(editItem => {
                            if (!editItem.protyle.toolbar.subElement.classList.contains("fn__none")) {
                                return true;
                            }
                        });
                        if (hasToolbar) {
                            break;
                        }
                        item.destroy();
                    }
                }
            }
        } else {
            for (let i = window.siyuan.blockPanels.length - 1; i >= 0; i--) {
                const item = window.siyuan.blockPanels[i];
                const itemLevel = parseInt(item.element.getAttribute("data-level"));
                if ((item.targetElement || typeof item.x === "number") && item.element.getAttribute("data-pin") === "false") {
                    if (keepPopoverForDialog(item, itemLevel)) {
                        continue;
                    }
                    if (menuLevel && menuLevel >= itemLevel) {
                        // 有 gutter 菜单时不隐藏
                        break;
                    } else if (item.targetElement && item.targetElement.classList.contains("protyle-wysiwyg__embed") &&
                        item.targetElement.contains(targetElement)) {
                        // 点击嵌入块后浮窗消失后再快速点击嵌入块无法弹出浮窗 https://github.com/siyuan-note/siyuan/issues/12511
                        break;
                    } else {
                        const hasToolbar = item.editors.find(editItem => {
                            if (!editItem.protyle.toolbar.subElement.classList.contains("fn__none")) {
                                return true;
                            }
                        });
                        if (hasToolbar) {
                            break;
                        }
                        item.destroy();
                    }
                }
            }
        }
    }
};

const getTarget = (event: MouseEvent & { target: HTMLElement }, aElement: false | HTMLElement) => {
    if (isPopoverSuspended() || window.siyuan.config.editor.floatWindowMode === 2 ||
        hasClosestByClassName(event.target, "history__repo", true)) {
        return false;
    }
    popoverTargetElement = hasClosestByAttribute(event.target, "data-type", "block-ref") as HTMLElement ||
        hasClosestByAttribute(event.target, "data-type", "virtual-block-ref") as HTMLElement;
    if (popoverTargetElement && popoverTargetElement.classList.contains("b3-tooltips")) {
        popoverTargetElement = undefined;
    }
    if (!popoverTargetElement) {
        popoverTargetElement = hasClosestByClassName(event.target, "popover__block") as HTMLElement;
    }
    if (!popoverTargetElement && aElement) {
        if (aElement.getAttribute("data-href")?.startsWith("siyuan://blocks") && aElement.getAttribute("prevent-popover") !== "true") {
            popoverTargetElement = aElement;
        } else if (aElement.classList.contains("av__cell")) {
            const textElement = aElement.querySelector(".av__celltext--url") as HTMLElement;
            if (textElement && textElement.dataset.type === "url" && textElement.dataset.href?.startsWith("siyuan://blocks")) {
                popoverTargetElement = textElement;
            }
        }
    }
    if (!popoverTargetElement || !isBlockPanelTargetAvailable(popoverTargetElement) || window.siyuan.altIsPressed ||
        (window.siyuan.isPublish && popoverTargetElement.dataset.popoverUrl === "/api/av/getMirrorDatabaseBlocks") ||
        (window.siyuan.config.editor.floatWindowMode === 0 && window.siyuan.ctrlIsPressed) ||
        (popoverTargetElement && popoverTargetElement.getAttribute("prevent-popover") === "true")) {
        return false;
    }
    // https://github.com/siyuan-note/siyuan/issues/4314
    if (popoverTargetElement && getSelection().rangeCount > 0) {
        const range = getSelection().getRangeAt(0);
        if (range.toString() !== "" && popoverTargetElement.contains(range.startContainer)) {
            return false;
        }
    }
    return true;
};

export const showPopover = async (app: App, showRef = false, automatic = false) => {
    if (isPopoverSuspended() || !popoverTargetElement ||
        (automatic && isPopoverMenuBlocked(popoverTargetElement)) ||
        (window.siyuan.menus.menu.data && window.siyuan.menus.menu.data === popoverTargetElement)) {
        return;
    }
    const targetElement = popoverTargetElement;
    const generation = getPopoverGeneration();
    const interactionGeneration = popoverGeneration;
    let refDefs: IRefDefs[] = [];
    let originalRefBlockIDs: Record<string, string>;
    let backlink: {blockId: string, rootId: string, notebookId: string};
    const notebookId = getPopoverNotebookId();
    const dataId = popoverTargetElement.getAttribute("data-id");
    /// #if !MOBILE
    if (popoverTargetElement.classList.contains("protyle-attr--refcount") ||
        (popoverTargetElement.classList.contains("counter") &&
            popoverTargetElement.parentElement.getAttribute("data-type") === "navigation-file")) {
        const blockId = popoverTargetElement.classList.contains("protyle-attr--refcount") ?
            popoverTargetElement.parentElement.parentElement.getAttribute("data-node-id") :
            popoverTargetElement.parentElement.getAttribute("data-node-id");
        const response = await fetchSyncPost("/api/block/getBlockInfo", {id: blockId, notebook: notebookId});
        if (response.code !== 0) {
            return;
        }
        backlink = {blockId, rootId: response.data.rootID, notebookId: response.data.box};
        refDefs = [{refID: blockId}];
    } else
    /// #endif
    if (dataId) {
        // backlink/util/hint 上的弹层
        if (showRef) {
            const postResponse = await fetchSyncPost("/api/block/getRefIDs", {
                id: dataId,
                notebook: notebookId
            });
            if (postResponse.code !== 0) {
                return;
            }
            refDefs = postResponse.data.refDefs;
            originalRefBlockIDs = postResponse.data.originalRefBlockIDs;
        } else {
            if (dataId.startsWith("[")) {
                JSON.parse(dataId).forEach((item: string) => {
                    refDefs.push({refID: item});
                });
            } else {
                refDefs = [{refID: dataId}];
            }
        }
    } else if (popoverTargetElement.getAttribute("data-type")?.indexOf("virtual-block-ref") > -1) {
        const postResponse = await fetchSyncPost("/api/block/getBlockDefIDsByRefText", {
            anchor: popoverTargetElement.textContent,
            notebook: notebookId
        });
        if (postResponse.code !== 0) {
            return;
        }
        refDefs = postResponse.data.refDefs;
    } else if (popoverTargetElement.getAttribute("data-type")?.split(" ").includes("a")) {
        // 以思源协议开头的链接
        const blockInfo = parseSiYuanUriInfo(popoverTargetElement.getAttribute("data-href"));
        refDefs = [{
            refID: blockInfo?.id ?? "",
            avItemID: blockInfo?.avItemID,
            avViewID: blockInfo?.avViewID,
            avGroupID: blockInfo?.avGroupID,
        }];
    } else if (popoverTargetElement.dataset.type === "url") {
        // 在 database 的 url 列中以思源协议开头的链接
        const blockInfo = parseSiYuanUriInfo(popoverTargetElement.dataset.href || popoverTargetElement.textContent.trim());
        refDefs = [{
            refID: blockInfo?.id ?? "",
            avItemID: blockInfo?.avItemID,
            avViewID: blockInfo?.avViewID,
            avGroupID: blockInfo?.avGroupID,
        }];
    } else if (popoverTargetElement.dataset.popoverUrl) {
        // 镜像数据库
        const postResponse = await fetchSyncPost(popoverTargetElement.dataset.popoverUrl, {avID: popoverTargetElement.dataset.avId});
        refDefs = postResponse.data.refDefs;
    } else {
        // pdf
        let targetId;
        let url = "/api/block/getRefIDs";
        if (popoverTargetElement.classList.contains("protyle-attr--refcount")) {
            // 编辑器中的引用数
            targetId = popoverTargetElement.parentElement.parentElement.getAttribute("data-node-id");
        } else if (popoverTargetElement.classList.contains("pdf__rect")) {
            const relationIds = popoverTargetElement.getAttribute("data-relations");
            if (relationIds) {
                relationIds.split(",").forEach((item: string) => {
                    refDefs.push({refID: item});
                });
                url = "";
            } else {
                targetId = popoverTargetElement.getAttribute("data-node-id");
                url = "/api/block/getRefIDsByFileAnnotationID";
            }
        } else if (!targetId) {
            // 文件树中的引用数
            targetId = popoverTargetElement.parentElement.getAttribute("data-node-id");
        }
        if (url) {
            const postResponse = await fetchSyncPost(url, {
                id: targetId,
                notebook: notebookId
            });
            refDefs = postResponse.data.refDefs;
            originalRefBlockIDs = postResponse.data.originalRefBlockIDs;
        }
    }

    // 交互开始后，即使请求在松手后才返回，也不能重新打开交互前的浮窗。
    if (interactionGeneration !== popoverGeneration || (automatic && generation !== getPopoverGeneration()) ||
        targetElement !== popoverTargetElement ||
        (automatic && isPopoverMenuBlocked(targetElement)) ||
        !isBlockPanelTargetAvailable(targetElement) || isPopoverSuspended() || refDefs.length === 0) {
        return;
    }

    let hasPin = false;
    window.siyuan.blockPanels.find((item) => {
        if ((item.targetElement || typeof item.x === "number") && item.element.getAttribute("data-pin") === "true"
            && Boolean(backlink) === Boolean(item.backlink)
            && JSON.stringify(refDefs) === JSON.stringify(item.refDefs)) {
            hasPin = true;
            return true;
        }
    });
    if (!hasPin && popoverTargetElement.parentElement &&
        popoverTargetElement.parentElement.style.opacity !== "0.38" // 反向面板图标拖拽时不应该弹层
    ) {
        window.siyuan.blockPanels.push(new BlockPanel({
            app,
            targetElement: popoverTargetElement,
            isBacklink: showRef || popoverTargetElement.classList.contains("protyle-attr--refcount") || popoverTargetElement.classList.contains("counter"),
            refDefs,
            backlink,
            originalRefBlockIDs,
            readOnly: popoverTargetElement.getAttribute("data-popover-readonly") === "true",
            canShow: automatic ? () => generation === getPopoverGeneration() && isBlockPanelTargetAvailable(targetElement) &&
                !isPopoverSuspended() && !isPopoverMenuBlocked(targetElement) : undefined,
        }));
    }
    // 不能清除，否则ctrl 后 shift 就 无效 popoverTargetElement = undefined;
};
