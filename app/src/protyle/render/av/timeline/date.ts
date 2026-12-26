import {addCalendarDays, calendarDay, calendarDayDistance} from "../calendar/date";

export type TTimelineZoom = "hours" | "day" | "week" | "biweek" | "month" | "quarter" | "year" | "fiveYears";

export const TIMELINE_ZOOMS: TTimelineZoom[] = ["hours", "day", "week", "biweek", "month", "quarter", "year", "fiveYears"];

export const getTimelineZoomLabel = (zoom: TTimelineZoom) => {
    switch (zoom) {
        case "hours":
            return window.siyuan.languages.timelineHours;
        case "day":
            return window.siyuan.languages.timelineDay;
        case "week":
            return window.siyuan.languages.timelineWeek;
        case "biweek":
            return window.siyuan.languages.timelineBiWeek;
        case "month":
            return window.siyuan.languages.timelineMonth;
        case "quarter":
            return window.siyuan.languages.timelineQuarter;
        case "year":
            return window.siyuan.languages.timelineYear;
        case "fiveYears":
            return window.siyuan.languages.timelineFiveYears;
    }
};

// 本地年份 1-99 会被 Date 构造器解释为 19xx，这里统一通过 setFullYear 保留真实年份。
export const timelineDate = (year: number, month: number, day: number) => {
    const date = new Date(0);
    date.setFullYear(year, month, day);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
};

const clampYear = (year: number) => Math.max(1, Math.min(9999, year));

export const getTimelineRange = (anchor: number, zoom: TTimelineZoom): IAVTimelineRange => {
    const base = calendarDay(anchor);
    let start = base;
    let end = addCalendarDays(base, 1);
    switch (zoom) {
        case "hours":
            start = base;
            end = addCalendarDays(base, 1);
            break;
        case "day":
            start = addCalendarDays(base, -7);
            end = addCalendarDays(start, 42);
            break;
        case "week":
            start = addCalendarDays(base, -14);
            end = addCalendarDays(start, 84);
            break;
        case "biweek":
            start = addCalendarDays(base, -28);
            end = addCalendarDays(start, 168);
            break;
        case "month":
            // 以当前浏览日期为中心展示 248 天，每天 40px。
            start = addCalendarDays(base, -121);
            end = addCalendarDays(start, 248);
            break;
        case "quarter": {
            const date = new Date(base);
            const year = clampYear(date.getFullYear());
            const month = Math.floor(date.getMonth() / 3) * 3;
            start = timelineDate(year, month, 1);
            const endDate = new Date(0);
            endDate.setFullYear(year, month + 12, 1);
            endDate.setHours(0, 0, 0, 0);
            end = Math.min(endDate.getTime(), timelineDate(10000, 1, 1));
            break;
        }
        case "year": {
            const year = clampYear(new Date(base).getFullYear());
            start = timelineDate(Math.max(1, year - 1), 0, 1);
            end = timelineDate(Math.min(10000, year + 2), 0, 1);
            break;
        }
        case "fiveYears": {
            const year = clampYear(new Date(base).getFullYear());
            start = timelineDate(Math.max(1, year - 4), 0, 1);
            end = timelineDate(Math.min(10000, year + 6), 0, 1);
            break;
        }
    }
    // 年界附近固定天数的窗口会被截断，保证始终落在内核接受的年份范围内。
    start = Math.max(timelineDate(1, 0, 1), start);
    end = Math.min(timelineDate(10000, 0, 15), end);
    if (end <= start) {
        end = Math.min(timelineDate(10000, 0, 15), addCalendarDays(start, 1));
    }
    return {start, end, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"};
};

export const clampTimelineAnchor = (anchor: number) =>
    Math.max(timelineDate(1, 0, 1), Math.min(timelineDate(9999, 11, 31), anchor));

export const shiftTimelineAnchor = (anchor: number, zoom: TTimelineZoom, direction: -1 | 1) => {
    const days = (count: number) => addCalendarDays(anchor, direction * count);
    let next = anchor;
    switch (zoom) {
        case "hours":
            next = days(1);
            break;
        case "day":
            next = days(7);
            break;
        case "week":
            next = days(7);
            break;
        case "biweek":
            next = days(14);
            break;
        case "month": {
            const date = new Date(anchor);
            next = timelineDate(date.getFullYear(), date.getMonth() + direction, 1);
            break;
        }
        case "quarter": {
            const date = new Date(anchor);
            next = timelineDate(date.getFullYear(), Math.floor(date.getMonth() / 3) * 3 + direction * 3, 1);
            break;
        }
        case "year": {
            const date = new Date(anchor);
            next = timelineDate(clampYear(date.getFullYear() + direction), 0, 1);
            break;
        }
        case "fiveYears": {
            const date = new Date(anchor);
            next = timelineDate(clampYear(date.getFullYear() + direction * 5), 0, 1);
            break;
        }
    }
    return clampTimelineAnchor(next);
};

export const getTimelineTotalDays = (range: {start: number; end: number}) =>
    Math.max(1, calendarDayDistance(range.start, range.end));

export interface ITimelineLayout {
    width: number;
    slotCount: number;
    totalDays: number;
    major: ITimelineHeaderBlock[];
    minor: ITimelineHeaderBlock[];
}

export interface ITimelineHeaderBlock {
    left: number;
    width: number;
    label: string;
    title?: string;
    className?: string;
}

const percent = (value: number, range: {start: number; end: number}) => {
    const total = range.end - range.start;
    if (total <= 0) {
        return 0;
    }
    return Math.max(0, Math.min(100, ((value - range.start) / total) * 100));
};

const roundPercent = (value: number) => Math.round(value * 10000) / 10000;

const block = (range: {start: number; end: number}, start: number, end: number,
               label: string, title?: string, className?: string): ITimelineHeaderBlock => {
    const left = percent(start, range);
    const right = percent(Math.min(end, range.end), range);
    return {left: roundPercent(left), width: roundPercent(Math.max(0, right - left)), label, title, className};
};

const getDayBlocks = (range: {start: number; end: number}, todayStart?: number) => {
    const days: ITimelineHeaderBlock[] = [];
    let day = calendarDay(range.start);
    while (day < range.end) {
        const next = addCalendarDays(day, 1);
        const date = new Date(day);
        const className = todayStart === day ? "av__timeline-day--today" : undefined;
        days.push(block(range, day, next, String(date.getDate()), date.toLocaleDateString(window.siyuan.config.lang), className));
        day = next;
    }
    return days;
};

const getMonthBlocks = (range: {start: number; end: number}, short: boolean) => {
    const blocks: ITimelineHeaderBlock[] = [];
    const locale = window.siyuan.config.lang;
    let day = calendarDay(range.start);
    while (day < range.end) {
        const date = new Date(day);
        const year = date.getFullYear();
        const month = date.getMonth();
        const next = timelineDate(year, month + 1, 1);
        const title = date.toLocaleDateString(locale, {month: "long", year: "numeric"});
        blocks.push(block(range, day, next,
            date.toLocaleDateString(locale, short ? {month: "short"} : {month: "long"}),
            title));
        day = next < day ? addCalendarDays(day, 1) : next;
    }
    return blocks;
};

const getYearBlocks = (range: {start: number; end: number}) => {
    const blocks: ITimelineHeaderBlock[] = [];
    let day = calendarDay(range.start);
    while (day < range.end) {
        const year = new Date(day).getFullYear();
        const next = timelineDate(year + 1, 0, 1);
        blocks.push(block(range, day, next, String(year), String(year)));
        day = next;
    }
    return blocks;
};

const getHourBlocks = (range: {start: number; end: number}) => {
    const blocks: ITimelineHeaderBlock[] = [];
    const total = 24;
    const width = 100 / total;
    for (let hour = 0; hour < total; hour++) {
        blocks.push({
            left: roundPercent(hour * width),
            width: roundPercent(width),
            label: `${String(hour).padStart(2, "0")}:00`,
            title: new Date(range.start + hour * 3600000).toLocaleTimeString(window.siyuan.config.lang, {hour: "2-digit", minute: "2-digit"}),
        });
    }
    return blocks;
};

const getQuarterBlocks = (range: {start: number; end: number}) => {
    const blocks: ITimelineHeaderBlock[] = [];
    let day = calendarDay(range.start);
    while (day < range.end) {
        const date = new Date(day);
        const year = date.getFullYear();
        const quarter = Math.floor(date.getMonth() / 3);
        const endMonth = quarter * 3 + 3;
        const endDate = new Date(0);
        endDate.setFullYear(year, endMonth, 1);
        endDate.setHours(0, 0, 0, 0);
        const next = endDate.getTime();
        blocks.push(block(range, day, next, `Q${quarter + 1}`, `${year} Q${quarter + 1}`));
        day = next;
    }
    return blocks;
};

const getMonthCount = (range: {start: number; end: number}) => {
    const start = new Date(range.start);
    const end = new Date(range.end);
    const count = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth() + (end.getDate() > 1 ? 1 : 0);
    return Math.max(1, count);
};

export const getTimelineLayout = (range: IAVTimelineRange, zoom: TTimelineZoom): ITimelineLayout => {
    const totalDays = getTimelineTotalDays(range);
    const totalMonths = getMonthCount(range);
    const todayStart = calendarDay(Date.now());
    let width = 1000;
    let slotCount = totalDays;
    let major: ITimelineHeaderBlock[] = [];
    let minor: ITimelineHeaderBlock[] = [];
    switch (zoom) {
        case "hours":
            width = 24 * 72;
            slotCount = 24;
            major = [{left: 0, width: 100, label: new Date(range.start).toLocaleDateString(window.siyuan.config.lang,
                {weekday: "long", month: "short", day: "numeric"})}];
            minor = getHourBlocks(range);
            break;
        case "day":
            width = totalDays * 90;
            major = getMonthBlocks(range, false);
            minor = getDayBlocks(range, todayStart);
            break;
        case "week":
            width = totalDays * 32;
            major = getMonthBlocks(range, false);
            minor = getDayBlocks(range, todayStart);
            break;
        case "biweek":
            width = totalDays * 18;
            major = getMonthBlocks(range, false);
            minor = getDayBlocks(range, todayStart);
            break;
        case "month":
            width = totalDays * 40;
            major = getMonthBlocks(range, false);
            minor = getDayBlocks(range, todayStart);
            break;
        case "quarter":
            width = totalDays * 12;
            slotCount = totalDays;
            major = getYearBlocks(range);
            minor = getMonthBlocks(range, true);
            break;
        case "year":
            width = totalMonths * 80;
            slotCount = 1;
            major = getYearBlocks(range);
            minor = getMonthBlocks(range, true);
            break;
        case "fiveYears": {
            const quarters = Math.max(1, Math.round(totalMonths / 3));
            width = quarters * 60;
            slotCount = 1;
            major = getYearBlocks(range);
            minor = getQuarterBlocks(range);
            break;
        }
    }
    return {width, slotCount: Math.max(1, slotCount), totalDays, major, minor};
};

export const getTimelineToday = (range: IAVTimelineRange) => {
    const now = Date.now();
    const today = calendarDay(now);
    if (today < range.start || today >= range.end) {
        return;
    }
    // 今日标记位于当前日期列的当前时刻位置，顶部日期圆点仍按自然日居中。
    return percent(now, range);
};

export const getTimelineWeekends = (range: IAVTimelineRange, zoom: TTimelineZoom) => {
    if (zoom !== "day" && zoom !== "week" && zoom !== "month" && zoom !== "biweek") {
        return [];
    }
    const columns: Array<{left: number; width: number}> = [];
    let day = calendarDay(range.start);
    while (day < range.end) {
        const weekday = new Date(day).getDay();
        if (weekday === 0 || weekday === 6) {
            const left = percent(day, range);
            const width = percent(addCalendarDays(day, 1), range) - left;
            const previous = columns[columns.length - 1];
            if (previous && Math.abs(previous.left + previous.width - left) < 0.0001) {
                previous.width += width;
            } else {
                columns.push({left: roundPercent(left), width: roundPercent(width)});
            }
        }
        day = addCalendarDays(day, 1);
    }
    return columns;
};

export const getTimelineDayAtX = (rect: {left: number; width: number}, range: {start: number; end: number},
                                    totalDays: number, clientX: number) => {
    if (rect.width <= 0) {
        return;
    }
    const ratio = Math.max(0, Math.min(0.999999, (clientX - rect.left) / rect.width));
    const offset = Math.floor(ratio * totalDays);
    return addCalendarDays(calendarDay(range.start), offset);
};

export const formatTimelineStickyLabel = (timestamp: number, zoom: TTimelineZoom) => {
    const locale = window.siyuan.config.lang;
    const date = new Date(timestamp);
    if (zoom === "quarter") {
        return `${date.getFullYear()} Q${Math.floor(date.getMonth() / 3) + 1}`;
    }
    if (zoom === "year" || zoom === "fiveYears") {
        return String(date.getFullYear());
    }
    return date.toLocaleDateString(locale, {month: "long", year: "numeric"});
};

export const formatTimelineLabel = (anchor: number, zoom: TTimelineZoom, range: IAVTimelineRange) => {
    const locale = window.siyuan.config.lang;
    const anchorDate = new Date(anchor);
    switch (zoom) {
        case "hours":
        case "day":
            return `${new Date(range.start).toLocaleDateString(locale)} - ${new Date(addCalendarDays(range.end, -1)).toLocaleDateString(locale)}`;
        case "week":
        case "biweek":
        case "month":
            return anchorDate.toLocaleDateString(locale, {year: "numeric", month: "long"});
        case "quarter":
            return `${anchorDate.getFullYear()} Q${Math.floor(anchorDate.getMonth() / 3) + 1}`;
        case "year":
            return String(anchorDate.getFullYear());
        case "fiveYears": {
            const year = anchorDate.getFullYear();
            return `${Math.max(1, year - 4)} - ${Math.min(9999, year + 5)}`;
        }
    }
};
