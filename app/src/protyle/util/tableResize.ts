export const TABLE_ADD_CONTROL_THICKNESS = 16;
export const TABLE_TOUCH_ADD_CONTROL_THICKNESS = 24;
export const TABLE_ADD_CONTROL_GAP = 2;

export const getTableAddControlAxis = (edge: number, start: number, limit: number) => {
    const thickness = TABLE_ADD_CONTROL_THICKNESS;
    const end = Math.min(Math.round(edge + TABLE_ADD_CONTROL_GAP) + thickness, Math.floor(limit));
    if (end - thickness < Math.ceil(start)) {
        return;
    }
    return {start: end - thickness, end};
};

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

export const getTableResizeControlCenter = (edge: number, viewportStart: number, viewportEnd: number,
                                            controlSize: number, controlGap = 0) => {
    const halfSize = controlSize / 2;
    const min = viewportStart + halfSize;
    const max = viewportEnd - halfSize;
    if (min > max) {
        return (viewportStart + viewportEnd) / 2;
    }
    return Math.min(Math.max(edge + controlGap + halfSize, min), max);
};

export const getTableAddColumnEdge = (tableRight: number, viewportRight: number, contentRight: number,
                                      controlSize = TABLE_ADD_CONTROL_THICKNESS) => {
    // 表格右边界滚出视口时，添加入口仍需留在正文可视区域内。
    return Math.min(tableRight, viewportRight, contentRight - TABLE_ADD_CONTROL_GAP - controlSize);
};
