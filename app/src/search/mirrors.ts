import type {FullTextSearchBlockData, SearchDatabaseMirror} from "../types/api";
import {escapeHtmlTextAndAttr} from "../util/escape";
import {getNotebookName} from "../util/pathName";

export const renderSearchResultContent = (item: Pick<IBlock, "content" | "type">) =>
    `<span class="b3-list-item__text${item.type === "NodeAttributeView" ? " search__av-content" : ""}">${item.content}</span>`;

export const renderSearchMirrors = (item: Pick<IBlock, "type">, mirrors?: SearchDatabaseMirror[], compact = false) => {
    if (item.type !== "NodeAttributeView" || !mirrors?.length) {
        return;
    }
    const links = mirrors.map(mirror => {
        const title = escapeHtmlTextAndAttr(getNotebookName(mirror.box) + mirror.hPath);
        return `<button type="button" class="b3-button b3-button--text b3-button--focus-visible search__mirror-link" data-type="search-mirror" data-mirror-id="${escapeHtmlTextAndAttr(mirror.id)}" data-root-id="${escapeHtmlTextAndAttr(mirror.rootID)}" data-notebook-id="${escapeHtmlTextAndAttr(mirror.box)}">
    <span class="fn__ellipsis">${title}</span>
</button>`;
    }).join("");
    return {
        toggle: `<button type="button" class="b3-button b3-button--text b3-button--focus-visible${compact ? " b3-button--small" : ""} search__mirror-toggle" data-type="search-mirrors" aria-expanded="false">
    <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg>
    <span class="fn__ellipsis">${window.siyuan.languages.searchOtherMirrors.replace("${x}", String(mirrors.length))}</span>
</button>`,
        list: `<div class="search__mirror-list fn__none">${links}</div>`,
    };
};

export const toggleSearchMirrors = (target: HTMLElement) => {
    const list = target.closest('[data-type="search-item"]').querySelector(".search__mirror-list");
    const hidden = list.classList.toggle("fn__none");
    target.setAttribute("aria-expanded", String(!hidden));
    target.querySelector(".b3-list-item__arrow").classList.toggle("b3-list-item__arrow--open", !hidden);
};

export const getSearchResultCountText = (data: Omit<FullTextSearchBlockData, "blocks" | "docMode"> & {docMode?: boolean}, merged?: boolean) => {
    const language = window.siyuan.languages;
    if (data.docMode) {
        return language.matchDoc.replace("${x}", String(data.matchedRootCount));
    }
    return (merged ? language.searchResultCount : language.findInDoc)
        .replace("${x}", String(data.matchedRootCount))
        .replace("${y}", String(data.matchedBlockCount));
};
