import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

for (const [width, theme, fontSize] of [[320, "midnight", 16], [390, "daylight", 24]] as const) {
    test(`mobile database cell values and actions are vertically centered at ${width}px`, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        // 选测需要追踪共享表格样式 "src/assets/scss/business/_av.scss" 和移动端样式 "src/assets/scss/main/_mobile.scss"。
        const css = readFileSync(`appearance/themes/${theme}/theme.css`, "utf8") +
            compile("src/assets/scss/mobile.scss", {logger: Logger.silent}).css;
        const result = await runBrowserCase(async ({font}, stylesheet) => {
            document.head.innerHTML = `<style>${stylesheet}</style>`;
            document.documentElement.dataset.frontend = "browser-mobile";
            document.body.innerHTML = `<div class="protyle-wysiwyg" style="font-size:${font}px">
    <div class="av" data-av-type="table"><div class="av__row" data-id="row">
        <div class="av__colsticky av__colsticky--freeze">
            <div class="av__cell" data-dtype="block" style="width:190px">
                <div class="av__cellcontent">
                    <span class="av__primary-container">
                        <span class="av__cellprimary"><span class="av__celltext av__celltext--rich"><span>Title</span></span></span>
                        <span class="av__row-actions"><button class="av__row-action av__cell-action" type="button"></button>
                            <button class="av__row-action av__cell-action" type="button"></button></span>
                    </span>
                </div>
            </div>
        </div>
        <div class="av__cell" data-dtype="select" style="width:64px"><span class="b3-chip">Tag</span></div>
        <div class="av__cell" data-dtype="text" data-wrap="true" style="width:56px"><span class="av__celltext">one two three</span></div>
    </div></div></div>`;
            const centerY = (selector: string) => {
                const box = document.querySelector(selector).getBoundingClientRect();
                if (!box.height) {
                    throw new Error(selector + " has no height");
                }
                return box.top + box.height / 2;
            };
            for (const wrap of ["false", "true"]) {
                document.querySelector<HTMLElement>('[data-dtype="text"]').dataset.wrap = wrap;
                const cellCenter = centerY('[data-dtype="select"]');
                for (const selector of [".av__cellprimary", ".av__row-actions", ".b3-chip"]) {
                    if (Math.abs(centerY(selector) - cellCenter) > 1.5) {
                        throw new Error(selector + " is off-center with wrap=" + wrap);
                    }
                }
            }
            return "passed";
        }, {font: String(fontSize)}, css, {width, height: 640});
        assert.match(result, /passed/);
    });
}
