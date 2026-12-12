import * as assert from "node:assert/strict";
import {test} from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("resizing a tab strip reveals the current tab without overriding manual scrolling", {skip: !canRunBrowser}, async () => {
    const output = await runBrowserCase(async ({wnd}) => {
        const exports = {} as typeof import("./Wnd");
        Object.assign(window, {siyuan: {config: {}, languages: {newFile: "New", switchTab: "Switch"}}});
        new Function("exports", "require", wnd)(exports, () => ({genUUID: () => "test", revealAndroidTabletTab: () => false}));
        const pane = new exports.Wnd(undefined);
        const headers = pane.headersElement;
        headers.style.cssText = "position:relative;display:flex;width:600px;overflow:auto;padding:0;margin:0";
        headers.innerHTML = '<li class="item" style="flex:none;width:120px;height:30px">Tab</li>'.repeat(5);
        const current = headers.lastElementChild;
        current.classList.add("item--focus");
        const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        document.body.append(pane.element);
        await settle();
        headers.style.width = "260px";
        await settle();
        if (current.getBoundingClientRect().right > headers.getBoundingClientRect().right + 1) {
            throw Error("Active tab is off screen after resizing");
        }
        headers.scrollLeft = 0;
        headers.style.height = "60px";
        await settle();
        if (headers.scrollLeft !== 0) throw Error("Manual scrolling was reset without a width change");
        return "Visible";
    }, browserSources({wnd: "src/layout/Wnd.ts"}), "", {show: false});
    assert.match(output, /Visible/);
});
