import {escapeHtmlTextAndAttr} from "../util/escape";

export const genSearchTip = (key: string, action: string) => key ?
    `<span><kbd>${escapeHtmlTextAndAttr(key)}</kbd> ${escapeHtmlTextAndAttr(action)}</span>` : "";
