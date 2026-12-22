import type {FileTreeGetDocRequestInput, JSONValue} from "../types/api";
import {hasClosestBlock, isInEmbedBlock} from "../protyle/util/hasClosest";
import {getContenteditableElement} from "../protyle/wysiwyg/getBlock";
import {focusByOffset} from "../protyle/util/selection";
import {focusByRange, getSelectionOffset} from "../protyle/util/selectionOffsets";
import {hideElements} from "../protyle/ui/hideElements";
import {fetchPost, fetchSyncPost} from "./fetch";
import {Constants} from "../constants";
import {Wnd} from "../layout/Wnd";
import {getInstanceById, getWndByLayout} from "../layout/util";
import {Tab} from "../layout/Tab";
import {Editor} from "../editor";
import {scrollCenter} from "./highlightById";
import {zoomOut} from "../menus/protyle";
import {showMessage} from "../dialog/message";
import {getDocByScroll, saveScroll} from "../protyle/scroll/saveScroll";
import {isPhablet} from "../protyle/util/compatibility";
import {getAllModels} from "../layout/getAll";
import type {App} from "../index";
import type {Plugin} from "../plugin";
import {canRestoreTab, createTabEntry, restoreTab, type TabHistoryDirection} from "../plugin/tabHistory";
import {onGet} from "../protyle/util/onGet";
import {resolveVisibleListMindmapBlock} from "../protyle/render/listMindmap/render";
import {isEncryptedBox} from "./pathName";

let forwardStack: IBackStack[] = [];
let previousIsBack = false;
const readingPositions = new WeakMap<IBackStack, IScrollAttr>();
let navigating: {target: IBackStack} | undefined;

// 后退后当前记录位于前进栈顶，其余时候位于后退栈顶。
const currentStack = () => previousIsBack ? forwardStack : window.siyuan.backStack;

const focusHistoryBlock = (block: HTMLElement, position: {start: number, end: number}) => {
    const visible = resolveVisibleListMindmapBlock(block);
    if (visible !== undefined) {
        visible?.focus();
        visible?.reveal();
        return;
    }
    focusByOffset(getContenteditableElement(block), position.start, position.end);
};

export const saveBackScroll = (protyle?: IProtyle) => {
    if (!isPhablet()) {
        return;
    }
    const stack = currentStack().at(-1);
    if (!stack?.protyle || (protyle && stack.protyle !== protyle) ||
        stack.protyle.element.getBoundingClientRect().height === 0) {
        return;
    }
    const position = saveScroll(stack.protyle, true) as IScrollAttr;
    if (position) {
        // 可见编辑器的零滚动位置有效，不使用隐藏页签留下的滚动缓存。
        position.scrollTop = stack.protyle.contentElement.scrollTop;
        readingPositions.set(stack, position);
    }
};

const focusStack = async (app: App, stack: IBackStack) => {
    hideElements(["gutter", "toolbar", "hint", "util", "dialog"], stack.protyle);
    const readingPosition = isPhablet() ? readingPositions.get(stack) : undefined;
    let blockElement: HTMLElement;
    if (!document.contains(stack.protyle.element)) {
        const response = await fetchSyncPost("/api/block/checkBlockExist", {id: stack.protyle.block.rootID});
        if (response.code !== 0 || !response.data) {
            // 页签删除
            return false;
        }
        let wnd: Wnd;
        // 获取光标所在 tab
        const element = document.querySelector(".layout__wnd--active");
        if (element) {
            wnd = getInstanceById(element.getAttribute("data-id")) as Wnd;
        }
        if (!wnd) {
            // 中心 tab
            wnd = getWndByLayout(window.siyuan.layout.centerLayout);
        }
        if (wnd) {
            const blockInfoParam: {id: string; notebook?: string} = {id: stack.id};
            if (isEncryptedBox(stack.protyle.notebookId)) {
                blockInfoParam.notebook = stack.protyle.notebookId;
            }
            const info = await fetchSyncPost("/api/block/getBlockInfo", blockInfoParam);
            if (info.code === 3) {
                showMessage(info.msg);
                return;
            }
            if (info.code !== 0) {
                return;
            }
            if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
            const tab = new Tab({
                title: info.data.rootTitle,
                docIcon: info.data.rootIcon,
                callback(tab) {
                    const scrollAttr = {...(readingPosition || saveScroll(stack.protyle, true) || {})} as IScrollAttr;
                    scrollAttr.rootId = stack.protyle.block.rootID;
                    scrollAttr.focusId = stack.id;
                    scrollAttr.focusStart = stack.position.start;
                    scrollAttr.focusEnd = stack.position.end;
                    if (!isEncryptedBox(stack.protyle.notebookId)) {
                        window.siyuan.storage[Constants.LOCAL_FILEPOSITION][stack.protyle.block.rootID] = scrollAttr;
                    }
                    const editor = new Editor({
                        app: app,
                        tab,
                        blockId: stack.zoomId || stack.id || stack.protyle.block.rootID,
                        rootId: stack.protyle.block.rootID,
                        notebookId: stack.protyle.notebookId,
                        scrollAttr,
                        action: stack.zoomId ? [Constants.CB_GET_SCROLL, Constants.CB_GET_ALL, Constants.CB_GET_UNUNDO] :
                            [Constants.CB_GET_SCROLL, Constants.CB_GET_UNUNDO],
                        afterInitProtyle(editor) {
                            const protyle = editor.protyle;
                            if (!document.contains(protyle.element) || !tab.headElement.classList.contains("item--focus")) {
                                return;
                            }
                            if (readingPosition) {
                                return;
                            }
                            if (info.data.rootID === stack.id) {
                                if (!protyle.disabled && !isPhablet()) {
                                    focusByOffset(protyle.title.editElement, stack.position.start, stack.position.end);
                                }
                            } else {
                                const blockElement = Array.from(protyle.wysiwyg.element.querySelectorAll<HTMLElement>(`[data-node-id="${stack.id}"]`)).find(item =>
                                    !isInEmbedBlock(item));
                                if (blockElement) {
                                    if (!protyle.disabled && !isPhablet()) {
                                        focusHistoryBlock(blockElement, stack.position);
                                    }
                                    scrollCenter(protyle, blockElement, "start");
                                }
                            }
                        }
                    });
                    tab.addModel(editor);
                }
            });
            if (window.siyuan.config.fileTree.openFilesUseCurrentTab) {
                let unUpdateTab: Tab;
                // 优先替换当前预览页签，保留其他已打开的预览页签。
                wnd.children.find((item) => {
                    if (item.headElement && item.headElement.classList.contains("item--unupdate") && !item.headElement.classList.contains("item--pin")) {
                        unUpdateTab = item;
                        if (item.headElement.classList.contains("item--focus")) {
                            return true;
                        }
                    }
                });
                wnd.addTab(tab);
                if (unUpdateTab) {
                    wnd.removeTab(unUpdateTab.id, false, false);
                }
            } else {
                wnd.addTab(tab);
            }
            wnd.showHeading();
            // 替换被关闭的 protyle
            const protyle = (tab.model as Editor).editor.protyle;
            stack.protyle = protyle;
            forwardStack.forEach(item => {
                if (item.protyle && !document.contains(item.protyle.element) && item.protyle.block.rootID === info.data.rootID) {
                    item.protyle = protyle;
                }
            });
            window.siyuan.backStack.forEach(item => {
                if (item.protyle && !document.contains(item.protyle.element) && item.protyle.block.rootID === info.data.rootID) {
                    item.protyle = protyle;
                }
            });
            return true;
        } else {
            return false;
        }
    }

    const currentZoomId = stack.protyle.block.showAll ? stack.protyle.block.id : undefined;
    if (readingPosition) {
        // 阅读位置独立于旧光标，显示页签后按离开时的加载范围和滚动值恢复。
        stack.protyle.model.parent.parent.switchTab(stack.protyle.model.parent.headElement);
        const first = stack.protyle.wysiwyg.element.firstElementChild?.getAttribute("data-node-id");
        const last = stack.protyle.wysiwyg.element.lastElementChild?.getAttribute("data-node-id");
        if (currentZoomId === stack.zoomId && first === readingPosition.startId && last === readingPosition.endId) {
            stack.protyle.contentElement.scrollTop = readingPosition.scrollTop;
            return true;
        }
        return new Promise<boolean>(resolve => {
            getDocByScroll({
                protyle: stack.protyle,
                scrollAttr: readingPosition,
                focus: false,
                cb: () => resolve(true),
                fail: () => resolve(false),
            });
        });
    }
    const focusTitle = () => {
        if (stack.protyle.title.editElement.getBoundingClientRect().height === 0) {
            // 切换 tab
            stack.protyle.model.parent.parent.switchTab(stack.protyle.model.parent.headElement,
                false, true, true, true, false);
            stack.protyle.toolbar.range = undefined;
        }
        if (!stack.protyle.disabled && !isPhablet()) {
            focusByOffset(stack.protyle.title.editElement, stack.position.start, stack.position.end);
        }
    };
    if (stack.protyle.block.rootID === stack.id) {
        if (currentZoomId !== stack.zoomId) {
            zoomOut({
                protyle: stack.protyle,
                id: stack.zoomId || stack.protyle.block.rootID,
                isPushBack: false,
                suppressFocus: stack.protyle.disabled || isPhablet(),
                callback: focusTitle,
            });
        } else {
            focusTitle();
        }
        return true;
    }
    Array.from(stack.protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${stack.id}"]`)).find((item: HTMLElement) => {
        if (!isInEmbedBlock(item)) {
            blockElement = item;
            return true;
        }
    });
    if (blockElement &&
        // 即使块存在，折叠的情况需要也需要 zoomOut，否则折叠块内的光标无法定位
        currentZoomId === stack.zoomId
    ) {
        const activeElement = document.activeElement as HTMLElement;
        // 平板仅在当前正文仍处于编辑状态时恢复光标，阅读和其他页签不主动唤起键盘。
        const isEditing = blockElement.getBoundingClientRect().height > 0 &&
            activeElement?.isContentEditable && stack.protyle.wysiwyg.element.contains(activeElement);
        if (blockElement.getBoundingClientRect().height === 0) {
            // 切换 tab
            stack.protyle.model.parent.parent.switchTab(stack.protyle.model.parent.headElement,
                false, true, true, true, false);
        }
        if (!stack.protyle.disabled && (!isPhablet() || isEditing)) {
            focusHistoryBlock(blockElement, stack.position);
        }
        scrollCenter(stack.protyle, blockElement, "start");
        getAllModels().outline.forEach(item => {
            if (item.blockId === stack.protyle.block.rootID) {
                item.setCurrent(blockElement);
            }
        });
        return true;
    }
    if (stack.protyle.element.parentElement) {
        const response = await fetchSyncPost("/api/block/checkBlockExist", {id: stack.id});
        if (response.code !== 0 || !response.data) {
            // 块被删除
            if (getSelection().rangeCount > 0) {
                focusByRange(getSelection().getRangeAt(0));
            }
            return false;
        }
        // 动态加载导致内容移除 https://github.com/siyuan-note/siyuan/issues/10692
        if (!blockElement && !stack.zoomId && !stack.protyle.scroll.element.classList.contains("fn__none")) {
            const getDocParam: FileTreeGetDocRequestInput = {
                id: stack.id,
                mode: 3,
                size: window.siyuan.config.editor.dynamicLoadBlocks,
            };
            if (isEncryptedBox(stack.protyle.notebookId)) {
                getDocParam.notebook = stack.protyle.notebookId;
            }
            fetchPost("/api/filetree/getDoc", getDocParam, getResponse => {
                onGet({
                    data: getResponse,
                    protyle: stack.protyle,
                    action: [Constants.CB_GET_UNUNDO],
                    afterCB() {
                        Array.from(stack.protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${stack.id}"]`)).find((item: HTMLElement) => {
                            if (!isInEmbedBlock(item)) {
                                blockElement = item;
                                return true;
                            }
                        });
                        if (!blockElement) {
                            return;
                        }
                        getAllModels().outline.forEach(item => {
                            if (item.blockId === stack.protyle.block.rootID) {
                                item.setCurrent(blockElement);
                            }
                        });
                        if (!stack.protyle.disabled && !isPhablet()) {
                            focusHistoryBlock(blockElement, stack.position);
                        }
                        scrollCenter(stack.protyle, blockElement, "start");
                    }
                });
            });
            return true;
        }

        // 缩放
        zoomOut({
            protyle: stack.protyle,
            id: stack.zoomId || stack.protyle.block.rootID,
            isPushBack: false,
            suppressFocus: stack.protyle.disabled || isPhablet(),
            callback: () => {
                Array.from(stack.protyle.wysiwyg.element.querySelectorAll(`[data-node-id="${stack.id}"]`)).find((item: HTMLElement) => {
                    if (!isInEmbedBlock(item)) {
                        blockElement = item;
                        return true;
                    }
                });
                if (!blockElement) {
                    return;
                }
                getAllModels().outline.forEach(item => {
                    if (item.blockId === stack.protyle.block.rootID) {
                        item.setCurrent(blockElement);
                    }
                });
                if (!stack.protyle.disabled && !isPhablet()) {
                    focusHistoryBlock(blockElement, stack.position);
                }
                scrollCenter(stack.protyle, blockElement, "start");
            }
        });
        return true;
    }
};

const isAvailable = (entry: IBackStack) => entry.type !== "plugin" || canRestoreTab(entry);

const availableIndex = (source: IBackStack[], index: number) => {
    while (index >= 0 && !isAvailable(source[index])) {
        index--;
    }
    return index;
};

const targetIndex = (back: boolean) => {
    const source = back ? window.siyuan.backStack : forwardStack;
    let index = source.length - 1;
    if (index >= 0 && source === currentStack()) {
        // 已关闭的文档本身仍是后退目标，已关闭的插件页签则跳过。
        const current = source[index];
        if (!back || !current.protyle || document.contains(current.protyle.element)) {
            index--;
        }
    }
    return availableIndex(source, index);
};

export const hasBackHistory = () => targetIndex(true) >= 0;

export const updateNavigationButtons = () => {
    document.querySelector("#barBack")?.classList.toggle("toolbar__item--disabled", !hasBackHistory());
    document.querySelector("#barForward")?.classList.toggle("toolbar__item--disabled", targetIndex(false) < 0);
};

const navigate = async (app: App, direction: TabHistoryDirection) => {
    if (navigating && isAvailable(navigating.target)) {
        return;
    }
    const back = direction === "back";
    const source = back ? window.siyuan.backStack : forwardStack;
    const destination = back ? forwardStack : window.siyuan.backStack;
    const current = currentStack().at(-1);
    let index = targetIndex(back);
    if (index < 0) {
        if (!source.length && current?.protyle) {
            await focusStack(app, current);
        }
        updateNavigationButtons();
        return;
    }
    if (current?.protyle && current.protyle !== source[index].protyle) {
        saveBackScroll();
    }
    while (index >= 0) {
        const target = source[index];
        const operation = {target};
        navigating = operation;
        try {
            const restored = target.type === "plugin" ? await restoreTab(target, direction) : await focusStack(app, target);
            // 等待回调时可能已打开另一篇文档，过期的恢复结果不能改写新分支。
            if (navigating !== operation || restored === "cancelled") {
                return;
            }
            if (restored) {
                // 仅在恢复成功后移动当前记录，并跳过中间失效的页签。
                if (source.at(-1) === current && target !== current && isAvailable(current)) {
                    destination.push(current);
                }
                source.length = index;
                destination.push(target);
                previousIsBack = back;
                break;
            }
            source.splice(index, 1);
            index = availableIndex(source, index - 1);
        } finally {
            if (navigating === operation) {
                navigating = undefined;
            }
        }
    }
    updateNavigationButtons();
};

export const goBack = (app: App) => navigate(app, "back");
export const goForward = (app: App) => navigate(app, "forward");

const startBranch = () => {
    navigating = undefined;
    if (previousIsBack && forwardStack.length > 0) {
        window.siyuan.backStack.push(forwardStack.pop());
    }
    forwardStack = [];
    previousIsBack = false;
};

const appendEntry = (entry: IBackStack) => {
    const stacks = window.siyuan.backStack;
    stacks.push(entry);
    if (stacks.length > Constants.SIZE_UNDO) {
        stacks.shift();
    }
};

export const writeTabHistory = (plugin: Plugin, options: {tabId: string, state: JSONValue}, replace: boolean) => {
    if (!options?.tabId || (replace && navigating && isAvailable(navigating.target))) {
        return false;
    }
    const entry = createTabEntry(plugin, options.tabId, options.state);
    if (!entry) {
        return false;
    }
    if (replace) {
        const stacks = currentStack();
        const current = stacks.at(-1);
        if (current?.type !== "plugin" || current.id !== entry.id || !canRestoreTab(current)) {
            return false;
        }
        stacks[stacks.length - 1] = entry;
    } else {
        startBranch();
        appendEntry(entry);
        updateNavigationButtons();
    }
    return true;
};

export const pushBackByClick = (protyle: IProtyle, target: HTMLElement, point?: {x: number, y: number}) => {
    const blockElement = hasClosestBlock(target);
    if (!blockElement || !protyle.wysiwyg.element.contains(blockElement) || isInEmbedBlock(blockElement)) {
        return;
    }
    const editElement = getContenteditableElement(blockElement);
    if (!editElement) {
        return;
    }
    const selection = editElement.ownerDocument.getSelection();
    let range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    // 触摸结束时选区可能仍在旧位置，按触摸坐标记录文字偏移，且不改变浏览器选区。
    if (point) {
        const pointRange = editElement.ownerDocument.caretRangeFromPoint?.(point.x, point.y);
        if (pointRange && editElement.contains(pointRange.startContainer) && editElement.contains(pointRange.endContainer)) {
            range = pointRange;
        }
    }
    if (!range || !editElement.contains(range.startContainer) || !editElement.contains(range.endContainer)) {
        range = editElement.ownerDocument.createRange();
        range.selectNodeContents(editElement);
        range.collapse(true);
    }
    pushBack(protyle, range, blockElement);
};

export const pushBack = (protyle: IProtyle, range?: Range, blockElement?: Element) => {
    if (!protyle.model) {
        return;
    }
    if (!blockElement && range) {
        blockElement = hasClosestBlock(range.startContainer) as Element;
    }
    if (!blockElement) {
        return;
    }
    let editElement;
    if (blockElement.classList.contains("protyle-title__input")) {
        editElement = blockElement;
    } else {
        editElement = getContenteditableElement(blockElement);
    }
    if (editElement) {
        const position = getSelectionOffset(editElement, undefined, range);
        const id = blockElement.getAttribute("data-node-id") || protyle.block.rootID;
        startBranch();
        const lastStack = window.siyuan.backStack[window.siyuan.backStack.length - 1];
        if (lastStack && lastStack.protyle === protyle && lastStack.id === id && (
            (protyle.block.showAll && lastStack.zoomId === protyle.block.id) || (!lastStack.zoomId && !protyle.block.showAll)
        )) {
            lastStack.position = position;
            readingPositions.delete(lastStack);
        } else {
            appendEntry({
                position,
                id,
                protyle,
                zoomId: protyle.block.showAll ? protyle.block.id : undefined,
            });
        }
        updateNavigationButtons();
    }
};
