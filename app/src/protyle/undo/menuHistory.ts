type HistoryAction = "undo" | "redo";

const historyEvent = "siyuan-editor-history";

export const dispatchEditorHistory = (action: HistoryAction): boolean => {
    return document.activeElement?.dispatchEvent(new CustomEvent<HistoryAction>(historyEvent, {
        bubbles: true,
        cancelable: true,
        detail: action,
    })) === false;
};

export const bindEditorHistory = (protyle: IProtyle, wysiwyg: HTMLElement) => {
    wysiwyg.addEventListener(historyEvent, (event) => {
        // 焦点在正文内的普通表单控件时，保留控件自己的编辑历史。
        if (!(event instanceof CustomEvent) || !(event.target instanceof HTMLElement) ||
            !event.target.isContentEditable || event.target.closest("input, textarea, select")) {
            return;
        }
        const action: unknown = event.detail;
        if (action === "undo" || action === "redo") {
            event.preventDefault();
            event.stopPropagation();
            void protyle.undo[action](protyle);
        }
    });
};
