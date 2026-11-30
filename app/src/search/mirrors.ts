import type {FullTextSearchBlockData, SearchDatabaseMirror} from "../types/api";
import {escapeHtmlTextAndAttr} from "../util/escape";
import {getNotebookName} from "../util/pathName";

export const renderSearchResultContent = (item: Pick<IBlock, "content" | "type">, mirrors?: SearchDatabaseMirror[]) => {
    const database = item.type === "NodeAttributeView";
    const content = `<span class="b3-list-item__text${database ? " search__av-content" : ""}">${item.content}</span>`;
    if (!database || !mirrors?.length) {
        return content;
    }
    const links = mirrors.map(mirror => {
        const title = escapeHtmlTextAndAttr(getNotebookName(mirror.box) + mirror.hPath);
        return `<button type="button" class="b3-button b3-button--text search__mirror-link" data-type="search-mirror" data-mirror-id="${escapeHtmlTextAndAttr(mirror.id)}" data-root-id="${escapeHtmlTextAndAttr(mirror.rootID)}" data-notebook-id="${escapeHtmlTextAndAttr(mirror.box)}">
    <span class="fn__ellipsis">${title}</span>
</button>`;
    }).join("");
    return `<span class="search__mirror-result fn__flex-1">${content}
<button type="button" class="b3-button b3-button--text" data-type="search-mirrors" aria-expanded="false">
    <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg>
    ${window.siyuan.languages.searchOtherMirrors.replace("${x}", String(mirrors.length))}
</button>
<span class="search__mirror-list fn__none">${links}</span>
</span>`;
};

export const toggleSearchMirrors = (target: HTMLElement) => {
    const hidden = target.nextElementSibling.classList.toggle("fn__none");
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
