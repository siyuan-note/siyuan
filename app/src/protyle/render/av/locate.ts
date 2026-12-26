import {isTableLikeView} from "./viewType";
import {prepareAVColumnWindow} from "./columnWindow";
import {Constants} from "../../../constants";
import {applyPublishAVFolds, getPublishAVView, setPublishAVView} from "./publishState";
import {applyReadonlyAVFolds} from "./readonlyState";
import {getCardWidth} from "./gallery/style";
import {showMessage} from "../../../dialog/message";
import {transaction} from "../../wysiwyg/transaction";
import {clearSelect} from "../../util/clear";
import {scrollCenter} from "../../../util/highlightById";
import {setAVCellAnchor, setAVItemAnchor} from "./rangeSelect";
import {updateAVRowSelect} from "./virtualScroll";
import {getAVLocateViewChange} from "./locateView";
import {applyAVColorPalette, getAVCustomColors} from "./color";
import {getBacklinkScrollElement, revealBacklinkReference, scrollBacklinkTarget} from "./backlinkScroll";

import {IAVLocateRequest, locateRequests, retainAVLocate} from "./locateState";
import {cancelTemplateHTTPForElement} from "../../../template/http";
export type {IAVLocateRequest} from "./locateState";
const locateQueueTimeout = 30000;
const locateRenderSize = 200;
const queuedLocateRequests = new Map<string, {
    request: IAVLocateRequest,
    timer: number,
    activationToken?: symbol,
}>();
const renderTokens = new WeakMap<HTMLElement, symbol>();
const renderedAVData = new WeakMap<HTMLElement, IAV>();
const highlightTokens = new WeakMap<HTMLElement, symbol>();
const highlightStates = new WeakMap<HTMLElement, {element: HTMLElement, className: string, timer: number}>();

const clearLocatedHighlight = (blockElement: HTMLElement) => {
    highlightTokens.delete(blockElement);
    const state = highlightStates.get(blockElement);
    if (!state) {
        return;
    }
    window.clearTimeout(state.timer);
    state.element.classList.remove(state.className);
    highlightStates.delete(blockElement);
};

const highlightLocatedItem = (blockElement: HTMLElement, protyle: IProtyle, viewType: TAVView,
                              groupQuery: string, itemID: string) => {
    clearLocatedHighlight(blockElement);
    const token = Symbol();
    highlightTokens.set(blockElement, token);
    const className = "protyle-wysiwyg--hl";
    const targetQuery = viewType === "calendar" ? `.av__calendar-item[data-id="${itemID}"]` :
        viewType === "timeline" ? `.av__timeline-item[data-id="${itemID}"]` :
            isTableLikeView(viewType) ? `.av__row[data-id="${itemID}"]` : `.av__gallery-item[data-id="${itemID}"]`;
    requestAnimationFrame(() => {
        if (!blockElement.isConnected || highlightTokens.get(blockElement) !== token) {
            return;
        }
        const targetElement = blockElement.querySelector(groupQuery)?.querySelector(targetQuery) as HTMLElement;
        if (!targetElement) {
            highlightTokens.delete(blockElement);
            return;
        }
        blockElement.querySelectorAll(`.${className}`).forEach(item => item.classList.remove(className));
        if (isTableLikeView(viewType)) {
            protyle.wysiwyg.element.querySelectorAll(".protyle-wysiwyg--hl, .av__row--hl").forEach(item => {
                item.classList.remove("protyle-wysiwyg--hl", "av__row--hl");
            });
        }
        targetElement.classList.add(className);
        const timer = window.setTimeout(() => {
            targetElement.classList.remove(className);
            if (highlightStates.get(blockElement)?.timer === timer) {
                highlightStates.delete(blockElement);
            }
            if (highlightTokens.get(blockElement) === token) {
                highlightTokens.delete(blockElement);
            }
        }, 1024);
        highlightStates.set(blockElement, {element: targetElement, className, timer});
    });
};

export const beginAVRender = (blockElement: HTMLElement, options?: {preserveAVMetadata?: boolean; preserveManualAutomation?: boolean}) => {
    cancelTemplateHTTPForElement(blockElement, options);
    const token = Symbol();
    renderTokens.set(blockElement, token);
    return token;
};

export const isCurrentAVRender = (blockElement: HTMLElement, token: symbol) => {
    return blockElement.isConnected && renderTokens.get(blockElement) === token;
};

const getLocalAVLocateData = (data: IAV | undefined, request: IAVLocateRequest) => {
    if (!data || data.pendingHTTPTemplates?.length || (request.viewID && request.viewID !== data.viewID)) {
        return;
    }
    const findTarget = (view: IAVTable | IAVGallery | IAVKanban, groupID = "") => {
        const items = isTableLikeView(data.viewType) || data.viewType === "calendar" || data.viewType === "timeline" || data.viewType === "chart" ? (view as IAVTable).rows : (view as IAVGallery | IAVKanban).cards;
        const localIndex = items?.findIndex(item => item.id === request.itemID) ?? -1;
        if (localIndex < 0) {
            return;
        }
        const offset = data.target?.status === "visible" && (data.target.groupID || "") === groupID ? data.target.offset : 0;
        return {
            status: "visible" as const,
            itemID: request.itemID,
            groupID: groupID || undefined,
            index: offset + localIndex,
            offset,
            pageSize: view.pageSize,
        };
    };
    const view = data.view as IAVTable | IAVGallery | IAVKanban;
    let target: IAVRenderTarget | undefined;
    if (view.groups?.length > 0) {
        const groups = request.groupID ? [
            ...view.groups.filter(group => group.id === request.groupID),
            ...view.groups.filter(group => group.id !== request.groupID),
        ] : view.groups;
        for (const group of groups as Array<IAVTable | IAVGallery | IAVKanban>) {
            target = findTarget(group, group.id);
            if (target) {
                break;
            }
        }
    } else {
        target = findTarget(view);
    }
    if (!target) {
        return;
    }
    return {...data, target};
};

export const queueAVLocateRequest = (blockID: string, request: IAVLocateRequest) => {
    const previous = queuedLocateRequests.get(blockID);
    if (previous) {
        window.clearTimeout(previous.timer);
    }
    const locateRequest = {
        ...request,
        select: request.select ?? false,
        highlight: request.highlight ?? true,
    };
    const timer = window.setTimeout(() => {
        if (queuedLocateRequests.get(blockID)?.request === locateRequest) {
            queuedLocateRequests.delete(blockID);
        }
    }, locateQueueTimeout);
    queuedLocateRequests.set(blockID, {request: locateRequest, timer});
};

export const activateAVLocate = (protyle: IProtyle, blockID: string, request?: IAVLocateRequest) => {
    const blockElement = protyle?.wysiwyg.element.querySelector(`.av[data-node-id="${blockID}"]`) as HTMLElement;
    if (!request || !blockElement || blockElement.getAttribute("data-render") !== "true") {
        return false;
    }
    clearLocatedHighlight(blockElement);
    locateRequests.set(blockElement, request);
    blockElement.removeAttribute("data-render");
    const localData = getLocalAVLocateData(renderedAVData.get(blockElement), request);
    import("./render").then(({avRender}) => avRender(blockElement, protyle, undefined, true, localData));
    return true;
};

export const activateAVLocateWithRetry = (protyle: IProtyle, blockID: string, request: IAVLocateRequest) => {
    const timeout = performance.now() + locateQueueTimeout;
    const retry = () => {
        if (activateAVLocate(protyle, blockID, request)) {
            return;
        }
        if (protyle.element.isConnected && performance.now() < timeout) {
            window.setTimeout(retry, 50);
        }
    };
    retry();
};

export const activateQueuedAVLocate = (protyle: IProtyle, blockID: string) => {
    const queued = queuedLocateRequests.get(blockID);
    if (!queued || !protyle) {
        return false;
    }
    const clearQueued = () => {
        window.clearTimeout(queued.timer);
        if (queuedLocateRequests.get(blockID) === queued) {
            queuedLocateRequests.delete(blockID);
        }
    };
    if (activateAVLocate(protyle, blockID, queued.request)) {
        clearQueued();
        return true;
    }
    const activationToken = Symbol();
    queued.activationToken = activationToken;
    const timeout = performance.now() + locateQueueTimeout;
    const retry = () => {
        if (queuedLocateRequests.get(blockID) !== queued || queued.activationToken !== activationToken) {
            return;
        }
        if (activateAVLocate(protyle, blockID, queued.request)) {
            clearQueued();
            return;
        }
        if (performance.now() < timeout) {
            window.setTimeout(retry, 50);
        }
    };
    window.setTimeout(retry, 50);
    return false;
};

export const setAVLocateRequest = (blockElement: HTMLElement, request: IAVLocateRequest) => {
    locateRequests.set(blockElement, request);
};

const getAVLocateRequest = (blockElement: HTMLElement) => {
    const request = locateRequests.get(blockElement);
    if (request?.isValid && !request.isValid()) {
        locateRequests.delete(blockElement);
        return;
    }
    return request;
};

const clearAVLocateRequest = (blockElement: HTMLElement, request: IAVLocateRequest) => {
    if (locateRequests.get(blockElement) === request) {
        locateRequests.delete(blockElement);
    }
};

export const getAVLocateParams = (blockElement: HTMLElement, enabled = true) => {
    const request = getAVLocateRequest(blockElement);
    if (!enabled || (request?.located && request.viewID !== blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW))) {
        if (request) {
            clearAVLocateRequest(blockElement, request);
        }
        return;
    }
    if (request?.viewID && request.previousViewID === undefined) {
        request.previousViewID = blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) ||
            blockElement.querySelector(".layout-tab-bar .item--focus")?.getAttribute("data-id") || "";
    }
    return request ? {
        targetItemID: request.itemID,
        targetGroupID: request.groupID || "",
        viewID: request.viewID || "",
    } : undefined;
};

export const applyAVRenderContext = (blockElement: HTMLElement, data: IAV) => {
    applyReadonlyAVFolds(blockElement, data);
    if (window.siyuan.isPublish) {
        setPublishAVView(blockElement, data.viewID);
        applyPublishAVFolds(blockElement, data);
    }
    blockElement.setAttribute(Constants.CUSTOM_SY_AV_VIEW, data.viewID);
    blockElement.setAttribute("data-av-type", data.viewType);
    applyAVColorPalette(blockElement, getAVCustomColors());
};

export const persistAVLocateView = (blockElement: HTMLElement, protyle: IProtyle, data: IAV) => {
    if (window.siyuan.isPublish || data.pendingHTTPTemplates?.length) {
        return false;
    }
    const request = getAVLocateRequest(blockElement);
    if (!request || !data.target || data.target.itemID !== request.itemID || !blockElement.isConnected) {
        return false;
    }
    const currentViewID = blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) ?? request.previousViewID ?? data.viewID;
    const change = getAVLocateViewChange(request, currentViewID, protyle.disabled);
    if (!change) {
        return false;
    }
    blockElement.setAttribute(Constants.CUSTOM_SY_AV_VIEW, change.viewID);
    blockElement.setAttribute("data-av-type", data.viewType);
    transaction(protyle, [{
        action: "setAttrViewBlockView",
        blockID: blockElement.dataset.nodeId,
        id: change.viewID,
        avID: blockElement.dataset.avId,
    }], [{
        action: "setAttrViewBlockView",
        blockID: blockElement.dataset.nodeId,
        id: change.previousViewID,
        avID: blockElement.dataset.avId,
    }]);
    return true;
};

export const failAVRender = (blockElement: HTMLElement, response: IWebSocketData) => {
    if (window.siyuan.isPublish && response.data?.error === "viewNotFound" &&
        getPublishAVView(blockElement) && !getAVLocateRequest(blockElement)) {
        setPublishAVView(blockElement, "");
        blockElement.removeAttribute("data-render");
        return true;
    }
    const request = getAVLocateRequest(blockElement);
    if (request) {
        clearAVLocateRequest(blockElement, request);
    }
    const viewNotFound = request?.viewID && response.data?.error === "viewNotFound";
    showMessage(viewNotFound ? window.siyuan.languages.databaseViewNotFound : response.msg);
    return false;
};

export const prepareAVLocate = (blockElement: HTMLElement, data: IAV, resetData: {
    virtualData: { [key: string]: IAVVirtualData },
}) => {
    if (data.pendingHTTPTemplates?.length) {
        return;
    }
    renderedAVData.set(blockElement, data);
    const request = getAVLocateRequest(blockElement);
    if (!blockElement.isConnected || !request || !data.target || data.target.itemID !== request.itemID) {
        return;
    }
    if (data.target.status !== "visible") {
        if (!request.located && !request.messageShown) {
            request.messageShown = true;
            if (data.target.status === "filtered" || data.target.status === "groupHidden") {
                showMessage(window.siyuan.languages.databaseItemFiltered);
            } else {
                showMessage(window.siyuan.languages.databaseItemNotFound);
            }
        }
        return;
    }
    if (request.viewID && request.previousViewID !== undefined && request.viewID !== request.previousViewID) {
        clearSelect(["row", "galleryItem"], blockElement);
    }
    if (data.viewType === "calendar" || data.viewType === "timeline" || data.viewType === "chart") {
        return;
    }
    const key = data.target.groupID || "all";
    const view = (data.target.groupID ? data.view.groups?.find(item => item.id === data.target.groupID) : data.view) as IAVTable | IAVGallery | IAVKanban;
    const itemLength = isTableLikeView(data.viewType) ? (view as IAVTable).rows.length : (view as IAVGallery | IAVKanban).cards.length;
    const offset = data.target.offset || 0;
    const localIndex = Math.max(0, data.target.index - offset);
    let renderedStart = Math.max(0, localIndex - locateRenderSize / 2);
    const renderedEnd = Math.min(itemLength - 1, renderedStart + locateRenderSize - 1);
    renderedStart = Math.max(0, renderedEnd - locateRenderSize + 1);
    let topSpacerHeight: number;
    const bodyQuery = data.target.groupID ? `.av__body[data-group-id="${data.target.groupID}"]` : ".av__body";
    const currentBody = blockElement.querySelector(bodyQuery);
    if (isTableLikeView(data.viewType)) {
        const rowHeight = (currentBody?.querySelector(".av__row[data-id]") as HTMLElement)?.offsetHeight || 36;
        topSpacerHeight = renderedStart * rowHeight;
    } else {
        const itemHeight = (currentBody?.querySelector(".av__gallery-item") as HTMLElement)?.offsetHeight || 180;
        let columns = 1;
        if (data.viewType === "gallery") {
            const minWidth = getCardWidth(view as IAVGallery);
            columns = Math.max(1, Math.floor((blockElement.clientWidth + 16) / (minWidth + 16)));
            renderedStart -= renderedStart % columns;
        }
        topSpacerHeight = Math.floor(renderedStart / columns) * (itemHeight + 16);
    }
    if (itemLength > 100) {
        blockElement.setAttribute(Constants.ATTRIBUTE_V_SCROLL, "true");
    }
    resetData.virtualData[key] = {
        renderedStart,
        renderedEnd,
        topSpacerHeight,
        rowOffset: offset,
        locate: true,
    };
};

export const finishAVLocate = (blockElement: HTMLElement, protyle: IProtyle, data: IAV) => {
    if (data.pendingHTTPTemplates?.length) {
        return;
    }
    const request = getAVLocateRequest(blockElement);
    if (!request) {
        return;
    }
    if (!data.target || data.target.itemID !== request.itemID) {
        clearAVLocateRequest(blockElement, request);
        return;
    }
    if (!blockElement.isConnected) {
        locateRequests.delete(blockElement);
        return;
    }
    if (data.target?.status !== "visible") {
        clearAVLocateRequest(blockElement, request);
        return;
    }
    const groupQuery = data.target.groupID ? `.av__body[data-group-id="${data.target.groupID}"]` : ".av__body";
    prepareAVColumnWindow(blockElement);
    const bodyElement = blockElement.querySelector(groupQuery) as HTMLElement;
    if (bodyElement?.classList.contains("fn__none")) {
        bodyElement.classList.remove("fn__none");
        bodyElement.previousElementSibling?.querySelector("[data-type=\"av-group-fold\"] svg")?.classList.add("av__group-arrow--open");
    }
    if (request.located) {
        request.groupID = data.target.groupID;
        return;
    }
    let targetElement: HTMLElement;
    if (data.viewType === "calendar") {
        targetElement = bodyElement?.querySelector(`.av__calendar-item[data-id="${request.itemID}"]`);
    } else if (data.viewType === "timeline") {
        targetElement = bodyElement?.querySelector(`.av__timeline-item[data-id="${request.itemID}"]`);
    } else if (isTableLikeView(data.viewType)) {
        const rowElement = bodyElement?.querySelector(`.av__row[data-id="${request.itemID}"]`) as HTMLElement;
        targetElement = rowElement?.querySelector(".av__cell[data-dtype=\"block\"]") as HTMLElement;
        if (targetElement && request.select !== false) {
            clearSelect(["cell"], blockElement);
            setAVCellAnchor(blockElement, targetElement);
        }
    } else {
        targetElement = bodyElement?.querySelector(`.av__gallery-item[data-id="${request.itemID}"]`) as HTMLElement;
        if (targetElement && request.select !== false && !request.highlight) {
            clearSelect(["galleryItem"], blockElement);
            targetElement.classList.add("av__gallery-item--select");
            updateAVRowSelect(bodyElement, request.itemID, true);
            setAVItemAnchor(blockElement, targetElement);
        }
    }
    if (!targetElement) {
        clearAVLocateRequest(blockElement, request);
        if (!request.messageShown) {
            showMessage(window.siyuan.languages.databaseItemNotFound);
        }
        return;
    }
    if (request.keyID) {
        const item = bodyElement?.querySelector<HTMLElement>(`.av__row[data-id="${request.itemID}"], .av__gallery-item[data-id="${request.itemID}"], .av__calendar-item[data-id="${request.itemID}"], .av__timeline-item[data-id="${request.itemID}"]`);
        const cell = item?.querySelector<HTMLElement>(`[data-col-id="${request.keyID}"], [data-field-id="${request.keyID}"]`);
        if (cell) {
            targetElement = cell;
            const refs = Array.from(cell.querySelectorAll<HTMLElement>('[data-type~="block-ref"][data-id]'))
                .filter(ref => request.defIDs?.includes(ref.dataset.id));
            refs.forEach(ref => ref.classList.add("def--mark"));
            if (refs[0] && getBacklinkScrollElement(blockElement)) {
                revealBacklinkReference(refs[0], cell);
            }
            targetElement = refs[0] || cell;
        }
    }
    if (request.scroll !== false && !scrollBacklinkTarget(blockElement, targetElement)) {
        if (!request.keyID && isTableLikeView(data.viewType) && data.target.index === 0 && !data.target.groupID) {
            const contentRect = protyle.contentElement.getBoundingClientRect();
            protyle.contentElement.scrollTop += blockElement.getBoundingClientRect().top - contentRect.top;
        } else {
            scrollCenter(protyle, targetElement, "center");
        }
    }
    if (data.viewType === "kanban") {
        const kanbanElement = blockElement.querySelector(".av__kanban") as HTMLElement;
        const kanbanRect = kanbanElement?.getBoundingClientRect();
        const targetRect = targetElement.getBoundingClientRect();
        if (kanbanElement && (targetRect.left < kanbanRect.left || targetRect.right > kanbanRect.right)) {
            kanbanElement.scrollLeft += targetRect.left + targetRect.width / 2 - (kanbanRect.left + kanbanRect.width / 2);
        }
    }
    if (data.viewType === "calendar") {
        const scroller = blockElement.querySelector<HTMLElement>(".av__calendar-scroll");
        const rect = scroller?.getBoundingClientRect();
        const targetRect = targetElement.getBoundingClientRect();
        if (scroller && (targetRect.left < rect.left || targetRect.right > rect.right)) {
            scroller.scrollLeft += targetRect.left - rect.left;
        }
    }
    if (data.viewType === "timeline") {
        const scroller = blockElement.querySelector<HTMLElement>(".av__timeline-scroll");
        const rect = scroller?.getBoundingClientRect();
        const targetRect = targetElement.getBoundingClientRect();
        if (scroller && (targetRect.left < rect.left || targetRect.right > rect.right)) {
            scroller.scrollLeft += targetRect.left + targetRect.width / 2 - (rect.left + rect.width / 2);
        }
    }
    if (isTableLikeView(data.viewType) && request.keyID) {
        const scroller = targetElement.closest<HTMLElement>(".av__scroll") ||
            blockElement.querySelector<HTMLElement>(".av__scroll");
        const rect = scroller?.getBoundingClientRect();
        const targetRect = targetElement.getBoundingClientRect();
        const row = targetElement.closest<HTMLElement>(".av__row");
        const sticky = row?.querySelector<HTMLElement>(".av__colsticky");
        const frozen = sticky && !row.parentElement.classList.contains("av__body--unfreeze");
        const left = frozen ? sticky.getBoundingClientRect().right : rect?.left;
        if (scroller && !(frozen && sticky.contains(targetElement)) &&
            (targetRect.left < left || targetRect.right > rect.right)) {
            scroller.scrollLeft += targetRect.left - left;
        }
    }
    if (request.highlight) {
        highlightLocatedItem(blockElement, protyle, data.viewType, groupQuery, request.itemID);
    }
    const group = data.view.groups?.find(item => item.id === data.target.groupID);
    if (group?.groupFolded && data.viewType !== "kanban") {
        retainAVLocate(protyle.wysiwyg.element, request, data.viewID, data.target.groupID);
    } else {
        clearAVLocateRequest(blockElement, request);
    }
};
