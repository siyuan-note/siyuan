import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile} from "sass";
import {canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

for (const frontend of ["desktop", "mobile"]) {
    test(`${frontend} counters keep a square single digit and grow for longer values`, {timeout: 60000, skip: !canRunBrowser}, async () => {
        const css = compile(`src/assets/scss/${frontend === "mobile" ? "mobile" : "base"}.scss`, {logger: {warn() {}}}).css;
        const result = await runBrowserCase(async ({frontend, light, dark}, css) => {
            document.documentElement.dataset.frontend = frontend;
            const style = document.createElement("style");
            document.head.appendChild(style);
            const header = '<div class="block__logo block__logo--counter fn__flex-1">Title<span class="counter">8</span></div>';
            document.body.innerHTML = `<div id="sidebarRight" style="width:320px;font-size:20px">
<div class="b3-list--mobile">
    <div class="sy__backlink"><div class="block__icons">${header}</div></div>
    <div class="sy__preRef"><div class="${frontend === "mobile" ? "toolbar" : "block__icons"}">${header}</div>
        <div class="b3-list"><div class="b3-list-item">Entry<span class="counter">8</span></div></div>
    </div>
</div></div>
<div class="pre-ref"><span class="pre-ref__count">Sources<span class="counter">8</span></span></div>
<div class="b3-list-item">Results<span class="counter counter--bg">8</span><span class="counter counter--compact">8</span></div>`;
            for (const theme of [light, dark]) {
                style.textContent = theme + css;
                const counters = Array.from(document.querySelectorAll<HTMLElement>(".counter"));
                const reference = getComputedStyle(counters[0]);
                for (const counter of counters) {
                    counter.textContent = "8";
                    const single = counter.getBoundingClientRect();
                    const s = getComputedStyle(counter);
                    if (single.width !== 20 || single.height !== 20 || s.borderRadius !== "3px" ||
                        s.fontSize !== "12px" || s.backgroundColor !== reference.backgroundColor || s.color !== reference.color) {
                        throw new Error(counter.parentElement.outerHTML + " " + JSON.stringify(single));
                    }
                    counter.textContent = "12345";
                    const multiple = counter.getBoundingClientRect();
                    if (multiple.width <= single.width || multiple.height !== single.height || counter.scrollWidth > counter.clientWidth) {
                        throw new Error("Clipped count " + counter.parentElement.outerHTML);
                    }
                }
            }
            return "Counters passed";
        }, {frontend, light: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
            dark: readFileSync("appearance/themes/midnight/theme.css", "utf8")}, css, {show: false});
        assert.match(result, /Counters passed/);
    });
}
