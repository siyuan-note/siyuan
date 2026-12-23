import {getTopBarHeight} from "../../../layout/getTopBarHeight";
import {setAVCellPanelPosition} from "./cellPanelPosition";

export const AV_RICH_TEXT_EDITOR_MARGIN = 8;

export const positionAVRichTextEditor = (panelElement: HTMLElement, anchorElement: HTMLElement) => {
    const anchorRect = anchorElement.getBoundingClientRect();
    const maxWidth = Math.max(0, window.innerWidth - AV_RICH_TEXT_EDITOR_MARGIN * 2);
    const maxHeight = Math.min(480, window.innerHeight - Math.max(getTopBarHeight(), AV_RICH_TEXT_EDITOR_MARGIN) - AV_RICH_TEXT_EDITOR_MARGIN);
    // 原生拖动会写入行内宽度，重新定位时只限制显示范围，保留用户选择的宽度。
    panelElement.style.width ||= `${Math.max(anchorRect.width, 240)}px`;
    panelElement.style.minWidth = `${Math.min(240, maxWidth)}px`;
    panelElement.style.maxWidth = `${maxWidth}px`;
    panelElement.style.maxHeight = `${maxHeight}px`;
    setAVCellPanelPosition(panelElement, anchorRect, AV_RICH_TEXT_EDITOR_MARGIN);
};
