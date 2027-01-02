import {fetchSyncPost} from "../../../util/fetch";
import {withFetchTimeout} from "../../../util/fetchTimeout";
import {isAVRenderData} from "./renderData";
import type {RenderAttributeViewRequestInput} from "../../../types/api";

export type AVAutomaticRefresh = boolean | "presentation";

export const avRenderRequestError = (error: Error): {code: -1; msg: string; data: null} => {
    if (error?.name !== "AbortError") {
        console.error(error);
    }
    return {code: -1, msg: error?.name === "AbortError" ? "" : window.siyuan.languages.flashcardLoadFailed, data: null};
};

const loadingOwners = new WeakMap<HTMLElement, symbol>();

const waitForVisibleAV = (owner: HTMLElement, signal: AbortSignal) => new Promise<void>(resolve => {
    const finish = () => {
        observer.disconnect();
        signal.removeEventListener("abort", finish);
        resolve();
    };
    const observer = new ResizeObserver(() => {
        if (!owner.closest(".fn__none")) {
            finish();
        }
    });
    signal.addEventListener("abort", finish, {once: true});
    observer.observe(owner);
});

// 首屏先返回无需联网的字段与条目；完成宿主渲染后才执行需要确认的请求。
export const fetchAVRender = async (request: RenderAttributeViewRequestInput, signal: AbortSignal,
                                    owner: HTMLElement, isCurrent: () => boolean,
                                    preview: (data: IAV) => Promise<void>) => {
    // 后台页签可见后再发起自动渲染，避免模板请求因载体隐藏而丢掉数据库更新。
    if (request.automaticRefresh && !signal.aborted && owner.closest(".fn__none")) {
        await waitForVisibleAV(owner, signal);
    }
    if (signal.aborted || !isCurrent()) {
        const cancelled: {code: -1; msg: string; data: null} = {code: -1, msg: "", data: null};
        return cancelled;
    }
    const firstRender = !owner.querySelector(".av__header") && !window.siyuan.isPublish;
    if (!firstRender) {
        return fetchSyncPost("/api/av/renderAttributeView", request, undefined, false, signal);
    }
    // 只限制首屏数据请求的等待时间，后续模板可能需要等待用户确认。
    const initial = await withFetchTimeout(requestSignal => fetchSyncPost("/api/av/renderAttributeView",
        {...request, deferHTTPTemplates: true}, undefined, false, requestSignal), signal, 60000);
    if (!isCurrent() || signal.aborted || initial.code !== 0 || !isAVRenderData(initial.data) ||
        !("pendingHTTPTemplates" in initial.data) || !initial.data.pendingHTTPTemplates?.length) {
        return initial;
    }
    if (owner.closest(".fn__none")) {
        await waitForVisibleAV(owner, signal);
        if (!isCurrent() || signal.aborted) {
            return initial;
        }
    }
    await preview(initial.data as IAV);
    if (!isCurrent() || signal.aborted) {
        return initial;
    }
    const pending = initial.data.pendingHTTPTemplates;
    const indicators: HTMLElement[] = [];
    pending.forEach(id => {
        owner.querySelectorAll<HTMLElement>(`.av__cell[data-col-id="${CSS.escape(id)}"], .av__cell[data-field-id="${CSS.escape(id)}"]`).forEach(cell => {
            if (cell.closest(".av__row--header")) {
                return;
            }
            const indicator = document.createElement("span");
            indicator.className = "av__pulse";
            indicator.setAttribute("role", "progressbar");
            indicator.setAttribute("aria-label", window.siyuan.languages.templateHTTPRequesting);
            cell.replaceChildren(indicator);
            indicators.push(indicator);
        });
    });
    if (!indicators.length) {
        const indicator = document.createElement("span");
        indicator.className = "av__pulse";
        indicator.setAttribute("role", "progressbar");
        indicator.setAttribute("aria-label", window.siyuan.languages.templateHTTPRequesting);
        owner.querySelector(".av__title")?.after(indicator);
        indicators.push(indicator);
    }
    const loading = Symbol();
    loadingOwners.set(owner, loading);
    owner.setAttribute("aria-busy", "true");
    try {
        return await fetchSyncPost("/api/av/renderAttributeView", request, undefined, false, signal);
    } finally {
        indicators.forEach(indicator => indicator.remove());
        if (loadingOwners.get(owner) === loading) {
            loadingOwners.delete(owner);
            owner.removeAttribute("aria-busy");
        }
    }
};
