import * as assert from "node:assert/strict";
import test from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {genSearchTip} from "./tip";

test("search hints omit unbound shortcuts and keep custom keys as text", () => {
    assert.equal(genSearchTip("", "New"), "");
    assert.equal(genSearchTip("Ctrl+<", "Find & open"), "<span><kbd>Ctrl+&lt;</kbd> Find &amp; open</span>");
});

test("search hints wrap with their actions and fit narrow panels", {skip: !canRunBrowser}, async () => {
    const css = compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const output = await runBrowserCase(async ({tips, longTip}, css) => {
        document.head.innerHTML = "<style>" + css + "</style>";
        const footer = document.createElement("div");
        footer.className = "search__tip";
        footer.innerHTML = tips;
        document.body.append(footer);
        for (const width of [800, 300, 220]) {
            footer.style.width = width + "px";
            if (footer.scrollWidth > footer.clientWidth) throw Error("Search tips overflow at " + width);
            for (const key of footer.querySelectorAll("kbd")) {
                const action = document.createRange();
                action.selectNodeContents(key.nextSibling);
                const rect = key.getBoundingClientRect();
                const text = action.getBoundingClientRect();
                if (text.top >= rect.bottom || text.bottom <= rect.top || text.left <= rect.right) {
                    throw Error("Detached shortcut at " + width + ": " + key.textContent);
                }
            }
        }
        footer.innerHTML = longTip;
        if (footer.scrollWidth > footer.clientWidth) throw Error("Long shortcuts or translations must wrap");
        return "Search hints passed";
    }, {
        tips: genSearchTip("↑/↓/PageUp/PageDown", "Navigate") + genSearchTip("Ctrl+N", "New") +
            genSearchTip("Enter", "Open") + genSearchTip("Click", "Next match") + genSearchTip("Esc", "Dismiss"),
        longTip: genSearchTip("Ctrl+Shift+Alt+PageDown", "Open this match in the right pane"),
    }, css, {show: false});
    assert.match(output, /Search hints passed/);
});
