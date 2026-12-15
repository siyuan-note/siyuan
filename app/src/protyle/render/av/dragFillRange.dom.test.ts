import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("drag-fill highlights remain visible over row and cell backgrounds", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const css = compile("src/assets/scss/business/_av.scss", {logger: Logger.silent}).css;
    const themes = Object.fromEntries(["daylight", "midnight"].map(theme =>
        [theme, readFileSync(`appearance/themes/${theme}/theme.css`, "utf8")]));
    const result = await runBrowserCase(async (themes, css) => {
        document.body.innerHTML = `<div class="av" data-av-type="table">
            <div class="av__row"><div class="av__cell"></div></div>
            <div class="av__row av__row--conditional" style="--b3-av-item-background:salmon">
                <div class="av__cell"></div>
                <div class="av__cell" style="--b3-av-cell-background:gold"></div>
            </div>
            <div class="av__row"><div class="av__cell" style="background-color:skyblue"></div></div>
        </div>`;
        for (const theme of Object.values(themes)) {
            document.head.innerHTML = `<style>${theme}${css}</style>`;
            for (const cell of document.querySelectorAll(".av__cell")) {
                const background = () => getComputedStyle(cell).background;
                const before = background();
                cell.classList.add("av__cell--active");
                if (background() === before) {
                    throw new Error("Invisible fill preview on " + cell.outerHTML);
                }
                cell.classList.remove("av__cell--active");
                if (background() !== before) {
                    throw new Error("Fill preview changed the original background");
                }
            }
        }
        return "passed";
    }, themes, css, {show: false});
    assert.match(result, /passed/);
});
