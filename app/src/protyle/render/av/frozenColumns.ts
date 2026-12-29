const measuredWidths = new WeakMap<HTMLElement, number>();

export const updateFrozenColumns = (blockElement: HTMLElement, scrollOnly = false) => {
    if (blockElement.dataset.avType !== "table") {
        return;
    }
    const scrollElement = blockElement.querySelector<HTMLElement>(".av__scroll");
    if (!scrollElement) {
        return;
    }
    const width = scrollElement.clientWidth;
    // 渲染、展开分组和调整列宽时始终重测。仅在连续纵向滚动且视口宽度不变时跳过各分组的冻结列测量。
    if (scrollOnly && measuredWidths.get(scrollElement) === width) {
        return;
    }
    measuredWidths.set(scrollElement, width);
    if (width === 0) {
        return;
    }
    // 为未固定列保留至少 80 像素，宽度不足时仅暂停当前视图的固定定位。
    blockElement.querySelectorAll<HTMLElement>(".av__body").forEach(body => {
        const frozen = body.querySelector<HTMLElement>(".av__row--header .av__colsticky--freeze");
        body.classList.toggle("av__body--unfreeze", !!frozen &&
            frozen.getBoundingClientRect().width + 80 > width);
    });
};
