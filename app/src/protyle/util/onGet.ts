import type {BlockQueryRequestInput} from "../../types/api";
import {Constants} from "../../constants";
import {syncRelatedAVEditor} from "../render/av/relatedView";
import {hideElements} from "../ui/hideElements";
import {fetchPost} from "../../util/fetch";
import {migrateLegacyMindmapsBeforeRender} from "../render/listMindmap/migrate";
import {resolveVisibleListMindmapBlock} from "../render/listMindmap/render";
import {revealTabsForTarget} from "../render/tabsRender";
import {getTabReadingID} from "../wysiwyg/tabsReading";
import {bgFade, scrollCenter} from "../../util/highlightById";
/// #if !MOBILE
import {pushBack} from "../../util/backForward";
/// #endif
import {focusBlock, focusByOffset} from "./selection";
import {hasClosestByAttribute} from "./hasClosest";
import {preventScroll} from "../scroll/preventScroll";
import {removeLoading} from "../ui/initUI";
import {isMobile} from "../../util/functions";
import {foldPassiveType} from "../wysiwyg/renderBacklink";
import {showMessage} from "../../dialog/message";
import {avRender} from "../render/av/render";
import {clearReadonlyAVState} from "../render/av/readonlyState";
import {refreshCalendarReadonly} from "../render/av/calendar/render";
import {hideTooltip} from "../../dialog/tooltip";
import {stickyRow} from "../render/av/row";
import {getContenteditableElement} from "../wysiwyg/getBlock";
import {activeBlur} from "../../mobile/util/keyboardToolbar";
import {isEncryptedBox} from "../../util/pathName";
import {
    invalidateHeadingNumberRefresh,
    queueHeadingNumberRefresh,
    renderHeadingNumbers
} from "./headingNumber";
import {
    containsCurrentSelection,
    markDocumentBoundaryLoaded,
    updateDocumentBottomEof,
    updateDocumentTopEof,
} from "./documentRange";
import {disabledWYSIWYG} from "./disabledWYSIWYG";
import {getEmbeddedDocInfoResponse} from "./docInfo";
import {updateWidgetCacheVersion} from "./widgetCache";
import {normalizeHTMLAssetIFrameSources} from "../../asset/html";
import {sanitizeInlineMemoContent} from "./inlineMemo";
import {getSavedTabFocusTarget, hasFocusOffsets} from "./focusRestore";
import {isAndroid, isIPhone, isPhablet} from "./compatibility";
import {forEachPluginSubscriber} from "../../plugin/EventBusCore";
import {disposeCustomBlocksInElement, setCustomBlockRootReady} from "../../plugin/customBlockRender";
import {invalidateTrackedRanges, invalidateTrackedRangesInElement} from "./trackedRange";
import {areProtylePluginExtensionsEnabled, ignoresProtyleEditLock} from "../runtimeCapabilities";
import {updateBackgroundActions} from "../header/backgroundActions";
import {recordRestoredSpellcheckFocus} from "./spellcheckFocus";
import {applyPublishFoldStates} from "./viewFold";
import {getInsertedRenderRoots, renderContent} from "./renderContent";
import {beginPerformance} from "./performance";
import {deferDocumentTitleNavigation} from "../header/documentTitleNavigation";
/// #if MOBILE
import {updateMobileTitleReadonly} from "./setEditMode";
import {pauseMobileBarsScroll} from "../../mobile/util/mobileBars";
import {updateMobileBottomBacklinkPanel} from "../../mobile/util/bottomBacklink";
/// #endif

export const onGet = (options: {
    data: IWebSocketData,
    protyle: IProtyle,
    action?: TProtyleAction[],
    scrollAttr?: IScrollAttr
    updateReadonly?: boolean,
    scrollPosition?: ScrollLogicalPosition,
    afterCB?: () => void,
    beforeAVRender?: () => void,
    afterAVRender?: () => void | Promise<void>,
    onAVRenderError?: () => void,
    dataDocType?: string,
    isValid?: () => boolean,
    focusAfterZoom?: boolean,
    suppressFocus?: boolean,
}, sourceTitleFlushed?: IProtyle["title"]) => {
    if (options.isValid && !options.isValid()) {
        options.onAVRenderError?.();
        return;
    }
    if (options.data.code === 0 && options.protyle.title?.prepareForDocumentSwitch &&
        !options.action?.includes(Constants.CB_GET_APPEND) && !options.action?.includes(Constants.CB_GET_BEFORE) &&
        sourceTitleFlushed !== options.protyle.title && deferDocumentTitleNavigation(options.protyle,
            options.data.data.rootID, title => onGet(options, title), options.onAVRenderError)) {
        return;
    }
    if (!options.action) {
        options.action = [];
    }
    if (!options.action.includes(Constants.CB_GET_APPEND) &&
        !options.action.includes(Constants.CB_GET_BEFORE)) {
        options.protyle.scroll?.invalidateDynamicLoad(options.protyle);
    }
    options.protyle.wysiwyg.element.removeAttribute("data-top");
    if (options.data.code === 1) {
        // 其他报错
        if (!options.action.includes(Constants.CB_GET_APPEND)) {    // 向下加载时块可能还没有创建 https://github.com/siyuan-note/siyuan/issues/10851
            invalidateTrackedRanges(options.protyle);
            if (options.protyle.model) {
                options.protyle.model.parent.parent.removeTab(options.protyle.model.parent.id);
            } else {
                options.protyle.element.innerHTML = `<div class="ft__smaller ft__secondary b3-form__space--small" contenteditable="false">${window.siyuan.languages.refExpired}</div>`;
            }
        }
        return;
    }
    if (options.data.code === 3) {
        // block not found
        invalidateTrackedRanges(options.protyle);
        return;
    }
    if (!options.action.includes(Constants.CB_GET_APPEND) &&
        !options.action.includes(Constants.CB_GET_BEFORE)) {
        invalidateTrackedRanges(options.protyle);
    }
    options.protyle.notebookId = options.data.data.box;
    options.protyle.path = options.data.data.path;

    if (options.data.data.eof && !options.scrollAttr) {
        if (options.action.includes(Constants.CB_GET_BEFORE)) {
            markDocumentBoundaryLoaded(options.protyle.wysiwyg.element, "before");
        } else {
            options.protyle.wysiwyg.element.lastElementChild.setAttribute("data-eof", "2");
        }
        updateDocumentBottomEof(
            options.protyle.wysiwyg.element,
            options.action.includes(Constants.CB_GET_BEFORE)
        );
        if (options.data.data.mode !== 4) {
            return;
        }
    }
    hideElements(["gutterOnly"], options.protyle);
    options.protyle.block.parentID = options.data.data.parentID;
    options.protyle.block.parent2ID = options.data.data.parent2ID;
    options.protyle.block.rootID = options.data.data.rootID;
    options.protyle.block.showAll = options.action.includes(Constants.CB_GET_ALL);
    options.protyle.block.mode = options.data.data.mode;
    options.protyle.block.blockCount = options.data.data.blockCount;
    options.protyle.block.scroll = options.data.data.scroll;
    options.protyle.block.action = options.action;
    const replacesDocument = options.data.data.mode === 0 || options.data.data.mode === 3;
    const refreshHeadingNumbers = replacesDocument && !options.data.data.headingNumbers &&
        window.siyuan.config.editor.headingNumber;
    if (replacesDocument) {
        invalidateHeadingNumberRefresh(options.protyle);
        options.protyle.block.headingNumbers = options.data.data.headingNumbers || {};
    } else if (options.data.data.headingNumbers) {
        options.protyle.block.headingNumbers = options.data.data.headingNumbers;
    }
    if (!options.action.includes(Constants.CB_GET_UNCHANGEID)) {
        options.protyle.block.id = options.data.data.id;    // 非缩放情况时不一定是 rootID（搜索打开页签）；缩放时必为缩放 id，否则需查看代码
        options.protyle.scroll.lastScrollTop = 0;
        options.protyle.contentElement.scrollTop = 0;
        options.protyle.wysiwyg.element.setAttribute("data-doc-type", options.dataDocType || options.data.data.type);
    }

    if (options.protyle.options.render.title && options.protyle.title.element.getAttribute("data-render") !== "true") {
        // 文档A的大纲，关闭文档A后，点击大纲无法渲染头部
    } else if (options.action.includes(Constants.CB_GET_APPEND) || options.action.includes(Constants.CB_GET_BEFORE) || options.action.includes(Constants.CB_GET_HTML)) {
        if (options.protyle.options.render.title && options.protyle.options.render.hideTitleOnZoom) {
            if (options.protyle.block.showAll) {
                options.protyle.title.element.classList.add("fn__none");
            } else {
                options.protyle.title.element.classList.remove("fn__none");
            }
        }
        // 防止动态加载加载过多的内容
        setHTML({
            content: options.data.data.content,
            eof: options.data.data.eof,
            expand: options.data.data.isBacklinkExpand,
            action: options.action,
            scrollAttr: options.scrollAttr,
            updateReadonly: options.updateReadonly,
            isSyncing: options.data.data.isSyncing,
            refreshHeadingNumbers,
            afterCB: options.afterCB,
            beforeAVRender: options.beforeAVRender,
            afterAVRender: options.afterAVRender,
            onAVRenderError: options.onAVRenderError,
            isValid: options.isValid,
            scrollPosition: options.scrollPosition,
            focusAfterZoom: options.focusAfterZoom,
            suppressFocus: options.suppressFocus,
        }, options.protyle);
        removeLoading(options.protyle);
        return;
    }

    if (options.data.data.publishAccessRequired) {
        setHTML({
            content: options.data.data.content,
            eof: options.data.data.eof,
            expand: options.data.data.isBacklinkExpand,
            action: options.action,
            scrollAttr: options.scrollAttr,
            updateReadonly: options.updateReadonly,
            isSyncing: options.data.data.isSyncing,
            refreshHeadingNumbers,
            afterCB: options.afterCB,
            beforeAVRender: options.beforeAVRender,
            afterAVRender: options.afterAVRender,
            onAVRenderError: options.onAVRenderError,
            isValid: options.isValid,
            scrollPosition: options.scrollPosition,
            focusAfterZoom: options.focusAfterZoom,
            suppressFocus: options.suppressFocus,
        }, options.protyle);
        removeLoading(options.protyle);
        return;
    }

    const renderDoc = (response: IWebSocketData) => {
        if (options.isValid && !options.isValid()) {
            options.onAVRenderError?.();
            return;
        }
        if (options.protyle.options.render.title) {
            // 页签没有打开
            options.protyle.title.render(options.protyle, response, options.suppressFocus);
        } else {
            if (options.protyle.options.render.background) {
                options.protyle.background.render(response.data.ial, options.protyle.block.rootID);
            }
            options.protyle.wysiwyg.renderCustom(response.data.ial);
        }

        setHTML({
            content: options.data.data.content,
            eof: options.data.data.eof,
            expand: options.data.data.isBacklinkExpand,
            action: options.action,
            scrollAttr: options.scrollAttr,
            updateReadonly: options.updateReadonly,
            isSyncing: options.data.data.isSyncing,
            refreshHeadingNumbers,
            afterCB: options.afterCB,
            beforeAVRender: options.beforeAVRender,
            afterAVRender: options.afterAVRender,
            onAVRenderError: options.onAVRenderError,
            isValid: options.isValid,
            scrollPosition: options.scrollPosition,
            focusAfterZoom: options.focusAfterZoom,
            suppressFocus: options.suppressFocus,
        }, options.protyle);
        removeLoading(options.protyle);
    };
    const embeddedDocInfoResponse = getEmbeddedDocInfoResponse(options.data);
    if (embeddedDocInfoResponse) {
        renderDoc(embeddedDocInfoResponse);
        return;
    }

    const docInfoParam: BlockQueryRequestInput = {
        id: options.protyle.block.rootID
    };
    if (isEncryptedBox(options.protyle.notebookId)) {
        docInfoParam.notebook = options.protyle.notebookId;
    }
    fetchPost("/api/block/getDocInfo", docInfoParam, renderDoc);
};

const setHTML = (options: {
    content: string,
    eof: boolean,
    action?: string[],
    isSyncing: boolean,
    expand: boolean,
    updateReadonly?: boolean,
    scrollAttr?: IScrollAttr,
    scrollPosition?: ScrollLogicalPosition,
    refreshHeadingNumbers?: boolean,
    afterCB?: () => void,
    beforeAVRender?: () => void,
    afterAVRender?: () => void | Promise<void>,
    onAVRenderError?: () => void,
    focusAfterZoom?: boolean,
    suppressFocus?: boolean,
    isValid?: () => boolean,
}, protyle: IProtyle) => {
    if (options.isValid && !options.isValid()) {
        options.onAVRenderError?.();
        return;
    }
    if (!options.isSyncing && migrateLegacyMindmapsBeforeRender(protyle, options.content, options.action || [], content => {
        setHTML({...options, content}, protyle);
    })) {
        return;
    }
    if (protyle.contentElement.classList.contains("fn__none") && protyle.wysiwyg.element.innerHTML !== "") {
        options.onAVRenderError?.();
        return;
    }
    const timing = beginPerformance("editor.content");
    try {
        setCustomBlockRootReady(protyle.wysiwyg.element, false);

        // XSS in inline memo elements https://github.com/siyuan-note/siyuan/issues/15280
        const parser = new DOMParser();
        const doc = parser.parseFromString(options.content, "text/html");
        doc.querySelectorAll("[data-inline-memo-content]").forEach(item => {
            const content = item.getAttribute("data-inline-memo-content");
            if (content) {
                item.setAttribute("data-inline-memo-content", sanitizeInlineMemoContent(content));
            }
        });
        normalizeHTMLAssetIFrameSources(doc);
        updateWidgetCacheVersion(doc, Constants.SIYUAN_VERSION);
        protyle.wysiwyg.prepareBlockVirtualization(
            doc.body,
            !options.action.includes(Constants.CB_GET_APPEND) && !options.action.includes(Constants.CB_GET_BEFORE)
        );
        options.content = doc.body.innerHTML;
        timing?.stage("dom");
        let renderRoots: Element[] = [protyle.wysiwyg.element];
        const REMOVED_OVER_HEIGHT = protyle.contentElement.clientHeight * 8;
        const updateReadonly = typeof options.updateReadonly === "undefined" ? protyle.wysiwyg.element.innerHTML === "" : options.updateReadonly;
        if (options.action.includes(Constants.CB_GET_APPEND)) {
            // 动态加载移除
            if (!protyle.wysiwyg.element.querySelector(".protyle-wysiwyg--select") &&
                !protyle.scroll.shouldKeepLoadedContent() && protyle.contentElement.scrollHeight > REMOVED_OVER_HEIGHT) {
                let removeElement = protyle.wysiwyg.element.firstElementChild as HTMLElement;
                const removeElements = [];
                while (protyle.wysiwyg.element.childElementCount - removeElements.length > 2 &&
                protyle.wysiwyg.element.lastElementChild !== removeElement) {
                    if (containsCurrentSelection(removeElement)) {
                        break;
                    }
                    if (protyle.contentElement.scrollHeight - removeElement.offsetTop > REMOVED_OVER_HEIGHT) {
                        removeElements.push(removeElement);
                    } else {
                        break;
                    }
                    removeElement = removeElement.nextElementSibling as HTMLElement;
                }
                if (removeElements.length > 0) {
                    updateDocumentTopEof(protyle.wysiwyg.element, false);
                    const lastRemoveTop = removeElement.getBoundingClientRect().top;
                    removeElements.forEach(item => {
                        invalidateTrackedRangesInElement(protyle, item);
                        disposeCustomBlocksInElement(item);
                        item.remove();
                    });
                    protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + (removeElement.getBoundingClientRect().top - lastRemoveTop) - 1;
                    protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop;
                    hideElements(["toolbar"], protyle);
                }
            }
            const boundary = protyle.wysiwyg.element.lastElementChild;
            protyle.wysiwyg.element.insertAdjacentHTML("beforeend", options.content);
            renderRoots = getInsertedRenderRoots(protyle.wysiwyg.element, boundary, false);
        } else if (options.action.includes(Constants.CB_GET_BEFORE)) {
            const firstElement = protyle.wysiwyg.element.firstElementChild as HTMLElement;
            const lastTop = firstElement.getBoundingClientRect().top;
            protyle.wysiwyg.element.insertAdjacentHTML("afterbegin", options.content);
            renderRoots = getInsertedRenderRoots(protyle.wysiwyg.element, firstElement, true);
            protyle.contentElement.scrollTop = protyle.contentElement.scrollTop + (firstElement.getBoundingClientRect().top - lastTop);
            protyle.scroll.lastScrollTop = protyle.contentElement.scrollTop;
            // 动态加载移除
            if (!protyle.wysiwyg.element.querySelector(".protyle-wysiwyg--select") &&
                !protyle.scroll.shouldKeepLoadedContent()) {
                const removeElements: Element[] = [];
                let childCount = protyle.wysiwyg.element.childElementCount;
                let scrollHeight = protyle.contentElement.scrollHeight;
                let lastElement = protyle.wysiwyg.element.lastElementChild;
                while (childCount > 2 && scrollHeight > REMOVED_OVER_HEIGHT && lastElement.getBoundingClientRect().top > window.innerHeight) {
                    if (containsCurrentSelection(lastElement)) {
                        break;
                    }
                    removeElements.push(lastElement);
                    lastElement = lastElement.previousElementSibling;
                    childCount--;
                    scrollHeight -= lastElement.clientHeight + 8;   // 大部分元素的 margin
                }
                removeElements.forEach((item) => {
                    invalidateTrackedRangesInElement(protyle, item);
                    disposeCustomBlocksInElement(item);
                    item.remove();
                });
                hideElements(["toolbar"], protyle);
            }
        } else {
            invalidateTrackedRanges(protyle);
            disposeCustomBlocksInElement(protyle.wysiwyg.element);
            protyle.wysiwyg.element.innerHTML = options.content;
            updateDocumentTopEof(protyle.wysiwyg.element);
            // 设置 innerHTML 会导致浏览器将 scrollTop 重置为 0，此处立即恢复以避免页面跳转到开头
            // https://github.com/siyuan-note/siyuan/issues/17886
            if (options.scrollAttr && typeof options.scrollAttr.scrollTop === "number") {
                protyle.contentElement.scrollTop = options.scrollAttr.scrollTop;
                protyle.scroll.lastScrollTop = options.scrollAttr.scrollTop;
            }
        }

        void applyPublishFoldStates(protyle);
        if (options.eof) {
            if (options.action.includes(Constants.CB_GET_BEFORE)) {
                markDocumentBoundaryLoaded(protyle.wysiwyg.element, "before");
            } else {
                protyle.wysiwyg.element.lastElementChild?.setAttribute("data-eof", "2");
            }
        }
        updateDocumentBottomEof(protyle.wysiwyg.element);

        /// #if MOBILE
        renderRoots.forEach(root => root.querySelectorAll("video, audio").forEach(item => {
            item.addEventListener("playing", () => {
                activeBlur();
            });
        }));
        /// #endif
        // https://github.com/siyuan-note/siyuan/issues/10528
        if (!protyle.block.showAll && protyle.wysiwyg.element.childElementCount === 1 && protyle.wysiwyg.element.firstElementChild.classList.contains("p")) {
            const editElement = getContenteditableElement(protyle.wysiwyg.element.firstElementChild);
            if (editElement && editElement.textContent === "") {
                editElement.classList.add("protyle-wysiwyg--empty");
                /// #if MOBILE
                editElement.setAttribute("placeholder", window.siyuan.languages.emptyMobilePlaceholder);
                /// #else
                editElement.setAttribute("placeholder", window.siyuan.languages.emptyPlaceholder);
                /// #endif
            }
        }

        if (options.action.includes(Constants.CB_GET_BACKLINK)) {
            foldPassiveType(options.expand, protyle.wysiwyg.element);
        }
        timing?.stage("render");
        timing?.count("render_roots", renderRoots.length);
        timing?.count("loaded_blocks", protyle.wysiwyg.element.childElementCount);
        const avRendering = renderContent(protyle, renderRoots, options.beforeAVRender, options.isValid);
        void avRendering.then(rendered => {
            if (rendered && (!options.isValid || options.isValid())) {
                return options.afterAVRender?.();
            }
            options.onAVRenderError?.();
        }).catch(error => {
            console.error(error);
            options.onAVRenderError?.();
        });
        timing?.stage("state");
        renderHeadingNumbers(protyle);
        if (options.refreshHeadingNumbers) {
            queueHeadingNumberRefresh(protyle);
        }
        protyle.databaseAttributePanel?.render();
        if (options.action.includes(Constants.CB_GET_HISTORY)) {
            return;
        }
        if (protyle.options.render.scroll) {
            protyle.scroll.update(protyle);
        }
        if (options.action.includes(Constants.CB_GET_FOCUSFIRST)) {
            // settimeout 时间需短一点，否则定位后快速滚动无效
            const headerHeight = protyle.wysiwyg.element.offsetTop - 16;
            preventScroll(protyle, headerHeight, Constants.TIMEOUT_INPUT);
            protyle.contentElement.scrollTop = headerHeight;
        }
        if (options.isSyncing) {
            disabledForeverProtyle(protyle);
        } else {
            // 移动端横屏的空白区域承载顶部栏控件，同步提示仅在桌面端清理。
            if (protyle.breadcrumb && !isMobile()) {
                protyle.breadcrumb.element.nextElementSibling.textContent = "";
            }
            if (protyle.element.hasAttribute("disabled-forever")) {
                if (ignoresProtyleEditLock(protyle) || protyle.wysiwyg.element.getAttribute(Constants.CUSTOM_SY_READONLY) !== "true") {
                    protyle.disabled = false;
                }
                protyle.element.removeAttribute("disabled-forever");
            }
            if (options.action.includes(Constants.CB_GET_OPENNEW) && window.siyuan.config.editor.readOnly && !window.siyuan.config.readonly) {
                enableProtyle(protyle);
            } else {
                setReadonlyByConfig(protyle, updateReadonly);
            }
        }
        setCustomBlockRootReady(protyle.wysiwyg.element, true);

        const tabItem = protyle.wysiwyg.element.querySelector(`[data-type="NodeTabItem"][data-node-id="${protyle.block.id}"]`);
        if (tabItem) {
            // 浮窗和聚焦视图默认展示被引用的页签，不改写文档中的选中状态。
            revealTabsForTarget(tabItem, false);
        }
        focusElementById(protyle, options.action, options.scrollAttr, options.scrollPosition,
            options.focusAfterZoom, options.suppressFocus);

        if (options.action.includes(Constants.CB_GET_SETID) ||
            (protyle.model && !protyle.block.showAll)) {
            // 完整文档在定位后需将 block.id 恢复为 rootID，聚焦状态下则保留聚焦块 ID
            protyle.block.id = protyle.block.rootID;
            protyle.wysiwyg.element.setAttribute("data-doc-type", "NodeDocument");
        }
        protyle.options.defIds?.forEach(item => {
            protyle.wysiwyg.element.querySelectorAll(`[data-id="${item}"]`).forEach(item => {
                item.classList.add("def--mark");
            });
        });
        protyle.options.defIds = [];
        if (options.action.includes(Constants.CB_GET_APPEND) || options.action.includes(Constants.CB_GET_BEFORE)) {
            if (areProtylePluginExtensionsEnabled(protyle)) {
                forEachPluginSubscriber("loaded-protyle-dynamic", eventBus => {
                    eventBus.emit("loaded-protyle-dynamic", {
                        protyle,
                        position: options.action.includes(Constants.CB_GET_APPEND) ? "afterend" : "beforebegin"
                    });
                });
            }
            return;
        }

        updateBackgroundActions(protyle);

        if (protyle.options.render.breadcrumb) {
            protyle.breadcrumb.toggleExit(!options.action.includes(Constants.CB_GET_ALL));
            protyle.breadcrumb.render(protyle);
        }
        /// #if MOBILE
        if (window.siyuan.mobile?.editor?.protyle === protyle) {
            void updateMobileBottomBacklinkPanel(protyle).catch(error => console.error(error));
        }
        /// #endif
        if (options.afterCB) {
            options.afterCB();
        }
        // 需等待 afterCB 执行后 resize 计算出高度后再进行计算
        // 屏幕太高的页签 https://github.com/siyuan-note/siyuan/issues/5018
        if (options.scrollAttr && !protyle.scroll.element.classList.contains("fn__none") &&
            !protyle.element.classList.contains("block__edit") &&   // 不能为浮窗，否则悬浮为根文档无法打开整个文档 https://github.com/siyuan-note/siyuan/issues/9082
            protyle.wysiwyg.element.lastElementChild.getAttribute("data-eof") !== "2" &&
            protyle.contentElement.scrollHeight > 0 && // 没有激活的页签 https://github.com/siyuan-note/siyuan/issues/5255
            !options.action.includes(Constants.CB_GET_FOCUSFIRST) && // 防止 eof 为true https://github.com/siyuan-note/siyuan/issues/5291
            protyle.contentElement.scrollHeight <= protyle.contentElement.clientHeight) {
            protyle.scroll.loadDynamic(protyle, 2);
        }
        // 动态滚动条拖拽到最后几个块时需多加载一点块 https://github.com/siyuan-note/siyuan/issues/16906
        if (options.action.includes(Constants.CB_GET_FOCUSFIRST) &&
            protyle.wysiwyg.element.getBoundingClientRect().top > protyle.breadcrumb.element.getBoundingClientRect().bottom) {
            protyle.scroll.loadDynamic(protyle, 1);
        }
        if (options.scrollAttr && !protyle.scroll.element.classList.contains("fn__none") && !protyle.element.classList.contains("fn__none")) {
            // 使用动态滚动条定位到最后一个块，重启后无法触发滚动事件，需要再次更新 index
            const startId = options.scrollAttr.startId || protyle.wysiwyg.element.firstElementChild?.getAttribute("data-node-id");
            if (startId) {
                protyle.scroll.updateIndex(protyle, startId, (index) => {
                    // https://github.com/siyuan-note/siyuan/issues/8224
                    // https://github.com/siyuan-note/siyuan/issues/10716
                    if (index > 1 && protyle.block.blockCount > 1 && protyle.contentElement.scrollHeight <= protyle.contentElement.clientHeight) {
                        showMessage(window.siyuan.languages.scrollGetMore);
                    }
                });
            }

        }
        if (areProtylePluginExtensionsEnabled(protyle)) {
            forEachPluginSubscriber("loaded-protyle-static", eventBus => {
                eventBus.emit("loaded-protyle-static", {protyle});
            });
        }
    } finally {
        timing?.finish();
    }
};

export const disabledForeverProtyle = (protyle: IProtyle) => {
    disabledProtyle(protyle);
    if (protyle.breadcrumb && !isMobile()) {
        protyle.breadcrumb.element.nextElementSibling.textContent = window.siyuan.languages["_kernel"][81];
    } else {
        showMessage(window.siyuan.languages["_kernel"][81]);
    }
    protyle.element.setAttribute("disabled-forever", "true");
};

/** 禁用编辑器 */
export const disabledProtyle = (protyle: IProtyle) => {
    const hadFocus = protyle.element.contains(document.activeElement);
    const wasDisabled = protyle.disabled;
    /// #if MOBILE
    if (!wasDisabled && window.siyuan.mobile.editor?.protyle === protyle) {
        pauseMobileBarsScroll();
    }
    /// #endif
    window.siyuan.menus.menu.remove();
    hideElements(["gutter", "toolbar", "select", "hint", "util"], protyle);
    protyle.disabled = true;
    if (!wasDisabled) {
        protyle.wysiwyg.tableControl?.clear();
        protyle.wysiwyg.element.querySelectorAll(".table__select").forEach(item => item.removeAttribute("style"));
    }
    protyle.databaseAttributePanel?.updateReadonly();
    syncRelatedAVEditor(protyle.id);
    protyle.title?.setReadonly?.(true);
    /// #if MOBILE
    updateMobileTitleReadonly(protyle);
    /// #endif
    if (protyle.background) {
        protyle.background.element.classList.remove("protyle-background--enable");
    }
    disabledWYSIWYG(protyle.wysiwyg.element);
    // 点击只读正文时让滚动容器获得焦点，以便使用浏览器的键盘滚动。
    protyle.contentElement.tabIndex = -1;
    // 搜索预览的只读正文无法持有焦点，交由可聚焦容器维持快捷键上下文。
    if (hadFocus && protyle.element.hasAttribute("tabindex") &&
        !protyle.element.contains(document.activeElement)) {
        protyle.element.focus({preventScroll: true});
    }
    if (!wasDisabled) {
        refreshCalendarReadonly(protyle);
    }
    if (protyle.breadcrumb) {
        const readonlyButton = protyle.breadcrumb.element.parentElement.querySelector('[data-type="readonly"]');
        readonlyButton.querySelector("use").setAttribute("xlink:href", "#iconLock");
        readonlyButton.setAttribute("aria-label", window.siyuan.config.editor.readOnly ? window.siyuan.languages.tempUnlock : window.siyuan.languages.unlockEdit);
        readonlyButton.setAttribute("data-subtype", "lock");
        const undoElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="undo"]');
        if (undoElement && !undoElement.classList.contains("fn__none")) {
            undoElement.classList.add("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="redo"]').classList.add("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="indent"]')?.classList.add("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="outdent"]')?.classList.add("fn__none");
        }
        protyle.breadcrumb.refreshHistory?.();
    }
    hideTooltip();
};

/** 解除编辑器禁用 */
export const enableProtyle = (protyle: IProtyle) => {
    if (protyle.element.getAttribute("disabled-forever") === "true") {
        return;
    }
    const wasDisabled = protyle.disabled;
    /// #if MOBILE
    if (wasDisabled && window.siyuan.mobile.editor?.protyle === protyle) {
        pauseMobileBarsScroll();
    }
    /// #endif
    protyle.disabled = false;
    protyle.contentElement.removeAttribute("tabindex");
    if (wasDisabled) {
        protyle.wysiwyg.tableControl?.clear();
        protyle.wysiwyg.element.querySelectorAll(".table__select").forEach(item => item.removeAttribute("style"));
    }
    protyle.databaseAttributePanel?.updateReadonly();
    syncRelatedAVEditor(protyle.id);
    protyle.title?.setReadonly?.(false);
    if (isMobile()) {
        /// #if MOBILE
        updateMobileTitleReadonly(protyle);
        /// #endif
    }
    // 解除只读时保留 Android 和 iPhone 的正文编辑边界，结构容器保持不可编辑。
    protyle.wysiwyg.element.setAttribute("contenteditable", (isIPhone() || isAndroid()) ? "false" : "true");
    protyle.wysiwyg.element.style.userSelect = "";
    // 用于区分移动端样式
    protyle.wysiwyg.element.setAttribute("data-readonly", "false");
    if (protyle.background) {
        protyle.background.element.classList.add("protyle-background--enable");
    }

    protyle.wysiwyg.element.querySelectorAll(".render-node .protyle-action__edit").forEach(item => {
        item.classList.remove("fn__none");
        if (item.classList.contains("protyle-icon--first")) {
            item.nextElementSibling?.classList.remove("protyle-icon--first");
        }
    });
    protyle.wysiwyg.element.querySelectorAll('[contenteditable="false"][spellcheck]').forEach(item => {
        if (!item.closest('[data-document-title="true"]')) {
            item.setAttribute("contenteditable", "true");
        }
    });
    protyle.wysiwyg.element.querySelectorAll('.protyle-action[draggable="false"]').forEach(item => {
        item.setAttribute("draggable", "true");
    });
    protyle.wysiwyg.element.querySelectorAll(".av").forEach((item: HTMLElement) => {
        stickyRow(item, protyle.contentElement, "all");
    });
    if (wasDisabled) {
        protyle.wysiwyg.element.querySelectorAll<HTMLElement>(".av").forEach(item => {
            if (clearReadonlyAVState(item)) {
                void avRender(item, protyle);
            }
        });
        refreshCalendarReadonly(protyle);
    }
    if (protyle.breadcrumb) {
        const readonlyButton = protyle.breadcrumb.element.parentElement.querySelector('[data-type="readonly"]');
        readonlyButton.querySelector("use").setAttribute("xlink:href", "#iconUnlock");
        readonlyButton.setAttribute("aria-label", window.siyuan.config.editor.readOnly ? window.siyuan.languages.cancelTempUnlock : window.siyuan.languages.lockEdit);
        readonlyButton.setAttribute("data-subtype", "unlock");
        const undoElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="undo"]');
        if (undoElement && undoElement.classList.contains("fn__none")) {
            undoElement.classList.remove("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="redo"]').classList.remove("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="indent"]')?.classList.remove("fn__none");
            protyle.breadcrumb.element.parentElement.querySelector('[data-type="outdent"]')?.classList.remove("fn__none");
        }
        protyle.breadcrumb.refreshHistory?.();
    }
    hideElements(["gutter"], protyle);
    hideTooltip();
};

const focusElementById = (protyle: IProtyle, action: string[], scrollAttr?: IScrollAttr,
                          scrollPosition?: ScrollLogicalPosition, focusAfterZoom = false, suppressFocus = false) => {
    let focusElement: Element;
    if (scrollAttr && scrollAttr.focusId) {
        focusElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${scrollAttr.focusId}"]`);
    } else {
        Array.from(protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${protyle.block.id}"]`)).find((item: HTMLElement) => {
            if (!hasClosestByAttribute(item, "data-type", "block-render", true)) {
                focusElement = item;
                return true;
            }
        });
    }
    if (!focusElement && protyle.title?.editElement &&
        (protyle.block.id === protyle.block.rootID || scrollAttr?.focusId === protyle.block.rootID)) {
        focusElement = protyle.title.editElement;
    }
    if (protyle.block.mode === 4) {
        preventScroll(protyle);
        focusElement = protyle.wysiwyg.element.lastElementChild;
    } else if (!focusElement || action.includes(Constants.CB_GET_FOCUSFIRST)) {
        focusElement = protyle.wysiwyg.element.firstElementChild;
    }
    const visibleMindmap = resolveVisibleListMindmapBlock(focusElement);
    if (visibleMindmap !== undefined) {
        protyle.observerLoad?.disconnect();
        if (!visibleMindmap) {
            return;
        }
        if (action.includes(Constants.CB_GET_HL)) {
            preventScroll(protyle);
            bgFade(visibleMindmap.carrier);
        }
        if (!suppressFocus && (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_FOCUSFIRST))) {
            setTimeout(() => {
                visibleMindmap.focus();
                /// #if !MOBILE
                if (!action.includes(Constants.CB_GET_UNUNDO)) {
                    const editable = getContenteditableElement(focusElement);
                    if (editable) {
                        const range = document.createRange();
                        range.selectNodeContents(editable);
                        range.collapse(true);
                        pushBack(protyle, range, focusElement);
                    }
                }
                /// #endif
            }, 0);
        }
        if (scrollAttr && typeof scrollAttr.scrollTop === "number") {
            protyle.contentElement.scrollTop = scrollAttr.scrollTop;
        } else if (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_SCROLL) ||
            action.includes(Constants.CB_GET_HL) || action.includes(Constants.CB_GET_FOCUSFIRST)) {
            scrollCenter(protyle, visibleMindmap.scrollElement, scrollPosition);
        }
        visibleMindmap.reveal();
        return;
    }
    const hasScrollTop = scrollAttr && typeof scrollAttr.scrollTop === "number";
    const savedFocusElement = focusElement;
    if (hasScrollTop && scrollAttr.focusId && !action.includes(Constants.CB_GET_HL)) {
        focusElement = getSavedTabFocusTarget(focusElement, tabs => getTabReadingID(protyle, tabs as HTMLElement));
    }
    if (action.includes(Constants.CB_GET_HL)) {
        preventScroll(protyle); // 搜索页签滚动会导致再次请求
        bgFade(focusElement);
    }
    if (!suppressFocus && (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_FOCUSFIRST))) {
        const restoreOffsets = savedFocusElement === focusElement && hasFocusOffsets(scrollAttr);
        const restoreFocus = (target: Element) => {
            focusElement = target;
            const previousActiveElement = protyle.wysiwyg.element.ownerDocument.activeElement;
            let range: Range;
            if (restoreOffsets) {
                range = focusByOffset(focusElement, scrollAttr.focusStart, scrollAttr.focusEnd) as Range;
            } else {
                range = focusBlock(focusElement, undefined, !action.includes(Constants.CB_GET_OUTLINE),
                    focusAfterZoom) as Range;
            }
            recordRestoredSpellcheckFocus(protyle.wysiwyg.element, previousActiveElement);
            /// #if !MOBILE
            if (!action.includes(Constants.CB_GET_UNUNDO)) {
                pushBack(protyle, range, focusElement);
            }
            /// #endif
        };
        if (focusElement && focusElement === protyle.title?.editElement) {
            void protyle.title.focusAfterLoad(restoreFocus).catch(error => console.error(error));
        } else {
            setTimeout(() => restoreFocus(focusElement),
                focusElement.getAttribute("data-type") === "NodeCodeBlock" ? Constants.TIMEOUT_TRANSITION : 0);
        }
    }
    /// #if !MOBILE
    else if (isPhablet() && !action.includes(Constants.CB_GET_UNUNDO) &&
        !action.includes(Constants.CB_GET_UNCHANGEID) &&
        (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_FOCUSFIRST) ||
            action.includes(Constants.CB_GET_SCROLL) || action.includes(Constants.CB_GET_HL))) {
        // 平板浏览时不聚焦编辑器，仍需记录导航位置，并避免读取其他文档的选区。
        const editElement = focusElement.classList.contains("protyle-title__input") ?
            focusElement : getContenteditableElement(focusElement);
        if (editElement) {
            const range = document.createRange();
            range.selectNodeContents(editElement);
            range.collapse(true);
            pushBack(protyle, range, focusElement);
        }
    }
    /// #endif
    if (hasScrollTop) {
        protyle.contentElement.scrollTop = scrollAttr.scrollTop;
    }
    // 下一个请求过来前需断开，否则 observerLoad 重新赋值后无法 disconnect https://ld246.com/article/1704612002446
    protyle.observerLoad?.disconnect();
    if (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_SCROLL) || action.includes(Constants.CB_GET_HL) || action.includes(Constants.CB_GET_FOCUSFIRST)) {
        if (!hasScrollTop) {
            scrollCenter(protyle, focusElement, scrollPosition);
        }
    } else {
        return;
    }
    // 加强定位
    // 使用 AbortController 监听用户滚动或编辑，停止后续布局变化引起的重复定位
    const positioningAbort = new AbortController();
    const cancelPositioning = () => positioningAbort.abort();
    protyle.contentElement.addEventListener("wheel", cancelPositioning, {
        capture: true,
        passive: true,
        signal: positioningAbort.signal
    });
    protyle.contentElement.addEventListener("touchstart", cancelPositioning, {
        capture: true,
        passive: true,
        signal: positioningAbort.signal
    });
    protyle.contentElement.addEventListener("touchmove", cancelPositioning, {
        capture: true,
        passive: true,
        signal: positioningAbort.signal
    });
    // 开始编辑后停止自动定位，避免输入引起的布局变化把可见光标重新滚到视口顶部
    protyle.element.addEventListener("beforeinput", cancelPositioning, {
        capture: true,
        signal: positioningAbort.signal
    });
    protyle.contentElement.addEventListener("keydown", (event: KeyboardEvent) => {
        // 仅拦截会触发滚动的按键，避免影响正常编辑输入
        if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(event.key)) {
            positioningAbort.abort();
        }
    }, {capture: true, signal: positioningAbort.signal});
    protyle.observerLoad = new ResizeObserver(() => {
        if (positioningAbort.signal.aborted) {
            // 用户已主动滚动，停止强制定位并将滚动权交还给用户
            protyle.observerLoad.disconnect();
            protyle.observer.observe(protyle.wysiwyg.element);
            return;
        }
        if (hasScrollTop) {
            protyle.contentElement.scrollTop = scrollAttr.scrollTop;
        }
        if (action.includes(Constants.CB_GET_FOCUS) || action.includes(Constants.CB_GET_HL) || action.includes(Constants.CB_GET_FOCUSFIRST)) {
            if (!hasScrollTop) {
                scrollCenter(protyle, focusElement, scrollPosition);
            }
        }
    });
    protyle.observerLoad.observe(protyle.wysiwyg.element);
    protyle.observer.unobserve(protyle.wysiwyg.element);
    setTimeout(() => {
        protyle.observerLoad.disconnect();
        positioningAbort.abort();
        protyle.observer.observe(protyle.wysiwyg.element);
    }, 1000 * 3);

    if (focusElement === protyle.wysiwyg.element.firstElementChild && !hasScrollTop) {
        protyle.observerLoad.disconnect();
        positioningAbort.abort();
    }
};

export const setReadonlyByConfig = (protyle: IProtyle, updateReadonly: boolean) => {
    const config = window.siyuan.config;
    let readOnly = updateReadonly ? config.readonly : protyle.disabled;
    if (ignoresProtyleEditLock(protyle)) {
        readOnly ||= config.readonly;
    } else if (updateReadonly) {
        readOnly ||= config.editor.readOnly || protyle.wysiwyg.element.getAttribute(Constants.CUSTOM_SY_READONLY) === "true";
    }
    if (readOnly) {
        disabledProtyle(protyle);
    } else {
        enableProtyle(protyle);
    }
};
