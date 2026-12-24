import * as assert from "node:assert/strict";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("resizing a tab strip reveals the current tab without overriding manual scrolling", {skip: !canRunBrowser}, async () => {
    const output = await runBrowserCase(async ({wnd, tabs}) => {
        const exports = {} as typeof import("./Wnd");
        Object.assign(window, {siyuan: {config: {}, languages: {newFile: "New", switchTab: "Switch"}}});
        const tabModule = {};
        new Function("exports", tabs)(tabModule);
        new Function("exports", "require", wnd)(exports, () => ({
            genUUID: () => "test", revealAndroidTabletTab: () => false, ...tabModule,
        }));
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
    }, browserSources({wnd: "src/layout/Wnd.ts", tabs: "src/layout/documentTabs.ts"}), "", {show: false});
    assert.match(output, /Visible/);
});

test("reordering tabs keeps the move cursor and leaves the strip unhighlighted across gaps", {skip: !canRunBrowser}, async () => {
    const output = await runBrowserCase(async ({wnd, drag, closest}) => {
        const exports = {} as typeof import("./Wnd");
        const dependencies = {
            Constants: {SIYUAN_DROP_TAB: "application/siyuan-tab", SIYUAN_DROP_FILE: "application/siyuan-file"},
            genUUID: () => "test", observeDocumentTabs() {}, clearTabHoverSwitch() {}, dragOverScroll() {},
        };
        new Function("exports", drag)(dependencies);
        new Function("exports", closest)(dependencies);
        new Function("exports", "require", wnd)(exports, () => dependencies);
        Object.assign(window, {siyuan: {config: {}, languages: {}}});
        const headers = new exports.Wnd(undefined).headersElement;
        headers.style.display = "flex";
        headers.innerHTML = '<li data-type="tab-header" style="width:100px">Tab</li>'.repeat(3);
        document.body.append(headers.parentElement);
        const [pinned, source, target] = Array.from(headers.querySelectorAll("li"));
        pinned.classList.add("item--pin");
        window.siyuan.dragElement = source;
        const transfer = new DataTransfer();
        // Chromium 不允许合成拖拽事件写入原生 dropEffect，单独记录事件处理器选择的操作。
        Object.defineProperty(transfer, "dropEffect", {writable: true, value: "copy"});
        transfer.setData(dependencies.Constants.SIYUAN_DROP_TAB, "tab");
        const highlighted = () => headers.parentElement.classList.contains("layout-tab-bars--drag");
        const hover = (element: Element, x: number) => {
            for (const type of ["dragenter", "dragover"]) {
                transfer.dropEffect = "copy";
                const event = new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x});
                element.dispatchEvent(event);
                if (!event.defaultPrevented || event.dataTransfer.dropEffect !== "move" || highlighted()) {
                    throw Error("Unexpected tab feedback on " + type + " over " + element.tagName);
                }
            }
        };
        hover(headers, target.getBoundingClientRect().left);
        hover(pinned, pinned.getBoundingClientRect().left);
        if (headers.firstElementChild !== pinned) throw Error("Moved across the pinned boundary");
        const observer = new MutationObserver(() => {});
        observer.observe(headers, {childList: true});
        hover(target, target.getBoundingClientRect().left + 10);
        if (observer.takeRecords().length) throw Error("Reinserted a tab already in place");
        hover(target, target.getBoundingClientRect().right - 10);
        if (headers.lastElementChild !== source) throw Error("Missing reorder preview");
        transfer.clearData();
        transfer.setData(dependencies.Constants.SIYUAN_DROP_FILE, "file");
        headers.dispatchEvent(new DragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: transfer}));
        if (!highlighted()) throw Error("Missing file drop highlight");
        return "Reordered";
    }, browserSources({wnd: "src/layout/Wnd.ts", drag: "src/layout/tabDrag.ts", closest: "src/protyle/util/hasClosest.ts"}),
    "", {show: false});
    assert.match(output, /Reordered/);
});

test("long document tabs use spare width and distinguish matching prefixes without changing titles", {skip: !canRunBrowser}, async () => {
    const output = await runBrowserCase(async ({tabs}, css) => {
        const exports = {} as typeof import("./documentTabs");
        new Function("exports", tabs)(exports);
        document.head.innerHTML = "<style>" + css + "</style>";
        document.body.innerHTML = '<div style="display:flex;width:800px;font:14px Arial">' +
            '<ul class="layout-tab-bar" style="display:flex;margin:0"></ul></div>';
        const strip = document.querySelector("ul");
        const row = strip.parentElement;
        // 等待尺寸回调和它排入下一帧的标题更新都执行完。
        const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
        const add = (title: string) => {
            const item = document.createElement("li");
            item.className = "item";
            item.innerHTML = '<span class="item__text"></span><span class="item__close"><svg></svg></span>';
            item.firstElementChild.textContent = title;
            strip.append(item);
            return item;
        };
        const prefix = "Product design review meeting notes for ";
        const a = add(prefix + "mobile");
        const b = add(prefix + "desktop");
        const short = add("Notes");
        const label = a.firstElementChild;
        const other = b.firstElementChild;
        const split = () => label.classList.contains("item__text--split");
        const fade = () => getComputedStyle(label).maskImage !== "none";
        exports.observeDocumentTabs(strip, () => [a, b, short]);
        await settle();
        const widths = () => [a.offsetWidth, b.offsetWidth];
        if (!widths().every(width => width === 220) || short.offsetWidth >= 186 ||
            getComputedStyle(short.firstElementChild).maskImage !== "none") throw Error("Unexpected natural widths");
        if (!split() || label.textContent !== prefix + "mobile" || !label.lastElementChild.textContent.endsWith("mobile") ||
            !other.lastElementChild.textContent.endsWith("desktop")) throw Error("Missing distinct words");
        row.style.width = "360px";
        await settle();
        if (!widths().every(width => width === 186) || strip.scrollWidth <= strip.clientWidth) throw Error("Lost scrolling");
        b.classList.add("item--pin");
        await settle();
        if (split() || !fade() || b.classList.contains("item--wide")) throw Error("Pinned tab affected ordinary titles");
        b.classList.remove("item--pin");
        row.style.fontFamily = "monospace";
        // 不同平台的等宽字体字宽不同，构造一个只在加宽后才能完整放下的标题。
        const context = document.createElement("canvas").getContext("2d");
        context.font = "14px monospace";
        const fitting = "x".repeat(Math.floor(165 / context.measureText("x").width));
        label.textContent = fitting + "A";
        other.textContent = fitting + "B";
        await settle();
        if (!split()) throw Error("Missing split in narrow pane");
        row.style.width = "800px";
        await settle();
        if (split() || fade() || label.textContent !== fitting + "A") throw Error("Full title was not restored");
        row.style.width = "360px";
        label.textContent = prefix + "👩‍💻 team";
        other.textContent = prefix + "👩‍🎨 team";
        await settle();
        if (!split() || !label.lastElementChild.textContent.includes("👩‍💻")) throw Error("Split an emoji sequence");
        row.style.fontFamily = "Arial";
        const common = "年度重点项目进度跟踪记录";
        label.textContent = common + "华东区周报";
        other.textContent = common + "华南区周报";
        await settle();
        if (!split() || !label.lastElementChild.textContent.includes("东") || !other.lastElementChild.textContent.includes("南")) {
            throw Error("Missing middle differences");
        }
        const rich = document.createElement("strong");
        rich.textContent = label.textContent;
        label.replaceChildren(rich);
        await settle();
        if (label.firstChild !== rich || split() || !fade()) throw Error("Replaced rich title");
        label.textContent = common + "华东区周报";
        await settle();
        b.remove();
        await settle();
        if (split() || !fade() || label.textContent !== common + "华东区周报") throw Error("Stale split after closing");
        label.textContent = "New";
        await settle();
        if (fade() || a.offsetWidth >= 186) throw Error("Short title still clipped after rename");
        return "Readable";
    }, browserSources({tabs: "src/layout/documentTabs.ts"}),
    compile("src/assets/scss/business/_layout.scss", {logger: Logger.silent}).css, {show: false});
    assert.match(output, /Readable/);
});
