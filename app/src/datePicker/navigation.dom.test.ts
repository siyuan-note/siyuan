import * as assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {compile} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

const browserCases = async (sources: Record<string, string>, css: string) => {
    const equal = (actual: unknown, expected: unknown, message: string) => {
        if (actual !== expected) { throw new Error(`${message}: ${actual} !== ${expected}`); }
    };
    const ok = (value: unknown, message: string) => { if (!value) { throw new Error(message); } };
    const style = document.createElement("style"); style.textContent = css; document.head.append(style);
    new Function(sources.icons)();
    const mobile = sources.frontend === "browser-mobile";
    document.documentElement.dataset.frontend = sources.frontend;
    if (mobile) { const sidebar = document.createElement("div"); sidebar.id = "sidebar"; document.body.append(sidebar); }
    const modules: Record<string, any> = {};
    for (const name of ["model", "yearInput", "field"]) {
        const exports = modules[name] = {};
        new Function("exports", "require", sources[name])(exports, (path: string) => modules[path.split("/").at(-1)]);
    }
    const host = document.createElement("div"); host.style.width = mobile ? "288px" : "345px"; document.body.append(host);
    const languages = {date: "Date", datePickerTime: "Time", month: "Month", year: "Year", previous: "Previous", next: "Next",
        calendarToday: "Today", clear: "Clear", invalid: "Invalid"};
    const create = (options: Record<string, string> = {}) => modules.field.createDateField(host, {
        type: "date", value: "2024-02-28", locale: "en-US", languages, ...options,
    });
    const navigation = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".date-picker__navigation .block__icon"));
    const checkToolbar = () => {
        const toolbar = host.querySelector<HTMLElement>(".date-picker__navigation");
        const heading = toolbar.querySelector<HTMLElement>(".date-picker__month-heading");
        const [previous, next] = navigation();
        const today = toolbar.querySelector<HTMLButtonElement>(".date-picker__today");
        equal(heading.nextElementSibling, previous, "Previous follows the month and year in focus order");
        equal(previous.nextElementSibling, next, "Month arrows are adjacent");
        equal(next.nextElementSibling, today, "Today follows the month arrows");
        const rtl = getComputedStyle(toolbar).direction === "rtl";
        const gap = (a: HTMLElement, b: HTMLElement) => rtl ?
            a.getBoundingClientRect().left - b.getBoundingClientRect().right :
            b.getBoundingClientRect().left - a.getBoundingClientRect().right;
        const spacing = parseFloat(getComputedStyle(toolbar).columnGap);
        ok(Math.abs(gap(heading, previous) - spacing) < 1 && Math.abs(gap(previous, next) - spacing) < 1,
            "Both arrows stay next to the month heading");
        const edge = rtl ? "left" : "right";
        ok(gap(next, today) >= 0 && Math.abs(today.getBoundingClientRect()[edge] - toolbar.getBoundingClientRect()[edge]) < 1,
            "Today sits at the trailing edge without overlapping the arrows");
        ok(toolbar.scrollWidth <= toolbar.clientWidth + 1, "Navigation fits the available width");
    };
    const month = () => host.querySelector<HTMLButtonElement>('[data-month][aria-pressed="true"]').dataset.month;
    const monthButton = (value: number) => host.querySelector<HTMLButtonElement>(`[data-month="${value}"]`);
    const openMonths = () => host.querySelector<HTMLButtonElement>(".date-picker__month-toggle").click();
    const checkRepeatedNavigation = () => {
        const [previous, next] = navigation();
        for (const [button, step] of [[next, 1], [previous, -1]] as const) {
            const {x, y, width, height} = button.getBoundingClientRect();
            for (let i = 0; i < 12; i++) {
                const target = document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button");
                equal(target, button, "The same arrow remains under the pointer in month " + month());
                const before = Number(month());
                button.click();
                equal(Number(month()), (before - 1 + step + 12) % 12 + 1, "Each click moves one month");
                const rect = button.getBoundingClientRect();
                ok(Math.abs(rect.x - x) < 1 && Math.abs(rect.y - y) < 1, "Month arrows stay in place after month " + before);
            }
        }
    };
    const visible = (button: HTMLButtonElement) => {
        const label = button.getAttribute("aria-label");
        const computed = getComputedStyle(button);
        equal(computed.opacity, button.disabled ? "0.38" : "1", label + " uses shared visible/disabled opacity");
        equal(computed.visibility, "visible", label + " visibility");
        ok(button.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}), label + " is painted without hover");
        const use = button.querySelector("use");
        const symbol = document.querySelector(use.getAttribute("href") || use.getAttribute("xlink:href"));
        ok(symbol?.querySelector("path"), label + " resolves a real icon path");
        const glyph = use.getBBox();
        ok(glyph.width > 0 && glyph.height > 0, label + " renders nonempty icon geometry");
        const rect = button.getBoundingClientRect();
        ok(rect.width > 0 && rect.height > 0, label + " has a hit target");
        for (let element: HTMLElement = button; element; element = element.parentElement) {
            ok(Number(getComputedStyle(element).opacity) > 0, label + " has no transparent ancestor");
        }
    };
    const field = create();
    checkToolbar();
    const caption = host.querySelector<HTMLElement>(".date-picker__heading");
    equal(caption.getAttribute("aria-live"), "polite", "Month changes remain announced");
    equal(getComputedStyle(caption).clipPath, "inset(50%)", "Duplicate month caption is visually clipped");
    ok(getComputedStyle(caption).display !== "none", "Caption is not removed from layout");
    equal(getComputedStyle(caption).visibility, "visible", "Caption is not visibility-hidden");
    equal(caption.getAttribute("aria-hidden"), null, "Caption is not hidden from assistive technology");
    equal(caption.textContent, "February 2024", "Calendar caption identifies the current month");
    const [previous, next] = navigation();
    for (const button of [previous, next]) {
        ok(!button.matches(":hover"), "Initial arrow visibility must not depend on hover");
        visible(button);
        button.focus();
        equal(document.activeElement, button, "Navigation accepts keyboard focus");
        visible(button);
    }
    previous.click(); equal(month(), "1", "Previous navigates to January");
    equal(caption.textContent, "January 2024", "Month navigation updates the live caption");
    next.click(); equal(month(), "2", "Next navigates to February");
    checkRepeatedNavigation();
    equal(field.commit(), "2024-02-28", "Month navigation does not select a date");
    ok(host.scrollWidth <= host.clientWidth + 1, "Navigation fits the narrow host");
    field.destroy(); host.replaceChildren();

    const compact = modules.field.createDateField(host, {type: "date", value: "2024-09-01", locale: "fr-FR",
        languages: {...languages, calendarToday: "Aujourd’hui"}});
    compact.element.classList.add("date-picker--inline");
    checkToolbar();
    checkRepeatedNavigation();
    openMonths();
    checkToolbar();
    checkRepeatedNavigation();
    compact.destroy(); host.replaceChildren();

    for (const [value, expected] of [["2024-01-31", "2024-02-29"], ["2025-01-31", "2025-02-28"], ["2025-01-04", "2025-02-04"]]) {
        const picker = create({value});
        openMonths();
        const choices = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-month]"));
        const year = host.querySelector<HTMLInputElement>(".date-picker__year").getBoundingClientRect();
        const title = host.querySelector<HTMLButtonElement>(".date-picker__month-toggle").getBoundingClientRect();
        equal(choices.length, 12, "Opening the month control displays all twelve months");
        ok(year.height > 0 && year.bottom > title.top && year.top < title.bottom, "The year input shares the month title row");
        ok(choices[0].getBoundingClientRect().top >= Math.max(year.bottom, title.bottom), "Month choices start below the heading");
        ok(choices.every(button => button.getBoundingClientRect().height >= (mobile ? 44 : 1)), "All month choices have a visible hit target");
        ok(host.scrollWidth <= host.clientWidth + 1, "The month grid fits the host");
        equal(document.activeElement, monthButton(1), "The current month receives focus directly");
        monthButton(1).dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true}));
        equal(document.activeElement, monthButton(2), "Arrow keys navigate month choices");
        equal(month(), "1", "Moving focus does not change the displayed month");
        monthButton(2).click();
        equal(month(), "2", "A single month click opens the target calendar");
        equal((document.activeElement as HTMLButtonElement).dataset.date, expected, "The matching day or last day receives focus");
        equal(picker.commit(), value, "Picking a month preserves the original date draft");
        (document.activeElement as HTMLButtonElement).click();
        equal(picker.commit(), expected, "Picking the focused day updates the date draft");
        picker.destroy();
    }
    const empty = create({value: ""});
    openMonths();
    const today = modules.model.localToday();
    const targetMonth = today.month === 2 ? 3 : 2;
    monthButton(targetMonth).click();
    const expectedDay = Math.min(today.day, modules.model.daysInMonth(today.year, targetMonth));
    equal((document.activeElement as HTMLButtonElement).dataset.date,
        modules.model.formatDate({year: today.year, month: targetMonth, day: expectedDay}), "An empty date uses today's day as the focus reference");
    equal(empty.commit(), "", "Month browsing keeps an empty draft empty");
    empty.destroy();

    for (const [value, disabledIndex] of [["0001-01-01", 0], ["275760-09-13", 1]] as const) {
        const boundary = create({value});
        const buttons = navigation();
        ok(buttons[disabledIndex].disabled, "Calendar endpoint disables the outgoing arrow");
        const deadline = performance.now() + 3000;
        while (buttons.some(button => getComputedStyle(button).opacity !== (button.disabled ? "0.38" : "1"))) {
            ok(performance.now() < deadline, "Navigation opacity reaches its enabled or disabled state");
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        buttons.forEach(visible);
        const current = month();
        buttons[disabledIndex].click();
        equal(month(), current, "Disabled navigation cannot leave the supported range");
        boundary.destroy(); host.replaceChildren();
    }
    const constrained = create({min: "2024-02-01", max: "2024-02-29"});
    navigation().forEach(visible);
    navigation()[0].click();
    ok(Array.from(host.querySelectorAll<HTMLButtonElement>("[data-date]")).every(button =>
        button.dataset.date >= "2024-02-01" || button.getAttribute("aria-disabled") === "true"), "Min constraint survives navigation");
    navigation()[1].click(); navigation()[1].click();
    ok(Array.from(host.querySelectorAll<HTMLButtonElement>("[data-date]")).every(button =>
        button.dataset.date <= "2024-02-29" || button.getAttribute("aria-disabled") === "true"), "Max constraint survives navigation");
    equal(constrained.commit(), "2024-02-28", "Constraints and draft survive browsing");
    constrained.destroy();
    host.replaceChildren(); host.dir = "rtl";
    const rtl = create({locale: "ar-EG"});
    checkToolbar();
    checkRepeatedNavigation();
    const [rtlPrevious, rtlNext] = navigation();
    equal(rtlPrevious.querySelector("use").getAttribute("xlink:href"), "#iconRight", "RTL previous points toward earlier months");
    equal(rtlNext.querySelector("use").getAttribute("xlink:href"), "#iconLeft", "RTL next points toward later months");
    navigation().forEach(visible);
    rtl.destroy();
    return "Date picker navigation rendering passed";
};

for (const frontend of ["browser-desktop", "browser-mobile"]) {
    for (const scheme of ["daylight", "midnight"]) {
        test(`date picker navigation is visible with production icons and ${frontend} ${scheme} styles`, {
            timeout: 45000, skip: !canRunBrowser,
        }, async () => {
            const sources = {...browserSources({model: join(__dirname, "model.ts"), yearInput: join(__dirname, "yearInput.ts"), field: join(__dirname, "field.ts")}),
                frontend, icons: readFileSync(join(__dirname, "../../appearance/icons/litheness/icon.js"), "utf8")};
            const css = compile(join(__dirname, `../assets/scss/${frontend === "browser-mobile" ? "mobile" : "base"}.scss`),
                {logger: {warn() {}}}).css;
            const theme = readFileSync(join(__dirname, `../../appearance/themes/${scheme}/theme.css`), "utf8");
            assert.match(await runBrowserCase(browserCases, sources, theme + css, {width: frontend === "browser-mobile" ? 320 : 900}),
                /Date picker navigation rendering passed/);
        });
    }
}
