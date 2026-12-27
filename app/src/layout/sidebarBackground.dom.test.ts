import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

for (const entry of ["base", "mobile"]) {
    test(entry + " sidebars follow the theme palette and respect explicit overrides", {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
        const result = await runBrowserCase(async (sources, css) => {
            const theme = document.createElement("style");
            const custom = document.createElement("style");
            const layout = document.createElement("style");
            layout.textContent = css;
            document.head.append(theme, custom, layout);
            document.body.innerHTML = sources.entry === "mobile" ?
                '<div id="sidebar"><div class="toolbar--dark"></div></div><div id="sidebarRight"></div>' :
                '<div class="config__panel"><div class="config__side"></div></div>' +
                '<div class="layout__dockl"></div><div class="layout__dockr"></div><div class="layout__dockb"></div>';
            const panels = document.querySelectorAll("body div:not(.config__panel)");
            // 将 color(srgb ...) 和 rgb(...) 统一为像素值比较。
            const context = document.createElement("canvas").getContext("2d");
            const check = (expected: number[]) => {
                for (const panel of panels) {
                    context.fillStyle = getComputedStyle(panel).backgroundColor;
                    context.clearRect(0, 0, 1, 1);
                    context.fillRect(0, 0, 1, 1);
                    const actual = context.getImageData(0, 0, 1, 1).data;
                    if (actual.some((value, i) => value !== expected[i])) {
                        throw Error(panel.outerHTML + ": expected " + expected + ", got " + actual);
                    }
                }
            };
            for (const name of ["daylight", "midnight"]) {
                theme.textContent = sources[name];
                custom.textContent = ":root { --b3-theme-background: #f0fae6; --b3-theme-on-background: #28321e; }";
                check([234, 244, 224, 255]);
                custom.textContent = ":root { --b3-theme-background: #142832; --b3-theme-on-background: #dcf0fa; }";
                check([26, 46, 56, 255]);
                custom.textContent = ":root { --b3-sidebar-background: #234567; }";
                check([35, 69, 103, 255]);
            }
            return "Sidebar colors passed";
        }, {
            entry,
            daylight: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
            midnight: readFileSync("appearance/themes/midnight/theme.css", "utf8"),
        }, css, {show: false});
        assert.match(result, /Sidebar colors passed/);
    });
}
