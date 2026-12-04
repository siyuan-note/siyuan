import {focusByRange} from "../protyle/util/selectionOffsets";
import {isRangeInEditor} from "./newFileSelection";

export const focusBlockReference = (protyle: IProtyle, range: Range) => {
    const editor = protyle.wysiwyg.element;
    const active = document.activeElement;
    if (!isRangeInEditor(editor, range) ||
        active !== document.body && !editor.contains(active) && !protyle.hint?.element.contains(active)) {
        return;
    }
    const start = range.startContainer;
    const target = start instanceof Element ? start : start.parentElement;
    const editable = target?.closest<HTMLElement>("[contenteditable]");
    if (editable?.isContentEditable) {
        editable.focus({preventScroll: true});
        focusByRange(range);
    }
};
