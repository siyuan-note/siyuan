import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";

const {parse} = require("ifdef-loader/preprocessor");

test("the current database group stays actionable below the toolbar and leaves with its column headers", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({row: "src/protyle/render/av/row.ts", render: "src/protyle/render/av/render.ts"});
    const cell = readFileSync("src/protyle/render/av/cell.ts", "utf8");
    const scroll = cell.slice(cell.indexOf("export const cellScrollIntoView ="), cell.indexOf("export const getTypeByCellElement ="));
    for (const entry of ["base", "mobile"]) {
        sources[entry] = compile(`src/assets/scss/${entry}.scss`, {logger: Logger.silent}).css;
        sources[entry + "Scroll"] = transpileModule(parse(scroll, {MOBILE: entry === "mobile"}, false, true), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
    }
    for (const theme of ["daylight", "midnight"]) {
        sources[theme] = readFileSync(`appearance/themes/${theme}/theme.css`, "utf8");
    }
    const result = await runBrowserCase(async sources => {
        const row = {} as typeof import("./row");
        const render = {} as typeof import("./render");
        const dependencies = {
            hasTopClosestByAttribute: () => false, updateFrozenColumns: () => {},
            isTableLikeView: (type: string) => type !== "gallery", getAVData: (): undefined => undefined,
            isAVSelectType: () => false, escapeHtml: (name: string) => name,
            escapeHtmlTextAndAttr: (id: string) => id, updateHotkeyTip: () => "",
        };
        new Function("exports", "require", sources.row)(row, () => dependencies);
        new Function("exports", "require", sources.render)(render, () => ({...dependencies, stickyRow: row.stickyRow}));
        Object.assign(window, {siyuan: {languages: {}, mobile: {size: {portrait: {}}}}});
        const style = document.createElement("style");
        document.head.append(style);
        const rect = (element: Element) => element.getBoundingClientRect();
        for (const entry of ["base", "mobile"]) {
            const navigation = {} as typeof import("./cell");
            new Function("exports", "hasClosestByClassName", sources[entry + "Scroll"])(navigation,
                (element: Element, name: string) => element.closest("." + name));
            for (const theme of ["daylight", "midnight"]) {
                style.textContent = sources[entry] + sources[theme] +
                    ".fixture{width:360px;height:340px;overflow:auto;margin:20px;--b3-parent-background:var(--b3-theme-background)}" +
                    ".fixture .protyle-wysiwyg{padding:0}.fixture .av__views{height:32.5px}.fixture .av__row--header{height:34.75px}";
                for (const type of ["table", "list", "gallery"]) {
                    const check = (ok: boolean, message: string) => {
                        if (!ok) throw Error(`${entry}/${theme}/${type}: ${message}`);
                    };
                    const group = (id: string) => {
                        const title = render.getGroupTitleHTML({id, name: id, groupValue: {type: "text"}} as IAVView, 12);
                        const content = type === "gallery" ? '<div class="av__gallery" style="height:620px"></div>' :
                            '<div class="av__row av__row--header">Column</div><div class="av__row" style="height:620px">' +
                            '<div class="av__colsticky av__colsticky--freeze" style="width:180px"></div>' +
                            '<div class="av__cell" style="margin-top:140px;height:28px">Cell</div></div>';
                        return title + `<div class="av__body" data-group-id="${id}" style="${type === "gallery" ? "" : "float:left;"}` +
                            `${type === "table" ? "width:760px" : ""}">${content}</div>`;
                    };
                    document.body.innerHTML = `<div class="protyle-content fixture"><div class="protyle-wysiwyg">
<div class="av" data-av-type="${type}"><div class="av__container ${type === "gallery" ? "fn__block" : "av__container--grouped"}">
<div class="av__header"><div class="av__views">View</div></div><div class="${type === "gallery" ? "" : "av__scroll"}">
${group("first")}${group("second")}</div></div></div><div style="height:600px"></div></div></div>`;
                    const outer = document.querySelector<HTMLElement>(".fixture");
                    const block = outer.querySelector<HTMLElement>(".av");
                    const views = block.querySelector(".av__views");
                    const [first, second] = block.querySelectorAll<HTMLElement>(".av__group-title");
                    const body = first.nextElementSibling;
                    const header = body.querySelector(".av__row--header");
                    const move = (top: number) => {
                        outer.scrollTop = top;
                        row.stickyRow(block, outer, "all");
                    };
                    const pinned = (title: HTMLElement) => {
                        check(rect(title).top === rect(views).bottom, "group must touch the toolbar");
                        if (type === "table") {
                            check(rect(title.nextElementSibling.querySelector(".av__row--header")).top === rect(title).bottom,
                                "column header must touch the group");
                        }
                        for (const control of title.querySelectorAll(".av__group-icon")) {
                            const {x, y, width, height} = rect(control);
                            check(control.contains(document.elementFromPoint(x + width / 2, y + height / 2)), "hit test group control");
                        }
                        check(getComputedStyle(title).backgroundColor !== "rgba(0, 0, 0, 0)", "opaque title");
                    };
                    move(150);
                    pinned(first);
                    if (type === "table") {
                        const scroller = block.querySelector(".av__scroll");
                        scroller.scrollLeft = 160;
                        scroller.dispatchEvent(new Event("scroll"));
                        check(scroller.scrollLeft > 0 && rect(first).left === rect(scroller).left, "keep horizontal pinning");
                        pinned(first);
                    }
                    outer.querySelector<HTMLElement>(".protyle-wysiwyg").style.fontSize = "24px";
                    outer.style.width = "290px";
                    move(210);
                    pinned(first);
                    if (type !== "gallery") {
                        const cell = body.querySelector(".av__cell");
                        const bottom = rect(type === "table" ? header : first).bottom;
                        check(rect(cell).top < bottom, "cell starts behind the pinned bars");
                        navigation.cellScrollIntoView(block, cell);
                        check(rect(cell).top >= bottom - 1, "reveal the focused cell below the pinned bars");
                    }
                    first.style.height = "350px";
                    move(550);
                    check(!first.style.transform, "oversized title cannot cover the viewport");
                    first.style.height = "";
                    move(210);
                    pinned(first);
                    move(outer.scrollTop + rect(body).bottom - rect(views).bottom - (header ? rect(header).height : 0) - 12);
                    check(rect(first).top < rect(views).bottom, "outgoing group slides under the toolbar");
                    check(rect(first).bottom === (type === "table" ? rect(header).top : rect(second).top), "no overlap at group end");
                    check(rect(type === "table" ? header : first).bottom === rect(second).top, "next group pushes out the stack");
                    move(outer.scrollTop + 150);
                    pinned(second);
                    check(!first.style.transform, "release previous group");
                    move(220);
                    pinned(first);
                    render.setAVGroupFolded(first.querySelector('[data-type="av-group-fold"]'), true);
                    render.refreshAVGroupLayout(block, {contentElement: outer} as IProtyle, false);
                    check(!first.style.transform && outer.scrollTop === 220, "fold without jumping");
                    pinned(second);
                    block.classList.add("av--backlink");
                    row.stickyRow(block, outer, "all");
                    check(!block.querySelector(".av__group-title--sticky"), "internal scrollers release pinned groups");
                    block.classList.remove("av--backlink");
                    move(0);
                    check(!block.querySelector(".av__group-title--sticky"), "no group pinned above database");
                    move(outer.scrollHeight);
                    check(!block.querySelector(".av__group-title--sticky"), "no group pinned beyond database");
                }
            }
        }
        return "passed";
    }, sources, "", {show: false});
    assert.match(result, /passed/);
});
