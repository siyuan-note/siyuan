import {dragOverScroll, stopScrollAnimation} from "../../boot/globalEvent/dragover";
import {Constants} from "../../constants";
import {pauseMobileBarsScroll} from "./mobileBars";
import {getVisibleViewportBounds} from "./visibleViewport";

export const scrollMobileBlockDrag = (point: Pick<DragEvent, "clientX" | "clientY">, target: Element | null) => {
    const content = window.siyuan.dragElement?.closest(".protyle-content");
    if (!content?.isConnected || target?.closest(".protyle-content") !== content) {
        stopScrollAnimation();
        return;
    }

    const bounds = content.getBoundingClientRect();
    const viewport = getVisibleViewportBounds();
    const editor = content.parentElement;
    // 移动端正文延伸到导航栏下方，按手指所在位置实际可见的正文边缘滚动。
    const breadcrumb = editor.querySelector(":scope > .protyle-breadcrumb");
    // 隐藏的表格工具栏也有退出多选按钮。
    const selection = editor.querySelector(":scope > .protyle-util--mobile:not(.fn__none) [data-type='exitMultiSelectMode']");
    const top = Math.max(bounds.top, viewport.top, breadcrumb?.getBoundingClientRect().bottom || 0,
        selection?.closest(".protyle-util--mobile").getBoundingClientRect().bottom || 0);
    let bottom = Math.min(bounds.bottom, viewport.bottom);
    if (editor.id === "editor") {
        for (const id of ["mobileBottomBar", "keyboardToolbar"]) {
            const bar = document.getElementById(id);
            if (!bar || bar.getAttribute("aria-hidden") === "true") {
                continue;
            }
            const rect = bar.getBoundingClientRect();
            if (rect.height && point.clientX >= rect.left && point.clientX <= rect.right && point.clientY <= rect.top) {
                bottom = Math.min(bottom, rect.top);
            }
        }
    }
    if (top >= bottom || point.clientY < top || point.clientY > bottom ||
        (point.clientY >= top + Constants.SIZE_SCROLL_TB && point.clientY <= bottom - Constants.SIZE_SCROLL_TB)) {
        stopScrollAnimation();
        return;
    }
    // 自动滚动期间保持导航栏位置，避免触发区域移出静止的手指。
    pauseMobileBarsScroll();
    dragOverScroll(point, new DOMRect(bounds.left, top, bounds.width, bottom - top), content, "y",
        () => content.isConnected && window.siyuan.touchDragActive);
};
