import {escapeHtmlTextAndAttr} from "../util/escape";

export const renderMessageAction = (text: string, label: string) =>
    `<div class="b3-snackbar__actions b3-snackbar__actions--start"><span>${escapeHtmlTextAndAttr(text)}</span>
<button type="button" class="b3-button b3-button--snackbar b3-button--snackbar-emphasis b3-button--wrap b3-snackbar__action">${escapeHtmlTextAndAttr(label)}</button></div>`;
