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
    <div class="sy__graph"><div class="block__icons">${header}</div></div>
    <div class="sy__preRef"><div class="${frontend === "mobile" ? "toolbar" : "block__icons"}">${header}</div>
        <div class="b3-list"><div class="b3-list-item">Entry<span class="counter">8</span></div></div>
    </div>
</div></div>
<div class="pre-ref"><span class="pre-ref__count">Sources<span class="counter">8</span></span></div>
<div class="sy__backlink"><div class="backlinkList"><div class="b3-list"><div class="backlinkList__item">
    <div class="b3-list-item">Document<span class="counter">8</span></div>
</div></div></div></div>
${["sy__tag", "sy__file", "sy__outline", "search__list", "history"].map(panel => `<div class="${panel}"><div class="b3-list-item">
    <span class="b3-list-item__text">Result</span><span class="popover__block counter">8</span>
</div></div>`).join("")}
<div class="fn__flex config-bazaar__filter-row">Results<div class="counter counter--bg fn__flex-center">8</div></div>
<div class="av__calendar-undated-head"><span class="b3-menu__label">Undated</span><span class="counter counter--compact">8</span></div>
<div class="b3-list-item">Statistics<span class="counter counter--right">8</span></div>
${[12, 14, 16, 20].map(size => `<div class="fn__flex" style="font-size:${size}px"><span>Label</span><span class="counter">8</span></div>`).join("")}`;
            for (const theme of [light, dark]) {
                style.textContent = theme + css;
                const counters = Array.from(document.querySelectorAll<HTMLElement>(".counter"));
                const reference = getComputedStyle(counters[0]);
                const sizes = new Set<number>();
                for (const counter of counters) {
                    counter.textContent = "8";
                    const single = counter.getBoundingClientRect();
                    const s = getComputedStyle(counter);
                    const labelSize = parseFloat(getComputedStyle(counter.parentElement).fontSize);
                    const digitSize = parseFloat(s.fontSize);
                    sizes.add(digitSize);
                    const width = counter.classList.contains("counter--right") ? 32 : single.height;
                    if (single.width !== width || Math.abs(single.height - parseFloat(s.lineHeight)) > 0.1 ||
                        digitSize >= labelSize || single.height > labelSize * 1.3 || s.borderRadius !== "3px" ||
                        s.backgroundColor !== reference.backgroundColor || s.color !== reference.color) {
                        throw new Error(counter.parentElement.outerHTML + " " + JSON.stringify({single, labelSize, digitSize}));
                    }
                    if (counter.previousElementSibling && counter.parentElement.classList.contains("fn__flex")) {
                        const label = counter.previousElementSibling.getBoundingClientRect();
                        if (Math.abs(single.top + single.height / 2 - label.top - label.height / 2) > 0.1) {
                            throw new Error("Off-center count " + counter.parentElement.outerHTML);
                        }
                    }
                    counter.textContent = "1234567";
                    const multiple = counter.getBoundingClientRect();
                    if (multiple.width <= single.width || multiple.height !== single.height || counter.scrollWidth > counter.clientWidth) {
                        throw new Error("Clipped count " + counter.parentElement.outerHTML);
                    }
                }
                if (sizes.size < 3 || Math.min(...sizes) !== 10 || Math.max(...sizes) !== 12) {
                    throw new Error("Unexpected counter sizes " + [...sizes]);
                }
            }
            return "Counters passed";
        }, {frontend, light: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
            dark: readFileSync("appearance/themes/midnight/theme.css", "utf8")}, css, {show: false});
        assert.match(result, /Counters passed/);
    });
}
