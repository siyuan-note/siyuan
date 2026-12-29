export const getGutterMarginHeight = (blockHeight: number, gutterHeight: number, naturalGutterHeight: number,
                                      editorFontSize: number) => {
    const lineHeight = Math.floor(editorFontSize * 1.625);
    if (blockHeight < lineHeight + 8 ||
        (blockHeight > lineHeight + 8 && blockHeight < lineHeight * 2 + 8)) {
        return (blockHeight - (naturalGutterHeight || gutterHeight)) / 2;
    }
};

export const getBacklinkGutterContentTop = (contentTop: number, panelTop?: number, titleBottom?: number) => {
    return Math.max(contentTop, panelTop ?? contentTop, titleBottom ?? contentTop);
};

export const getFixedGutterPosition = (viewportPosition: number, fixedContainerPosition?: number) => {
    return viewportPosition - (fixedContainerPosition ?? 0);
};

export const getGutterPaneRect = (element: HTMLElement, viewportRect: DOMRect) => {
    const pane = element.closest(".fullscreen") || element.closest(".layout-tab-container");
    return pane?.getBoundingClientRect() || viewportRect;
};

// 位移变换会让浮动面板和移动端抽屉成为固定定位块标的坐标参照。
export const getGutterFixedContainerRect = (element: HTMLElement) => {
    const container = element.closest(".layout--float, .mobile-bottom-sheet");
    if (container && getComputedStyle(container).transform !== "none") {
        return container.getBoundingClientRect();
    }
};

export const getContainerGutterSpace = (type: string, usesContainerRect: boolean) =>
    !usesContainerRect && ["NodeBlockquote", "NodeCallout"].includes(type) ? 10 : 0;

export const getListGutterAnchorLeft = (actionLeft: number, contentLeft: number, rtl: boolean) =>
    rtl ? contentLeft : actionLeft;

// 移动端只使用块左侧已有的空白。纵排按钮平分可用高度，过短时保留可滚动的图标行。
export const getMobileGutterSize = (width: number, height: number, count: number, vertical: boolean, lineHeight: number) => {
    const columns = vertical ? 1 : count;
    const rows = vertical ? count : 1;
    // 深层级按完整行滚动，避免短块底部只露出半个图标。
    const visibleRows = Math.min(rows, Math.max(1, Math.floor(height / 17)));
    const rowHeight = Math.min(vertical && rows > 1 ? lineHeight + 4 : Math.max(44, lineHeight), height / visibleRows);
    return {
        width: Math.min(32 * columns, Math.max(0, width)),
        rowHeight,
    };
};
