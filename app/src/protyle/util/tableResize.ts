export const TABLE_ADD_CONTROL_THICKNESS = 10;
export const TABLE_TOUCH_ADD_CONTROL_THICKNESS = 24;

export const isTableCellContentEmpty = (text: string, hasNonTextContent: boolean) => {
    return !hasNonTextContent && text.replace(/[\u200B-\u200D\uFEFF]/g, "").trim() === "";
};

export const getTableResizeCount = (startCount: number, delta: number, addedItemSize: number,
                                    existingItemSizes: number[]) => {
    if (delta >= 0) {
        return startCount + Math.max(0, Math.round(delta / Math.max(1, addedItemSize)));
    }
    let count = startCount;
    let boundary = 0;
    let distance = Math.abs(delta);
    for (let index = startCount - 1; index > 0; index--) {
        boundary -= Math.max(1, existingItemSizes[index] || addedItemSize);
        const currentDistance = Math.abs(delta - boundary);
        if (currentDistance >= distance) {
            break;
        }
        distance = currentDistance;
        count = index;
    }
    return count;
};

export const constrainTableResizeCount = (requestedCount: number, startCount: number, minCount: number,
                                          invalidCounts: Set<number>) => {
    if (requestedCount >= startCount) {
        return requestedCount;
    }
    for (let count = Math.max(minCount, requestedCount); count < startCount; count++) {
        if (!invalidCounts.has(count)) {
            return count;
        }
    }
    return startCount;
};

type TableEdges = Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom">;

// 新增控件贴在可见表格内侧，排除滚动条与容器边框。
export const getTableAddControlBounds = (table: HTMLTableElement, viewport: TableEdges): TableEdges => {
    const scroller = table.parentElement;
    const bounds = scroller.getBoundingClientRect();
    const scaleX = bounds.width / (scroller.offsetWidth || bounds.width) || 1;
    const scaleY = bounds.height / (scroller.offsetHeight || bounds.height) || 1;
    const left = bounds.left + scroller.clientLeft * scaleX;
    const top = bounds.top + scroller.clientTop * scaleY;
    return {
        left: Math.max(viewport.left, left),
        right: Math.min(viewport.right, left + scroller.clientWidth * scaleX),
        top: Math.max(viewport.top, top),
        bottom: Math.min(viewport.bottom, top + scroller.clientHeight * scaleY),
    };
};

export const getTableAddControlLayout = ({left, right, top, bottom}: TableEdges, thickness: number) => {
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);
    const rowHeight = Math.min(thickness, height);
    const columnWidth = Math.min(thickness, width);
    const rowY = bottom - rowHeight / 2;
    const columnX = right - columnWidth / 2;
    return {
        row: {x: left + width / 2, y: rowY, width, height: rowHeight},
        column: {x: columnX, y: top + height / 2, width: columnWidth, height},
        both: {x: columnX, y: rowY, width: columnWidth, height: rowHeight},
    };
};
