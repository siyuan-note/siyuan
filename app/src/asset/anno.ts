import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {setPosition} from "../util/setPosition";
import {hasClosestByAttribute, hasClosestByClassName} from "../protyle/util/hasClosest";
import {readText, writeText} from "../protyle/util/compatibility";
import {patchAppearancePreference} from "../config/tabs/appearancePreferences";
import {getAllModels} from "../layout/getAll";
import {focusByRange} from "../protyle/util/selectionOffsets";
import {Constants} from "../constants";
import {showMessage} from "../dialog/message";
import {isMobile} from "../util/functions";
import {confirmDialog} from "../dialog/confirmDialog";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../util/escape";
import {filesize} from "filesize";
import md5 from "blueimp-md5";
import {getRectImageName, hideRectResizeHandles, moveRectBounds, resizeRectBounds} from "./rectAnnotationResize";
import type {RectBounds, RectResizeDirection} from "./rectAnnotationResize";
import {
    getCaptureCanvasBounds,
    getCaptureDisplayWidth,
    getLimitedCaptureScale,
    getPdfAnnotationAssetsDirPath,
    PDF_RECT_CAPTURE_PROFILE,
    PDF_RECT_CAPTURE_SCALE,
    PDF_RECT_DISPLAY_SCALE,
} from "./pdfRectCapture";
import {uploadStandaloneAssetFiles} from "../protyle/upload";
import {getAssetUploadSuccesses} from "../protyle/upload/uploadResult";
import {
    bindPdfAnnotationPointerDrag,
    destroyAnno,
    getRegisteredPdfInstance,
    registerAnnoCleanup,
    registerPdfInstance,
} from "./annoRuntime";
import {appendPdfAnnotationId} from "../editor/pdfAssetLink";
import {isPdfRectAnnotation, mergePdfTextAnnotationRects} from "./pdfTextAnnotation";
import {pdfRectToViewport} from "./pdfCoordinates";
import {getPdfSelectionText} from "./pdfSelectionText";
import {AnnotationSaveQueue} from "./annotationSave";

export {destroyAnno, registerPdfInstance, unregisterPdfInstance} from "./annoRuntime";

const RECT_RESIZE_MIN_SIZE = 8;
const rectCopyRequests = new WeakMap<HTMLElement, object>();
const annotationSaveQueues = new WeakMap<object, {file: string; queue: AnnotationSaveQueue}>();

const getAnnotationSaveQueue = (pdf: any, config: Record<string, IPdfAnno>) => {
    const file = pdf.appConfig.file;
    let state = annotationSaveQueues.get(pdf);
    if (!state || state.file !== file) {
        state = {file, queue: new AnnotationSaveQueue(JSON.stringify(config), (baseData, data) =>
            fetchSyncPost("/api/asset/setFileAnnotation", {
                path: file.replace(location.origin, "").substr(1) + ".sya", baseData, data,
            }), () => showMessage(window.siyuan.languages.pdfAnnotationSaveFailed, 0, "error"))};
        annotationSaveQueues.set(pdf, state);
    }
    return state.queue;
};

const saveConfig = (pdf: any, config: Record<string, IPdfAnno>) => {
    void getAnnotationSaveQueue(pdf, config).save(JSON.stringify(config));
};

export const initAnno = (element: HTMLElement, pdf: any) => {
    destroyAnno(element);
    registerPdfInstance(element, pdf);
    getConfig(pdf);
    const pdfConfig = pdf.appConfig;
    const rectAnnoElement = pdfConfig.toolbar.rectAnno;
    const originalMainContainerTouchAction = pdfConfig.mainContainer.style.touchAction;
    const setRectCreationMode = (enabled: boolean) => {
        rectAnnoElement.classList.toggle("toggled", enabled);
        pdfConfig.mainContainer.classList.toggle("rect-to-annotation", enabled);
        pdfConfig.mainContainer.style.touchAction = enabled ? "none" : originalMainContainerTouchAction;
    };
    let activePointerCancel: (() => void) | undefined;
    const startPointerDrag = (
        pointerId: number,
        pointermove: (event: PointerEvent) => void,
        pointerup: (event: PointerEvent) => void,
        pointercancel: () => void,
    ) => {
        if (activePointerCancel) {
            return false;
        }
        const cancel = bindPdfAnnotationPointerDrag(document, pointerId, pointermove, (event) => {
            activePointerCancel = undefined;
            pointerup(event);
        }, () => {
            activePointerCancel = undefined;
            pointercancel();
        });
        activePointerCancel = cancel;
        return true;
    };
    const rectToolbarClick = () => {
        if (rectAnnoElement.classList.contains("toggled")) {
            setRectCreationMode(false);
        } else {
            pdf.pdfCursorTools.switchTool(0);
            setRectCreationMode(true);
            if (getSelection().rangeCount > 0) {
                getSelection().getRangeAt(0).collapse(true);
            }
            hideToolbar(element);
        }
    };
    rectAnnoElement.addEventListener("click", rectToolbarClick);
    const rectResizeElement = pdfConfig.mainContainer.lastElementChild;
    const rectCreatePointerDown = (event: PointerEvent) => {
        if (event.button === 2 || event.isPrimary === false || !rectAnnoElement.classList.contains("toggled")) {
            // 右键
            return;
        }
        const visiblePages = pdf.pdfViewer._getVisiblePages();
        if (!visiblePages.first?.view?.canvas || !visiblePages.last?.view?.canvas) {
            return;
        }
        let canvasRect = visiblePages.first.view.canvas.getBoundingClientRect();
        if (event.clientX > canvasRect.right) {
            canvasRect = visiblePages.last.view.canvas.getBoundingClientRect();
        }
        const containerRet = pdfConfig.mainContainer.getBoundingClientRect();
        const mostLeft = canvasRect.left;
        const mostRight = canvasRect.right;
        const mostBottom = containerRet.bottom;
        let x = event.clientX;
        if (event.clientX > mostRight) {
            x = mostRight;
        } else if (event.clientX < mostLeft) {
            x = mostLeft;
        }
        const mostTop = containerRet.top;
        const y = event.clientY;
        const initialResizeStyle = rectResizeElement.getAttribute("style");
        const pointermove = (moveEvent: PointerEvent) => {
            rectResizeElement.classList.remove("fn__none");
            let newTop = 0;
            let newLeft = 0;
            let newWidth = 0;
            let newHeight = 0;
            if (moveEvent.clientX < x) {
                if (moveEvent.clientX < mostLeft) {
                    // 向左越界
                    newLeft = mostLeft;
                } else {
                    // 向左
                    newLeft = moveEvent.clientX;
                }
                newWidth = x - newLeft;
            } else {
                if (moveEvent.clientX > mostRight) {
                    // 向右越界
                    newLeft = x;
                    newWidth = mostRight - newLeft;
                } else {
                    // 向右
                    newLeft = x;
                    newWidth = moveEvent.clientX - x;
                }
            }

            if (moveEvent.clientY > y) {
                if (moveEvent.clientY > mostBottom) {
                    // 向下越界
                    newTop = y;
                    newHeight = mostBottom - y;
                } else {
                    // 向下
                    newTop = y;
                    newHeight = moveEvent.clientY - y;
                }
            } else {
                if (moveEvent.clientY < mostTop) {
                    // 向上越界
                    newTop = mostTop;
                } else {
                    // 向上
                    newTop = moveEvent.clientY;
                }
                newHeight = y - newTop;
            }
            rectResizeElement.setAttribute("style",
                `top:${newTop}px;height:${newHeight}px;left:${newLeft}px;width:${newWidth}px;opacity:${moveEvent.altKey && !CSS.supports("background-color", "color-mix(in srgb, red, transparent)") ? ".35" : "1"};background-color:${moveEvent.altKey ? "var(--b3-pdf-background1)" : ""};background-color:${moveEvent.altKey ? "color-mix(in srgb, var(--b3-pdf-background1) 35%, transparent)" : ""}`);
        };
        const stopRectCreation = () => {
            setRectCreationMode(false);
        };
        const pointerup = () => {
            document.ondragstart = null;
            document.onselectstart = null;
            document.onselect = null;
            stopRectCreation();

            const coords = getHightlightCoordsByRect(pdf, window.siyuan.config.appearance.pdfTheme.annoColor || "var(--b3-pdf-background1)", rectResizeElement,
                rectResizeElement.style.backgroundColor ? "text" : "border");
            rectResizeElement.classList.add("fn__none");
            if (coords) {
                coords.forEach((item, index) => {
                    const newElement = showHighlight(item, pdf);
                    if (index === 0) {
                        rectElement = newElement;
                        copyAnno(appendPdfAnnotationId(pdf.appConfig.file.replace(location.origin, "").substr(1),
                            rectElement.getAttribute("data-node-id")),
                            pdf.appConfig.file.replace(location.origin, "").substr(8).replace(/-\d{14}-\w{7}.pdf$/, ""), pdf);
                    }
                });
                if (rectElement) {
                    if (typeof selectionToolbarTimer !== "undefined") {
                        window.clearTimeout(selectionToolbarTimer);
                        selectionToolbarTimer = undefined;
                    }
                    showToolbar(element, undefined, rectElement);
                    // 框选结束产生的点击不应立即关闭刚显示的菜单。
                    ignoreRectClick = true;
                    window.setTimeout(() => {
                        ignoreRectClick = false;
                    });
                }
            } else {
                rectElement = null;
            }
        };
        const pointercancel = () => {
            stopRectCreation();
            rectResizeElement.classList.add("fn__none");
            if (initialResizeStyle === null) {
                rectResizeElement.removeAttribute("style");
            } else {
                rectResizeElement.setAttribute("style", initialResizeStyle);
            }
        };
        if (startPointerDrag(event.pointerId, pointermove, pointerup, pointercancel)) {
            event.preventDefault();
        }
    };
    pdfConfig.mainContainer.addEventListener("pointerdown", rectCreatePointerDown);
    let ignoreRectClick = false;
    const pdfElement = element.firstElementChild as HTMLElement;
    const rectChangePointerDown = (event: PointerEvent) => {
        if (event.button !== 0 || event.isPrimary === false || rectAnnoElement.classList.contains("toggled")) {
            return;
        }
        const eventTarget = event.target as HTMLElement;
        const handleElement = eventTarget.closest(".pdf__rect-resize") as HTMLElement;
        const edgeElement = eventTarget.closest(".pdf__rect-edge");
        const target = eventTarget.closest(".pdf__rect") as HTMLElement;
        if (!target || !isRectAnnotationElement(target) || (!handleElement && !edgeElement)) {
            return;
        }
        const direction = handleElement?.dataset.direction as RectResizeDirection;
        if (handleElement && !direction) {
            return;
        }
        const pageElement = hasClosestByClassName(target, "page");
        if (!pageElement) {
            return;
        }
        const pageIndex = parseInt(pageElement.getAttribute("data-page-number")) - 1;
        const page = pdf.pdfViewer.getPageView(pageIndex);
        if (!page) {
            return;
        }
        const canvasRect = page.canvas.getBoundingClientRect();
        const annotationElement = target.firstElementChild as HTMLElement;
        const targetRect = annotationElement.getBoundingClientRect();
        const initial: RectBounds = {
            left: targetRect.left,
            top: targetRect.top,
            right: targetRect.right,
            bottom: targetRect.bottom,
        };
        const boundary: RectBounds = {
            left: canvasRect.left,
            top: canvasRect.top,
            right: canvasRect.right,
            bottom: canvasRect.bottom,
        };
        const startX = event.clientX;
        const startY = event.clientY;
        rectCopyRequests.set(target, {});
        let bounds = initial;
        let position: number[];
        const updateAnnotationElement = () => {
            position = page.viewport.convertToPdfPoint(
                bounds.left - canvasRect.left,
                bounds.top - canvasRect.top,
            ).concat(page.viewport.convertToPdfPoint(
                bounds.right - canvasRect.left,
                bounds.bottom - canvasRect.top,
            ));
            setRectPosition(annotationElement, page, position);
        };
        let moved = false;
        const pointermove = (moveEvent: PointerEvent) => {
            const deltaX = moveEvent.clientX - startX;
            const deltaY = moveEvent.clientY - startY;
            if (!moved && Math.hypot(deltaX, deltaY) < Constants.SIZE_DRAG_THRESHOLD) {
                return;
            }
            if (!moved) {
                moved = true;
                if (!target.classList.contains("pdf__rect--selected")) {
                    showToolbar(element, undefined, target);
                }
                hideToolbarMenu(element);
                target.classList.add("pdf__rect--dragging");
            }
            bounds = handleElement ?
                resizeRectBounds(initial, boundary, direction, moveEvent.clientX, moveEvent.clientY,
                    RECT_RESIZE_MIN_SIZE) :
                moveRectBounds(initial, boundary, deltaX, deltaY);
            updateAnnotationElement();
        };
        const pointerup = () => {
            target.classList.remove("pdf__rect--dragging");
            if (!moved) {
                return;
            }
            ignoreRectClick = true;
            setTimeout(() => {
                ignoreRectClick = false;
            });

            const config = getConfig(pdf);
            const id = target.getAttribute("data-node-id");
            const annoItem = config?.[id] as IPdfAnno;
            const pageItem = annoItem?.pages?.find(item => item.index === pageIndex);
            if (!pageItem) {
                bounds = initial;
                updateAnnotationElement();
                hideToolbarMenu(element);
                return;
            }
            pageItem.positions = [position];
            annoItem.mode = "rect";
            target.dataset.mode = "rect";
            saveConfig(pdf, config);
            hideToolbarMenu(element);
            copyAnno(appendPdfAnnotationId(pdf.appConfig.file.replace(location.origin, "").substr(1), id),
                "", pdf, target, true);
        };
        const pointercancel = () => {
            target.classList.remove("pdf__rect--dragging");
            if (moved) {
                bounds = initial;
                updateAnnotationElement();
                hideToolbarMenu(element);
            }
        };
        if (startPointerDrag(event.pointerId, pointermove, pointerup, pointercancel)) {
            event.preventDefault();
            event.stopPropagation();
        }
    };
    pdfElement.addEventListener("pointerdown", rectChangePointerDown, {capture: true});
    let isAnnoDestroyed = false;
    let selectionToolbarTimer: number | undefined;
    const showSelectionToolbar = () => {
        if (isAnnoDestroyed || !element.isConnected) {
            return false;
        }
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) {
            return false;
        }
        const range = selection.getRangeAt(0);
        if (range.toString() === "" || !element.contains(range.commonAncestorContainer) ||
            !hasClosestByClassName(range.commonAncestorContainer, "pdfViewer")) {
            return false;
        }
        return showToolbar(element, range);
    };
    const scheduleSelectionToolbar = (hideWhenEmpty = false) => {
        if (typeof selectionToolbarTimer !== "undefined") {
            window.clearTimeout(selectionToolbarTimer);
        }
        selectionToolbarTimer = window.setTimeout(() => {
            selectionToolbarTimer = undefined;
            if (!showSelectionToolbar() && hideWhenEmpty && !isAnnoDestroyed) {
                hideToolbar(element);
            }
        });
    };
    const pdfPointerSelectionEnd = (event: PointerEvent) => {
        if (event.pointerType !== "mouse" && (event.target as Element).closest(".textLayer")) {
            scheduleSelectionToolbar();
        }
    };
    pdfElement.addEventListener("pointerup", pdfPointerSelectionEnd);
    pdfElement.addEventListener("pointercancel", pdfPointerSelectionEnd);
    const pdfClick = (event: MouseEvent) => {
        let processed = false;
        let target = event.target as HTMLElement;
        if (ignoreRectClick) {
            ignoreRectClick = false;
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (target.closest(".pdf__rect-resize")) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (typeof event.detail === "string") {
            const annoColor = event.detail === "0" ?
                (window.siyuan.config.appearance.pdfTheme.annoColor || "var(--b3-pdf-background1)")
                : `var(--b3-pdf-background${event.detail})`;
            void patchAppearancePreference("pdfTheme.annoColor", annoColor);
            const coords = getHightlightCoordsByRange(pdf, annoColor);
            if (coords) {
                coords.forEach((item, index) => {
                    const newElement = showHighlight(item, pdf);
                    if (index === 0) {
                        rectElement = newElement;
                        copyAnno(appendPdfAnnotationId(pdf.appConfig.file.replace(location.origin, "").substr(1),
                            rectElement.getAttribute("data-node-id")),
                            pdf.appConfig.file.replace(location.origin, "").substr(8).replace(/-\d{14}-\w{7}.pdf$/, ""), pdf);
                    }
                });
            }
            hideToolbar(element);
            return;
        }
        while (target && !target.classList.contains("pdf__outer")) {
            const type = target.getAttribute("data-type");
            if (target.classList.contains("color__square")) {
                const color = target.style.backgroundColor;
                void patchAppearancePreference("pdfTheme.annoColor", color);
                if (rectElement) {
                    const config = getConfig(pdf);
                    const annoItem = config[rectElement.getAttribute("data-node-id")];
                    annoItem.color = color;
                    getRectElementsByNodeId(element, rectElement.getAttribute("data-node-id")).forEach(rectItem => {
                        rectItem.style.setProperty("--pdf-annotation-color", color);
                    });
                    saveConfig(pdf, config);
                } else {
                    const coords = getHightlightCoordsByRange(pdf, color);
                    if (coords) {
                        coords.forEach((item, index) => {
                            const newElement = showHighlight(item, pdf);
                            if (index === 0) {
                                rectElement = newElement;
                                copyAnno(appendPdfAnnotationId(pdf.appConfig.file.replace(location.origin, "").substr(1),
                                    rectElement.getAttribute("data-node-id")),
                                    pdf.appConfig.file.replace(location.origin, "").substr(8).replace(/-\d{14}-\w{7}.pdf$/, ""), pdf);
                            }
                        });
                    }
                }
                hideToolbar(element);
                processed = true;
                event.preventDefault();
                event.stopPropagation();
                break;
            } else if (target.classList.contains("pdf__rect")) {
                showToolbar(element, undefined, target);
                event.preventDefault();
                event.stopPropagation();
                processed = true;
                break;
            } else if (type === "remove") {
                const id = rectElement.getAttribute("data-node-id");
                removeAnno(pdf, element, id);
                hideToolbar(element);
                event.preventDefault();
                event.stopPropagation();
                processed = true;
                break;
            } else if (type === "copy") {
                hideToolbar(element);
                copyAnno(appendPdfAnnotationId(pdf.appConfig.file.replace(location.origin, "").substr(1),
                    rectElement.getAttribute("data-node-id")),
                    pdf.appConfig.file.replace(location.origin, "").substr(8).replace(/-\d{14}-\w{7}.pdf$/, ""), pdf);
                event.preventDefault();
                event.stopPropagation();
                processed = true;
                break;
            } else if (type === "relate") {
                setRelation(pdf);
                hideToolbar(element);
                event.preventDefault();
                event.stopPropagation();
                processed = true;
                break;
            } else if (type === "toggle") {
                const config = getConfig(pdf);
                const annoItem = config[rectElement.getAttribute("data-node-id")];
                if (annoItem.type === "border") {
                    annoItem.type = "text";
                } else {
                    annoItem.type = "border";
                }
                getRectElementsByNodeId(element, rectElement.getAttribute("data-node-id")).forEach(rectItem => {
                    rectItem.dataset.type = annoItem.type;
                });
                saveConfig(pdf, config);
                event.preventDefault();
                event.stopPropagation();
                processed = true;
                hideToolbar(element);
                break;
            }
            target = target.parentElement;
        }

        if (processed) {
            return;
        }

        scheduleSelectionToolbar(true);
    };
    pdfElement.addEventListener("click", pdfClick);
    registerAnnoCleanup(element, () => {
        isAnnoDestroyed = true;
        if (typeof selectionToolbarTimer !== "undefined") {
            window.clearTimeout(selectionToolbarTimer);
            selectionToolbarTimer = undefined;
        }
        activePointerCancel?.();
        rectAnnoElement.removeEventListener("click", rectToolbarClick);
        pdfConfig.mainContainer.removeEventListener("pointerdown", rectCreatePointerDown);
        pdfElement.removeEventListener("pointerdown", rectChangePointerDown, true);
        pdfElement.removeEventListener("pointerup", pdfPointerSelectionEnd);
        pdfElement.removeEventListener("pointercancel", pdfPointerSelectionEnd);
        pdfElement.removeEventListener("click", pdfClick);
        setRectCreationMode(false);
    });
    return pdf;
};

const getRelationHTML = (ids: string[]) => {
    if (!ids) {
        return `<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;
    }
    let html = "";
    ids.forEach((id: string) => {
        html += `<li data-id="${escapeAttr(id)}" class="popover__block b3-list-item b3-list-item--narrow b3-list-item--hide-action">
    <span class="b3-list-item__text">${escapeHtml(id)}</span>
    <span data-type="clear" class="b3-tooltips b3-tooltips__w b3-list-item__action" aria-label="${window.siyuan.languages.delete}">
        <svg><use xlink:href="#iconTrashcan"></use></svg>
    </span>
</li>`;
    });
    return html;
};

const getRectElementsByNodeId = (element: HTMLElement, id: string | null) => {
    // 通过属性值比较而非 CSS 选择器插值，避免 .sya 中的 ID 破坏选择器 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-fqpw-c3pj-w8g9
    const results: HTMLElement[] = [];
    element.querySelectorAll("[data-node-id]").forEach(item => {
        if (item.getAttribute("data-node-id") === id) {
            results.push(item as HTMLElement);
        }
    });
    return results;
};

const setRelation = (pdf: any) => {
    const config = getConfig(pdf);
    const configItem = config[rectElement.getAttribute("data-node-id")];
    if (!configItem.ids) {
        configItem.ids = [];
    }
    const dialog = new AdaptiveDialog({
        titleIcon: "iconLink",
        title: window.siyuan.languages.relation,
        content: `<div class="b3-dialog__content">
    <div class="fn__flex">
        <input class="b3-text-field fn__flex-1" placeholder="${window.siyuan.languages.fileAnnoRefPlaceholder}">
        <div class="fn__space"></div>
        <button class="b3-button b3-button--text" data-type="add">${window.siyuan.languages.addAttr}</button>
    </div>
    <div class="fn__hr"></div>
    <ul class="b3-list b3-list--background">${getRelationHTML(configItem.ids)}</ul>
</div>`,
        width: isMobile() ? "92vw" : "520px",
    });

    const addRelation = () => {
        if (/\d{14}-\w{7}/.test(inputElement.value)) {
            if (!configItem.ids.includes(inputElement.value)) {
                configItem.ids.push(inputElement.value);
                updateRelation(pdf, config);
                rectElement.dataset.relations = configItem.ids;
                dialog.element.querySelector(".b3-list").innerHTML = getRelationHTML(configItem.ids);
            }
            inputElement.value = "";
        } else {
            showMessage("ID " + window.siyuan.languages.invalid);
        }
    };

    const updateRelation = (pdf: any, config: any) => {
        saveConfig(pdf, config);
    };

    const inputElement = dialog.element.querySelector(".b3-text-field") as HTMLInputElement;
    inputElement.focus();
    inputElement.addEventListener("keydown", (event) => {
        if (event.isComposing) {
            return;
        }
        if (event.key === "Enter") {
            addRelation();
        }
    });
    dialog.element.addEventListener("click", (event) => {
        let target = event.target as HTMLElement;
        while (target && !target.classList.contains("b3-dialog__content")) {
            const type = target.getAttribute("data-type");
            if (type === "add") {
                addRelation();
                event.preventDefault();
                event.stopPropagation();
                break;
            } else if (type === "clear") {
                configItem.ids.splice(configItem.ids.indexOf(target.parentElement.textContent.trim()), 1);
                updateRelation(pdf, config);
                rectElement.dataset.relations = configItem.ids;
                dialog.element.querySelector(".b3-list").innerHTML = getRelationHTML(configItem.ids);
            }
            target = target.parentElement;
        }
    });
};

const hideToolbar = (element: HTMLElement) => {
    hideToolbarMenu(element);
    hideRectResizeHandles(element);
};

const hideToolbarMenu = (element: HTMLElement) => {
    element.querySelector(".pdf__util").classList.add("fn__none");
};

const isRectAnnotationElement = (element: HTMLElement) =>
    isPdfRectAnnotation(element.dataset.mode, element.childElementCount, element.dataset.content);

let rectElement: HTMLElement;
const showToolbar = (element: HTMLElement, range: Range, target?: HTMLElement) => {
    hideRectResizeHandles(element);
    if (target) {
        // 阻止 popover
        target.setAttribute("prevent-popover", "true");
        setTimeout(() => {
            target.removeAttribute("prevent-popover");
        }, 620);
    }

    const utilElement = element.querySelector(".pdf__util") as HTMLElement;
    utilElement.classList.remove("fn__none");

    if (range) {
        utilElement.classList.add("pdf__util--hide");
        const rects = range.getClientRects();
        const rect = rects[rects.length - 1];
        if (!rect) {
            utilElement.classList.add("fn__none");
            return false;
        }
        setPosition(utilElement, rect.left, rect.bottom);
        rectElement = null;
        return true;
    }
    rectElement = target;
    if (isRectAnnotationElement(target)) {
        target.classList.add("pdf__rect--selected");
        const annotationElement = target.firstElementChild as HTMLElement;
        ["nw", "ne", "sw", "se"].forEach(corner => {
            const handle = document.createElement("span");
            handle.className = `pdf__rect-resize pdf__rect-resize--${corner}`;
            annotationElement.append(handle);
        });
        const targetRect = annotationElement.getBoundingClientRect();
        annotationElement.querySelectorAll(".pdf__rect-resize").forEach((item: HTMLElement) => {
            const handleRect = item.getBoundingClientRect();
            const vertical = handleRect.top + handleRect.height / 2 < targetRect.top + targetRect.height / 2 ? "n" : "s";
            const horizontal = handleRect.left + handleRect.width / 2 < targetRect.left + targetRect.width / 2 ? "w" : "e";
            item.dataset.direction = vertical + horizontal;
        });
    }
    utilElement.classList.remove("pdf__util--hide");
    const targetRect = target.firstElementChild.getBoundingClientRect();
    setPosition(utilElement, targetRect.left, targetRect.bottom + 4, targetRect.height + 8);
    return true;
};

const getTextNode = (element: HTMLElement, isFirst: boolean) => {
    const spans = element.querySelectorAll('span[role="presentation"]');
    let index = isFirst ? 0 : spans.length - 1;
    while (spans[index]) {
        if (spans[index].textContent) {
            break;
        } else {
            if (isFirst) {
                index++;
            } else {
                index--;
            }
        }
    }
    return spans[index];
};

const getHightlightCoordsByRange = (pdf: any, color: string) => {
    const range = window.getSelection().getRangeAt(0);
    const startPageElement = hasClosestByClassName(range.startContainer, "page");
    if (!startPageElement) {
        return;
    }
    const startIndex = parseInt(
        startPageElement.getAttribute("data-page-number")) - 1;

    const endPageElement = hasClosestByClassName(range.endContainer, "page");
    if (!endPageElement) {
        return;
    }
    const endIndex = parseInt(endPageElement.getAttribute("data-page-number")) - 1;
    const content = escapeHtmlTextAndAttr(getPdfSelectionText(range));
    const startPage = pdf.pdfViewer.getPageView(startIndex);
    const startPageRect = startPage.canvas.getClientRects()[0];
    const startViewport = startPage.viewport;

    const cloneRange = range.cloneRange();
    if (startIndex !== endIndex) {
        range.setEndAfter(getTextNode(startPage.textLayer.div, false));
    }

    const startSelected = getTextAnnotationCoords(range, startViewport, startPageRect);

    let endSelected: number[][] = [];
    if (startIndex !== endIndex) {
        focusByRange(cloneRange);
        const endPage = pdf.pdfViewer.getPageView(endIndex);
        const endPageRect = endPage.canvas.getClientRects()[0];
        const endViewport = endPage.viewport;
        cloneRange.setStart(getTextNode(endPage.textLayer.div, true), 0);
        endSelected = getTextAnnotationCoords(cloneRange, endViewport, endPageRect);
    }

    const id = Lute.NewNodeID();
    const pages: {
        index: number
        positions: number[][]
    }[] = [];
    const results = [];
    if (startSelected.length > 0) {
        pages.push({
            index: startIndex,
            positions: startSelected,
        });
        results.push({
            index: startIndex,
            coords: startSelected,
            id,
            color,
            content,
            type: "text",
            mode: "text",
        });
    }
    if (endSelected.length > 0) {
        pages.push({
            index: endIndex,
            positions: endSelected,
        });
        results.push({index: endIndex, coords: endSelected, id, color, content, type: "text", mode: "text"});
    }
    if (pages.length === 0) {
        return;
    }
    setConfig(pdf, id, {
        pages,
        content,
        color,
        type: "text",
        mode: "text",
    });
    return results;
};

const getHightlightCoordsByRect = (pdf: any, color: string, rectResizeElement: HTMLElement, type: string) => {
    const rect = rectResizeElement.getBoundingClientRect();

    const startPageElement = hasClosestByClassName(document.elementFromPoint(rect.left, rect.top - 1), "page");
    if (!startPageElement) {
        return;
    }
    const startIndex = parseInt(
        startPageElement.getAttribute("data-page-number")) - 1;

    const startPage = pdf.pdfViewer.getPageView(startIndex);
    const startPageRect = startPage.canvas.getClientRects()[0];
    const startViewport = startPage.viewport;

    const startSelected = startViewport.convertToPdfPoint(
        rect.left - startPageRect.x,
        rect.top - startPageRect.y).concat(startViewport.convertToPdfPoint(rect.right - startPageRect.x,
        rect.bottom - startPageRect.y));

    const pages: {
        index: number
        positions: number[][]
    }[] = [
        {
            index: startPage.id - 1,
            positions: [startSelected],
        }];

    const id = Lute.NewNodeID();
    const content = `${pdf.appConfig.file.replace(location.origin, "").substr(8).replace(/-\d{14}-\w{7}.pdf$/, "")}-P${startPage.id}-${id}`;
    const result = [{
        index: startPage.id - 1,
        coords: [startSelected],
        id,
        color,
        content,
        type,
        mode: "rect",
    }];

    let endPageElement = document.elementFromPoint(rect.right, rect.bottom + 1);
    endPageElement = hasClosestByClassName(endPageElement, "page") as HTMLElement;
    if (endPageElement) {
        const endIndex = parseInt(
            endPageElement.getAttribute("data-page-number")) - 1;
        if (endIndex !== startIndex) {
            const endPage = pdf.pdfViewer.getPageView(endIndex);
            const endPageRect = endPage.canvas.getClientRects()[0];
            const endViewport = endPage.viewport;

            const endSelected = endViewport.convertToPdfPoint(
                rect.left - endPageRect.x,
                rect.top - endPageRect.y).concat(endViewport.convertToPdfPoint(rect.right - endPageRect.x,
                rect.bottom - endPageRect.y));
            pages.push({
                index: endPage.id - 1,
                positions: [endSelected],
            });
            result.push({
                index: endPage.id - 1,
                coords: [endSelected],
                id,
                color,
                content,
                type,
                mode: "rect",
            });
        }
    }

    setConfig(pdf, id, {
        pages,
        content,
        color,
        type,
        mode: "rect",
    });
    return result;
};

const getTextAnnotationCoords = (range: Range, viewport: any, pageRect: DOMRect) =>
    mergePdfTextAnnotationRects(Array.from(range.getClientRects())
        .filter(rect => rect.width > 0 && rect.height > 0)
        .map(rect => viewport.convertToPdfPoint(rect.left - pageRect.x, rect.top - pageRect.y)
            .concat(viewport.convertToPdfPoint(rect.right - pageRect.x, rect.bottom - pageRect.y))));

export const getPdfInstance = (element: HTMLElement) => {
    const registeredInstance = getRegisteredPdfInstance(element);
    if (registeredInstance) {
        return registeredInstance;
    }

    let pdfInstance;
    getAllModels().asset.find(item => {
        if (item.pdfObject && element && item.element && typeof item.element.contains !== "undefined" && item.element.contains(element)) {
            pdfInstance = item.pdfObject;
            return true;
        }
    });
    return pdfInstance;
};

export const getHighlight = (element: HTMLElement) => {
    const pdfInstance: any = getPdfInstance(element);
    // 未引用资源预览仍注册实例以支持键盘操作，但不访问批注文件。
    if (!pdfInstance || pdfInstance.appConfig.previewOnly) {
        return;
    }
    element.parentElement.querySelector(":scope > .pdf__rects")?.remove();
    const pageIndex = parseInt(
        element.parentElement.getAttribute("data-page-number")) - 1;
    const config = getConfig(pdfInstance);
    Object.keys(config).find(key => {
        const item = config[key];
        const page = item.pages.find((page: { index: number }) => {
            if (page.index === pageIndex) {
                return true;
            }
        });

        if (page) {
            showHighlight({
                index: pageIndex,
                coords: page.positions,
                id: key,
                color: item.color,
                content: item.content,
                type: item.type,
                mode: item.mode || "",
                ids: item.ids
            }, pdfInstance, pdfInstance.annoId === key);
        }
    });
};

const showHighlight = (selected: IPdfAnno, pdf: any, hl?: boolean) => {
    const pageIndex = selected.index;
    const page = pdf.pdfViewer.getPageView(pageIndex);
    const textLayerElement = page.textLayer.div;
    if (!textLayerElement.lastElementChild) {
        return;
    }

    const viewport = page.viewport.clone({rotation: 0}); // rotation https://github.com/siyuan-note/siyuan/issues/9831
    const pageElement = textLayerElement.parentElement;
    let rectsElement = pageElement.querySelector(":scope > .pdf__rects") as HTMLElement;
    if (!rectsElement) {
        rectsElement = document.createElement("div");
        rectsElement.className = "pdf__rects";
        pageElement.append(rectsElement);
    }
    rectsElement.style.width = textLayerElement.style.width;
    rectsElement.style.height = textLayerElement.style.height;
    rectsElement.style.transform = textLayerElement.style.transform;
    const mainRotation = textLayerElement.getAttribute("data-main-rotation");
    if (mainRotation) {
        rectsElement.setAttribute("data-main-rotation", mainRotation);
    } else {
        rectsElement.removeAttribute("data-main-rotation");
    }
    // 使用 setAttribute 构建元素，避免将 .sya 中的数据拼接到 HTML 中 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-fqpw-c3pj-w8g9
    const rectDiv = document.createElement("div");
    const isRectAnnotation = isPdfRectAnnotation(selected.mode, selected.coords.length, selected.content);
    rectDiv.className = "pdf__rect popover__block";
    rectDiv.setAttribute("data-node-id", selected.id);
    rectDiv.setAttribute("data-relations", selected.ids ? selected.ids.join(",") : "");
    rectDiv.setAttribute("data-mode", isRectAnnotation ? "rect" : (selected.mode || "text"));
    rectDiv.setAttribute("data-type", selected.type);
    rectDiv.style.setProperty("--pdf-annotation-color", selected.color);
    // 旧标注只在显示时合并矩形，保留文件中的原始坐标和矩形框选标注。
    const coords = isRectAnnotation ? selected.coords : mergePdfTextAnnotationRects(selected.coords);
    coords.forEach((rect) => {
        const rectChild = document.createElement("div");
        if (!setRectPosition(rectChild, page, rect, viewport)) {
            return;
        }
        rectDiv.append(rectChild);
    });
    rectDiv.setAttribute("data-content", selected.content);
    if (isRectAnnotation) {
        rectDiv.style.touchAction = "none";
        Array.from(rectDiv.children).forEach((rectChild: HTMLElement) => {
            ["n", "e", "s", "w"].forEach(direction => {
                const edge = document.createElement("span");
                edge.className = `pdf__rect-edge pdf__rect-edge--${direction}`;
                rectChild.append(edge);
            });
        });
    }
    rectsElement.append(rectDiv);
    if (hl) {
        hlPDFRect(rectsElement, selected.id);
    }
    return rectDiv;
};

const setRectPosition = (element: HTMLElement, page: any, rect: number[], viewport = page.viewport.clone({rotation: 0})) => {
    const bounds = pdfRectToViewport(viewport, rect);
    const width = Math.abs(bounds[0] - bounds[2]);
    if (width <= 0) {
        return false;
    }
    element.style.left = `${Math.min(bounds[0], bounds[2])}px`;
    element.style.top = `${Math.min(bounds[1], bounds[3])}px`;
    element.style.width = `${width}px`;
    element.style.height = `${Math.abs(bounds[1] - bounds[3])}px`;
    return true;
};

export const hlPDFRect = (element: HTMLElement, id: string) => {
    getRectElementsByNodeId(element, id).forEach(item => {
        if (item && item.firstElementChild) {
            const scrollElement = hasClosestByAttribute(item, "id", "viewerContainer");
            if (scrollElement) {
                const currentRect = item.firstElementChild.getBoundingClientRect();
                const scrollRect = scrollElement.getBoundingClientRect();
                if (currentRect.top < scrollRect.top) {
                    scrollElement.scrollTop = scrollElement.scrollTop - (scrollRect.top - currentRect.top) -
                        (scrollRect.height - currentRect.height) / 2;
                } else if (currentRect.bottom > scrollRect.bottom) {
                    scrollElement.scrollTop = scrollElement.scrollTop + (currentRect.bottom - scrollRect.bottom) +
                        (scrollRect.height - currentRect.height) / 2;
                }
            }
            item.classList.add("pdf__rect--hl");
            setTimeout(() => {
                item.classList.remove("pdf__rect--hl");
            }, 1500);
        }
    });
};

const copyAnno = (idPath: string, fileName: string, pdf: any, annotationElement = rectElement, automatic = false) => {
    const request = {};
    rectCopyRequests.set(annotationElement, request);
    const pdfDocument = pdf.pdfDocument;
    // 复制过程跨越计时器和异步截图，关闭或替换阅读器后不再访问页面及写入剪贴板。
    const isActive = () => !pdf._destroyed && pdf.pdfDocument === pdfDocument &&
        annotationElement.isConnected && rectCopyRequests.get(annotationElement) === request;
    const canCopy = async () => {
        if (!isActive()) {
            return false;
        }
        if (!automatic) {
            return true;
        }
        try {
            const text = await readText(true);
            return isActive() &&
                typeof text === "string" && text.startsWith(`<<${idPath} `);
        } catch (error) {
            return false;
        }
    };
    const mode = annotationElement.getAttribute("data-mode");
    const content = annotationElement.getAttribute("data-content");
    const pageElement = hasClosestByClassName(annotationElement, "page");
    const pageIndex = pageElement ? parseInt(pageElement.getAttribute("data-page-number")) - 1 : -1;
    const annotation = getConfig(pdf)?.[annotationElement.getAttribute("data-node-id")] as IPdfAnno;
    const positions = annotation?.pages?.find(item => item.index === pageIndex)?.positions;
    const positionHash = positions ? md5(JSON.stringify(positions)).substring(0, 7) : "";
    const position = positions?.[0];
    const initialCopyCheck = canCopy();
    setTimeout(async () => {
        if (!await initialCopyCheck || !await canCopy()) {
            return;
        }
        if (mode === "rect" ||
            (mode === "" && annotationElement.childElementCount === 1 && content.startsWith(fileName)) // 兼容历史，以前没有 mode
        ) {
            if (!position || pageIndex < 0) {
                return;
            }
            getRectImgData(pdf, pageIndex + 1, position).then(async (imageData) => {
                if (!await canCopy()) {
                    return;
                }
                let msg = "";
                if (!automatic && Constants.SIZE_UPLOAD_TIP_SIZE <= imageData.blob.size) {
                    msg = window.siyuan.languages.uploadFileTooLarge.replace("${x}", content + ".png")
                        .replace("${y}", filesize(imageData.blob.size, {standard: "iec"}));
                }
                const capture = async () => {
                    if (!await canCopy()) {
                        return false;
                    }
                    const imageName = getRectImageName(content, imageData.rotation, positionHash,
                        PDF_RECT_CAPTURE_PROFILE);
                    const assetsDirPath = getPdfAnnotationAssetsDirPath(pdf.appConfig.file, location.origin);
                    if (assetsDirPath === null) {
                        return false;
                    }
                    const response = await uploadStandaloneAssetFiles([
                        new File([imageData.blob], imageName, {type: imageData.blob.type}),
                    ], {
                        source: "programmatic",
                        target: "pdf-annotation",
                        requiredFileCount: 1,
                        extraData: {
                            skipIfDuplicated: "true",
                            ...(assetsDirPath ? {assetsDirPath} : {}),
                        },
                    });
                    const path = getAssetUploadSuccesses(response?.data)[0]?.path;
                    if (path && await canCopy()) {
                        writeText(`<<${idPath} "${content}">>
![](${path}){: style="width: ${imageData.displayWidth}px;"}`);
                        return true;
                    }
                    return false;
                };
                // 没有超限提示时不必打断用户，直接截图并写入引用
                if (!msg) {
                    void capture();
                    return;
                }
                confirmDialog({
                    titleIcon: "iconUpload",
                    title: window.siyuan.languages.upload,
                    text: msg,
                    confirm: capture,
                });
            }).catch((error) => {
                if (isActive()) {
                    console.error(error);
                }
            });
        } else {
            writeText(`<<${idPath} "${content}">>`);
        }
    }, Constants.TIMEOUT_DBLCLICK);
};

async function getRectImgData(pdfObj: any, pageNumber: number, position: number[]) {
    const pageView = pdfObj.pdfViewer.getPageView(pageNumber - 1);
    if (!pageView) {
        throw new Error(`PDF page view ${pageNumber} is unavailable`);
    }

    const pdfPage = await pdfObj.pdfDocument.getPage(pageNumber);
    const totalRotation = ((pageView.rotation + pageView.pdfPageRotate) % 360 + 360) % 360;
    const targetViewport = pdfPage.getViewport({
        scale: PDF_RECT_CAPTURE_SCALE,
        rotation: totalRotation,
    });
    const targetRect = pdfRectToViewport(targetViewport, position);
    const captureScale = getLimitedCaptureScale(targetRect);
    if (captureScale <= 0) {
        throw new Error("PDF rectangle annotation has invalid coordinates");
    }

    const viewport = pdfPage.getViewport({scale: captureScale, rotation: totalRotation});
    const captureBounds = getCaptureCanvasBounds(pdfRectToViewport(viewport, position));
    const captureViewport = pdfPage.getViewport({
        scale: captureScale,
        rotation: totalRotation,
        offsetX: -captureBounds.left,
        offsetY: -captureBounds.top,
    });
    const captureCanvas = document.createElement("canvas");
    captureCanvas.width = captureBounds.width;
    captureCanvas.height = captureBounds.height;

    const captureCtx = captureCanvas.getContext("2d");
    if (!captureCtx) {
        throw new Error("Unable to create a canvas context for the PDF rectangle annotation");
    }
    await pdfPage.render({
        canvasContext: captureCtx,
        viewport: captureViewport,
    }).promise;

    const displayViewport = pdfPage.getViewport({scale: PDF_RECT_DISPLAY_SCALE, rotation: totalRotation});
    const displayWidth = Math.min(
        getCaptureDisplayWidth(pdfRectToViewport(displayViewport, position)),
        captureBounds.width,
    );
    const blob = await new Promise<Blob>((resolve, reject) => {
        captureCanvas.toBlob((result) => {
            if (result) {
                resolve(result);
            } else {
                reject(new Error("Unable to encode the PDF rectangle annotation"));
            }
        }, "image/png");
    });
    return {blob, rotation: totalRotation, displayWidth};
}

const removeAnno = (pdf: any, element: HTMLElement, id: string) => {
    const file = pdf.appConfig.file;
    const isCurrent = () => element.isConnected && getRegisteredPdfInstance(element) === pdf && pdf.appConfig.file === file;
    const remove = () => {
        if (!isCurrent()) {
            return;
        }
        const config = getConfig(pdf);
        if (!config?.[id]) {
            return;
        }
        delete config[id];
        getRectElementsByNodeId(element, id).forEach(item => {
            item.remove();
        });
        saveConfig(pdf, config);
    };
    fetchPost("/api/block/getRefIDsByFileAnnotationID", {
        id,
        notebook: new URL(file, location.origin).searchParams.get("box") || "",
    }, (response) => {
        if (response.code !== 0 || !isCurrent()) {
            return;
        }
        const count = response.data.refDefs.length;
        if (count > 0) {
            confirmDialog({
                title: window.siyuan.languages.deleteOpConfirm,
                text: window.siyuan.languages.pdfAnnotationDeleteRefConfirm.replace("${x}", count.toString()),
                confirm: remove,
                isDelete: true,
            });
        } else {
            remove();
        }
    });
};

const setConfig = (pdf: any, id: string, data: IPdfAnno) => {
    const config = getConfig(pdf);
    config[id] = data;
    saveConfig(pdf, config);
};

const getConfig = (pdf: any) => {
    if (pdf.appConfig.config) {
        getAnnotationSaveQueue(pdf, pdf.appConfig.config);
        return pdf.appConfig.config;
    }
    const file = pdf.appConfig.file;
    const urlPath = file.replace(location.origin, "").substr(1) + ".sya";
    fetchPost("/api/asset/getFileAnnotation", {
        path: urlPath,
    }, (response) => {
        if (pdf.appConfig.file !== file || pdf.appConfig.config || (response.code !== 0 && response.code !== 1)) {
            return;
        }
        let config: Record<string, IPdfAnno> = {};
        if (response.code === 0) {
            try {
                config = JSON.parse(response.data.data);
            } catch (e) {
                showMessage(window.siyuan.languages.pdfAnnotationSaveFailed, 0, "error");
                return;
            }
        }
        if (!config || typeof config !== "object" || Array.isArray(config)) {
            showMessage(window.siyuan.languages.pdfAnnotationSaveFailed, 0, "error");
            return;
        }
        pdf.appConfig.config = config;
        getAnnotationSaveQueue(pdf, config);
    });
};
