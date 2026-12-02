const percentPrecision = 10000;

const getColumnWidth = (column: HTMLElement, contentWidth: number, gap: number) => {
    const width = column.getBoundingClientRect().width;
    const savedWidth = column.style.width.match(/^calc\(([\d.]+)% - ([\d.]+)px\)$/);
    if (savedWidth) {
        const percent = Number(savedWidth[1]);
        const offset = Number(savedWidth[2]);
        // 复用已生效的比例，避免浏览器布局时的亚像素舍入累积到后续拖拽。
        if (Math.abs(contentWidth * percent / 100 - offset - width) < 0.05) {
            return {width, percent, offset};
        }
    }
    return {width, percent: (width + gap) / contentWidth * 100, offset: gap};
};

export const getSuperBlockColumnResize = (container: HTMLElement, handle: HTMLElement, left: HTMLElement, right: HTMLElement) => {
    const style = getComputedStyle(container);
    const contentWidth = parseFloat(style.width) - (style.boxSizing === "border-box"
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) +
            parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)
        : 0);
    if (style.flexDirection.startsWith("column") || !Number.isFinite(contentWidth) || contentWidth <= 0) {
        return;
    }
    const handleStyle = getComputedStyle(handle);
    const gap = (handle.getBoundingClientRect().width + parseFloat(handleStyle.marginLeft) + parseFloat(handleStyle.marginRight)) / 2;
    const leftStart = getColumnWidth(left, contentWidth, gap);
    const rightStart = getColumnWidth(right, contentWidth, gap);
    const minimum = Math.min(20, (leftStart.width + rightStart.width) / 2);
    const totalPercent = Math.round((leftStart.percent + rightStart.percent) * percentPrecision);
    return {
        getShift: (delta: number) => Math.max(Math.min(0, minimum - leftStart.width),
            Math.min(delta, Math.max(0, rightStart.width - minimum))),
        getWidths: (shift: number) => [leftStart.width + shift, rightStart.width - shift],
        getStyles: (shift: number) => {
            const leftPercent = Math.round((leftStart.percent + shift / contentWidth * 100) * percentPrecision);
            const rightPercent = totalPercent - leftPercent;
            return [
                `calc(${leftPercent / percentPrecision}% - ${leftStart.offset}px)`,
                `calc(${rightPercent / percentPrecision}% - ${rightStart.offset}px)`,
            ];
        },
    };
};
