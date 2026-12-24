import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compile} from "sass";
import {transpileModule, ModuleKind, ScriptTarget} from "../../testSupport/typescript.mjs";

const checkLayout = async (markup: string, mobile: boolean, source: string) => {
    const check = require("node:assert/strict");
    document.body.innerHTML = markup;
    const panel = document.querySelector<HTMLElement>(".file-tree, [data-type='sidebar-file']");
    const scroll = panel.querySelector<HTMLElement>("[data-file-tree-scroll]");
    const files = panel.querySelector<HTMLElement>(".file-tree__items");
    const key = mobile ? "mobileFixedPinnedDocs" : "fixedPinnedDocs";
    const fileTree = {[mobile ? "fixedPinnedDocs" : "mobileFixedPinnedDocs"]: false};
    const viewport = {scrollElement: scroll, getScrollAnchor() {}, restoreScrollAnchor() {}};
    const dependencies = {
        getDocTreeController: () => viewport,
        DocTreeController: class { setScrollElement() {} },
        ParentDocClick: class { cancel() {} },
        createDocTreeSelectionProgress: () => ({}),
        setFileTreeVisibility: (list: HTMLElement, visible: boolean) => list.classList.toggle("fn__none", !visible),
        fileConfigApi: {patch: (name: string, fixed: boolean) => {
            check.equal(name, key);
            fileTree[name] = fixed;
            instance.updateLayout();
        }},
        Constants: {LOCAL_PINNED_DOC_TREE_STATE: "pins"},
        globalClickHideMenu() {},
        setStorageVal() {},
    };
    const runtime = {siyuan: {config: {fileTree}, isPublish: true, storage: {pins: {version: 2, expanded: new Array<string>(), collapsed: false}},
        languages: {pinnedDocs: "Pinned", fixPinnedDocs: "Fix", unfixPinnedDocs: "Unfix"}}};
    const moduleExports = {};
    const PinnedDocs = new Function("require", "exports", "window", source + "\nreturn exports.PinnedDocs;");
    const Panel = PinnedDocs(() => dependencies, moduleExports, runtime);
    const instance = new Panel({}, files, () => {}, mobile);
    const pins = panel.querySelector<HTMLElement>(".file-tree__pins");
    const pinned = pins.querySelector<HTMLElement>("[data-pin-list]");
    pins.classList.remove("fn__none");
    document.documentElement.dataset.frontend = mobile ? "mobile" : "desktop";
    const heading = pins.querySelector<HTMLElement>("[data-pin-heading]");
    check.ok(pins.classList.contains("file-tree__pins--fixed"));
    const button = heading.querySelector<HTMLButtonElement>("[data-pin-layout]");
    check.equal(button.dataset.position, "north");
    check.equal(button.offsetWidth > 0, mobile, "desktop hides the action until hover or focus");
    const titleButton = heading.querySelector("button");
    check.equal(titleButton.dispatchEvent(new MouseEvent("mousedown", {cancelable: true})), false,
        "mouse clicks do not keep the action visible after leaving the row");
    titleButton.focus();
    check.ok(button.offsetWidth > 0, "keyboard users can reach the action");
    if (mobile) { check.ok(button.offsetWidth >= 36 && button.offsetHeight >= 44); }
    const closed = scroll.nextElementSibling as HTMLElement;
    closed.style.transition = "none";
    const rows = (element: HTMLElement, count: number) => {
        element.innerHTML = `<ul class="b3-list" style="display:flex;flex-direction:column">${
            Array.from({length: count}, (_, index) => `<li class="b3-list-item">Document ${index}</li>`).join("")}</ul>`;
    };
    const scrolls = (element: HTMLElement) => element.scrollHeight > element.clientHeight + 1;
    const top = (element: HTMLElement) => element.getBoundingClientRect().top;
    const bottom = (element: HTMLElement) => element.getBoundingClientRect().bottom;
    const checkFooter = () => check.ok(Math.abs(bottom(panel) - bottom(closed)) <= 1, "closed notebooks stay at the bottom");

    rows(pinned, 40);
    rows(files, 40);
    check.equal(button.getAttribute("aria-label"), "Unfix");
    check.equal(button.querySelector("use").getAttribute("href"), "#iconPanelBottom");
    check.equal(pins.nextElementSibling, scroll);
    const fixedTop = top(heading);
    const fixedHeight = pinned.clientHeight;
    check.ok(fixedHeight > 0 && scrolls(scroll) && scrolls(pinned), "both long lists scroll independently");
    scroll.scrollTop = scroll.scrollHeight;
    check.equal(top(heading), fixedTop);
    check.equal(pinned.scrollTop, 0);
    pinned.scrollTop = pinned.scrollHeight;
    check.equal(top(heading), fixedTop);
    check.ok(bottom(pinned.querySelector("li:last-child")) <= bottom(pinned) + 1);
    check.ok(bottom(files.querySelector("li:last-child")) <= bottom(scroll) + 1);
    rows(files, 1);
    check.ok(pinned.clientHeight > fixedHeight, "short notebook list gives spare space to pins");
    checkFooter();
    rows(files, 40);
    rows(pinned, 1);
    check.ok(!scrolls(pinned) && pinned.clientHeight < fixedHeight, "a single pin uses only its own height");
    checkFooter();
    titleButton.click();
    check.ok(pinned.classList.contains("fn__none"));
    check.ok(top(scroll) >= bottom(heading), "the heading remains visible after collapse");
    pins.classList.add("fn__none");
    check.ok(top(scroll) <= fixedTop + 1, "no space reserved without pins");
    pins.classList.remove("fn__none");
    button.click();
    check.equal(fileTree[key], false);
    check.equal(button.getAttribute("aria-label"), "Fix");
    check.equal(button.querySelector("use").getAttribute("href"), "#iconPanelBottomDashed");
    check.equal(pins.nextElementSibling, files);
    check.ok(pinned.classList.contains("fn__none"), "layout button preserves collapse state");
    titleButton.click();
    check.ok(!pinned.classList.contains("fn__none"));
    button.click();
    check.equal(fileTree[key], true);
    check.equal(pins.nextElementSibling, scroll);
    button.click();
    rows(pinned, 40);
    scroll.scrollTop = 0;
    check.ok(top(files) > bottom(scroll), "long pinned content moves notebooks below the viewport");
    check.equal(scrolls(scroll), true);
    check.equal(scrolls(pinned), false);
    check.equal(scrolls(files), false);
    const position = scroll.scrollTop + bottom(pinned.querySelector("li:last-child")) - bottom(scroll);
    scroll.scrollTop = position;
    check.ok(Math.abs(bottom(pinned.querySelector("li:last-child")) - bottom(scroll)) <= 1, "the last pin scrolls into view");
    scroll.scrollTop = scroll.scrollHeight;
    check.ok(bottom(files.querySelector("li:last-child")) <= bottom(scroll) + 1, "the same scrollbar reaches the last notebook row");
    check.ok(bottom(pins.querySelector("[data-pin-heading]")) < top(scroll), "the pin heading scrolls with its rows");

    const expandedHeight = scroll.clientHeight;
    closed.style.height = "40%";
    check.ok(scroll.clientHeight < expandedHeight, "expanding closed notebooks reduces the space above");
    checkFooter();
    closed.style.height = mobile ? "42px" : "30px";

    scroll.scrollTop = 0;
    pinned.classList.add("fn__none");
    check.ok(top(files) < bottom(scroll), "collapsing pins brings notebooks into view");
    check.ok(pins.clientHeight <= 55, "collapsed pins only show the heading");
    pins.classList.add("fn__none");
    check.ok(top(files) - top(scroll) <= 2, "notebooks start at the top without pins");
    checkFooter();

    files.style.width = mobile ? "300px" : "232px";
    files.innerHTML = `<ul class="b3-list b3-list--background" role="tree">
<li data-tree-key="doc" style="--file-tree-depth:4" class="b3-list-item file-tree__row${mobile ? "" : " b3-list-item--hide-action"}">
<span class="b3-list-item__toggle"><svg class="b3-list-item__arrow"></svg></span><span class="b3-list-item__icon"></span>
<span class="b3-list-item__text">A long document title in a nested directory</span>
<span class="b3-list-item__action"><svg></svg></span><span class="b3-list-item__action"><svg></svg></span></li></ul>`;
    const row = files.querySelector("li");
    const title = row.querySelector<HTMLElement>(".b3-list-item__text");
    const width = title.clientWidth;
    check.ok(width >= (mobile ? 90 : 70), "deep titles keep readable space in narrow panels: " + width);
    pins.classList.remove("fn__none");
    pinned.classList.remove("fn__none");
    pinned.style.width = files.style.width;
    pinned.innerHTML = files.innerHTML;
    check.equal(pinned.querySelector(".b3-list-item__text").clientWidth, width, "pinned and ordinary documents use the same indent");
    row.classList.remove("b3-list-item--hide-action");
    if (mobile) {
        check.equal(title.clientWidth, width, "mobile actions remain visible");
    } else {
        check.ok(title.clientWidth < width, "hidden desktop actions leave their space to the document name");
        check.ok(title.clientWidth >= 70, "the title remains readable with both actions visible");
    }
    row.style.setProperty("--file-tree-depth", "30");
    check.ok(title.clientWidth > 0 && row.scrollWidth <= row.clientWidth + 1, "deep rows do not push actions outside the panel");

    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pinTitle = pinned.querySelector<HTMLElement>(".b3-list-item__text");
    await settle();
    for (const label of [title, pinTitle]) {
        check.ok(label.scrollWidth > label.clientWidth);
        check.equal(getComputedStyle(label).textOverflow, "clip");
        check.equal(getComputedStyle(label).overflowX, mobile ? "auto" : "hidden");
        check.notEqual(getComputedStyle(label).maskImage, "none", "long titles fade");
    }
    const height = row.offsetHeight;
    if (mobile) {
        const action = row.querySelector(".b3-list-item__action");
        const left = action.getBoundingClientRect().left;
        const startMask = getComputedStyle(title).maskImage;
        title.scrollLeft = 30;
        await settle();
        check.equal(getComputedStyle(title).maskImage, startMask);
        title.scrollLeft = title.scrollWidth;
        await settle();
        check.ok(title.scrollLeft > 30);
        check.equal(getComputedStyle(title).maskImage, "none", "the last character is visible at the end");
        check.equal(action.getBoundingClientRect().left, left);
        check.equal(pinTitle.scrollLeft, 0);
    }
    title.textContent = "短标题";
    pinned.style.width = "740px";
    await settle();
    check.equal(getComputedStyle(title).maskImage, "none", "renaming restores the entire short title");
    check.equal(getComputedStyle(pinTitle).maskImage, "none", "widening restores the entire pinned title");
    check.equal(row.offsetHeight, height);
};

test("desktop and mobile document panels support fixed and scrolling pinned sections", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && !process.env.SIYUAN_ELECTRON_HEADLESS,
    timeout: 30000,
}, async () => {
    const pinned = transpileModule(readFileSync(resolve(__dirname, "PinnedDocs.ts"), "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const layouts = [false, true].map(mobile => {
        const source = readFileSync(resolve(__dirname, mobile ? "../../mobile/dock/MobileFiles.ts" : "Files.ts"), "utf8");
        const sections = source.match(/<div class="fn__flex-1" data-file-tree-scroll>[\s\S]*?<\/ul>\r?\n<\/ul>/)[0]
            .replace("${window.siyuan.languages.closeNotebook}", "Closed notebooks");
        const content = `<div style="height:40px;flex-shrink:0"></div>${sections}`;
        const markup = mobile ? `<div class="side-panel"><div class="b3-list--mobile" style="width:340px;height:620px">
            <div class="fn__flex-column" data-type="sidebar-file">${content}</div></div></div>` :
            `<div class="file-tree fn__flex-column" style="width:220px;height:380px;min-height:0">${content}</div>`;
        const css = compile(resolve(__dirname, `../../assets/scss/${mobile ? "mobile" : "base"}.scss`),
            {logger: {warn() {}, debug() {}}}).css;
        return {markup, css, mobile};
    });
    const directory = mkdtempSync(resolve(tmpdir(), "siyuan-pinned-docs-layout-"));
    const script = resolve(directory, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(resolve(directory, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show:false, width:800, height:800,
        webPreferences:{nodeIntegration:true, contextIsolation:false, backgroundThrottling:false, offscreen:true}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        for (const {markup, css, mobile} of ${JSON.stringify(layouts)}) {
            const failure = await win.webContents.executeJavaScript("document.head.innerHTML = '<style>' + " + JSON.stringify(css) + " + '</style>';" +
                "(async () => { const __name = value => value; try { await (" + ${JSON.stringify(checkLayout.toString())} + ")(" +
                JSON.stringify(markup) + "," + mobile + "," + JSON.stringify(${JSON.stringify(pinned)}) + "); } catch (error) { return error.stack; } })()");
            if (failure) throw new Error((mobile ? "Mobile: " : "Desktop: ") + failure);
        }
        win.destroy(); app.exit(0);
    } catch (error) { console.error(error); win.destroy(); app.exit(1); }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const args = process.env.SIYUAN_ELECTRON_HEADLESS ? ["--ozone-platform=headless", script] : [script];
        await promisify(execFile)(require("electron") as unknown as string, args,
            {env, windowsHide: true, timeout: 25000});
    } finally {
        rmSync(directory, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    }
});
