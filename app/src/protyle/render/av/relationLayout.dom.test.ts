import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("relation items stay inline with icons and rich text in either wrapping mode", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const css = readFileSync("appearance/themes/daylight/theme.css", "utf8") +
        compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (_sources, styles) => {
        document.head.innerHTML = `<style>${styles}</style>`;
        const check = (condition: boolean, message: string) => { if (!condition) throw Error(message); };
        for (const wrap of [false, true]) {
            for (const hiddenIcon of [false, true]) {
                for (const rich of [false, true]) {
                    const item = (text: string) => `<div class="av__cell--relation"><span class="b3-menu__avemoji${hiddenIcon ? " fn__none" : ""}"><svg></svg></span><div class="av__celltext${rich ? " av__celltext--rich b3-typography document-title-preview" : ""}">${rich ? `<p>${text}</p>` : text}</div></div>`;
                    document.body.innerHTML = `<div class="av"><div class="av__cell" data-wrap="${wrap}" style="width:300px">${item("First")}${item("Second")}</div></div>`;
                    const items = Array.from(document.querySelectorAll<HTMLElement>(".av__cell--relation"));
                    check(items[0].offsetTop === items[1].offsetTop, `Short items stay inline: ${wrap}/${hiddenIcon}/${rich}`);
                    for (const relation of items) {
                        check(getComputedStyle(relation).display === "inline-flex", "Relation layout does not depend on wrapping");
                        const text = relation.querySelector<HTMLElement>(".av__celltext");
                        const icon = relation.querySelector<HTMLElement>(".b3-menu__avemoji");
                        if (!hiddenIcon) check(icon.getBoundingClientRect().top === text.getBoundingClientRect().top, "Icon and text share a row");
                    }
                    const cell = document.querySelector<HTMLElement>(".av__cell");
                    cell.style.width = "100px";
                    items[0].querySelector(".av__celltext").textContent = "LongUnbrokenRelationTitle".repeat(4);
                    check(items[0].getBoundingClientRect().width <= cell.clientWidth + 1, "Long item fits the cell");
                    const text = items[0].querySelector<HTMLElement>(".av__celltext");
                    if (wrap) check(text.clientHeight > 30, "Wrapping permits multiline long titles");
                    else check(text.clientHeight < 30, "No-wrap keeps long titles on one line");
                }
            }
        }
        return "Relation layout passed";
    }, {}, css);
    assert.match(result, /Relation layout passed/);
});

for (const surface of ["attributes", "calendar"]) {
    test(`relation titles align with their icons in ${surface}`, {
        timeout: 60000, skip: !canRunBrowser,
    }, async () => {
        const styles = Object.fromEntries(Object.entries({base: "daylight", mobile: "midnight"}).map(([entry, theme]) => [
            entry, readFileSync(`appearance/themes/${theme}/theme.css`, "utf8") +
            compile(`src/assets/scss/${entry}.scss`, {logger: Logger.silent}).css,
        ]));
        const result = await runBrowserCase(async (styles, surface) => {
            const check = (condition: boolean, message: string) => { if (!condition) throw Error(message); };
            const checkLayout = (field: HTMLElement, wrap: boolean, rich: boolean, hiddenIcon: boolean, context: string) => {
                const [first, second] = field.querySelectorAll<HTMLElement>(".av__cell--relation");
                const title = first.querySelector<HTMLElement>(".av__celltext");
                const icon = first.querySelector<HTMLElement>(".b3-menu__avemoji");
                const firstTop = first.getBoundingClientRect().top;
                check(getComputedStyle(first).display.endsWith("flex"), `${context}: the item has a flex layout`);
                check(firstTop === second.getBoundingClientRect().top, `${context}: short items share a row`);
                if (!hiddenIcon) {
                    check(icon.getBoundingClientRect().top === title.getBoundingClientRect().top, `${context}: icon and title share a row`);
                }
                document.body.firstElementChild.setAttribute("style", "width:230px;font-size:20px");
                const longText = "LongUnbrokenRelationTitle".repeat(12);
                title.innerHTML = rich ? `<p>${longText}</p>` : longText;
                const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
                check(first.offsetWidth <= field.clientWidth, `${context}: long items fit the field`);
                check((title.clientHeight > lineHeight + 1) === wrap, `${context}: long titles follow the field wrapping mode`);
                check((second.getBoundingClientRect().top > first.getBoundingClientRect().top) === wrap,
                    `${context}: long items follow the field wrapping mode`);
            };
            for (const [entry, css] of Object.entries(styles)) {
                document.head.innerHTML = `<style>${css}</style>`;
                for (const wrap of surface === "calendar" ? [false, true] : [true]) {
                    for (const rich of [false, true]) {
                        for (const hiddenIcon of [false, true]) {
                            const item = (text: string) => `<div class="av__cell--relation"><span class="b3-menu__avemoji${hiddenIcon ? " fn__none" : ""}"><svg></svg></span><div class="av__celltext${rich ? " av__celltext--rich b3-typography document-title-preview" : ""}">${rich ? `<p>${text}</p>` : text}</div></div>`;
                            const items = item("One") + item("Two");
                            document.body.innerHTML = surface === "calendar" ?
                                `<div class="av" data-av-type="calendar" style="width:420px"><div class="av__calendar-item" style="font-size:20px"><div class="av__calendar-item-content"><div class="av__calendar-field" data-dtype="relation" data-wrap="${wrap}">${items}</div></div></div></div>` :
                                `<div class="custom-attr protyle-db-attr__body" style="width:420px;font-size:20px"><div data-av-id="av"><div class="block__icons av__row"><div class="block__logo"><span>Field</span></div><div class="fn__flex-1 fn__flex custom-attr__avvalue" data-type="relation">${items}</div></div></div></div>`;
                            const field = document.querySelector<HTMLElement>(".av__calendar-field, .custom-attr__avvalue");
                            checkLayout(field, wrap, rich, hiddenIcon, `${entry}/${surface}/${wrap}/${rich}/${hiddenIcon}`);
                        }
                    }
                }
            }
            return "Relation field layout passed";
        }, styles, surface);
        assert.match(result, /Relation field layout passed/);
    });
}

for (const [entry, theme, width] of [["base", "daylight", 620], ["mobile", "midnight", 320]] as const) {
    test("pinned relation columns mask scrolling fields with a translucent menu in " + entry, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = readFileSync("appearance/themes/" + theme + "/theme.css", "utf8") +
            compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
        const result = await runBrowserCase(async (_sources, css) => {
            document.head.innerHTML = `<style>${css}</style>`;
            const row = (type: string) => `<div class="av__relation-table-${type === "header" ? "header" : "row"}" data-relation-type="${type}" style="grid-template-columns:32px 160px 200px 200px">
<span class="av__relation-table-check"></span><span class="av__relation-table-cell av__relation-table-primary">Title</span>
<span class="av__relation-table-cell" style="background:red">Other field</span><span>Last field</span></div>`;
            document.body.innerHTML = `<div class="av__relation-panel" style="width:320px;--b3-menu-background:rgba(120,120,120,.5)">
<div class="av__relation-table">${row("header")}${row("selected")}${row("candidate")}</div></div>`;
            return "ready";
        }, {}, css, {show: false, interact: async win => {
            const capture = async () => {
                // 隐藏窗口的首帧可能仍是空白。固定列包含标题和选中行，只比较已经绘制出内容的截图。
                for (let attempt = 0; attempt < 10; attempt++) {
                    await win.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
                    const bitmap = (await win.webContents.capturePage({x: 4, y: 4, width: 184, height: 96})).toBitmap();
                    if (bitmap.some((byte, index) => byte !== bitmap[index % 4])) return bitmap;
                }
                throw Error("Pinned relation columns did not paint");
            };
            const before = await capture();
            await win.webContents.executeJavaScript(`const table = document.querySelector(".av__relation-table");
                table.scrollLeft = 180;
                if (table.scrollLeft !== 180) throw Error("Expected horizontal scrolling");`);
            if (!before.equals(await capture())) throw Error("Fields show through pinned relation columns");
            return "Pinned columns passed";
        }});
        assert.match(result, /Pinned columns passed/);
    });

    test("database properties align multiline primary and relation values in " + entry, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = readFileSync("appearance/themes/" + theme + "/theme.css", "utf8") +
            compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
        const result = await runBrowserCase(async ({width}, css) => {
            document.head.innerHTML = "<style>" + css + "</style>";
            const logo = '<div class="block__logo block__logo--icon"><span class="label">Field</span></div>';
            const icon = '<span class="b3-menu__avemoji"><svg></svg></span>';
            const text = (contents: string, extra = "") => '<div class="av__celltext av__celltext--rich b3-typography document-title-preview ' + extra + '">' + contents + "</div>";
            const long = "A wrapped title with several words ".repeat(16);
            const field = (type: string, children = "", primary = "") =>
                '<div class="block__icons av__row" ' + primary + ">" + logo +
                '<div class="fn__flex-1 fn__flex custom-attr__avvalue" data-type="' + type + '" placeholder="Empty">' +
                children + "</div></div>";
            document.body.innerHTML = '<div class="custom-attr protyle-db-attr__body" style="--b3-transition:none;width:' + width + 'px">' +
                '<div data-av-id="av"><div class="custom-attr__avheader"><span class="fn__flex-1"></span>' +
                '<button class="block__icon block__icon--show" data-type="remove"><svg></svg></button></div>' +
                field("select") + field("date") +
                field("block", icon + text("<p>" + long + "</p>", "fn__flex-1") +
                    '<button data-type="av-bind-document" class="block__icon block__icon--show fn__flex-center"><svg></svg></button>', 'data-primary="true"') +
                field("relation", '<div class="av__cell--relation">' + icon + text("<p>" + long + "</p>") +
                    '</div><div class="av__cell--relation">' + icon + text("<p>Second</p>") + "</div>") +
                "</div></div>";
            const panel = document.querySelector<HTMLElement>(".custom-attr");
            const bounds = (selector: string) => panel.querySelector(selector).getBoundingClientRect();
            const near = (a: number, b: number, message: string) => {
                if (Math.abs(a - b) > 1) throw Error(message + ": " + a + " / " + b);
            };
            const middle = (rect: DOMRect) => rect.top + rect.height / 2;
            for (const size of [16, 24]) {
                panel.style.fontSize = size + "px";
                const primary = '[data-type="block"]';
                const relation = '[data-type="relation"]';
                const contentLeft = (selector: string) => {
                    const element = panel.querySelector(selector);
                    return element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft);
                };
                near(contentLeft('[data-type="select"]'), contentLeft('[data-type="date"]'), "empty value alignment");
                near(bounds(primary + " .b3-menu__avemoji").left, bounds(relation + " .b3-menu__avemoji").left, "icon columns");
                near(bounds(primary + " p").left, bounds(relation + " p").left, "title columns");
                const paragraph = bounds(primary + " p");
                const lineHeight = parseFloat(getComputedStyle(panel.querySelector(primary + " p")).lineHeight);
                const relationLineHeight = parseFloat(getComputedStyle(panel.querySelector(relation + " p")).lineHeight);
                near(lineHeight, relationLineHeight, "wrapped line height");
                if (paragraph.height <= lineHeight * 2) throw Error("Expected the primary value to wrap");
                const firstLine = paragraph.top + lineHeight / 2;
                near(middle(bounds('[data-primary="true"] .label')), firstLine, "field label follows the first line");
                near(middle(bounds(primary + " .b3-menu__avemoji")), firstLine, "primary icon follows the first line");
                near(middle(bounds(relation + " .b3-menu__avemoji")), bounds(relation + " p").top + relationLineHeight / 2,
                    "relation icon follows the first line");
                near(middle(bounds('[data-type="av-bind-document"]')), firstLine, "binding action follows the first line");
                near(bounds('[data-type="av-bind-document"]').right, bounds('[data-type="remove"]').right, "action column");
                near(bounds(relation + " p").right, bounds('[data-type="remove"]').right, "relation text edge");
                const [first, second] = panel.querySelectorAll(relation + " .av__cell--relation");
                if (second.getBoundingClientRect().top - first.getBoundingClientRect().bottom < 3) {
                    throw Error("Wrapped relation items need a gap between them");
                }
            }
            return "Database properties aligned";
        }, {width: String(width)}, css);
        assert.match(result, /Database properties aligned/);
    });
}
