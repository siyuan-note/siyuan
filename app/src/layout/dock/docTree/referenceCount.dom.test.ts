import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("mobile tree reference counts retain their badge with a centered touch target and live updates", {
    timeout: 60000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({count: "src/layout/dock/docTree/referenceCount.ts", escape: "src/util/escape.ts"});
    const css = compile("src/assets/scss/mobile.scss", {logger: {warn() {}}}).css;
    const result = await runBrowserCase(async ({count, escape, light, dark}, cssText) => {
        const escapeExports = {};
        new Function("exports", escape)(escapeExports);
        const api = {} as typeof import("./referenceCount");
        new Function("exports", "require", count)(api, () => escapeExports);
        document.documentElement.dataset.frontend = "mobile";
        Object.assign(window, {siyuan: {languages: {backlinks: "Backlinks"}, isPublish: false}});
        const style = document.createElement("style");
        document.head.append(style);
        for (const theme of [light, dark]) {
            style.textContent = theme + cssText;
            document.body.innerHTML = `<div class="b3-list--mobile" style="width:280px"><ul class="b3-list"><li class="b3-list-item file-tree__row" style="--file-tree-depth:0"><span class="b3-list-item__text">A long document title</span>${api.renderMobileDocTreeReferenceCount(8, true)}<span class="b3-list-item__action"><svg></svg></span><span class="b3-list-item__action"><svg></svg></span></li></ul></div>`;
            const row = document.querySelector<HTMLElement>(".file-tree__row");
            const button = row.querySelector<HTMLButtonElement>(".file-tree__backlinks");
            const badge = button.querySelector<HTMLElement>(".counter");
            const action = row.querySelector<HTMLElement>(".b3-list-item__action");
            const hit = button.getBoundingClientRect();
            const badgeRect = badge.getBoundingClientRect();
            const actionRect = action.getBoundingClientRect();
            if (hit.width < 32 || hit.height < 32 || badgeRect.height >= hit.height ||
                Math.abs(hit.top + hit.height / 2 - actionRect.top - actionRect.height / 2) > 1 ||
                Math.abs(badgeRect.top + badgeRect.height / 2 - hit.top - hit.height / 2) > 1 ||
                hit.right > actionRect.left + 0.5 || hit.left < row.firstElementChild.getBoundingClientRect().right - 0.5) {
                throw new Error("Misaligned or overlapping control " + JSON.stringify({hit, badgeRect, actionRect}));
            }
            if (button.type !== "button" || button.getAttribute("aria-label") !== "Backlinks 8") throw new Error("Missing button semantics");
            api.updateMobileDocTreeReferenceCount(row, 12345, true);
            if (row.querySelector(".file-tree__backlinks") !== button || badge.textContent !== "12345" ||
                button.getAttribute("aria-label") !== "Backlinks 12345" || badge.scrollWidth > badge.clientWidth) throw new Error("Live count update replaced or clipped button");
            api.updateMobileDocTreeReferenceCount(row, 0, true);
            if (row.querySelector(".counter")) throw new Error("Zero count remained");
            api.updateMobileDocTreeReferenceCount(row, 2, true);
            if (row.querySelector(".file-tree__backlinks").nextElementSibling !== action) throw new Error("New count is not before action controls");
            api.updateMobileDocTreeReferenceCount(row, 3, false);
            if (row.querySelector("button") || row.querySelector(".counter").textContent !== "3") throw new Error("Unavailable row exposes an action");
        }
        return "Touch target and updates passed";
    }, {...sources, light: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
        dark: readFileSync("appearance/themes/midnight/theme.css", "utf8")}, css, {width: 360, height: 640, show: false});
    assert.match(result, /Touch target and updates passed/);
});
