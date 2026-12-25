import {addLoading, removeLoading} from "../ui/initUI";
import {fetchPost} from "../../util/fetch";
import {getDocByScroll, saveScroll} from "../scroll/saveScroll";
import {renderBacklink} from "../wysiwyg/renderBacklink";
import {hasClosestBlock, hasClosestByClassName} from "./hasClosest";
import {preventScroll} from "../scroll/preventScroll";
import {isSupportCSSHL, searchMarkRender} from "../render/searchMarkRender";
/// #if MOBILE
import {hideKeyboardToolbar} from "../../mobile/util/keyboardToolbar";
/// #endif
import {restoreLuteMarkdownSyntax} from "./paste";
import {invalidateTrackedRanges} from "./trackedRange";
import {updateBacklinkReferenceVisibility} from "../wysiwyg/backlinkReference";
import {shouldReloadProtyle} from "./reloadState";
import {setAutoDirection, setTitleAutoDirection} from "../render/autoDirection";
import {preserveReloadScroll} from "./reloadScroll";
import {getContenteditableElement} from "../wysiwyg/getBlock";
import {createRangeByOffsets, focusByRange, getSelectionOffset} from "./selectionOffsets";

const captureReloadSelection = (protyle: IProtyle) => {
    const editor = protyle.wysiwyg.element;
    const doc = editor.ownerDocument;
    const active = doc.activeElement;
    const selection = doc.getSelection();
    if (!selection?.rangeCount || !active) {
        return;
    }
    const range = selection.getRangeAt(0);
    if (!active.contains(range.commonAncestorContainer)) {
        return;
    }
    const title = protyle.title?.editElement;
    const inTitle = title === active;
    const block = inTitle ? undefined : hasClosestBlock(range.startContainer);
    if (!inTitle && (!block || !editor.contains(block) || block.closest(".protyle-wysiwyg__embed") ||
        getContenteditableElement(block) !== active)) {
        return;
    }
    const id = block ? block.getAttribute("data-node-id") : undefined;
    const {start, end} = getSelectionOffset(active, undefined, range);
    return () => {
        if (doc.activeElement !== active && doc.activeElement !== doc.body) {
            return;
        }
        const updatedBlock = inTitle ? undefined : Array.from(editor.querySelectorAll(`[data-node-id="${CSS.escape(id)}"]`))
            .find(candidate => !candidate.closest(".protyle-wysiwyg__embed"));
        const target = inTitle ? protyle.title?.editElement : getContenteditableElement(updatedBlock);
        if (target instanceof HTMLElement && target.isContentEditable) {
            const newRange = createRangeByOffsets(target, start, end);
            if (newRange) {
                target.focus({preventScroll: true});
                focusByRange(newRange);
            }
        }
    };
};

export const reloadProtyle = (protyle: IProtyle, focus: boolean, updateReadonly?: boolean, callback?: () => void,
                              onError?: () => void, canApplyPush?: () => boolean) => {
    if (!shouldReloadProtyle(protyle)) {
        callback?.();
        return;
    }
    updateBacklinkReferenceVisibility(protyle);
    const previewing = !protyle.preview.element.classList.contains("fn__none");
    const preserveEditing = canApplyPush && !focus && !previewing && !protyle.options.backlinkData;
    setAutoDirection(protyle.wysiwyg.element, window.siyuan.config.editor.autoDirection);
    setTitleAutoDirection(protyle.title?.editElement, window.siyuan.config.editor.autoDirection);
    protyle.wysiwyg.element.setAttribute("spellcheck", window.siyuan.config.editor.spellcheck.toString());
    if (!preserveEditing) {
        invalidateTrackedRanges(protyle);
    }
    /// #if MOBILE
    if (!preserveEditing) {
        hideKeyboardToolbar();
    }
    /// #endif
    if (previewing) {
        protyle.preview.render(protyle, callback, onError);
        removeLoading(protyle);
        return;
    }
    if (window.siyuan.config.editor.displayBookmarkIcon) {
        protyle.wysiwyg.element.classList.add("protyle-wysiwyg--attr");
    } else {
        protyle.wysiwyg.element.classList.remove("protyle-wysiwyg--attr");
    }
    // RTL 切换时同步 .protyle 元素的 .rtl 类名
    if (window.siyuan.config.editor.rtl) {
        protyle.element.classList.add("rtl");
    } else {
        protyle.element.classList.remove("rtl");
    }
    if (protyle.title) {
        if (!preserveEditing) {
            protyle.title.element.removeAttribute("data-render");
        }
        protyle.title.element.setAttribute("spellcheck", window.siyuan.config.editor.spellcheck.toString());
        if (window.siyuan.config.editor.displayBookmarkIcon) {
            protyle.title.element.classList.add("protyle-wysiwyg--attr");
        } else {
            protyle.title.element.classList.remove("protyle-wysiwyg--attr");
        }
    }
    protyle.lute.SetProtyleMarkNetImg(window.siyuan.config.editor.displayNetImgMark);
    protyle.lute.SetSpellcheck(window.siyuan.config.editor.spellcheck);
    restoreLuteMarkdownSyntax(protyle);
    protyle.lute.SetGFMStrikethrough1(false);
    if (!preserveEditing) {
        addLoading(protyle);
    }
    if (protyle.options.backlinkData) {
        const isMention = protyle.element.getAttribute("data-ismention") === "true";
        const tabElement = hasClosestByClassName(protyle.element, "sy__backlink");
        if (tabElement) {
            // 反链内容中的数据库也有搜索框，只读取对应面板标题栏的输入框。
            const header = isMention ? ".backlinkMList__header" : ".backlinkList__header";
            const keyword = tabElement.querySelector<HTMLInputElement>(`:scope > ${header} > input`)?.value ?? "";
            const param: import("../../types/api").BacklinkDocumentRequestInput = {
                defID: protyle.element.getAttribute("data-defid"),
                refTreeID: protyle.block.rootID,
                highlight: !isSupportCSSHL(),
                keyword,
            };
            if (protyle.notebookId) {
                param.notebook = protyle.notebookId;
            }
            const revision = protyle.element.getAttribute("data-backlink-revision");
            if (revision) {
                param.knownRevision = revision;
            }
            fetchPost(isMention ? "/api/ref/getBackmentionDoc" : "/api/ref/getBacklinkDoc", param, response => {
                if (response.code !== 0 || !response.data) {
                    removeLoading(protyle);
                    onError?.();
                    return;
                }
                protyle.element.setAttribute("data-backlink-revision", response.data.revision);
                if (response.data.unchanged) {
                    removeLoading(protyle);
                    callback?.();
                    return;
                }
                protyle.options.backlinkData = isMention ? response.data.backmentions : response.data.backlinks;
                void renderBacklink(protyle, protyle.options.backlinkData).then(() => {
                    searchMarkRender(protyle, response.data.keywords);
                    callback?.();
                }, onError);
            }, undefined, () => onError?.()).catch(() => onError?.());
        } else {
            callback?.();
        }
    } else {
        if (!preserveEditing) {
            preventScroll(protyle);
        }
        const scrollAttr = saveScroll(protyle, true) as IScrollAttr;
        const reloadScroll = focus ? undefined :
            preserveReloadScroll(protyle, scrollAttr?.scrollTop ?? protyle.contentElement.scrollTop);
        let restoreSelection: (() => void) | undefined;
        let captured = false;
        let rendered = false;
        getDocByScroll({
            protyle,
            focus,
            scrollAttr,
            updateReadonly,
            isValid: preserveEditing ? () => {
                if ((!rendered && !canApplyPush()) || !reloadScroll.isValid()) {
                    return false;
                }
                if (!captured) {
                    captured = true;
                    // onGet 会重置滚动位置并替换正文，使用响应到达时的选区及滚动位置。
                    restoreSelection = captureReloadSelection(protyle);
                    const top = protyle.contentElement.scrollTop;
                    if (scrollAttr) {
                        scrollAttr.scrollTop = top;
                    }
                    reloadScroll.setScrollTop(top);
                    preventScroll(protyle, top);
                    protyle.title?.element.removeAttribute("data-render");
                }
                return true;
            } : reloadScroll?.isValid,
            beforeAVRender: preserveEditing ? () => {
                rendered = true;
                reloadScroll.beforeAVRender();
            } : reloadScroll?.beforeAVRender,
            afterAVRender: async () => {
                await reloadScroll?.afterAVRender();
                callback?.();
            },
            onRenderError: () => {
                reloadScroll?.cancel();
                onError?.();
            },
            fail: () => onError?.(),
            cb(keys) {
                if (restoreSelection) {
                    restoreSelection();
                    if (scrollAttr) {
                        protyle.contentElement.scrollTop = scrollAttr.scrollTop;
                    }
                }
                if (protyle.query?.key) {
                    searchMarkRender(protyle, keys, protyle.highlight.rangeIndex);
                }
                protyle.databaseAttributePanel?.refresh();
                protyle.model?.refreshBottomBacklinkPanel();
            }
        });
    }
};

// 同步解除输入保护前等待新文档实际渲染，读取失败由调用方继续保持保护。
export const reloadProtyleAndWait = (protyle: IProtyle, updateReadonly = true) => new Promise<void>((resolve, reject) => {
    reloadProtyle(protyle, false, updateReadonly, resolve, () => reject(new Error("Could not refresh synchronized document")));
});
