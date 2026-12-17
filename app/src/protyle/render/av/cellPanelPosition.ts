import {getTopBarHeight} from "../../../layout/getTopBarHeight";
import {isMobile} from "../../../util/functions";

export const setAVCellPanelPosition = (menu: HTMLElement, cell: DOMRect, margin = 0, viewport?: VisualViewport) => {
    if (isMobile()) return;

    const top = Math.max(getTopBarHeight(), margin, viewport?.offsetTop ?? 0);
    let bottom = window.innerHeight - margin;
    if (viewport) {
        // 软键盘可能只缩小视觉视口，先限制列表高度，再用菜单实际高度定位。
        bottom = Math.min(bottom, viewport.offsetTop + viewport.height);
        menu.style.maxHeight = Math.max(0, Math.min(window.innerHeight - 32, bottom - top)) + "px";
    }
    const {width, height} = menu.getBoundingClientRect();
    menu.style.left = Math.max(margin, Math.min(cell.left, window.innerWidth - width - margin)) + "px";
    menu.style.top = Math.max(top, Math.min(cell.top, bottom - height)) + "px";
};
