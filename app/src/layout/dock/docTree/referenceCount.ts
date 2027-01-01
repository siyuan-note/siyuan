import {escapeHtmlTextAndAttr} from "../../../util/escape";
import type {IDocTreeItem} from "./types";

const referenceLabel = (count: number) => window.siyuan.languages.backlinks + " " + count;

export const canOpenMobileDocTreeBacklinks = (item: IDocTreeItem, nodeID: string) => !!nodeID &&
    !item.unavailable && !item.file?.specTooNew && !window.siyuan.isPublish;

export const renderMobileDocTreeReferenceCount = (count: number, interactive: boolean) => {
    if (!(count > 0)) return "";
    const badge = `<span class="counter">${count}</span>`;
    return interactive ? `<button type="button" data-type="docTreeBacklinks" class="file-tree__backlinks" aria-label="${escapeHtmlTextAndAttr(referenceLabel(count))}">${badge}</button>` : badge;
};

export const updateMobileDocTreeReferenceCount = (row: HTMLElement, count: number, interactive: boolean) => {
    const existing = row.querySelector<HTMLElement>(":scope > .file-tree__backlinks, :scope > .counter");
    if (!(count > 0)) {
        existing?.remove();
        return;
    }
    if (existing && existing.classList.contains("file-tree__backlinks") === interactive) {
        if (interactive) {
            existing.querySelector(".counter").textContent = count.toString();
            existing.setAttribute("aria-label", referenceLabel(count));
        } else {
            existing.textContent = count.toString();
        }
        return;
    }
    const html = renderMobileDocTreeReferenceCount(count, interactive);
    const action = row.querySelector(":scope > .b3-list-item__action");
    if (existing) {
        existing.outerHTML = html;
    } else if (action) {
        action.insertAdjacentHTML("beforebegin", html);
    } else {
        row.insertAdjacentHTML("beforeend", html);
    }
};
