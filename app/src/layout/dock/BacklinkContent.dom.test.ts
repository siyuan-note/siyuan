import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {compile} from "sass";
import {canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("反链侧栏在最小宽度显示计数和操作按钮", {timeout: 45000, skip: !canRunBrowser}, async () => {
    const source = readFileSync(join(__dirname, "BacklinkContent.ts"), "utf8");
    const template = source.match(/this\.element\.innerHTML = (`<div class="block__icons backlinkList__header">[\s\S]*?`);/)[1];
    const css = readFileSync("appearance/themes/daylight/theme.css", "utf8") +
        compile("src/assets/scss/base.scss", {logger: {warn() {}}}).css;
    const result = await runBrowserCase(async ({template}, css) => {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.append(style);
        const panel = document.createElement("div");
        panel.className = "sy__backlink file-tree";
        panel.style.cssText = "width:320px; position:absolute; top:0; left:0; font-size:20px";
        document.body.append(panel);
        const render = new Function("window", "updateHotkeyAfterTip", "backlinkSort", "backmentionSort", "return " + template);
        const runtime = {
            siyuan: {
                languages: {backlinks: "反向链接", mentions: "Erwähnungen", search: "Search"},
                config: {keymap: {general: {closeTab: {}}, editor: {general: {expand: {}, collapse: {}}}}},
            },
        };
        panel.innerHTML = render.call({type: "pin"}, runtime, () => "", 0, 0);
        panel.querySelectorAll(".counter").forEach(count => count.textContent = "123");
        const tab = document.createElement("div");
        tab.className = "layout-tab-container";
        const narrow = document.createElement("div");
        narrow.className = "sy__backlink sy__backlink--only-backlinks file-tree";
        narrow.style.cssText = "width:197px; position:absolute; top:0; left:330px;";
        narrow.innerHTML = render.call({type: "local"}, runtime, () => "", 0, 0);
        narrow.querySelector(".counter").textContent = "123";
        tab.append(narrow);
        document.body.append(tab);
        return "反链侧栏已渲染";
    }, {template}, css, {interact: async win => {
        const debug = win.webContents.debugger;
        await debug.sendCommand("DOM.enable");
        await debug.sendCommand("CSS.enable");
        const {root} = await debug.sendCommand("DOM.getDocument");
        const {nodeId} = await debug.sendCommand("DOM.querySelector", {nodeId: root.nodeId, selector: ".sy__backlink"});
        await debug.sendCommand("CSS.forcePseudoState", {nodeId, forcedPseudoClasses: ["hover"]});
        return win.webContents.executeJavaScript(`JSON.stringify((() => {
            const panel = document.querySelector(".sy__backlink");
            const counts = Array.from(panel.querySelectorAll(".counter"), count => {
                const range = document.createRange();
                range.selectNodeContents(count);
                const digits = range.getBoundingClientRect();
                const logo = count.parentElement.getBoundingClientRect();
                const actions = Array.from(count.closest(".block__icons").querySelectorAll(".block__icon"))
                    .filter(action => action.getBoundingClientRect().width > 0);
                return {digits: digits.toJSON(), logo: logo.toJSON(), firstAction: actions[0]?.getBoundingClientRect().left};
            });
            const fields = Array.from(panel.querySelectorAll(".search__label"), input => {
                input.classList.remove("fn__none");
                const row = input.parentElement.getBoundingClientRect();
                const field = input.getBoundingClientRect();
                return [field.left - row.left, row.right - field.right, field.top - row.top, row.bottom - field.bottom];
            });
            const header = document.querySelector(".sy__backlink--only-backlinks .backlinkList__header");
            const actions = Array.from(header.querySelectorAll(".block__icon"))
                .map(e => e.getBoundingClientRect().toJSON()).filter(r => r.width);
            const search = header.querySelector(".search__label");
            search.classList.remove("fn__none");
            const logo = header.querySelector(".block__logo");
            return {counts, fields, actions, search: search.getBoundingClientRect(), header: header.getBoundingClientRect(),
                logo: logo.getBoundingClientRect(), alignment: getComputedStyle(logo).alignItems, counter: logo.querySelector(".counter").getBoundingClientRect()};
        })())`);
    }});
    const {counts, fields, actions, header, logo, search, alignment, counter} = JSON.parse(result);
    assert.equal(fields.length, 2);
    for (const [left, right, top, bottom] of fields) {
        assert.equal(left, 8, result);
        assert.equal(right, 8, result);
        assert.equal(top, bottom, result);
    }
    // 字形边界受系统字体影响，以标题行和计数的布局框判断居中。
    assert.equal(alignment, "center", result);
    assert.ok(Math.abs((logo.top + logo.bottom - counter.top - counter.bottom) / 2) <= 1, result);
    assert.equal(actions.length, 6, result);
    assert.ok(logo.width > 0 && logo.bottom <= actions[0].top, result);
    assert.equal(search.left - header.left, 12, result);
    assert.equal(header.right - search.right, 12, result);
    assert.ok(search.bottom <= actions[0].top, result);
    for (const action of actions) {
        assert.equal(action.top, actions[0].top, result);
        assert.ok(action.left >= header.left && action.right <= header.right, result);
    }
    assert.equal(counts.length, 2);
    for (const {digits, logo, firstAction} of counts) {
        assert.ok(digits.width > 0 && digits.right <= logo.right && digits.right <= firstAction, result);
    }
});
