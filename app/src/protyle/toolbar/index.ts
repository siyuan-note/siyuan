import {markNewTag} from "../util/tagReference";
import {toggleMenu} from "../../menus/menuToggle";
import {Divider} from "./Divider";
import {BlockType, getBlockTypeSelection, isAVCellBlockTypeEditor, openBlockTypeMenu, updateBlockTypeButton} from "./BlockType";
import {prepareInlineElementBoundaryMutation} from "../util/inlineElementBoundary";
import {renderMultiSelectToolbar, updateMultiSelectToolbar} from "../../mobile/util/multiSelectToolbar";
import {selectAllLoadedBlocks} from "../wysiwyg/blockSelection";
import {showSelectAllIncompleteTip} from "../util/selectAllTip";
import {ContractFormData} from "../../util/contractFormData";
import {Font, hasSameTextStyle, setFontStyle} from "./Font";
import {
    FONT_FAMILY_EXCLUDED_BLOCK_TYPES,
    hasInlineFontFamilyExcludedType,
    INLINE_FONT_FAMILY_EXCLUDED_TYPES
} from "./fontFamilyCore";
import {ToolbarItem} from "./ToolbarItem";
import {
    fixTableRange,
    focusBlock,
    focusByOffset,
    focusByWbr,
    getBlockRanges,
    getEditorRange,
    getSelectionPosition,
    getUndoFocusContext,
    IBlockRange,
    selectAll
} from "../util/selection";
import {focusByRange, getSelectionOffset} from "../util/selectionOffsets";
import {
    hasClosestBlock,
    hasClosestByAttribute,
    hasClosestByClassName,
    hasClosestByTag,
    isInEmbedBlock
} from "../util/hasClosest";
import {Link} from "./Link";
import {setPosition} from "../../util/setPosition";
import {getTopBarHeight} from "../../layout/getTopBarHeight";
import {transaction, updateBatchTransaction, updateTransaction} from "../wysiwyg/transaction";
import {Constants} from "../../constants";
import {
    copyPlainText,
    isNotCtrl,
    saveExportFile,
    setStorageVal,
    updateHotkeyTip
} from "../util/compatibility";
import {upDownHint} from "../../util/upDownHint";
import {highlightRender, lineNumberRender} from "../render/highlightRender";
import {getContenteditableElement, hasNextSibling, hasPreviousSibling, isEndOfBlock} from "../wysiwyg/getBlock";
import {processRender} from "../util/processCode";
import {BlockRef} from "./BlockRef";
import {hintRenderTemplate, hintRenderWidget} from "../hint/extend";
import {takeTemplateHTTPConfirmation} from "../../template/httpConfirmHandoff";
import {blockRender} from "../render/blockRender";
/// #if !BROWSER
/// #endif
import {fetchPost} from "../../util/fetch";
import {isMobile} from "../../util/functions";
import dayjs from "dayjs";
import {insertEmptyBlock} from "../../block/util";
import {matchHotKey} from "../util/hotKey";
import {hideAllElements, hideElements} from "../ui/hideElements";
import {electronUndo} from "../undo";
import {clearTemplatePreview, mergeSameInlineElement, previewTemplate, toolbarKeyToMenu} from "./util";
import {openTemplateManager} from "../../template/manager";
import {hideMessage, showMessage} from "../../dialog/message";
import {getPlantumlImageBlob} from "../render/plantumlImage";
import {InlineMath} from "./InlineMath";
import {InlineMemo} from "./InlineMemo";
import {decodeInlineMemoContent, encodeInlineMemoContent} from "../util/inlineMemo";
import {mathRender} from "../render/mathRender";
import {linkMenu} from "../../menus/protyle";
import {addScript} from "../util/addScript";
import {pasteAsPlainText, pasteEscaped, pasteFromMenu} from "../util/paste";
import {escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../../util/escape";
import {resizeSide} from "../../history/resizeSide";
import {activeBlur, updateMobilePluginToolbar} from "../../mobile/util/keyboardToolbar";
import {FormatPainter} from "./FormatPainter";
import {IFormatPainterSnapshot} from "./formatPainterCore";
import {getRangeInlineFormats, getRangesInlineFormats, INLINE_FORMAT_TYPES} from "./inlineFormat";
import {clearDisallowedTextInputHotkey} from "../../util/hotKeyPolicy";
import {getKeymapBindings} from "../../util/keymapBindings";
import {getHostCapabilities} from "../../util/hostCapabilities";
import {closeSubElement, SELECTION_TOOLBAR_SUB_ELEMENT_SOURCE} from "./subElementLifecycle";
import {mobileEditorSearchInput, mobileEditorSheetActions, openMobileEditorSheet} from "./mobileEditorSheet";
import {createNewFileSelectionContext, isNewFileSelectionValid} from "../../util/newFileSelection";
import {getDefaultToolbar, getToolbarEntryId, markPluginToolbarEntries} from "./defaults";
import {applyToolbarEntryVisibility, isEntryVisible} from "../../config/entryVisibility/runtime";
import {getMobileToolbarContextPath} from "../../config/entryVisibility/mobileToolbarContext";
import {getIconByType} from "../../editor/getIcon";
import {refreshToolbarCatalog} from "../../config/entryVisibility/catalog";
import {emitToPlugins, forEachPluginSubscriber, hasPluginSubscriber} from "../../plugin/EventBusCore";
import {getSelectionElementAvailableHeight, getSelectionElementY} from "./selectionElementPosition";
import {
    getInlinePlaceholder,
    getSemanticInlineFirstTextNode,
    getSemanticInlineVisibleText,
    getSemanticInternalMarkerPrefixLength,
    getSemanticMarkerPrefixLengthForNode,
    hasSemanticInlineType,
    normalizeSemanticInlineElements,
    normalizeSemanticInternalMarkerPrefix,
    removeSemanticInlineExternalBoundaries,
    setSemanticInlineElementMarker,
    stripSemanticMarkersFromRangeText,
    stripSemanticInternalMarkerPrefix
} from "../util/inlineElementMarker";
import {
    canExpandInlineRangeToParent,
    canRemoveEmptyInlineElement,
    getInlineRangeElement,
    normalizeCalloutTitleRange,
    normalizeInlineMarkRange
} from "./inlineRangeBoundary";
import {resolvePluginToolbar} from "../../plugin/toolbarItem";
import {isEncryptedBox} from "../../util/pathName";
import {FontControl, updateFontControls} from "./fontControls";
import {
    areProtylePluginExtensionsEnabled,
    getProtyleLockedToolbar,
} from "../runtimeCapabilities";

const filterPluginToolbar = (toolbar: Array<string | IMenuItem>, lite: boolean) => {
    if (!lite) {
        return toolbar;
    }
    const filtered = toolbar.filter(item => typeof item === "string" ||
        Constants.INLINE_TYPE.concat("|", "font-family", "font-size").includes(item.name) || item.showInLite);
    return filtered.filter((item, index) => {
        const name = typeof item === "string" ? item : item.name;
        if (name !== "|") {
            return true;
        }
        const previous = filtered[index - 1];
        const next = filtered[index + 1];
        return previous && next && (typeof previous === "string" ? previous : previous.name) !== "|";
    });
};

const applyPluginToolbar = (toolbar: Array<string | IMenuItem>, protyle: IProtyle) => {
    if (!areProtylePluginExtensionsEnabled(protyle)) {
        return toolbarKeyToMenu(toolbar) as IMenuItem[];
    }
    let result = toolbar;
    protyle.app.plugins.forEach((plugin) => {
        const previous = [...result];
        result = markPluginToolbarEntries(previous, resolvePluginToolbar(plugin, result), plugin.name, (item) => {
            const pluginName = plugin.displayName?.trim() || plugin.name;
            const label = item.tip || (item.lang ? window.siyuan.languages[item.lang] : "") || item.name;
            return `${pluginName} - ${label}`;
        });
        result = filterPluginToolbar(result, protyle.lite);
        result.forEach((toolbarItem) => {
            if (typeof toolbarItem === "string" || Constants.INLINE_TYPE.concat("|", "font-family", "font-size", "block-type").includes(toolbarItem.name)) {
                return;
            }
            if (typeof toolbarItem.hotkey !== "string") {
                toolbarItem.hotkey = "";
            }
            if (window.siyuan.config.keymap.plugin && window.siyuan.config.keymap.plugin[plugin.name] && window.siyuan.config.keymap.plugin[plugin.name][toolbarItem.name]) {
                toolbarItem.hotkey = window.siyuan.config.keymap.plugin[plugin.name][toolbarItem.name].custom;
            }
            toolbarItem.hotkey = clearDisallowedTextInputHotkey(toolbarItem.hotkey);
        });
        result = toolbarKeyToMenu(result);
    });
    return result as IMenuItem[];
};

interface IToolbarRangePosition {
    left: number;
    top: number;
    isBottom?: boolean;
    rectIndex?: number;
}

export class Toolbar {
    public element: HTMLElement;
    public subElement: HTMLElement;
    public subElementCloseCB: () => void;
    public subElementResizeCB: () => void;
    private inlineRenderDraft?: string;
    public range: Range;
    public rangePosition?: IToolbarRangePosition;
    public toolbarHeight: number;
    private isMultipleClick = false;
    private readonly LINE_HEIGHT = 32;

    constructor(protyle: IProtyle) {
        const options = protyle.options;
        const element = document.createElement("div");
        element.className = "protyle-toolbar fn__none";
        this.element = element;
        element.addEventListener("mousedown", event => {
            const range = this.range;
            if (!range || range.collapsed || !(event.target as Element).closest("button")) {
                return;
            }
            const start = range.startContainer.nodeType === Node.ELEMENT_NODE ?
                range.startContainer as Element : range.startContainer.parentElement;
            const end = range.endContainer.nodeType === Node.ELEMENT_NODE ?
                range.endContainer as Element : range.endContainer.parentElement;
            const title = start?.closest(".tab-item-info");
            // 点击格式按钮时保留页签标题焦点，避免选区在 click 前因失焦而消失。
            if (title && title === end?.closest(".tab-item-info")) {
                event.preventDefault();
            }
        });
        this.subElement = document.createElement("div");
        /// #if MOBILE
        this.subElement.className = "protyle-util fn__none protyle-util--mobile";
        /// #else
        this.subElement.className = "protyle-util fn__none";
        /// #endif
        this.toolbarHeight = 29;
        options.toolbar = applyPluginToolbar(options.toolbar, protyle);
        if (!protyle.lite) {
            refreshToolbarCatalog(options.toolbar);
        }
        options.toolbar.forEach((menuItem: IMenuItem) => {
            const itemElement = this.genItem(protyle, menuItem);
            this.element.appendChild(itemElement);
        });
        applyToolbarEntryVisibility(this.element);
        /// #if MOBILE
        if (areProtylePluginExtensionsEnabled(protyle)) {
            updateMobilePluginToolbar(protyle);
        }
        /// #endif
    }

    public update(protyle: IProtyle) {
        this.element.innerHTML = "";
        protyle.options.toolbar = toolbarKeyToMenu(getProtyleLockedToolbar(protyle) || getDefaultToolbar(isMobile()));
        protyle.options.toolbar = applyPluginToolbar(protyle.options.toolbar, protyle);
        if (!protyle.lite) {
            refreshToolbarCatalog(protyle.options.toolbar);
        }
        protyle.options.toolbar.forEach((menuItem: IMenuItem) => {
            const itemElement = this.genItem(protyle, menuItem);
            this.element.appendChild(itemElement);
        });
        applyToolbarEntryVisibility(this.element);
        /// #if MOBILE
        if (areProtylePluginExtensionsEnabled(protyle)) {
            updateMobilePluginToolbar(protyle);
        }
        /// #endif
    }

    public setSelectionElementPosition(protyle: IProtyle, element: HTMLElement, triggerRect?: DOMRect,
                                       scrollElement?: HTMLElement) {
        if (!this.rangePosition || !this.range) {
            return;
        }
        // 内嵌编辑器的浮动工具栏使用外层容器边界，避免被短单元格或脑图节点挤到选区上。
        const cellEditor = protyle.element.closest(".table__cell-editor");
        const mindmap = protyle.element.closest(".mindmap-view");
        const protyleRect = (mindmap || cellEditor?.parentElement.closest(".protyle") ||
            protyle.element).getBoundingClientRect();
        // 标题和数据库单元格片段可能只有一行，浮层使用窗口空间避让选区。
        const viewportBoundary = element.dataset.positionBoundary === "viewport" ||
            !!protyle.element.closest(".protyle-title__rich, .av__richtext-host");
        const topBoundary = Math.max(getTopBarHeight(), viewportBoundary ? 8 : protyleRect.top + 30);
        const bottomBoundary = viewportBoundary ? window.innerHeight - 8 :
            Math.min(protyleRect.bottom, window.innerHeight);
        // 不同字号和换行会产生多个矩形，浮层需要避让完整选区。
        const rangeRect = this.range.getBoundingClientRect();
        const gap = element === this.element ? 8 : this.isMultipleClick ? 2 : 4;
        const toolbarRect = element.dataset.subElementSource === SELECTION_TOOLBAR_SUB_ELEMENT_SOURCE &&
        !this.element.classList.contains("fn__none") ? this.element.getBoundingClientRect() : undefined;
        const positionOptions = {
            elementHeight: element.offsetHeight,
            rangeTop: rangeRect.top,
            rangeBottom: rangeRect.bottom,
            topBoundary,
            bottomBoundary,
            gap,
            isBottom: this.rangePosition.isBottom,
            toolbarTop: toolbarRect?.top,
            toolbarBottom: toolbarRect?.bottom,
        };
        if (scrollElement) {
            const availableHeight = getSelectionElementAvailableHeight(positionOptions);
            if (element.offsetHeight > availableHeight) {
                const outerHeight = element.offsetHeight - scrollElement.offsetHeight;
                scrollElement.style.maxHeight = `${Math.max(0, availableHeight - outerHeight)}px`;
                positionOptions.elementHeight = element.offsetHeight;
            }
        }
        const y = getSelectionElementY(positionOptions);
        const horizontalDivisor = this.isMultipleClick ? 3 : 4;
        // 子面板与触发按钮水平居中，垂直方向继续避让选区
        const left = triggerRect ?
            triggerRect.left + (triggerRect.width - element.clientWidth) / 2 :
            this.rangePosition.left - element.clientWidth / horizontalDivisor;
        const x = element === this.element ? Math.max(8, Math.min(left, window.innerWidth - element.offsetWidth - 8)) : left;
        setPosition(element, x, y);
        return y;
    }

    public render(protyle: IProtyle, range: Range, position?: IPosition & {detail?: number}) {
        const belongsToEditor = (node: Node) => node.isConnected &&
            (node instanceof Element ? node : node.parentElement)?.closest(".protyle-wysiwyg") === protyle.wysiwyg.element;
        if (!belongsToEditor(range.startContainer) || !belongsToEditor(range.endContainer)) {
            this.element.classList.add("fn__none");
            return;
        }
        this.range = range;
        const quote = this.element.querySelector<HTMLElement>('[data-type="agentQuote"]');
        if (quote) quote.dataset.entryUnavailable = String(!protyle.block.rootID || isEncryptedBox(protyle.notebookId) ||
            window.siyuan.config.readonly || window.siyuan.isPublish);
        const cloze = this.element.querySelector<HTMLElement>('[data-type="flashcardCloze"]');
        if (cloze) {
            cloze.dataset.entryUnavailable = String(!this.getFlashcardClozeBlock(protyle, range));
            const shortcuts = getKeymapBindings(window.siyuan.config.keymap.editor.insert.flashcardClozeCards);
            cloze.setAttribute("aria-label", [window.siyuan.languages.flashcardClozeCards,
                ...shortcuts.map(shortcut => updateHotkeyTip(shortcut))].join(" "));
        }
        updateBlockTypeButton(protyle, this.element.querySelector('[data-type="block-type"]'), range);
        applyToolbarEntryVisibility(this.element);
        this.rangePosition = undefined;
        this.isMultipleClick = (position?.detail || 0) > 1;
        const nodeElement = hasClosestBlock(range.startContainer);
        const endElement = hasClosestBlock(range.endContainer);
        const isCrossBlock = !!nodeElement && !!endElement && nodeElement !== endElement;
        const startCellElement = hasClosestByTag(range.startContainer, "TD") ||
            hasClosestByTag(range.startContainer, "TH");
        const endCellElement = hasClosestByTag(range.endContainer, "TD") ||
            hasClosestByTag(range.endContainer, "TH");
        const isCrossCell = !!startCellElement && !!endCellElement && startCellElement !== endCellElement;
        if (this.element.hasAttribute("data-entry-empty") || isMobile() || !nodeElement || protyle.disabled || (!isCrossBlock && (
            nodeElement.getAttribute("data-type") === "NodeCodeBlock" ||
            nodeElement.classList.contains("av") ||
            hasClosestByTag(range.startContainer, "CAPTION")
        ))) {
            this.element.classList.add("fn__none");
            return;
        }
        // https://github.com/siyuan-note/siyuan/issues/5157
        let hasText = false;
        Array.from(range.cloneContents().childNodes).find(item => {
            // zwsp 不显示工具栏
            if (item.textContent.length > 0 && item.textContent !== Constants.ZWSP) {
                if (item.nodeType === 1 && (item as HTMLElement).classList.contains("img")) {
                    // 图片不显示工具栏
                } else {
                    hasText = true;
                    return true;
                }
            }
        });
        if (!hasText ||
            !Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0) ||
            // 拖拽图片到最右侧
            (range.commonAncestorContainer.nodeType !== 3 && (range.commonAncestorContainer as HTMLElement).classList.contains("img"))) {
            this.element.classList.add("fn__none");
            return;
        }
        this.rangePosition = getSelectionPosition(nodeElement, range, true, position);
        updateFontControls(protyle);
        hideAllElements(["toolbar"]);
        this.element.classList.remove("fn__none");
        this.toolbarHeight = this.element.clientHeight;
        const y = this.setSelectionElementPosition(protyle, this.element);
        if (typeof y !== "number") {
            this.element.classList.add("fn__none");
            return;
        }
        this.element.setAttribute("data-inity", y + Constants.ZWSP + protyle.contentElement.scrollTop.toString());

        this.element.querySelectorAll(".protyle-toolbar__item--current").forEach(item => {
            item.classList.remove("protyle-toolbar__item--current");
        });
        this.element.querySelector('[data-type="a"]')?.toggleAttribute("disabled", isCrossBlock || isCrossCell);
        this.element.querySelector('[data-type="block-ref"]')?.toggleAttribute("disabled", isCrossBlock || isCrossCell);
        const types = this.getCurrentToolbarType(protyle);
        types.forEach(item => {
            if (["search-mark", "a", "block-ref", "virtual-block-ref", "text", "file-annotation-ref", "inline-math",
                "inline-memo", "", "backslash"].includes(item)) {
                return;
            }
            const itemElement = this.element.querySelector(`[data-type="${item}"]`);
            if (itemElement) {
                itemElement.classList.add("protyle-toolbar__item--current");
            }
        });
    }

    public getCurrentType(range = this.range) {
        let types: string[] = [];
        let startElement = range.startContainer as HTMLElement;
        if (startElement.nodeType === 3) {
            startElement = startElement.parentElement;
        } else if (startElement.childElementCount > 0 && startElement.childNodes[range.startOffset]?.nodeType !== 3) {
            startElement = startElement.childNodes[range.startOffset] as HTMLElement;
            if (startElement?.tagName === "WBR") {
                startElement = startElement.parentElement;
            }
        }
        if (!startElement || startElement.nodeType === 3) {
            return [];
        }
        if (!["DIV", "TD", "TH", "TR"].includes(startElement.tagName)) {
            types = (startElement.getAttribute("data-type") || "").split(" ");
        }
        let endElement = range.endContainer as HTMLElement;
        if (endElement.nodeType === 3) {
            endElement = endElement.parentElement;
        } else if (endElement.childElementCount > 0 && endElement.childNodes[range.endOffset]?.nodeType !== 3) {
            endElement = endElement.childNodes[range.endOffset] as HTMLElement;
        }
        if (types.length === 0 && (!endElement || endElement.nodeType === 3)) {
            return [];
        }
        if (endElement && !["DIV", "TD", "TH", "TR"].includes(endElement.tagName) && startElement !== endElement) {
            types = types.concat((endElement.getAttribute("data-type") || "").split(" "));
        }
        range.cloneContents().childNodes.forEach((item: HTMLElement) => {
            if (item.nodeType !== 3) {
                types = types.concat((item.getAttribute("data-type") || "").split(" "));
            }
        });
        types = [...new Set(types)];
        types.find((item, index) => {
            if (item === "") {
                types.splice(index, 1);
                return true;
            }
        });
        return types;
    }

    public getCurrentToolbarType(protyle: IProtyle, range = this.range) {
        const types = this.getCurrentType(range);
        if (range.collapsed) {
            return types;
        }
        const nodeElement = hasClosestBlock(range.startContainer);
        if (!nodeElement) {
            return types;
        }
        const selectedRange = range.cloneRange();
        const editableElement = normalizeCalloutTitleRange(selectedRange, nodeElement,
            getContenteditableElement(nodeElement, selectedRange.startContainer));
        const formats = editableElement?.contains(selectedRange.endContainer) &&
            nodeElement.getAttribute("data-type") !== "NodeTable" ?
            getRangeInlineFormats(editableElement, selectedRange) || [] :
            getRangesInlineFormats(getBlockRanges(protyle.wysiwyg.element, selectedRange,
                ["NodeCodeBlock", "NodeAttributeView"]));
        return types.filter(type => !INLINE_FORMAT_TYPES.includes(type)).concat(formats);
    }

    private hasInlineMark(editableElement: Element, range: Range, type: string) {
        const walker = document.createTreeWalker(editableElement, NodeFilter.SHOW_TEXT);
        let textNode = walker.nextNode() as Text;
        while (textNode) {
            if (range.intersectsNode(textNode)) {
                const start = range.startContainer === textNode ? range.startOffset : 0;
                const end = range.endContainer === textNode ? range.endOffset : textNode.data.length;
                const visibleStart = Math.max(start, getSemanticMarkerPrefixLengthForNode(textNode));
                if (visibleStart < end && textNode.data.substring(visibleStart, end).split(Constants.ZWSP).join("") &&
                    !hasClosestByAttribute(textNode, "data-type", type)) {
                    return false;
                }
            }
            textNode = walker.nextNode() as Text;
        }
        return true;
    }

    public getFlashcardClozeBlock(protyle: IProtyle, range?: Range) {
        if (!range || range.collapsed || !protyle.block.rootID || protyle.lite || protyle.disabled ||
            window.siyuan.config.readonly || window.siyuan.isPublish || isEncryptedBox(protyle.notebookId) ||
            !range.startContainer.isConnected ||
            !stripSemanticMarkersFromRangeText(range).trim()) {
            return;
        }
        const block = hasClosestBlock(range.startContainer);
        if (!block || block !== hasClosestBlock(range.endContainer) || block.getAttribute("data-type") !== "NodeParagraph" ||
            block.closest('[data-type="NodeBlockQueryEmbed"]') ||
            block.closest(".protyle-wysiwyg") !== protyle.wysiwyg.element) {
            return;
        }
        if (![...block.querySelectorAll('[data-type~="mark"][data-occlusion-id], [contenteditable="false"]:not(.protyle-attr)')]
            .some(element => range.intersectsNode(element))) {
            return block;
        }
    }

    public createFlashcardCloze(protyle: IProtyle, range = this.range) {
        const block = this.getFlashcardClozeBlock(protyle, range);
        if (!block) { return; }
        const blockID = block.getAttribute("data-node-id");
        const editable = getContenteditableElement(block);
        const previousContent = editable.innerHTML;
        const rootID = protyle.block.rootID;
        const draftBlock = block.cloneNode(true) as HTMLElement;
        const findDraftNode = (node: Node): Node => {
            if (node === block) { return draftBlock; }
            const parent = node.parentNode;
            return findDraftNode(parent).childNodes[Array.from(parent.childNodes).indexOf(node as ChildNode)];
        };
        const originalRange = this.range;
        const draftRange = document.createRange();
        draftRange.setStart(findDraftNode(range.startContainer), range.startOffset);
        draftRange.setEnd(findDraftNode(range.endContainer), range.endOffset);
        const occlusionID = Lute.NewNodeID();
        this.range = draftRange;
        try {
            this.setInlineMarkInBlock(protyle, "mark", "range", undefined, false, false, undefined, occlusionID);
        } finally {
            this.range = originalRange;
        }
        if (!draftBlock.querySelector(`[data-occlusion-id="${occlusionID}"]`)) { return; }

        const isCurrent = () => protyle.block.rootID === rootID && this.getFlashcardClozeBlock(protyle, range) === block &&
            editable.isConnected && editable.innerHTML === previousContent;
        let savedContent: string;
        const canRestore = () => savedContent !== undefined && editable.isConnected && editable.innerHTML === savedContent &&
            protyle.block.rootID === rootID && !protyle.disabled && !window.siyuan.config.readonly && !window.siyuan.isPublish;
        const write = async (content: string, current: () => boolean, allowUndo: boolean) => {
            if (!current()) { return false; }
            const update = block.cloneNode(true) as HTMLElement;
            getContenteditableElement(update).innerHTML = content;
            update.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
            const before = block.outerHTML;
            block.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
            let saved = false;
            try {
                await transaction(protyle, [{action: "update", id: blockID, data: update.outerHTML}],
                    allowUndo ? [{action: "update", id: blockID, data: before}] : undefined, {
                        awaitResponse: true,
                        callback: () => { saved = true; },
                    });
            } finally {
                block.removeAttribute(Constants.ATTRIBUTE_EDITING);
            }
            if (saved && current()) {
                const selection = window.getSelection();
                const position = editable.contains(selection?.anchorNode) && editable.contains(selection?.focusNode) &&
                    getSelectionOffset(editable, undefined, selection.getRangeAt(0), true);
                editable.innerHTML = content;
                block.setAttribute("updated", update.getAttribute("updated"));
                if (position) {
                    this.range = focusByOffset(editable, position.end, position.end, true, true) as Range;
                }
            }
            return saved;
        };
        const save = async (dom: string) => {
            const template = document.createElement("template");
            template.innerHTML = dom;
            const content = getContenteditableElement(template.content.firstElementChild).innerHTML;
            if (!await write(content, isCurrent, true)) { return false; }
            savedContent = content;
            return true;
        };
        const restore = async () => {
            if (!await write(previousContent, canRestore, false)) { return false; }
            savedContent = undefined;
            return true;
        };
        void import("../../card/flashcardV2").then(({openFlashcardV2SourceMode}) => {
            if (isCurrent()) {
                openFlashcardV2SourceMode([blockID], "cloze", {
                    blockID, occlusionID, dom: draftBlock.outerHTML, isCurrent, save, canRestore, restore,
                });
            }
        }).catch(error => console.error("Flashcard selection failed", error));
    }

    public setInlineMark(protyle: IProtyle, type: string, action: "range" | "toolbar",
                         textObj?: ITextOption, focusRange = true, undoContext?: Record<string, string>) {
        const nodeElement = hasClosestBlock(this.range.startContainer);
        if (!nodeElement) {
            return;
        }
        const endElement = hasClosestBlock(this.range.endContainer);
        if (!endElement) {
            return;
        }
        const startCellElement = hasClosestByTag(this.range.startContainer, "TD") ||
            hasClosestByTag(this.range.startContainer, "TH");
        const endCellElement = hasClosestByTag(this.range.endContainer, "TD") ||
            hasClosestByTag(this.range.endContainer, "TH");
        if (nodeElement !== endElement || (startCellElement && endCellElement && startCellElement !== endCellElement)) {
            if (type === "a") {
                return;
            }
            return this.setBlockRangesInlineMark(protyle, type, action, textObj, focusRange);
        }
        if (nodeElement.getAttribute("data-type") === "NodeCodeBlock") {
            return;
        }
        return this.setInlineMarkInBlock(protyle, type, action, textObj, undefined, focusRange, undoContext);
    }

    public applyFormatPainter(protyle: IProtyle, snapshot: IFormatPainterSnapshot) {
        const selectedRange = this.range.cloneRange();
        const startRange = selectedRange.cloneRange();
        startRange.collapse(true);
        const startsAtBlockEnd = isEndOfBlock(startRange);
        const ranges = getBlockRanges(protyle.wysiwyg.element, selectedRange,
            ["NodeCodeBlock", "NodeAttributeView"]).filter(item =>
            !(startsAtBlockEnd && item.editableElement.contains(selectedRange.startContainer)) &&
            stripSemanticMarkersFromRangeText(item.range).split(Constants.ZWSP).join(""));
        if (ranges.length === 0) {
            return false;
        }
        const preserveStart = !ranges.some(item => item.editableElement.contains(selectedRange.startContainer));
        const preserveEnd = !ranges.some(item => item.editableElement.contains(selectedRange.endContainer));
        const visibleOffsets = new Map(ranges.map(item =>
            [item, getSelectionOffset(item.editableElement, undefined, item.range, true)]));
        const rangesByBlock = new Map<HTMLElement, typeof ranges>();
        ranges.forEach(item => {
            const blockRanges = rangesByBlock.get(item.blockElement) || [];
            blockRanges.push(item);
            rangesByBlock.set(item.blockElement, blockRanges);
        });
        let selectionRange: Range;
        updateBatchTransaction(Array.from(rangesByBlock.keys()), protyle, blockElement => {
            rangesByBlock.get(blockElement).forEach(item => {
                const position = visibleOffsets.get(item);
                const resetRange = () => focusByOffset(
                    item.editableElement, position.start, position.end, false, true
                ) as Range;
                let range = resetRange();
                if (!range || range.collapsed) {
                    return;
                }
                const applyMark = (type: string, textObj?: ITextOption) => {
                    this.range = range;
                    this.setInlineMarkInBlock(protyle, type, "range", textObj, type === "clear", false);
                    range = resetRange() || this.range;
                };
                applyMark("clear");
                snapshot.types.forEach(type => applyMark(type));
                if (snapshot.styles.backgroundColor) {
                    applyMark("text", {type: "backgroundColor", color: snapshot.styles.backgroundColor});
                }
                if (snapshot.styles.color) {
                    applyMark("text", {type: "color", color: snapshot.styles.color});
                }
                if (snapshot.styles.fontSize) {
                    applyMark("text", {type: "fontSize", color: snapshot.styles.fontSize});
                }
                if (snapshot.styles.fontFamily) {
                    applyMark("text", {type: "fontFamily", color: snapshot.styles.fontFamily});
                }
                if (snapshot.styles.direction) {
                    applyMark("text", {type: "direction", color: snapshot.styles.direction});
                }
                if (snapshot.styles.shadow) {
                    applyMark("text", {type: "style4"});
                }
                if (snapshot.styles.hollow) {
                    applyMark("text", {type: "style2"});
                }
                const offsetRange = resetRange() || range;
                if (selectionRange) {
                    selectionRange.setEnd(offsetRange.endContainer, offsetRange.endOffset);
                } else {
                    selectionRange = offsetRange.cloneRange();
                }
            });
        }, getUndoFocusContext(protyle.wysiwyg.element, selectedRange, true));
        if (selectionRange) {
            if (preserveStart) {
                selectionRange.setStart(selectedRange.startContainer, selectedRange.startOffset);
            }
            if (preserveEnd) {
                selectionRange.setEnd(selectedRange.endContainer, selectedRange.endOffset);
            }
            this.range = selectionRange;
            focusByRange(selectionRange);
        }
        return true;
    }

    private setBlockRangesInlineMark(protyle: IProtyle, type: string, action: "range" | "toolbar",
                                     textObj?: ITextOption, focusRange = true) {
        const selectedRange = this.range.cloneRange();
        const startRange = selectedRange.cloneRange();
        startRange.collapse(true);
        const startsAtBlockEnd = isEndOfBlock(startRange);
        const ranges = getBlockRanges(protyle.wysiwyg.element, selectedRange,
            ["NodeCodeBlock", "NodeAttributeView"]).filter(item =>
            !(startsAtBlockEnd && item.editableElement.contains(selectedRange.startContainer)) &&
            stripSemanticMarkersFromRangeText(item.range).split(Constants.ZWSP).join(""));
        const preserveStart = !ranges.some(item => item.editableElement.contains(selectedRange.startContainer));
        const preserveEnd = !ranges.some(item => item.editableElement.contains(selectedRange.endContainer));

        return this.setRangesInlineMark(protyle, ranges, type, action, textObj, {
            focusRange,
            preserveEnd,
            preserveStart,
            selectedRange,
        });
    }

    private getTableCellRanges(cellElements: HTMLTableCellElement[]) {
        const ranges: IBlockRange[] = [];
        new Set(cellElements).forEach(cellElement => {
            if (!cellElement.isConnected || cellElement.classList.contains("fn__none")) {
                return;
            }
            const blockElement = hasClosestBlock(cellElement) as HTMLElement;
            if (!blockElement || blockElement.getAttribute("data-type") !== "NodeTable") {
                return;
            }
            const range = document.createRange();
            range.selectNodeContents(cellElement);
            if (!stripSemanticMarkersFromRangeText(range).split(Constants.ZWSP).join("")) {
                return;
            }
            const position = getSelectionOffset(cellElement, undefined, range);
            ranges.push({
                blockElement,
                editableElement: cellElement,
                range,
                start: position.start,
                end: position.end,
            });
        });
        return ranges;
    }

    public hasTableCellsInlineMark(cellElements: HTMLTableCellElement[], type: string) {
        const ranges = this.getTableCellRanges(cellElements);
        if (INLINE_FORMAT_TYPES.includes(type)) {
            return getRangesInlineFormats(ranges).includes(type);
        }
        return ranges.length > 0 && ranges.every(item => this.hasInlineMark(item.editableElement, item.range, type));
    }

    public setTableCellsInlineMark(protyle: IProtyle, cellElements: HTMLTableCellElement[], type: string,
                                   textObj?: ITextOption) {
        const richCells = cellElements.filter(cell => cell.hasAttribute("data-sy-table-cell-rich"));
        if (richCells.length > 0) {
            void import("../render/tableCellRichEditor").then(module => {
                module.applyTableCellRichInlineMark(protyle, richCells, type, textObj);
            });
            cellElements = cellElements.filter(cell => !cell.hasAttribute("data-sy-table-cell-rich"));
        }
        return this.setRangesInlineMark(protyle, this.getTableCellRanges(cellElements), type, "range", textObj);
    }

    public setBlockElementsInlineMark(protyle: IProtyle, blockElements: Element[], type: string,
                                      textObj?: ITextOption, clearBlockStyle = false) {
        const ranges: IBlockRange[] = [];
        const editableElements = new Set<Element>();
        const includeEmpty = type === "text" && textObj?.type === "fontFamily";
        const allowEmptyRanges = includeEmpty || type === "clear";
        const addRange = (blockElement: HTMLElement, editableElement: Element, range: Range) => {
            if (editableElements.has(editableElement) ||
                (!allowEmptyRanges && !stripSemanticMarkersFromRangeText(range).split(Constants.ZWSP).join(""))) {
                return;
            }
            const position = getSelectionOffset(editableElement, undefined, range);
            editableElements.add(editableElement);
            ranges.push({
                blockElement,
                editableElement,
                range,
                start: position.start,
                end: position.end,
            });
        };
        new Set(blockElements).forEach(blockElement => {
            if (!blockElement.isConnected || !protyle.wysiwyg.element.contains(blockElement)) {
                return;
            }
            const blockRange = document.createRange();
            blockRange.selectNodeContents(blockElement);
            getBlockRanges(protyle.wysiwyg.element, blockRange,
                ["NodeCodeBlock", "NodeMathBlock", "NodeAttributeView"]).forEach(item => {
                addRange(item.blockElement, item.editableElement, item.range);
            });
            const candidateBlocks = [blockElement, ...Array.from(blockElement.querySelectorAll("[data-node-id]"))];
            candidateBlocks.forEach((candidate: HTMLElement) => {
                if (FONT_FAMILY_EXCLUDED_BLOCK_TYPES.includes(candidate.getAttribute("data-type")) ||
                    isInEmbedBlock(candidate)) {
                    return;
                }
                if (["NodeCallout", "NodeTabItem"].includes(candidate.getAttribute("data-type"))) {
                    const titleElement = candidate.querySelector<HTMLElement>(
                        ":scope > .callout-info > .callout-title");
                    if (titleElement && !editableElements.has(titleElement)) {
                        const range = document.createRange();
                        range.selectNodeContents(titleElement);
                        addRange(candidate, titleElement, range);
                    }
                }
                if (!includeEmpty) {
                    return;
                }
                if (candidate.getAttribute("data-type") === "NodeTable") {
                    candidate.querySelectorAll("th, td").forEach(editableElement => {
                        if (editableElements.has(editableElement)) {
                            return;
                        }
                        const range = document.createRange();
                        range.selectNodeContents(editableElement);
                        addRange(candidate, editableElement, range);
                    });
                    return;
                }
                const editableElement = getContenteditableElement(candidate);
                if (!editableElement || hasClosestBlock(editableElement) !== candidate ||
                    editableElements.has(editableElement)) {
                    return;
                }
                const range = document.createRange();
                range.selectNodeContents(editableElement);
                addRange(candidate, editableElement, range);
            });
        });
        if (ranges.length === 0 && !clearBlockStyle) {
            return includeEmpty ? [] : undefined;
        }

        // 临时片段编辑器可在没有光标选区时批量设置样式，仅在存在选区时恢复位置。
        const currentRange = this.range?.cloneRange();
        const currentItem = currentRange && ranges.find(item => item.editableElement.contains(currentRange.startContainer) &&
            item.editableElement.contains(currentRange.endContainer));
        const currentPosition = currentItem ?
            getSelectionOffset(currentItem.editableElement, undefined, currentRange, true) : undefined;
        const nodes = this.setRangesInlineMark(protyle, ranges, type, "range", textObj, {
            allowCollapsed: includeEmpty,
            clearBlockElements: clearBlockStyle ? blockElements as HTMLElement[] : undefined,
            transactionBlockElements: blockElements as HTMLElement[],
        });
        if (currentItem?.editableElement.isConnected && currentPosition) {
            const restoredRange = focusByOffset(currentItem.editableElement, currentPosition.start,
                currentPosition.end, false, true) as Range;
            if (restoredRange) {
                this.range = restoredRange;
            }
        } else if (currentRange?.startContainer.isConnected && currentRange.endContainer.isConnected) {
            this.range = currentRange;
        }
        return nodes;
    }

    private setRangesInlineMark(protyle: IProtyle, ranges: IBlockRange[], type: string, action: "range" | "toolbar",
        textObj?: ITextOption, options?: {
            allowCollapsed?: boolean,
            clearBlockElements?: HTMLElement[],
            focusRange?: boolean,
            preserveEnd?: boolean,
            preserveStart?: boolean,
            selectedRange?: Range,
            transactionBlockElements?: HTMLElement[],
        }) {
        const requestedTransactionBlockElements = [...new Set(options?.transactionBlockElements || [])].filter(item =>
            item.isConnected && protyle.wysiwyg.element.contains(item));
        const transactionBlockElements = requestedTransactionBlockElements.filter(item =>
            !requestedTransactionBlockElements.some(parent => parent !== item && parent.contains(item)));
        const requestedClearBlockElements = [...new Set(options?.clearBlockElements || [])].filter(item =>
            item.isConnected && protyle.wysiwyg.element.contains(item));
        const clearBlockElements = requestedClearBlockElements.filter(item =>
            !requestedClearBlockElements.some(parent => parent !== item && parent.contains(item)));
        if (ranges.length === 0 && clearBlockElements.length === 0) {
            return;
        }

        const toolbarElement = isMobile() ? document.querySelector("#keyboardToolbar .keyboard__dynamic") : this.element;
        const actionBtn = action === "toolbar" ? toolbarElement.querySelector(`[data-type="${type}"]`) : undefined;
        const remove = INLINE_FORMAT_TYPES.includes(type) && !textObj ?
            getRangesInlineFormats(ranges).includes(type) :
            type === "clear" || actionBtn?.classList.contains("protyle-toolbar__item--current") ||
            (!textObj && ranges.every(item => this.hasInlineMark(item.editableElement, item.range, type)));
        const visibleOffsets = new Map(ranges.map(item =>
            [item, getSelectionOffset(item.editableElement, undefined, item.range, true)]));
        const rangesByBlock = new Map<HTMLElement, typeof ranges>();
        ranges.forEach(item => {
            const transactionElement = transactionBlockElements.find(element =>
                element === item.blockElement || element.contains(item.blockElement)) || item.blockElement;
            const blockRanges = rangesByBlock.get(transactionElement) || [];
            blockRanges.push(item);
            rangesByBlock.set(transactionElement, blockRanges);
        });
        clearBlockElements.forEach(item => {
            if (!rangesByBlock.has(item)) {
                rangesByBlock.set(item, []);
            }
        });
        const blockElements = Array.from(rangesByBlock.keys());
        const memoOldHTMLs = type === "inline-memo" ?
            new Map(blockElements.map(item => [item.getAttribute("data-node-id"), item.outerHTML])) : undefined;
        const newNodes: Node[] = [];
        let selectionRange: Range;
        updateBatchTransaction(blockElements, protyle, blockElement => {
            requestedClearBlockElements.forEach(clearElement => {
                if (clearElement !== blockElement && !blockElement.contains(clearElement)) {
                    return;
                }
                clearElement.style.color = "";
                clearElement.style.webkitTextFillColor = "";
                clearElement.style.webkitTextStroke = "";
                clearElement.style.textShadow = "";
                clearElement.style.backgroundColor = "";
                clearElement.style.fontSize = "";
                clearElement.style.fontFamily = "";
                clearElement.style.removeProperty("--b3-parent-background");
                if (clearElement.getAttribute("data-type") === "NodeCodeBlock") {
                    lineNumberRender(clearElement.querySelector(".hljs"));
                }
            });
            rangesByBlock.get(blockElement)?.forEach(item => {
                const range = item.blockElement.getAttribute("data-type") === "NodeTable" ?
                    focusByOffset(item.editableElement, item.start, item.end, false) : item.range;
                if (!range || (range.collapsed && !options?.allowCollapsed)) {
                    return;
                }
                this.range = range;
                const rangeNodes = this.setInlineMarkInBlock(protyle, type, action, textObj, remove) || [];
                const connectedNodes = rangeNodes.filter(node => node.isConnected);
                let offsetRange: Range;
                if (["block-ref", "file-annotation-ref", "inline-math"].includes(type) && connectedNodes.length > 0) {
                    offsetRange = document.createRange();
                    offsetRange.setStartBefore(connectedNodes[0]);
                    offsetRange.setEndAfter(connectedNodes[connectedNodes.length - 1]);
                } else {
                    const position = visibleOffsets.get(item);
                    offsetRange = focusByOffset(item.editableElement, position.start, position.end, false, true) as Range;
                }
                if (offsetRange) {
                    if (selectionRange) {
                        selectionRange.setEnd(offsetRange.endContainer, offsetRange.endOffset);
                    } else {
                        selectionRange = offsetRange.cloneRange();
                    }
                }
                newNodes.push(...connectedNodes);
            });
        }, options?.selectedRange ? getUndoFocusContext(protyle.wysiwyg.element, options.selectedRange, true) : undefined);
        if (selectionRange && options?.selectedRange) {
            if (options.preserveStart) {
                selectionRange.setStart(options.selectedRange.startContainer, options.selectedRange.startOffset);
            }
            if (options.preserveEnd) {
                selectionRange.setEnd(options.selectedRange.endContainer, options.selectedRange.endOffset);
            }
            this.range = selectionRange;
            if (options.focusRange) {
                focusByRange(this.range);
            }
        }
        if (memoOldHTMLs && this.inlineRenderDraft === undefined) {
            const memoElements = newNodes.filter(item => item.nodeType !== 3 &&
                ((item as HTMLElement).getAttribute("data-type") || "").split(" ").includes("inline-memo")) as HTMLElement[];
            const memoElement = memoElements[0];
            if (memoElement) {
                this.showRender(protyle, memoElement, memoElements, memoOldHTMLs);
            }
        }
        return newNodes;
    }

    private setInlineMarkInBlock(protyle: IProtyle, type: string, action: "range" | "toolbar",
                                 textObj?: ITextOption, remove?: boolean, focusRange = true,
                                 undoContext?: Record<string, string>, occlusionID?: string) {
        const nodeElement = hasClosestBlock(this.range.startContainer);
        if (!nodeElement || nodeElement.getAttribute("data-type") === "NodeCodeBlock") {
            return;
        }
        const editableElement = normalizeCalloutTitleRange(this.range, nodeElement,
            getContenteditableElement(nodeElement, this.range.startContainer));
        normalizeInlineMarkRange(this.range, editableElement);
        const isBatch = remove !== undefined;
        // 在提取选区内容之前确定格式操作，空选区继续使用光标处的输入格式。
        const removeFormat = !isBatch && !this.range.collapsed && INLINE_FORMAT_TYPES.includes(type) && !textObj ?
            getRangeInlineFormats(editableElement, this.range)?.includes(type) : undefined;
        let rangeTypes: string[] = [];
        this.range.cloneContents().childNodes.forEach((item: HTMLElement) => {
            if (item.nodeType !== 3) {
                rangeTypes = rangeTypes.concat((item.getAttribute("data-type") || "").split(" "));
            }
        });
        let rangeStartNextSibling = hasNextSibling(this.range.startContainer);
        while (rangeStartNextSibling && rangeStartNextSibling.nodeType === 1 && (rangeStartNextSibling as HTMLElement).tagName === "BR") {
            rangeStartNextSibling = hasNextSibling(rangeStartNextSibling);
        }
        const isSameNode = this.range.startContainer === this.range.endContainer ||
            (rangeStartNextSibling && rangeStartNextSibling === this.range.endContainer &&
                this.range.startContainer.parentElement === this.range.endContainer.parentElement);
        const rangeStartInlineElement = getInlineRangeElement(this.range.startContainer, editableElement);
        if (rangeStartInlineElement && isSameNode &&
            this.range.startOffset > -1 && this.range.endOffset <= this.range.endContainer.textContent.length) {
            rangeTypes = rangeTypes.concat((rangeStartInlineElement.getAttribute("data-type") || "").split(" "));
        }
        const selectText = stripSemanticMarkersFromRangeText(this.range);
        const isInSameExcludedFontFamilyElement = INLINE_FONT_FAMILY_EXCLUDED_TYPES.some(inlineType => {
            const startElement = hasClosestByAttribute(this.range.startContainer, "data-type", inlineType);
            return startElement && startElement ===
                hasClosestByAttribute(this.range.endContainer, "data-type", inlineType);
        });
        if (type === "text" && textObj?.type === "fontFamily" && isInSameExcludedFontFamilyElement) {
            return;
        }
        let keepZWPS = false;
        // ctrl+b/u/i  https://github.com/siyuan-note/siyuan/issues/14820
        const rangeStartMarkerLength = getSemanticMarkerPrefixLengthForNode(this.range.startContainer);
        if (!selectText && ((rangeStartMarkerLength > 0 && this.range.startOffset === rangeStartMarkerLength) ||
            (this.range.startOffset === 1 && this.range.startContainer.textContent === Constants.ZWSP))) {
            let newElement;
            if (this.range.startContainer.nodeType === 1) {
                newElement = this.range.startContainer as HTMLElement;
            } else {
                newElement = this.range.startContainer.parentElement;
            }
            if (newElement.tagName === "SPAN" && newElement !== editableElement) {
                rangeTypes = rangeTypes.concat((newElement.getAttribute("data-type") || "").split(" "));
                this.range.setStart(newElement.firstChild, 0);
                this.range.setEnd(newElement.lastChild, newElement.lastChild.textContent.length || 0);
                keepZWPS = true;
            }
        }
        if (rangeTypes.length === 1) {
            // https://github.com/siyuan-note/siyuan/issues/6501
            // https://github.com/siyuan-note/siyuan/issues/12877
            if (["block-ref", "virtual-block-ref", "file-annotation-ref", "a", "inline-memo", "inline-math", "tag"].includes(rangeTypes[0]) && type === "clear") {
                return;
            }
        }
        // https://github.com/siyuan-note/siyuan/issues/14534
        if (rangeTypes.includes("text") && type === "text" && textObj && this.range.startContainer.nodeType === 3 && this.range.startContainer === this.range.endContainer) {
            const selectParentElement = this.range.startContainer.parentElement;
            if (selectParentElement && hasSameTextStyle(null, selectParentElement, textObj)) {
                return;
            }
        }
        fixTableRange(this.range);

        let contents;
        let html;
        let needWrapTarget;
        if (getInlineRangeElement(this.range.startContainer, editableElement) && isSameNode) {
            if (this.range.startOffset > -1 && this.range.endOffset <= this.range.endContainer.textContent.length) {
                needWrapTarget = this.range.startContainer.parentElement;
            }
            const startPreviousSibling = hasPreviousSibling(this.range.startContainer);
            const endNextSibling = hasNextSibling(this.range.endContainer);
            if ((
                    this.range.startOffset !== 0 ||
                    // https://github.com/siyuan-note/siyuan/issues/14869
                    (this.range.startOffset === 0 && startPreviousSibling &&
                        (startPreviousSibling.nodeType === 3 || (startPreviousSibling as HTMLElement).tagName === "BR") &&
                        this.range.startContainer.previousSibling.parentElement === this.range.startContainer.parentElement)
                ) && (
                    this.range.endOffset !== this.range.endContainer.textContent.length ||
                    // https://github.com/siyuan-note/siyuan/issues/14869#issuecomment-2911553387
                    (
                        this.range.endOffset === this.range.endContainer.textContent.length && endNextSibling &&
                        (endNextSibling.nodeType === 3 || (endNextSibling as HTMLElement).tagName === "BR") &&
                        this.range.endContainer.nextSibling.parentElement === this.range.endContainer.parentElement
                    )
                ) &&
                !(rangeStartMarkerLength > 0 && this.range.startOffset <= rangeStartMarkerLength)) {
                // 切割元素
                const parentElement = this.range.startContainer.parentElement;
                const afterElement = document.createElement("span");
                const attributes = parentElement.attributes;
                for (let i = 0; i < attributes.length; i++) {
                    afterElement.setAttribute(attributes[i].name, attributes[i].value);
                }
                prepareInlineElementBoundaryMutation(this.range);
                this.range.insertNode(document.createElement("wbr"));
                html = nodeElement.outerHTML;
                contents = this.range.extractContents();
                this.range.setEnd(parentElement.lastChild, parentElement.lastChild.textContent.length);
                afterElement.append(this.range.extractContents());
                parentElement.after(afterElement);
                this.range.setStartBefore(afterElement);
                this.range.collapse(true);
            }
        }
        let isEndSpan = false;
        // https://github.com/siyuan-note/siyuan/issues/7200
        if (this.range.endOffset === this.range.endContainer.textContent.length &&
            canExpandInlineRangeToParent(this.range.endContainer, editableElement) &&
            !hasNextSibling(this.range.endContainer)) {
            this.range.setEndAfter(this.range.endContainer.parentElement);
            isEndSpan = true;
        }
        if (this.range.startOffset === 0 &&
            canExpandInlineRangeToParent(this.range.startContainer, editableElement) &&
            !hasPreviousSibling(this.range.startContainer)) {
            this.range.setStartBefore(this.range.startContainer.parentElement);
        }
        if (!html) {
            prepareInlineElementBoundaryMutation(this.range);
            this.range.insertNode(document.createElement("wbr"));
            html = nodeElement.outerHTML;
            contents = this.range.extractContents();
        }
        this.mergeNode(contents.childNodes);
        contents.childNodes.forEach((item: HTMLElement) => {
            if (item.nodeType === 3 && item.textContent === Constants.ZWSP) {
                item.remove();
            }
            if (item.nodeType === 1 && item.textContent === "" && item.tagName === "SPAN") {
                item.remove();
            }
        });
        if (selectText && this.range.startContainer.nodeType !== 3) {
            let emptyNode: Element = this.range.startContainer.childNodes[this.range.startOffset] as HTMLElement;
            if (!emptyNode) {
                emptyNode = this.range.startContainer.childNodes[this.range.startOffset - 1] as HTMLElement;
            }
            if (emptyNode && emptyNode.nodeType === 3) {
                if ((this.range.startContainer as HTMLElement).tagName === "DIV") {
                    emptyNode = emptyNode.previousSibling as HTMLElement;
                } else {
                    emptyNode = this.range.startContainer as HTMLElement;
                }
            }
            if (emptyNode && emptyNode.nodeType !== 3 &&
                (hasSemanticInlineType(emptyNode.getAttribute("data-type")) ?
                    getSemanticInlineVisibleText(emptyNode) : emptyNode.textContent.replace(Constants.ZWSP, "")) === "" &&
                canRemoveEmptyInlineElement(emptyNode, editableElement)) {
                emptyNode.remove();
            }
        }
        // 选择 span 中的部分需进行包裹
        if (needWrapTarget) {
            const attributes = needWrapTarget.attributes;
            contents.childNodes.forEach(item => {
                if (item.nodeType === 3) {
                    const spanElement = document.createElement("span");
                    for (let i = 0; i < attributes.length; i++) {
                        spanElement.setAttribute(attributes[i].name, attributes[i].value);
                    }
                    spanElement.textContent = item.textContent;
                    item.replaceWith(spanElement);
                }
            });
        }
        const toolbarElement = isMobile() ? document.querySelector("#keyboardToolbar .keyboard__dynamic") : this.element;
        const actionBtn = action === "toolbar" ? toolbarElement.querySelector(`[data-type="${type}"]`) : undefined;
        const newNodes: Node[] = [];
        let startContainer: Node;
        let endContainer: Node;
        let startOffset: number;
        let endOffset: number;
        const shouldRemove = remove ?? removeFormat ?? (type === "clear" ||
            actionBtn?.classList.contains("protyle-toolbar__item--current") || (
            action === "range" && rangeTypes.length > 0 && rangeTypes.includes(type) && !textObj
        ));
        if (shouldRemove) {
            // 移除
            if (type === "clear") {
                toolbarElement.querySelectorAll('[data-type="strong"],[data-type="em"],[data-type="u"],[data-type="s"],[data-type="mark"],[data-type="sup"],[data-type="sub"],[data-type="kbd"],[data-type="mark"],[data-type="code"]').forEach(item => {
                    item.classList.remove("protyle-toolbar__item--current");
                });
            } else if (actionBtn) {
                actionBtn.classList.remove("protyle-toolbar__item--current");
            }
            if (contents.childNodes.length === 0) {
                rangeTypes.find((itemType, index) => {
                    if (type === itemType) {
                        rangeTypes.splice(index, 1);
                        return true;
                    }
                });
                if (rangeTypes.length === 0 || type === "clear") {
                    newNodes.push(document.createTextNode(Constants.ZWSP));
                    startContainer = newNodes[0];
                } else {
                    let removeIndex = 0;
                    while (removeIndex < rangeTypes.length) {
                        if (["inline-memo", "text", "block-ref", "virtual-block-ref", "file-annotation-ref", "a"].includes(rangeTypes[removeIndex])) {
                            rangeTypes.splice(removeIndex, 1);
                        } else {
                            ++removeIndex;
                        }
                    }
                    const inlineElement = document.createElement("span");
                    inlineElement.setAttribute("data-type", rangeTypes.join(" "));
                    inlineElement.textContent = getInlinePlaceholder(rangeTypes.join(" "));
                    newNodes.push(inlineElement);
                    startContainer = newNodes[0].firstChild;
                }
                keepZWPS = true;
                startOffset = 1;
            }
            contents.childNodes.forEach((item: HTMLElement) => {
                if (item.nodeType !== 3 && item.tagName !== "BR" && item.tagName !== "IMG" && !item.classList.contains("img")) {
                    const wasSemanticInline = hasSemanticInlineType(item.getAttribute("data-type"));
                    const types = (item.getAttribute("data-type") || "").split(" ");
                    if (type === "clear") {
                        for (let i = 0; i < types.length; i++) {
                            if (textObj && textObj.type === "text") {
                                if ("text" === types[i]) {
                                    types.splice(i, 1);
                                    i--;
                                }
                            } else {
                                if (["kbd", "text", "strong", "em", "u", "s", "mark", "sup", "sub", "code"].includes(types[i])) {
                                    types.splice(i, 1);
                                    i--;
                                }
                            }
                        }
                    } else {
                        types.find((itemType, typeIndex) => {
                            if (type === itemType) {
                                types.splice(typeIndex, 1);
                                return true;
                            }
                        });
                    }
                    if (types.length === 0) {
                        if (wasSemanticInline) {
                            removeSemanticInlineExternalBoundaries(item);
                        }
                        newNodes.push(document.createTextNode(wasSemanticInline ?
                            stripSemanticInternalMarkerPrefix(item.textContent) : item.textContent));
                    } else {
                        if (type === "clear") {
                            item.style.color = "";
                            item.style.webkitTextFillColor = "";
                            item.style.webkitTextStroke = "";
                            item.style.textShadow = "";
                            item.style.backgroundColor = "";
                            item.style.fontSize = "";
                            item.style.fontFamily = "";
                            item.style.direction = "";
                            item.style.unicodeBidi = "";
                        }
                        item.setAttribute("data-type", types.join(" "));
                        if (!types.includes("mark")) {
                            delete item.dataset.occlusionId;
                        }
                        if (hasSemanticInlineType(types.join(" "))) {
                            setSemanticInlineElementMarker(item, "canonical");
                        } else if (wasSemanticInline) {
                            removeSemanticInlineExternalBoundaries(item);
                            setSemanticInlineElementMarker(item, "remove");
                        }
                        newNodes.push(item);
                    }
                } else {
                    newNodes.push(item);
                }
            });
        } else {
            // 添加
            if (actionBtn && type !== "text" && !toolbarElement.classList.contains("fn__none")) {
                actionBtn.classList.add("protyle-toolbar__item--current");
            }
            if (selectText === "" || (type === "text" && textObj?.type === "fontFamily" &&
                !selectText.split(Constants.ZWSP).join("") && contents.childNodes.length === 0)) {
                const inlineElement = document.createElement("span");
                rangeTypes.push(type);

                // 遇到以下类型结尾不应继承 https://github.com/siyuan-note/siyuan/issues/7200
                if (isEndSpan) {
                    let removeIndex = 0;
                    while (removeIndex < rangeTypes.length) {
                        if (["inline-memo", "text", "block-ref", "virtual-block-ref", "file-annotation-ref", "a"].includes(rangeTypes[removeIndex])) {
                            rangeTypes.splice(removeIndex, 1);
                        } else {
                            ++removeIndex;
                        }
                    }
                    // https://github.com/siyuan-note/siyuan/issues/14421
                    if (rangeTypes.length === 0) {
                        rangeTypes.push(type);
                    }
                }
                inlineElement.setAttribute("data-type", [...new Set(rangeTypes)].join(" "));
                inlineElement.textContent = getInlinePlaceholder(inlineElement.getAttribute("data-type"));
                setFontStyle(inlineElement, textObj, this.inlineRenderDraft);
                newNodes.push(inlineElement);
                keepZWPS = true;
            } else {
                // https://github.com/siyuan-note/siyuan/issues/7477
                // https://github.com/siyuan-note/siyuan/issues/8825
                if (type === "block-ref") {
                    while (contents.childNodes.length > 1) {
                        contents.childNodes[0].remove();
                    }
                }
                contents.childNodes.forEach((item: HTMLElement) => {
                    let removeText = "";
                    if (item.nodeType === 3 && item.textContent) {
                        // https://github.com/siyuan-note/siyuan/issues/14204
                        while (item.textContent.endsWith("\n")) {
                            item.textContent = item.textContent.substring(0, item.textContent.length - 1);
                            removeText += "\n";
                        }
                        if (item.textContent) {
                            const inlineElement = document.createElement("span");
                            inlineElement.setAttribute("data-type", type);
                            inlineElement.textContent = hasSemanticInlineType(type) ?
                                normalizeSemanticInternalMarkerPrefix(item.textContent) : item.textContent;
                            if (type === "a") {
                                if (!inlineElement.textContent) {
                                    inlineElement.textContent = "*";
                                }
                                textObj.color = textObj.color.split(Constants.ZWSP)[0];
                            }
                            setFontStyle(inlineElement, textObj, this.inlineRenderDraft);

                            if (type === "text" && !inlineElement.getAttribute("style")) {
                                newNodes.push(item);
                            } else {
                                newNodes.push(inlineElement);
                            }
                        }
                    } else if (item.nodeType === 1) {
                        const wasSemanticInline = hasSemanticInlineType(item.getAttribute("data-type"));
                        let types = (item.getAttribute("data-type") || "").split(" ");
                        if (type === "text" && textObj?.type === "fontFamily" &&
                            hasInlineFontFamilyExcludedType(types)) {
                            newNodes.push(item);
                            return;
                        }
                        for (let i = 0; i < types.length; i++) {
                            // "backslash", "virtual-block-ref", "search-mark" 只能单独存在
                            if (["backslash", "virtual-block-ref", "search-mark"].includes(types[i])) {
                                types.splice(i, 1);
                                i--;
                            }
                        }
                        // 旧数据取消标记后可能仍带有挖空 ID，重新标记时不能把文字加回原卡。
                        if (type === "mark" && !types.includes("mark")) {
                            delete item.dataset.occlusionId;
                        }
                        if (!types.includes("img")) {
                            types.push(type);
                        }
                        // 上标和下标不能同时存在 https://github.com/siyuan-note/insider/issues/1049
                        if (type === "sub" && types.includes("sup")) {
                            types.find((item, index) => {
                                if (item === "sup") {
                                    types.splice(index, 1);
                                    toolbarElement.querySelector('[data-type="sup"]').classList.remove("protyle-toolbar__item--current");
                                    return true;
                                }
                            });
                        } else if (type === "sup" && types.includes("sub")) {
                            types.find((item, index) => {
                                if (item === "sub") {
                                    types.splice(index, 1);
                                    toolbarElement.querySelector('[data-type="sub"]').classList.remove("protyle-toolbar__item--current");
                                    return true;
                                }
                            });
                        } else if (type === "block-ref" && (types.includes("a") || types.includes("file-annotation-ref"))) {
                            // 虚拟引用和链接/标注不能同时存在
                            types.find((item, index) => {
                                if (item === "a" || item === "file-annotation-ref") {
                                    types.splice(index, 1);
                                    return true;
                                }
                            });
                        } else if (type === "a" && (types.includes("block-ref") || types.includes("file-annotation-ref"))) {
                            // 链接和引用/标注不能同时存在
                            types.find((item, index) => {
                                if (item === "block-ref" || item === "file-annotation-ref") {
                                    types.splice(index, 1);
                                    return true;
                                }
                            });
                        } else if (type === "file-annotation-ref" && (types.includes("block-ref") || types.includes("a"))) {
                            // 引用和链接/标注不能同时存在
                            types.find((item, index) => {
                                if (item === "block-ref" || item === "a") {
                                    types.splice(index, 1);
                                    return true;
                                }
                            });
                        } else if (type === "inline-memo" && types.includes("inline-math")) {
                            // 数学公式和备注不能同时存在
                            types.find((item, index) => {
                                if (item === "inline-math") {
                                    types.splice(index, 1);
                                    return true;
                                }
                            });
                            if (item.querySelector(".katex")) {
                                // 选中完整的数学公式才进行备注 https://github.com/siyuan-note/siyuan/issues/13667
                                item.textContent = item.getAttribute("data-content");
                            }
                        } else if (type === "inline-math" && types.includes("inline-memo")) {
                            // 数学公式和备注不能同时存在
                            types.find((item, index) => {
                                if (item === "inline-memo") {
                                    types.splice(index, 1);
                                    return true;
                                }
                            });
                        }
                        types = [...new Set(types)];
                        if (item.tagName !== "BR" && item.tagName !== "IMG" && !types.includes("img")) {
                            item.setAttribute("data-type", types.join(" "));
                            if (hasSemanticInlineType(types.join(" "))) {
                                setSemanticInlineElementMarker(item, "canonical");
                            } else if (wasSemanticInline) {
                                setSemanticInlineElementMarker(item, "remove");
                            }
                            if (type === "a") {
                                if (!item.textContent) {
                                    item.textContent = "*";
                                }
                                textObj.color = textObj.color.split(Constants.ZWSP)[0];
                            }
                            setFontStyle(item, textObj, this.inlineRenderDraft);
                            if (types.includes("text") && !item.getAttribute("style")) {
                                if (types.length === 1) {
                                    const tempText = document.createTextNode(item.textContent);
                                    newNodes.push(tempText);
                                } else {
                                    types.splice(types.indexOf("text"), 1);
                                    item.setAttribute("data-type", types.join(" "));
                                    newNodes.push(item);
                                }
                            } else {
                                newNodes.push(item);
                            }
                        } else {
                            newNodes.push(item);
                        }
                    }
                    if (removeText) {
                        newNodes.push(document.createTextNode(removeText));
                    }
                });
            }
        }
        // 插入元素
        for (let i = newNodes.length - 1; i > -1; i--) {
            const node = newNodes[i];
            if (type === "tag" && !shouldRemove && node instanceof HTMLElement) {
                markNewTag(protyle, node);
            }
            if (occlusionID && node instanceof HTMLElement && node.matches('span[data-type~="mark"]')) {
                node.dataset.occlusionId = occlusionID;
            }
            this.range.insertNode(node);
        }
        if (newNodes.length === 1 && (newNodes[0].textContent === Constants.ZWSP ||
            (newNodes[0].nodeType !== Node.TEXT_NODE && hasSemanticInlineType(
                (newNodes[0] as HTMLElement).getAttribute("data-type")) &&
                getSemanticInternalMarkerPrefixLength(newNodes[0].textContent) === newNodes[0].textContent.length))) {
            const semanticTextNode = newNodes[0].nodeType === Node.ELEMENT_NODE &&
                hasSemanticInlineType((newNodes[0] as HTMLElement).getAttribute("data-type")) ?
                getSemanticInlineFirstTextNode(newNodes[0] as HTMLElement) : undefined;
            if (semanticTextNode) {
                this.range.setStart(semanticTextNode,
                    getSemanticInternalMarkerPrefixLength(semanticTextNode.data));
            } else {
                this.range.setStart(newNodes[0], 1);
            }
            this.range.collapse(true);
            if (newNodes[0].nodeType !== 3) {
                // 不选中后，ctrl+g 光标重置
                const currentType = ((newNodes[0] as HTMLElement).getAttribute("data-type") || "").split(" ");
                if (currentType.includes("code") || currentType.includes("tag") || currentType.includes("kbd")) {
                    keepZWPS = false;
                }
            }
        }
        if (!keepZWPS) {
            // 合并元素
            for (let i = 0; i <= newNodes.length; i++) {
                let previousElement = i === newNodes.length ? newNodes[i - 1] as HTMLElement : hasPreviousSibling(newNodes[i]) as HTMLElement;
                if (previousElement.nodeType === 3 && previousElement.textContent === Constants.ZWSP) {
                    previousElement = hasPreviousSibling(previousElement) as HTMLElement;
                    if (previousElement) {
                        previousElement.nextSibling.remove();
                    }
                }
                let currentNode = newNodes[i] as HTMLElement;
                if (!currentNode) {
                    currentNode = hasNextSibling(newNodes[i - 1]) as HTMLElement;
                    if (currentNode && currentNode.nodeType === 3 && currentNode.textContent === Constants.ZWSP) {
                        currentNode = hasNextSibling(currentNode) as HTMLElement;
                        if (currentNode) {
                            currentNode.previousSibling.remove();
                        }
                    }
                }
                if (currentNode && currentNode.nodeType !== 3) {
                    if (currentNode.dataset.occlusionId === previousElement?.dataset?.occlusionId &&
                        mergeSameInlineElement(currentNode, previousElement)) {
                        const currentType = (currentNode.getAttribute("data-type") || "").split(" ");
                        if (!currentType.includes("inline-math")) {
                            if (i === 0) {
                                startContainer = currentNode;
                                startOffset = previousElement.textContent.length;
                            } else if (i === newNodes.length) {
                                endContainer = currentNode;
                                endOffset = previousElement.textContent.length;
                                if (!startContainer) {
                                    startContainer = currentNode;
                                } else if (startContainer === previousElement) {
                                    startContainer = currentNode;
                                }
                            }
                        }
                        previousElement.remove();
                        if (i > 0) {
                            newNodes.splice(i - 1, 1);
                            i--;
                        }
                        if (newNodes.length === 0) {
                            newNodes.push(currentNode);
                            break;
                        }
                    }
                }
            }
            // 整理 zwsp
            for (let i = 0; i <= newNodes.length; i++) {
                const previousElement = i === newNodes.length ? newNodes[i - 1] as HTMLElement : hasPreviousSibling(newNodes[i]) as HTMLElement;
                let currentNode = newNodes[i] as HTMLElement;
                if (!currentNode) {
                    currentNode = hasNextSibling(newNodes[i - 1]) as HTMLElement;
                }
                if (!currentNode) {
                    if (previousElement.nodeType !== 3) {
                        const currentType = (previousElement.getAttribute("data-type") || "").split(" ");
                        if (currentType.includes("code") || currentType.includes("tag") || currentType.includes("kbd")) {
                            previousElement.insertAdjacentText("afterend", Constants.ZWSP);
                        }
                    }
                    break;
                }
                if (currentNode.nodeType === 3) {
                    if (previousElement && previousElement.nodeType === 3) {
                        if (currentNode.textContent.startsWith(Constants.ZWSP)) {
                            currentNode.textContent = currentNode.textContent.substring(1);
                        }
                        if (previousElement.textContent.endsWith(Constants.ZWSP)) {
                            previousElement.textContent = previousElement.textContent.substring(0, previousElement.textContent.length - 1);
                        }
                    } else {
                        const previousType = previousElement ? (previousElement.getAttribute("data-type") || "").split(" ") : [];
                        if (previousType.includes("code") || previousType.includes("tag") || previousType.includes("kbd")) {
                            if (!currentNode.textContent.startsWith(Constants.ZWSP)) {
                                currentNode.textContent = Constants.ZWSP + currentNode.textContent;
                            }
                        } else if (currentNode.textContent.startsWith(Constants.ZWSP)) {
                            currentNode.textContent = currentNode.textContent.substring(1);
                        }
                    }
                } else {
                    const currentType = currentNode.nodeType === 3 ? [] : (currentNode.getAttribute("data-type") || "").split(" ");
                    if (currentType.includes("code") || currentType.includes("tag") || currentType.includes("kbd")) {
                        if (!previousElement || (previousElement.nodeType === 3 && previousElement.textContent.endsWith("\n"))) {
                            currentNode.insertAdjacentText("beforebegin", Constants.ZWSP);
                        }
                    } else if (currentNode.textContent.startsWith(Constants.ZWSP)) {
                        currentNode.textContent = currentNode.textContent.substring(1);
                    }
                    if (previousElement && previousElement.nodeType !== 3) {
                        const previousType = (previousElement.getAttribute("data-type") || "").split(" ");
                        if (previousType.includes("code") || previousType.includes("tag") || previousType.includes("kbd")) {
                            currentNode.insertAdjacentText("beforebegin", Constants.ZWSP);
                        }
                    }
                }
            }
        }
        normalizeSemanticInlineElements(nodeElement);
        nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
        if (!isBatch) {
            updateTransaction(protyle, nodeElement, html, undoContext);
        }
        nodeElement.querySelectorAll("wbr").forEach(item => {
            item.remove();
        });
        if (startContainer && typeof startOffset === "number") {
            if (startContainer.nodeType === 3) {
                this.range.setStart(startContainer, startOffset);
            } else {
                this.range.setStart(startContainer.firstChild, startOffset);
            }
        }

        if (endContainer && typeof endOffset === "number") {
            if (endContainer.nodeType === 3) {
                this.range.setEnd(endContainer, endOffset);
            } else {
                this.range.setEnd(endContainer.firstChild, endOffset);
            }
        }
        if (!isBatch && focusRange) {
            focusByRange(this.range);
        }

        const showMenuElement = newNodes[0] as HTMLElement;
        if (showMenuElement && showMenuElement.nodeType !== 3) {
            const showMenuTypes = (showMenuElement.getAttribute("data-type") || "").split(" ");
            if (type === "inline-math") {
                mathRender(nodeElement);
                if (!isBatch && this.inlineRenderDraft === undefined && selectText === "" && showMenuTypes.includes("inline-math")) {
                    protyle.toolbar.showRender(protyle, showMenuElement, undefined, html);
                }
            } else if (type === "inline-memo") {
                if (!isBatch && this.inlineRenderDraft === undefined && showMenuTypes.includes("inline-memo")) {
                    protyle.toolbar.showRender(protyle, showMenuElement, newNodes as Element[], html);
                }
            } else if (type === "a") {
                if (!isBatch && showMenuTypes.includes("a") &&
                    ((hasSemanticInlineType(showMenuElement.getAttribute("data-type")) ?
                        getSemanticInlineVisibleText(showMenuElement) :
                        showMenuElement.textContent.replace(Constants.ZWSP, "")) === "" ||
                        !showMenuElement.getAttribute("data-href"))) {
                    linkMenu(protyle, showMenuElement, showMenuElement.getAttribute("data-href") ? true : false);
                }
            }
        }
        // 新建空标签后进入标签搜索状态，便于选择已有标签
        if (type === "tag" && !isBatch) {
            const tagElement = newNodes.find((item): item is HTMLElement =>
                item.nodeType === Node.ELEMENT_NODE &&
                ((item as HTMLElement).getAttribute("data-type") || "").split(" ").includes("tag"));
            if (tagElement && getSemanticInlineVisibleText(tagElement) === "") {
                protyle.hint.startHashTagSearch(protyle, tagElement);
            }
        }
        return newNodes;
    }

    public openNewInlineRenderSheet(protyle: IProtyle, type: "inline-math" | "inline-memo", initial: string) {
        if (protyle.disabled) return;
        const selection = createNewFileSelectionContext(protyle, this.range);
        if (!selection) return;
        const title = type === "inline-math" ? window.siyuan.languages["inline-math"] : window.siyuan.languages.memo;
        const sheet = openMobileEditorSheet(protyle, title, `<div class="b3-dialog__content editor-tool-sheet__content">
    <textarea class="b3-text-field editor-tool-sheet__text" spellcheck="false" aria-label="${escapeAttr(title)}"></textarea>
</div>${mobileEditorSheetActions(window.siyuan.languages.confirm)}`, {
            range: this.range,
            save: () => {
                const value = type === "inline-math" ? input.value.replace(/[\r\n]+/g, "") : input.value;
                if (!value) return;
                if (!isNewFileSelectionValid(protyle, selection)) return false;
                this.range = selection.range.cloneRange();
                this.inlineRenderDraft = value;
                try {
                    this.setInlineMark(protyle, type, "range", {type, color: value});
                } finally {
                    this.inlineRenderDraft = undefined;
                }
            },
        });
        if (!sheet) return;
        const input = sheet.dialog.element.querySelector("textarea");
        input.value = initial;
        sheet.dialog.focusWhenReady(() => input, {select: true, showKeyboard: true});
    }

    public showRender(protyle: IProtyle, renderElement: Element, updateElements?: Element[],
                      oldHTML?: string | Map<string, string>) {
        if (!protyle.wysiwyg.element.contains(renderElement) || !hasClosestBlock(renderElement)) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(renderElement)) {
            return;
        }
        const nodeElement = hasClosestBlock(renderElement);
        if (!nodeElement) {
            return;
        }
        const mobile = isMobile();
        // https://github.com/siyuan-note/siyuan/issues/17814
        if (!mobile) nodeElement.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
        hideElements(["hint", "select"], protyle);
        window.siyuan.menus.menu.remove();
        const id = nodeElement.getAttribute("data-node-id");
        const types = (renderElement.getAttribute("data-type") || "").split(" ");
        const html = oldHTML instanceof Map ? oldHTML.get(id) || nodeElement.outerHTML :
            oldHTML || nodeElement.outerHTML;
        const updateBlockElements = new Set<Element>();
        if (oldHTML instanceof Map) {
            updateElements?.forEach(item => {
                const blockElement = hasClosestBlock(item);
                if (blockElement) {
                    updateBlockElements.add(blockElement);
                }
            });
        }
        let title = types.includes("NodeCodeBlock") ? window.siyuan.languages.code : "HTML";
        const placeholder = "";
        const isInlineMemo = types.includes("inline-memo");
        switch (renderElement.getAttribute("data-subtype")) {
            case "abc":
                title = window.siyuan.languages.staff;
                break;
            case "echarts":
                title = window.siyuan.languages.chart;
                break;
            case "flowchart":
                title = "Flow Chart";
                break;
            case "graphviz":
                title = "Graphviz";
                break;
            case "mermaid":
                title = "Mermaid";
                break;
            case "plantuml":
                title = "UML";
                break;
            case "math":
                if (types.includes("NodeMathBlock")) {
                    title = window.siyuan.languages.math;
                } else {
                    title = window.siyuan.languages["inline-math"];
                }
                break;
        }
        if (types.includes("NodeBlockQueryEmbed")) {
            title = window.siyuan.languages.blockEmbed;
        } else if (isInlineMemo) {
            title = window.siyuan.languages.memo;
        }
        if (!mobile) {
            this.subElement.style.padding = "0";
            this.subElement.style.display = "flex";
            this.subElement.style.flexDirection = "column";
            // 初始宽度由面板决定，滚动区与文本域 width:100% 跟随，拖拽缩放后由 moveResize 改写面板宽度
            this.subElement.style.width = Math.max(480, renderElement.clientWidth * 0.7) + "px";
            this.subElement.innerHTML = `<div class="fn__flex-column"><div class="block__icons block__icons--menu fn__flex" style="border-radius: var(--b3-border-radius-b) var(--b3-border-radius-b) 0 0;">
    <span class="fn__flex-1 resize__move" style="line-height: 24px;">
        ${title}
    </span>
    <span class="fn__space"></span>
    <button data-type="refresh" class="block__icon block__icon--show b3-tooltips b3-tooltips__n block__icon--active${types.includes("NodeBlockQueryEmbed") ? " fn__none" : ""}" aria-label="${window.siyuan.languages.refresh}"><svg><use xlink:href="#iconRefresh"></use></svg></button>
    <span class="fn__space"></span>
    <button data-type="before" class="block__icon block__icon--show b3-tooltips b3-tooltips__n${protyle.disabled ? " fn__none" : ""}" aria-label="${window.siyuan.languages.insertBefore}"><svg><use xlink:href="#iconBefore"></use></svg></button>
    <span class="fn__space${protyle.disabled ? " fn__none" : ""}"></span>
    <button data-type="after" class="block__icon block__icon--show b3-tooltips b3-tooltips__n${protyle.disabled ? " fn__none" : ""}" aria-label="${window.siyuan.languages.insertAfter}"><svg><use xlink:href="#iconAfter"></use></svg></button>
    <span class="fn__space${protyle.disabled ? " fn__none" : ""}"></span>
    <button data-type="export" class="block__icon block__icon--show b3-tooltips b3-tooltips__n${getHostCapabilities().documentImportExport ? "" : " fn__none"}" aria-label="${window.siyuan.languages.export} ${window.siyuan.languages.image}"><svg><use xlink:href="#iconDownload"></use></svg></button>
    <span class="fn__space${getHostCapabilities().documentImportExport ? "" : " fn__none"}"></span>
    <button data-type="pin" class="block__icon block__icon--show b3-tooltips b3-tooltips__n" aria-label="${window.siyuan.languages.pin}"><svg><use xlink:href="#iconPin"></use></svg></button>
    <span class="fn__space"></span>
    <button data-type="close" class="block__icon block__icon--show b3-tooltips b3-tooltips__n" aria-label="${window.siyuan.languages.close}"><svg><use xlink:href="#iconClose"></use></svg></button>
</div>
<div class="protyle-util__scroll"><div class="fn__flex"><div class="protyle-linenumber__rows"></div><textarea ${protyle.disabled ? " readonly" : ""} spellcheck="false" class="b3-text-field b3-text-field--text fn__flex-1" placeholder="${placeholder}" style="overflow:hidden;resize:none;font-family: var(--b3-font-family-editor-code, var(--b3-font-family-code));font-weight: var(--b3-font-weight-editor-code, 400);"></textarea></div></div></div>
<div class="resize__rd"></div><div class="resize__ld"></div><div class="resize__lt"></div><div class="resize__rt"></div><div class="resize__r"></div><div class="resize__d"></div><div class="resize__t"></div><div class="resize__l"></div>`;
        }
        const gutter = this.subElement.querySelector(".protyle-linenumber__rows") as HTMLElement;
        const renderTextareaLineNumber = () => {
            // textarea 末尾的 \n 视觉上会占一行空行，行号需保留该空行，故不去除末尾空串
            const lineList = textElement.value.split(/\r\n|\r|\n/);
            // textarea 默认软换行，需用镜像元素测量每个源码行折行后的实际高度，行号才能与可视行对齐
            const textCs = window.getComputedStyle(textElement);
            const mirror = document.createElement("div");
            mirror.style.position = "absolute";
            mirror.style.visibility = "hidden";
            mirror.style.whiteSpace = "pre-wrap";
            // textarea 的软换行接近 overflow-wrap: break-word，而非 word-break，否则长标识符断点不一致
            mirror.style.overflowWrap = "break-word";
            mirror.style.wordBreak = "normal";
            mirror.style.tabSize = textCs.tabSize;
            mirror.style.fontFamily = textCs.fontFamily;
            mirror.style.fontSize = textCs.fontSize;
            mirror.style.lineHeight = textCs.lineHeight;
            mirror.style.fontWeight = textCs.fontWeight;
            mirror.style.fontVariantLigatures = textCs.fontVariantLigatures;
            mirror.style.letterSpacing = textCs.letterSpacing;
            // 宽度需与 textarea 文本区一致：clientWidth 减去左右内边距
            mirror.style.width = textElement.getBoundingClientRect().width + "px";
            mirror.style.boxSizing = "border-box";
            mirror.style.padding = "4px 8px";
            mirror.innerHTML = lineList.map(line => `<div>${line.trim() ? escapeHtml(line) : "&nbsp;"}</div>`).join("");
            // 挂到行号栏所在容器，保证字体上下文一致
            (gutter.parentElement || document.body).appendChild(mirror);
            let spansHTML = "";
            for (let i = 0; i < lineList.length; i++) {
                spansHTML += `<span style="height:${mirror.children[i].clientHeight}px"></span>`;
            }
            mirror.remove();
            gutter.innerHTML = spansHTML;
        };
        const autoHeight = () => {
            renderTextareaLineNumber();
            if (this.subElement.firstElementChild.getAttribute("data-drag") === "true") {
                if (textElement.getBoundingClientRect().bottom > window.innerHeight) {
                    this.subElement.style.top = window.innerHeight - this.subElement.clientHeight + "px";
                }
                return;
            }
            const bottom = nodeRect.bottom === nodeRect.top ? nodeRect.bottom + 26 : nodeRect.bottom;
            if (this.subElement.clientHeight <= window.innerHeight - bottom || this.subElement.clientHeight <= nodeRect.top) {
                if (types.includes("inline-math") || isInlineMemo) {
                    setPosition(this.subElement, nodeRect.left, bottom, nodeRect.height || 26);
                } else {
                    setPosition(this.subElement, nodeRect.left + (nodeRect.width - this.subElement.clientWidth) / 2, bottom, nodeRect.height || 26);
                }
            } else {
                setPosition(this.subElement, nodeRect.right, bottom);
            }
        };
        const closeRender = () => {
            this.subElement.querySelector('[data-type="pin"]').setAttribute("aria-label", window.siyuan.languages.pin);
            hideElements(["util"], protyle);
        };
        const headerElement = !mobile && this.subElement.querySelector(".block__icons");
        if (headerElement) headerElement.addEventListener("click", (event: MouseEvent) => {
            const target = event.target as HTMLElement;
            const btnElement = hasClosestByClassName(target, "b3-tooltips");
            if (!btnElement) {
                if (event.detail === 2) {
                    const pingElement = headerElement.querySelector('[data-type="pin"]');
                    if (pingElement.getAttribute("aria-label") === window.siyuan.languages.unpin) {
                        pingElement.querySelector("svg use").setAttribute("xlink:href", "#iconPin");
                        pingElement.setAttribute("aria-label", window.siyuan.languages.pin);
                    } else {
                        pingElement.querySelector("svg use").setAttribute("xlink:href", "#iconUnpin");
                        pingElement.setAttribute("aria-label", window.siyuan.languages.unpin);
                    }
                    event.preventDefault();
                    event.stopPropagation();
                }
                return;
            }
            event.stopPropagation();
            switch (btnElement.getAttribute("data-type")) {
                case "close":
                    closeRender();
                    break;
                case "pin":
                    if (btnElement.getAttribute("aria-label") === window.siyuan.languages.unpin) {
                        btnElement.querySelector("svg use").setAttribute("xlink:href", "#iconPin");
                        btnElement.setAttribute("aria-label", window.siyuan.languages.pin);
                    } else {
                        btnElement.querySelector("svg use").setAttribute("xlink:href", "#iconUnpin");
                        btnElement.setAttribute("aria-label", window.siyuan.languages.unpin);
                    }
                    break;
                case "refresh":
                    btnElement.classList.toggle("block__icon--active");
                    break;
                case "before":
                    insertEmptyBlock(protyle, "beforebegin", id);
                    hideElements(["util"], protyle);
                    break;
                case "after":
                    insertEmptyBlock(protyle, "afterend", id);
                    hideElements(["util"], protyle);
                    break;
                case "export":
                    exportImg();
                    break;
            }
        });
        const exportImg = () => {
            if (!getHostCapabilities().documentImportExport) {
                return;
            }
            const msgId = showMessage(window.siyuan.languages.exporting, 0);
            if (renderElement.getAttribute("data-subtype") === "plantuml") {
                getPlantumlImageBlob(renderElement).then(async (blob) => {
                    if (!blob) {
                        return;
                    }
                    const formData = new ContractFormData({file: blob, type: blob.type.split(";")[0]});
                    await fetchPost("/api/export/exportAsFile", formData, (response) => {
                        saveExportFile(response.data.file, msgId);
                    });
                }).catch((error) => {
                    showMessage(escapeHtml(String(error)), 6000, "error");
                }).finally(() => {
                    hideMessage(msgId);
                });
                return;
            }
            setTimeout(() => {
                addScript(`${Constants.PROTYLE_CDN}/js/html-to-image.min.js?v=1.11.13`, "protyleHtml2image").then(() => {
                    (renderElement as HTMLHtmlElement).style.display = "inline-block";
                    window.htmlToImage.toBlob(renderElement).then(blob => {
                        (renderElement as HTMLHtmlElement).style.display = "";
                        const formData = new ContractFormData({file: blob, type: "image/png"});
                        fetchPost("/api/export/exportAsFile", formData, (response) => {
                            saveExportFile(response.data.file, msgId);
                        });
                    });
                });
            }, Constants.TIMEOUT_LOAD);
        };
        const textElement = mobile ? document.createElement("textarea") :
            this.subElement.querySelector<HTMLTextAreaElement>(".b3-text-field");
        const readSource = () => {
            if (types.includes("NodeHTMLBlock")) {
                return renderElement.querySelector("protyle-html")?.getAttribute("data-content") || "";
            }
            if (isInlineMemo) {
                return decodeInlineMemoContent(renderElement.getAttribute("data-inline-memo-content") || "");
            }
            return Lute.UnEscapeHTMLStr(renderElement.getAttribute("data-content") || "");
        };
        const initialSource = readSource();
        textElement.value = initialSource;
        const oldTextValue = textElement.value;
        let focusBeforeRender = false;
        if (!mobile) textElement.addEventListener("input", (event) => {
            if (!renderElement.parentElement) {
                return;
            }
            autoHeight();
            if (!this.subElement.querySelector('[data-type="refresh"]').classList.contains("block__icon--active")) {
                return;
            }
            if (types.includes("NodeHTMLBlock")) {
                renderElement.querySelector("protyle-html").setAttribute("data-content", textElement.value);
            } else if (isInlineMemo) {
                let inlineMemoElements;
                if (updateElements) {
                    inlineMemoElements = updateElements;
                } else {
                    inlineMemoElements = [renderElement];
                }
                inlineMemoElements.forEach((item) => {
                    if (item.nodeType !== 3) {
                        item.setAttribute("data-inline-memo-content", encodeInlineMemoContent(textElement.value));
                    }
                });
            } else {
                renderElement.setAttribute("data-content", escapeHtmlTextAndAttr(textElement.value));
                renderElement.removeAttribute("data-render");
            }
            if (!types.includes("NodeBlockQueryEmbed") || !types.includes("NodeHTMLBlock") || !isInlineMemo) {
                processRender(renderElement);
            }
            event.stopPropagation();
        });
        textElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (mobile && event.key === "Escape") return;
            event.stopPropagation();
            // 阻止 ctrl+m 缩小窗口 https://github.com/siyuan-note/siyuan/issues/5541
            if (matchHotKey(window.siyuan.config.keymap.editor.insert["inline-math"], event)) {
                event.preventDefault();
                return;
            }
            if (event.isComposing) {
                return;
            }
            if (event.key === "Escape" || matchHotKey("⌘↩", event)) {
                if (mobile) {
                    void mobileSheet?.dialog.requestClose("confirm");
                } else {
                    closeRender();
                }
            } else if (!mobile && types.includes("inline-math") && !event.altKey && !event.shiftKey && isNotCtrl(event) &&
                textElement.selectionStart === textElement.selectionEnd &&
                ((event.key === "ArrowLeft" && textElement.selectionStart === 0) ||
                    (event.key === "ArrowRight" && textElement.selectionEnd === textElement.value.length))) {
                focusBeforeRender = event.key === "ArrowLeft";
                closeRender();
                event.preventDefault();
            } else if (event.key === "Tab") {
                // https://github.com/siyuan-note/siyuan/issues/5270
                document.execCommand("insertText", false, "\t");
                event.preventDefault();
            } else if (electronUndo(event)) {
                return;
            }
        });
        const commit = () => {
            if (mobile && types.includes("inline-math")) textElement.value = textElement.value.replace(/[\r\n]+/g, "");
            if (mobile) {
                if (oldTextValue === textElement.value) return;
                if (!protyle.wysiwyg.element.contains(renderElement) || readSource() !== initialSource ||
                    (types.includes("NodeHTMLBlock") && !renderElement.querySelector("protyle-html"))) return false;
                nodeElement.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
            }
            const noChange = !renderElement.parentElement || protyle.disabled ||
                (textElement.value && oldTextValue === textElement.value);
            let inlineLastNode: Element;
            if (types.includes("NodeHTMLBlock") && !noChange) {
                let htmlText = textElement.value;
                if (htmlText) {
                    // 需移除首尾的空白字符与连续的换行 (空行) https://github.com/siyuan-note/siyuan/issues/7921
                    htmlText = htmlText.trim().replace(/\n+/g, "\n");
                    // 需一对 div 标签包裹，否则行内元素会解析错误 https://github.com/siyuan-note/siyuan/issues/6764
                    if (!(htmlText.startsWith("<div>") && htmlText.endsWith("</div>"))) {
                        htmlText = `<div>\n${htmlText}\n</div>`;
                    }
                }
                renderElement.querySelector("protyle-html").setAttribute("data-content", htmlText);
                // HTML 块中包含多个 <pre> 时只能保存第一个 https://github.com/siyuan-note/siyuan/issues/5732
                const tempElement = document.createElement("template");
                tempElement.innerHTML = protyle.lute.SpinBlockDOM(nodeElement.outerHTML);
                if (tempElement.content.childElementCount > 1) {
                    showMessage(window.siyuan.languages.htmlBlockTip);
                }
            } else if (isInlineMemo && !noChange) {
                let inlineMemoElements;
                if (updateElements) {
                    inlineMemoElements = updateElements;
                } else {
                    inlineMemoElements = [renderElement];
                }
                inlineMemoElements.forEach((item, index) => {
                    if (!textElement.value) {
                        // https://github.com/siyuan-note/insider/issues/1046
                        const currentTypes = item.getAttribute("data-type").split(" ");
                        if (currentTypes.length === 1 && currentTypes[0] === "inline-memo") {
                            item.outerHTML = item.innerHTML + (index === inlineMemoElements.length - 1 ? "<wbr>" : "");
                        } else {
                            currentTypes.find((typeItem, index) => {
                                if (typeItem === "inline-memo") {
                                    currentTypes.splice(index, 1);
                                    return true;
                                }
                            });
                            item.setAttribute("data-type", currentTypes.join(" "));
                            item.removeAttribute("data-inline-memo-content");
                        }
                        if (index === inlineMemoElements.length - 1) {
                            inlineLastNode = item;
                        }
                    } else if (item.nodeType !== 3) {
                        item.setAttribute("data-inline-memo-content", encodeInlineMemoContent(textElement.value));
                    }
                });
            } else if (types.includes("inline-math") && !noChange) {
                // 行内数学公式不允许换行 https://github.com/siyuan-note/siyuan/issues/2187
                if (textElement.value) {
                    renderElement.setAttribute("data-content", escapeHtmlTextAndAttr(textElement.value));
                    renderElement.removeAttribute("data-render");
                    processRender(renderElement);
                } else {
                    inlineLastNode = renderElement;
                    // esc 后需要 focus range，但点击空白处不能 focus range，否则光标无法留在点击位置
                    renderElement.outerHTML = "<wbr>";
                }
            } else if (!noChange) {
                renderElement.setAttribute("data-content", escapeHtmlTextAndAttr(textElement.value));
                renderElement.removeAttribute("data-render");
                if (types.includes("NodeBlockQueryEmbed")) {
                    blockRender(protyle, renderElement);
                    (renderElement as HTMLElement).style.height = "";
                } else {
                    processRender(renderElement);
                }
            }
            // 光标定位
            if ((mobile && !noChange && this.range) || getSelection().rangeCount === 0 ||
                // $$ 中间输入后再 ESC 光标无法定位
                (getSelection().rangeCount > 0 && hasClosestByClassName(getSelection().getRangeAt(0).startContainer, "protyle-util"))
            ) {  // https://ld246.com/article/1665306093005
                if (renderElement.tagName === "SPAN" && this.range) {
                    if (inlineLastNode) {
                        if (inlineLastNode.parentElement) {
                            this.range.setStartAfter(inlineLastNode);
                            this.range.collapse(true);
                            focusByRange(this.range);
                        } else {
                            focusByWbr(nodeElement, this.range);
                        }
                    } else if (renderElement.parentElement) {
                        if (focusBeforeRender) {
                            this.range.setStartBefore(renderElement);
                        } else if (types.includes("inline-math")) {
                            // 在公式外的文本节点中恢复光标，为输入法提供可编辑的组合输入位置。
                            let textNode = renderElement.nextSibling as Text;
                            if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
                                textNode = document.createTextNode(Constants.ZWSP);
                                renderElement.after(textNode);
                            } else if (!textNode.data.startsWith(Constants.ZWSP)) {
                                textNode.insertData(0, Constants.ZWSP);
                            }
                            this.range.setStart(textNode, 1);
                        } else {
                            this.range.setStartAfter(renderElement);
                        }
                        this.range.collapse(true);
                        focusByRange(this.range);
                    }
                } else {
                    protyle.wysiwyg.element.focus({preventScroll: true});
                    focusBlock(renderElement);
                    renderElement.classList.add("protyle-wysiwyg--select");
                }
            } else {
                // ctrl+M 后点击空白会留下 wbr
                nodeElement.querySelector("wbr")?.remove();
            }

            if (!noChange && oldHTML instanceof Map && updateElements) {
                const operations: IOperation[] = [];
                const undoOperations: IOperation[] = [];
                const editingAttr = ` ${Constants.ATTRIBUTE_EDITING}="true"`;
                updateBlockElements.forEach(item => {
                    const itemOldHTML = oldHTML.get(item.getAttribute("data-node-id"));
                    if (itemOldHTML && item.outerHTML.replace(editingAttr, "") !== itemOldHTML) {
                        item.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                        operations.push({
                            action: "update",
                            id: item.getAttribute("data-node-id"),
                            data: item.outerHTML.replace(editingAttr, ""),
                        });
                        undoOperations.push({
                            action: "update",
                            id: item.getAttribute("data-node-id"),
                            data: itemOldHTML,
                        });
                    }
                });
                if (operations.length > 0) {
                    transaction(protyle, operations, undoOperations);
                }
            } else if (!noChange && nodeElement.outerHTML !== html) {
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                updateTransaction(protyle, nodeElement, html);
            }
        };
        const nodeRect = renderElement.getBoundingClientRect();
        this.element.classList.add("fn__none");
        let mobileSheet: ReturnType<typeof openMobileEditorSheet>;
        if (mobile) {
            const actions = [
                ...(!protyle.disabled && !isInlineMemo && !types.includes("inline-math") ?
                    [{type: "before", title: window.siyuan.languages.insertBefore, icon: "Before"},
                        {type: "after", title: window.siyuan.languages.insertAfter, icon: "After"}] : []),
                ...(getHostCapabilities().documentImportExport && renderElement.classList.contains("render-node") &&
                    !types.includes("inline-math") ?
                    [{type: "export", title: `${window.siyuan.languages.export} ${window.siyuan.languages.image}`, icon: "Download"}] : []),
            ];
            mobileSheet = openMobileEditorSheet(protyle, title, `<div class="b3-dialog__content editor-tool-sheet__content">
    ${actions.length ? `<div class="block__icons">${actions.map(action =>
        `<button type="button" class="block__icon block__icon--show" data-render-action="${action.type}" aria-label="${escapeAttr(action.title)}"><svg><use xlink:href="#icon${action.icon}"></use></svg></button>`
    ).join("")}</div>` : ""}
</div>${mobileEditorSheetActions(window.siyuan.languages.confirm)}`, {
                range: this.range,
                save: protyle.disabled ? undefined : commit,
            });
            if (!mobileSheet) return;
            textElement.className = "b3-text-field editor-tool-sheet__text editor-tool-sheet__source";
            textElement.readOnly = protyle.disabled;
            textElement.spellcheck = false;
            textElement.setAttribute("aria-label", title);
            mobileSheet.dialog.element.querySelector(".editor-tool-sheet__content").append(textElement);
            mobileSheet.dialog.element.querySelectorAll<HTMLButtonElement>("[data-render-action]").forEach(button => {
                button.addEventListener("click", async () => {
                    if (!mobileSheet.isCurrent() || !await mobileSheet.dialog.requestClose("confirm") ||
                        !protyle.wysiwyg.element.contains(renderElement)) return;
                    if (button.dataset.renderAction === "export") {
                        exportImg();
                    } else if (!protyle.disabled) {
                        insertEmptyBlock(protyle, button.dataset.renderAction === "before" ? "beforebegin" : "afterend", id);
                    }
                });
            });
            if (!protyle.disabled) mobileSheet.dialog.focusWhenReady(() => textElement, {select: true, showKeyboard: true});
        } else {
            this.subElementResizeCB = renderTextareaLineNumber;
            this.subElementCloseCB = commit;
            this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
            this.subElement.classList.remove("fn__none");
            autoHeight();
            if (!protyle.disabled) textElement.select();
        }
        if (areProtylePluginExtensionsEnabled(protyle)) {
            forEachPluginSubscriber("open-noneditableblock", eventBus => {
                eventBus.emit("open-noneditableblock", {
                    protyle,
                    toolbar: this,
                    blockElement: nodeElement,
                    renderElement,
                });
            });
        }
    }

    public showCodeLanguage(protyle: IProtyle, languageElements: HTMLElement[]) {
        if (!protyle.wysiwyg.element.contains(languageElements[0]) || !hasClosestBlock(languageElements[0])) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(languageElements[0])) {
            return;
        }
        const nodeElement = hasClosestBlock(languageElements[0]);
        if (!nodeElement) {
            return;
        }
        hideElements(["hint"], protyle);
        window.siyuan.menus.menu.remove();
        this.range = getEditorRange(nodeElement);
        const mobile = isMobile();
        const sheet = mobile && openMobileEditorSheet(protyle, window.siyuan.languages.language,
            `<div data-id="codeLanguage" class="b3-dialog__content editor-tool-sheet__content">
    ${mobileEditorSearchInput()}
    <div class="b3-list b3-list--background editor-tool-sheet__list"></div>
</div>${mobileEditorSheetActions()}`, {range: this.range});
        if (mobile && !sheet) return;
        const panel = sheet ? sheet.dialog.element : this.subElement;
        if (!sheet) panel.innerHTML = `<div data-id="codeLanguage" class="fn__flex-column" style="max-height:50vh">
    <input spellcheck="false" placeholder="${window.siyuan.languages.searchPlaceholder}" style="margin: 0 8px 4px 8px" class="b3-text-field"/>
    <div class="b3-list fn__flex-1 b3-list--background" style="position: relative"></div>
</div>`;
        const listElement = panel.querySelector<HTMLElement>(".b3-list");

        let html = `<div data-id="clearLanguage" class="b3-list-item">${window.siyuan.languages.clear}</div>`;
        let hljsLanguages = Constants.ALIAS_CODE_LANGUAGES.concat(window.hljs?.listLanguages() ?? []).sort();

        if (areProtylePluginExtensionsEnabled(protyle) && hasPluginSubscriber("code-language-update")) {
            const eventDetail = {languages: hljsLanguages, type: "init", listElement};
            emitToPlugins("code-language-update", eventDetail);
            hljsLanguages = eventDetail.languages;
        }

        hljsLanguages.forEach((item) => {
            html += `<div data-id="${item}" class="b3-list-item">${item}</div>`;
        });

        listElement.innerHTML = html;
        listElement.firstElementChild.nextElementSibling?.classList.add("b3-list-item--focus");

        const selectLanguage = (item: Element) => {
            if (!item) return;
            if (sheet) {
                sheet.choose(range => {
                    this.range = range;
                    this.updateLanguage(languageElements, protyle, item.textContent);
                });
            } else {
                this.updateLanguage(languageElements, protyle, item.textContent);
            }
        };
        const inputElement = panel.querySelector("input");
        inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (sheet && event.key === "Escape") return;
            event.stopPropagation();
            if (event.isComposing) {
                return;
            }
            upDownHint(listElement, event);
            if (event.key === "Enter") {
                selectLanguage(listElement.querySelector(".b3-list-item--focus"));
                event.preventDefault();
                return;
            }
            if (event.key === "Escape") {
                this.subElement.classList.add("fn__none");
                focusByRange(this.range);
            }
        });

        const highlightText = (text: string, search: string) => {
            // 转义正则特殊字符
            const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            // 创建不区分大小写的正则表达式
            const regex = new RegExp(escapedSearch, "gi");
            // 替换匹配内容并保留原始大小写
            return text.replace(regex, match =>
                `<b>${match}</b>`
            );
        };

        inputElement.addEventListener("input", (event) => {
            const value = inputElement.value.trim();
            let matchLanguages = hljsLanguages;
            let html = `<div data-id="clearLanguage" class="b3-list-item">${window.siyuan.languages.clear}</div>`;
            let isMatchLanguages = false;
            // Sort
            if (value) {
                const lowerCaseValue = value.toLowerCase();
                matchLanguages = hljsLanguages.filter(
                    item => item.toLowerCase().includes(lowerCaseValue)
                ).sort((a, b) => {
                    // 不区分大小写
                    const aStartsWith = a.toLowerCase().startsWith(lowerCaseValue);
                    const bStartsWith = b.toLowerCase().startsWith(lowerCaseValue);

                    // 两者都匹配开头时，短字符串优先
                    if (aStartsWith && bStartsWith) return a.length - b.length;
                    if (aStartsWith) return -1;
                    if (bStartsWith) return 1;

                    // 都不匹配时保持原顺序
                    return 0;
                });

                if (window.hljs?.getLanguage(value)) {
                    // Default languages and their aliases
                    matchLanguages = [value].concat(matchLanguages.filter(item => item !== value));
                }
            }

            if (areProtylePluginExtensionsEnabled(protyle) && hasPluginSubscriber("code-language-update")) {
                const eventDetail = {languages: matchLanguages, type: "match", value, listElement};
                emitToPlugins("code-language-update", eventDetail);
                matchLanguages = eventDetail.languages;
            }

            if (value) {
                matchLanguages.forEach((item) => {
                    if (value === item) {
                        isMatchLanguages = true;
                        html += `<div data-id="${item}" class="b3-list-item"><b>${item}</b></div>`;
                    } else {
                        html += `<div data-id="${item}" class="b3-list-item">${highlightText(item, value)}</div>`;
                    }
                });
            } else {
                matchLanguages.forEach((item) => {
                    html += `<div data-id="${item}" class="b3-list-item">${item}</div>`;
                });
            }
            if (value && !isMatchLanguages) {
                html += `<div data-id="customLanguage" class="b3-list-item"><b>${escapeHtml(value.replace(/`| /g, "_"))}</b></div>`;
            }
            listElement.innerHTML = html;
            listElement.firstElementChild.nextElementSibling?.classList.add("b3-list-item--focus");
            event.stopPropagation();
        });
        listElement.addEventListener("click", (event) => {
            const target = event.target as HTMLElement;
            const listElement = hasClosestByClassName(target, "b3-list-item");
            if (!listElement) {
                return;
            }
            selectLanguage(listElement);
        });
        this.element.classList.add("fn__none");
        if (sheet) {
            sheet.dialog.focusWhenReady(() => inputElement, {showKeyboard: true});
            return;
        }
        this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
        this.subElement.classList.remove("fn__none");
        /// #if !MOBILE
        const nodeRect = languageElements[0].getBoundingClientRect();
        setPosition(this.subElement, nodeRect.left, nodeRect.bottom, nodeRect.height);
        /// #else
        setPosition(this.subElement, 0, 0);
        /// #endif
        inputElement.select();
    }

    public showMultiSelectMode(protyle: IProtyle, blockElement: HTMLElement) {
        if (!protyle.wysiwyg.element.contains(blockElement)) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(blockElement)) {
            return;
        }
        blockElement.classList.add("protyle-wysiwyg--select");
        window.siyuan.menus.menu.remove();
        this.subElement.style.width = window.innerWidth - 16 + "px";
        renderMultiSelectToolbar(this.subElement, protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--select").length, () => {
            protyle.gutter.renderMenu(protyle, protyle.wysiwyg.element.querySelector(".protyle-wysiwyg--select"));
            window.siyuan.menus.menu.fullscreen();
        }, () => {
            this.closeMultiSelectMode();
            hideElements(["select"], protyle);
        }, () => {
            window.getSelection()?.removeAllRanges();
            activeBlur();
            const elements = selectAllLoadedBlocks(protyle.wysiwyg.element);
            updateMultiSelectToolbar(this.subElement, elements.length);
            showSelectAllIncompleteTip(protyle);
        });
        this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
        this.subElement.classList.remove("fn__none");
        setPosition(this.subElement, 8, 8);
        this.element.classList.add("fn__none");
        activeBlur();
        showMessage(window.siyuan.languages.mobileMultiSelectTip);
    }

    public showTpl(protyle: IProtyle, nodeElement: HTMLElement, range: Range) {
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.range = range;
        hideElements(["hint"], protyle);
        window.siyuan.menus.menu.remove();
        if (isMobile()) {
            this.showMobileTemplateSheet(protyle, nodeElement, range);
            return;
        }
        this.subElement.innerHTML = `<div style="max-height:50vh" class="fn__flex">
<div class="fn__flex-column" style="width: 256px">
    <div class="fn__flex" style="margin: 0 8px 4px 8px">
        <input class="b3-text-field fn__flex-1"/>
        <span class="fn__space"></span>
        <span data-type="previous" class="block__icon block__icon--show"><svg><use xlink:href="#iconLeft"></use></svg></span>
        <span class="fn__space"></span>
        <span data-type="next" class="block__icon block__icon--show"><svg><use xlink:href="#iconRight"></use></svg></span>
    </div>
    <div class="b3-list fn__flex-1 b3-list--background" style="position: relative"><div class="fn__flex" style="height:64px;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div></div>
</div>
<div class="toolbarResize" style="    cursor: col-resize;
    box-shadow: 2px 0 0 0 var(--b3-theme-surface) inset, 3px 0 0 0 var(--b3-border-color) inset;
    width: 5px;
    margin-left: -2px;"></div>
<div style="width: 520px;${window.outerWidth < window.outerWidth / 2 + 520 ? "display:none;" : ""}overflow: auto;"></div>
</div>`;
        const listElement = this.subElement.querySelector(".b3-list");
        resizeSide(this.subElement.querySelector(".toolbarResize"), listElement.parentElement);
        const previewElement = this.subElement.firstElementChild.lastElementChild;
        const previewObserver = new MutationObserver(() => {
            if (this.subElement.classList.contains("fn__none") || !this.subElement.contains(previewElement)) {
                closeSubElement(this);
            }
        });
        previewObserver.observe(this.subElement, {attributes: true, attributeFilter: ["class"], childList: true});
        this.subElementCloseCB = () => {
            previewObserver.disconnect();
            clearTemplatePreview(previewElement);
        };
        let previewPath: string;
        listElement.addEventListener("mouseover", (event) => {
            const target = event.target as HTMLElement;
            const hoverItemElement = hasClosestByClassName(target, "b3-list-item");
            if (!hoverItemElement) {
                return;
            }
            const currentPath = hoverItemElement.getAttribute("data-value");
            if (previewPath === currentPath) {
                return;
            }
            previewPath = currentPath;
            previewTemplate(previewPath, previewElement, protyle.block.parentID);
            event.stopPropagation();
        });
        const inputElement = this.subElement.querySelector("input");
        inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
            event.stopPropagation();
            if (event.isComposing) {
                return;
            }
            const isEmpty = !this.subElement.querySelector(".b3-list-item");
            if (!isEmpty) {
                const currentElement = upDownHint(listElement, event);
                if (currentElement) {
                    const currentPath = currentElement.getAttribute("data-value");
                    if (previewPath === currentPath) {
                        return;
                    }
                    previewPath = currentPath;
                    previewTemplate(previewPath, previewElement, protyle.block.parentID);
                }
            }
            if (event.key === "Enter") {
                if (!isEmpty) {
                    const path = decodeURIComponent(this.subElement.querySelector(".b3-list-item--focus").getAttribute("data-value"));
                    hintRenderTemplate(path, protyle, nodeElement,
                        takeTemplateHTTPConfirmation(previewElement, path, protyle.block.parentID));
                } else {
                    focusByRange(this.range);
                }
                this.subElement.classList.add("fn__none");
                event.preventDefault();
            } else if (event.key === "Escape") {
                this.subElement.classList.add("fn__none");
                focusByRange(this.range);
            }
        });
        const genList = () => {
            fetchPost("/api/search/searchTemplate", {
                k: inputElement.value,
            }, (response) => {
                let searchHTML = "";
                response.data.templates.forEach((item: { path: string, relativePath: string, content: string }, index: number) => {
                    searchHTML += `<div data-value="${escapeAttr(escapeHtml(item.path))}" data-template-path="${escapeAttr(escapeHtml(item.relativePath))}" class="b3-list-item--hide-action b3-list-item${index === 0 ? " b3-list-item--focus" : ""}">
<span class="b3-list-item__text">${item.content}</span>`;
                    searchHTML += `<span data-type="manage" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.templateManager}">
    <svg><use xlink:href="#iconSettings"></use></svg>
</span></div>`;
                });
                listElement.innerHTML = searchHTML || `<li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li>`;

                if (!previewPath) {
                    previewPath = response.data.templates[0]?.path;
                    /// #if !MOBILE
                    const rangePosition = getSelectionPosition(nodeElement, range);
                    setPosition(this.subElement, rangePosition.left, rangePosition.top + 18, this.LINE_HEIGHT);
                    (this.subElement.firstElementChild as HTMLElement).style.maxHeight = Math.min(window.innerHeight * 0.8, window.innerHeight - this.subElement.getBoundingClientRect().top) - 16 + "px";
                    /// #else
                    setPosition(this.subElement, 0, 0);
                    /// #endif
                } else if (response.data.templates[0]?.path === previewPath) {
                    return;
                } else {
                    previewPath = response.data.templates[0]?.path;
                }
                previewTemplate(previewPath, previewElement, protyle.block.parentID);
            });
        };
        inputElement.addEventListener("compositionend", () => {
            genList();
        });
        inputElement.addEventListener("input", (event: KeyboardEvent) => {
            event.stopPropagation();
            if (event.isComposing) {
                return;
            }
            genList();
        });
        this.subElement.lastElementChild.addEventListener("click", (event) => {
            const target = event.target as HTMLElement;
            if (target.classList.contains("b3-list--empty")) {
                this.subElement.classList.add("fn__none");
                focusByRange(this.range);
                event.stopPropagation();
                return;
            }
            const iconElement = hasClosestByClassName(target, "b3-list-item__action");
            if (iconElement && iconElement.getAttribute("data-type") === "manage") {
                const path = iconElement.parentElement.getAttribute("data-template-path");
                this.subElement.classList.add("fn__none");
                openTemplateManager(protyle.block.parentID, undefined, path);
                event.stopPropagation();
                return;
            }
            const previousElement = hasClosestByAttribute(target, "data-type", "previous");
            if (previousElement) {
                inputElement.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp"}));
                event.stopPropagation();
                return;
            }
            const nextElement = hasClosestByAttribute(target, "data-type", "next");
            if (nextElement) {
                inputElement.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown"}));
                event.stopPropagation();
                return;
            }
            const listElement = hasClosestByClassName(target, "b3-list-item");
            if (listElement) {
                const path = decodeURIComponent(listElement.getAttribute("data-value"));
                hintRenderTemplate(path, protyle, nodeElement,
                    takeTemplateHTTPConfirmation(previewElement, path, protyle.block.parentID));
                event.stopPropagation();
            }
        });
        this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
        this.subElement.classList.remove("fn__none");
        this.element.classList.add("fn__none");
        inputElement.select();
        genList();
    }

    private showMobileTemplateSheet(protyle: IProtyle, nodeElement: HTMLElement, range: Range) {
        const {languages} = window.siyuan;
        const sheet = openMobileEditorSheet(protyle, languages.template,
            `<div class="b3-dialog__content editor-tool-sheet__content">
    <div class="editor-tool-sheet__search">${mobileEditorSearchInput()}
        <button type="button" class="block__icon block__icon--show" data-action="manage" aria-label="${escapeAttr(languages.templateManager)}"><svg><use xlink:href="#iconSettings"></use></svg></button>
    </div>
    <div class="b3-list b3-list--background editor-tool-sheet__list"></div>
    <div class="editor-tool-sheet__preview" tabindex="0" role="region" aria-label="${escapeAttr(languages.templatePreview)}"></div>
</div><div class="b3-dialog__action">
    <button type="button" class="b3-button b3-button--cancel" data-action="cancel">${languages.cancel}</button>
    <button type="button" class="b3-button b3-button--text" data-action="insert" disabled>${languages.confirm}</button>
</div>`, {range, dispose: () => clearTemplatePreview(preview)});
        if (!sheet) return;
        const {element} = sheet.dialog;
        const input = element.querySelector("input");
        const list = element.querySelector<HTMLElement>(".editor-tool-sheet__list");
        const preview = element.querySelector<HTMLElement>(".editor-tool-sheet__preview");
        const insert = element.querySelector<HTMLButtonElement>('[data-action="insert"]');
        const manage = element.querySelector<HTMLButtonElement>('[data-action="manage"]');
        const parentID = protyle.block.parentID;
        let selected: HTMLElement;
        let searchID = 0;
        const showPreview = (item: HTMLElement) => {
            if (selected === item) return;
            selected?.classList.remove("b3-list-item--focus");
            selected?.removeAttribute("aria-current");
            selected = item;
            insert.disabled = !selected;
            if (selected) {
                selected.classList.add("b3-list-item--focus");
                selected.setAttribute("aria-current", "true");
                void previewTemplate(selected.dataset.value, preview, parentID);
            } else {
                clearTemplatePreview(preview);
            }
        };
        const search = () => {
            const requestID = ++searchID;
            showPreview(undefined);
            list.innerHTML = '<div class="ft__center"><span class="b3-loading" aria-hidden="true"></span></div>';
            fetchPost("/api/search/searchTemplate", {k: input.value}, response => {
                if (!sheet.isCurrent() || requestID !== searchID) return;
                list.innerHTML = response.data.templates.map((item: {path: string; relativePath: string; content: string}) =>
                    `<button type="button" class="b3-list-item" data-value="${escapeAttr(item.path)}" data-template-path="${escapeAttr(item.relativePath)}"><span class="b3-list-item__text">${item.content}</span></button>`
                ).join("") || `<div class="b3-list--empty">${languages.emptyContent}</div>`;
                showPreview(list.querySelector(".b3-list-item"));
            });
        };
        const choose = () => {
            if (!selected || !protyle.wysiwyg.element.contains(nodeElement)) return;
            const path = selected.dataset.value;
            sheet.choose(insertRange => {
                this.range = insertRange;
                hintRenderTemplate(path, protyle, nodeElement, takeTemplateHTTPConfirmation(preview, path, parentID));
            });
        };
        input.addEventListener("input", (event: InputEvent) => {
            if (!event.isComposing) search();
        });
        input.addEventListener("compositionend", search);
        input.addEventListener("keydown", event => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
                event.preventDefault();
                choose();
            } else {
                const item = upDownHint(list, event);
                if (item) showPreview(item);
            }
        });
        list.addEventListener("click", event => {
            const item = (event.target as HTMLElement).closest<HTMLElement>("[data-value]");
            if (item) showPreview(item);
        });
        insert.addEventListener("click", choose);
        manage.addEventListener("click", () => {
            const path = selected?.dataset.templatePath;
            sheet.choose(() => openTemplateManager(parentID, undefined, path));
        });
        this.element.classList.add("fn__none");
        sheet.dialog.focusWhenReady(() => input);
        search();
    }

    public showWidget(protyle: IProtyle, nodeElement: HTMLElement, range: Range) {
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.range = range;
        hideElements(["hint"], protyle);
        window.siyuan.menus.menu.remove();
        const mobile = isMobile();
        const sheet = mobile && openMobileEditorSheet(protyle, window.siyuan.languages.widget,
            `<div class="b3-dialog__content editor-tool-sheet__content">
    ${mobileEditorSearchInput()}
    <div class="b3-list b3-list--background editor-tool-sheet__list"></div>
</div>${mobileEditorSheetActions()}`, {range});
        if (mobile && !sheet) return;
        const panel = sheet ? sheet.dialog.element : this.subElement;
        if (!sheet) panel.innerHTML = `<div class="fn__flex-column" style="max-height:50vh">
    <input spellcheck="false" style="margin: 0 8px 4px 8px" class="b3-text-field"/>
    <div class="b3-list fn__flex-1 b3-list--background" style="position: relative"><div class="fn__flex" style="height:64px;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div></div>
</div>`;
        const listElement = panel.querySelector<HTMLElement>(".b3-list");
        const inputElement = panel.querySelector("input");
        const selectWidget = (item: HTMLElement) => {
            if (!item) return;
            if (sheet) {
                sheet.choose(insertRange => {
                    this.range = insertRange;
                    hintRenderWidget(item.dataset.content, protyle);
                });
            } else {
                hintRenderWidget(item.dataset.content, protyle);
            }
        };
        inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (sheet && event.key === "Escape") return;
            event.stopPropagation();
            if (event.isComposing) {
                return;
            }
            upDownHint(listElement, event);
            if (event.key === "Enter") {
                selectWidget(listElement.querySelector(".b3-list-item--focus"));
                if (!sheet) this.subElement.classList.add("fn__none");
                event.preventDefault();
            } else if (event.key === "Escape") {
                this.subElement.classList.add("fn__none");
                focusByRange(this.range);
            }
        });
        let searchID = 0;
        const genList = (init = false) => {
            const requestID = ++searchID;
            if (sheet) listElement.innerHTML = '<div class="ft__center"><span class="b3-loading" aria-hidden="true"></span></div>';
            fetchPost("/api/search/searchWidget", {
                k: inputElement.value,
            }, (response) => {
                if (sheet && (!sheet.isCurrent() || requestID !== searchID)) return;
                let searchHTML = "";
                response.data.widgets.forEach((item: {
                    path: string,
                    content: string,
                    name: string
                }, index: number) => {
                    searchHTML += `<div data-value="${escapeAttr(item.path)}" data-content="${escapeAttr(item.content)}" class="b3-list-item${index === 0 ? " b3-list-item--focus" : ""}">
    ${escapeHtml(item.name)}
    <span class="b3-list-item__meta">${escapeHtml(item.content)}</span>
</div>`;
                });
                listElement.innerHTML = searchHTML || (sheet ? `<div class="b3-list--empty">${window.siyuan.languages.emptyContent}</div>` : "");
                if (init && !sheet) {
                    /// #if !MOBILE
                    const rangePosition = getSelectionPosition(nodeElement, range);
                    setPosition(this.subElement, rangePosition.left, rangePosition.top + 18, this.LINE_HEIGHT);
                    /// #else
                    setPosition(this.subElement, 0, 0);
                    /// #endif
                }
            });
        };
        inputElement.addEventListener("compositionend", () => {
            genList();
        });
        inputElement.addEventListener("input", (event: KeyboardEvent) => {
            event.stopPropagation();
            if (event.isComposing) {
                return;
            }
            genList();
        });
        listElement.addEventListener("click", (event) => {
            const target = event.target as HTMLElement;
            const listElement = hasClosestByClassName(target, "b3-list-item");
            if (!listElement) {
                return;
            }
            selectWidget(listElement);
        });
        this.element.classList.add("fn__none");
        if (sheet) {
            sheet.dialog.focusWhenReady(() => inputElement, {showKeyboard: true});
            genList();
            return;
        }
        this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
        this.subElement.classList.remove("fn__none");
        inputElement.select();
        genList(true);
    }

    public showContent(protyle: IProtyle, range: Range, nodeElement: Element, pluginMenus: IMenu[] = []) {
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.clearSubElement();
        if (!protyle.wysiwyg.element.contains(nodeElement)) {
            return;
        }
        this.range = range;
        hideElements(["hint"], protyle);
        this.subElement.style.width = "auto";
        this.subElement.style.padding = "0 8px";
        let html = "";
        const hasCopy = stripSemanticMarkersFromRangeText(range).split(Constants.ZWSP).join("") !== "" ||
            (range.cloneContents().childNodes[0] as HTMLElement)?.classList?.contains("emoji");
        const avBlock = isAVCellBlockTypeEditor(protyle) && isEntryVisible(`${getMobileToolbarContextPath(hasCopy)}.block-type`) &&
            getBlockTypeSelection(protyle, range);
        if (avBlock) {
            const icon = getIconByType(avBlock.type, avBlock.subtype);
            html += `<button class="keyboard__action" data-action="block-type" aria-haspopup="menu" aria-label="${escapeAttr(window.siyuan.languages.turnInto)}"><svg><use xlink:href="#${escapeAttr(icon)}"></use></svg></button>`;
        }
        if (hasCopy) {
            html += `<button class="keyboard__action" data-action="copy" aria-label="${window.siyuan.languages.copy}"><svg><use xlink:href="#iconCopy"></use></svg></button>`;
            if (!protyle.disabled) {
                html += `<button class="keyboard__action" data-action="cut" aria-label="${window.siyuan.languages.cut}"><svg><use xlink:href="#iconCut"></use></svg></button>
<button class="keyboard__action" data-action="delete" aria-label="${window.siyuan.languages.delete}"><svg><use xlink:href="#iconTrashcan"></use></svg></button>`;
            }
        }
        if (!protyle.disabled) {
            html += `<button class="keyboard__action" data-action="paste" aria-label="${window.siyuan.languages.paste}"><svg><use xlink:href="#iconPaste"></use></svg></button>
<button class="keyboard__action" data-action="select" aria-label="${window.siyuan.languages.select}"><svg><use xlink:href="#iconSelect"></use></svg></button>`;
        }
        if (pluginMenus.length > 0) {
            html += `<button class="keyboard__action" data-action="plugin" data-menu="true" aria-label="${window.siyuan.languages.plugin}"><svg><use xlink:href="#iconPlugin"></use></svg></button>`;
        }
        if (hasCopy || !protyle.disabled) {
            html += `<button class="keyboard__action" data-action="more" aria-label="${window.siyuan.languages.more}"><svg><use xlink:href="#iconMore"></use></svg></button>`;
        }
        this.subElement.innerHTML = `<div class="fn__flex">${html}</div>`;
        const setContentPosition = () => {
            const rangePosition = getSelectionPosition(nodeElement, range);
            const rangeRect = range.getBoundingClientRect();
            const viewport = window.visualViewport;
            // 顶部选区上方空间不足时向下展开，菜单切换也避让选中的文字。
            const top = getSelectionElementY({
                elementHeight: this.subElement.clientHeight,
                rangeTop: rangePosition.top,
                rangeBottom: rangeRect.bottom,
                topBoundary: (viewport?.offsetTop || 0) + 8,
                bottomBoundary: Math.min(window.innerHeight,
                    viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 8,
                gap: 8,
                isBottom: false,
            });
            setPosition(this.subElement, rangePosition.left, top, this.LINE_HEIGHT);
        };
        this.subElement.lastElementChild.addEventListener("pointerdown", (event) => {
            if (hasClosestByClassName(event.target as HTMLElement, "keyboard__action")) {
                // 避免操作按钮获取焦点导致编辑器失焦和软键盘收起。
                event.preventDefault();
            }
        });
        this.subElement.lastElementChild.addEventListener("click", async (event) => {
            const btnElemen = hasClosestByClassName(event.target as HTMLElement, "keyboard__action");
            if (!btnElemen) {
                return;
            }
            const action = btnElemen.getAttribute("data-action");
            if (action === "block-type" && avBlock) {
                const selection = window.getSelection();
                const current = selection?.rangeCount && getBlockTypeSelection(protyle, selection.getRangeAt(0));
                if (current && current.block === avBlock.block) {
                    openBlockTypeMenu(protyle, btnElemen, current);
                }
            } else if (action === "copy") {
                focusByRange(getEditorRange(nodeElement));
                document.execCommand("copy");
                this.subElement.classList.add("fn__none");
            } else if (action === "cut") {
                focusByRange(getEditorRange(nodeElement));
                document.execCommand("cut");
                this.subElement.classList.add("fn__none");
            } else if (action === "delete") {
                const currentRange = getEditorRange(nodeElement);
                prepareInlineElementBoundaryMutation(currentRange);
                currentRange.insertNode(document.createElement("wbr"));
                const oldHTML = nodeElement.outerHTML;
                currentRange.extractContents();
                focusByWbr(nodeElement, currentRange);
                focusByRange(currentRange);
                updateTransaction(protyle, nodeElement, oldHTML);
                this.subElement.classList.add("fn__none");
            } else if (action === "paste") {
                focusByRange(getEditorRange(nodeElement));
                try {
                    await pasteFromMenu(protyle, nodeElement as HTMLElement, event.isTrusted);
                } catch (error) {
                    console.log(error);
                }
                this.subElement.classList.add("fn__none");
            } else if (action === "select") {
                if (selectAll(protyle, nodeElement, range, !!protyle.gutter)) {
                    this.showContent(protyle, range, nodeElement, pluginMenus);
                } else {
                    const selectedElement = protyle.wysiwyg.element.querySelector<HTMLElement>(".protyle-wysiwyg--select");
                    if (selectedElement && protyle.gutter) {
                        this.showMultiSelectMode(protyle, selectedElement);
                    } else {
                        this.subElement.classList.add("fn__none");
                    }
                }
            } else if (action === "copyPlainText") {
                focusByRange(getEditorRange(nodeElement));
                copyPlainText(stripSemanticMarkersFromRangeText(getSelection().getRangeAt(0)));
                this.subElement.classList.add("fn__none");
            } else if (action === "pasteAsPlainText") {
                focusByRange(getEditorRange(nodeElement));
                pasteAsPlainText(protyle);
                this.subElement.classList.add("fn__none");
            } else if (action === "pasteEscaped") {
                focusByRange(getEditorRange(nodeElement));
                pasteEscaped(protyle, nodeElement);
                this.subElement.classList.add("fn__none");
            } else if (action === "back") {
                this.subElement.lastElementChild.innerHTML = html;
                setContentPosition();
            } else if (action === "plugin") {
                await toggleMenu({
                    target: btnElemen,
                    build: (_menu, session) => {
                        pluginMenus.forEach(item => window.siyuan.menus.menu.addItem({...item, index: undefined}));
                        const triggerRect = btnElemen.getBoundingClientRect();
                        const selectionRect = this.range.getBoundingClientRect();
                        session.show(() => window.siyuan.menus.menu.popup({
                            x: triggerRect.left,
                            y: selectionRect.bottom + 8,
                            h: selectionRect.height + 8,
                        }));
                        this.subElement.classList.add("fn__none");

                    },
                });
            } else if (action === "more") {
                this.subElement.lastElementChild.innerHTML = `<button class="keyboard__action${hasCopy ? "" : " fn__none"}" data-action="copyPlainText"><span>${window.siyuan.languages.copyPlainText}</span></button>
<div class="keyboard__split${hasCopy ? "" : " fn__none"}"></div>
<button class="keyboard__action${protyle.disabled ? " fn__none" : ""}" data-action="pasteAsPlainText"><span>${window.siyuan.languages.pasteAsPlainText}</span></button>
<div class="keyboard__split${protyle.disabled ? " fn__none" : ""}"></div>
<button class="keyboard__action${protyle.disabled ? " fn__none" : ""}" data-action="pasteEscaped"><span>${window.siyuan.languages.pasteEscaped}</span></button>
<div class="keyboard__split${protyle.disabled ? " fn__none" : ""}"></div>
<button class="keyboard__action" data-action="back" aria-label="${window.siyuan.languages.back}"><svg><use xlink:href="#iconBack"></use></svg></button>`;
                setContentPosition();
            }
        });
        this.subElement.style.zIndex = (++window.siyuan.zIndex).toString();
        this.subElement.classList.remove("fn__none");
        this.element.classList.add("fn__none");
        setContentPosition();
    }

    public isMultiSelectMode() {
        let result = false;
        /// #if MOBILE
        result = !this.subElement.classList.contains("fn__none") &&
            !!this.subElement.querySelector('[data-type="exitMultiSelectMode"]');
        /// #endif
        return result;
    }

    public closeMultiSelectMode() {
        this.subElement.classList.add("fn__none");
        this.subElement.replaceChildren();
    }

    private genItem(protyle: IProtyle, menuItem: IMenuItem) {
        let menuItemObj;
        switch (menuItem.name) {
            case "block-type":
                menuItemObj = new BlockType(protyle, menuItem);
                break;
            case "strong":
            case "em":
            case "s":
            case "code":
            case "mark":
            case "tag":
            case "u":
            case "sup":
            case "clear":
            case "sub":
            case "kbd":
                menuItemObj = new ToolbarItem(protyle, menuItem);
                break;
            case "block-ref":
                menuItemObj = new BlockRef(protyle, menuItem);
                break;
            case "inline-math":
                menuItemObj = new InlineMath(protyle, menuItem);
                break;
            case "inline-memo":
                menuItemObj = new InlineMemo(protyle, menuItem);
                break;
            case "|":
                menuItemObj = new Divider();
                break;
            case "text":
                menuItemObj = new Font(protyle, menuItem);
                break;
            case "font-family":
            case "font-size":
                menuItemObj = new FontControl(protyle, menuItem);
                break;
            case "format-painter":
                menuItemObj = menuItem.click ? new ToolbarItem(protyle, menuItem) :
                    new FormatPainter(protyle, menuItem);
                break;
            case "a":
                menuItemObj = new Link(protyle, menuItem);
                break;
            default:
                menuItemObj = new ToolbarItem(protyle, menuItem);
                break;
        }
        if (!menuItemObj) {
            return;
        }
        const entryId = getToolbarEntryId(menuItem);
        if (entryId) {
            menuItemObj.element.dataset.id = entryId;
        }
        return menuItemObj.element;
    }

    // 合并多个 text 为一个 text
    private mergeNode(nodes: NodeListOf<ChildNode>) {
        for (let i = 0; i < nodes.length; i++) {
            if (nodes[i].nodeType !== 3 && (nodes[i] as HTMLElement).tagName === "WBR") {
                nodes[i].remove();
                i--;
            }
        }
        for (let i = 0; i < nodes.length; i++) {
            if (nodes[i].nodeType === 3) {
                if (nodes[i].textContent === "") {
                    nodes[i].remove();
                    i--;
                } else if (nodes[i + 1] && nodes[i + 1].nodeType === 3) {
                    nodes[i].textContent = nodes[i].textContent + nodes[i + 1].textContent;
                    nodes[i + 1].remove();
                    i--;
                }
            }
        }
    }

    private updateLanguage(languageElements: HTMLElement[], protyle: IProtyle, selectedLang: string) {
        const currentLang = selectedLang === window.siyuan.languages.clear ? "" : selectedLang;

        if (areProtylePluginExtensionsEnabled(protyle)) {
            forEachPluginSubscriber("code-language-change", eventBus => {
                eventBus.emit("code-language-change", {
                    language: currentLang,
                    languageElements,
                    protyle: protyle
                });
            });
        }

        if (!Constants.SIYUAN_RENDER_CODE_LANGUAGES.includes(currentLang)) {
            window.siyuan.storage[Constants.LOCAL_CODELANG] = currentLang;
            setStorageVal(Constants.LOCAL_CODELANG, window.siyuan.storage[Constants.LOCAL_CODELANG]);
        }
        const doOperations: IOperation[] = [];
        const undoOperations: IOperation[] = [];
        languageElements.forEach(item => {
            const nodeElement = hasClosestBlock(item);
            if (nodeElement) {
                const id = nodeElement.getAttribute("data-node-id");
                undoOperations.push({
                    id,
                    data: nodeElement.outerHTML,
                    action: "update"
                });
                item.textContent = selectedLang === window.siyuan.languages.clear ? "" : selectedLang;
                const editElement = getContenteditableElement(nodeElement);
                if (Constants.SIYUAN_RENDER_CODE_LANGUAGES.includes(currentLang)) {
                    nodeElement.dataset.content = editElement.textContent.trim();
                    nodeElement.dataset.subtype = currentLang;
                    nodeElement.className = "render-node";
                    nodeElement.innerHTML = `<div spin="1"></div><div class="protyle-attr" contenteditable="false">${Constants.ZWSP}</div>`;
                    processRender(nodeElement);
                } else {
                    (editElement as HTMLElement).textContent = editElement.textContent;
                    editElement.parentElement.removeAttribute("data-render");
                    highlightRender(nodeElement);
                }
                nodeElement.setAttribute("updated", dayjs().format("YYYYMMDDHHmmss"));
                nodeElement.setAttribute(Constants.ATTRIBUTE_EDITING, "true");
                doOperations.push({
                    id,
                    data: nodeElement.outerHTML,
                    action: "update"
                });
            }
        });
        transaction(protyle, doOperations, undoOperations);
        this.subElement.classList.add("fn__none");
        focusByRange(this.range);
    }

    private clearSubElement() {
        closeSubElement(this);
        this.subElement.removeAttribute("style");
    }
}
