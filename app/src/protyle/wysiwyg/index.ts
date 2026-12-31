import {openTagTarget} from "../../util/tagNavigation";
import {toggleMenu} from "../../menus/menuToggle";
import {bindEditorFocusMemory} from "../util/editorFocusMemory";
import {recordNativeInputUndo} from "./nativeInputUndo";
/// #if !BROWSER
import {bindEditorHistory} from "../undo/menuHistory";
/// #endif
import {expandAndroidWordSelection, isAndroidWordSelectionPending} from "../../mobile/util/wordSelection";
import {bindBoundedBlockDragSelect} from "./boundedBlockDragSelect";
import {bindEmbedToolbarVisibility} from "./embedToolbarVisibility";
import {openEmbedBlock} from "../gutter/embedOpenMenu";
import {bindSpellcheckFocus} from "../util/spellcheckFocus";
import {isTableLikeView} from "../render/av/viewType";
import {bindAVCellTyping} from "../render/av/cellTyping";
import {visibleTabsSelectionHTML} from "../render/tabsVisibility";
import {normalizeInlineElementBoundaries, prepareInlineElementBoundaryMutation} from "../util/inlineElementBoundary";
import {renderLongTextRuns} from "../util/longTextWrap";
import {repairHiddenTabSelection} from "../util/tabsSelection";
import {isTabTextBoundary} from "./tabsBoundary";
import {captureCompositionText, isSingleSpace} from "./compositionCaret";
import {isCommittedTextInput, prepareInlineMathComposition} from "./compositionInput";
import {bindIOSTouchCaret} from "./touchCaret";
import {shouldUseNativeTextMenu} from "./nativeTextMenu";
import {bindListMarkerCaret} from "./listMarkerCaret";
import {clearTouchBlockSelection} from "./touchBlockSelection";
import {getSuperBlockColumnResize} from "../../block/superBlockResize";
import {isDirectMathClick} from "../util/mathClick";
import {
    beforePaste,
    convertPastedListItemSubtype,
    enableLuteMarkdownSyntax,
    getPlainText,
    getTextStar,
    normalizeVirtualBlockRef,
    paste,
    pasteFromMenu,
    restoreLuteMarkdownSyntax
} from "../util/paste";
import {
    hasClosestBlock,
    hasClosestByAttribute,
    hasClosestByClassName,
    hasClosestByTag,
    hasTopClosestByClassName,
    isInEmbedBlock,
} from "../util/hasClosest";
import {
    focusBlock,
    focusByOffset,
    focusByWbr,
    focusSideBlock,
    getBlockRangeSelectElements,
    getBlockRanges,
    getEditorRange,
    getUndoFocusContext,
    setFirstNodeRange,
    setInsertWbrHTML,
} from "../util/selection";
import {focusByRange, getSelectionOffset, setLastNodeRange} from "../util/selectionOffsets";
import {Constants} from "../../constants";
import {getTableCellPlainText, mergeTableCellContents} from "../util/tableCellRich";
import {resolveDocumentBlockElement} from "../util/outlineBlock";
import {isMobile} from "../../util/functions";
import {previewDocImage} from "../preview/image";
import {handleMermaidLink} from "../preview/mermaidLink";
import {getDiagramBlock, previewDiagram} from "../preview/diagram";
import {
    contentMenu,
    enterBack,
    fileAnnotationRefMenu,
    imgMenu,
    inlineMathMenu,
    linkMenu,
    refMenu,
    tagMenu,
    tagReferenceMenu,
    zoomOut
} from "../../menus/protyle";
import dayjs from "dayjs";
import {dropEvent} from "../util/editorCommonEvent";
import {beforeBlockquoteInput, input} from "./input";
import {getMultilineInputText, isTextInputType} from "./multilineInput";
import {
    getContenteditableElement,
    getEmbedGutterOperationContext,
    getFirstBlock,
    getLastBlock,
    getNextBlock,
    getTopAloneElement,
    hasNextSibling,
    hasPreviousSibling,
    isContainerBlock,
    isEndOfBlock,
    isNotEditBlock
} from "./getBlock";
import {transaction, updateTransaction} from "./transaction";
import {toggleTaskListItem} from "./list";
import {preserveCopiedTabTask} from "../util/tabsCopy";
import {hideElements} from "../ui/hideElements";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif
import {getEnableHTML, removeEmbed} from "./removeEmbed";
import {keydown} from "./keydown";
import {openMobileFileById} from "../../mobile/editor";
/// #if MOBILE
import {openMobileReference} from "../../mobile/util/openReference";
/// #endif
import {
    getImageBlockRefCheckTargets,
    getRangeBlockRefCheckTargets,
    IBlockRefCheckTargets,
    ICrossBlockComposition,
    prepareCrossBlockComposition,
    removeBlockPreservingSelectionMode,
    removeCrossBlockRange,
    removeEmptyCallout
} from "./remove";
import {highlightRender} from "../render/highlightRender";
import {openAttr} from "../../menus/commonMenuItem";
import {blockRender} from "../render/blockRender";
import {handleFlashcardV2Badge} from "../../card/flashcardV2Badge";
/// #if !MOBILE
import {getAllModels} from "../../layout/getAll";
import {pushBack, pushBackByClick} from "../../util/backForward";
import {bindTouchNavigation} from "./touchNavigation";
import {openTouchReference} from "./touchReference";
import {openFileById} from "../../editor/util";
/// #else
/// #endif
import {
    copyPlainText,
    encodeBase64,
    getTextSiyuanFromTextHTML,
    isInAndroid,
    isInIOS,
    isIOSDevice,
    isAndroid,
    isIPhone,
    isMac,
    isOnlyMeta,
    isPhablet,
    isWindows,
    writeClipboardData
} from "../util/compatibility";
import {MenuItem} from "../../menus/Menu";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {
    buildTableGrid,
    clearTableCell,
    deleteTableColumns,
    deleteTableRows,
    getTableCellSelectionIndexes,
    getTableClipboardBlockDOM,
    getTableRangeHTML,
    isIncludeCell,
    updateTableTitle,
} from "../util/table";
import {getTableCellsInRectangle} from "../util/tableSelection";
import {
    getTableCellAlignmentMenus,
    getTableCellBackgroundMenus,
    setTableCellStyle,
    TableControl,
} from "../util/tableControl";
import {TABLE_VIRTUAL_ID} from "../util/tableVirtualizationDOM";
import {countBlockWord, countSelectWord} from "../../layout/status";
import {showMessage} from "../../dialog/message";
import {getBacklinkHeadingMore, loadBreadcrumb} from "./renderBacklink";
import {removeSearchMark} from "../toolbar/util";
import {getTableCellTextStyleMenus} from "../toolbar/tableCell";
import {isNestedListCrossBlockSelection, NESTED_LIST_PASTE_MARKER} from "../util/pasteSource";
import {activeBlur} from "../../mobile/util/keyboardToolbar";
import {canInput} from "../../mobile/util/mobileAppUtil";
import {notifyMobileKeyboardChange} from "../../mobile/util/mobileKeyboardChange";
import {commonClick} from "./commonClick";
import {avClick, avContextmenu, switchAVView, updateAVName} from "../render/av/action";
import {getAVRichTextPlainContent} from "../render/av/richText";
import {selectRow, stickyRow, updateHeader} from "../render/av/row";
import {getAVSelectedItemIDs, getAVSelectedTableCells, updateAVRowSelect} from "../render/av/virtualScroll";
import {autoFitAVColumns, setFreezeColumn, showAVColumnWidthMenu, showColMenu} from "../render/av/col";
import {openViewMenu} from "../render/av/view";
import {checkFold, checkReferenceFold} from "../../util/noRelyPCFunction";
import {confirmBlockRef} from "../../util/checkBlockRef";
import {
    dragFillCellsValue,
    getAVCellData,
    getAVSelectedCellData,
    genCellValueByElement,
    getCellText,
    getPositionByCellElement,
    getTypeByCellElement,
    updateCellsValue
} from "../render/av/cell";
import {getAVSelectedCells, getAVSelectionRoot, restoreAVCellSelection} from "../render/av/selectionState";
import {openEmojiPanel, unicode2Emoji} from "../../emoji";
import {getIconValueKind} from "../../emoji/iconValue";
import {escapeAttr, escapeHtml} from "../../util/escape";
import {openLink} from "../../editor/openLink";
import {mathRender} from "../render/mathRender";
import {editAssetItem, showReadonlyAVAssetMenu} from "../render/av/asset";
import {hasViewFoldContext, sanitizeViewFoldHTML} from "../util/viewFold";
import {img3115} from "../../boot/compatibleVersion";
import {dragOverScroll, stopScrollAnimation} from "../../boot/globalEvent/dragover";
import {globalClickHideMenu} from "../../menus/menuClick";
import {hideTooltip} from "../../dialog/tooltip";
import {openGalleryItemMenu} from "../render/av/gallery/util";
import {clearSelect} from "../util/clear";
import {chartRender} from "../render/chartRender";
import {reloadProtyle} from "../util/reload";
import {nbsp2space, removeZWJ} from "../util/normalizeText";
import {setFold, toggleListFold} from "../util/blockFold";
import {bindHeadingFoldIndicators} from "../util/headingFoldIndicator";
import {enterCalloutBody} from "./callout";
import {bindCalloutActions} from "./calloutActions";
import {isEncryptedBox, parseSiYuanUriInfo} from "../../util/pathName";
import {bindPreRefHover, openPreBlockRef} from "../hint/preBlockRefDialog";
import {processSiYuanUri} from "../../util/uri";
import {enhanceRichClipboard, prepareExternalClipboardHTML, prepareRichClipboardHTML} from "../util/richClipboard";
import {isAndroidBlockCopyEvent} from "../util/blockClipboard";
import {buildBlockDOMClipboardRichData} from "../util/blockDOMClipboard";
import {expandQueryEmbedsForClipboard} from "../util/queryEmbedClipboard";
import {cleanListMindmapHTML} from "../render/listMindmap/model";
import {
    getSemanticInlineVisibleText,
    getTextWithoutSemanticMarkers,
    hasSemanticInlineType,
    normalizeSemanticCaretAfterClick,
    normalizeSemanticInlineHTML,
    removeSemanticInlineExternalBoundaries,
    stripSemanticMarkersFromRangeText,
    transformSemanticInlineHTML
} from "../util/inlineElementMarker";
import {addSpellcheckMenuItems, requestSpellcheckContext} from "../../menus/spellcheck";
import {getAVTemplateInteractiveElement, isAVTemplateLink} from "../render/av/attributeValue";
import {focusAVByArrow} from "../render/av/focus";
import {shouldRunAVKeyupFallback} from "../render/av/verticalNavigation";
import {applyAVDragSelection, clearAVDragSelection, isAVDragSelectSupported} from "../render/av/dragSelect";
import {
    selectAVCellRange,
    selectAVDragFillRange,
    selectAVItemRange,
    setAVCellAnchor,
    setAVDragItemAnchor,
    setAVItemAnchor,
} from "../render/av/rangeSelect";
import {getAVColumnResizeWidth} from "../render/av/columnWidth";
import {prepareAVColumnWindow} from "../render/av/columnWindow";
import {
    clampBlockDragSelectY,
    getBlockDragSelectBlock,
    getBlockDragSelectContentBounds,
    getBlockDragSelectFocus,
    getBlockDragSelectProbeX,
    isBlockDragSelectBottomReached,
    isBlockDragSelectTopReached,
    resolveBlockDragSelectStart
} from "./blockDragSelect";
import {isCrossBlockTextRange} from "../gutter/multiSelect";
import {restoreGutterBySelection} from "../gutter/restore";
import {bindTouchBlockDragSelect} from "./touchBlockDragSelect";
import {formatPainter} from "../toolbar/FormatPainter";
import {shouldFoldEmbeddedListByAlt, shouldOpenListItemAttr} from "./listContext";
import {getBlockEdgeCaretRange, isCaretRangeInsideElement} from "./blockEdgeCaret";
import {LargeListVirtualizer} from "./listVirtualization";
import {LargeTableVirtualizer} from "./tableVirtualization";
import {forEachPluginSubscriber} from "../../plugin/EventBusCore";
import {areProtylePluginExtensionsEnabled} from "../runtimeCapabilities";
import {syncRootAttributes} from "../util/syncRootAttributes";
import {isHandlerIALAttribute} from "../util/ialAttributes";
import {bindImageTitleEditor} from "../render/imageTitleEditor";
import {bindImageResize, getImageResizeWidth} from "../render/imageResize";
import {isBelowCalloutContent, isDirectCalloutStructureClick} from "./calloutClick";
import {
    BLOCK_SELECTION_CLASS,
    clearBlockSelectionMode,
    cleanBlockSelectionModeHTML,
    getBlockSelectionModeElement,
    getBlockSelectionStatusIDs,
    toggleBlockSelection
} from "./blockSelection";

interface IShiftClickBlockPoint {
    blockElement: HTMLElement;
    toStart: boolean;
}

interface ICompositionDeletion {
    block: HTMLElement;
    space: boolean;
}

const refreshGutterByPointer = (protyle: IProtyle, pointerElement: Element | null,
                                fallbackElement?: HTMLElement) => {
    if (!protyle.gutter) {
        return;
    }
    let gutterElement = pointerElement && hasClosestBlock(pointerElement);
    if (!gutterElement) {
        gutterElement = fallbackElement;
    }
    if (gutterElement) {
        const embedElement = isInEmbedBlock(gutterElement);
        if (embedElement && !getEmbedGutterOperationContext(gutterElement)) {
            gutterElement = embedElement;
        }
    }
    if (gutterElement && protyle.wysiwyg.element.contains(gutterElement)) {
        protyle.gutter.render(protyle, gutterElement, pointerElement || gutterElement);
    } else {
        hideElements(["gutter"], protyle);
    }
};

const focusTextBlockEdgeByPoint = (blockElement: HTMLElement, x: number, y: number,
                                   contentLeft: number, contentRight: number) => {
    const editableElement = getContenteditableElement(blockElement) as HTMLElement;
    if (!editableElement || !blockElement.contains(editableElement) ||
        editableElement.getAttribute("contenteditable") !== "true") {
        return false;
    }
    const editableBlockElement = hasClosestBlock(editableElement);
    if (!editableBlockElement ||
        !["NodeParagraph", "NodeHeading"].includes(editableBlockElement.getAttribute("data-type"))) {
        return false;
    }
    const caret = getBlockEdgeCaretRange(x, y, contentLeft, contentRight,
        editableElement.getBoundingClientRect(), editableElement,
        (pointX, pointY) => document.caretRangeFromPoint(pointX, pointY));
    if (!caret) {
        return false;
    }
    focusByRange(caret.range);
    // Range 可能吸附到目标行的另一端，由浏览器按视觉行移动到点击侧的行边界
    const selection = getSelection();
    selection.modify("move", caret.lineBoundaryDirection, "lineboundary");
    const movedRange = selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
    if (!isCaretRangeInsideElement(movedRange, editableElement)) {
        return false;
    }
    return true;
};

const getShiftClickBlockByPoint = (wysiwygElement: HTMLElement, startElement: HTMLElement, x: number, y: number) => {
    const blockElements = Array.from(wysiwygElement.children).filter(item =>
        item.getAttribute("data-type")?.startsWith("Node")) as HTMLElement[];
    if (blockElements.length === 0) {
        return;
    }

    const firstElement = blockElements[0];
    const lastElement = blockElements[blockElements.length - 1];
    const firstRect = firstElement.getBoundingClientRect();
    const lastRect = lastElement.getBoundingClientRect();
    if (y <= firstRect.top) {
        return {
            blockElement: getFirstBlock(firstElement) as HTMLElement,
            toStart: true,
        };
    }
    if (y >= lastRect.bottom) {
        return {
            blockElement: getLastBlock(lastElement) as HTMLElement,
            toStart: false,
        };
    }

    const startRect = startElement.getBoundingClientRect();
    const horizontal = y >= startRect.top && y <= startRect.bottom;
    const toStart = horizontal ?
        x < startRect.left + startRect.width / 2 :
        y < startRect.top + startRect.height / 2;
    const stepX = horizontal ? (toStart ? 4 : -4) : 0;
    const stepY = horizontal ? 0 : (toStart ? 4 : -4);
    const wysiwygRect = wysiwygElement.getBoundingClientRect();
    const wysiwygStyle = window.getComputedStyle(wysiwygElement);
    const minX = wysiwygRect.left + (parseFloat(wysiwygStyle.paddingLeft) || 0) + 1;
    const maxX = wysiwygRect.right - (parseFloat(wysiwygStyle.paddingRight) || 0) - 1;
    let probeX = Math.max(minX, Math.min(x, maxX));
    let probeY = y;
    let containerBlockElement: HTMLElement | undefined;
    while (horizontal ? (stepX > 0 ? probeX < maxX : probeX > minX) :
        (stepY > 0 ? probeY < wysiwygRect.bottom : probeY > wysiwygRect.top)) {
        probeX += stepX;
        probeY += stepY;
        const pointElement = document.elementFromPoint(probeX, probeY);
        if (!pointElement || (pointElement !== wysiwygElement && !wysiwygElement.contains(pointElement))) {
            continue;
        }
        const blockElement = hasClosestBlock(pointElement) as HTMLElement;
        if (!blockElement || !wysiwygElement.contains(blockElement)) {
            continue;
        }
        if (!isContainerBlock(blockElement)) {
            return {
                blockElement,
                toStart,
            };
        }
        containerBlockElement = containerBlockElement || blockElement;
    }
    if (containerBlockElement) {
        return {
            blockElement: (toStart ? getFirstBlock(containerBlockElement) :
                getLastBlock(containerBlockElement)) as HTMLElement,
            toStart,
        };
    }
};

const extendSelectionToBlockSide = (selection: Selection, blockElement: HTMLElement, toStart: boolean) => {
    if (!selection.anchorNode || !blockElement.contains(selection.anchorNode)) {
        return false;
    }
    const editableElement = getContenteditableElement(blockElement);
    if (!editableElement) {
        return false;
    }
    const boundaryRange = document.createRange();
    boundaryRange.selectNodeContents(editableElement);
    boundaryRange.collapse(toStart);
    selection.setBaseAndExtent(selection.anchorNode, selection.anchorOffset,
        boundaryRange.startContainer, boundaryRange.startOffset);
    return true;
};

export class WYSIWYG {
    public lastHTMLs: { [key: string]: string } = {};
    public element: HTMLDivElement;
    public preventKeyup: boolean;

    private protyle: IProtyle;
    private rootCustomAttributes = new Set<string>();
    private preventClick: boolean;
    private preventInput: boolean;
    private copyAsRichText = false;
    private mouseDownTarget: EventTarget | null = null;
    private mouseDownWithMeta = false;
    private inputTimeout: number;
    private pendingInputTimeouts = new Map<number, {
        callback: () => void | Promise<void>;
        deletion?: ICompositionDeletion;
    }>();
    private runningInputTasks = new Set<Promise<void>>();
    private persistComposition?: () => void;
    public tableControl: TableControl;
    private largeListVirtualizer?: LargeListVirtualizer;
    private largeTableVirtualizer?: LargeTableVirtualizer;
    private disposeSpellcheckFocus?: () => void;
    private disposeFocusMemory?: () => void;
    private disposeEmbedToolbarVisibility?: () => void;
    private disposeHeadingFoldIndicators?: () => void;
    private disposeCalloutActions?: () => void;
    private disposeBoundedBlockDragSelect?: () => void;
    private disposeTouchCaret?: () => void;
    private disposeTouchBlockDragSelect?: () => void;
    private disposeListMarkerCaret?: () => void;
    private disposeDocumentDragEnd?: () => void;
    private imageTitleEditor: ReturnType<typeof bindImageTitleEditor>;
    private disposeImageResize?: () => void;

    private scheduleInput(callback: () => void | Promise<void>, delay = 0, replace = true,
                          deletion?: ICompositionDeletion) {
        if (replace && this.inputTimeout) {
            clearTimeout(this.inputTimeout);
            this.pendingInputTimeouts.delete(this.inputTimeout);
        }
        const timeout = window.setTimeout(() => {
            this.pendingInputTimeouts.delete(timeout);
            if (this.inputTimeout === timeout) {
                this.inputTimeout = undefined;
            }
            void this.runInput(callback);
        }, delay);
        this.pendingInputTimeouts.set(timeout, {callback, deletion});
        if (replace) {
            this.inputTimeout = timeout;
        }
    }

    private async runInput(callback: () => void | Promise<void>) {
        const task = Promise.resolve(callback());
        this.runningInputTasks.add(task);
        try {
            await task;
        } finally {
            this.runningInputTasks.delete(task);
        }
    }

    public async flushPendingInput() {
        this.imageTitleEditor?.flush();
        this.persistComposition?.();
        // 输入处理可能等待块引用查询，交接编辑器前也需等待已经开始执行的任务。
        while (this.pendingInputTimeouts.size || this.runningInputTasks.size) {
            const callbacks = Array.from(this.pendingInputTimeouts.values(), task => task.callback);
            this.pendingInputTimeouts.forEach((callback, timeout) => clearTimeout(timeout));
            this.pendingInputTimeouts.clear();
            this.inputTimeout = undefined;
            await Promise.all([...this.runningInputTasks, ...callbacks.map(callback => this.runInput(callback))]);
        }
    }

    public copyRichText() {
        this.copyAsRichText = true;
        try {
            document.execCommand("copy");
        } finally {
            this.copyAsRichText = false;
        }
    }

    public selectByShiftClick(protyle: IProtyle, event: MouseEvent, targetBlockElement?: HTMLElement,
                              resolveTargetByPoint = false): boolean {
        const selection = getSelection();
        let startElement: HTMLElement | undefined;
        let endElement = targetBlockElement;
        let shiftClickBlockPoint: IShiftClickBlockPoint | undefined;
        // 锚点始终表示 Shift 选择的起点，向上选择时不能使用按文档顺序排列的 range 起点
        // https://github.com/siyuan-note/siyuan/issues/9334
        if (selection.anchorNode) {
            startElement = hasClosestBlock(selection.anchorNode) as HTMLElement;
        } else if (selection.rangeCount > 0) {
            startElement = hasClosestBlock(selection.getRangeAt(0).startContainer) as HTMLElement;
        }
        if (startElement && (resolveTargetByPoint || !endElement)) {
            shiftClickBlockPoint = getShiftClickBlockByPoint(this.element, startElement,
                event.clientX, event.clientY);
            endElement = shiftClickBlockPoint?.blockElement;
        }
        if (startElement && endElement && startElement !== endElement) {
            const gutterElement = endElement;
            const blockRange = getBlockRangeSelectElements(startElement, endElement);
            startElement = blockRange.startElement;
            endElement = blockRange.endElement;
            const selectElements = blockRange.selectElements;
            const toDown = blockRange.toDown;
            if (selectElements.length === 1 && !selectElements[0].classList.contains("list") &&
                !selectElements[0].classList.contains("bq") && !selectElements[0].classList.contains("callout") &&
                !selectElements[0].classList.contains("sb")) {
                // 单个 p 不选中
            } else {
                const hasSelectClassElement = this.element.querySelector(".protyle-wysiwyg--select");
                if (!hasSelectClassElement && protyle.scroll && !protyle.scroll.element.classList.contains("fn__none") &&
                    !protyle.scroll.keepLoadedContent &&
                    (startElement.getBoundingClientRect().top < -protyle.contentElement.clientHeight * 2 ||
                        endElement.getBoundingClientRect().bottom > protyle.contentElement.clientHeight * 2)) {
                    showMessage(window.siyuan.languages.crossKeepLazyLoad);
                }
                selectElements.forEach(item => {
                    if (!hasClosestByClassName(item, "protyle-wysiwyg--select")) {
                        item.classList.add("protyle-wysiwyg--select");
                        // 清除选中的子块 https://ld246.com/article/1667826582251
                        item.querySelectorAll(".protyle-wysiwyg--select").forEach(subItem => {
                            subItem.classList.remove("protyle-wysiwyg--select");
                        });
                    }
                });
                countBlockWord(getBlockSelectionStatusIDs(this.element), protyle);
                if (toDown) {
                    focusBlock(selectElements[selectElements.length - 1], protyle.wysiwyg.element, false);
                } else {
                    focusBlock(selectElements[0], protyle.wysiwyg.element, false);
                }
                refreshGutterByPointer(protyle, document.elementFromPoint(event.clientX, event.clientY), gutterElement);
            }
            return true;
        }
        if (!this.element.querySelector(".protyle-wysiwyg--select") && shiftClickBlockPoint &&
            startElement === endElement) {
            return extendSelectionToBlockSide(selection, endElement, shiftClickBlockPoint.toStart);
        }
        return false;
    }

    constructor(protyle: IProtyle) {
        this.protyle = protyle;
        this.element = document.createElement("div");
        this.element.className = "protyle-wysiwyg";
        /// #if !MOBILE
        bindPreRefHover(protyle, this.element);
        /// #endif
        /// #if !BROWSER
        bindEditorHistory(protyle, this.element);
        /// #endif
        this.disposeFocusMemory = bindEditorFocusMemory(this.element);
        this.element.setAttribute("spellcheck", window.siyuan.config.editor.spellcheck.toString());
        // Android 和 iPhone 的原生编辑限于正文节点，避免输入法修改列表等结构容器。
        this.element.setAttribute("contenteditable", (isIPhone() || isAndroid()) ? "false" : "true");
        if (window.siyuan.config.editor.displayBookmarkIcon) {
            this.element.classList.add("protyle-wysiwyg--attr");
        }
        if (!isMobile() || !protyle.lite) {
            this.tableControl = new TableControl(protyle, this.element);
        }
        this.bindCommonEvent(protyle);
        this.imageTitleEditor = bindImageTitleEditor(protyle, this.element);
        this.disposeImageResize = bindImageResize(this.element);
        this.bindEvent(protyle);
        this.disposeListMarkerCaret = bindListMarkerCaret(this.element, () => !protyle.disabled &&
            !protyle.toolbar.isMultiSelectMode() && !window.siyuan.touchDragActive &&
            !getBlockSelectionModeElement(this.element));
        this.disposeEmbedToolbarVisibility = bindEmbedToolbarVisibility(this.element);
        /// #if BROWSER
        if (!isMobile() && !isPhablet() && navigator.userAgent.includes("Chrome/")) {
            this.disposeSpellcheckFocus = bindSpellcheckFocus(this.element, () =>
                window.siyuan.config.editor.spellcheck && !protyle.disabled &&
                !protyle.toolbar.isMultiSelectMode() && !getBlockSelectionModeElement(this.element));
        }
        /// #endif
        if (!isMobile()) {
            bindAVCellTyping(protyle, this.element);
            this.disposeTouchBlockDragSelect = bindTouchBlockDragSelect(this.element,
                () => !protyle.disabled && !window.siyuan.touchDragActive &&
                    !protyle.toolbar.isMultiSelectMode(), protyle.element);
        }
        if (isAndroid() || isIOSDevice()) {
            this.disposeBoundedBlockDragSelect = bindBoundedBlockDragSelect(protyle, this.element);
        }
        if (isIOSDevice()) {
            this.disposeTouchCaret = bindIOSTouchCaret(this.element, () => !protyle.disabled &&
                !protyle.toolbar.isMultiSelectMode() && !window.siyuan.touchDragActive &&
                !getBlockSelectionModeElement(this.element), (target, point) => {
                const cell = target.closest("td, th");
                if (!cell || cell.closest(".protyle-wysiwyg") !== this.element) {
                    return false;
                }
                // 在短按结束时进入单元格编辑，避免键盘动画后的延迟点击重新命中其他内容。
                target.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true,
                    clientX: point.x, clientY: point.y, button: 0, detail: 1}));
                return true;
            });
        }
        /// #if !MOBILE
        bindTouchNavigation(this.element, (target, point) => {
            if (!protyle.toolbar.isMultiSelectMode() && !window.siyuan.touchDragActive) {
                if (openTouchReference(protyle, target, point)) {
                    return true;
                }
                pushBackByClick(protyle, target, point);
            }
        });
        /// #endif
        if (protyle.options.action.includes(Constants.CB_GET_HISTORY)) {
            return;
        }
        if (isMobile() && !protyle.lite) {
            this.disposeCalloutActions = bindCalloutActions(protyle, this.element);
        }
        this.disposeHeadingFoldIndicators = bindHeadingFoldIndicators(protyle, this.element, (ids, notebook, done) => {
            fetchPost("/api/block/getBlockTreeInfos", {ids, notebook}, response => {
                done(response.code === 0 ? response.data : null);
            });
        });
        if (!isMobile() && !protyle.options.backlinkData && !protyle.lite) {
            this.largeListVirtualizer = new LargeListVirtualizer(protyle.element, this.element, protyle.id);
        }
        keydown(protyle, this.element);
        this.disposeDocumentDragEnd = dropEvent(protyle, this.element);
    }

    public destroy() {
        this.disposeFocusMemory?.();
        this.imageTitleEditor?.destroy();
        this.disposeImageResize?.();
        this.persistComposition?.();
        this.persistComposition = undefined;
        this.disposeHeadingFoldIndicators?.();
        this.disposeCalloutActions?.();
        this.disposeEmbedToolbarVisibility?.();
        this.disposeSpellcheckFocus?.();
        this.disposeBoundedBlockDragSelect?.();
        this.disposeTouchCaret?.();
        this.disposeTouchBlockDragSelect?.();
        this.disposeListMarkerCaret?.();
        this.disposeDocumentDragEnd?.();
        this.largeListVirtualizer?.destroy();
        this.largeTableVirtualizer?.destroy();
    }

    public prepareBlockVirtualization(contentElement: Element, replace: boolean) {
        this.largeListVirtualizer?.prepare(contentElement, replace);
        const protyle = this.protyle;
        // 此时 initUI 已创建正文滚动容器，桌面和移动端共用表格窗口。
        if (!this.largeTableVirtualizer && !protyle.options.backlinkData && !protyle.lite) {
            this.largeTableVirtualizer = new LargeTableVirtualizer(protyle.element, this.element, protyle.contentElement,
                () => !!protyle.highlight?.ranges?.length ||
                    this.pendingInputTimeouts.size > 0 || this.runningInputTasks.size > 0 ||
                    !!this.tableControl?.getSelectedCells().length && !this.tableControl.hasVirtualCellSelection() ||
                    !!window.siyuan.menus?.menu?.element && !window.siyuan.menus.menu.element.classList.contains("fn__none") ||
                    !!window.siyuan.dragElement || !!this.element.querySelector(".protyle-wysiwyg--select"), !!this.tableControl);
        }
    }

    public renderCustom(ial: Record<string, string>) {
        syncRootAttributes(this.protyle.element, this.rootCustomAttributes, ial, this.protyle.block.rootID);
        let isFullWidth = ial[Constants.CUSTOM_SY_FULLWIDTH];
        if (!isFullWidth) {
            isFullWidth = window.siyuan.config.editor.fullWidth ? "true" : "false";
        }
        if (isFullWidth === "true") {
            this.element.parentElement.setAttribute("data-fullwidth", "true");
            this.protyle.preview.element.setAttribute("data-fullwidth", "true");
        } else {
            this.element.parentElement.removeAttribute("data-fullwidth");
            this.protyle.preview.element.removeAttribute("data-fullwidth");
        }
        const ialKeys = Object.keys(ial);
        for (let i = 0; i < this.element.attributes.length; i++) {
            const oldKey = this.element.attributes[i].nodeName;
            if (!["type", "class", "spellcheck", "contenteditable", "data-doc-type", "style", "data-realwidth", "data-readonly"].includes(oldKey) &&
                !ialKeys.includes(oldKey)) {
                this.element.removeAttribute(oldKey);
                i--;
            }
        }
        ialKeys.forEach((key: string) => {
            if (!isHandlerIALAttribute(key) &&
                !["title-img", "title", "updated", "icon", "id", "type", "class", "spellcheck", "contenteditable", "data-doc-type", "style", "data-realwidth", "data-readonly", "av-names"].includes(key)) {
                this.element.setAttribute(key, ial[key]);
            }
        });
    }

    // 行内元素边界处的普通文本输入
    private escapeInline(protyle: IProtyle, range: Range, event: InputEvent) {
        if (!event.data && event.inputType !== "insertLineBreak") {
            return;
        }

        const inputData = event.data;
        protyle.toolbar.range = range;
        const inlineElement = range.startContainer.parentElement;
        const currentTypes = protyle.toolbar.getCurrentType();

        // https://github.com/siyuan-note/siyuan/issues/11766
        if (event.inputType === "insertLineBreak") {
            if (currentTypes.length > 0 && range.toString() === "" && inlineElement.tagName === "SPAN" &&
                inlineElement.textContent.startsWith("\n") &&
                range.startContainer.previousSibling && range.startContainer.previousSibling.textContent === "\n") {
                inlineElement.before(range.startContainer.previousSibling);
            }
            return;
        }

        // https://github.com/siyuan-note/siyuan/issues/5924
        if (currentTypes.length > 0 && range.collapsed && range.startOffset === inputData.length &&
            inlineElement.tagName === "SPAN" && range.startContainer instanceof Text &&
            !hasPreviousSibling(range.startContainer) &&
            inlineElement.textContent.replace(Constants.ZWSP, "").length > inputData.length) {
            const previous = hasPreviousSibling(inlineElement);
            // 软换行后的链接与段首链接一样，首字符前输入的文字不属于链接。
            const afterBreak = previous && (previous.nodeName === "BR" ||
                (previous.nodeType === Node.TEXT_NODE && previous.textContent.endsWith("\n")));
            if (!previous || (afterBreak && currentTypes.includes("a"))) {
                const textNode = range.startContainer;
                textNode.splitText(range.startOffset);
                inlineElement.before(textNode);
                range.selectNodeContents(textNode);
                range.collapse(false);
                return;
            }
        }
        if (// 表格行内公式之前无法插入文字 https://github.com/siyuan-note/siyuan/issues/3908
            inlineElement.tagName === "SPAN" &&
            inlineElement.textContent !== inputData &&
            !currentTypes.includes("search-mark") &&    // https://github.com/siyuan-note/siyuan/issues/7586
            !currentTypes.includes("code") &&   // https://github.com/siyuan-note/siyuan/issues/13871
            !currentTypes.includes("kbd") &&
            !currentTypes.includes("tag") &&
            range.toString() === "" && range.startContainer.nodeType === 3 &&
            (currentTypes.includes("inline-memo") || currentTypes.includes("block-ref") || currentTypes.includes("pre-block-ref") || currentTypes.includes("file-annotation-ref") || currentTypes.includes("a")) &&
            !hasNextSibling(range.startContainer) && range.startContainer.textContent.length === range.startOffset &&
            inlineElement.textContent.length > inputData.length
        ) {
            const position = getSelectionOffset(inlineElement, protyle.wysiwyg.element, range);
            const html = inlineElement.innerHTML;
            if (position.start === inlineElement.textContent.length) {
                let dataLength = inputData.length;
                if (inputData === "<" || inputData === ">") {
                    // 使用 inlineElement.innerHTML 会出现 https://ld246.com/article/1627185027423 中的第2个问题
                    dataLength = 4;
                } else if (inputData === "&") {
                    // https://github.com/siyuan-note/siyuan/issues/12239
                    dataLength = 5;
                }
                // 使用 inlineElement.textContent **$a$b** 中数学公式消失
                inlineElement.innerHTML = html.substr(0, html.length - dataLength);
                const textNode = document.createTextNode(inputData);
                inlineElement.after(textNode);
                range.selectNodeContents(textNode);
                range.collapse(false);
            }
        }
    }

    private setEmptyOutline(protyle: IProtyle, element: HTMLElement) {
        let nodeElement = element;
        if (!element.getAttribute("data-node-id")) {
            const tempElement = resolveDocumentBlockElement(element);
            if (!tempElement) {
                return;
            }
            nodeElement = tempElement;
        }
        /// #if !MOBILE
        if (protyle.model) {
            getAllModels().outline.forEach(item => {
                if (item.blockId === protyle.block.rootID) {
                    item.setCurrent(nodeElement);
                }
            });
        }
        /// #else
        if (protyle.disabled) {
            protyle.toolbar.range = getEditorRange(nodeElement);
        }
        /// #endif
    }

    private emojiToMd(element: HTMLElement) {
        element.querySelectorAll(".emoji").forEach((item: HTMLElement) => {
            item.outerHTML = `:${item.getAttribute("alt")}:`;
        });
    }

    private clearAttrContent(element: HTMLElement) {
        const attrElements = element.querySelectorAll(".protyle-attr");
        if (attrElements.length === 0) {
            return;
        }
        attrElements.forEach(item => {
            item.textContent = Constants.ZWSP;
        });
        return getTextWithoutSemanticMarkers(element);
    }

    private normalizeCrossBlockCopy(element: HTMLElement, range: Range, sourceBlocks?: Map<string, HTMLElement>) {
        normalizeVirtualBlockRef(element);
        let firstElement = element.firstElementChild as HTMLElement;
        while (firstElement?.getAttribute("data-type") === "NodeListItem") {
            const childBlocks = Array.from(firstElement.children).filter(item =>
                item.hasAttribute("data-node-id")) as HTMLElement[];
            if (childBlocks.length !== 1 || childBlocks[0].getAttribute("data-type") !== "NodeList") {
                break;
            }
            const listItems = Array.from(childBlocks[0].children).filter(item =>
                item.getAttribute("data-type") === "NodeListItem");
            if (listItems.length === 0) {
                break;
            }
            firstElement.replaceWith(...listItems);
            firstElement = element.firstElementChild as HTMLElement;
        }
        element.querySelectorAll<HTMLElement>("[data-node-id]").forEach(item => {
            const id = item.dataset.nodeId;
            const sourceElements = sourceBlocks ? [] : Array.from(this.element.querySelectorAll<HTMLElement>(`[data-node-id="${id}"]`));
            const sourceElement = sourceBlocks?.get(id) || sourceElements.find(source => range.intersectsNode(source)) ||
                sourceElements[0];
            if (!sourceElement) {
                return;
            }
            const prependElements = Array.from(sourceElement.children).filter(sourceChild =>
                (sourceChild.classList.contains("protyle-action") ||
                    sourceChild.classList.contains("callout-info")) &&
                !Array.from(item.children).some(child => child.className === sourceChild.className));
            item.prepend(...prependElements.map(child => child.cloneNode(true)));
            const attrElement = sourceElement.querySelector(":scope > .protyle-attr");
            if (attrElement && !item.querySelector(":scope > .protyle-attr")) {
                item.append(attrElement.cloneNode(true));
            }
        });
        const listItemElements = Array.from(element.children).filter(item =>
            item.getAttribute("data-type") === "NodeListItem") as HTMLElement[];
        const subtype = listItemElements[0]?.getAttribute("data-subtype");
        if (subtype && listItemElements.length > 1 && listItemElements.length === element.childElementCount) {
            listItemElements.forEach(item => {
                if (item.getAttribute("data-subtype") !== subtype) {
                    convertPastedListItemSubtype(item, subtype);
                }
            });
        }
    }

    private normalizeTableCellClipboardSelection(element: HTMLElement, range: Range) {
        const preview = hasClosestByClassName(range.startContainer, "table__cell-rich");
        if (!preview || !preview.contains(range.endContainer)) {
            return false;
        }
        const copiedBlocks = element.querySelectorAll<HTMLElement>("[data-table-cell-node]");
        if (!copiedBlocks.length) {
            return false;
        }
        // 选区克隆保留相交的后代节点。根据原节点补齐边界块的操作区和属性栏。
        const ancestor = range.commonAncestorContainer;
        const selectedBlocks = Array.from(preview.querySelectorAll<HTMLElement>("[data-table-cell-node]")).filter(block =>
            block !== ancestor && ancestor.contains(block) && range.intersectsNode(block));
        const sourceBlocks = new Map<string, HTMLElement>();
        copiedBlocks.forEach((block, index) => {
            const id = Lute.NewNodeID();
            block.dataset.nodeId = id;
            block.removeAttribute("data-table-cell-node");
            if (selectedBlocks.length === copiedBlocks.length) {
                sourceBlocks.set(id, selectedBlocks[index]);
            }
        });
        element.querySelectorAll<HTMLElement>("[data-table-cell-content]").forEach(content => {
            content.contentEditable = "true";
            content.setAttribute("spellcheck", "false");
            content.removeAttribute("data-table-cell-content");
        });
        this.normalizeCrossBlockCopy(element, range, sourceBlocks);
        return true;
    }

    private getTableCellClipboardText(element: HTMLElement) {
        element.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
        return Array.from(element.children, block => getPlainText(block as HTMLElement).trimEnd()).join("\n");
    }

    private async writeSelectionClipboardForCut() {
        const clipboardData = new DataTransfer();
        this.element.dispatchEvent(new ClipboardEvent("copy", {
            bubbles: true,
            cancelable: true,
            clipboardData,
        }));
        const textPlain = clipboardData.getData("text/plain");
        const parsedHTML = getTextSiyuanFromTextHTML(clipboardData.getData("text/html"));
        const textHTML = sanitizeViewFoldHTML(parsedHTML.textHtml);
        const textSiyuan = sanitizeViewFoldHTML(clipboardData.getData("text/siyuan") || parsedHTML.textSiyuan);
        if (!textPlain && !parsedHTML.textHtml) {
            showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
            return false;
        }
        const result = await writeClipboardData({
            textPlain,
            textHTML,
            textSiyuan,
        }, {fallbackToPlainText: false});
        if (result.status === "failed") {
            console.log("Cut write clipboard error:", result.error);
            showMessage(result.error instanceof Error ? result.error.message :
                (result.error ? String(result.error) : window.siyuan.languages.clipboardPermissionDenied), 7000, "error");
            return false;
        }
        return true;
    }

    private bindCommonEvent(protyle: IProtyle) {
        this.element.addEventListener("copy", async (event: ClipboardEvent & { target: HTMLElement }) => {
            const copyAsRichText = this.copyAsRichText;
            this.copyAsRichText = false;
            window.siyuan.ctrlIsPressed = false; // https://github.com/siyuan-note/siyuan/issues/6373
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/4600
            if (event.target.tagName === "PROTYLE-HTML" || event.target.localName === "input") {
                event.stopPropagation();
                return;
            }
            event.stopPropagation();
            event.preventDefault();
            const androidBlockCopy = isAndroidBlockCopyEvent(event);
            const range = androidBlockCopy ? document.createRange() : getEditorRange(protyle.wysiwyg.element);
            if (androidBlockCopy) {
                range.setStart(event.target, 0);
            }
            const semanticRangeText = stripSemanticMarkersFromRangeText(range);
            const nodeElement = hasClosestBlock(range.startContainer);
            if (!nodeElement) {
                return;
            }
            const selectionModeElement = getBlockSelectionModeElement(protyle.wysiwyg.element);
            const selectImgElement = nodeElement.querySelector(".img--select");
            const selectAVElement = !androidBlockCopy && (nodeElement.querySelector(".av__row--select, .av__cell--select") ||
                (getAVSelectedCells(nodeElement).length > 0 ||
                (isTableLikeView(nodeElement.dataset.avType) && getAVSelectedItemIDs(nodeElement).length > 0) ?
                    nodeElement : null));
            const selectTableElement = !androidBlockCopy && nodeElement.querySelector(".table__select")?.clientWidth > 0;
            // 表格内跨多单元格的文本选区：range.cloneContents() 会产出残缺的 td/tr 片段，需要重建合法 table
            let selectTableRange = false;
            let tableRangeElement: HTMLElement = null;
            let tableRangeStartCell: HTMLElement = null;
            let tableRangeEndCell: HTMLElement = null;
            if (!selectTableElement) {
                const startCell = hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
                const endCell = hasClosestByTag(range.endContainer, "TD") || hasClosestByTag(range.endContainer, "TH");
                if (startCell && endCell && startCell !== endCell) {
                    const startTable = (startCell as HTMLElement).closest("table");
                    if (startTable && startTable === (endCell as HTMLElement).closest("table")) {
                        selectTableRange = true;
                        tableRangeElement = (startCell as HTMLElement).closest('[data-type="NodeTable"]') as HTMLElement;
                        tableRangeStartCell = startCell as HTMLElement;
                        tableRangeEndCell = endCell as HTMLElement;
                    }
                }
            }
            let selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll(`.${BLOCK_SELECTION_CLASS}`));
            const avCursorSelection = nodeElement.dataset.type === "NodeAttributeView" &&
                nodeElement.querySelector(".av__cursor")?.contains(range.commonAncestorContainer);
            if (androidBlockCopy && !selectElements.includes(nodeElement)) {
                selectElements = [nodeElement];
            }
            if (selectElements.length === 0 && (avCursorSelection || range.toString() === "") && !range.cloneContents().querySelector("img") &&
                !selectImgElement && !selectAVElement && !selectTableElement) {
                const copyElement = selectionModeElement || nodeElement;
                if (!selectionModeElement && !avCursorSelection) {
                    copyElement.classList.add(BLOCK_SELECTION_CLASS);
                    countBlockWord([copyElement.getAttribute("data-node-id")], protyle);
                }
                selectElements = [copyElement];
            }
            let html = "";
            let textPlain = "";
            let isInCodeBlock = false;
            let needClipboardWrite = false;
            let useBlockDOMClipboardRichData = false;
            let nestedListPaste = false;
            if (selectElements.length > 0) {
                const isRefText = selectElements[0].getAttribute("data-reftext") === "true";
                if (selectElements[0].getAttribute("data-type") === "NodeListItem" &&
                    selectElements[0].parentElement.classList.contains("list") &&   // 反链复制列表项 https://github.com/siyuan-note/siyuan/issues/6555
                    selectElements[0].parentElement.childElementCount - 1 === selectElements.length) {
                    const hasNoLiElement = selectElements.find(item => {
                        if (!selectElements[0].parentElement.contains(item)) {
                            return true;
                        }
                    });
                    if (!hasNoLiElement) {
                        selectElements = [selectElements[0].parentElement];
                    }
                }
                let listHTML = "";
                for (let i = 0; i < selectElements.length; i++) {
                    const item = selectElements[i] as HTMLElement;
                    // 复制列表项中的块会变为复制列表项，因此不能使用 getTopAloneElement https://github.com/siyuan-note/siyuan/issues/8925
                    if (isRefText) {
                        html += getTextStar(item) + "\n\n";
                    } else {
                        let itemHTML = "";
                        if (item.getAttribute("data-type") === "NodeHeading" && item.getAttribute("fold") === "1") {
                            needClipboardWrite = true;
                            useBlockDOMClipboardRichData = true;
                            const response = await fetchSyncPost("/api/block/getHeadingChildrenDOM", {
                                id: item.getAttribute("data-node-id"),
                                removeFoldAttr: false
                            });
                            if (response.code !== 0) {
                                return;
                            }
                            itemHTML = response.data;
                        } else if (item.getAttribute("data-type") !== "NodeBlockQueryEmbed" && item.querySelector('[data-type="NodeHeading"][fold="1"]')) {
                            needClipboardWrite = true;
                            useBlockDOMClipboardRichData = true;
                            const response = await fetchSyncPost("/api/block/getBlockDOM", {
                                id: item.getAttribute("data-node-id"),
                                notebook: protyle.notebookId,
                            });
                            if (response.code !== 0) {
                                return;
                            }
                            itemHTML = response.data.dom;
                        } else {
                            itemHTML = removeEmbed(item);
                        }
                        itemHTML = preserveCopiedTabTask(item, cleanBlockSelectionModeHTML(itemHTML));
                        if (item.getAttribute("data-type") === "NodeListItem") {
                            if (!listHTML) {
                                listHTML = `<div data-subtype="${item.getAttribute("data-subtype")}" data-node-id="${Lute.NewNodeID()}" data-type="NodeList" class="list">`;
                            }
                            listHTML += itemHTML;
                            if (i === selectElements.length - 1 ||
                                selectElements[i + 1].getAttribute("data-type") !== "NodeListItem" ||
                                selectElements[i + 1].getAttribute("data-subtype") !== item.getAttribute("data-subtype")
                            ) {
                                html += `${listHTML}<div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
                                listHTML = "";
                            }
                        } else {
                            html += itemHTML;
                        }
                    }
                }
                if (isRefText) {
                    html = html.slice(0, -2);
                    selectElements[0].removeAttribute("data-reftext");
                }
            } else if (selectAVElement) {
                const selectedCells = getAVSelectedCells(nodeElement);
                const selectedCellData = selectedCells.length > 0 ?
                    getAVSelectedCellData(nodeElement) : getAVCellData(getAVSelectedTableCells(nodeElement));
                const cellElements: Element[] = selectedCellData.json.length > 0 ? [] :
                    Array.from(nodeElement.querySelectorAll(".av__cell--active, .av__cell--select"));
                if (selectedCellData.json.length > 0) {
                    html = JSON.stringify(selectedCellData.json);
                    textPlain = selectedCellData.text;
                }
                if (cellElements.length === 0) {
                    nodeElement.querySelectorAll(".av__row--select:not(.av__row--header)").forEach(rowElement => {
                        rowElement.querySelectorAll(".av__cell").forEach(cellElement => {
                            cellElements.push(cellElement);
                        });
                    });
                }
                if (cellElements.length > 0 && selectedCellData.json.length === 0) {
                    html = "[";
                    cellElements.forEach((item: HTMLElement, index) => {
                        const cellText = getCellText(item);
                        if (index === 0 || (
                            cellElements[index - 1] !== item.previousElementSibling &&
                            !(item.previousElementSibling?.classList.contains("av__colsticky") && !cellElements[index - 1].nextElementSibling &&
                                cellElements[index - 1].parentElement === item.previousElementSibling)
                        )) {
                            html += "[";
                        }
                        html += JSON.stringify(genCellValueByElement(getTypeByCellElement(item), item)) + ",";
                        if (index === cellElements.length - 1 || (
                            cellElements[index + 1] !== item.nextElementSibling &&
                            !(!item.nextElementSibling && item.parentElement.nextElementSibling === cellElements[index + 1])
                        )) {
                            html = html.substring(0, html.length - 1) + "],";
                            textPlain += cellText + "\n";
                        } else {
                            textPlain += cellText + "\t";
                        }
                    });
                    textPlain = textPlain.substring(0, textPlain.length - 1);
                    html = html.substring(0, html.length - 1) + "]";
                }
            } else if (selectTableElement) {
                const tableSelectElement = nodeElement.querySelector(".table__select") as HTMLElement;
                const tableElement = nodeElement.querySelector("table");
                // 通过框选几何范围确定 startCell/endCell，复用 getTableRangeHTML 的网格映射逻辑
                //（它会正确保留 thead/tbody、补齐 fn__none 占位、重新计算 colspan/rowspan）
                let startCell: HTMLElement = null;
                let endCell: HTMLElement = null;
                const allCells = Array.from(tableElement.querySelectorAll("th, td")) as HTMLElement[];
                allCells.forEach((item: HTMLTableCellElement) => {
                    if (item.classList.contains("fn__none")) {
                        return;
                    }
                    if (isIncludeCell({tableSelectElement, item})) {
                        if (!startCell) {
                            startCell = item;
                        }
                        endCell = item;
                    }
                });
                if (startCell && endCell) {
                    html = getTableRangeHTML(tableElement, startCell, endCell);
                } else {
                    html = "<table></table>";
                }
                textPlain = protyle.lute.HTML2Md(transformSemanticInlineHTML(html, "remove"));
            } else if (selectTableRange) {
                // 表格内跨多单元格的文本选区：按网格映射重建合法 table，重新计算 colspan/rowspan。
                // 后续统一构建 NodeTable BlockDOM，不经过 markdown 往返（GFM 表格只有单行表头）
                const tableElement = tableRangeElement.querySelector("table");
                html = getTableRangeHTML(tableElement, tableRangeStartCell, tableRangeEndCell);
                textPlain = protyle.lute.HTML2Md(transformSemanticInlineHTML(html, "remove"));
            } else {
                const tempElement = document.createElement("div");
                // https://github.com/siyuan-note/siyuan/issues/5540
                const selectTypes = protyle.toolbar.getCurrentType(range);
                const spanElement = hasClosestByTag(range.startContainer, "SPAN");
                const headingElement = hasClosestByAttribute(range.startContainer, "data-type", "NodeHeading");
                const matchHeading = headingElement &&
                    getTextWithoutSemanticMarkers(headingElement).split(Constants.ZWSP).join("") ===
                    semanticRangeText.split(Constants.ZWSP).join("");
                if ((selectTypes.length > 0 && spanElement &&
                    (hasSemanticInlineType(spanElement.getAttribute("data-type")) ?
                        getSemanticInlineVisibleText(spanElement) : spanElement.textContent.replace(Constants.ZWSP, "")) ===
                    semanticRangeText) ||
                    matchHeading) {
                    if (matchHeading) {
                        // 复制标题 https://github.com/siyuan-note/insider/issues/297
                        tempElement.append(headingElement.cloneNode(true));
                        this.normalizeTableCellClipboardSelection(tempElement, range);
                        const textWithoutAttr = this.clearAttrContent(tempElement);
                        if (textWithoutAttr !== undefined) {
                            textPlain = textWithoutAttr;
                        }
                        // https://github.com/siyuan-note/siyuan/issues/13232
                        if (!hasViewFoldContext(protyle)) {
                            headingElement.removeAttribute("fold");
                        }
                    } else if (!["DIV", "TD", "TH", "TR"].includes(range.startContainer.parentElement.tagName)) {
                        // 复制行内元素 https://github.com/siyuan-note/insider/issues/191
                        tempElement.append(range.startContainer.parentElement.cloneNode(true));
                        this.emojiToMd(tempElement);
                    } else {
                        // 直接复制块 https://github.com/siyuan-note/insider/issues/318
                        tempElement.append(range.cloneContents());
                        const textWithoutAttr = this.clearAttrContent(tempElement);
                        if (textWithoutAttr !== undefined) {
                            textPlain = textWithoutAttr;
                        }
                        this.emojiToMd(tempElement);
                    }
                    html = tempElement.innerHTML;
                    textPlain = textPlain || semanticRangeText;
                } else if (selectImgElement) {
                    html = selectImgElement.outerHTML;
                    // 和图片菜单中的复制保持一致
                    textPlain = protyle.lute.BlockDOM2StdMd(html).replace(/%20/g, " ");
                } else if (selectTypes.length > 0 && range.startContainer.nodeType === 3 &&
                    range.startContainer.parentElement.tagName === "SPAN" &&
                    range.startContainer.parentElement === range.endContainer.parentElement) {
                    // 复制粗体等字体中的一部分
                    const attributes = range.startContainer.parentElement.attributes;
                    const spanElement = document.createElement("span");
                    for (let i = 0; i < attributes.length; i++) {
                        spanElement.setAttribute(attributes[i].name, attributes[i].value);
                    }
                    if (spanElement.getAttribute("data-type").indexOf("block-ref") > -1 &&
                        spanElement.getAttribute("data-subtype") === "d") {
                        // 需变为静态锚文本
                        spanElement.setAttribute("data-subtype", "s");
                    }
                    spanElement.textContent = range.toString();
                    html = spanElement.outerHTML;
                    textPlain = semanticRangeText;
                } else {
                    tempElement.append(range.cloneContents());
                    const copiedTableCellPreview = this.normalizeTableCellClipboardSelection(tempElement, range);
                    const isCrossBlock = nodeElement !== hasClosestBlock(range.endContainer);
                    if (isCrossBlock) {
                        nestedListPaste = isNestedListCrossBlockSelection(
                            hasClosestByAttribute(range.startContainer, "data-type", "NodeListItem"),
                            hasClosestByAttribute(range.endContainer, "data-type", "NodeListItem"),
                        );
                        this.normalizeCrossBlockCopy(tempElement, range);
                    }
                    const crossBlockTextPlain = isCrossBlock ? Array.from(tempElement.children)
                        .map(item => getPlainText(item as HTMLElement).trimEnd())
                        .filter(Boolean).join("\n") : undefined;
                    const textWithoutAttr = this.clearAttrContent(tempElement);
                    const inlineMathElement = hasClosestByAttribute(range.commonAncestorContainer, "data-type", "inline-math");
                    if (inlineMathElement) {
                        // 表格内复制数学公式 https://ld246.com/article/1631708573504
                        html = inlineMathElement.outerHTML;
                    } else {
                        html = tempElement.innerHTML;
                    }
                    // 内部剪贴板保留表情节点，仅在提取纯文本时转为别名；跨块粘贴不会重新解析 Markdown。
                    this.emojiToMd(tempElement);
                    // 不能使用 commonAncestorContainer https://ld246.com/article/1643282894693
                    textPlain = crossBlockTextPlain ?? getTextWithoutSemanticMarkers(tempElement);
                    if (copiedTableCellPreview) {
                        textPlain = this.getTableCellClipboardText(tempElement);
                    } else if (hasClosestByAttribute(range.startContainer, "data-type", "NodeCodeBlock")) {
                        if (isEndOfBlock(range)) {
                            textPlain = textPlain.replace(/\n$/, "");
                        }
                        isInCodeBlock = true;
                    } else if (hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH")) {
                        tempElement.innerHTML = tempElement.innerHTML.replace(/<br>/g, "\n").replace(/<br\/>/g, "\n");
                        const tableText = getTextWithoutSemanticMarkers(tempElement);
                        textPlain = tableText.endsWith("\n") ? tableText.replace(/\n$/, "") : tableText;
                    } else if (tempElement.querySelector('.img, [data-type~="inline-math"]')) {
                        textPlain = "";
                        tempElement.childNodes.forEach((item: Element) => {
                            if (item.nodeType === 3) {
                                textPlain += item.textContent;
                            } else if (item.nodeType === 1 &&
                                (item.classList.contains("img") || item.getAttribute("data-type").includes("inline-math"))) {
                                if (!item.classList.contains("img")) {
                                    item.setAttribute("data-type", "inline-math");
                                }
                                textPlain += protyle.lute.BlockDOM2StdMd(item.outerHTML).trimEnd();
                            } else {
                                textPlain += item.nodeType === Node.ELEMENT_NODE ?
                                    getTextWithoutSemanticMarkers(item) : item.textContent;
                            }
                        });
                    } else if (!hasClosestByTag(range.startContainer, "CODE")) {
                        textPlain = crossBlockTextPlain ?? textWithoutAttr ?? semanticRangeText;
                    }
                }
            }
            if (selectElements.length === 0 && !selectionModeElement && html.includes("data-tabs-hidden")) {
                html = visibleTabsSelectionHTML(html);
                textPlain = "";
            }
            html = cleanListMindmapHTML(sanitizeViewFoldHTML(html));
            if (protyle.disabled) {
                html = getEnableHTML(html);
            }
            const externalHTML = selectAVElement ? html : expandQueryEmbedsForClipboard(html);
            if (externalHTML !== html) {
                // 划选保留纯文本语义，整块复制沿用 Markdown 格式；空结果不回退到查询语句。
                const template = document.createElement("template");
                template.innerHTML = externalHTML;
                textPlain = selectElements.length > 0 ? "" : Array.from(template.content.childNodes).map(item =>
                    item.nodeType === Node.TEXT_NODE ? item.textContent :
                        (item.nodeType === Node.ELEMENT_NODE ? getPlainText(item as HTMLElement) : ""))
                    .filter(Boolean).join("\n");
            }
            const externalBlockDOM = selectAVElement ? externalHTML :
                transformSemanticInlineHTML(normalizeSemanticInlineHTML(externalHTML), "legacy");
            if (!textPlain && !selectAVElement) {
                // 数据库字段内整块复制时从当前编辑内容提取纯文本，避免 Markdown 包含行内样式标签。
                textPlain = selectElements.length > 0 && protyle.lite && protyle.element.classList.contains("av__richtext-host") ?
                    getAVRichTextPlainContent(externalBlockDOM, protyle.lute) : protyle.lute.BlockDOM2StdMd(externalBlockDOM).trimEnd();
            }
            textPlain = removeZWJ(nbsp2space(textPlain)) // Replace non-breaking spaces with normal spaces when copying https://github.com/siyuan-note/siyuan/issues/9382
                // Remove ZWSP when copying inline elements https://github.com/siyuan-note/siyuan/issues/13882
                .replaceAll(Constants.ZWSP, "");
            let clipboardText = textPlain;

            if (!isInCodeBlock) {
                enableLuteMarkdownSyntax(protyle);
                const clipboardBlockDOM = selectAVElement ? html :
                    transformSemanticInlineHTML(normalizeSemanticInlineHTML(html), "legacy");
                const blockDOMClipboardRichData = useBlockDOMClipboardRichData && !copyAsRichText ?
                    buildBlockDOMClipboardRichData(protyle.lute, clipboardBlockDOM) : undefined;
                // 表格选区（框选或跨多单元格文本选区）直接构建 BlockDOM，不走 HTML2BlockDOM 的 markdown 往返
                //（GFM 表格只有单行表头，markdown 往返会丢失多行 thead 和单元格 th 属性）
                let textSiyuan = blockDOMClipboardRichData?.textSiyuan;
                if (!textSiyuan && (selectTableElement || selectTableRange)) {
                    // 表格选区：html 已是合法 <table>...</table>（含 thead/tbody/fn__none 占位），
                    // 构建最小化 NodeTable BlockDOM，不经过 markdown 往返（GFM 表格只有单行表头，往返会丢失多行 thead）
                    textSiyuan = getTableClipboardBlockDOM(clipboardBlockDOM);
                    html = textSiyuan;
                } else if (!textSiyuan) {
                    textSiyuan = clipboardBlockDOM;
                }
                if (!selectAVElement) {
                    textSiyuan = transformSemanticInlineHTML(textSiyuan, "legacy");
                }
                event.clipboardData.setData("text/siyuan", textSiyuan);
                restoreLuteMarkdownSyntax(protyle);
                // 在 text/html 中插入注释节点，用于右键菜单粘贴时获取 text/siyuan 数据
                let exportedHTML = (externalHTML === html ? blockDOMClipboardRichData?.textHTML : undefined) ??
                    removeZWJ((selectTableElement || selectTableRange) ? html :
                        (copyAsRichText ? protyle.lute.BlockDOM2RichHTML(selectAVElement ? textPlain : externalBlockDOM) :
                            protyle.lute.BlockDOM2HTML(selectAVElement ? textPlain : externalBlockDOM)));
                exportedHTML = transformSemanticInlineHTML(exportedHTML, "remove");
                if (copyAsRichText) {
                    const prepared = prepareRichClipboardHTML(exportedHTML);
                    exportedHTML = prepared.html;
                    clipboardText = prepared.source;
                } else {
                    exportedHTML = prepareExternalClipboardHTML(exportedHTML);
                }
                const clipboardHTML = (nestedListPaste ? NESTED_LIST_PASTE_MARKER : "") + exportedHTML;
                const textHTML = `<!--data-siyuan='${encodeBase64(textSiyuan)}'-->${clipboardHTML}`;
                event.clipboardData.setData("text/plain", clipboardText);
                event.clipboardData.setData("text/html", textHTML);
                if (needClipboardWrite || androidBlockCopy) {
                    const result = await writeClipboardData({
                        textPlain: clipboardText,
                        textHTML: clipboardHTML,
                        textSiyuan,
                    });
                    if (result.error || result.status === "failed") {
                        console.log("Copy write clipboard error:", result.error);
                    }
                    if (androidBlockCopy && result.status === "failed") {
                        showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
                    }
                }
                enhanceRichClipboard(clipboardText, textHTML, protyle.notebookId);
            } else {
                event.clipboardData.setData("text/plain", clipboardText);
            }
        });

        this.element.addEventListener("mousedown", (event: MouseEvent) => {
            this.mouseDownWithMeta = event.button === 0 && isOnlyMeta(event);
            this.preventClick = false;
            if (this.tableControl?.hasTouchSelection() && (event.target as Element).closest("td, th")) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            this.mouseDownTarget = event.target;
            // 常规划选时排除属性占位，三击时恢复以保留浏览器的整段选择行为
            this.element.classList.toggle("protyle-wysiwyg--select-attr", event.button === 0 && event.detail > 2);
            if (protyle.toolbar.isMultiSelectMode()) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            protyle.wysiwyg.element.classList.remove("protyle-wysiwyg--hiderange");
            if (event.button === 2) {
                // 右键
                return;
            }
            if (getBlockSelectionModeElement(this.element)) {
                const preserveMarks = isOnlyMeta(event) || event.shiftKey;
                clearBlockSelectionMode(this.element, !preserveMarks);
                if (!preserveMarks) {
                    countBlockWord([], protyle);
                }
            }
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            const documentSelf = document;
            documentSelf.onmouseup = null;
            let target = event.target as HTMLElement;
            const action = hasClosestByClassName(target, "protyle-action");
            const actionElement = action && !action.closest(".table__cell-rich") && action;
            if (shouldFoldEmbeddedListByAlt(event, protyle.disabled, actionElement)) {
                // 折叠控件不改变选区，避免浏览器把光标放到嵌入块前方。
                event.preventDefault();
                return;
            }
            if (event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey &&
                !event.altKey && !protyle.disabled) {
                repairHiddenTabSelection(this.element, target);
            }
            const avCellElement = hasClosestByClassName(target, "av__cell");
            const emptyCell = target.closest<HTMLTableCellElement>("td:empty, th:empty");
            if (emptyCell && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
                !event.altKey && !protyle.disabled && emptyCell.closest(".protyle-wysiwyg") === this.element) {
                // 阻止浏览器在空单元格顶部绘制临时光标，保留鼠标移动后的跨单元格拖选。
                event.preventDefault();
            }
            const customElement = hasClosestByClassName(target, "protyle-custom");
            // 富文本预览以 b3-typography 作为渲染边界，先回到单元格再查找数据库块。
            let nodeElement = hasClosestBlock(avCellElement || target) as HTMLElement;
            if (nodeElement && nodeElement.classList.contains("av")) {
                prepareAVColumnWindow(nodeElement);
            }
            let clickedTableNode = !customElement && nodeElement && nodeElement.dataset.type === "NodeTable" ?
                nodeElement : undefined;
            if (!nodeElement && !customElement) {
                clickedTableNode = Array.from(this.element.querySelectorAll<HTMLElement>(
                    '[data-type="NodeTable"]')).find(item => {
                    if (hasClosestByClassName(item, "protyle-custom")) {
                        return false;
                    }
                    const table = item.querySelector("table");
                    if (!table) {
                        return false;
                    }
                    const tableRect = table.getBoundingClientRect();
                    const nodeRect = item.getBoundingClientRect();
                    return event.clientX > tableRect.right &&
                        event.clientY >= nodeRect.top && event.clientY <= nodeRect.bottom;
                });
            }
            const clickedTableElement = clickedTableNode?.querySelector("table");
            if (clickedTableElement) {
                const tableRect = clickedTableElement.getBoundingClientRect();
                const nodeRect = clickedTableNode.getBoundingClientRect();
                if (event.clientX > tableRect.right &&
                    event.clientY >= nodeRect.top && event.clientY <= nodeRect.bottom) {
                    this.preventClick = true;
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }
            if (hasClosestByClassName(target, "av__selection-toolbar")) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            const hasSelectClassElement = this.element.querySelector(".protyle-wysiwyg--select");
            const galleryItemElement = hasClosestByClassName(target, "av__gallery-item");
            const rowElement = hasClosestByClassName(target, "av__row");
            const avElement = getAVSelectionRoot(target);
            const wysiwygRect = protyle.wysiwyg.element.getBoundingClientRect();
            const wysiwygStyle = window.getComputedStyle(protyle.wysiwyg.element);
            const contentBounds = getBlockDragSelectContentBounds(wysiwygRect.left, wysiwygRect.right,
                wysiwygStyle.paddingLeft, wysiwygStyle.paddingRight);
            const mostLeft = contentBounds.left;
            const mostRight = contentBounds.right;
            const startsFromPadding = event.clientX < mostLeft - 1 || event.clientX > mostRight + 2 ||
                event.clientY < wysiwygRect.top + (parseFloat(wysiwygStyle.paddingTop) || 0) ||
                event.clientY > wysiwygRect.bottom - (parseFloat(wysiwygStyle.paddingBottom) || 0);
            const isBottomBacklink = !!protyle.element.closest(".sy__backlink--bottom");
            // 按住 Ctrl/Command 从边缘空白处划选时，以按下时的选区为基线切换块
            // https://github.com/siyuan-note/siyuan/issues/15006
            const isToggleBlockDrag = isOnlyMeta(event) && !event.shiftKey && !event.altKey && startsFromPadding;
            const baseDragSelectElements = new Set(isToggleBlockDrag ?
                Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select")) : []);
            const rangeBeforePaddingMouseDown = startsFromPadding && getSelection().rangeCount > 0 ?
                getSelection().getRangeAt(0).cloneRange() : undefined;
            const openListItemAttrByShift = shouldOpenListItemAttr(event.shiftKey, protyle.disabled, actionElement);
            if (event.shiftKey && !openListItemAttrByShift) {
                if (!isMobile() && !protyle.disabled && isTableLikeView(avElement?.dataset.avType) &&
                    avCellElement && avCellElement.dataset.id &&
                    selectAVCellRange(avElement, avCellElement)) {
                    if (nodeElement) {
                        focusBlock(nodeElement);
                    }
                    this.preventClick = true;
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const itemElement = galleryItemElement ||
                    (rowElement && !rowElement.classList.contains("av__row--header") ? rowElement : false);
                if (!hasSelectClassElement && avElement && itemElement && selectAVItemRange(avElement, itemElement)) {
                    if (nodeElement) {
                        focusBlock(nodeElement);
                    }
                    this.preventClick = true;
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                // 块间空白和文档末尾没有直接对应的块，需沿锚点方向解析终点
                // https://github.com/siyuan-note/siyuan/issues/11960
                const editableRect = nodeElement && getContenteditableElement(nodeElement)?.getBoundingClientRect();
                // 块的 padding 和 margin 可能仍命中内部元素，需根据实际可编辑区域判断是否使用坐标解析
                const resolveTargetByPoint = !nodeElement || target === nodeElement || !editableRect ||
                    event.clientX < editableRect.left || event.clientX > editableRect.right ||
                    event.clientY < editableRect.top || event.clientY > editableRect.bottom;
                if (this.selectByShiftClick(protyle, event, nodeElement, resolveTargetByPoint)) {
                    this.preventClick = true;
                    event.preventDefault();
                    event.stopPropagation();
                }
                return;
            }
            if (isOnlyMeta(event) && !event.shiftKey && !event.altKey && !startsFromPadding) {
                let ctrlElement = nodeElement;
                if (!hasSelectClassElement && (galleryItemElement || (rowElement && !rowElement.classList.contains("av__row--header")))) {
                    if (galleryItemElement) {
                        const galleryBodyElement = hasClosestByClassName(galleryItemElement, "av__body") as HTMLElement;
                        const galleryRowId = galleryItemElement.getAttribute("data-id");
                        if (galleryBodyElement && galleryRowId) {
                            updateAVRowSelect(galleryBodyElement, galleryRowId,
                                galleryItemElement.classList.toggle("av__gallery-item--select"));
                        }
                        updateHeader(galleryItemElement);
                        if (avElement) {
                            setAVItemAnchor(avElement, galleryItemElement as HTMLElement);
                        }
                    } else if (rowElement) {
                        selectRow(rowElement.querySelector(".av__firstcol"), "toggle");
                        if (avElement) {
                            setAVItemAnchor(avElement, rowElement as HTMLElement);
                        }
                    }
                } else if (ctrlElement) {
                    clearSelect(["img", "row", "galleryItem"], this.element);
                    const embedBlockElement = isInEmbedBlock(ctrlElement);
                    if (embedBlockElement) {
                        ctrlElement = embedBlockElement;
                    }
                    ctrlElement = getTopAloneElement(ctrlElement) as HTMLElement;
                    toggleBlockSelection(protyle.wysiwyg.element, ctrlElement);
                    countBlockWord(getBlockSelectionStatusIDs(protyle.wysiwyg.element), protyle);
                }
                return;
            }

            // https://github.com/siyuan-note/siyuan/issues/15100
            if (galleryItemElement && avElement &&
                !hasClosestByAttribute(target, "data-type", "av-gallery-more")) {
                documentSelf.onmouseup = () => {
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    clearSelect(["galleryItem"], protyle.wysiwyg.element);
                    setAVItemAnchor(avElement, galleryItemElement as HTMLElement);
                    return false;
                };
                return;
            }
            const avDragFillElement = hasClosestByClassName(target, "av__drag-fill");
            // https://github.com/siyuan-note/siyuan/issues/3026
            if (!isToggleBlockDrag) {
                hideElements(["select"], protyle);
                if (hasClosestByAttribute(target, "data-type", "av-gallery-more")) {
                    clearSelect(["img", "row", "cell"], protyle.wysiwyg.element);
                } else if (!hasClosestByClassName(target, "av__firstcol") && !avDragFillElement) {
                    clearSelect(target.closest(".protyle-image-resize") ? ["av"] : ["img", "av"], protyle.wysiwyg.element);
                }
            }

            if ((actionElement && !hasClosestByClassName(target, "code-block")) ||
                (hasClosestByClassName(target, "av__cell--header") && !hasClosestByClassName(target, "av__widthdrag"))) {
                return;
            }
            const protyleRect = protyle.element.getBoundingClientRect();
            const mostBottom = protyleRect.bottom;
            const y = event.clientY;
            const contentRect = protyle.contentElement.getBoundingClientRect();
            // 超级块横向布局下拖拽调整子块宽度
            if (!protyle.disabled && target.classList.contains("sb__resize")) {
                const sbElement = target.parentElement;
                const previousElement = target.previousElementSibling as HTMLElement;
                // 取手柄右侧的下一个块（跳过手柄等装饰元素）
                let nextElement = target.nextElementSibling as HTMLElement;
                while (nextElement && !nextElement.hasAttribute("data-node-id")) {
                    nextElement = nextElement.nextElementSibling as HTMLElement;
                }
                if (!sbElement || !previousElement || !previousElement.hasAttribute("data-node-id") ||
                    !nextElement || sbElement.getAttribute("data-sb-layout") !== "col") {
                    return;
                }
                const resize = getSuperBlockColumnResize(sbElement, target, previousElement, nextElement);
                if (!resize) {
                    return;
                }
                hideElements(["gutter"], protyle);
                this.tableControl?.setHidden(true);
                const columns = [previousElement, nextElement];
                const oldStyles = columns.map(column => column.getAttribute("style"));
                const oldHTMLs = {
                    prev: previousElement.outerHTML,
                    next: nextElement.outerHTML,
                };
                const x = event.clientX;
                columns.forEach(column => column.style.setProperty("-webkit-user-modify", "read-only"));
                // 为所有子块创建右上角百分比提示
                const sbChildren = Array.from(sbElement.querySelectorAll(":scope > [data-node-id]")) as HTMLElement[];
                const tips = sbChildren.map(child => {
                    const tip = document.createElement("span");
                    tip.className = "sb__resize-tip protyle-icon protyle-icon--first protyle-icon--last";
                    child.appendChild(tip);
                    return tip;
                });
                // 份额池：每个子块占 100 的份额（一位小数），总和恒为 100
                // 从子块实测宽度按比例分配，与 calc 百分比无关（calc 含 gap 补偿，坐标系不同）
                // 最大余数法取整确保总和精确 = 100，拖拽中实时更新两侧份额
                const rawPcts = sbChildren.map(child => child.getBoundingClientRect().width);
                const totalWidth = rawPcts.reduce((s, w) => s + w, 0) || 1;
                const scaled = rawPcts.map(w => w / totalWidth * 1000);
                const shares = scaled.map(p => Math.floor(p));
                const deficit = 1000 - shares.reduce((s, p) => s + p, 0);
                const remainders = scaled
                    .map((p, i) => ({i, frac: p - Math.floor(p)}))
                    .sort((a, b) => b.frac - a.frac);
                for (let k = 0; k < deficit && k < remainders.length; k++) {
                    shares[remainders[k].i]++;
                }
                const leftIdx = sbChildren.indexOf(previousElement);
                const rightIdx = sbChildren.indexOf(nextElement);
                const updateTips = () => {
                    tips.forEach((tip, i) => {
                        tip.textContent = `${(shares[i] / 10).toFixed(1)}%`;
                    });
                };
                updateTips();
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    const widths = resize.getWidths(resize.getShift(moveEvent.clientX - x));
                    columns.forEach((column, i) => {
                        column.style.width = widths[i] + "px";
                        column.style.flex = "none";
                    });
                    // 更新份额池：左块份额 = 当前宽度 / 子块总宽度 × 1000，右块 = 1000 - 左块 - 其他块份额
                    // 分母用子块宽度之和（不含手柄），与 mousedown 初始化一致
                    const newLeftShare = Math.max(1, Math.round(widths[0] / totalWidth * 1000));
                    const othersSum = shares.reduce((s, p, i) => i === leftIdx || i === rightIdx ? s : s + p, 0);
                    shares[leftIdx] = newLeftShare;
                    shares[rightIdx] = Math.max(1, 1000 - othersSum - newLeftShare);
                    updateTips();
                };
                documentSelf.onmouseup = (mouseupEvent) => {
                    tips.forEach(tip => tip.remove());
                    columns.forEach((column, i) => {
                        const style = oldStyles[i];
                        if (style === null) {
                            column.removeAttribute("style");
                        } else {
                            column.setAttribute("style", style);
                        }
                    });
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    this.tableControl?.setHidden(false);
                    const shift = resize.getShift(mouseupEvent.clientX - x);
                    if (shift === 0) {
                        return;
                    }
                    const updated = dayjs().format("YYYYMMDDHHmmss");
                    const widths = resize.getStyles(shift);
                    columns.forEach((column, i) => {
                        column.style.width = widths[i];
                        column.style.flex = "none";
                        column.setAttribute("updated", updated);
                    });
                    // 合并为单个 transaction，确保撤销时两侧宽度同时恢复
                    transaction(protyle, [
                        {
                            action: "update",
                            id: previousElement.getAttribute("data-node-id"),
                            data: previousElement.outerHTML
                        },
                        {action: "update", id: nextElement.getAttribute("data-node-id"), data: nextElement.outerHTML},
                    ], [
                        {action: "update", id: previousElement.getAttribute("data-node-id"), data: oldHTMLs.prev},
                        {action: "update", id: nextElement.getAttribute("data-node-id"), data: oldHTMLs.next},
                    ]);
                };
                this.preventClick = true;
                event.preventDefault();
                return;
            }
            // av 冻结范围
            if (!protyle.disabled && target.classList.contains("av__freeze-drag")) {
                if (!nodeElement) {
                    return;
                }
                const bodyElement = hasClosestByClassName(target, "av__body") as HTMLElement;
                const headerElement = bodyElement?.querySelector<HTMLElement>(".av__row--header");
                if (!bodyElement || !headerElement) {
                    return;
                }
                const headerCells = Array.from(headerElement.querySelectorAll<HTMLElement>(".av__cell"));
                const oldFreezeColId = headerElement.querySelector<HTMLElement>('[data-freeze="true"]')?.dataset.colId || "";
                let freezeColId = oldFreezeColId;
                let moved = false;
                const clearPreview = () => {
                    bodyElement.querySelectorAll(".av__freeze-preview").forEach(item => {
                        item.classList.remove("av__freeze-preview");
                    });
                };
                const preview = () => {
                    clearPreview();
                    const selector = freezeColId ? `[data-col-id="${freezeColId}"]` : ".av__firstcol";
                    bodyElement.querySelectorAll(selector).forEach(item => {
                        item.classList.add("av__freeze-preview");
                    });
                };
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    const moveTarget = moveEvent.target as HTMLElement;
                    if (moveTarget.classList.contains("av__freeze-drag")) {
                        return;
                    }
                    const firstColElement = hasClosestByClassName(moveTarget, "av__firstcol");
                    const cellElement = hasClosestByClassName(moveTarget, "av__cell") as HTMLElement;
                    if (firstColElement && bodyElement.contains(firstColElement)) {
                        freezeColId = "";
                    } else if (cellElement && bodyElement.contains(cellElement)) {
                        const cellIndex = headerCells.findIndex(item => item.dataset.colId === cellElement.dataset.colId);
                        if (cellIndex > -1) {
                            const cellRect = cellElement.getBoundingClientRect();
                            freezeColId = moveEvent.clientX < cellRect.left + cellRect.width / 2
                                ? (headerCells[cellIndex - 1]?.dataset.colId || "")
                                : headerCells[cellIndex].dataset.colId;
                        }
                    } else if (headerCells.length > 0 &&
                        moveEvent.clientX < headerCells[0].getBoundingClientRect().left) {
                        freezeColId = "";
                    }
                    moved = true;
                    preview();
                };
                documentSelf.onmouseup = () => {
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    clearPreview();
                    if (moved && freezeColId !== oldFreezeColId) {
                        setFreezeColumn(protyle, nodeElement, freezeColId);
                    }
                };
                documentSelf.ondragstart = () => false;
                documentSelf.onselectstart = () => false;
                documentSelf.onselect = () => false;
                this.preventClick = true;
                event.preventDefault();
                return;
            }
            // av col resize
            if (!protyle.disabled && target.classList.contains("av__widthdrag")) {
                if (!nodeElement) {
                    return;
                }
                const avId = nodeElement.getAttribute("data-av-id");
                const blockID = nodeElement.dataset.nodeId;
                const dragElement = target.parentElement as HTMLElement;
                const dragRect = dragElement.getBoundingClientRect();
                const originalWidth = dragElement.style.width;
                const oldWidth = Math.round(parseFloat(dragElement.style.width) || dragRect.width);
                const dragColId = dragElement.getAttribute("data-col-id");
                const bodyElement = hasClosestByClassName(target, "av__body") as HTMLElement;
                const headerElement = hasClosestByClassName(target, "av__row--header") as HTMLElement;
                const scrollElement = nodeElement.querySelector<HTMLElement>(".av__scroll");
                if (!dragColId || !bodyElement || !headerElement || !scrollElement) {
                    return;
                }
                const headerCells = Array.from(headerElement.querySelectorAll<HTMLElement>(".av__cell--header"));
                const dragIndex = headerCells.indexOf(dragElement);
                const previousElement = dragIndex > 0 ? headerCells[dragIndex - 1] : undefined;
                const previousWidth = previousElement ?
                    Math.round(parseFloat(previousElement.style.width) || previousElement.getBoundingClientRect().width) :
                    undefined;
                const columnElements: HTMLElement[] = [];
                scrollElement.querySelectorAll(".av__row, .av__row--footer").forEach(item => {
                    const columnElement = item.querySelector<HTMLElement>(`[data-col-id="${dragColId}"]`);
                    if (columnElement) {
                        columnElements.push(columnElement);
                    }
                });
                const groupWidthElement = nodeElement.querySelector<HTMLElement>(
                    `:scope > .av__container > .av__group-width > [data-col-id="${dragColId}"]`);
                if (groupWidthElement) {
                    columnElements.push(groupWidthElement);
                }
                const initialDragRight = dragRect.right;
                const widthScale = dragRect.width / oldWidth || 1;
                const snapGuideThreshold = 16;
                const snapGuideRight = previousWidth === undefined ? undefined :
                    initialDragRight + (previousWidth - oldWidth) * widthScale;
                const resizeScrollSpacer = document.createElement("div");
                resizeScrollSpacer.className = "av__width-scroll-spacer";
                resizeScrollSpacer.style.width = `${scrollElement.scrollWidth}px`;
                scrollElement.appendChild(resizeScrollSpacer);
                let newWidth = oldWidth;
                let resizeSnapped = false;
                let resizeGuide: HTMLElement;
                let resizeTip: HTMLElement;
                let pendingResize: { width: number, snapped: boolean } | undefined;
                let resizeAnimationFrame: number | undefined;
                const updateResizePreview = (snapped: boolean) => {
                    const currentHeaderRect = headerElement.getBoundingClientRect();
                    if (!resizeTip) {
                        if (snapGuideRight !== undefined) {
                            resizeGuide = document.createElement("div");
                            resizeGuide.className = "av__width-guide";
                            resizeGuide.style.left = `${snapGuideRight}px`;
                            document.body.appendChild(resizeGuide);
                        }
                        resizeTip = document.createElement("div");
                        resizeTip.className = "av__width-tip";
                        document.body.appendChild(resizeTip);
                    }
                    const showSnapGuide = !snapped && typeof previousWidth === "number" &&
                        Math.abs(newWidth - previousWidth) <= snapGuideThreshold;
                    resizeGuide?.classList.toggle("fn__none", !showSnapGuide);
                    if (resizeGuide) {
                        resizeGuide.style.top = `${Math.round(currentHeaderRect.top)}px`;
                        resizeGuide.style.height = `${Math.round(currentHeaderRect.height)}px`;
                    }
                    const dragRight = initialDragRight + (newWidth - oldWidth) * widthScale;
                    resizeTip.style.left = `${dragRight}px`;
                    resizeTip.style.top = `${Math.round(currentHeaderRect.top)}px`;
                    resizeTip.textContent = `${newWidth}px${snapped ?
                        window.siyuan.languages.sameWidthAsLeftColumnTip : ""}`;
                };
                const clearResizePreview = () => {
                    target.classList.remove("av__widthdrag--active");
                    resizeScrollSpacer.remove();
                    resizeGuide?.remove();
                    resizeTip?.remove();
                };
                target.classList.add("av__widthdrag--active");
                updateResizePreview(resizeSnapped);
                const flushResize = () => {
                    if (!pendingResize) {
                        return;
                    }
                    const currentResize = pendingResize;
                    pendingResize = undefined;
                    if (newWidth === currentResize.width && resizeSnapped === currentResize.snapped) {
                        return;
                    }
                    newWidth = currentResize.width;
                    resizeSnapped = currentResize.snapped;
                    columnElements.forEach(columnElement => {
                        columnElement.style.width = newWidth + "px";
                    });
                    updateResizePreview(resizeSnapped);
                };
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    pendingResize = getAVColumnResizeWidth(
                        oldWidth + (moveEvent.clientX - event.clientX),
                        previousWidth,
                    );
                    if (resizeAnimationFrame === undefined) {
                        resizeAnimationFrame = requestAnimationFrame(() => {
                            resizeAnimationFrame = undefined;
                            flushResize();
                        });
                    }
                };

                documentSelf.onmouseup = () => {
                    if (resizeAnimationFrame !== undefined) {
                        cancelAnimationFrame(resizeAnimationFrame);
                        resizeAnimationFrame = undefined;
                    }
                    flushResize();
                    clearResizePreview();
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    if (!newWidth || newWidth === oldWidth) {
                        return;
                    }
                    stickyRow(nodeElement, protyle.contentElement, "bottom");
                    const viewID = nodeElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW);
                    transaction(protyle, [{
                        action: "setAttrViewColWidth",
                        id: dragColId,
                        avID: avId,
                        data: newWidth + "px",
                        blockID,
                        viewID // https://github.com/siyuan-note/siyuan/issues/11019
                    }], [{
                        action: "setAttrViewColWidth",
                        id: dragColId,
                        avID: avId,
                        data: originalWidth || oldWidth + "px",
                        blockID,
                        viewID
                    }]);
                };
                documentSelf.ondragstart = () => false;
                documentSelf.onselectstart = () => false;
                documentSelf.onselect = () => false;
                this.preventClick = true;
                event.preventDefault();
                return;
            }
            // av drag fill
            if (!protyle.disabled && avDragFillElement) {
                if (!nodeElement) {
                    return;
                }
                const bodyElement = hasClosestByClassName(avDragFillElement, "av__body") as HTMLElement;
                if (!bodyElement) {
                    return;
                }
                const originData: { [key: string]: IAVCellValue[] } = {};
                let lastOriginCellElement: HTMLElement;
                const originCellIds: string[] = [];
                const stableOriginCells = getAVSelectedCells(nodeElement);
                const dragFillViewID = nodeElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW);
                const dragFillAVID = nodeElement.dataset.avId;
                if (stableOriginCells.length > 0) {
                    stableOriginCells.forEach(item => {
                        if (!originData[item.rowID]) {
                            originData[item.rowID] = [];
                        }
                        originData[item.rowID].push(item.cell.value);
                        originCellIds.push(item.cell.id);
                    });
                    lastOriginCellElement = avDragFillElement.parentElement;
                } else {
                    bodyElement.querySelectorAll(".av__cell--active").forEach((item: HTMLElement) => {
                        const rowElement = hasClosestByClassName(item, "av__row");
                        if (rowElement) {
                            if (!originData[rowElement.dataset.id]) {
                                originData[rowElement.dataset.id] = [];
                            }
                            originData[rowElement.dataset.id].push(
                                genCellValueByElement(getTypeByCellElement(item), item));
                            lastOriginCellElement = item;
                            originCellIds.push(item.dataset.id);
                        }
                    });
                }
                const dragFillCellIndex = stableOriginCells.length === 0 ? getPositionByCellElement(lastOriginCellElement) : undefined;
                const firstCellIndex = stableOriginCells.length === 0 ?
                    getPositionByCellElement(bodyElement.querySelector(".av__cell--active")) : undefined;
                let moveAVCellElement: HTMLElement;
                let lastCellElement: HTMLElement;
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    const tempCellElement = hasClosestByClassName(moveEvent.target as HTMLElement, "av__cell") as HTMLElement;
                    if (moveAVCellElement && tempCellElement && (tempCellElement === moveAVCellElement)) {
                        return;
                    }
                    moveAVCellElement = tempCellElement;
                    if (moveAVCellElement && moveAVCellElement.dataset.id) {
                        if (stableOriginCells.length > 0) {
                            lastCellElement = selectAVDragFillRange(nodeElement, stableOriginCells, moveAVCellElement) ?
                                moveAVCellElement : undefined;
                            return;
                        }
                        const newIndex = getPositionByCellElement(moveAVCellElement);
                        bodyElement.querySelectorAll(".av__cell--active").forEach((item: HTMLElement) => {
                            if (!originCellIds.includes(item.dataset.id)) {
                                item.classList.remove("av__cell--active");
                            }
                        });
                        if (newIndex.celIndex !== dragFillCellIndex.celIndex) {
                            lastCellElement = undefined;
                            return;
                        }
                        let hasFillTarget = false;
                        bodyElement.querySelectorAll(".av__row").forEach((rowElement: HTMLElement, index: number) => {
                            if ((newIndex.rowIndex < firstCellIndex.rowIndex && index >= newIndex.rowIndex && index < firstCellIndex.rowIndex) ||
                                (newIndex.rowIndex > dragFillCellIndex.rowIndex && index <= newIndex.rowIndex && index > dragFillCellIndex.rowIndex)) {
                                rowElement.querySelectorAll(".av__cell").forEach((cellElement: HTMLElement, cellIndex: number) => {
                                    if (cellIndex >= firstCellIndex.celIndex && cellIndex <= newIndex.celIndex) {
                                        cellElement.classList.add("av__cell--active");
                                        hasFillTarget = true;
                                    }
                                });
                            }
                        });
                        lastCellElement = hasFillTarget ? moveAVCellElement : undefined;
                    }
                };

                documentSelf.onmouseup = () => {
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    if (lastCellElement && nodeElement.isConnected && nodeElement.dataset.avId === dragFillAVID &&
                        nodeElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) === dragFillViewID &&
                        (stableOriginCells.length > 0 ? selectAVDragFillRange(nodeElement, stableOriginCells, lastCellElement) :
                            selectAVCellRange(nodeElement, lastCellElement))) {
                        dragFillCellsValue(protyle, nodeElement, originData, originCellIds);
                        restoreAVCellSelection(nodeElement);
                    }
                    return false;
                };
                this.preventClick = true;
                return false;
            }
            // av cell select
            if (!protyle.disabled && avCellElement && avCellElement.dataset.id && !isInEmbedBlock(avCellElement)) {
                if (!nodeElement || !isTableLikeView(nodeElement.dataset.avType)) {
                    return;
                }
                if (!setAVCellAnchor(nodeElement, avCellElement)) {
                    return;
                }
                let moveSelectCellElement: HTMLElement;
                let hasMoved = false;
                const isDrag = (current: MouseEvent) => Math.abs(current.clientX - event.clientX) >= Constants.SIZE_DRAG_THRESHOLD ||
                    Math.abs(current.clientY - event.clientY) >= Constants.SIZE_DRAG_THRESHOLD;
                const nodeRect = nodeElement.getBoundingClientRect();
                const scrollElement = nodeElement.querySelector(".av__scroll");
                const bodyElement = hasClosestByClassName(avCellElement, "av__body") as HTMLElement;
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    if (!hasMoved && !isDrag(moveEvent)) {
                        return;
                    }
                    hasMoved = true;
                    this.preventClick = true;
                    const tempCellElement = hasClosestByClassName(moveEvent.target as HTMLElement, "av__cell") as HTMLElement;
                    if (scrollElement.scrollWidth > scrollElement.clientWidth + 2) {
                        if (moveEvent.clientX > nodeRect.right - 10) {
                            scrollElement.scrollLeft += 10;
                        } else if (moveEvent.clientX < nodeRect.left + 34) {
                            scrollElement.scrollLeft -= 10;
                        }
                        if (moveEvent.clientY < contentRect.top + 48) {
                            protyle.contentElement.scrollTop -= 5;
                        } else if (moveEvent.clientY > contentRect.bottom - 48) {
                            protyle.contentElement.scrollTop += 5;
                        }
                    }
                    if (bodyElement !== hasClosestByClassName(tempCellElement, "av__body") ||
                        (moveSelectCellElement && tempCellElement && tempCellElement === moveSelectCellElement)) {
                        return;
                    }
                    if (tempCellElement && tempCellElement.dataset.id) {
                        selectAVCellRange(nodeElement, tempCellElement);
                        moveSelectCellElement = tempCellElement;
                    }
                };

                documentSelf.onmouseup = (upEvent: MouseEvent) => {
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    // 快速移动可能只在释放事件中体现坐标变化，移出单元格时仍保留起点选区。
                    if (hasMoved || isDrag(upEvent)) {
                        selectRow(nodeElement.querySelector(".av__firstcol"), "unselectAll");
                        focusBlock(nodeElement);
                        this.preventClick = true;
                    }
                    return false;
                };
                return false;
            }
            // 图片、iframe、video、挂件和 Mermaid 缩放。
            if (!protyle.disabled && target.classList.contains("protyle-action__drag")) {
                if (!nodeElement) {
                    return;
                }
                const html = nodeElement.outerHTML;
                const isIFrame = ["NodeIFrame", "NodeWidget"].includes(nodeElement.dataset.type);
                const isVideo = nodeElement.dataset.type === "NodeVideo";
                const isMermaid = nodeElement.dataset.subtype === "mermaid";
                let isCenter = true;
                if (isMermaid) {
                    if (nodeElement.parentElement.classList.contains("sb")) {
                        return;
                    }
                    isCenter = nodeElement.style.textAlign === "center";
                } else if (isVideo) {
                    nodeElement.classList.add("iframe--drag");
                    isCenter = getComputedStyle(nodeElement).textAlign === "center";
                } else if (["NodeIFrame", "NodeWidget"].includes(nodeElement.dataset.type)) {
                    nodeElement.classList.add("iframe--drag");
                    if (!nodeElement.style.margin) {
                        isCenter = false;
                    }
                }

                const x = event.clientX;
                const imageFrame = target.closest(".protyle-image-resize");
                const dragElement = isMermaid ? nodeElement :
                    isIFrame ? nodeElement.querySelector<HTMLElement>(":scope > .iframe-content > iframe") :
                    isVideo ? nodeElement.querySelector<HTMLVideoElement>(":scope > .iframe-content > video") :
                    imageFrame ? imageFrame.parentElement.querySelector<HTMLImageElement>(":scope > img") :
                        target.previousElementSibling as HTMLElement;
                if (!dragElement) {
                    nodeElement.classList.remove("iframe--drag");
                    return;
                }
                const mermaidStyle = isMermaid ? getComputedStyle(nodeElement) : null;
                const dragWidth = isMermaid ? parseFloat(mermaidStyle.width) : dragElement.clientWidth;
                const dragHeight = dragElement.clientHeight;
                const resizeAxis = isMermaid ? "width" : isIFrame || isVideo || dragElement.tagName === "IMG" ?
                    target.dataset.resizeAxis || (isIFrame || isVideo ? "both" : "width") : "both";
                if (target.classList.contains("protyle-block-resize")) {
                    target.classList.add("touch-resize-active");
                }

                const imgElement = dragElement.parentElement.parentElement;
                const imageRect = dragElement.getBoundingClientRect();
                const imageScale = imageRect.width / dragWidth || 1;
                const imageMultiple = !imgElement.style.minWidth && nodeElement.style.textAlign !== "center" ? 1 : 2;
                const mindmapNode = dragElement.tagName === "IMG" ?
                    nodeElement.closest<HTMLElement>(".mindmap-view__node--editing") : null;
                const mindmapStyle = mindmapNode ? getComputedStyle(mindmapNode) : null;
                // 节点按内容撑开，当前编辑器宽度不能作为放大图片的上限。
                const imageMaxWidth = Math.max(17, mindmapNode && Number.isFinite(parseFloat(mindmapStyle.maxWidth)) ?
                    parseFloat(mindmapStyle.maxWidth) - parseFloat(mindmapStyle.paddingRight) - parseFloat(mindmapStyle.borderRightWidth) -
                    (imageRect.left - mindmapNode.getBoundingClientRect().left) / imageScale :
                    (mostRight - imageRect.left - (imageMultiple === 2 ? imageRect.width / 2 : 0)) * imageMultiple / imageScale);
                const mermaidInsets = mermaidStyle?.boxSizing === "content-box" ?
                    parseFloat(mermaidStyle.paddingLeft) + parseFloat(mermaidStyle.paddingRight) +
                    parseFloat(mermaidStyle.borderLeftWidth) + parseFloat(mermaidStyle.borderRightWidth) : 0;
                const mermaidScale = isMermaid ? imageRect.width / (dragWidth + mermaidInsets) || 1 : 1;
                const mermaidParentStyle = isMermaid ? getComputedStyle(nodeElement.parentElement) : null;
                const mermaidMaxWidth = isMermaid ? Math.max(17, nodeElement.parentElement.clientWidth -
                    parseFloat(mermaidParentStyle.paddingLeft) - parseFloat(mermaidParentStyle.paddingRight) -
                    mermaidInsets) : 0;
                if (dragElement.tagName === "IMG") {
                    imgElement.classList.add("img--drag");
                    img3115(imgElement);
                }
                const resizeEvents = new AbortController();
                const resizeMove = (moveEvent: MouseEvent) => {
                    if (isMermaid) {
                        nodeElement.style.width = getImageResizeWidth(dragWidth, dragHeight,
                            (moveEvent.clientX - x) / mermaidScale, 0, "width", isCenter ? 2 : 1, mermaidMaxWidth) + "px";
                        nodeElement.style.flex = "none";
                        return;
                    }
                    if (dragElement.tagName === "IMG") {
                        const image = dragElement as HTMLImageElement;
                        const height = image.naturalWidth && image.naturalHeight ?
                            dragWidth * image.naturalHeight / image.naturalWidth : dragHeight;
                        const width = getImageResizeWidth(dragWidth, height,
                            (moveEvent.clientX - x) / imageScale, (moveEvent.clientY - y) / imageScale,
                            resizeAxis, imageMultiple, imageMaxWidth);
                        dragElement.style.width = "";
                        dragElement.style.height = "";
                        dragElement.removeAttribute("width");
                        dragElement.removeAttribute("height");
                        dragElement.parentElement.style.removeProperty("max-width");
                        dragElement.parentElement.style.width = width + "px";
                        return;
                    }
                    if (isVideo) {
                        const video = dragElement as HTMLVideoElement;
                        const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight :
                            dragWidth > 0 && dragHeight > 0 ? dragWidth / dragHeight : 1;
                        const maxHeight = parseFloat(getComputedStyle(video).maxHeight);
                        const blockStyle = getComputedStyle(nodeElement);
                        const multiple = isCenter ? 2 : 1;
                        const maxWidth = Math.min(nodeElement.clientWidth - parseFloat(blockStyle.paddingLeft) -
                            parseFloat(blockStyle.paddingRight),
                            Number.isFinite(maxHeight) ? maxHeight * ratio : Infinity);
                        const width = getImageResizeWidth(dragWidth, dragWidth / ratio,
                            (moveEvent.clientX - x) / imageScale, (moveEvent.clientY - y) / imageScale,
                            resizeAxis, multiple, maxWidth);
                        video.removeAttribute("width");
                        video.removeAttribute("height");
                        video.style.width = width + "px";
                        video.style.height = "auto";
                        video.style.aspectRatio = `auto ${ratio}`;
                        return;
                    }
                    if (resizeAxis !== "height" && moveEvent.clientX > x - dragWidth + 8 && moveEvent.clientX < mostRight) {
                        const multiple = isCenter ? 2 : 1;
                        if (dragElement.tagName === "IFRAME") {
                            // 只清理当前轴的历史尺寸，另一轴继续沿用原数据。
                            dragElement.style.width = "";
                            dragElement.removeAttribute("width");
                            nodeElement.style.width = Math.max(17, dragWidth + (moveEvent.clientX - x) * multiple) + "px";
                        } else {
                            dragElement.style.width = Math.max(17, dragWidth + (moveEvent.clientX - x) * multiple) + "px";
                        }
                    }
                    if (resizeAxis !== "width") {
                        if (moveEvent.clientY > y - dragHeight + 8 && moveEvent.clientY < mostBottom) {
                            if (dragElement.tagName === "IFRAME") {
                                dragElement.style.height = "";
                                dragElement.removeAttribute("height");
                                nodeElement.style.height = (dragHeight + (moveEvent.clientY - y)) + "px";
                            } else {
                                dragElement.style.height = (dragHeight + (moveEvent.clientY - y)) + "px";
                            }
                        }
                    }
                };

                // 脑图编辑器会隔离冒泡事件；捕获阶段继续缩放，保留触摸桥接直接调用的接口。
                documentSelf.addEventListener("mousemove", resizeMove, {capture: true, signal: resizeEvents.signal});
                documentSelf.onmousemove = (moveEvent: MouseEvent) => {
                    if (moveEvent.eventPhase === Event.NONE) {
                        resizeMove(moveEvent);
                    }
                };
                documentSelf.onmouseup = () => {
                    resizeEvents.abort();
                    documentSelf.onmousemove = null;
                    documentSelf.onmouseup = null;
                    documentSelf.ondragstart = null;
                    documentSelf.onselectstart = null;
                    documentSelf.onselect = null;
                    nodeElement.classList.remove("iframe--drag");
                    target.classList.remove("touch-resize-active");
                    imgElement.classList.remove("img--drag");
                    if (target.classList.contains("protyle-action__drag") && nodeElement) {
                        focusBlock(nodeElement);
                        updateTransaction(protyle, nodeElement, html);
                    }
                };
                documentSelf.addEventListener("mouseup", documentSelf.onmouseup, {capture: true, signal: resizeEvents.signal});
                return;
            }
            // table cell select
            let tableBlockElement: HTMLElement | false;
            const targetCellElement = !customElement &&
                (hasClosestByTag(target, "TH") || hasClosestByTag(target, "TD"));
            if (targetCellElement) {
                target = targetCellElement;
            }
            if (!customElement &&
                (target.tagName === "TH" || target.tagName === "TD" || target.firstElementChild?.tagName === "TABLE" ||
                    target.classList.contains("table__resize") || target.classList.contains("table__select"))) {
                tableBlockElement = nodeElement;
                if (tableBlockElement) {
                    tableBlockElement.querySelector(".table__select").removeAttribute("style");
                    window.siyuan.menus.menu.remove();
                    hideElements(["toolbar"], protyle);
                    if (target.classList.contains("table__select")) {
                        target = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement;
                        const cellElement = hasClosestByTag(target, "TH") || hasClosestByTag(target, "TD");
                        if (cellElement) {
                            target = cellElement;
                        }
                        nodeElement = hasClosestBlock(target) as HTMLElement;
                    }
                    event.stopPropagation();
                }
                // 后续拖拽操作写在多选节点中
            }
            // table col resize
            if (!customElement && !protyle.disabled && target.classList.contains("table__resize")) {
                if (!nodeElement) {
                    return;
                }
                const colIndex = parseInt(target.getAttribute("data-col-index"));
                const table = nodeElement.querySelector("table");
                const cell = table.querySelector<HTMLElement>(".table__cell-editor")?.closest<HTMLTableCellElement>("td, th") ||
                    table.querySelector<HTMLTableCellElement>("td, th");
                this.tableControl?.startColumnResize(event, cell, colIndex);
                return;
            }

            // 编辑器底部反链仅用于浏览和编辑，不参与块、数据库或表格框选
            if (isBottomBacklink && (startsFromPadding || tableBlockElement)) {
                return;
            }

            // 内容区域使用浏览器原生选区，跨块选择时保留各行内元素自身的选中样式。
            if (!startsFromPadding && !tableBlockElement) {
                // 捕获节点编辑器外的松手事件，避免脑图等容器阻止冒泡后遗漏选区工具栏。
                documentSelf.addEventListener("mouseup", (mouseUpEvent) => {
                    if (this.element.contains(mouseUpEvent.target as Node)) {
                        return;
                    }
                    setTimeout(() => {
                        if (getSelection().rangeCount > 0) {
                            const range = getSelection().getRangeAt(0);
                            if (stripSemanticMarkersFromRangeText(range).replaceAll(Constants.ZWSP, "") !== "") {
                                protyle.toolbar.render(protyle, range, {
                                    x: mouseUpEvent.clientX,
                                    y: mouseUpEvent.clientY,
                                    detail: mouseUpEvent.detail,
                                });
                                countSelectWord(range, protyle);
                            }
                        }
                    });
                }, {capture: true, once: true});
                return;
            }
            if (startsFromPadding) {
                protyle.wysiwyg.element.classList.add("protyle-wysiwyg--hiderange");
            }

            // 多选节点
            const lastBlockRect = protyle.wysiwyg.element.lastElementChild.getBoundingClientRect();
            // 起点落在 padding 时，需用内容区内的坐标定位起始块
            if (startsFromPadding) {
                const startX = event.clientX > mostRight ? mostRight - 10 :
                    (event.clientX < mostLeft ? mostLeft + 10 : event.clientX);
                // wysiwyg padding 较大（如打字机模式）时，需沿 y 轴循环探测直到命中块
                nodeElement = hasClosestBlock(document.elementFromPoint(startX, event.clientY)) as HTMLElement;
                if (!nodeElement) {
                    let probeY = event.clientY;
                    const probeStep = event.clientY > lastBlockRect.bottom ? -8 : 8;
                    const probeLimit = probeStep > 0 ? lastBlockRect.bottom : wysiwygRect.top;
                    while (!nodeElement && (probeStep > 0 ? probeY < probeLimit : probeY > probeLimit)) {
                        probeY += probeStep;
                        const probeElement = document.elementFromPoint(startX, probeY);
                        if (probeElement && !probeElement.classList.contains("protyle-wysiwyg")) {
                            nodeElement = hasClosestBlock(probeElement) as HTMLElement;
                        }
                    }
                }
            }
            if (!nodeElement) {
                const breadElement = hasClosestByClassName(target, "protyle-breadcrumb__item");
                if (breadElement) {
                    nodeElement = breadElement.nextElementSibling as HTMLElement;
                }
            }
            const mostTop = protyleRect.top + (protyle.options.render.breadcrumb ? protyle.breadcrumb.element.parentElement.clientHeight : 0);
            const selectStartScrollTop = protyle.contentElement.scrollTop;
            let avDragSelectElement = !isToggleBlockDrag && startsFromPadding && nodeElement && !isInEmbedBlock(nodeElement) &&
            isAVDragSelectSupported(nodeElement) ? nodeElement : undefined;
            let avDragSelectRange: { top: number, bottom: number } | undefined;
            if (avDragSelectElement) {
                const rect = avDragSelectElement.getBoundingClientRect();
                avDragSelectRange = {
                    top: rect.top + selectStartScrollTop,
                    bottom: rect.bottom + selectStartScrollTop,
                };
                const selectStartY = y + selectStartScrollTop;
                if (selectStartY < avDragSelectRange.top || selectStartY > avDragSelectRange.bottom) {
                    avDragSelectElement = undefined;
                    avDragSelectRange = undefined;
                }
            }
            let moveCellElement: HTMLElement;
            let tableSelectionGrid: ReturnType<typeof buildTableGrid>;
            let tableSelectionMerged = false;
            let hasLeftTableBlock = false;
            let avDragSelectMode: "items" | "blocks" | undefined;
            let avDragSelectFrame: number | undefined;
            let pendingAVDragSelectRect: DOMRect | undefined;
            let hasInitializedAVDragSelect = false;
            // 仅同步发生变化的块，避免划选过程中重复触发选中样式
            const syncDragSelectBlocks = (elements: Element[]) => {
                let nextElements = new Set(elements.filter(item =>
                    !hasClosestByClassName(item, "protyle-wysiwyg__embed")));
                if (isToggleBlockDrag) {
                    const rawRangeElements = Array.from(nextElements);
                    const rangeElements = rawRangeElements.filter(item =>
                        !rawRangeElements.some(otherItem => otherItem !== item && otherItem.contains(item)));
                    nextElements = new Set(baseDragSelectElements);
                    rangeElements.forEach(item => {
                        if (baseDragSelectElements.has(item)) {
                            nextElements.delete(item);
                            return;
                        }
                        nextElements.forEach(selectedItem => {
                            if (selectedItem.contains(item) || item.contains(selectedItem)) {
                                nextElements.delete(selectedItem);
                            }
                        });
                        nextElements.add(item);
                    });
                }
                protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select").forEach(item => {
                    if (nextElements.delete(item)) {
                        return;
                    }
                    item.classList.remove("protyle-wysiwyg--select");
                    item.removeAttribute("select-start");
                    item.removeAttribute("select-end");
                });
                nextElements.forEach(item => item.classList.add("protyle-wysiwyg--select"));
            };
            const clearDragSelectBlocks = () => syncDragSelectBlocks([]);
            let hasInitializedToggleBlockDrag = false;
            const initializeToggleBlockDrag = () => {
                if (!isToggleBlockDrag || hasInitializedToggleBlockDrag) {
                    return;
                }
                clearSelect(["img", "av"], protyle.wysiwyg.element);
                hasInitializedToggleBlockDrag = true;
            };
            const initializeAVDragSelect = () => {
                if (!avDragSelectElement || hasInitializedAVDragSelect) {
                    return;
                }
                clearDragSelectBlocks();
                hasInitializedAVDragSelect = true;
            };
            const cancelAVDragSelect = () => {
                if (avDragSelectFrame !== undefined) {
                    cancelAnimationFrame(avDragSelectFrame);
                    avDragSelectFrame = undefined;
                }
                pendingAVDragSelectRect = undefined;
            };
            const flushAVDragSelect = () => {
                if (avDragSelectFrame !== undefined) {
                    cancelAnimationFrame(avDragSelectFrame);
                    avDragSelectFrame = undefined;
                }
                if (pendingAVDragSelectRect && avDragSelectElement && avDragSelectMode === "items") {
                    applyAVDragSelection(avDragSelectElement, pendingAVDragSelectRect);
                }
                pendingAVDragSelectRect = undefined;
            };
            const scheduleAVDragSelect = (selectRect: DOMRect) => {
                pendingAVDragSelectRect = selectRect;
                if (avDragSelectFrame !== undefined) {
                    return;
                }
                avDragSelectFrame = requestAnimationFrame(() => {
                    avDragSelectFrame = undefined;
                    if (pendingAVDragSelectRect && avDragSelectElement && avDragSelectMode === "items") {
                        applyAVDragSelection(avDragSelectElement, pendingAVDragSelectRect);
                    }
                    pendingAVDragSelectRect = undefined;
                });
            };
            this.element.classList.add("fn__pointer-none");
            // 单元格点击保留表格块标，进入跨单元格拖选后再隐藏。
            if (!targetCellElement || startsFromPadding) {
                hideElements(["gutter"], protyle);
            }
            // 容器类元素判断（划选时 elementFromPoint 命中它们的边缘/空白需继续探测子块）
            const isContainer = (el: Element) => el.classList.contains("protyle-wysiwyg") || el.classList.contains("list") ||
                el.classList.contains("li") || el.classList.contains("sb") || el.classList.contains("callout") ||
                el.classList.contains("callout-content") || el.classList.contains("bq");
            const getDragSelectBlock = (element: Element) => getBlockDragSelectBlock(element,
                protyle.wysiwyg.element, (item) => hasClosestBlock(item), isContainerBlock,
                (item) => item.getAttribute("data-type") === "NodeListItem");
            const getFirstDragSelectBlock = () => {
                const firstTopBlock = Array.from(protyle.wysiwyg.element.children).find(item =>
                    item.getAttribute("data-type")?.startsWith("Node"));
                return firstTopBlock ? getDragSelectBlock(getFirstBlock(firstTopBlock)) : false;
            };
            let lastMoveEvent: MouseEvent;
            const selectScrollEvent = () => lastMoveEvent && moveDragSelect(lastMoveEvent);
            if (startsFromPadding) {
                protyle.contentElement.addEventListener("scroll", selectScrollEvent);
            }
            const moveDragSelect = (moveEvent: MouseEvent) => {
                lastMoveEvent = moveEvent;
                let moveTarget: boolean | HTMLElement = moveEvent.target as HTMLElement;
                // table cell select
                if (tableBlockElement &&
                    !hasClosestByClassName(tableBlockElement, "protyle-wysiwyg__embed")) {
                    this.tableControl?.setHidden(true);
                    const tableControlElement = hasClosestByClassName(moveTarget, "protyle-table-control");
                    if (tableControlElement) {
                        moveTarget = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY) as HTMLElement;
                    }
                    if (tableBlockElement.contains(moveTarget)) {
                        if (hasLeftTableBlock) {
                            clearDragSelectBlocks();
                            protyle.selectElement.classList.add("fn__none");
                            protyle.selectElement.removeAttribute("style");
                            hasLeftTableBlock = false;
                        }
                        if (moveTarget.classList.contains("table__select")) {
                            moveTarget.classList.add("fn__none");
                            const pointElement = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
                            moveTarget.classList.remove("fn__none");
                            moveTarget = hasClosestByTag(pointElement, "TH") || hasClosestByTag(pointElement, "TD");
                        }
                        if (moveTarget && moveTarget === target) {
                            tableBlockElement.querySelector(".table__select").removeAttribute("style");
                            protyle.wysiwyg.element.classList.remove("protyle-wysiwyg--hiderange");
                            moveCellElement = moveTarget;
                            return false;
                        }
                        if (moveTarget && (moveTarget.tagName === "TH" || moveTarget.tagName === "TD") &&
                            (!moveCellElement || moveCellElement !== moveTarget)) {
                            hideElements(["gutter"], protyle);
                            // @ts-ignore
                            tableBlockElement.firstElementChild.style.webkitUserModify = "read-only";
                            const tableElement = tableBlockElement.querySelector("table");
                            const tableRect = tableElement.getBoundingClientRect();
                            const rowRects = Array.from(tableElement.children)
                                .filter(section => ["THEAD", "TBODY", "TFOOT"].includes(section.tagName))
                                .map(section => section.getBoundingClientRect()).filter(rect => rect.height > 0);
                            const gridRect = {
                                left: Math.min(...rowRects.map(rect => rect.left)) - tableRect.left,
                                top: Math.min(...rowRects.map(rect => rect.top)) - tableRect.top,
                                right: Math.max(...rowRects.map(rect => rect.right)) - tableRect.left,
                                bottom: Math.max(...rowRects.map(rect => rect.bottom)) - tableRect.top,
                            };
                            const getCellRect = (cell: HTMLElement) => {
                                const rect = cell.getBoundingClientRect();
                                return {
                                    left: rect.left - tableRect.left,
                                    top: rect.top - tableRect.top,
                                    right: rect.right - tableRect.left,
                                    bottom: rect.bottom - tableRect.top,
                                };
                            };
                            let selectionRects: ReturnType<typeof getCellRect>[] = [];
                            let logicalSelection = false;
                            if (tableElement.hasAttribute(TABLE_VIRTUAL_ID) && (target.tagName === "TH" || target.tagName === "TD")) {
                                selectionRects = [getCellRect(target), getCellRect(moveTarget)];
                                logicalSelection = true;
                            } else if (target.tagName === "TH" || target.tagName === "TD") {
                                if (!tableSelectionGrid) {
                                    tableSelectionGrid = buildTableGrid(tableElement);
                                    tableSelectionMerged = tableSelectionGrid.cellInfos.some(info =>
                                        info.rowspan > 1 || info.colspan > 1);
                                }
                                const grid = tableSelectionGrid;
                                const targetInfo = grid.cellInfos.find(item => item.cell === target);
                                const moveTargetInfo = grid.cellInfos.find(item => item.cell === moveTarget);
                                const selectedInfos = getTableCellsInRectangle(grid.cellInfos, targetInfo, moveTargetInfo);
                                if (selectedInfos.length > 0) {
                                    // 无合并单元格时矩形由首尾确定，不逐个测量选中的单元格。
                                    selectionRects = tableSelectionMerged ? selectedInfos.map(item => getCellRect(item.cell)) :
                                        [getCellRect(target), getCellRect(moveTarget)];
                                    logicalSelection = true;
                                }
                            }
                            if (!logicalSelection) {
                                const targetRect = getCellRect(target);
                                const moveTargetRect = getCellRect(moveTarget);
                                let left = Math.min(targetRect.left, moveTargetRect.left);
                                let top = Math.min(targetRect.top, moveTargetRect.top);
                                let right = Math.max(targetRect.right, moveTargetRect.right);
                                let bottom = Math.max(targetRect.bottom, moveTargetRect.bottom);
                                if (targetRect.left === moveTargetRect.left) {
                                    right = left + Math.max(targetRect.right - targetRect.left,
                                        moveTargetRect.right - moveTargetRect.left);
                                }
                                if (targetRect.top === moveTargetRect.top) {
                                    bottom = top + Math.max(targetRect.bottom - targetRect.top,
                                        moveTargetRect.bottom - moveTargetRect.top);
                                }
                                // https://github.com/siyuan-note/insider/issues/1015
                                Array.from(tableBlockElement.querySelectorAll("th, td")).find((item: HTMLElement) => {
                                    const itemRect = getCellRect(item);
                                    const updateRight = itemRect.left < right && itemRect.right > right;
                                    const updateLeft = itemRect.left < left && itemRect.right > left;
                                    if (itemRect.top < top && itemRect.bottom > top) {
                                        if ((itemRect.left + 6 > left && itemRect.right - 6 < right) || updateRight || updateLeft) {
                                            top = itemRect.top;
                                        }
                                        if (updateRight) {
                                            right = itemRect.right;
                                        }
                                        if (updateLeft) {
                                            left = itemRect.left;
                                        }
                                    } else if (itemRect.top < bottom && itemRect.bottom > bottom) {
                                        if ((itemRect.left + 6 > left && itemRect.right - 6 < right) || updateRight || updateLeft) {
                                            bottom = itemRect.bottom;
                                        }
                                        if (updateRight) {
                                            right = itemRect.right;
                                        }
                                        if (updateLeft) {
                                            left = itemRect.left;
                                        }
                                    } else if (updateLeft && itemRect.top + 6 > top && itemRect.bottom - 6 < bottom) {
                                        left = itemRect.left;
                                    } else if (updateRight && itemRect.top + 6 > top && itemRect.bottom - 6 < bottom) {
                                        right = itemRect.right;
                                    }
                                });
                                selectionRects = [{left, top, right, bottom}];
                            }
                            const left = Math.min(...selectionRects.map(rect => rect.left));
                            const top = Math.min(...selectionRects.map(rect => rect.top));
                            const right = Math.max(...selectionRects.map(rect => rect.right));
                            const bottom = Math.max(...selectionRects.map(rect => rect.bottom));
                            protyle.wysiwyg.element.classList.add("protyle-wysiwyg--hiderange");
                            const scrollElement = tableBlockElement.firstElementChild as HTMLElement;
                            const tableSelectElement = tableBlockElement.querySelector(".table__select") as HTMLElement;
                            const actionRect = tableSelectElement.parentElement.getBoundingClientRect();
                            const scrollRect = scrollElement.getBoundingClientRect();
                            const selectionRect = {
                                left: tableRect.left + left,
                                top: tableRect.top + top,
                                right: tableRect.left + right,
                                bottom: tableRect.top + bottom,
                            };
                            const visibleRect = {
                                left: Math.max(selectionRect.left, tableRect.left, scrollRect.left, contentRect.left),
                                top: Math.max(selectionRect.top, tableRect.top, scrollRect.top, contentRect.top),
                                right: Math.min(selectionRect.right, tableRect.right, scrollRect.right, contentRect.right),
                                bottom: Math.min(selectionRect.bottom, tableRect.bottom, scrollRect.bottom, contentRect.bottom),
                            };
                            const radius = "var(--b3-border-radius-s)";
                            const touches = (edge: number, gridEdge: number) => Math.abs(edge - gridEdge) < 1;
                            const touchesTop = touches(top, gridRect.top) && touches(visibleRect.top, selectionRect.top);
                            const touchesRight = touches(right, gridRect.right) && touches(visibleRect.right, selectionRect.right);
                            const touchesBottom = touches(bottom, gridRect.bottom) && touches(visibleRect.bottom, selectionRect.bottom);
                            const touchesLeft = touches(left, gridRect.left) && touches(visibleRect.left, selectionRect.left);
                            const borderRadius = [
                                touchesTop && touchesLeft ? radius : 0,
                                touchesTop && touchesRight ? radius : 0,
                                touchesBottom && touchesRight ? radius : 0,
                                touchesBottom && touchesLeft ? radius : 0,
                            ].join(" ");
                            tableSelectElement.setAttribute("style", `left:${visibleRect.left - actionRect.left}px;top:${visibleRect.top - actionRect.top}px;height:${Math.max(0, visibleRect.bottom - visibleRect.top)}px;width:${Math.max(0, visibleRect.right - visibleRect.left)}px;border-radius:${borderRadius};`);
                            moveCellElement = moveTarget;
                        }
                        return;
                    } else {
                        hasLeftTableBlock = true;
                        tableBlockElement.querySelector(".table__select").removeAttribute("style");
                        moveCellElement = undefined;
                    }
                }
                const scrollTop = protyle.contentElement.scrollTop;
                const startY = y + selectStartScrollTop;
                const wysiwygMoveRect = protyle.wysiwyg.element.getBoundingClientRect();
                const moveY = clampBlockDragSelectY(moveEvent.clientY, mostTop, mostBottom,
                    wysiwygMoveRect.top, wysiwygMoveRect.bottom) + scrollTop;
                const isAVItemMode = avDragSelectRange &&
                    Math.min(startY, moveY) >= avDragSelectRange.top &&
                    Math.max(startY, moveY) <= avDragSelectRange.bottom;
                // 在包含 img， video， audio 的元素上划选后无法上下滚动 https://ld246.com/article/1681778773806
                // 在包含 img， video， audio 的元素上拖拽无法划选 https://github.com/siyuan-note/siyuan/issues/11763
                if (startsFromPadding) {
                    if (!isAVItemMode) {
                        dragOverScroll(moveEvent, contentRect, protyle.contentElement);
                    } else if (avDragSelectMode === "blocks") {
                        stopScrollAnimation();
                    }
                } else if ((moveEvent.target as HTMLElement).closest("img, video, audio, .img") &&
                    (moveEvent.clientY < contentRect.top + Constants.SIZE_SCROLL_TB ||
                        moveEvent.clientY > contentRect.bottom - Constants.SIZE_SCROLL_TB)) {
                    protyle.contentElement.scroll({
                        top: protyle.contentElement.scrollTop + (moveEvent.clientY < contentRect.top + Constants.SIZE_SCROLL_TB ? -Constants.SIZE_SCROLL_STEP : Constants.SIZE_SCROLL_STEP),
                        behavior: "smooth"
                    });
                }
                if (!nodeElement) {
                    return;
                }
                // 向左选择，遇到 gutter 就不会弹出 toolbar
                hideElements(["gutter"], protyle);
                const selectLeft = Math.max(Math.min(event.clientX, moveEvent.clientX), wysiwygRect.left);
                const selectRight = Math.min(Math.max(event.clientX, moveEvent.clientX), wysiwygRect.right);
                const selectTop = Math.min(startY, moveY) - scrollTop;
                const selectHeight = Math.abs(moveY - startY);
                if (selectHeight < 4) {
                    cancelAVDragSelect();
                    if (avDragSelectElement) {
                        clearAVDragSelection(avDragSelectElement);
                    }
                    avDragSelectMode = undefined;
                    clearDragSelectBlocks();
                    protyle.selectElement.classList.add("fn__none");
                    protyle.selectElement.removeAttribute("style");
                    return;
                }
                initializeToggleBlockDrag();
                initializeAVDragSelect();
                protyle.selectElement.classList.remove("fn__none");
                protyle.selectElement.setAttribute("style", `top:${selectTop - protyleRect.top}px;height:${selectHeight}px;left:${selectLeft - protyleRect.left}px;width:${selectRight - selectLeft}px;`);
                const selectRect = protyle.selectElement.getBoundingClientRect();
                if (isAVItemMode && avDragSelectElement) {
                    clearDragSelectBlocks();
                    avDragSelectMode = "items";
                    scheduleAVDragSelect(selectRect);
                    return;
                }
                cancelAVDragSelect();
                if (avDragSelectElement && avDragSelectMode === "items") {
                    clearAVDragSelection(avDragSelectElement);
                }
                avDragSelectMode = "blocks";
                // 从侧边开始划选时，使用矩形靠近内容的一侧动态命中块，使选区进入子块区域后可从父块切换为子块
                const detectX = getBlockDragSelectProbeX(event.clientX, selectRect, mostLeft, mostRight);
                let firstElement: Element | false;
                const isDown = moveY > startY;
                if (startsFromPadding) {
                    firstElement = resolveBlockDragSelectStart({
                        x: detectX,
                        top: selectRect.top,
                        bottom: selectRect.bottom,
                        elementFromPoint: (pointX, pointY) => document.elementFromPoint(pointX, pointY),
                        getBlock: getDragSelectBlock,
                        isContainerSurface: isContainer,
                        fallbackBlock: isDown ? nodeElement : getFirstDragSelectBlock(),
                    });
                } else if (isDown) {
                    firstElement = nodeElement;
                } else {
                    firstElement = document.elementFromPoint(detectX, selectRect.top);
                }
                if (!firstElement) {
                    clearDragSelectBlocks();
                    return;
                }
                // 向上划选且落点在 padding/缝隙时，elementFromPoint 易命中 wysiwyg 容器或容器类元素，
                // 需沿 y 轴循环向下探测以定位到实际块，避免回退到文档首块导致误选上部所有块
                if (!startsFromPadding && !isDown && isContainer(firstElement)) {
                    let probeY = selectRect.top;
                    while (probeY < selectRect.bottom) {
                        probeY += 8;
                        const probeElement = document.elementFromPoint(detectX, probeY);
                        // 命中非容器元素或容器块（list/sb 等 hasClosestBlock 可识别）即采用
                        if (probeElement && (!isContainer(probeElement) || hasClosestBlock(probeElement))) {
                            firstElement = probeElement;
                            break;
                        }
                    }
                }
                if (!firstElement) {
                    clearDragSelectBlocks();
                    return;
                }
                let firstBlockElement = hasClosestBlock(firstElement);
                if (!firstBlockElement && firstElement.classList.contains("protyle-breadcrumb__bar")) {
                    firstBlockElement = firstElement.nextElementSibling as HTMLElement;
                }
                if (!isDown && !firstBlockElement &&
                    // https://github.com/siyuan-note/siyuan/issues/7580
                    moveEvent.clientY < lastBlockRect.bottom) {
                    firstBlockElement = protyle.wysiwyg.element.firstElementChild as HTMLElement;
                    if (firstBlockElement.classList.contains("protyle-breadcrumb__bar")) {
                        firstBlockElement = firstBlockElement.nextElementSibling as HTMLElement;
                    }
                }
                let selectElements: Element[] = [];
                let currentElement: Element | false = firstBlockElement;
                const isContainerBoundaryReached = (element: Element) => {
                    if (!["li", "sb", "callout", "bq"].some(className => element.classList.contains(className))) {
                        return false;
                    }
                    const contentElement = element.classList.contains("callout") ?
                        element.querySelector(":scope > .callout-content") : element;
                    const childElements = contentElement ? Array.from(contentElement.children).filter(item =>
                        item.hasAttribute("data-node-id")) : [];
                    const firstChildElement = childElements[0];
                    const lastChildElement = childElements[childElements.length - 1];
                    if (!firstChildElement || !lastChildElement) {
                        return false;
                    }
                    const containerRect = element.getBoundingClientRect();
                    return isBlockDragSelectTopReached(selectRect.top, containerRect.top,
                        firstChildElement.getBoundingClientRect().top) ||
                        isBlockDragSelectBottomReached(selectRect.bottom, containerRect.bottom,
                            lastChildElement.getBoundingClientRect().bottom);
                };

                if (currentElement) {
                    // 从下往上划选遇到嵌入块时，选中整个嵌入块
                    const embedElement = isInEmbedBlock(currentElement);
                    if (embedElement) {
                        currentElement = embedElement;
                    }
                }

                let hasJump = false;
                while (currentElement) {
                    if (currentElement.classList.contains("protyle-attr")) {
                        currentElement = hasClosestBlock(currentElement.parentElement);
                        hasJump = true;
                        continue;
                    }
                    const currentRect = currentElement.getBoundingClientRect();
                    const currentInRange = currentRect.height > 0 && currentRect.top < selectRect.bottom &&
                        currentRect.bottom > selectRect.top && currentRect.left < selectRect.right &&
                        currentRect.right > selectRect.left;
                    if (!currentInRange) {
                        if (currentElement.parentElement.classList.contains("sb")) {
                            // 跳出超级块横向排版中的未选中元素
                            currentElement = hasClosestBlock(currentElement.parentElement);
                            hasJump = true;
                            continue;
                        }
                        if (currentRect.height === 0 && currentRect.width === 0 &&
                            currentElement.parentElement.getAttribute("fold") === "1") {
                            currentElement = currentElement.parentElement;
                            selectElements = [];
                            continue;
                        }
                        break;
                    }
                    if (hasJump) {
                        if (isContainerBoundaryReached(currentElement)) {
                            selectElements = [currentElement];
                        }
                        const nextElement = currentElement.nextElementSibling;
                        if (!nextElement || nextElement.classList.contains("protyle-attr")) {
                            currentElement = hasClosestBlock(currentElement.parentElement);
                            continue;
                        }
                        const nextRect = nextElement.getBoundingClientRect();
                        const nextInRange = nextRect.top < selectRect.bottom && nextRect.bottom > selectRect.top &&
                            nextRect.left < selectRect.right && nextRect.right > selectRect.left;
                        if (nextInRange) {
                            selectElements = [currentElement];
                            currentElement = nextElement;
                            hasJump = false;
                            continue;
                        }
                        if (currentElement.parentElement.classList.contains("sb")) {
                            currentElement = hasClosestBlock(currentElement.parentElement);
                            continue;
                        }
                        break;
                    }
                    if (!currentElement.classList.contains("protyle-breadcrumb__bar") &&
                        !currentElement.classList.contains("protyle-breadcrumb__item") &&
                        !currentElement.classList.contains("sb__resize")) {
                        selectElements.push(currentElement);
                    }
                    if (!currentElement.nextElementSibling && currentElement.parentElement.classList.contains("callout-content")) {
                        currentElement = currentElement.parentElement.nextElementSibling;
                    } else {
                        currentElement = currentElement.nextElementSibling;
                    }
                }
                syncDragSelectBlocks(selectElements);
            };

            let dragSelectFinished = false;
            const finishDragSelect = (mouseUpEvent: MouseEvent) => {
                if (dragSelectFinished) {
                    return;
                }
                dragSelectFinished = true;
                documentSelf.removeEventListener("mousemove", moveDragSelect, true);
                documentSelf.removeEventListener("mouseup", finishDragSelect, true);
                if (documentSelf.onmouseup === finishDragSelect) {
                    documentSelf.onmouseup = null;
                }
                protyle.contentElement.removeEventListener("scroll", selectScrollEvent);
                flushAVDragSelect();
                if (startsFromPadding) {
                    stopScrollAnimation();
                }
                documentSelf.onmousemove = null;
                documentSelf.ondragstart = null;
                documentSelf.onselectstart = null;
                documentSelf.onselect = null;
                // 多选表格单元格后，选择菜单中的居左，然后 shift+左 选中的文字无法显示选中背景，因此需移除
                // 多选块后 shift+左 选中的文字无法显示选中背景，因此需移除
                protyle.wysiwyg.element.classList.remove("protyle-wysiwyg--hiderange");
                this.element.classList.remove("fn__pointer-none");
                this.tableControl?.setHidden(false);
                if (startsFromPadding) {
                    if (avDragSelectMode !== undefined) {
                        getSelection().removeAllRanges();
                    } else if (isToggleBlockDrag && rangeBeforePaddingMouseDown &&
                        this.element.contains(rangeBeforePaddingMouseDown.startContainer) &&
                        this.element.contains(rangeBeforePaddingMouseDown.endContainer)) {
                        focusByRange(rangeBeforePaddingMouseDown);
                    } else if (mouseUpEvent.clientY > lastBlockRect.bottom) {
                        // 文档末尾空白由 contentElement 的 click 事件插入或聚焦末尾块
                        getSelection().removeAllRanges();
                    } else if (nodeElement) {
                        const blockPoint = getShiftClickBlockByPoint(this.element, nodeElement,
                            mouseUpEvent.clientX, mouseUpEvent.clientY);
                        if (blockPoint) {
                            // 多行文本块左右空白点击需保留纵坐标 https://github.com/siyuan-note/siyuan/issues/18789
                            if (!focusTextBlockEdgeByPoint(blockPoint.blockElement, mouseUpEvent.clientX,
                                mouseUpEvent.clientY, mostLeft, mostRight)) {
                                focusBlock(blockPoint.blockElement, undefined, blockPoint.toStart);
                            }
                        } else {
                            focusBlock(nodeElement, undefined, mouseUpEvent.clientX < mostLeft);
                        }
                    }
                }
                protyle.selectElement.classList.add("fn__none");
                protyle.selectElement.removeAttribute("style");
                if (tableBlockElement) {
                    // @ts-ignore
                    tableBlockElement.firstElementChild.style.webkitUserModify = "";
                    const tableSelectElement = tableBlockElement.querySelector(".table__select") as HTMLElement;
                    if (tableSelectElement.getAttribute("style")) {
                        const managedSelection = (target.tagName === "TH" || target.tagName === "TD") &&
                            moveCellElement && this.tableControl?.selectCellRange(
                                target as HTMLTableCellElement, moveCellElement as HTMLTableCellElement);
                        if (managedSelection) {
                            tableSelectElement.removeAttribute("style");
                            window.siyuan.menus.menu.remove();
                        } else {
                        if (getSelection().rangeCount > 0) {
                            getSelection().getRangeAt(0).collapse(false);
                        }
                        window.siyuan.menus.menu.remove();
                        const tableElement = tableBlockElement.querySelector("table");
                        const selectedCellElements: HTMLTableCellElement[] = [];
                        tableBlockElement.querySelectorAll("th, td").forEach((item: HTMLTableCellElement) => {
                            if (!item.classList.contains("fn__none") && isIncludeCell({
                                tableSelectElement,
                                item,
                            })) {
                                selectedCellElements.push(item);
                            }
                        });
                        const setSelectedCellStyle = (property: string, value: string) => {
                            tableSelectElement.removeAttribute("style");
                            setTableCellStyle(protyle, tableBlockElement as HTMLElement, selectedCellElements,
                                property, value);
                        };
                        let mergeCellMenuElement: HTMLElement;
                        if (!protyle.disabled) {
                            mergeCellMenuElement = new MenuItem({
                                id: "mergeCell",
                                icon: "iconTableCellsMerge",
                                label: window.siyuan.languages.mergeCell,
                                click: () => {
                                    if (tableBlockElement) {
                                        const selectCellElements: HTMLTableCellElement[] = [];
                                        const colIndexList: number[] = [];
                                        const colCount = tableBlockElement.querySelectorAll("th").length;
                                        let fnNoneMax = 0;
                                        let isTHead = false;
                                        let isTBody = false;
                                        tableBlockElement.querySelectorAll("th, td").forEach((item: HTMLTableCellElement, index: number) => {
                                            if (item.classList.contains("fn__none")) {
                                                // 合并的元素中间有 fn__none 的元素
                                                if (item.previousElementSibling && item.previousElementSibling === selectCellElements[selectCellElements.length - 1]) {
                                                    selectCellElements.push(item);
                                                    if (!isTHead && item.parentElement.parentElement.tagName === "THEAD") {
                                                        isTHead = true;
                                                    } else if (!isTBody && item.parentElement.parentElement.tagName === "TBODY") {
                                                        isTBody = true;
                                                    }
                                                } else {
                                                    if (index < fnNoneMax && colIndexList.includes((index + 1) % colCount)) {
                                                        selectCellElements.push(item);
                                                        if (!isTHead && item.parentElement.parentElement.tagName === "THEAD") {
                                                            isTHead = true;
                                                        } else if (!isTBody && item.parentElement.parentElement.tagName === "TBODY") {
                                                            isTBody = true;
                                                        }
                                                    }
                                                }
                                            } else {
                                                if (isIncludeCell({
                                                    tableSelectElement,
                                                    item,
                                                })) {
                                                    selectCellElements.push(item);
                                                    if (!isTHead && item.parentElement.parentElement.tagName === "THEAD") {
                                                        isTHead = true;
                                                    } else if (!isTBody && item.parentElement.parentElement.tagName === "TBODY") {
                                                        isTBody = true;
                                                    }
                                                    colIndexList.push((index + 1) % colCount);
                                                    // https://github.com/siyuan-note/insider/issues/1014
                                                    fnNoneMax = Math.max((item.rowSpan - 1) * colCount + index + 1, fnNoneMax);
                                                }
                                            }
                                        });
                                        tableSelectElement.removeAttribute("style");
                                        const oldHTML = tableBlockElement.outerHTML;
                                        let cellElement = selectCellElements[0];
                                        let colSpan = cellElement.colSpan;
                                        let index = 1;
                                        while (cellElement.nextElementSibling && cellElement.nextElementSibling === selectCellElements[index]) {
                                            cellElement = cellElement.nextElementSibling as HTMLTableCellElement;
                                            if (!cellElement.classList.contains("fn__none")) { // https://github.com/siyuan-note/insider/issues/1007#issuecomment-1046195608
                                                colSpan += cellElement.colSpan;
                                            }
                                            index++;
                                        }
                                        mergeTableCellContents(selectCellElements);
                                        let rowElement: Element = selectCellElements[0].parentElement;
                                        let rowSpan = selectCellElements[0].rowSpan;
                                        selectCellElements.forEach((item, index) => {
                                            if (index !== 0) {
                                                if (rowElement !== item.parentElement) {
                                                    if (!item.classList.contains("fn__none")) { // https://github.com/siyuan-note/insider/issues/1011
                                                        rowSpan += item.rowSpan;
                                                    }
                                                    rowElement = item.parentElement;
                                                    if (selectCellElements[0].parentElement.parentElement.tagName === "THEAD" && item.parentElement.parentElement.tagName !== "THEAD") {
                                                        selectCellElements[0].parentElement.parentElement.insertAdjacentElement("beforeend", item.parentElement);
                                                    }
                                                }
                                                item.classList.add("fn__none");
                                                item.innerHTML = "";
                                            }
                                        });

                                        // https://github.com/siyuan-note/insider/issues/1017
                                        if (isTHead && isTBody) {
                                            rowElement = rowElement.parentElement.nextElementSibling.firstElementChild;
                                            while (rowElement && rowElement.parentElement.tagName !== "THEAD") {
                                                let colSpanCount = 0;
                                                let noneCount = 0;
                                                Array.from(rowElement.children).forEach((item: HTMLTableCellElement) => {
                                                    colSpanCount += item.colSpan - 1;
                                                    if (item.classList.contains("fn__none")) {
                                                        noneCount++;
                                                    }
                                                });
                                                if (colSpanCount !== noneCount) {
                                                    selectCellElements[0].parentElement.parentElement.insertAdjacentElement("beforeend", rowElement);
                                                    rowElement = rowElement.parentElement.nextElementSibling.firstElementChild;
                                                } else {
                                                    break;
                                                }
                                            }
                                        }

                                        // 合并背景色不会修改，需要等计算完毕
                                        setTimeout(() => {
                                            if (tableBlockElement) {
                                                if (!selectCellElements[0].innerHTML) {
                                                    selectCellElements[0].innerHTML = "<br>";
                                                }
                                                selectCellElements[0].insertAdjacentHTML("beforeend", "<wbr>");
                                                selectCellElements[0].colSpan = colSpan;
                                                selectCellElements[0].rowSpan = rowSpan;
                                                focusByWbr(selectCellElements[0], document.createRange());
                                                this.preventInput = true;
                                                try {
                                                    document.execCommand("insertHTML", false, "");
                                                } finally {
                                                    this.preventInput = false;
                                                }
                                                updateTransaction(protyle, tableBlockElement, oldHTML);
                                            }
                                        });
                                    }
                                }
                            }).element;
                        }
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "copy",
                            icon: "iconCopy",
                            accelerator: "⌘C",
                            label: window.siyuan.languages.copy,
                            click() {
                                if (tableBlockElement) {
                                    focusByRange(getEditorRange(tableBlockElement));
                                    document.execCommand("copy");
                                }
                            }
                        }).element);
                        /// #if !MOBILE
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "copyRichText",
                            label: window.siyuan.languages.copyRichText,
                            accelerator: window.siyuan.config.keymap.editor.general.copyRichText.custom,
                            click() {
                                if (tableBlockElement) {
                                    focusByRange(getEditorRange(tableBlockElement));
                                    protyle.wysiwyg.copyRichText();
                                }
                            }
                        }).element);
                        /// #endif
                        window.siyuan.menus.menu.append(new MenuItem({
                            id: "copyPlainText",
                            label: window.siyuan.languages.copyPlainText,
                            click() {
                                if (tableBlockElement) {
                                    let textPlain = "";
                                    selectedCellElements.forEach((item, index) => {
                                        textPlain += getTableCellPlainText(item).trim() + "\t";
                                        if (!item.nextElementSibling || !selectedCellElements[index + 1] ||
                                            item.nextElementSibling !== selectedCellElements[index + 1]) {
                                            textPlain = textPlain.slice(0, -1) + "\n";
                                        }
                                    });
                                    copyPlainText(textPlain.slice(0, -1));
                                    focusBlock(tableBlockElement);
                                }
                            }
                        }).element);
                        if (!protyle.disabled) {
                            window.siyuan.menus.menu.append(new MenuItem({
                                id: "cut",
                                icon: "iconCut",
                                accelerator: "⌘X",
                                label: window.siyuan.languages.cut,
                                click() {
                                    if (tableBlockElement) {
                                        focusByRange(getEditorRange(tableBlockElement));
                                        document.execCommand("cut");
                                    }
                                }
                            }).element);
                            window.siyuan.menus.menu.append(new MenuItem({
                                id: "paste",
                                label: window.siyuan.languages.paste,
                                icon: "iconPaste",
                                accelerator: "⌘V",
                                async click(_element, event) {
                                    if (!tableBlockElement) {
                                        return;
                                    }
                                    focusByRange(getEditorRange(tableBlockElement));
                                    try {
                                        await pasteFromMenu(protyle, tableBlockElement as HTMLElement, event?.isTrusted === true);
                                    } catch (error) {
                                        console.log(error);
                                    }
                                }
                            }).element);
                            window.siyuan.menus.menu.append(new MenuItem({
                                id: "clear",
                                label: window.siyuan.languages.clear,
                                icon: "iconTrashcan",
                                accelerator: "⌦",
                                click() {
                                    clearTableCell(protyle, tableBlockElement as HTMLElement);
                                }
                            }).element);
                            window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
                            window.siyuan.menus.menu.append(new MenuItem({
                                icon: "iconFont",
                                label: window.siyuan.languages.fontStyle,
                                submenu: getTableCellTextStyleMenus(protyle, selectedCellElements, () => {
                                    tableSelectElement.removeAttribute("style");
                                }),
                            }).element);
                            window.siyuan.menus.menu.append(new MenuItem({
                                icon: "iconTheme",
                                label: window.siyuan.languages.colorPrimary,
                                submenu: getTableCellBackgroundMenus(selectedCellElements,
                                    color => setSelectedCellStyle("background-color", color)),
                            }).element);
                            window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
                            window.siyuan.menus.menu.append(new MenuItem({
                                id: "alignment",
                                icon: "iconAlignSettings",
                                label: window.siyuan.languages.alignment,
                                type: "submenu",
                                submenu: getTableCellAlignmentMenus(selectedCellElements, setSelectedCellStyle),
                            }).element);
                            const cellSelection = getTableCellSelectionIndexes(tableElement, selectedCellElements);
                            if (cellSelection.rowIndexes.length > 0 || cellSelection.columnIndexes.length > 0) {
                                window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
                            }
                            if (cellSelection.rowIndexes.length > 0) {
                                window.siyuan.menus.menu.append(new MenuItem({
                                    id: "deleteRows",
                                    icon: "iconTrashcan",
                                    label: window.siyuan.languages["delete-row"],
                                    click() {
                                        tableSelectElement.removeAttribute("style");
                                        deleteTableRows(protyle, tableBlockElement as HTMLElement,
                                            cellSelection.rowIndexes);
                                    },
                                }).element);
                            }
                            if (cellSelection.columnIndexes.length > 0) {
                                window.siyuan.menus.menu.append(new MenuItem({
                                    id: "deleteColumns",
                                    icon: "iconTrashcan",
                                    label: window.siyuan.languages["delete-column"],
                                    click() {
                                        tableSelectElement.removeAttribute("style");
                                        deleteTableColumns(protyle, tableBlockElement as HTMLElement,
                                            cellSelection.columnIndexes);
                                    },
                                }).element);
                            }
                            window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
                            window.siyuan.menus.menu.append(mergeCellMenuElement);
                        }
                        window.siyuan.menus.menu.popup({x: mouseUpEvent.clientX - 8, y: mouseUpEvent.clientY - 16});
                        }
                    }
                }

                const selectElement = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
                if (startsFromPadding && selectElement.length > 0) {
                    requestAnimationFrame(() => restoreGutterBySelection(protyle, selectElement[0]));
                }
                if (avDragSelectMode === "items" && avDragSelectElement) {
                    setAVDragItemAnchor(avDragSelectElement);
                    countBlockWord([], protyle);
                    focusBlock(avDragSelectElement);
                } else {
                    const ids: string[] = [];
                    selectElement.forEach(item => {
                        ids.push(item.getAttribute("data-node-id"));
                    });
                    countBlockWord(ids, protyle);
                    if (startsFromPadding && avDragSelectMode === "blocks" && !isMobile()) {
                        const focus = getBlockDragSelectFocus(this.element, mouseUpEvent.target as Node, selectElement,
                            mouseUpEvent.clientY < event.clientY, isToggleBlockDrag);
                        if (focus) {
                            focusBlock(focus);
                            return;
                        }
                    }
                }
                // 修正三击及跨块选区落在块边界时的 range
                if (getSelection().rangeCount > 0) {
                    const range = getSelection().getRangeAt(0);
                    if (range.toString() === "" ||
                        window.siyuan.shiftIsPressed  // https://ld246.com/article/1650096678723
                    ) {
                        if (event.detail > 2) {
                            // table 前或最后一个 cell 三击状态不对
                            let cursorElement = hasClosestBlock(range.startContainer) as Element;
                            if (cursorElement) {
                                if (cursorElement.nextElementSibling?.classList.contains("table")) {
                                    setLastNodeRange(getContenteditableElement(cursorElement), range, false);
                                } else if (cursorElement.classList.contains("table")) {
                                    const cellElements = cursorElement.querySelectorAll("th, td");
                                    cursorElement = cellElements[cellElements.length - 1];
                                    if (cursorElement.contains(range.startContainer)) {
                                        setLastNodeRange(cursorElement, range, false);
                                    }
                                }
                            }
                            return;
                        }
                    }
                    if (selectElement.length > 0) {
                        range.collapse(true);
                        // https://github.com/siyuan-note/siyuan/issues/17092 & https://github.com/siyuan-note/siyuan/issues/15296
                        const endElement = hasClosestBlock(mouseUpEvent.target as HTMLElement);
                        if (endElement && document.activeElement.classList.contains("protyle-wysiwyg")) {
                            focusBlock(endElement);
                        }
                        return;
                    }
                    const startBlockElement = hasClosestBlock(range.startContainer);
                    let endBlockElement: false | HTMLElement;
                    if (mouseUpEvent.detail > 2 && range.endContainer.nodeType !== 3 && ["DIV", "TD", "TH"].includes((range.endContainer as HTMLElement).tagName) && range.endOffset === 0) {
                        // 三击选中段落块时，rangeEnd 会在下一个块
                        if ((range.endContainer as HTMLElement).classList.contains("protyle-attr") && startBlockElement) {
                            // 三击在悬浮层中会选择到 attr https://github.com/siyuan-note/siyuan/issues/4636
                            // 需要获取可编辑元素，使用 previousElementSibling 的话会 https://github.com/siyuan-note/siyuan/issues/9714
                            setLastNodeRange(getContenteditableElement(startBlockElement), range, false);
                        } else if (["TD", "TH"].includes((range.endContainer as HTMLElement).tagName)) {
                            const cellElement = hasClosestByTag(range.startContainer, "TH") || hasClosestByTag(range.startContainer, "TD");
                            if (cellElement) {
                                setLastNodeRange(cellElement, range, false);
                            }
                        }
                    } else {
                        endBlockElement = hasClosestBlock(range.endContainer);
                    }
                    if (startBlockElement && endBlockElement && endBlockElement !== startBlockElement) {
                        if ((range.startContainer.nodeType === 1 && (range.startContainer as HTMLElement).tagName === "DIV" && (range.startContainer as HTMLElement).classList.contains("protyle-attr")) ||
                            event.clientY > mouseUpEvent.clientY) {
                            setFirstNodeRange(getContenteditableElement(endBlockElement), range);
                        } else if (range.endOffset === 0 && range.endContainer.nodeType === 1 && (range.endContainer as HTMLElement).tagName === "DIV") {
                            setLastNodeRange(getContenteditableElement(startBlockElement), range, false);
                        }
                    }
                }
            };
            // 侧边划选在捕获阶段更新，避免脑图等容器拦截移动事件后选区停止更新。
            if (startsFromPadding) {
                documentSelf.addEventListener("mousemove", moveDragSelect, true);
            } else {
                documentSelf.onmousemove = moveDragSelect;
            }
            // 底部反链包含嵌套编辑器，捕获阶段结束框选，避免内部事件阻断后选区无法清理
            documentSelf.onmouseup = finishDragSelect;
            documentSelf.addEventListener("mouseup", finishDragSelect, {capture: true, once: true});
        });
    }

    private bindEvent(protyle: IProtyle) {
        // 编辑器尺寸或内容变化时，重新计算数据库视图栏和表头、表尾位置
        protyle.observer = new ResizeObserver(() => {
            protyle.wysiwyg.element.querySelectorAll(".av").forEach((item: HTMLElement) => {
                stickyRow(item, protyle.contentElement, "all");
            });
        });

        this.element.addEventListener("focusout", (event) => {
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            if (getSelection().rangeCount === 0) {
                return;
            }
            const range = getSelection().getRangeAt(0);
            if (this.element === range.startContainer || this.element.contains(range.startContainer)) {
                protyle.toolbar.range = range.cloneRange();
            }
        });

        this.element.addEventListener("cut", async (event: ClipboardEvent & { target: HTMLElement }) => {
            window.siyuan.ctrlIsPressed = false; // https://github.com/siyuan-note/siyuan/issues/6373
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            if (protyle.disabled) {
                return;
            }
            if (event.target.tagName === "PROTYLE-HTML" || event.target.localName === "input") {
                event.stopPropagation();
                return;
            }

            if (protyle.options.render.breadcrumb) {
                protyle.breadcrumb.hide();
            }
            const range = getEditorRange(protyle.wysiwyg.element);
            const semanticRangeText = stripSemanticMarkersFromRangeText(range);
            let nodeElement = hasClosestBlock(range.startContainer);
            if (!nodeElement) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            const selectionModeElement = getBlockSelectionModeElement(protyle.wysiwyg.element);
            const hasMarkedBlocks = !!protyle.wysiwyg.element.querySelector(`.${BLOCK_SELECTION_CLASS}`);
            const calloutTitleElement = hasClosestByClassName(range.startContainer, "callout-title");
            if (!hasMarkedBlocks && calloutTitleElement && calloutTitleElement.contains(range.endContainer)) {
                setInsertWbrHTML(nodeElement, range, protyle);
                return;
            }
            // 嵌入块内仅允许剪切同一内容块中的文本，避免触发块删除或跨块结构变更。
            const embedElement = isInEmbedBlock(nodeElement);
            const isSameBlockTextCut = !range.collapsed && range.toString() !== "" &&
                hasClosestBlock(range.endContainer) === nodeElement;
            if (!hasMarkedBlocks && embedElement && !embedElement.classList.contains(BLOCK_SELECTION_CLASS) &&
                !isSameBlockTextCut) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            event.stopPropagation();
            event.preventDefault();
            const selectImgElement = nodeElement.querySelector(".img--select");
            const selectAVElement = nodeElement.querySelector(".av__row--select, .av__cell--select") ||
                (getAVSelectedCells(nodeElement).length > 0 ||
                (isTableLikeView(nodeElement.dataset.avType) && getAVSelectedItemIDs(nodeElement).length > 0) ?
                    nodeElement : null);
            const selectTableElement = nodeElement.querySelector(".table__select")?.clientWidth > 0;
            // 表格内跨多单元格的文本选区：range.cloneContents() 会产出残缺的 td/tr 片段，需要重建合法 table
            let selectTableRange = false;
            let tableRangeElement: HTMLElement = null;
            let tableRangeStartCell: HTMLElement = null;
            let tableRangeEndCell: HTMLElement = null;
            if (!selectTableElement) {
                const startCell = hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
                const endCell = hasClosestByTag(range.endContainer, "TD") || hasClosestByTag(range.endContainer, "TH");
                if (startCell && endCell && startCell !== endCell) {
                    const startTable = (startCell as HTMLElement).closest("table");
                    if (startTable && startTable === (endCell as HTMLElement).closest("table")) {
                        selectTableRange = true;
                        tableRangeElement = (startCell as HTMLElement).closest('[data-type="NodeTable"]') as HTMLElement;
                        tableRangeStartCell = startCell as HTMLElement;
                        tableRangeEndCell = endCell as HTMLElement;
                    }
                }
            }
            let selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll(`.${BLOCK_SELECTION_CLASS}`));
            const cloneElement = range.cloneContents();
            let autoSelectedBlock = false;
            let autoSelectedElement: HTMLElement;
            if (selectElements.length === 0 && range.toString() === "" && !cloneElement.querySelector("img") &&
                !selectImgElement && !selectAVElement && !selectTableElement) {
                autoSelectedElement = selectionModeElement || nodeElement;
                autoSelectedElement.classList.add(BLOCK_SELECTION_CLASS);
                selectElements = [autoSelectedElement];
                autoSelectedBlock = true;
            }
            const clearAutoSelectedBlock = () => {
                if (!autoSelectedBlock || !autoSelectedElement?.isConnected) {
                    return;
                }
                autoSelectedElement.classList.remove(BLOCK_SELECTION_CLASS);
                autoSelectedElement.removeAttribute("select-start");
                autoSelectedElement.removeAttribute("select-end");
                if (selectionModeElement) {
                    countBlockWord(getBlockSelectionStatusIDs(protyle.wysiwyg.element), protyle);
                }
            };
            const selectedStateElements = [...selectElements];
            const endElement = hasClosestBlock(range.endContainer);
            const cutCrossBlockRange = selectedStateElements.length === 0 && !range.collapsed &&
                !!endElement && nodeElement !== endElement && !selectImgElement && !selectAVElement && !selectTableElement;
            let cutClipboardWritten = false;
            if (selectedStateElements.length === 0 && (!range.collapsed || selectImgElement) &&
                !selectAVElement && !selectTableElement) {
                let checkTargets: IBlockRefCheckTargets = {elements: [], exactIDs: [], deletedIDs: []};
                if (selectImgElement) {
                    checkTargets = getImageBlockRefCheckTargets(nodeElement, selectImgElement);
                } else if (endElement) {
                    checkTargets = getRangeBlockRefCheckTargets(
                        protyle.wysiwyg.element, range, nodeElement, endElement, cutCrossBlockRange);
                }
                const checkIDs = checkTargets.elements
                    .map(item => item.getAttribute("data-node-id")).filter(Boolean);
                if (checkIDs.length > 0) {
                    if (!await confirmBlockRef({
                        scope: "blocks",
                        ids: checkIDs,
                        exactIDs: checkTargets.exactIDs,
                        deletedIDs: checkTargets.deletedIDs,
                        notebook: protyle.notebookId,
                    }, protyle)) {
                        return;
                    }
                    if (checkTargets.elements.some(item => !item.isConnected) ||
                        !protyle.wysiwyg.element.contains(range.startContainer) ||
                        !protyle.wysiwyg.element.contains(range.endContainer)) {
                        return;
                    }
                    focusByRange(range);
                    if (!await this.writeSelectionClipboardForCut()) {
                        return;
                    }
                    cutClipboardWritten = true;
                }
            }
            if (cutCrossBlockRange) {
                if (!cutClipboardWritten) {
                    const clipboardData = new DataTransfer();
                    this.element.dispatchEvent(new ClipboardEvent("copy", {
                        bubbles: true,
                        cancelable: true,
                        clipboardData,
                    }));
                    if (clipboardData.types.length === 0) {
                        showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
                        return;
                    }
                    Array.from(clipboardData.types).forEach(type => {
                        event.clipboardData.setData(type, clipboardData.getData(type));
                    });
                }
                await removeCrossBlockRange(protyle, range, nodeElement, endElement, true);
                protyle.hint.render(protyle);
                return;
            }
            let html = "";
            let textPlain = "";
            let isInCodeBlock = false;
            let needClipboardWrite = false;
            let useBlockDOMClipboardRichData = false;
            let cutBlockSelection = false;
            let cutNextElement: Element | false;
            let cutAVCells: ReturnType<typeof getAVSelectedCells>;
            if (selectElements.length > 0) {
                if (selectElements[0].getAttribute("data-type") === "NodeListItem" &&
                    selectElements[0].parentElement.classList.contains("list") &&   // 反链复制列表项 https://github.com/siyuan-note/siyuan/issues/6555
                    selectElements[0].parentElement.childElementCount - 1 === selectElements.length) {
                    const hasNoLiElement = selectElements.find(item => {
                        if (!selectElements[0].parentElement.contains(item)) {
                            return true;
                        }
                    });
                    if (!hasNoLiElement) {
                        selectElements = [selectElements[0].parentElement];
                    }
                }
                let listHTML = "";
                const checkIDs: string[] = [];
                for (let i = 0; i < selectElements.length; i++) {
                    const item = getTopAloneElement(selectElements[i]);
                    checkIDs.push(item.getAttribute("data-node-id"));
                    let itemHTML = "";
                    if (item.getAttribute("data-type") === "NodeHeading" && item.getAttribute("fold") === "1") {
                        needClipboardWrite = true;
                        useBlockDOMClipboardRichData = true;
                        const response = await fetchSyncPost("/api/block/getHeadingChildrenDOM", {
                            id: item.getAttribute("data-node-id"),
                            removeFoldAttr: false
                        });
                        if (response.code !== 0) {
                            clearAutoSelectedBlock();
                            return;
                        }
                        itemHTML = response.data;
                        const deleteResponse = await fetchSyncPost("/api/block/getHeadingDeleteTransaction", {
                            id: item.getAttribute("data-node-id"),
                        });
                        if (deleteResponse.code !== 0) {
                            clearAutoSelectedBlock();
                            return;
                        }
                        deleteResponse.data.doOperations.forEach((operation: IOperation) => {
                            if (operation.action === "delete") {
                                checkIDs.push(operation.id);
                            }
                        });
                    } else if (item.getAttribute("data-type") !== "NodeBlockQueryEmbed" && item.querySelector('[data-type="NodeHeading"][fold="1"]')) {
                        needClipboardWrite = true;
                        useBlockDOMClipboardRichData = true;
                        const response = await fetchSyncPost("/api/block/getBlockDOM", {
                            id: item.getAttribute("data-node-id"),
                            notebook: protyle.notebookId,
                        });
                        if (response.code !== 0) {
                            clearAutoSelectedBlock();
                            return;
                        }
                        itemHTML = response.data.dom;
                    } else {
                        itemHTML = removeEmbed(item);
                    }
                    itemHTML = preserveCopiedTabTask(item, cleanBlockSelectionModeHTML(itemHTML));
                    if (item.getAttribute("data-type") === "NodeListItem") {
                        if (!listHTML) {
                            listHTML = `<div data-subtype="${item.getAttribute("data-subtype")}" data-node-id="${Lute.NewNodeID()}" data-type="NodeList" class="list">`;
                        }
                        listHTML += itemHTML;
                        if (i === selectElements.length - 1 ||
                            selectElements[i + 1].getAttribute("data-type") !== "NodeListItem" ||
                            selectElements[i + 1].getAttribute("data-subtype") !== item.getAttribute("data-subtype")
                        ) {
                            html += `${listHTML}<div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div></div>`;
                            listHTML = "";
                        }
                    } else {
                        html += itemHTML;
                    }
                }
                const uniqueCheckIDs = Array.from(new Set(checkIDs.filter(Boolean)));
                if (!await confirmBlockRef({
                    scope: "blocks",
                    ids: uniqueCheckIDs,
                    deletedIDs: uniqueCheckIDs,
                    notebook: protyle.notebookId,
                }, protyle)) {
                    clearAutoSelectedBlock();
                    return;
                }
                if (selectedStateElements.some(item => !item.isConnected || !item.classList.contains("protyle-wysiwyg--select"))) {
                    clearAutoSelectedBlock();
                    return;
                }
                needClipboardWrite = true;
                cutBlockSelection = true;
                cutNextElement = getNextBlock(selectElements[selectElements.length - 1]);
            } else if (selectAVElement) {
                needClipboardWrite = true;
                const selectedCells = getAVSelectedCells(nodeElement);
                cutAVCells = selectedCells.length === 0 ? getAVSelectedTableCells(nodeElement) : selectedCells;
                const cellsValue = selectedCells.length === 0 ? getAVCellData(cutAVCells) :
                    getAVSelectedCellData(nodeElement);
                html = JSON.stringify(cellsValue.json);
                textPlain = cellsValue.text;
            } else if (selectTableElement) {
                const selectCellElements: HTMLTableCellElement[] = [];
                const tableSelectElement = nodeElement.querySelector(".table__select") as HTMLElement;
                const tableElement = nodeElement.querySelector("table");
                nodeElement.querySelectorAll("th, td").forEach((item: HTMLTableCellElement) => {
                    if (!item.classList.contains("fn__none") && isIncludeCell({
                        tableSelectElement,
                        item,
                    })) {
                        selectCellElements.push(item);
                    }
                });
                tableSelectElement.removeAttribute("style");
                if (getSelection().rangeCount > 0) {
                    const range = getSelection().getRangeAt(0);
                    if (nodeElement.contains(range.startContainer)) {
                        range.insertNode(document.createElement("wbr"));
                    }
                }
                const oldHTML = nodeElement.outerHTML;
                nodeElement.querySelector("wbr")?.remove();
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                // 用 getTableRangeHTML 重建合法表格（与 copy 一致），同时清空选区内单元格内容
                if (selectCellElements.length > 0) {
                    html = getTableRangeHTML(tableElement, selectCellElements[0], selectCellElements[selectCellElements.length - 1]);
                } else {
                    html = "<table></table>";
                }
                selectCellElements.forEach((item) => {
                    item.innerHTML = "";
                });
                textPlain = protyle.lute.HTML2Md(html);
                updateTransaction(protyle, nodeElement, oldHTML);
            } else {
                const id = nodeElement.getAttribute("data-node-id");
                prepareInlineElementBoundaryMutation(range);
                setInsertWbrHTML(nodeElement, range, protyle);
                const oldHTML = protyle.wysiwyg.lastHTMLs[id] || nodeElement.outerHTML;
                const tempElement = document.createElement("div");
                let copiedTableCellPreview = false;
                // 首次选中标题时，range.startContainer 会为空
                let startContainer = range.startContainer;
                if (startContainer.nodeType === 3 && startContainer.textContent === "") {
                    const nextSibling = hasNextSibling(range.startContainer);
                    if (nextSibling) {
                        startContainer = nextSibling;
                    }
                }
                const headElement = hasClosestByAttribute(startContainer, "data-type", "NodeHeading");
                if (headElement && semanticRangeText === getTextWithoutSemanticMarkers(headElement.firstElementChild)) {
                    tempElement.insertAdjacentHTML("afterbegin", headElement.firstElementChild.innerHTML);
                    headElement.firstElementChild.innerHTML = "";
                } else if (range.toString() !== "" && startContainer === range.endContainer &&
                    range.startContainer.nodeType === 3 &&
                    // 需使用 wholeText https://github.com/siyuan-note/siyuan/issues/14339
                    range.endOffset === (range.endContainer as Text).wholeText.length &&
                    range.startOffset === 0 &&
                    !["DIV", "TD", "TH", "TR"].includes(range.startContainer.parentElement.tagName)) {
                    // 选中整个内联元素
                    tempElement.append(range.startContainer.parentElement);
                    textPlain = getTextWithoutSemanticMarkers(tempElement);
                } else if (selectImgElement) {
                    tempElement.append(selectImgElement);
                } else if (range.startContainer.nodeType === 3 && range.startContainer.parentElement.tagName === "SPAN" &&
                    range.startContainer.parentElement.getAttribute("data-type") &&
                    range.startContainer.parentElement === range.endContainer.parentElement) {
                    // 剪切粗体等字体中的一部分
                    const spanElement = range.startContainer.parentElement;
                    const attributes = spanElement.attributes;
                    const newSpanElement = document.createElement("span");
                    for (let i = 0; i < attributes.length; i++) {
                        newSpanElement.setAttribute(attributes[i].name, attributes[i].value);
                    }
                    if (spanElement.getAttribute("data-type").indexOf("block-ref") > -1 &&
                        spanElement.getAttribute("data-subtype") === "d") {
                        // 引用被剪切后需变为静态锚文本
                        newSpanElement.setAttribute("data-subtype", "s");
                        spanElement.setAttribute("data-subtype", "s");
                    }
                    newSpanElement.textContent = hasSemanticInlineType(newSpanElement.getAttribute("data-type")) ?
                        Constants.WORD_JOINER + semanticRangeText : semanticRangeText;
                    textPlain = semanticRangeText;
                    range.deleteContents();
                    tempElement.append(newSpanElement);
                } else {
                    if (selectTableRange || cloneElement.querySelectorAll("td, th").length > 0) {
                        const tableScrollLeft = nodeElement.firstElementChild.scrollLeft;
                        const tableScrollTop = nodeElement.firstElementChild.scrollTop;
                        const contentScrollTop = protyle.contentElement.scrollTop;
                        if (selectTableRange) {
                            // 表格内跨多单元格的文本选区：按网格映射重建合法 table，重新计算 colspan/rowspan。
                            // 必须在 extractContents 删除原内容前计算，否则 getBoundingClientRect 拿不到原始位置
                            const tableElement = tableRangeElement.querySelector("table");
                            const newTableHTML = getTableRangeHTML(tableElement, tableRangeStartCell, tableRangeEndCell);
                            // 放入 tempElement 以便后续 html = tempElement.innerHTML 取用（裸 table，后续统一包 BlockDOM）
                            tempElement.innerHTML = newTableHTML;
                            textPlain = protyle.lute.HTML2Md(newTableHTML);
                            // 删除选区内容并修复表格 DOM
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            range.setStartAfter(wbrElement);
                            range.extractContents();
                        } else {
                            // 表格内多格子 cut https://github.com/siyuan-note/siyuan/issues/564
                            const wbrElement = document.createElement("wbr");
                            range.insertNode(wbrElement);
                            range.setStartAfter(wbrElement);
                            tempElement.append(range.extractContents());
                        }
                        nodeElement.outerHTML = protyle.lute.SpinBlockDOM(nodeElement.outerHTML);
                        nodeElement = protyle.wysiwyg.element.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
                        mathRender(nodeElement);
                        focusByWbr(nodeElement, range);
                        // SpinBlockDOM 替换整张表格后，恢复旧表格的内外层滚动位置
                        if (tableScrollLeft > 0) {
                            nodeElement.firstElementChild.scrollLeft = tableScrollLeft;
                        }
                        if (tableScrollTop > 0) {
                            nodeElement.firstElementChild.scrollTop = tableScrollTop;
                        }
                        if (contentScrollTop > 0) {
                            protyle.contentElement.scrollTop = contentScrollTop;
                            protyle.scroll.lastScrollTop = contentScrollTop - 1;
                        }
                    } else {
                        const inlineMathElement = hasClosestByAttribute(range.commonAncestorContainer, "data-type", "inline-math");
                        if (inlineMathElement) {
                            // 表格内剪切数学公式 https://ld246.com/article/1631708573504
                            tempElement.append(inlineMathElement);
                        } else {
                            tempElement.append(range.cloneContents());
                            copiedTableCellPreview = this.normalizeTableCellClipboardSelection(tempElement, range);
                            let parentElement: false | Element = getContenteditableElement(nodeElement);
                            // https://ld246.com/article/1647689760545
                            if (nodeElement.classList.contains("av")) {
                                updateAVName(protyle, nodeElement);
                            } else if (nodeElement.classList.contains("table")) {
                                parentElement = hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
                            } else if (cloneElement.querySelector('.img, [data-type="inline-math"]')) {
                                textPlain = "";
                                cloneElement.childNodes.forEach((item: Element) => {
                                    if (item.nodeType === 3) {
                                        textPlain += item.textContent;
                                    } else if (item.nodeType === 1 &&
                                        (item.classList.contains("img") || item.getAttribute("data-type") === "inline-math")) {
                                        textPlain += protyle.lute.BlockDOM2StdMd(item.outerHTML).trimEnd();
                                    } else {
                                        textPlain += item.nodeType === Node.ELEMENT_NODE ?
                                            getTextWithoutSemanticMarkers(item) : item.textContent;
                                    }
                                });
                            } else if (!hasClosestByTag(range.startContainer, "CODE")) {
                                textPlain = semanticRangeText;
                            }
                            // 整个标签被剪切时一并清理外侧占位符，保留相邻行级元素共用的边界。
                            if (range.startContainer === range.endContainer && range.endOffset === range.startOffset + 1) {
                                const selected = range.startContainer.childNodes[range.startOffset];
                                if (selected instanceof HTMLElement && selected.matches('[data-type~="tag"]')) {
                                    removeSemanticInlineExternalBoundaries(selected);
                                }
                            }
                            range.deleteContents();
                            if (parentElement) {
                                // 引用文本剪切 https://ld246.com/article/1647689760545
                                // 表格多行剪切 https://ld246.com/article/1652603836350
                                // 自定义表情的段落剪切后表情丢失 https://ld246.com/article/1668781478724
                                Array.from(parentElement.children).forEach(item => {
                                    if (item.textContent === "" && (item.nodeType === 1 && !["BR", "IMG"].includes(item.tagName))) {
                                        item.remove();
                                    }
                                });
                            }
                        }
                    }
                }
                this.emojiToMd(tempElement);
                html = tempElement.innerHTML;
                if (copiedTableCellPreview) {
                    textPlain = this.getTableCellClipboardText(tempElement);
                } else if (hasClosestByAttribute(range.startContainer, "data-type", "NodeCodeBlock") ||
                    hasClosestByTag(range.startContainer, "CODE")) {
                    // https://github.com/siyuan-note/siyuan/issues/10722
                    textPlain = getTextWithoutSemanticMarkers(tempElement).replace(Constants.ZWSP, "");
                    isInCodeBlock = true;
                }
                // https://github.com/siyuan-note/siyuan/issues/4321
                if (!nodeElement.classList.contains("table")) {
                    const editableElement = getContenteditableElement(nodeElement);
                    if (editableElement && editableElement.textContent === "") {
                        editableElement.innerHTML = "";
                    }
                }
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                if (nodeElement.getAttribute("data-type") === "NodeCodeBlock") {
                    range.insertNode(document.createElement("wbr"));
                    nodeElement.querySelector('[data-render="true"]')?.removeAttribute("data-render");
                    highlightRender(nodeElement);
                }
                if (nodeElement.parentElement.parentElement && !nodeElement.classList.contains("av")) {
                    // 选中 heading 时，使用删除的 transaction
                    setInsertWbrHTML(nodeElement, range, protyle);
                    updateTransaction(protyle, nodeElement, oldHTML);
                }
            }
            protyle.hint.render(protyle);
            if (!selectAVElement) {
                textPlain = textPlain || protyle.lute.BlockDOM2StdMd(
                    transformSemanticInlineHTML(normalizeSemanticInlineHTML(html), "legacy")
                ).trimEnd(); // 需要 trimEnd，否则 \n 会导致 https://github.com/siyuan-note/siyuan/issues/6218
                if (nodeElement.classList.contains("table")) {
                    textPlain = textPlain.replace(/<br>/g, "\n").replace(/<br\/>/g, "\n");
                    textPlain = textPlain.endsWith("\n") ? textPlain.replace(/\n$/, "") : textPlain;
                }
            }
            textPlain = removeZWJ(nbsp2space(textPlain)) // Replace non-breaking spaces with normal spaces when copying https://github.com/siyuan-note/siyuan/issues/9382
                .replaceAll(Constants.ZWSP, "");
            if (!cutClipboardWritten) {
                event.clipboardData.setData("text/plain", textPlain);
            }

            if (!isInCodeBlock) {
                html = cleanListMindmapHTML(sanitizeViewFoldHTML(html));
                enableLuteMarkdownSyntax(protyle);
                const clipboardBlockDOM = selectAVElement ? html :
                    transformSemanticInlineHTML(normalizeSemanticInlineHTML(html), "legacy");
                const blockDOMClipboardRichData = useBlockDOMClipboardRichData ?
                    buildBlockDOMClipboardRichData(protyle.lute, clipboardBlockDOM) : undefined;
                // 表格选区（框选或跨多单元格文本选区）直接构建 BlockDOM，不走 HTML2BlockDOM 的 markdown 往返
                let textSiyuan = blockDOMClipboardRichData?.textSiyuan;
                if (!textSiyuan && (selectTableElement || selectTableRange)) {
                    // 表格选区：html 已是合法 <table>...</table>，构建最小化 NodeTable BlockDOM，不走 markdown 往返
                    textSiyuan = getTableClipboardBlockDOM(clipboardBlockDOM);
                    html = textSiyuan;
                } else if (!textSiyuan) {
                    textSiyuan = clipboardBlockDOM;
                }
                if (!selectAVElement) {
                    textSiyuan = transformSemanticInlineHTML(textSiyuan, "legacy");
                }
                restoreLuteMarkdownSyntax(protyle);
                if (!cutClipboardWritten) {
                    event.clipboardData.setData("text/siyuan", textSiyuan);
                }
                // 在 text/html 中插入注释节点，用于右键菜单粘贴时获取 text/siyuan 数据
                const exportedHTML = transformSemanticInlineHTML(prepareExternalClipboardHTML(blockDOMClipboardRichData?.textHTML ??
                    removeZWJ((selectTableElement || selectTableRange) ? html :
                        protyle.lute.BlockDOM2HTML(selectAVElement ? textPlain : clipboardBlockDOM))), "remove");
                const textHTML = `<!--data-siyuan='${encodeBase64(textSiyuan)}'-->${exportedHTML}`;
                if (!cutClipboardWritten) {
                    event.clipboardData.setData("text/html", textHTML);
                }
                let clipboardWriteSucceeded = true;
                if (needClipboardWrite && !cutClipboardWritten) {
                    const result = await writeClipboardData({
                        textPlain,
                        textHTML: exportedHTML,
                        textSiyuan,
                    }, {fallbackToPlainText: false});
                    if (result.status === "failed") {
                        console.log("Cut write clipboard error:", result.error);
                        clipboardWriteSucceeded = false;
                        showMessage(result.error instanceof Error ? result.error.message :
                            (result.error ? String(result.error) : window.siyuan.languages.clipboardPermissionDenied),
                        7000, "error");
                    }
                }
                if (selectAVElement && clipboardWriteSucceeded) {
                    await updateCellsValue(protyle, nodeElement, undefined, undefined, undefined,
                        undefined, false, false, false, cutAVCells);
                }
                if (cutBlockSelection && clipboardWriteSucceeded) {
                    const removed = await removeBlockPreservingSelectionMode(protyle, nodeElement, range,
                        "remove", true);
                    if (!removed && autoSelectedBlock) {
                        clearAutoSelectedBlock();
                    } else if (removed && !selectionModeElement && cutNextElement && cutNextElement.isConnected) {
                        // Ctrl+X 剪切后光标应跳到下一行行首 https://github.com/siyuan-note/siyuan/issues/5485
                        focusBlock(cutNextElement);
                    }
                } else if (autoSelectedBlock && selectionModeElement?.isConnected) {
                    clearAutoSelectedBlock();
                }
            }
        });

        let beforeContextmenuRange: Range;
        /// #if MOBILE
        let lastTouchPointerDown = -Infinity;
        let androidTouchDoubleClick = false;
        let androidWordBlock: HTMLElement;
        const isRecentTouch = (event: MouseEvent) => event.timeStamp >= lastTouchPointerDown &&
            event.timeStamp - lastTouchPointerDown < Constants.TIMEOUT_LONGPRESS;
        const isAndroidTouchDoubleClick = (event: MouseEvent) => event.button === 0 && event.detail === 2 &&
            isRecentTouch(event) && !!isInAndroid();
        const getMobileWordSelection = (target: HTMLElement) => {
            const nodeElement = hasClosestBlock(target);
            const selection = getSelection();
            if (nodeElement && !isNotEditBlock(nodeElement) && !nodeElement.classList.contains("av") &&
                !target.closest(".protyle-action, .protyle-attr, a, button, input, textarea, select") &&
                target.closest("[contenteditable]")?.getAttribute("contenteditable") !== "false" &&
                selection?.rangeCount && !selection.isCollapsed && selection.toString() &&
                nodeElement.contains(selection.anchorNode) && nodeElement.contains(selection.focusNode)) {
                return {nodeElement, range: selection.getRangeAt(0)};
            }
        };
        // Android WebView 在双击的第二次 mousedown 后、dblclick 前请求系统菜单。
        this.element.addEventListener("mousedown", (event: MouseEvent) => {
            androidTouchDoubleClick = isAndroidTouchDoubleClick(event);
        }, true);
        /// #endif
        this.element.addEventListener("contextmenu", async (event: MouseEvent & { detail: any }) => {
            if (event.shiftKey || protyle.toolbar.isMultiSelectMode()) {
                return;
            }
            event.stopPropagation();
            const target = event.detail.target || event.target as HTMLElement;
            if (target.closest('[data-document-title="true"]')) {
                event.preventDefault();
                return;
            }
            const selectElements = protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select");
            /// #if MOBILE
            // Android WebView 双击选词时会派发无鼠标按钮的 contextmenu，指针类型却是 mouse。
            const mouseContextMenu = event instanceof PointerEvent && event.pointerType === "mouse" &&
                (event.button !== -1 || (!isRecentTouch(event) && !androidWordBlock));
            if (!event.detail.target && !mouseContextMenu &&
                selectElements.length === 0 && !isInEmbedBlock(target) && shouldUseNativeTextMenu(target, this.element)) {
                const word = getMobileWordSelection(target);
                if (word && word.nodeElement === androidWordBlock) {
                    // 原生分词完成和拖动选择手柄后 WebView 会再次请求菜单，此时直接使用实时选区。
                    event.preventDefault();
                    protyle.toolbar.range = word.range;
                    contentMenu(protyle, word.nodeElement);
                    return;
                }
                if (word && androidTouchDoubleClick && isRecentTouch(event)) {
                    androidWordBlock = word.nodeElement;
                    // 放行首次分词请求，由 WebView 调整选区，避免脚本替换选区后丢失手柄。
                    if (!event.isTrusted || protyle.disabled || !expandAndroidWordSelection(word.nodeElement, true)) {
                        event.preventDefault();
                    }
                    return;
                }
                // 长按沿用系统文字菜单和选择手柄。
                protyle.toolbar.subElement.classList.add("fn__none");
                if (event.isTrusted && !protyle.disabled && window.JSAndroid?.prepareWordSelection) {
                    const blockElement = hasClosestBlock(target);
                    if (blockElement) {
                        expandAndroidWordSelection(blockElement, true);
                    }
                }
                return;
            }
            /// #endif
            /// #if BROWSER
            event.preventDefault();
            /// #endif
            const x = event.clientX || event.detail.x;
            const y = event.clientY || event.detail.y;
            if (selectElements.length > 1 ||
                getBlockSelectionModeElement(protyle.wysiwyg.element) && selectElements.length > 0) {
                // 多选块
                if (!protyle.gutter) {
                    event.preventDefault();
                    window.siyuan.menus.menu.remove();
                    return;
                }
                hideElements(["util"], protyle);
                protyle.gutter.renderMenu(protyle, selectElements[0]);
                window.siyuan.menus.menu.popup({x, y});
                return;
            }
            // 数据库富文本预览会截断块祖先查询，从预览外侧定位所属的数据库和嵌入块。
            const richTextElement = hasClosestByClassName(target, "av__celltext--rich");
            const blockTarget = richTextElement ? richTextElement.parentElement : target;
            const embedElement = isInEmbedBlock(blockTarget);
            if (embedElement) {
                if (!protyle.gutter) {
                    event.preventDefault();
                    window.siyuan.menus.menu.remove();
                    return;
                }
                if (getSelection().rangeCount === 0) {
                    focusSideBlock(embedElement);
                }
                protyle.gutter.renderMenu(protyle, embedElement);
                /// #if MOBILE
                window.siyuan.menus.menu.fullscreen();
                /// #else
                window.siyuan.menus.menu.popup({x, y});
                /// #endif
                return false;
            }

            const nodeElement = hasClosestBlock(blockTarget);
            if (!nodeElement) {
                return false;
            }
            const widthDragElement = hasClosestByClassName(target, "av__widthdrag") as HTMLElement;
            if (widthDragElement) {
                if (!protyle.disabled) {
                    showAVColumnWidthMenu(protyle, nodeElement as HTMLElement, widthDragElement, {x, y});
                }
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            const avCellElement = hasClosestByClassName(target, "av__cell");
            if (avCellElement) {
                if (avCellElement.classList.contains("av__cell--header")) {
                    if (!protyle.disabled) {
                        showColMenu(protyle, nodeElement, avCellElement);
                    }
                    event.stopPropagation();
                    event.preventDefault();
                    return;
                }
                if (getTypeByCellElement(avCellElement) === "mAsset") {
                    const assetImgElement = hasClosestByClassName(target, "av__cellassetimg") || hasClosestByClassName(target, "av__celltext--url");
                    if (assetImgElement) {
                        if (protyle.disabled) {
                            event.preventDefault();
                            showReadonlyAVAssetMenu(assetImgElement, nodeElement, avCellElement, {x, y});
                            return;
                        }
                        let index = 0;
                        Array.from(avCellElement.children).find((item, i) => {
                            if (item === assetImgElement) {
                                index = i;
                                return true;
                            }
                        });
                        editAssetItem({
                            protyle,
                            cellElements: [avCellElement],
                            blockElement: hasClosestBlock(assetImgElement) as HTMLElement,
                            content: assetImgElement.tagName === "IMG" ? assetImgElement.getAttribute("src") : assetImgElement.getAttribute("data-url"),
                            type: assetImgElement.tagName === "IMG" ? "image" : "file",
                            name: assetImgElement.tagName === "IMG" ? "" : assetImgElement.getAttribute("data-name"),
                            index,
                            rect: assetImgElement.getBoundingClientRect()
                        });
                        event.stopPropagation();
                        event.preventDefault();
                        return;
                    }
                }
            }
            const avGalleryItemElement = hasClosestByClassName(target, "av__gallery-item");
            if (avGalleryItemElement) {
                openGalleryItemMenu({
                    target: avGalleryItemElement.querySelector(".protyle-icon--last"),
                    protyle,
                    position: {
                        x: event.clientX,
                        y: event.clientY
                    }
                });
                event.stopPropagation();
                event.preventDefault();
                return false;
            }
            // 在 span 前面，防止单元格哪 block-ref 被修改
            const avRowElement = hasClosestByClassName(target, "av__row");
            if (avRowElement && avContextmenu(protyle, avRowElement, {
                x: event.clientX,
                y: avRowElement.getBoundingClientRect().bottom,
                h: avRowElement.clientHeight
            })) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            const avTabHeaderElement = hasClosestByClassName(target, "item");
            if (nodeElement.classList.contains("av") && avTabHeaderElement) {
                if (avTabHeaderElement.classList.contains("item--focus")) {
                    openViewMenu({protyle, blockElement: nodeElement, element: avTabHeaderElement});
                } else {
                    switchAVView(protyle, nodeElement, avTabHeaderElement);
                    window.siyuan.menus.menu.remove();
                    openViewMenu({
                        protyle,
                        blockElement: nodeElement,
                        element: avTabHeaderElement
                    });
                }
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            protyle.toolbar.range = getEditorRange(protyle.element);

            if (target.tagName === "SPAN" && !isNotEditBlock(nodeElement)) { // https://ld246.com/article/1665141518103
                let types = target.getAttribute("data-type")?.split(" ") || [];
                if (types.length === 0) {
                    // https://github.com/siyuan-note/siyuan/issues/8960
                    types = (target.dataset.type || "").split(" ");
                }
                if (types.length > 0) {
                    removeSearchMark(target);
                }
                if (types.includes("tag") && (types.includes("pre-block-ref") || types.includes("block-ref") || protyle.disabled)) {
                    event.preventDefault();
                    tagReferenceMenu(protyle, target, {x, y});
                    return false;
                }
                if (types.includes("pre-block-ref") && !protyle.disabled) {
                    event.preventDefault();
                    openPreBlockRef(protyle, target);
                    return false;
                }
                if (types.includes("block-ref")) {
                    event.preventDefault();
                    refMenu(protyle, target);
                    // 阻止 popover
                    target.setAttribute("prevent-popover", "true");
                    setTimeout(() => {
                        target.removeAttribute("prevent-popover");
                    }, 620);
                    return false;
                } else if (types.includes("file-annotation-ref") && !protyle.disabled) {
                    fileAnnotationRefMenu(protyle, target);
                    return false;
                } else if (types.includes("tag") && !protyle.disabled) {
                    tagMenu(protyle, target);
                    return false;
                } else if (types.includes("inline-memo")) {
                    protyle.toolbar.showRender(protyle, target);
                    return false;
                } else if (types.includes("a")) {
                    event.preventDefault();
                    linkMenu(protyle, target);
                    if (window.siyuan.config.editor.floatWindowMode === 0 &&
                        target.getAttribute("data-href")?.startsWith("siyuan://blocks")) {
                        // 阻止 popover
                        target.setAttribute("prevent-popover", "true");
                        setTimeout(() => {
                            target.removeAttribute("prevent-popover");
                        }, 620);
                    }
                    return false;
                }
            }
            const inlineMathElement = hasClosestByAttribute(target, "data-type", "inline-math");
            if (inlineMathElement) {
                inlineMathMenu(protyle, inlineMathElement);
                return false;
            }
            if (target.tagName === "IMG" && hasClosestByClassName(target, "img")) {
                imgMenu(protyle, protyle.toolbar.range, target.parentElement.parentElement, {
                    clientX: x + 4,
                    clientY: y
                });
                return false;
            }
            if (!isNotEditBlock(nodeElement) && !nodeElement.classList.contains("protyle-wysiwyg--select") &&
                !hasClosestByClassName(target, "protyle-action") && // https://github.com/siyuan-note/siyuan/issues/8983
                (isMobile() || event.detail.target || (beforeContextmenuRange && beforeContextmenuRange.intersectsNode(nodeElement)))
            ) {
                if ((!isMobile() || protyle.toolbar?.element.classList.contains("fn__none")) && !nodeElement.classList.contains("av")) {
                    const spellcheckContext = await requestSpellcheckContext(x, y);
                    if (spellcheckContext === null) {
                        return;
                    }
                    if (spellcheckContext?.misspelledWord) {
                        protyle.wysiwyg.flushPendingInput();
                        setInsertWbrHTML(nodeElement, protyle.toolbar.range, protyle);
                    }
                    const wordRange = expandAndroidWordSelection(nodeElement);
                    if (wordRange) {
                        protyle.toolbar.range = wordRange;
                    }
                    contentMenu(protyle, hasClosestBlock(protyle.toolbar.range.startContainer) || nodeElement);
                    addSpellcheckMenuItems(spellcheckContext);
                    /// #if !MOBILE
                    window.siyuan.menus.menu.popup({x, y: y + 13, h: 26});
                    /// #endif
                    protyle.toolbar?.element.classList.add("fn__none");
                    if (nodeElement.classList.contains("table")) {
                        nodeElement.querySelector(".table__select").removeAttribute("style");
                    }
                }
            } else if (protyle.toolbar.range.toString() === "" || hasClosestByClassName(target, "protyle-action--task")) {
                if (!protyle.gutter) {
                    event.preventDefault();
                    window.siyuan.menus.menu.remove();
                    return;
                }
                hideElements(["util"], protyle);
                if (protyle.gutter) {
                    protyle.gutter.renderMenu(protyle, nodeElement);
                }
                /// #if MOBILE
                window.siyuan.menus.menu.fullscreen();
                /// #else
                window.siyuan.menus.menu.popup({x, y});
                /// #endif
                protyle.toolbar?.element.classList.add("fn__none");
            }
        });

        this.element.addEventListener("pointerdown", (event: PointerEvent) => {
            /// #if MOBILE
            lastTouchPointerDown = event.pointerType === "touch" ? event.timeStamp : -Infinity;
            androidTouchDoubleClick = false;
            androidWordBlock = undefined;
            /// #endif
            clearTouchBlockSelection(protyle, event);
            if (getSelection().rangeCount > 0) {
                beforeContextmenuRange = getSelection().getRangeAt(0);
            } else {
                beforeContextmenuRange = undefined;
            }
            /// #if BROWSER && !MOBILE
            if (protyle.breadcrumb) {
                const indentElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="indent"]');
                if (indentElement && getSelection().rangeCount > 0) {
                    setTimeout(() => {
                        const newRange = getSelection().getRangeAt(0);
                        const blockElement = hasClosestBlock(newRange.startContainer);
                        if (!blockElement) {
                            return;
                        }
                        const outdentElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="outdent"]');
                        if (blockElement.parentElement.classList.contains("li")) {
                            indentElement.removeAttribute("disabled");
                            outdentElement.removeAttribute("disabled");
                        } else {
                            indentElement.setAttribute("disabled", "true");
                            outdentElement.setAttribute("disabled", "true");
                        }
                    }, 520);
                }
            }
            /// #endif
        });

        this.element.addEventListener("mousewheel", (event: WheelEvent) => {
            hideTooltip();
            // https://ld246.com/article/1648865235549
            if (!protyle.scroll.element.classList.contains("fn__none")) {
                const firstElement = protyle.wysiwyg.element.firstElementChild;
                const lastElement = protyle.wysiwyg.element.lastElementChild;
                const firstId = firstElement?.getAttribute("data-node-id");
                const lastId = lastElement?.getAttribute("data-node-id");
                if (event.deltaY < 0 && firstElement && firstId && firstElement.getAttribute("data-eof") !== "1" &&
                    (protyle.contentElement.clientHeight === protyle.contentElement.scrollHeight || protyle.contentElement.scrollTop === 0)) {
                    protyle.scroll.loadDynamic(protyle, 1);
                } else if (event.deltaY > 0 && lastElement && lastId && lastElement.getAttribute("data-eof") !== "2" &&
                    (protyle.contentElement.clientHeight === protyle.contentElement.scrollHeight ||
                        protyle.contentElement.clientHeight + Math.ceil(protyle.contentElement.scrollTop) >= protyle.contentElement.scrollHeight)) {
                    protyle.scroll.loadDynamic(protyle, 2);
                }
            }
            if (event.deltaX === 0) {
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/4099
            const tableElement = hasClosestByClassName(event.target as HTMLElement, "table");
            if (tableElement) {
                const tableSelectElement = tableElement.querySelector(".table__select") as HTMLElement;
                if (tableSelectElement?.style.width) {
                    tableSelectElement.removeAttribute("style");
                    window.siyuan.menus.menu.remove();
                }
            }
        }, {passive: true});

        this.element.addEventListener("paste", (event: ClipboardEvent & { target: HTMLElement }) => {
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/11241
            if (hasClosestByAttribute(event.target, "data-type", "av-search")) {
                return;
            }
            if (protyle.disabled) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            window.siyuan.ctrlIsPressed = false; // https://github.com/siyuan-note/siyuan/issues/6373
            // https://github.com/siyuan-note/siyuan/issues/4600
            if (event.target.tagName === "PROTYLE-HTML" || event.target.localName === "input") {
                event.stopPropagation();
                return;
            }
            if (event.target !== this.element && !hasClosestByAttribute(event.target, "contenteditable", "true")) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            let blockElement = hasClosestBlock(event.target);
            if (!blockElement) {
                blockElement = hasClosestBlock(getEditorRange(protyle.wysiwyg.element).startContainer);
            }
            const calloutTitleElement = hasClosestByClassName(event.target, "callout-title");
            if (blockElement && calloutTitleElement) {
                const range = getEditorRange(protyle.wysiwyg.element);
                const text = event.clipboardData.getData("text/plain").replace(/\s*[\r\n]+\s*/g, " ");
                setInsertWbrHTML(blockElement, range, protyle);
                range.deleteContents();
                const textNode = document.createTextNode(text);
                range.insertNode(textNode);
                range.setStartAfter(textNode);
                range.collapse(true);
                focusByRange(range);
                calloutTitleElement.dispatchEvent(new InputEvent("input", {
                    bubbles: true,
                    data: text,
                    inputType: "insertFromPaste",
                }));
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (blockElement && !getContenteditableElement(blockElement)) {
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (!blockElement) {
                return;
            }
            beforePaste(protyle, blockElement);
            paste(protyle, event);
        });

        // 输入法测试点 https://github.com/siyuan-note/siyuan/issues/3027
        let isComposition = false; // for iPhone
        let recoveredComposition = false;
        let compositionSnapshot: {element: HTMLElement; html: string};
        // 组合输入已由 beforeinput 处理时，忽略其后到达的 compositionend，避免重复生成事务。
        let beforeInputCompositionHandled = false;
        // 原生软换行在 input 触发前已经修改 DOM，需预存选区供撤销恢复。
        let lineBreakUndoContext: Record<string, string>;
        // 原生向前删除在 input 触发前已经修改 DOM，需预存光标供撤销恢复。
        let forwardDeleteUndoContext: Record<string, string>;
        let windowsSpaceDeletion: HTMLElement;
        // 仅矫正从数据库外进入的占位光标，避免重置数据库内部的方向键导航。
        let arrowStartElement: false | HTMLElement | undefined;
        // Android 软键盘在空块中会先发送 Unidentified 并清空选区，需在实际回车或退格事件前恢复。
        let mobileUnidentifiedKeyState: { range: Range; time: number; placeholder?: HTMLBRElement };
        // Android 会在边界退格的 keyup 中再次清空选区，需用 input 事件后的最终光标立即恢复。
        let mobileUnidentifiedInputRange: Range;
        const takeMobileUnidentifiedKeyState = () => {
            const keyState = mobileUnidentifiedKeyState;
            mobileUnidentifiedKeyState = undefined;
            if (!keyState || Date.now() - keyState.time > 1000 ||
                !this.element.contains(keyState.range.startContainer)) {
                keyState?.placeholder?.remove();
                return;
            }
            return keyState;
        };
        this.element.addEventListener("keyup", (event: KeyboardEvent) => {
            if (event.isComposing || protyle.disabled || event.ctrlKey || event.metaKey || event.altKey ||
                !["Tab", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) ||
                (event.shiftKey && event.key !== "Tab")) {
                return;
            }
            const selection = getSelection();
            const target = selection?.focusNode;
            const element = target instanceof Element ? target : target?.parentElement;
            const cell = element?.closest<HTMLTableCellElement>("th, td");
            if (cell && cell.closest(".protyle-wysiwyg") === this.element && cell.contains(selection.anchorNode)) {
                void import("../render/tableCellRichEditor").then(module => module.openTableCellRichEditor(protyle, cell));
            }
        });
        this.element.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.isComposing) {
                return;
            }
            if ((event.key === "Backspace" || event.key === "Delete") && getSelection().rangeCount > 0) {
                prepareInlineElementBoundaryMutation(getSelection().getRangeAt(0));
            }
            if (isInAndroid()) {
                if (event.key === "Unidentified") {
                    mobileUnidentifiedInputRange = undefined;
                    mobileUnidentifiedKeyState?.placeholder?.remove();
                    const selection = getSelection();
                    if (selection.rangeCount > 0) {
                        const range = selection.getRangeAt(0);
                        if (this.element.contains(range.startContainer)) {
                            let placeholder: HTMLBRElement;
                            const blockElement = hasClosestBlock(range.startContainer);
                            const editableElement = blockElement && getContenteditableElement(blockElement);
                            if (range.collapsed && editableElement?.childNodes.length === 0) {
                                placeholder = document.createElement("br");
                                editableElement.appendChild(placeholder);
                                focusByRange(range);
                            }
                            mobileUnidentifiedKeyState = {
                                range: range.cloneRange(),
                                time: Date.now(),
                                placeholder,
                            };
                        } else {
                            mobileUnidentifiedKeyState = undefined;
                        }
                    } else {
                        mobileUnidentifiedKeyState = undefined;
                    }
                } else {
                    const unidentifiedState = takeMobileUnidentifiedKeyState();
                    if (event.key === "Enter" && unidentifiedState) {
                        focusByRange(unidentifiedState.range);
                    } else if (unidentifiedState?.placeholder) {
                        unidentifiedState.placeholder.remove();
                        focusByRange(unidentifiedState.range);
                    }
                }
            }
            if (!event.repeat && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey &&
                !event.isComposing && event.key.startsWith("Arrow")) {
                arrowStartElement = hasClosestBlock(getEditorRange(this.element).startContainer);
            }
        });
        this.element.addEventListener("input", (event: InputEvent) => {
            if (!isInAndroid() || event.inputType !== "deleteContentBackward") {
                return;
            }
            const selection = getSelection();
            if (selection.rangeCount === 0) {
                mobileUnidentifiedInputRange = undefined;
                return;
            }
            const range = selection.getRangeAt(0);
            mobileUnidentifiedInputRange = this.element.contains(range.startContainer) &&
                this.element.contains(range.endContainer) ? range.cloneRange() : undefined;
        });
        this.element.addEventListener("keyup", (event: KeyboardEvent) => {
            if (!isInAndroid() || event.key !== "Unidentified") {
                return;
            }
            const range = mobileUnidentifiedInputRange;
            mobileUnidentifiedInputRange = undefined;
            if (getSelection().rangeCount === 0 && range && this.element.contains(range.startContainer) &&
                this.element.contains(range.endContainer)) {
                focusByRange(range);
            }
        });
        // 记录组合开始时的光标位置，用于取消组合后恢复光标（输入法删空候选词会导致浏览器移动光标）
        let compositionRange: ({ range: Range } | { cell: HTMLElement; offset: number }) & {
            hasRetainedText?: (range: Range) => boolean;
        };
        let compositionInputText = "";
        let crossBlockComposition: ICrossBlockComposition;
        let inlineMathComposition: ReturnType<typeof prepareInlineMathComposition>;
        this.persistComposition = () => {
            if (!isComposition || crossBlockComposition || inlineMathComposition || !compositionSnapshot?.html ||
                !this.element.contains(compositionSnapshot.element)) {
                return;
            }
            // 仅序列化副本，不重绘候选文本或移动原生光标；结束或取消组合时继续提交后续差异。
            const element = compositionSnapshot.element;
            const html = element.outerHTML;
            updateTransaction(protyle, element.cloneNode(true) as HTMLElement, compositionSnapshot.html);
            compositionSnapshot.html = html;
            this.lastHTMLs[element.getAttribute("data-node-id")] = html;
        };
        this.element.addEventListener("focusout", () => {
            // 等待同一轮原生结束事件，焦点仍在编辑器内部时不提前保存候选内容。
            queueMicrotask(() => {
                if (!this.element.contains(this.element.ownerDocument.activeElement)) {
                    this.persistComposition?.();
                }
            });
        });
        const isAfterInlineMath = (range: Range) => {
            let previousNode: Node;
            if (range.startContainer.nodeType === Node.TEXT_NODE) {
                if (!/^[\n\u200B\uFEFF]*$/.test(range.startContainer.textContent.slice(0, range.startOffset))) {
                    return false;
                }
                previousNode = range.startContainer.previousSibling;
            } else {
                previousNode = range.startContainer.childNodes[range.startOffset - 1];
            }
            return previousNode?.nodeType === Node.ELEMENT_NODE &&
                (previousNode as Element).getAttribute("data-type")?.split(" ").includes("inline-math");
        };
        this.element.addEventListener("compositionstart", (event) => {
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            hideElements(["toolbar"], protyle);
            this.persistComposition?.();
            isComposition = true;
            compositionInputText = "";
            recoveredComposition = false;
            compositionSnapshot = undefined;
            crossBlockComposition = undefined;
            inlineMathComposition?.(false);
            inlineMathComposition = undefined;
            // 微软双拼由于 focusByRange 导致无法输入文字，因此不再 keydown 中记录了，但 keyup 会记录拼音字符，因此使用 isComposition 阻止 keyup 记录。
            // 但搜狗输入法选中后继续输入不走 keydown，isComposition 阻止了 keyup 记录，因此需在此记录。
            const range = getEditorRange(protyle.wysiwyg.element);
            const nodeElement = hasClosestBlock(range.startContainer);
            let pendingDeletion: ICompositionDeletion;
            this.pendingInputTimeouts.forEach((task, timeout) => {
                if (range.collapsed && nodeElement && task.deletion?.block === nodeElement) {
                    // 原生补全先删词再组合输入，将删除并入本次组合，保留删除前快照并停用旧选区。
                    clearTimeout(timeout);
                    this.pendingInputTimeouts.delete(timeout);
                    if (this.inputTimeout === timeout) {
                        this.inputTimeout = undefined;
                    }
                    pendingDeletion = task.deletion;
                }
            });
            const selectionModeElement = getBlockSelectionModeElement(protyle.wysiwyg.element);
            if (selectionModeElement) {
                clearBlockSelectionMode(protyle.wysiwyg.element, true);
                countBlockWord([], protyle);
            }
            if (nodeElement) {
                const startCell = hasClosestByTag(range.startContainer, "TD") || hasClosestByTag(range.startContainer, "TH");
                // Windows 文本建议可能先删除词尾空格，也可能直接选中空格再用标点替换。
                const replacingSpace = isWindows() && (pendingDeletion?.space || isSingleSpace(range));
                const hasRetainedText = isIOSDevice() || replacingSpace ? captureCompositionText(
                    startCell || getContenteditableElement(nodeElement, range.startContainer), range,
                    replacingSpace ? /^[.?!]$/ : undefined) : undefined;
                if (startCell && !isAfterInlineMath(range)) {
                    compositionRange = {
                        cell: startCell as HTMLElement,
                        offset: getSelectionOffset(startCell, nodeElement, range).start,
                        hasRetainedText,
                    };
                } else {
                    compositionRange = {range: range.cloneRange(), hasRetainedText};
                }
            } else {
                compositionRange = undefined;
            }
            const endElement = hasClosestBlock(range.endContainer);
            if (!isMac() && nodeElement && endElement && nodeElement !== endElement) {
                crossBlockComposition = prepareCrossBlockComposition(
                    protyle, range, nodeElement, endElement);
            }
            if ((selectionModeElement || !isMac()) && nodeElement && !crossBlockComposition && !pendingDeletion) {
                setInsertWbrHTML(nodeElement, range, protyle);
            }
            if (nodeElement && !crossBlockComposition) {
                const id = nodeElement.getAttribute("data-node-id");
                const html = this.lastHTMLs[id] || nodeElement.outerHTML;
                this.lastHTMLs[id] = html;
                compositionSnapshot = {
                    element: nodeElement,
                    html,
                };
                if (!isIOSDevice()) {
                    inlineMathComposition = prepareInlineMathComposition(range);
                }
            }
            event.stopPropagation();
        });

        this.element.addEventListener("input", () => {
            crossBlockComposition?.preservePreview();
        });

        this.element.addEventListener("compositionend", async (event: InputEvent) => {
            event.stopPropagation();
            if (getAVTemplateInteractiveElement(event.target)) {
                return;
            }
            // 已提交的文本会沿普通输入链路保存，迟到的结束事件不能再次提交或恢复旧光标。
            if (recoveredComposition) {
                return;
            }
            compositionSnapshot = undefined;
            const restoredInlineMath = inlineMathComposition?.(!!event.data, true);
            inlineMathComposition = undefined;
            if (restoredInlineMath) {
                isComposition = false;
                compositionRange = undefined;
                return;
            }
            if (crossBlockComposition) {
                const currentComposition = crossBlockComposition;
                beforeInputCompositionHandled = false;
                compositionRange = undefined;
                const compositionText = event.data || "";
                currentComposition.update(compositionText);
                const range = getEditorRange(this.element);
                const blockElement = hasClosestBlock(range.startContainer);
                if (currentComposition.preventNativeInput && compositionText !== "" && blockElement) {
                    this.escapeInline(protyle, range, event);
                }
                try {
                    await currentComposition.complete(compositionText !== "", range);
                } finally {
                    crossBlockComposition = undefined;
                    isComposition = false;
                }
                return;
            }
            isComposition = false;
            if (beforeInputCompositionHandled) {
                beforeInputCompositionHandled = false;
                compositionRange = undefined;
                return;
            }
            const range = getEditorRange(this.element);
            const blockElement = hasClosestBlock(range.startContainer);
            if (!blockElement) {
                return;
            }
            // 空结束事件也可能已提交 iOS 括号或 Windows 标点，确认文本和光标后再按正常输入提交。
            const retained = !event.data && compositionRange?.hasRetainedText?.(range);
            const refBracketText = event.data || (retained &&
                /^[【】]{1,2}$/.test(compositionInputText) ? compositionInputText : "");
            if ("" !== event.data || refBracketText || (retained && isWindows())) {
                compositionRange = undefined;
                this.escapeInline(protyle, range, event);
                if (protyle.hint.handleRefBracketInput(protyle, range, refBracketText)) {
                    return;
                }
                // 小鹤音形 ;k 不能使用 setTimeout;
                // wysiwyg.element contenteditable 为 false 时，连拼 needRender 必须为 false
                // hr 渲染；任务列表、粗体、数学公示结尾 needRender 必须为 true
                void this.runInput(() => input(protyle, blockElement, range, true));
            } else {
                const id = blockElement.getAttribute("data-node-id");
                if (protyle.wysiwyg.lastHTMLs[id]) {
                    // https://github.com/siyuan-note/siyuan/issues/4604
                    updateTransaction(protyle, blockElement, protyle.wysiwyg.lastHTMLs[id]);
                }
                // https://github.com/siyuan-note/siyuan/issues/17584
                // iOS 的空结束事件若保留了输入文字及其末尾光标，不再恢复到输入前的位置。
                if (compositionRange && !retained) {
                    if ("range" in compositionRange) {
                        // https://github.com/siyuan-note/siyuan/issues/14667
                        if (this.element.contains(compositionRange.range.startContainer)) {
                            focusByRange(compositionRange.range);
                        }
                    } else {
                        const selection = getSelection();
                        if (selection.rangeCount > 0) {
                            const afterRange = selection.getRangeAt(0);
                            const currentCell = hasClosestByTag(afterRange.startContainer, "TD") ||
                                hasClosestByTag(afterRange.startContainer, "TH");
                            if (!currentCell || currentCell !== compositionRange.cell) {
                                focusByOffset(compositionRange.cell, compositionRange.offset, compositionRange.offset);
                            }
                        } else {
                            focusByOffset(compositionRange.cell, compositionRange.offset, compositionRange.offset);
                        }
                    }
                }
                compositionRange = undefined;
            }
        });

        this.element.addEventListener("beforeinput", async (event: InputEvent) => {
            recordNativeInputUndo(event, this.element, this.lastHTMLs, isComposition);
            if (!event.isComposing && !isComposition &&
                (event.inputType.startsWith("insert") || event.inputType.startsWith("delete")) &&
                getSelection().rangeCount > 0) {
                prepareInlineElementBoundaryMutation(getSelection().getRangeAt(0));
            }
            if (!event.isComposing && ["deleteContentBackward", "deleteContentForward"].includes(event.inputType) &&
                !getBlockSelectionModeElement(this.element) && !this.element.querySelector(".protyle-wysiwyg--select") &&
                isTabTextBoundary(getEditorRange(this.element), event.inputType === "deleteContentBackward")) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (!isComposition && protyle.hint.handleRefBracketBeforeInput(protyle, event)) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.target === this.element &&
                (event.inputType === "historyUndo" || event.inputType === "historyRedo")) {
                event.preventDefault();
                return;
            }
            const calloutTitleElement = hasClosestByClassName(event.target as Node, "callout-title");
            if (calloutTitleElement &&
                (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak")) {
                const blockElement = hasClosestBlock(calloutTitleElement);
                if (blockElement) {
                    if (blockElement.dataset.type === "NodeCallout") {
                        enterCalloutBody(protyle, blockElement);
                    } else {
                        focusBlock(calloutTitleElement.closest(".tab-item") || blockElement);
                    }
                }
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            const unidentifiedState = isInAndroid() ? takeMobileUnidentifiedKeyState() : undefined;
            if (event.inputType === "deleteContentBackward" && unidentifiedState) {
                unidentifiedState.placeholder?.remove();
                focusByRange(unidentifiedState.range);
                const keydownEvent = new KeyboardEvent("keydown", {
                    key: "Backspace",
                    code: "Backspace",
                    bubbles: true,
                    cancelable: true,
                });
                this.element.dispatchEvent(keydownEvent);
                if (keydownEvent.defaultPrevented) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }
            // 部分软键盘只发送 beforeinput，Android 已转发的退格由 keydown 处理。
            if (calloutTitleElement && !unidentifiedState && !isComposition && !event.isComposing &&
                event.inputType === "deleteContentBackward" &&
                removeEmptyCallout(protyle, calloutTitleElement, getEditorRange(this.element))) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (crossBlockComposition && isComposition &&
                ["insertText", "insertReplacementText", "insertCompositionText"].includes(event.inputType)) {
                if (crossBlockComposition.preventNativeInput) {
                    event.preventDefault();
                    event.stopPropagation();
                }
                crossBlockComposition.update(event.data || "");
                return;
            }
            const multilineText = isMac() && event.cancelable ?
                getMultilineInputText(event.inputType, event.data) : undefined;
            if (multilineText !== undefined) {
                const selection = getSelection();
                if (selection.rangeCount > 0) {
                    let range = selection.getRangeAt(0);
                    const targetRange = event.getTargetRanges()[0];
                    if (targetRange && this.element.contains(targetRange.startContainer) &&
                        this.element.contains(targetRange.endContainer)) {
                        range = document.createRange();
                        range.setStart(targetRange.startContainer, targetRange.startOffset);
                        range.setEnd(targetRange.endContainer, targetRange.endOffset);
                        selection.removeAllRanges();
                        selection.addRange(range);
                    }
                    const blockElement = hasClosestBlock(range.startContainer) as HTMLElement;
                    if (blockElement && getContenteditableElement(blockElement)) {
                        event.preventDefault();
                        event.stopPropagation();
                        lineBreakUndoContext = undefined;
                        if (event.isComposing || isComposition) {
                            beforeInputCompositionHandled = true;
                        }
                        beforePaste(protyle, blockElement);
                        await paste(protyle, {
                            textHTML: "",
                            textPlain: multilineText,
                            target: event.target as HTMLElement,
                        });
                        return;
                    }
                }
            }
            if (!isComposition) {
                beforeBlockquoteInput(protyle, event);
            }
            const selection = getSelection();
            lineBreakUndoContext = !event.defaultPrevented && event.inputType === "insertLineBreak" &&
            selection.rangeCount > 0 ?
                getUndoFocusContext(protyle.wysiwyg.element, selection.getRangeAt(0)) : undefined;
            forwardDeleteUndoContext = !event.defaultPrevented && event.inputType === "deleteContentForward" &&
            selection.rangeCount > 0 && selection.getRangeAt(0).collapsed ?
                getUndoFocusContext(protyle.wysiwyg.element, selection.getRangeAt(0)) : undefined;
            // input 触发时空格已经删除，需在这里检查原生替换范围。
            windowsSpaceDeletion = undefined;
            if (!event.defaultPrevented && !isComposition && !event.isComposing && selection.rangeCount > 0 &&
                ["deleteContentBackward", "deleteContentForward"].includes(event.inputType) && isWindows()) {
                const target = event.getTargetRanges()[0] || selection.getRangeAt(0);
                if (isSingleSpace(target)) {
                    windowsSpaceDeletion = hasClosestBlock(target.startContainer) || undefined;
                }
            }
            if (event.defaultPrevented || !isTextInputType(event.inputType, event.data) ||
                selection.rangeCount === 0) {
                return;
            }
            const range = selection.getRangeAt(0);
            if (range.collapsed) {
                return;
            }
            const blockRanges = getBlockRanges(protyle.wysiwyg.element, range);
            const startElement = blockRanges[0]?.blockElement || hasClosestBlock(range.startContainer);
            const endElement = blockRanges[blockRanges.length - 1]?.blockElement || hasClosestBlock(range.endContainer);
            if (!startElement || !endElement || startElement === endElement) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (event.isComposing || isComposition) {
                beforeInputCompositionHandled = true;
            }
            await removeCrossBlockRange(protyle, range, startElement, endElement, false, {
                event: /^\d{1}$/.test(event.data) ? undefined : event,
                text: event.data,
            });
        });

        this.element.addEventListener("input", (event: InputEvent) => {
            const deletedSpaceBlock = windowsSpaceDeletion;
            windowsSpaceDeletion = undefined;
            const undoContext = event.inputType === "insertLineBreak" ? lineBreakUndoContext :
                event.inputType === "deleteContentForward" ? forwardDeleteUndoContext : undefined;
            let inputOperations: Parameters<typeof input>[5];
            if (undoContext) {
                inputOperations = {
                    doOperations: [],
                    undoOperations: [],
                    undoContext,
                };
            }
            lineBreakUndoContext = undefined;
            forwardDeleteUndoContext = undefined;
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            hideElements(["toolbar"], protyle);
            if (this.preventInput) {
                event.stopPropagation();
                return;
            }
            const target = event.target as HTMLElement;
            if (target.tagName === "VIDEO" || target.tagName === "AUDIO" || event.inputType === "historyRedo") {
                return;
            }
            if (event.inputType === "historyUndo") {
                /// #if !BROWSER
                ipcRenderer.send(Constants.SIYUAN_CMD, "redo");
                /// #endif
                window.siyuan.menus.menu.remove();
                return;
            }
            if ([":", "(", "【", "（", "[", "{", "「", "『", "#", "/", "、"].includes(event.data)) {
                protyle.hint.enableExtend = true;
            }
            // 输入法可能暂时清空选区或把光标放到编辑器根节点，候选更新不能触发选区修复。
            if (event.isComposing || (isComposition && !isCommittedTextInput(event))) {
                if (event.data !== null) {
                    compositionInputText = event.data;
                }
                return;
            }
            const range = getEditorRange(this.element);
            const blockElement = hasClosestBlock(range.startContainer);
            if (!blockElement) {
                return;
            }
            // 输入可能改变列宽，隐藏已有调整线，待鼠标重新命中列边界后定位。
            blockElement.closest(".table")?.querySelector(".table__resize")?.setAttribute("style", "display:none");
            // 外接键盘的结束事件可能缺失，收到明确提交的文本后恢复输入处理。
            // 跨块组合由其独立事务完成，不能在这里拆开提交。
            if (isComposition && !crossBlockComposition && isCommittedTextInput(event)) {
                inlineMathComposition?.(true);
                inlineMathComposition = undefined;
                isComposition = false;
                recoveredComposition = true;
                beforeInputCompositionHandled = false;
                compositionRange = undefined;
                if (compositionSnapshot?.html && this.element.contains(compositionSnapshot.element)) {
                    if (compositionSnapshot.element === blockElement) {
                        this.lastHTMLs[blockElement.getAttribute("data-node-id")] = compositionSnapshot.html;
                    } else {
                        updateTransaction(protyle, compositionSnapshot.element, compositionSnapshot.html);
                    }
                }
                compositionSnapshot = undefined;
            }
            if (event.isComposing || isComposition ||
                // https://github.com/siyuan-note/siyuan/issues/337 编辑器内容拖拽问题
                event.inputType === "deleteByDrag" || event.inputType === "insertFromDrop"
            ) {
                return;
            }
            this.escapeInline(protyle, range, event);
            if (protyle.hint.handleRefBracketInput(protyle, range, event.data)) {
                event.stopPropagation();
                return;
            }

            // 原生输入结束后立即恢复各段折行，避免延迟解析前绘制出临时的整段换行。
            normalizeInlineElementBoundaries(this.element);
            renderLongTextRuns(this.element);
            if ((/^\d{1}$/.test(event.data) || event.data === "‘" || event.data === "“" ||
                // 百度输入法中文反双引号 https://github.com/siyuan-note/siyuan/issues/9686
                event.data === "”" ||
                event.data === "「")) {
                // 搜狗拼音数字后面句号变为点；Mac 反向双引号无法输入
                this.scheduleInput(() => input(protyle, blockElement, range, true));
            } else {
                if (isMac() && event.data === "【】") {
                    this.scheduleInput(() => input(protyle, blockElement, range, true, event),
                        Constants.TIMEOUT_INPUT, false);
                } else {
                    // Windows 替换空格时也可能向前删除，普通 Delete 仍由原任务独立处理。
                    const space = deletedSpaceBlock === blockElement;
                    const mergeDeletion = event.inputType === "deleteContentBackward" ||
                        (event.inputType === "deleteContentForward" && space);
                    this.scheduleInput(() => input(protyle, blockElement, range, true, event,
                        inputOperations), 0, true, mergeDeletion ? {block: blockElement, space} : undefined);
                }
            }
            event.stopPropagation();
        });

        this.element.addEventListener("keyup", (event) => {
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            if (event.isComposing || isComposition) {
                return;
            }
            const range = getEditorRange(this.element).cloneRange();
            const nodeElement = hasClosestBlock(range.startContainer);
            const isArrowFromOutsideAV = arrowStartElement && !arrowStartElement.classList.contains("av");
            if (event.key.startsWith("Arrow")) {
                arrowStartElement = undefined;
            }

            if (getBlockSelectionModeElement(this.element)) {
                // 块选择模式使用块统计，避免松开按键后被光标所在的文本选区统计覆盖。
                this.preventKeyup = false;
                event.stopPropagation();
                return;
            }

            if (!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.isComposing &&
                event.key.startsWith("Arrow") && shouldRunAVKeyupFallback(this.preventKeyup,
                    !!isArrowFromOutsideAV) &&
                nodeElement && nodeElement.classList.contains("av") &&
                !nodeElement.classList.contains("protyle-wysiwyg--select") &&
                hasClosestByClassName(range.startContainer, "av__cursor") &&
                focusAVByArrow(protyle, nodeElement, event.key)) {
                event.stopPropagation();
                return;
            }

            if (event.key !== "PageUp" && event.key !== "PageDown" && event.key !== "Home" && event.key !== "End" &&
                event.key.indexOf("Arrow") === -1 && event.key !== "Escape" && event.key !== "Shift" &&
                event.key !== "Meta" && event.key !== "Alt" && event.key !== "Control" && event.key !== "CapsLock" &&
                !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey &&
                !/^F\d{1,2}$/.test(event.key)) {
                // 搜狗输入法不走 keydown，没有选中字符后不走 compositionstart，需重新记录历史状态
                if (!isMac() && nodeElement &&
                    // 微软双拼 keyup 会记录拼音字符，因此在 compositionstart 记录
                    !isComposition &&
                    (typeof protyle.wysiwyg.lastHTMLs[nodeElement.getAttribute("data-node-id")] === "undefined" || range.toString() !== "" || !this.preventKeyup)) {
                    setInsertWbrHTML(nodeElement, range, protyle);
                }
                this.preventKeyup = false;
                return;
            }

            // 需放在 lastHTMLs 后，否则 https://github.com/siyuan-note/siyuan/issues/4388
            if (this.preventKeyup) {
                this.preventKeyup = false;
                return;
            }

            if ((event.shiftKey || isOnlyMeta(event)) && !event.isComposing && range.toString() !== "" &&
                window.siyuan.menus.menu.element.classList.contains("fn__none")) {
                // 工具栏
                protyle.toolbar.render(protyle, range);
                countSelectWord(range, protyle);
            }

            if (event.eventPhase !== 3 && !event.shiftKey && (event.key.indexOf("Arrow") > -1 || event.key === "Home" || event.key === "End" || event.key === "PageUp" || event.key === "PageDown") && !event.isComposing) {
                if (nodeElement && protyle.hint.element.classList.contains("fn__none") &&
                    window.siyuan.menus.menu.element.classList.contains("fn__none")) {
                    clearSelect(["img", "av"], protyle.wysiwyg.element);
                    this.setEmptyOutline(protyle, nodeElement);
                    if (range.toString() === "" && !nodeElement.classList.contains("protyle-wysiwyg--select")) {
                        countSelectWord(range, protyle);
                    }
                    if (protyle.breadcrumb) {
                        const indentElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="indent"]');
                        if (indentElement) {
                            const outdentElement = protyle.breadcrumb.element.parentElement.querySelector('[data-type="outdent"]');
                            if (nodeElement.parentElement.classList.contains("li")) {
                                indentElement.removeAttribute("disabled");
                                outdentElement.removeAttribute("disabled");
                            } else {
                                indentElement.setAttribute("disabled", "true");
                                outdentElement.setAttribute("disabled", "true");
                            }
                        }
                    }
                }
                event.stopPropagation();
            }

            // 按下方向键后块高亮跟随光标移动 https://github.com/siyuan-note/siyuan/issues/8918
            if ((event.key === "ArrowLeft" || event.key === "ArrowRight") &&
                nodeElement && !nodeElement.classList.contains("protyle-wysiwyg--select")) {
                const selectElements = Array.from(protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select"));
                let containRange = false;
                selectElements.find(item => {
                    if (item.contains(range.startContainer)) {
                        containRange = true;
                        return true;
                    }
                });
                if (!containRange && selectElements.length > 0) {
                    selectElements.forEach(item => {
                        item.classList.remove("protyle-wysiwyg--select");
                    });
                    nodeElement.classList.add("protyle-wysiwyg--select");
                }
            }
        });

        this.element.addEventListener("dblclick", (event: MouseEvent) => {
            if ((event.target as HTMLElement).closest('[data-document-title="true"]')) {
                event.stopPropagation();
                return;
            }
            if (protyle.toolbar.isMultiSelectMode()) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (getAVTemplateInteractiveElement(event.target)) {
                event.stopPropagation();
                return;
            }
            const target = event.target as HTMLElement;
            /// #if MOBILE
            if (shouldUseNativeTextMenu(target, this.element) && !isAndroidTouchDoubleClick(event)) {
                protyle.toolbar.subElement.classList.add("fn__none");
                return;
            }
            /// #endif
            if (!protyle.disabled && target.classList.contains("av__widthdrag")) {
                const blockElement = hasClosestBlock(target) as HTMLElement;
                const columnID = target.parentElement?.getAttribute("data-col-id");
                if (blockElement && columnID) {
                    autoFitAVColumns(protyle, blockElement, [columnID]);
                }
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            // 双击超级块拖拽手柄，均分所有列宽
            if (!protyle.disabled && target.classList.contains("sb__resize")) {
                const doOperations: IOperation[] = [];
                const undoOperations: IOperation[] = [];
                Array.from(target.parentElement.children).forEach((item: HTMLElement) => {
                    // 没有任何子块设过 width，无需重置
                    if (!item.style.width && !item.style.flex) {
                        return;
                    }
                    if (!item.style.width && !item.style.flex) {
                        return;
                    }
                    const oldHTML = item.outerHTML;
                    item.style.width = "";
                    item.style.flex = "";
                    const id = item.getAttribute("data-node-id");
                    doOperations.push({action: "update", id, data: item.outerHTML});
                    undoOperations.push({action: "update", id, data: oldHTML});
                });

                if (doOperations.length > 0) {
                    transaction(protyle, doOperations, undoOperations);
                }
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            if (target.tagName === "IMG" && !target.classList.contains("emoji") &&
                !target.closest('[data-subtype="plantuml"]')) {
                previewDocImage((event.target as HTMLElement).getAttribute("src"), protyle.block.rootID,
                    target.getAttribute(Constants.CUSTOM_SY_LIVE_PHOTO) === "1" ?
                        target.getAttribute(Constants.CUSTOM_SY_LIVE_PHOTO_VIDEO) || "" : "", target);
                return;
            }
            // https://github.com/siyuan-note/siyuan/issues/12691
            const diagramElement = getDiagramBlock(hasClosestBlock(target) as HTMLElement);
            if (diagramElement) {
                if (handleMermaidLink(protyle.app, event)) {
                    return;
                }
                previewDiagram(diagramElement);
                event.stopPropagation();
                event.preventDefault();
                return;
            }
            /// #if MOBILE
            const wordSelection = getMobileWordSelection(target);
            if (wordSelection && !isAndroidWordSelectionPending(wordSelection.nodeElement)) {
                const {nodeElement, range} = wordSelection;
                if (isAndroidTouchDoubleClick(event)) {
                    androidWordBlock = nodeElement;
                }
                protyle.toolbar.range = androidWordBlock && window.JSAndroid?.prepareWordSelection ? range :
                    expandAndroidWordSelection(nodeElement) || range;
                contentMenu(protyle, nodeElement);
            }
            /// #endif
        });
        let mobileBlur = false;
        this.element.addEventListener("click", (event: MouseEvent & { target: HTMLElement }) => {
            const mouseDownWithMeta = this.mouseDownWithMeta;
            this.mouseDownWithMeta = false;
            if (protyle.toolbar.isMultiSelectMode()) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (handleFlashcardV2Badge(event, protyle)) {
                return;
            }
            /// #if MOBILE
            if (hasClosestByClassName(event.target, "protyle-attr--refcount") && commonClick(event, protyle)) {
                mobileBlur = true;
                return;
            }
            /// #endif
            const action = hasClosestByClassName(event.target, "protyle-action");
            const actionElement = action && !action.closest(".table__cell-rich") && action;
            const openListItemAttrByShift = shouldOpenListItemAttr(event.shiftKey, protyle.disabled, actionElement);
            const shiftAssetElement = hasClosestByAttribute(event.target, "data-type", "file-annotation-ref") ||
                hasClosestByAttribute(event.target, "data-type", "a") ||
                hasClosestByClassName(event.target, "av__celltext--url");
            const shiftAssetLink = shiftAssetElement ? shiftAssetElement.getAttribute("data-id") ||
                shiftAssetElement.getAttribute("data-href") || shiftAssetElement.dataset.url ||
                (shiftAssetElement.classList.contains("av__celltext--url") ? shiftAssetElement.textContent.trim() : "") : "";
            const shiftOpenAsset = event.shiftKey && shiftAssetLink.startsWith("assets/");
            if (event.shiftKey && !openListItemAttrByShift && !shiftOpenAsset) {
                const selection = getSelection();
                const focusElement = selection.focusNode && hasClosestBlock(selection.focusNode) as HTMLElement;
                // mousedown 未命中块间空白时，浏览器会先生成跨块文字选区，在 click 阶段将其转换为块选区
                // https://github.com/siyuan-note/siyuan/issues/11960
                if (focusElement && this.selectByShiftClick(protyle, event, focusElement)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }
            if (this.preventClick) {
                this.preventClick = false;
                return;
            }
            const richCell = event.target.closest<HTMLTableCellElement>("th, td");
            if (richCell && this.tableControl?.getSelectedCells().length > 1) {
                event.preventDefault();
                return;
            }
            if (richCell && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !protyle.disabled &&
                richCell.closest(".protyle-wysiwyg") === this.element &&
                !event.target.closest("a, [data-type~='block-ref'], [data-type~='a'], img")) {
                event.preventDefault();
                void import("../render/tableCellRichEditor").then(module => module.openTableCellRichEditor(protyle, richCell,
                    undefined, {x: event.clientX, y: event.clientY, target: event.target}));
                return;
            }
            if (areProtylePluginExtensionsEnabled(protyle)) {
                forEachPluginSubscriber("click-editorcontent", eventBus => {
                    eventBus.emit("click-editorcontent", {
                        protyle,
                        event
                    });
                });
            }
            const templateInteractiveElement = getAVTemplateInteractiveElement(event.target);
            if (templateInteractiveElement && !isAVTemplateLink(templateInteractiveElement)) {
                event.stopPropagation();
                return;
            }
            if (handleMermaidLink(protyle.app, event)) {
                return;
            }
            const ctrlIsPressed = isOnlyMeta(event);
            const backlinkBreadcrumbItemElement = hasClosestByClassName(event.target, "protyle-breadcrumb__item");
            if (backlinkBreadcrumbItemElement) {
                const breadcrumbId = backlinkBreadcrumbItemElement.getAttribute("data-id");
                /// #if !MOBILE
                if (breadcrumbId) {
                    if (ctrlIsPressed && !event.shiftKey && !event.altKey) {
                        checkFold(breadcrumbId, (zoomIn) => {
                            openFileById({
                                app: protyle.app,
                                id: breadcrumbId,
                                action: zoomIn ? [Constants.CB_GET_FOCUS, Constants.CB_GET_ALL] : [Constants.CB_GET_FOCUS, Constants.CB_GET_CONTEXT],
                                zoomIn
                            });
                        });
                    } else {
                        loadBreadcrumb(protyle, backlinkBreadcrumbItemElement);
                    }
                } else {
                    // 引用标题时的更多加载
                    getBacklinkHeadingMore(backlinkBreadcrumbItemElement);
                }
                /// #else
                if (breadcrumbId) {
                    loadBreadcrumb(protyle, backlinkBreadcrumbItemElement);
                }
                /// #endif
                event.stopPropagation();
                return;
            }

            this.setEmptyOutline(protyle, event.target);
            const tableElement = hasClosestByClassName(event.target, "table");
            this.element.querySelectorAll(".table").forEach(item => {
                if (item.tagName !== "DIV") {
                    return;
                }
                // 脑图等只读预览中的表格不携带选区控件。
                const tableSelectElement = item.querySelector(".table__select");
                if (!tableSelectElement) {
                    return;
                }
                if (!tableElement || item !== tableElement) {
                    tableSelectElement.removeAttribute("style");
                }
                if (tableElement && tableElement === item && tableSelectElement.getAttribute("style")) {
                    // 防止合并单元格的菜单消失
                    event.stopPropagation();
                }
            });
            if (tableElement && !protyle.disabled) {
                if (hasClosestByTag(event.target, "CAPTION")) {
                    updateTableTitle(protyle, tableElement);
                    return;
                }
            }
            // 数据库表头工具栏不涉及编辑器选区，提前处理，避免 getEditorRange 兜底聚焦编辑器时在移动端唤起软键盘
            if (hasClosestByClassName(event.target, "av__views") && avClick(protyle, event)) {
                return;
            }
            if (actionElement && shouldFoldEmbeddedListByAlt(event, protyle.disabled, actionElement)) {
                // 在读取编辑器选区前处理折叠，避免无选区时兜底聚焦文档顶部。
                toggleListFold(protyle, actionElement.parentElement.parentElement);
                hideElements(["gutter"], protyle);
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            const tagElement = hasClosestByAttribute(event.target, "data-type", "tag");
            if (tagElement && !event.shiftKey && !window.getSelection()?.toString()) {
                openTagTarget(protyle.app, getSemanticInlineVisibleText(tagElement), event);
                /// #if !MOBILE
                hideElements(["dialog"]);
                /// #endif
                return;
            }

            const preRef = hasClosestByAttribute(event.target, "data-type", "pre-block-ref");
            if (preRef && !protyle.disabled && !window.getSelection()?.toString()) {
                event.preventDefault();
                event.stopPropagation();
                hideElements(["hint", "toolbar"], protyle);
                openPreBlockRef(protyle, preRef);
                return;
            }
            const range = getEditorRange(this.element);
            const resumeBlockHint = !protyle.hint.element.classList.contains("fn__none") &&
                Constants.BLOCK_HINT_KEYS.includes(protyle.hint.splitChar);
            // 面包屑定位，需至于前，否则 return 的元素就无法进行面包屑定位
            if (protyle.options.render.breadcrumb) {
                protyle.breadcrumb.render(protyle, false, hasClosestBlock(range.startContainer));
            }
            // https://github.com/siyuan-note/siyuan/issues/12317
            if (range.startContainer.nodeType !== 3 &&
                (range.startContainer as Element).classList.contains("protyle-action") &&
                range.startContainer.parentElement.classList.contains("code-block")) {
                setFirstNodeRange(range.startContainer.parentElement.querySelector(".hljs").lastElementChild, range);
            }
            // 需放在嵌入块之前，否则嵌入块内的引用、链接、pdf 双链无法点击打开 https://ld246.com/article/1630479789513
            const templateLinkElement = templateInteractiveElement &&
            isAVTemplateLink(templateInteractiveElement) ? templateInteractiveElement : undefined;
            const aElement = hasClosestByAttribute(event.target, "data-type", "a") ||
                hasClosestByClassName(event.target, "av__celltext--url") ||   // 数据库中资源文件、链接、电话、邮箱单元格
                templateLinkElement;
            let aLink = aElement ? (aElement.getAttribute("data-href") ||
                (templateLinkElement ? aElement.getAttribute("href") : "") || "") : "";
            if (aElement && !aLink && aElement.classList.contains("av__celltext--url")) {
                aLink = aElement.textContent.trim();
                if (aElement.dataset.type === "phone") {
                    aLink = "tel:" + aLink;
                } else if (aElement.dataset.type === "email") {
                    aLink = "mailto:" + aLink;
                } else if (aElement.classList.contains("b3-chip")) {
                    aLink = aElement.dataset.url;
                }
            }

            const blockRefElement = hasClosestByAttribute(event.target, "data-type", "block-ref");
            const siyuanURIInfo = aLink.startsWith("siyuan://blocks/") ? parseSiYuanUriInfo(aLink) : undefined;
            if (siyuanURIInfo?.avItemID && (range.toString() === "" || event.shiftKey)) {
                event.stopPropagation();
                event.preventDefault();
                hideElements(["dialog", "toolbar"], protyle);
                processSiYuanUri(protyle.app, aLink);
                return;
            }
            if (blockRefElement || aLink.startsWith("siyuan://blocks/")) {
                event.stopPropagation();
                event.preventDefault();
                hideElements(["dialog", "toolbar"], protyle);
                if (range.toString() === "" || event.shiftKey) {
                    let refBlockId: string;
                    if (blockRefElement) {
                        refBlockId = blockRefElement.getAttribute("data-id");
                    } else if (aElement) {
                        refBlockId = aLink.substring(16, 38);
                    }
                    /// #if MOBILE
                    // 闪卡复习会遮住主编辑器，在当前抽屉中查看引用，关闭后仍可继续复习。
                    if (protyle.element.closest("[data-flashcard-source-editor], [data-flashcard-inline-editor]")) {
                        mobileBlur = true;
                        void openMobileReference(protyle, refBlockId);
                        return;
                    }
                    /// #endif
                    checkReferenceFold(refBlockId, (zoomIn, action, isRoot) => {
                        // 块引用跳转后需要短暂高亮目标块 https://github.com/siyuan-note/siyuan/issues/11542
                        if (!isRoot) {
                            action.push(Constants.CB_GET_HL);
                        }
                        /// #if MOBILE
                        mobileBlur = true;
                        activeBlur();
                        openMobileFileById(protyle.app, refBlockId, zoomIn ? [Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL], "start");
                        /// #else
                        if (event.shiftKey) {
                            openFileById({
                                app: protyle.app,
                                id: refBlockId,
                                position: "bottom",
                                action,
                                zoomIn,
                                scrollPosition: "start"
                            });
                            window.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
                        } else if (event.altKey) {
                            openFileById({
                                app: protyle.app,
                                id: refBlockId,
                                position: "right",
                                action,
                                zoomIn,
                                scrollPosition: "start"
                            });
                        } else if (ctrlIsPressed) {
                            openFileById({
                                app: protyle.app,
                                id: refBlockId,
                                keepCursor: true,
                                action: zoomIn ? [Constants.CB_GET_HL, Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL],
                                zoomIn,
                                scrollPosition: "start"
                            });
                        } else {
                            openFileById({
                                app: protyle.app,
                                id: refBlockId,
                                action,
                                zoomIn,
                                scrollPosition: "start"
                            });
                        }
                        /// #endif
                    });
                    /// #if !MOBILE
                    if (protyle.model) {
                        // 打开双链需记录到后退中 https://github.com/siyuan-note/insider/issues/801
                        let blockElement: HTMLElement | false;
                        if (blockRefElement) {
                            blockElement = hasClosestBlock(blockRefElement);
                        } else if (aElement) {
                            blockElement = hasClosestBlock(aElement);
                        }
                        if (blockElement) {
                            pushBack(protyle, getEditorRange(this.element), blockElement);
                        }
                    }
                    /// #endif
                    return;
                }
            }
            /// #if MOBILE
            // https://github.com/siyuan-note/siyuan/issues/10513
            const virtualRefElement = hasClosestByAttribute(event.target, "data-type", "virtual-block-ref");
            if (virtualRefElement && range.toString() === "") {
                event.stopPropagation();
                event.preventDefault();
                const virtualRefParam: { anchor: string, notebook?: string } = {
                    anchor: virtualRefElement.textContent,
                };
                if (isEncryptedBox(protyle.notebookId)) {
                    virtualRefParam.notebook = protyle.notebookId;
                }
                fetchPost("/api/block/getBlockDefIDsByRefText", virtualRefParam, (response) => {
                    const targetID = response.data?.refDefs?.[0]?.refID;
                    if (response.code !== 0 || !targetID) {
                        return;
                    }
                    checkReferenceFold(targetID, (zoomIn) => {
                        mobileBlur = true;
                        activeBlur();
                        openMobileFileById(protyle.app, targetID, zoomIn ? [Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL], "start");
                    });
                });
                return;
            }
            /// #endif

            const fileElement = hasClosestByAttribute(event.target, "data-type", "file-annotation-ref");
            if (fileElement && range.toString() === "") {
                event.stopPropagation();
                event.preventDefault();
                openLink(protyle.app, fileElement.getAttribute("data-id"), event, ctrlIsPressed);
                return;
            }

            if (aElement &&
                // https://github.com/siyuan-note/siyuan/issues/11980
                (event.shiftKey || range.toString() === "") &&
                // 如果aLink 为空时，当 data-type="a inline-math" 可继续后续操作
                aLink) {
                event.stopPropagation();
                event.preventDefault();
                openLink(protyle.app, aLink, event, ctrlIsPressed);
                return;
            }

            if (aElement && aElement.classList.contains("av__celltext--url") && !aLink) {
                let index = 0;
                Array.from(aElement.parentElement.children).find((item, i) => {
                    if (item === aElement) {
                        index = i;
                        return true;
                    }
                });
                editAssetItem({
                    protyle,
                    cellElements: [aElement.parentElement],
                    blockElement: hasClosestBlock(aElement) as HTMLElement,
                    content: aElement.getAttribute("data-url"),
                    type: "file",
                    name: aElement.getAttribute("data-name"),
                    index,
                    rect: aElement.getBoundingClientRect()
                });
                return;
            }

            if (window.siyuan.isPublish) {
                const passwordButtonElement = hasClosestByClassName(event.target, "protyle-password__button");
                if (passwordButtonElement) {
                    fetchPost("/api/filetree/authFilePublishAccess", {
                        id: passwordButtonElement.parentElement.parentElement.getAttribute("data-node-id"),
                        password: passwordButtonElement.parentElement.querySelector("input").value
                    }, (response) => {
                        if (response.msg) {
                            showMessage(response.msg);
                        } else {
                            reloadProtyle(protyle, true);
                            /// #if !MOBILE
                            getAllModels().outline.forEach(item => {
                                if (item.blockId === protyle.block.rootID) {
                                    const outlineParam: IObject = {
                                        id: item.blockId,
                                        preview: item.isPreview
                                    };
                                    if (isEncryptedBox(protyle.notebookId)) {
                                        outlineParam.notebook = protyle.notebookId;
                                    }
                                    fetchPost("/api/outline/getDocOutline", outlineParam, response => {
                                        item.update(response);
                                    });
                                }
                            });
                            /// #endif
                        }
                    });
                    event.stopPropagation();
                    return;
                }
            }

            const embedItemElement = hasClosestByClassName(event.target, "protyle-wysiwyg__embed");
            if (embedItemElement) {
                // Ctrl 或 Command 须在鼠标按下时已按住，避免划选文字后准备复制时触发跳转。
                if (event.shiftKey || event.altKey || ctrlIsPressed && mouseDownWithMeta && event.detail > 0) {
                    const embedId = embedItemElement.getAttribute("data-id");
                    checkFold(embedId, (zoomIn, action) => {
                        /// #if MOBILE
                        mobileBlur = true;
                        activeBlur();
                        openMobileFileById(protyle.app, embedId, zoomIn ? [Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT, Constants.CB_GET_ROOTSCROLL], "start");
                        /// #else
                        if (event.shiftKey) {
                            openFileById({
                                app: protyle.app,
                                id: embedId,
                                position: "bottom",
                                action,
                                zoomIn
                            });
                        } else if (event.altKey) {
                            openFileById({
                                app: protyle.app,
                                id: embedId,
                                position: "right",
                                action,
                                zoomIn
                            });
                        } else if (ctrlIsPressed) {
                            openFileById({
                                app: protyle.app,
                                id: embedId,
                                action: zoomIn ? [Constants.CB_GET_HL, Constants.CB_GET_ALL] : [Constants.CB_GET_HL, Constants.CB_GET_CONTEXT],
                                zoomIn,
                                keepCursor: true,
                            });
                        }
                        /// #endif
                    });
                    // https://github.com/siyuan-note/siyuan/issues/12585
                    if (!ctrlIsPressed) {
                        event.stopPropagation();
                        return;
                    }
                }
            }

            if (commonClick(event, protyle)) {
                return;
            }

            if (hasTopClosestByClassName(event.target, "protyle-action__copy")) {
                return;
            }

            const editElement = hasClosestByClassName(event.target, "protyle-action__edit");
            if (editElement && !protyle.disabled) {
                protyle.toolbar.showRender(protyle, editElement.parentElement.parentElement);
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            const openFloatElement = hasClosestByAttribute(event.target, "data-action", "openFloat");
            if (openFloatElement) {
                const id = openFloatElement.getAttribute("data-id");
                openEmbedBlock(protyle, openFloatElement, id);
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            const menuElement = hasClosestByClassName(event.target, "protyle-action__menu");
            if (menuElement) {
                toggleMenu({
                    target: menuElement,
                    build: (_menu, session) => {
                        if (!protyle.gutter) {
                            event.stopPropagation();
                            event.preventDefault();
                            return;
                        }
                        protyle.gutter.renderMenu(protyle, menuElement.parentElement.parentElement);
                        /// #if MOBILE
                        session.show(() => window.siyuan.menus.menu.fullscreen());
                        /// #else
                        const rect = menuElement.getBoundingClientRect();
                        session.show(() => window.siyuan.menus.menu.popup({
                            x: rect.left,
                            y: rect.top,
                            isLeft: true
                        }));
                        /// #endif

                    },
                });
            event.stopPropagation();
                event.preventDefault();
                return;
            }

            const reloadElement = hasClosestByClassName(event.target, "protyle-action__reload");
            if (reloadElement) {
                const embedReloadElement = isInEmbedBlock(reloadElement);
                if (embedReloadElement) {
                    embedReloadElement.removeAttribute("data-render");
                    blockRender(protyle, embedReloadElement);
                } else {
                    const blockElement = hasClosestBlock(reloadElement);
                    if (blockElement && blockElement.getAttribute("data-subtype") === "echarts") {
                        blockElement.removeAttribute("data-render");
                        chartRender(blockElement);
                    }
                }
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            const languageElement = hasClosestByClassName(event.target, "protyle-action__language");
            if (languageElement && !protyle.disabled && !ctrlIsPressed) {
                protyle.toolbar.showCodeLanguage(protyle, [languageElement]);
                event.stopPropagation();
                event.preventDefault();
                return;
            }

            // 需放在属性后，否则数学公式无法点击属性；需放在 action 后，否则嵌入块的的 action 无法打开；需放在嵌入块后，否则嵌入块中的数学公式会被打开
            const mathElement = hasClosestByAttribute(event.target, "data-subtype", "math");
            if (!event.shiftKey && !ctrlIsPressed && mathElement && !protyle.disabled &&
                (!isInAndroid() || isDirectMathClick(mathElement, event))) {
                protyle.toolbar.showRender(protyle, mathElement);
                event.stopPropagation();
                return;
            }

            if (actionElement) {
                const type = actionElement.parentElement.parentElement.getAttribute("data-type");
                if (type === "img" && !protyle.disabled) {
                    imgMenu(protyle, range, actionElement.parentElement.parentElement, {
                        clientX: event.clientX + 4,
                        clientY: event.clientY
                    });
                    event.stopPropagation();
                    return;
                } else if (actionElement.parentElement.classList.contains("li")) {
                    const actionId = actionElement.parentElement.getAttribute("data-node-id");
                    if (event.altKey && !protyle.disabled) {
                        // 展开/折叠当前层级的所有列表项
                        if (actionElement.parentElement.parentElement.classList.contains("protyle-wysiwyg")) {
                            // 缩放列表项 https://ld246.com/article/1653123034794
                            setFold(protyle, actionElement.parentElement);
                        } else {
                            toggleListFold(protyle, actionElement.parentElement.parentElement);
                        }
                        hideElements(["gutter"], protyle);
                    } else if (shouldOpenListItemAttr(event.shiftKey, protyle.disabled, actionElement)) {
                        openAttr(actionElement.parentElement, "bookmark", protyle);
                    } else if (ctrlIsPressed) {
                        if (!isInEmbedBlock(actionElement)) {
                            zoomOut({protyle, id: actionId});
                        }
                    } else {
                        if (actionElement.classList.contains("protyle-action--task")) {
                            if (!protyle.disabled) {
                                /// #if MOBILE
                                event.preventDefault();
                                if (document.getElementById("keyboardToolbar")?.classList.contains("fn__none")) {
                                    activeBlur(true);
                                }
                                /// #endif
                                toggleTaskListItem(protyle, actionElement.parentElement);
                            }
                        } else if (window.siyuan.config.editor.listItemDotNumberClickFocus && !isInEmbedBlock(actionElement)) {
                            if (protyle.block.showAll && protyle.block.id === actionId) {
                                enterBack(protyle, actionId);
                            } else {
                                zoomOut({protyle, id: actionId});
                            }
                        }
                    }
                    event.stopPropagation();
                    return;
                }
            }

            const selectElement = hasClosestByClassName(event.target, "hr") ||
                hasClosestByClassName(event.target, "iframe");
            if (!event.shiftKey && !ctrlIsPressed && selectElement) {
                selectElement.classList.add("protyle-wysiwyg--select");
                globalClickHideMenu(event.target);
                event.stopPropagation();
                return;
            }

            const imgElement = hasTopClosestByClassName(event.target, "img");
            if (!event.shiftKey && !ctrlIsPressed && imgElement) {
                imgElement.classList.add("img--select");
                const nextSibling = hasNextSibling(imgElement);
                if (nextSibling) {
                    if (nextSibling.textContent.startsWith(Constants.ZWSP)) {
                        range.setStart(nextSibling, 1);
                    } else {
                        range.setStart(nextSibling, 0);
                    }
                    range.collapse(true);
                    if (isMobile() && !protyle.disabled && canInput(nextSibling.nodeType === 3 ?
                        nextSibling.parentElement : nextSibling as HTMLElement)) {
                        // 恢复图片后的光标前隐藏普通底栏，避免底栏随软键盘弹起而上移。
                        notifyMobileKeyboardChange(true);
                    }
                    focusByRange(range);
                    // 需等待 range 更新再次进行渲染
                    if (protyle.options.render.breadcrumb) {
                        protyle.breadcrumb.render(protyle);
                    }
                }
                return;
            }

            const calloutIconElement = hasTopClosestByClassName(event.target, "callout-icon");
            if (!protyle.disabled && !event.shiftKey && !ctrlIsPressed && calloutIconElement) {
                const nodeElement = hasClosestBlock(calloutIconElement);
                if (nodeElement) {
                    const emojiRect = calloutIconElement.getBoundingClientRect();
                    openEmojiPanel("", "av", {
                        x: emojiRect.left,
                        y: emojiRect.bottom,
                        h: emojiRect.height,
                        w: emojiRect.width
                    }, (unicode) => {
                        const oldHTML = nodeElement.outerHTML;
                        let emojiHTML = unicode2Emoji(unicode, "callout-img");
                        if (unicode === "") {
                            const subType = nodeElement.getAttribute("data-subtype");
                            if (subType === "NOTE") {
                                emojiHTML = "✏️";
                            } else if (subType === "TIP") {
                                emojiHTML = "💡";
                            } else if (subType === "IMPORTANT") {
                                emojiHTML = "❗";
                            } else if (subType === "WARNING") {
                                emojiHTML = "⚠️";
                            } else if (subType === "CAUTION") {
                                emojiHTML = "🚨";
                            }
                        }
                        calloutIconElement.innerHTML = emojiHTML;
                        updateTransaction(protyle, nodeElement, oldHTML);
                        focusBlock(nodeElement);
                    }, calloutIconElement.querySelector("img"), {
                        ownerElement: protyle.element,
                        targetID: nodeElement.dataset.nodeId,
                    });
                }
                event.preventDefault();
                event.stopPropagation();
                return;
            }

            const emojiElement = hasTopClosestByClassName(event.target, "emoji");
            if (!protyle.disabled && !event.shiftKey && !ctrlIsPressed && emojiElement) {
                const nodeElement = hasClosestBlock(emojiElement);
                if (nodeElement) {
                    const emojiRect = emojiElement.getBoundingClientRect();
                    openEmojiPanel("", "av", {
                        x: emojiRect.left,
                        y: emojiRect.bottom,
                        h: emojiRect.height,
                        w: emojiRect.width
                    }, (unicode) => {
                        emojiElement.insertAdjacentHTML("afterend", "<wbr>");
                        const oldHTML = nodeElement.outerHTML;
                        let emojiHTML = unicode2Emoji(unicode, "emoji");
                        if (getIconValueKind(unicode) === "custom") {
                            const emojiName = escapeAttr(escapeHtml(unicode.split(".")[0]));
                            const emojiPath = escapeAttr(escapeHtml(unicode));
                            emojiHTML = `<img alt="${emojiName}" class="emoji" src="/emojis/${emojiPath}" title="${emojiName}">`;
                        }
                        emojiElement.outerHTML = emojiHTML;
                        hideElements(["dialog"]);
                        updateTransaction(protyle, nodeElement, oldHTML);
                        focusByWbr(nodeElement, range);
                    }, emojiElement, {
                        ownerElement: protyle.element,
                        targetID: nodeElement.dataset.nodeId,
                    });
                }
                return;
            }

            if (avClick(protyle, event)) {
                return;
            }

            if (!protyle.disabled && !event.shiftKey && !ctrlIsPressed && !event.altKey && event.detail === 1 &&
                normalizeSemanticCaretAfterClick(range, event.clientX)) {
                focusByRange(range);
            }
            // 需在工具栏渲染前记录鼠标释放位置，避免浮层覆盖选区末端
            const pointerElement = document.elementFromPoint(event.clientX, event.clientY);
            const isDirectCalloutClick = isDirectCalloutStructureClick(this.mouseDownTarget, event.target,
                pointerElement);
            /// #if !MOBILE
            const recordClickHistory = isPhablet();
            if (recordClickHistory) {
                pushBackByClick(protyle, event.target, {x: event.clientX, y: event.clientY});
            }
            /// #endif
            const clickActiveElement = document.activeElement;
            setTimeout(() => {
                // 点击后的延迟处理不能覆盖随后打开的对话框或其他控件的焦点和选区。
                if (document.activeElement !== clickActiveElement && !this.element.contains(document.activeElement)) {
                    return;
                }
                // 选中后，在选中的文字上点击需等待 range 更新
                let newRange = getEditorRange(this.element);
                const calloutElement = ["callout", "callout-info", "callout-content"].some(className =>
                    event.target.classList.contains(className)) ? hasClosestBlock(event.target) : false;
                const calloutInfoElement = event.target.classList.contains("callout-info") ? event.target : undefined;
                if (!protyle.disabled && !event.shiftKey && !ctrlIsPressed && calloutInfoElement &&
                    isDirectCalloutClick) {
                    const calloutTitleElement = calloutInfoElement.querySelector<HTMLElement>(".callout-title");
                    if (calloutTitleElement) {
                        const titleLength = calloutTitleElement.textContent.length;
                        newRange = focusByOffset(calloutTitleElement, titleLength, titleLength) || newRange;
                    }
                } else if (!protyle.disabled && !event.shiftKey && !ctrlIsPressed && calloutElement &&
                    isDirectCalloutClick) {
                    const toStart = !isBelowCalloutContent(calloutElement, event.clientY);
                    newRange = focusBlock(calloutElement, undefined, toStart) || newRange;
                }
                // 表格中点击两侧或间隙导致光标跳转到开头 https://github.com/siyuan-note/siyuan/issues/16179
                if (event.target.classList.contains("protyle-wysiwyg") || event.target.parentElement?.classList.contains("table")) {
                    const rect = this.element.getBoundingClientRect();
                    let rangeElement = document.elementFromPoint(rect.left + rect.width / 2, event.clientY);
                    if (rangeElement === this.element) {
                        rangeElement = document.elementFromPoint(rect.left + rect.width / 2, event.clientY + 8);
                    }
                    let blockElement = hasClosestBlock(rangeElement);
                    if (blockElement && blockElement.classList.contains("table")) {
                        const embedElement = isInEmbedBlock(blockElement);
                        if (embedElement) {
                            blockElement = embedElement;
                        }
                        const paddingLeft = parseFloat(getComputedStyle(this.element).paddingLeft);
                        newRange = focusBlock(blockElement, undefined, event.clientX < rect.left + paddingLeft) || newRange;
                        if (protyle.options.render.breadcrumb) {
                            protyle.breadcrumb.render(protyle, false, blockElement);
                        }
                    }
                }
                // https://github.com/siyuan-note/siyuan/issues/10357
                const attrElement = hasClosestByClassName(newRange.endContainer, "protyle-attr");
                if (attrElement) {
                    newRange = setLastNodeRange(attrElement.previousElementSibling, newRange, false);
                }
                // https://github.com/siyuan-note/siyuan/issues/14481
                const inlineMathElement = hasClosestByAttribute(newRange.startContainer, "data-type", "inline-math");
                if (newRange.collapsed && inlineMathElement) {
                    // 点击公式左侧空白时，浏览器可能将光标落在公式内部。
                    if (event.detail > 0 && event.clientX < inlineMathElement.getBoundingClientRect().left) {
                        newRange.setStartBefore(inlineMathElement);
                        newRange.collapse(true);
                    } else {
                        newRange.setEndAfter(inlineMathElement);
                        newRange.collapse(false);
                    }
                    focusByRange(newRange);
                } else if (!newRange.collapsed) {
                    // 划选停在公式内部时补齐边界，保留完整公式及原有选区方向。
                    const endMathElement = hasClosestByAttribute(newRange.endContainer, "data-type", "inline-math");
                    if (inlineMathElement || endMathElement) {
                        const selection = getSelection();
                        const backward = selection.anchorNode === newRange.endContainer &&
                            selection.anchorOffset === newRange.endOffset;
                        if (inlineMathElement) {
                            newRange.setStartBefore(inlineMathElement);
                        }
                        if (endMathElement) {
                            newRange.setEndAfter(endMathElement);
                        }
                        selection.setBaseAndExtent(backward ? newRange.endContainer : newRange.startContainer,
                            backward ? newRange.endOffset : newRange.startOffset,
                            backward ? newRange.startContainer : newRange.endContainer,
                            backward ? newRange.startOffset : newRange.endOffset);
                    }
                }
                const tripleClickBlockElement = event.detail > 2 && hasClosestBlock(event.target);
                if (tripleClickBlockElement &&
                    ["NodeParagraph", "NodeHeading"].includes(tripleClickBlockElement.getAttribute("data-type")) &&
                    tripleClickBlockElement.querySelector('[data-type~="inline-math"]')) {
                    // 浏览器完成三击选区后，将行级公式截断的选区补齐到整个段落或标题
                    const editableElement = getContenteditableElement(tripleClickBlockElement);
                    setFirstNodeRange(editableElement, newRange);
                    setLastNodeRange(editableElement, newRange, false);
                    focusByRange(newRange);
                }
                /// #if !MOBILE
                if (stripSemanticMarkersFromRangeText(newRange).replaceAll(Constants.ZWSP, "") !== "") {
                    const paintedRange = formatPainter.paint(protyle, newRange);
                    if (paintedRange) {
                        newRange = paintedRange;
                    } else {
                        protyle.toolbar.render(protyle, newRange, event.detail > 0 ? {
                            x: event.clientX,
                            y: event.clientY,
                            detail: event.detail,
                        } : undefined);
                    }
                } else {
                    // https://github.com/siyuan-note/siyuan/issues/9785
                    protyle.toolbar.range = newRange;
                }
                /// #endif
                if (protyle.gutter && isCrossBlockTextRange(newRange, this.element, hasClosestBlock)) {
                    refreshGutterByPointer(protyle, pointerElement);
                }
                if (!protyle.wysiwyg.element.querySelector(".protyle-wysiwyg--select")) {
                    countSelectWord(newRange, protyle);
                }
                if (getSelection().rangeCount === 0 && !mobileBlur) {
                    // https://github.com/siyuan-note/siyuan/issues/14589
                    // https://github.com/siyuan-note/siyuan/issues/14569
                    // https://github.com/siyuan-note/siyuan/issues/5901
                    focusByRange(newRange);
                }
                /// #if !MOBILE
                if (!recordClickHistory) {
                    pushBack(protyle, newRange);
                }
                /// #endif
                mobileBlur = false;
            }, (isMobile() || isInIOS()) ? 520 : 0); // Android/iPad 双击慢了出不来

            protyle.hint.enableExtend = resumeBlockHint && protyle.hint.canResumeBlockHint(protyle, range);

            if (this.element.querySelector(".protyle-wysiwyg--select") && range.toString() !== "") {
                // 选中块后，文字不能被选中。需在 shift click 之后，防止shift点击单个块出现文字选中
                range.collapse(false);
                focusByRange(range);
            }
        });
    }
}
