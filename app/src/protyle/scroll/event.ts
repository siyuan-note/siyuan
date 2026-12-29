import {Constants} from "../../constants";
import {hideElements} from "../ui/hideElements";
import {getGutterFoldButton} from "../ui/gutterVisibility";
import {isMobile} from "../../util/functions";
import {stickyRow} from "../render/av/row";
import {trimAVRowsSync} from "../render/av/virtualScroll";
import {isDocumentBoundaryLoaded} from "../util/documentRange";
import {getVisibleRootBlockID, isScrolledToBottom} from "./viewport";
/// #if !MOBILE
import {scheduleAVHorizontalScrollbar} from "../render/av/horizontalScrollbar";
/// #endif

let getIndexTimeout: number;
export const scrollEvent = (protyle: IProtyle, element: HTMLElement) => {
    // 使用动态集合跟随文档增删数据库，滚动时无需反复查询整个编辑器。
    const databases = protyle.wysiwyg.element.getElementsByClassName("av");
    let avScrollPending = false;
    let avScrollTimeout: number;
    const updateDatabases = () => {
        avScrollPending = false;
        const viewport = element.getBoundingClientRect();
        let visible = false;
        // 每个编辑器每帧处理一次，滚出视口的固定栏仍需复位，虚拟滚动仍需跟踪方向和缓冲区。
        const rendered = Array.from(databases).filter((item): item is HTMLElement =>
            item instanceof HTMLElement && item.dataset.render === "true");
        rendered.forEach(item => {
            const rect = item.getBoundingClientRect();
            const inView = rect.bottom > viewport.top && rect.top < viewport.bottom && rect.height > 0;
            if (inView || item.getElementsByClassName("av__views--fixed").length ||
                item.getElementsByClassName("av__group-title--sticky").length ||
                item.getElementsByClassName("av__row--header--fixed").length ||
                item.getElementsByClassName("av__row--footer--fixed").length) {
                stickyRow(item, element, "all", !!avScrollTimeout);
            }
            visible ||= inView;
        });
        rendered.forEach(item => trimAVRowsSync(item, viewport));
        if (visible) {
            if (!avScrollTimeout) {
                element.classList.add("protyle-content--av-scrolling");
            }
            clearTimeout(avScrollTimeout);
            avScrollTimeout = window.setTimeout(() => {
                element.classList.remove("protyle-content--av-scrolling");
                avScrollTimeout = 0;
            }, Constants.TIMEOUT_LOAD);
        }
    };
    element.addEventListener("scroll", (event) => {
        const elementRect = element.getBoundingClientRect();
        if (!protyle.toolbar.element.classList.contains("fn__none")) {
            const initY = protyle.toolbar.element.getAttribute("data-inity").split(Constants.ZWSP);
            const top = parseInt(initY[0]) + (parseInt(initY[1]) - element.scrollTop);
            if (top < elementRect.top - protyle.toolbar.toolbarHeight || top > elementRect.bottom - protyle.toolbar.toolbarHeight) {
                protyle.toolbar.element.style.display = "none";
            } else {
                protyle.toolbar.element.style.top = top + "px";
                protyle.toolbar.element.style.display = "";
            }
        }

        if (!avScrollPending && databases.length) {
            avScrollPending = true;
            requestAnimationFrame(updateDatabases);
        }

        /// #if !MOBILE
        scheduleAVHorizontalScrollbar(protyle);
        /// #endif

        if (!protyle.element.classList.contains("block__edit") && !isMobile()) {
            protyle.contentElement.setAttribute("data-scrolltop", element.scrollTop.toString());
        }

        // 展开后只刷新布局，保留当前块的折叠按钮，鼠标停在原处即可再次折叠。
        const unfoldedBlockID = event instanceof CustomEvent && event.detail?.unfoldedBlockID;
        const keepGutter = unfoldedBlockID && getGutterFoldButton(protyle.gutter?.element, unfoldedBlockID);
        if (!window.siyuan.dragElement && !keepGutter) { // https://ld246.com/article/1649638389841
            hideElements(["gutterOnly"], protyle);
        }

        if (protyle.scroll && !protyle.scroll.element.classList.contains("fn__none")) {
            clearTimeout(getIndexTimeout);
            getIndexTimeout = window.setTimeout(() => {
                if (element.scrollTop <= 1 && isDocumentBoundaryLoaded(protyle.wysiwyg.element, "before")) {
                    protyle.scroll.setCurrentIndex(protyle, 1, true);
                    return;
                }
                if (isScrolledToBottom(element.scrollTop, element.scrollHeight, element.clientHeight) &&
                    isDocumentBoundaryLoaded(protyle.wysiwyg.element, "after")) {
                    protyle.scroll.setCurrentIndex(protyle, protyle.block.blockCount, true);
                    return;
                }
                const visibleBlockID = getVisibleRootBlockID(
                    Array.from(protyle.wysiwyg.element.children).map((item) => {
                        const rect = item.getBoundingClientRect();
                        return {
                            id: item.getAttribute("data-node-id"),
                            top: rect.top,
                            bottom: rect.bottom,
                        };
                    }),
                    elementRect.top + 10,
                    elementRect.bottom,
                );
                if (visibleBlockID) {
                    protyle.scroll.updateIndex(protyle, visibleBlockID);
                }
            }, Constants.TIMEOUT_LOAD);
        }

        if (protyle.wysiwyg.element.getAttribute("data-top") || protyle.block.showAll ||
            (protyle.scroll && protyle.scroll.element.classList.contains("fn__none")) || !protyle.scroll ||
            protyle.scroll.lastScrollTop === element.scrollTop || protyle.scroll.lastScrollTop === -1 ||
            // 移动端跳转的时候会设置 wysiwyg.element.innerHTML = "";
            !protyle.wysiwyg.element.firstElementChild) {
            return;
        }
        const firstElement = protyle.wysiwyg.element.firstElementChild;
        const lastElement = protyle.wysiwyg.element.lastElementChild;
        const firstId = firstElement.getAttribute("data-node-id");
        const lastId = lastElement?.getAttribute("data-node-id");
        if (protyle.scroll.lastScrollTop > element.scrollTop) {
            if (element.scrollTop === 0) {
                // 使用鼠标拖拽滚动条中无法准确获取 scrollTop，在此忽略
                return;
            }
            if (element.scrollTop < element.clientHeight &&
                firstId && firstElement.getAttribute("data-eof") !== "1") {
                // 禁用滚动时会产生抖动 https://ld246.com/article/1666717094418
                const clearLoadingStyle = () => {
                    protyle.contentElement.style.overflow = "";
                    protyle.contentElement.style.width = "";
                };
                if (protyle.scroll.loadDynamic(protyle, 1, {
                    beforeApply: clearLoadingStyle,
                    onFinish: clearLoadingStyle,
                })) {
                    protyle.contentElement.style.width = (protyle.contentElement.offsetWidth) + "px";
                    protyle.contentElement.style.overflow = "hidden";
                }
            }
        } else if ((element.scrollTop > element.scrollHeight - element.clientHeight * 1.8) &&
            lastElement && lastId && lastElement.getAttribute("data-eof") !== "2") {
            if (protyle.scroll.lastScrollTop > 768 && element.scrollTop > protyle.scroll.lastScrollTop * 2) {
                // 使用鼠标拖拽滚动条时导致加载需进行矫正
                element.scrollTop = protyle.scroll.lastScrollTop;
                return;
            }
            protyle.scroll.loadDynamic(protyle, 2);
        }
        protyle.scroll.lastScrollTop = Math.max(element.scrollTop, 0);
    }, {
        capture: false,
        passive: true,
        once: false
    });
};
