export const BACKLINK_EDITOR_SELECTOR = ".sy__backlink .protyle[data-defid]";

export const getEditorContextFontSize = (element: HTMLElement) => {
    const {fontSize, backlinkFontSize} = window.siyuan.config.editor;
    return backlinkFontSize && element.closest(BACKLINK_EDITOR_SELECTOR) ? backlinkFontSize : fontSize;
};
