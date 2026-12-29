import * as assert from "node:assert/strict";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("editor scroll updates visible databases and releases offscreen fixed bars without skipping virtual rows", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({scroll: "src/protyle/scroll/event.ts", row: "src/protyle/render/av/row.ts"});
    for (const entry of ["base", "mobile"]) {
        sources[entry] = compile(`src/assets/scss/${entry}.scss`, {logger: Logger.silent}).css;
    }
    const result = await runBrowserCase(async sources => {
        const check = (ok: boolean, reason: string) => { if (!ok) throw Error(reason); };
        const row = {} as typeof import("../render/av/row");
        let scrollOnly: boolean;
        new Function("exports", "require", sources.row)(row, () => ({
            hasTopClosestByAttribute: () => false,
            updateFrozenColumns: (_block: HTMLElement, reuseWidth: boolean) => { scrollOnly = reuseWidth; },
        }));
        const style = document.createElement("style");
        document.head.append(style);
        for (const entry of ["base", "mobile"]) {
            style.textContent = sources[entry] + ".fixture {width:500px;height:320px;overflow:auto}" +
                ".fixture .protyle-wysiwyg{padding:0}.fixture .av__views{height:32.5px}" +
                ".fixture .av__row--header{height:34.75px}";
            document.body.innerHTML = '<div class="protyle-content fixture"><div class="protyle-wysiwyg"></div></div>';
            const outer = document.body.firstElementChild as HTMLElement;
            const root = outer.firstElementChild as HTMLElement;
            const toolbar = document.createElement("div");
            toolbar.className = "fn__none";
            const sticky: string[] = [];
            const trimmed: string[] = [];
            const frames: Array<() => void> = [];
            let onIdle: () => void;
            const clock = {siyuan: {}, setTimeout: (callback: () => void) => { onIdle = callback; return 1; }};
            const scroll = {} as {scrollEvent: (editor: unknown, element: HTMLElement) => void};
            const dependencies = {
                Constants: {TIMEOUT_LOAD: 300}, isMobile: () => entry === "mobile",
                hideElements: () => {}, scheduleAVHorizontalScrollbar: () => {},
                stickyRow: (block: HTMLElement, viewport: HTMLElement, status: "all", reuseWidth: boolean) => {
                    sticky.push(block.id);
                    row.stickyRow(block, viewport, status, reuseWidth);
                },
                trimAVRowsSync: (block: HTMLElement) => trimmed.push(block.id),
            };
            new Function("exports", "require", "window", "requestAnimationFrame", "clearTimeout", sources.scroll)(
                scroll, () => dependencies, clock, (callback: () => void) => frames.push(callback), () => {});
            scroll.scrollEvent({element: outer, contentElement: outer, wysiwyg: {element: root},
                toolbar: {element: toolbar}, block: {}}, outer);
            const table = (id: string) => `<div class="av" id="${id}" data-render="true" data-av-type="table">
                <div class="av__container"><div class="av__header"><div class="av__views">View</div></div>
                <div class="av__scroll"><div class="av__body" style="width:900px">
                <div class="av__row av__row--header">Header</div><div style="height:800px"></div>
                <div class="av__row--footer"><div class="av__calc--ashow">Total</div></div></div></div></div></div>`;
            root.innerHTML = table("a") + table("b") + '<div class="av" data-render="false"></div><div style="height:600px"></div>';
            const move = (top: number, expected: string) => {
                sticky.length = trimmed.length = 0;
                outer.scrollTop = top;
                outer.dispatchEvent(new Event("scroll"));
                outer.dispatchEvent(new Event("scroll"));
                check(frames.length === 1, "one frame per editor");
                frames.shift()();
                check(sticky.join() === expected, `${entry} at ${top}: sticky ${sticky}`);
                check(trimmed.join() === "a,b", `${entry} at ${top}: trim ${trimmed}`);
            };
            const first = root.children[0];
            const views = first.querySelector(".av__views");
            const header = first.querySelector(".av__row--header");
            const body = first.querySelector(".av__body");
            const checkHeader = () => {
                check(header.getBoundingClientRect().top === views.getBoundingClientRect().bottom,
                    entry + " no gap between the toolbar and column headers");
                check(first.querySelector(".av__views-placeholder").getBoundingClientRect().height === views.getBoundingClientRect().height,
                    entry + " preserve the fractional toolbar height");
                check(first.querySelector(".av__row--header-placeholder").getBoundingClientRect().height === header.getBoundingClientRect().height,
                    entry + " preserve the fractional header height");
            };
            move(100, "a");
            checkHeader();
            check(scrollOnly === false, "remeasure frozen columns on the first scroll frame");
            move(150, "a");
            checkHeader();
            check(scrollOnly, "reuse frozen column measurements while scrolling");
            check(getComputedStyle(outer).willChange === "scroll-position", "scroll hint during active scroll");
            const fixed = ".av__views--fixed, .av__row--header--fixed, .av__row--footer--fixed";
            check(root.children[0].querySelectorAll(fixed).length === 3, "first toolbar, header and totals are fixed");
            const nearEnd = outer.scrollTop + body.getBoundingClientRect().bottom - views.getBoundingClientRect().bottom - 12;
            move(nearEnd, "a,b");
            check(header.getBoundingClientRect().bottom === body.getBoundingClientRect().bottom,
                entry + " the outgoing header stays aligned with the end of the table");
            move(1050, "a,b");
            check(!root.children[0].querySelector(fixed), "release first table on jump");
            check(root.children[1].querySelectorAll(fixed).length === 3, "fix second table on jump");
            move(1100, "b");
            move(1850, "b");
            check(!root.querySelector(fixed), "no fixed bars beyond the tables");
            onIdle();
            check(getComputedStyle(outer).willChange !== "scroll-position", "clear scroll hint when idle");
            move(1900, "");
            check(getComputedStyle(outer).willChange !== "scroll-position", "offscreen tables do not activate scroll hint");
            move(120, "a");
            check(scrollOnly === false, "remeasure frozen columns after idle");
        }
        return "passed";
    }, sources, "", {show: false});
    assert.match(result, /passed/);
});
