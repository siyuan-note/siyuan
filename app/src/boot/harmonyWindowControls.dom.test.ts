import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compile, Logger} from "sass";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const browserCases = async (source: string, topBarSource: string, touchSource: string, dragSource: string,
                            css: string, theme: string, withBridge: boolean) => {
    const check: typeof assert = require("node:assert/strict");
    const exports: typeof import("./harmonyWindowControls") = {} as typeof import("./harmonyWindowControls");
    new Function("exports", source)(exports);
    const topBar: Pick<typeof import("../layout/util"), "resizeTopBar"> = {} as Pick<typeof import("../layout/util"), "resizeTopBar">;
    new Function("exports", "Constants", "fitAndroidTabletToolbar", topBarSource)(
        topBar, {MENU_BAR_MAIN_MENU: "barMain"}, () => false);
    const style = document.createElement("style");
    style.textContent = theme + css;
    document.head.append(style);
    document.body.className = "body--harmony";
    document.body.innerHTML = `<div id="toolbar" class="toolbar toolbar--browser fn__flex">
    <button class="toolbar__item" id="barMain">Menu</button><div class="fn__flex-1" id="drag"></div>
    ${Array.from({length: 5}, (_, index) => `<button class="toolbar__item" id="extra-${index}">Extra</button>`).join("")}
    <button class="toolbar__item" id="barSearch" data-topbar-entry="barSearch"><svg></svg></button>
    <button class="toolbar__item" id="barMore">...</button>
    <div class="toolbar__window-gap"></div><div id="windowControls"></div></div>
    <div id="dockLeft"></div>
    <div class="layout__wnd--center"><div data-type="wnd"><div class="fn__flex layout-tab-row--harmony-controls">
    <ul class="fn__flex layout-tab-bar"><li id="tabLabel" class="item">Document</li></ul>
    <ul class="layout-tab-bar layout-tab-bar--readonly fn__flex-1"><li class="item item--readonly">
    <span class="block__icon block__icon--show" data-type="new"><svg></svg></span>
    <span class="fn__flex-1"></span>
    <span class="block__icon block__icon--show" data-type="more"><svg></svg></span>
    </li></ul></div></div></div>`;
    const checkTabActionAlignment = () => {
        const center = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return rect.top + rect.height / 2;
        };
        const tabCenter = center(document.getElementById("tabLabel"));
        const actions = document.querySelectorAll(".layout-tab-bar--readonly .block__icon");
        check.equal(actions.length, 2);
        actions.forEach(action => check.ok(Math.abs(center(action) - tabCenter) < 1,
            `${action.getAttribute("data-type")} is centered with the tab`));
    };
    const toolbar = document.getElementById("toolbar");
    const control = document.getElementById("barSearch");
    let activations = 0;
    if (withBridge) {
        document.documentElement.dataset.frontend = "desktop";
        const requireConstants = () => ({Constants: {MENU_BAR_MAIN_MENU: "barMain", SIZE_DRAG_THRESHOLD: 5}});
        const drag: typeof import("../layout/topBarDrag") = {} as typeof import("../layout/topBarDrag");
        new Function("exports", "require", dragSource)(drag, requireConstants);
        drag.bindTopBarDrag(toolbar, () => check.fail("a click must not reorder buttons"));
        const touch: typeof import("../layout/harmonyTopBarTouch") = {} as typeof import("../layout/harmonyTopBarTouch");
        new Function("exports", "require", touchSource)(touch, requireConstants);
        touch.bindHarmonyTopBarTouch(toolbar);

        control.addEventListener("click", () => activations++);
        const press = (target: Element, type: string, x = 100, pointerType = "touch") => target.dispatchEvent(
            new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: 8, isPrimary: true, pointerType,
                clientX: x, clientY: 14}));
        const tap = (end = control, endX = 100) => {
            press(control, "pointerdown");
            press(end, "pointerup", endX);
        };

        tap();
        press(toolbar, "click", 95);
        check.equal(activations, 1, "restores a touch click retargeted to the toolbar");
        press(toolbar, "click");
        check.equal(activations, 1, "uses a touch only once");

        tap();
        press(control, "click");
        check.equal(activations, 2, "a click on the button runs once");
        tap();
        press(toolbar, "click", 100, "mouse");
        check.equal(activations, 2, "a mouse click leaves the toolbar background inactive");

        tap(toolbar);
        press(toolbar, "click");
        tap(control, 115);
        press(toolbar, "click");
        press(control, "pointerdown");
        press(control, "pointercancel");
        press(toolbar, "click");
        tap();
        press(document.getElementById("dockLeft"), "pointerdown");
        press(toolbar, "click");
        tap();
        control.setAttribute("disabled", "");
        press(toolbar, "click");
        control.removeAttribute("disabled");
        check.equal(activations, 2, "does not restore canceled, moved, outside or disabled actions");

        for (const id of ["toolbarVIP", "toolbarTitle"]) {
            const item = document.createElement("div");
            item.id = id;
            item.dataset.topbarEntry = id;
            item.innerHTML = '<div class="toolbar__item"><svg><use href="#iconVIP"></use></svg></div>';
            toolbar.insertBefore(item, control);
            const icon = item.querySelector("use");
            let clicks = 0;
            item.addEventListener("click", () => clicks++);
            press(icon, "pointerdown");
            press(icon, "pointerup");
            press(toolbar, "click");
            check.equal(clicks, 1, "a nested account icon recovers the click on its toolbar entry");
            press(icon, "pointerdown");
            press(icon, "pointerup");
            press(icon, "click");
            check.equal(clicks, 2, "a regular account click activates its entry once");
            item.remove();
        }
    }
    const root = document.documentElement;
    const gap = toolbar.querySelector<HTMLElement>(".toolbar__window-gap");
    const geometry = {windowWidth: innerWidth * 2, rightInset: 280, bottom: 100, movable: true};
    let dragArea: number[] = [];
    let dragAreas: number[][] = [];
    const supportsDragAreas = innerWidth >= 500;
    if (withBridge) {
        window.SiYuanHarmonyWindowControls = {
            connect: () => JSON.stringify(geometry),
            setDragArea: (...area: number[]) => { dragArea = area; },
        };
        if (supportsDragAreas) {
            Object.assign(window.SiYuanHarmonyWindowControls, {setDragAreas: (value: string) => {
                dragAreas = JSON.parse(value) as number[][];
                dragArea = dragAreas[0] || [0, 0, 0, 0];
            }});
        }
        window.siyuan = {config: {appearance: {hideToolbar: false}}} as typeof window.siyuan;
        window.addEventListener("resize", topBar.resizeTopBar);
    }
    // 旧版单区域接口通过 ResizeObserver 感知留白尺寸变化，再在下一帧上报拖动范围。
    const waitForLayout = () => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const publish = (detail: unknown) => window.dispatchEvent(new CustomEvent("siyuan-harmony-window-controls", {detail}));
    exports.initHarmonyWindowControls();
    if (!withBridge) {
        check.equal(root.hasAttribute("data-harmony-window-controls"), false);
        check.equal(gap.clientWidth, 0);
        document.body.classList.add("body--toolbar-hide");
        checkTabActionAlignment();
        return;
    }
    await waitForLayout();
    check.equal(root.getAttribute("data-harmony-window-controls"), "movable");
    check.equal(toolbar.clientHeight, 50);
    check.ok(control.getBoundingClientRect().right < innerWidth - 140);
    check.equal(gap.clientWidth, 24);
    check.equal(dragArea[2], gap.getBoundingClientRect().right * 2);
    check.ok(dragArea[2] <= geometry.windowWidth - geometry.rightInset);
    if (innerWidth < 500) {
        check.equal(toolbar.querySelector<HTMLElement>("#barMore").classList.contains("fn__none"), false);
        check.ok(toolbar.querySelectorAll('[data-hide="true"]').length > 0);
        check.ok(toolbar.scrollWidth <= toolbar.clientWidth + 2);
    }

    const checkMouseClick = async () => {
        const before = activations;
        const previousArea = dragArea;
        const rect = control.getBoundingClientRect();
        const x = Math.round(rect.left + rect.width / 2);
        const y = Math.round(rect.top + rect.height / 2);
        check.ok(control.contains(document.elementFromPoint(x, y)), "search is under the mouse before pressing");
        const mouse = (type: "mousePressed" | "mouseReleased") => require("electron").ipcRenderer.invoke("toolbar-mouse", type, x, y);
        await mouse("mousePressed");
        await waitForLayout();
        check.equal(control.getBoundingClientRect().left, rect.left, "pressing search keeps the button under the mouse");
        check.deepEqual(dragArea, [0, 0, 0, 0], "window dragging pauses during button reordering");
        await mouse("mouseReleased");
        await waitForLayout();
        check.equal(activations, before + 1, "a mouse click activates search exactly once");
        check.deepEqual(dragArea, previousArea, "the window drag area returns to its previous state on release");
    };
    await checkMouseClick();
    document.body.classList.add("body--toolbar-hide");
    await waitForLayout();
    await checkMouseClick();
    if (supportsDragAreas) {
        const rail = document.getElementById("drag");
        const row = document.querySelector<HTMLElement>(".layout-tab-row--harmony-controls");
        toolbar.style.top = "0";
        document.getElementById("dockLeft").style.position = "fixed";
        const spacer = row.querySelector<HTMLElement>(".layout-tab-bar--readonly .fn__flex-1");
        const toolbarLeft = rail.getBoundingClientRect().left;
        rail.style.setProperty("--b3-toolbar-drag-left", "60px");
        row.style.paddingLeft = toolbarLeft + 60 + "px";
        row.style.paddingRight = innerWidth - rail.getBoundingClientRect().right + "px";
        spacer.style.alignSelf = "stretch";
        window.dispatchEvent(new Event("siyuan-harmony-tab-layout"));
        await waitForLayout();
        const hitsDragArea = (x: number, y: number) => dragAreas.some(([left, top, right, bottom]) =>
            left <= x * 2 && x * 2 < right && top <= y * 2 && y * 2 < bottom);
        const hitsCenter = (element: Element) => {
            const box = element.getBoundingClientRect();
            return hitsDragArea(box.left + box.width / 2, box.top + box.height / 2);
        };
        check.ok(hitsDragArea(toolbarLeft + 30, toolbar.clientHeight / 2), "space before the first tab can move the window");
        check.ok(hitsCenter(spacer), "space between new tab and the tab menu can move the window");
        row.querySelectorAll("#tabLabel, .block__icon").forEach(action =>
            check.equal(hitsCenter(action), false, "tab controls remain clickable"));
        spacer.style.flex = "0 0 0px";
        await waitForLayout();
        check.equal(dragAreas.length, 2, "shrinking tabs removes the middle drag area");
        spacer.style.flex = "";
        await waitForLayout();
    }
    const overlay = document.createElement("div");
    Object.assign(overlay.style, {position: "fixed", inset: "0", zIndex: "100"});
    document.body.append(overlay);
    await waitForLayout();
    check.deepEqual(dragArea, [0, 0, 0, 0]);
    check.equal(document.querySelector(".layout-tab-row--harmony-controls").clientHeight, 50);
    checkTabActionAlignment();
    check.equal(getComputedStyle(document.getElementById("dockLeft")).marginTop, "50px");
    overlay.remove();

    publish({...geometry, rightInset: 300, bottom: 84, movable: false});
    await waitForLayout();
    check.equal(root.getAttribute("data-harmony-window-controls"), "visible");
    check.equal(gap.clientWidth, 0);
    check.ok(control.getBoundingClientRect().right < innerWidth - 150);
    check.deepEqual(dragArea, [0, 0, 0, 0]);
    await checkMouseClick();

    publish(geometry);
    await waitForLayout();
    check.equal(dragArea[2], gap.getBoundingClientRect().right * 2);
    await checkMouseClick();

    publish(null);
    await waitForLayout();
    check.equal(root.hasAttribute("data-harmony-window-controls"), false);
    check.equal(root.style.getPropertyValue("--harmony-window-controls-inset"), "");
};

test("Harmony desktop keeps toolbar buttons clickable and limits window dragging to visible gaps", {timeout: 45000}, async () => {
    const compileTypeScript = (text: string) => transpileModule(text, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const source = compileTypeScript(readFileSync(join(__dirname, "harmonyWindowControls.ts"), "utf8"));
    const topBarText = readFileSync(join(__dirname, "../layout/util.ts"), "utf8")
        .match(/^export const resizeTopBar = .*?^};/ms)?.[0];
    assert.ok(topBarText);
    const topBarSource = compileTypeScript(topBarText);
    const touchSource = compileTypeScript(readFileSync(join(__dirname, "../layout/harmonyTopBarTouch.ts"), "utf8"));
    const dragSource = compileTypeScript(readFileSync(join(__dirname, "../layout/topBarDrag.ts"), "utf8"));
    const css = compile(join(__dirname, "../assets/scss/base.scss"), {logger: Logger.silent}).css;
    const themes = ["daylight", "midnight"].map(theme =>
        readFileSync(join(__dirname, `../../appearance/themes/${theme}/theme.css`), "utf8"));
    const directory = mkdtempSync(join(tmpdir(), "siyuan-harmony-window-controls-"));
    const script = join(directory, "run.cjs");
    writeFileSync(script, `const {app,BrowserWindow,ipcMain}=require("electron");
app.setPath("userData",${JSON.stringify(join(directory, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
const run=(win,theme,bridge)=>win.webContents.executeJavaScript(
    "(()=>{const __name=value=>value;return ("+${JSON.stringify(browserCases.toString())}+")("+
    [${JSON.stringify(source)},${JSON.stringify(topBarSource)},${JSON.stringify(touchSource)},${JSON.stringify(dragSource)},
        ${JSON.stringify(css)},theme,bridge].map(value=>JSON.stringify(value)).join(",")+");})()"
);
app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,width:960,height:680,useContentSize:true,
        webPreferences:{nodeIntegration:true,contextIsolation:false,offscreen:true,backgroundThrottling:false}});
    try {
        await win.loadURL("about:blank");
        win.webContents.debugger.attach("1.3");
        ipcMain.handle("toolbar-mouse", ({sender},type,x,y) =>
            sender.debugger.sendCommand("Input.dispatchMouseEvent", {type,x,y,button:"left",clickCount:1}));
        await run(win,${JSON.stringify(themes[0])},false);
        for(const [width,theme] of [[900,${JSON.stringify(themes[0])}],[360,${JSON.stringify(themes[1])}]]) {
            win.setContentSize(width,640);
            await win.loadURL("about:blank");
            await run(win,theme,true);
        }
        console.log("Harmony window controls cases passed");
        app.exit(0);
    } catch(error){console.error(error);app.exit(1);}
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const args = process.env.SIYUAN_ELECTRON_HEADLESS === "1" ?
            ["--ozone-platform=headless", "--ozone-override-screen-size=1920,1080", script] : [script];
        const result = await promisify(execFile)(require("electron") as unknown as string, args, {env, windowsHide: true, timeout: 40000});
        assert.match(result.stdout, /Harmony window controls cases passed/);
    } finally {
        assert.equal(resolve(directory, ".."), resolve(tmpdir()));
        assert.ok(directory.startsWith(join(tmpdir(), "siyuan-harmony-window-controls-")));
        rmSync(directory, {recursive: true, force: true});
    }
});
