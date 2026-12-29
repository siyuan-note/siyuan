import {getTopBarHeight} from "../../../layout/getTopBarHeight";
import {setAVCellPanelPosition} from "./cellPanelPosition";

export const AV_RICH_TEXT_EDITOR_MARGIN = 8;

export const positionAVRichTextEditor = (panelElement: HTMLElement, anchorElement: HTMLElement) => {
    const anchorRect = anchorElement.getBoundingClientRect();
    const maxWidth = Math.max(0, window.innerWidth - AV_RICH_TEXT_EDITOR_MARGIN * 2);
    const availableHeight = Math.max(0, window.innerHeight - Math.max(getTopBarHeight(), AV_RICH_TEXT_EDITOR_MARGIN) - AV_RICH_TEXT_EDITOR_MARGIN);
    // 原生拖动会写入行内尺寸。仅自动高度限制在 480px，手动调整后允许用满可用区域。
    const maxHeight = panelElement.style.height ? availableHeight : Math.min(480, availableHeight);
    panelElement.style.width ||= `${Math.max(anchorRect.width, 240)}px`;
    panelElement.style.minWidth = `${Math.min(240, maxWidth)}px`;
    panelElement.style.maxWidth = `${maxWidth}px`;
    panelElement.style.minHeight = `${Math.min(40, maxHeight)}px`;
    panelElement.style.maxHeight = `${maxHeight}px`;
    setAVCellPanelPosition(panelElement, anchorRect, AV_RICH_TEXT_EDITOR_MARGIN);
};
