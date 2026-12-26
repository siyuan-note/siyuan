import {Constants} from "../../../../constants";
import {calendarDay} from "../calendar/date";
import {getTimelineRange, TTimelineZoom} from "./date";

export interface ITimelineState {
    anchor: number;
    zoom: TTimelineZoom;
    dateType?: TAVCol;
    dateHasTemplate?: boolean;
    undatedOpen: boolean;
    undatedSearch: string;
    undatedCount?: {dateKeyID: string; endDateKeyID?: string; query: string; total: number};
    undatedCache?: {dateKeyID: string; endDateKeyID?: string; query: string; search: string; rows: IAVRow[]; total: number; page: number};
}

const states = new WeakMap<Element, Map<string, ITimelineState>>();

const getZoomKey = (blockElement: Element, viewID: string) => {
    const avID = blockElement.getAttribute("data-av-id");
    return avID && viewID ? `${avID}:${viewID}` : "";
};

const isTimelineZoom = (value: unknown): value is TTimelineZoom =>
    value === "hours" || value === "day" || value === "week" || value === "biweek" ||
    value === "month" || value === "quarter" || value === "year" || value === "fiveYears";

const getSavedZoom = (blockElement: Element, viewID: string): TTimelineZoom => {
    const key = getZoomKey(blockElement, viewID);
    const saved = key ? window.siyuan.storage?.[Constants.LOCAL_AV_TIMELINE_ZOOMS]?.[key] : undefined;
    return isTimelineZoom(saved) ? saved : "month";
};

export const getTimelineState = (blockElement: Element, viewID = blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "") => {
    let views = states.get(blockElement);
    if (!views) {
        views = new Map();
        states.set(blockElement, views);
    }
    let state = views.get(viewID);
    if (!state) {
        state = {anchor: calendarDay(Date.now()), zoom: getSavedZoom(blockElement, viewID),
            undatedOpen: false, undatedSearch: ""};
        views.set(viewID, state);
    }
    return state;
};

export const setTimelineZoom = (blockElement: Element, viewID: string, zoom: TTimelineZoom) => {
    getTimelineState(blockElement, viewID).zoom = zoom;
    const key = getZoomKey(blockElement, viewID);
    if (!key || !window.siyuan.storage) {
        return;
    }
    const stored = window.siyuan.storage[Constants.LOCAL_AV_TIMELINE_ZOOMS];
    const zooms = stored && typeof stored === "object" && !Array.isArray(stored) ? {...stored} : {};
    if (zoom === "month") {
        delete zooms[key];
    } else {
        zooms[key] = zoom;
    }
    window.siyuan.storage[Constants.LOCAL_AV_TIMELINE_ZOOMS] = zooms;
    return zooms;
};

export const getTimelineRequestRange = (blockElement: Element, viewID?: string) => {
    const state = getTimelineState(blockElement, viewID);
    return getTimelineRange(state.anchor, state.zoom);
};

export const getTimelineCreationDate = (blockElement: Element) => {
    const state = getTimelineState(blockElement);
    if (blockElement.getAttribute("data-av-type") === "timeline" && state.dateType === "date" && !state.dateHasTemplate) {
        return state.anchor;
    }
};
