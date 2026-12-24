import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compile, Logger} from "sass";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const exerciseLayout = async (scripts: string[], css: string, theme: string) => {
    const check: typeof assert = require("node:assert/strict");
    const root = document.documentElement;
    const style = document.createElement("style");
    style.textContent = theme + css;
    document.head.append(style);
    document.body.className = "fn__flex-column body--android";
    document.body.innerHTML = `
<div id="toolbar" class="toolbar toolbar--browser fn__flex">
    <button id="barMain" class="toolbar__item">Main</button>
    <div id="drag" class="fn__flex-1 fn__ellipsis">Document name</div>
    <button id="search" class="toolbar__item">Search</button>
    <button id="barMore" class="toolbar__item">More</button>
    <div id="windowControls"></div>
</div>
<div id="center" class="fn__flex-1 fn__flex">
    <div class="layout__wnd fn__flex-column fn__flex-1"><div data-type="wnd" class="fn__flex-column fn__flex-1">
        <div id="tabs" class="fn__flex">
            <ul class="fn__flex layout-tab-bar">${Array.from({length: 7}, (_, index) =>
        `<li data-type="tab-header" class="item">Document ${index + 1}</li>`).join("")}</ul>
            <ul class="fn__flex-1 layout-tab-bar layout-tab-bar--readonly">
                <li class="item item--readonly"><span id="newTab" class="block__icon block__icon--show">+</span><span class="fn__flex-1"></span></li>
            </ul>
        </div>
        <div class="layout-tab-container fn__flex-1"></div>
    </div></div>
</div>
<div id="status" class="status fn__flex"><button id="dock" class="toolbar__item">Dock</button>
    <div class="fn__flex-1"></div><button id="help" class="toolbar__item">Help</button>
</div>`;
    const element = (id: string) => document.getElementById(id);
    const toolbar = element("toolbar");
    const row = element("tabs");
    const center = element("center");
    const tabStrip = row.firstElementChild as HTMLElement;
    const insets = {} as typeof import("./androidTabletInsets");
    const stripLayout = {} as typeof import("./androidTabletTabStrip");
    const tabs = {} as typeof import("./tabUtil");
    const topBar = {} as Pick<typeof import("./util"), "resizeTopBar">;
    const lookup: Record<string, unknown> = {
        "./androidTabletInsets": insets,
        "./androidTabletTabStrip": stripLayout,
        "./getAll": {getAllWnds: (_: unknown, windows: unknown[]) => {
            windows.push({element: center.firstElementChild, headersElement: tabStrip});
        }},
        "../util/functions": {isWindow: () => false},
    };
    new Function("exports", scripts[0])(insets);
    new Function("exports", scripts[3])(stripLayout);
    new Function("exports", "require", scripts[1])(tabs, (name: string) => lookup[name] || {});
    new Function("exports", "Constants", "fitAndroidTabletToolbar", scripts[2])(
        topBar, {MENU_BAR_MAIN_MENU: "barMain"}, insets.fitAndroidTabletToolbar);
    window.siyuan = {config: {appearance: {hideToolbar: false}}, layout: {centerLayout: {element: center}}} as typeof window.siyuan;
    const update = () => {
        topBar.resizeTopBar();
        tabs.setTabPosition(false, true);
    };
    const publish = (values: number[]) => window.dispatchEvent(
        new CustomEvent("siyuan-android-tablet-insets", {detail: values}));
    const width = innerWidth;
    const gapLeft = width / 2 - 20;
    const gapRight = width / 2 + 20;
    const cutout = [width * 2, 0, 0, 0, 0, gapLeft * 2, gapRight * 2, 88];

    root.dataset.frontend = "mobile";
    insets.initAndroidTabletInsets(update);
    publish(cutout);
    check.equal(root.hasAttribute("data-android-tablet-insets"), false);
    root.dataset.frontend = "browser-desktop";
    insets.initAndroidTabletInsets(update);
    check.equal(root.hasAttribute("data-android-tablet-insets"), false);
    root.dataset.frontend = "desktop";
    insets.initAndroidTabletInsets(update);
    publish([width * 2, 64, 54, 72, 56, 0, 0, 0]);
    for (const [id, clearance, right] of [["barMain", 32, false], ["search", 27, true], ["dock", 36, false], ["help", 28, true]] as const) {
        const rect = element(id).getBoundingClientRect();
        check.ok(right ? rect.right <= width - clearance : rect.left >= clearance, `${id} clears the rounded corner`);
    }

    const radius = 55;
    publish(Object.assign([width * 2, 110, 110, 110, 110, 0, 0, 0], {
        corners: Array.from({length: 4}, () => [110, 110, 110]),
    }));
    for (const [id, right, bottom] of [["barMain", false, false], ["search", true, false],
        ["dock", false, true], ["help", true, true]] as const) {
        const rect = element(id).getBoundingClientRect();
        const x = right ? width - rect.right : rect.left;
        const y = bottom ? innerHeight - rect.bottom : rect.top;
        check.ok(x < radius, `${id} uses the arc at the hit target rather than the edge of the viewport`);
        check.ok(Math.hypot(Math.max(0, radius - x), Math.max(0, radius - y)) <= radius,
            `${id} retains its entire hit target within the rounded screen`);
    }

    publish(cutout);
    check.equal(toolbar.getBoundingClientRect().top, 0);
    check.equal(parseFloat(getComputedStyle(toolbar).paddingLeft), 5);
    check.ok(toolbar.getBoundingClientRect().height >= 44, "toolbar covers the cutout height");
    check.ok(element("barMain").getBoundingClientRect().right < gapLeft, "main menu is left of the cutout");
    check.ok(element("search").getBoundingClientRect().left > gapRight, "search is right of the cutout");

    document.body.classList.add("body--toolbar-hide");
    window.siyuan.config.appearance.hideToolbar = true;
    update();
    const plusRect = element("newTab").getBoundingClientRect();
    const checkTabs = (bothSides: boolean) => {
        const viewport = tabStrip.getBoundingClientRect();
        const boxes = Array.from(tabStrip.children, item => item.getBoundingClientRect())
            .filter(box => box.right > viewport.left && box.left < viewport.right);
        if (bothSides) {
            check.ok(boxes.some(box => box.right <= gapLeft) && boxes.some(box => box.left >= gapRight),
                "visible tabs use both sides of the cutout");
        }
        check.ok(boxes.every(box => box.right <= gapLeft || box.left >= gapRight), "whole tabs avoid the cutout");
        check.ok(boxes.every((box, index) => !index || boxes[index - 1].right <= box.left), "visual order follows the tab list");
        check.ok(!tabStrip.contains(document.elementFromPoint((gapLeft + gapRight) / 2, viewport.top + viewport.height / 2)),
            "the cutout cannot hit a tab");
    };
    const waitForLayout = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    check.ok(plusRect.left >= gapRight, "tab actions remain on the right");
    checkTabs(true);
    check.equal(row.getBoundingClientRect().top, toolbar.getBoundingClientRect().top);
    check.ok(row.getBoundingClientRect().height >= 44, "fused tabs share the toolbar height");
    check.ok(tabStrip.scrollWidth > tabStrip.clientWidth, "overflowing tabs remain scrollable");
    tabStrip.scrollLeft = 80;
    await waitForLayout();
    check.ok(tabStrip.scrollLeft > 0, "tab overflow scrolls without reordering");
    check.equal(tabStrip.firstElementChild.textContent, "Document 1");
    checkTabs(true);
    const lastTab = tabStrip.lastElementChild as HTMLElement;
    check.ok(stripLayout.revealAndroidTabletTab(tabStrip, lastTab), "selection scrolls the split strip");
    check.ok(lastTab.getBoundingClientRect().right <= tabStrip.getBoundingClientRect().right, "the last selected tab is fully visible");
    checkTabs(false);
    tabStrip.scrollLeft = 0;
    const movedTab = tabStrip.firstElementChild;
    tabStrip.children[3].after(movedTab);
    await waitForLayout();
    check.equal(tabStrip.children[3], movedTab, "a drag reorder preserves the moved tab element");
    checkTabs(true);
    tabStrip.prepend(movedTab);

    const available = {left: 0, right: width};
    const rectangular = insets.getAndroidTabletTabBounds(available, available, 71);
    toolbar.insertAdjacentHTML("beforeend",
        "<button id=\"edgeAction\" data-topbar-entry=\"edge-action\" style=\"align-self: stretch\">Edge</button>");
    const edge = element("edgeAction").getBoundingClientRect();
    check.equal(edge.top, toolbar.getBoundingClientRect().top);
    check.ok(edge.left > gapRight, "full-height controls far from the cutout can keep their position");
    publish(Object.assign([...cutout], {cutoutProfile: [
        [0, gapLeft * 2, gapRight * 2],
        [18, (gapLeft + 12) * 2, (gapRight - 12) * 2],
    ]}));
    const outlined = insets.getAndroidTabletTabBounds(available, available, 71);
    const tab = tabStrip.firstElementChild.getBoundingClientRect();
    const action = element("newTab").getBoundingClientRect();
    check.equal(outlined.gap.right - outlined.gap.left, rectangular.gap.right - rectangular.gap.left - 24,
        `distant full-height controls allow a narrower gap at tab height ${tab.top}`);
    for (const box of [tab, action]) {
        check.ok(box.top >= 10 && box.bottom <= row.getBoundingClientRect().bottom,
            "tabs and actions use the extra height without losing any of the hit target");
    }
    element("edgeAction").remove();
    publish(cutout);

    row.style.cssText = `box-sizing: border-box; width: 100px; margin-left: ${gapLeft - 35}px`;
    update();
    check.ok(root.hasAttribute("data-android-tablet-tabs-fallback"),
        `narrow pane falls below the cutout: ${JSON.stringify(row.getBoundingClientRect())}`);
    check.equal(toolbar.getBoundingClientRect().top, 44);
    check.equal(row.getBoundingClientRect().top, 44);
    row.style.cssText = "";
    update();
    check.equal(toolbar.getBoundingClientRect().top, 0);

    publish([width * 2, 0, 0, 0, 0, 0, 0, 0]);
    check.equal(root.hasAttribute("data-android-tablet-cutout"), false);
    check.equal(row.hasAttribute("data-android-tablet-top-row"), false);
    check.equal(tabStrip.hasAttribute("data-android-tablet-tab-strip"), false);
};

test("Android tablet corners and cutouts preserve toolbar targets and fused tabs", {timeout: 45000}, async () => {
    const transpile = (source: string) => transpileModule(source, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const topBar = readFileSync(join(__dirname, "util.ts"), "utf8").match(/^export const resizeTopBar = .*?^};/ms)?.[0];
    assert.ok(topBar);
    const scripts = [readFileSync(join(__dirname, "androidTabletInsets.ts"), "utf8"),
        readFileSync(join(__dirname, "tabUtil.ts"), "utf8"), topBar,
        readFileSync(join(__dirname, "androidTabletTabStrip.ts"), "utf8")].map(transpile);
    const css = compile(join(__dirname, "../assets/scss/base.scss"), {logger: Logger.silent}).css;
    const themes = ["daylight", "midnight"].map(theme =>
        readFileSync(join(__dirname, `../../appearance/themes/${theme}/theme.css`), "utf8"));
    const directory = mkdtempSync(join(tmpdir(), "siyuan-android-tablet-insets-"));
    const script = join(directory, "run.cjs");
    writeFileSync(script, `const {app,BrowserWindow}=require("electron");
app.setPath("userData",${JSON.stringify(join(directory, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,width:720,height:900,useContentSize:true,
        webPreferences:{nodeIntegration:true,contextIsolation:false,offscreen:true,backgroundThrottling:false}});
    try {
        for (const theme of ${JSON.stringify(themes)}) {
            await win.loadURL("about:blank");
            const failure = await win.webContents.executeJavaScript("(async()=>{const __name=value=>value;try {await (" +
                ${JSON.stringify(exerciseLayout.toString())} + ")(" +
                [${JSON.stringify(scripts)},${JSON.stringify(css)},theme].map(value=>JSON.stringify(value)).join(",") +
                ");} catch(error){return error.stack;}})()");
            if (failure) throw new Error(failure);
        }
        app.exit(0);
    } catch(error){console.error(error);app.exit(1);}
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const args = process.env.SIYUAN_ELECTRON_HEADLESS === "1" ?
            ["--ozone-platform=headless", "--ozone-override-screen-size=1920,1080", script] : [script];
        await promisify(execFile)(require("electron") as unknown as string, args, {env, windowsHide: true, timeout: 40000});
    } finally {
        assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
        rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
    }
});
