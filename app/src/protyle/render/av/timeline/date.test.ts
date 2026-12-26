import * as assert from "node:assert/strict";
import {test} from "node:test";
import {addCalendarDays, calendarDayDistance} from "../calendar/date";
import {getTimelineLayout, getTimelineRange, getTimelineToday, getTimelineWeekends, shiftTimelineAnchor, TIMELINE_ZOOMS} from "./date";

(globalThis as unknown as {window: unknown}).window = {
    siyuan: {config: {lang: "en"}, languages: {
        timelineHours: "Hours", timelineDay: "Day", timelineWeek: "Week", timelineBiWeek: "Bi-week",
        timelineMonth: "Month", timelineQuarter: "Quarter", timelineYear: "Year", timelineFiveYears: "5 years",
    }},
};

const day = (date: string) => new Date(`${date}T00:00:00`).getTime();
const utcDate = (year: number, month: number, dayOfMonth: number) => {
    const date = new Date(0);
    date.setUTCFullYear(year, month, dayOfMonth);
    date.setUTCHours(0, 0, 0, 0);
    return date;
};

test("timeline ranges cover every zoom within the API span and year bounds", () => {
    for (const anchor of [day("2026-12-26"), day("2024-02-29"), day("0001-01-01"), day("9999-12-31")]) {
        for (const zoom of TIMELINE_ZOOMS) {
            const range = getTimelineRange(anchor, zoom);
            assert.ok(range.start < range.end, `${zoom} range is ordered`);
            assert.ok(calendarDayDistance(range.start, range.end) <= 3660, `${zoom} stays within the 10-year API cap`);
            assert.ok(range.timeZone.length > 0);
            assert.ok(range.start >= utcDate(0, 11, 1).getTime());
            assert.ok(range.end <= utcDate(10000, 1, 1).getTime());
        }
    }
});

test("timeline ranges follow the selected zoom and keep the anchor inside", () => {
    const anchor = day("2026-12-26");
    assert.ok(getTimelineRange(anchor, "hours").start <= anchor);
    assert.ok(getTimelineRange(anchor, "hours").end > anchor);
    const month = getTimelineRange(anchor, "month");
    assert.equal(month.start, addCalendarDays(anchor, -121));
    assert.equal(calendarDayDistance(month.start, month.end), 248);
    assert.equal(calendarDayDistance(month.start, anchor), 121);
    const quarter = getTimelineRange(day("2026-11-15"), "quarter");
    assert.equal(quarter.start, day("2026-10-01"));
    assert.equal(quarter.end, day("2027-10-01"));
    const year = getTimelineRange(anchor, "year");
    assert.equal(year.start, day("2025-01-01"));
    assert.equal(year.end, day("2028-01-01"));
    const fiveYears = getTimelineRange(anchor, "fiveYears");
    assert.equal(fiveYears.start, day("2022-01-01"));
    assert.equal(fiveYears.end, day("2032-01-01"));
    assert.equal(shiftTimelineAnchor(anchor, "month", 1), day("2027-01-01"));
    assert.equal(shiftTimelineAnchor(anchor, "quarter", -1), day("2026-07-01"));
    assert.equal(shiftTimelineAnchor(anchor, "fiveYears", 1), day("2031-01-01"));
});

test("timeline layouts keep header blocks positioned and ordered for every zoom", () => {
    const anchor = day("2026-12-26");
    for (const zoom of TIMELINE_ZOOMS) {
        const range = getTimelineRange(anchor, zoom);
        const layout = getTimelineLayout(range, zoom);
        assert.ok(layout.width > 0 && layout.slotCount >= 1, zoom);
        assert.ok(layout.major.length > 0 && layout.minor.length > 0, zoom);
        for (const blocks of [layout.major, layout.minor]) {
            let previousEnd = 0;
            for (const block of blocks) {
                assert.ok(block.left >= -0.0001 && block.left <= 100.0001, `${zoom} ${block.label}`);
                assert.ok(block.width >= 0, `${zoom} ${block.label}`);
                assert.ok(block.left + block.width <= 100.0001, `${zoom} ${block.label}`);
                assert.ok(block.left >= previousEnd - 0.01, `${zoom} ${block.label} ordered`);
                previousEnd = block.left + block.width;
            }
        }
        const today = getTimelineToday(range);
        if (anchor >= range.start && anchor < range.end) {
            assert.ok(today !== undefined && today >= 0 && today < 100, zoom);
        }
        const weekends = getTimelineWeekends(range, zoom);
        if (zoom === "hours" || zoom === "quarter" || zoom === "year" || zoom === "fiveYears") {
            assert.equal(weekends.length, 0, zoom);
        } else {
            assert.ok(weekends.length > 0, zoom);
            assert.ok(weekends.every(column => column.left >= 0 && column.left + column.width <= 100.0001));
        }
    }
});
