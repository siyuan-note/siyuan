import type {Rectangle} from "electron";
import {MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH} from "../shared/desktopDefaults";

// 与内嵌设置的 max(70vw, min(90vw, 900px))、1280px 上限和 90vh 保持一致。
// 内容区域已经使用窗口坐标，只有固定的 CSS 像素值需要乘以界面缩放比例。
export const computeDefaultSettingsWindowSize = (content: Rectangle, workArea: Rectangle, zoom: number): Rectangle => {
    const inlineWidth = Math.min(1280 * zoom, Math.max(content.width * 0.7, Math.min(content.width * 0.9, 900 * zoom)));
    const width = Math.min(workArea.width, Math.max(MIN_WINDOW_WIDTH, Math.round(inlineWidth)));
    const height = Math.min(workArea.height, Math.max(MIN_WINDOW_HEIGHT, Math.round(content.height * 0.9)));
    // 跨屏或靠边的主窗口可能只有一部分可见，首次打开时让整个设置窗口落在当前工作区内。
    return {
        x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - width, content.x + Math.round((content.width - width) / 2))),
        y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - height, content.y + Math.round((content.height - height) / 2))),
        width,
        height,
    };
};
