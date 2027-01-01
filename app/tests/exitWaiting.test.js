const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");

const createExitDialog = (sources, languages, mobile) => {
    const load = (source, dependencies) => {
        const exports = {};
        new Function("require", "exports", source)(name => dependencies[name] || {}, exports);
        return exports;
    };
    window.siyuan = {languages, storage: {}, dialogs: [], zIndex: 1,
        menus: {menu: {element: document.createElement("div")}}};
    const escapeHtml = value => {
        const span = document.createElement("span");
        span.textContent = value;
        return span.innerHTML;
    };
    const progress = load(sources.progress, {"../util/escape": {escapeHtml}});
    const message = load(sources.message, {
        "../util/genID": {genUUID: () => "message-test"},
        "../constants": {Constants: {SIYUAN_VERSION: "test", TIMEOUT_INPUT: 0}},
        "../util/hostCapabilities": {getHostCapabilities: () => ({remoteKernel: false})},
        "./progress": progress,
    });
    document.body.insertAdjacentHTML("beforeend", '<div id="message"><div></div></div>');
    window.showExitMessage = message.showMessage;
    const {Dialog} = load(sources.dialog, {
        "../menus/overlayOwnership": load(sources.overlayOwnership, {}),
        "../util/genID": {genUUID: () => "exit-test"},
        "../util/zIndex": {isAbove: () => false},
        "./moveResize": {moveResize() {}},
        "../util/functions": {isMobile: () => mobile},
        "../constants": {Constants: {TIMEOUT_DBLCLICK: 0}},
        "../block/panelOwnership": {destroyDialogBlockPanels() {}, getDialogBlockPanel() {}},
        "./anchoredInput": {getAnchoredInputMask() {}},
    });
    const mobileRuntime = new Function("Dialog", "mobile", "return " + sources.mobileRuntime)(Dialog, mobile);
    window.exitRequests = [];
    const {requestSystemExit, updateExitProgressStatus} = load(sources.exit, {
        "../util/functions": {isMobile: () => mobile},
        "./adaptiveDialog": mobileRuntime,
        "./progress": progress,
        "../util/fetch": {fetchSyncPost: (url, options, _callback, _showError, signal) => new Promise((resolve, reject) => {
            window.exitRequests.push({url, force: options.force});
            signal?.addEventListener("abort", () => reject(signal.reason), {once: true});
            window.finishExit = resolve;
            window.failExit = reject;
        })},
        "../util/fetchTimeout": {withFetchTimeout: (request, signal) => request(signal)},
        "../util/escape": {escapeHtml},
        "../util/hostCapabilities": {sanitizeKernelHTML: escapeHtml},
    });
    window.updateExitProgressStatus = updateExitProgressStatus;
    const schedule = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => {
        if (delay === 12000) window.offerExitSync = callback;
        return schedule(callback, delay, ...args);
    };
    window.exitResult = requestSystemExit({force: false, setCurrentWorkspace: true}, response => {
        window.exitResponse = response;
    });
    window.setTimeout = schedule;
};

if (process.versions.electron && process.type === "browser") {
    const {app, BrowserWindow, nativeTheme} = require("electron");
    app.disableHardwareAcceleration();
    app.setPath("userData", process.argv[2]);
    app.on("window-all-closed", () => {});
    app.whenReady().then(async () => {
        const watchdog = setTimeout(() => app.exit(1), 45000);
        const root = path.join(__dirname, "..");
        const ts = require("../src/testSupport/typescript.mts");
        const sources = Object.fromEntries(Object.entries({overlayOwnership: "menus/overlayOwnership.ts", dialog: "dialog/index.ts", exit: "dialog/exitRequest.ts", progress: "dialog/progress.ts", message: "dialog/message.ts"})
            .map(([key, file]) => [key, ts.transpileModule(fs.readFileSync(path.join(root, "src", file), "utf8"), {
                compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021},
            }).outputText]));
        sources.mobileRuntime = require("./fixtures/dialogRuntime.cjs").dialogRuntimeSource();
        const css = require("sass").compile(path.join(root, "src/assets/scss/base.scss"), {logger: {warn() {}, debug() {}}}).css;
        const mobileCSS = require("sass").compile(path.join(root, "src/assets/scss/mobile.scss"), {logger: {warn() {}, debug() {}}}).css;
        const icons = pathToFileURL(path.join(root, "appearance/icons/litheness/icon.js")).href;
        const languages = JSON.parse(fs.readFileSync(path.join(root, "appearance/langs/zh-CN.json"), "utf8"));
        for (const mode of ["light", "dark"]) {
            nativeTheme.themeSource = mode;
            const theme = fs.readFileSync(path.join(root, "appearance/themes", mode === "light" ? "daylight" : "midnight", "theme.css"), "utf8");
            for (const width of [360, 960]) {
                const win = new BrowserWindow({show: false, width, height: 640, webPreferences: {nodeIntegration: true, contextIsolation: false}});
                win.webContents.on("console-message", event => {
                    if (event.level === "error") console.error(event.message);
                });
                await win.loadFile(path.join(root, "electron/static/boot.html"), {query: {lang: "zh-CN", v: "test",
                    previousExitWaiting: languages.previousExitWaiting}});
                win.webContents.debugger.attach("1.3");
                await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
                    features: [{name: "prefers-reduced-motion", value: "no-preference"}],
                });
                const startup = await win.webContents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
                    logo: !!document.querySelector("#bg svg"), message: document.getElementById("details").textContent,
                    progress: document.getElementById("progress").style.width,
                    dialog: !!document.querySelector(".b3-dialog__loading"),
                    width: document.documentElement.scrollWidth, viewport: innerWidth, background: getComputedStyle(document.body).backgroundColor
                }))))`);
                assert.equal(startup.logo, true);
                assert.ok(parseFloat(startup.progress) >= 15);
                assert.equal(startup.dialog, false);
                assert.equal(startup.message, languages.previousExitWaiting);
                assert.ok(startup.width <= startup.viewport);
                assert.equal(startup.background, "rgb(30, 30, 30)");
                const capture = async name => {
                    if (process.env.SIYUAN_EXIT_WAIT_SCREENSHOTS) {
                        await win.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
                        fs.mkdirSync(process.env.SIYUAN_EXIT_WAIT_SCREENSHOTS, {recursive: true});
                        fs.writeFileSync(path.join(process.env.SIYUAN_EXIT_WAIT_SCREENSHOTS, `${name}-${mode}-${width}.png`),
                            (await win.webContents.capturePage()).toPNG());
                    }
                };
                await win.webContents.executeJavaScript("new Promise(resolve => setTimeout(resolve, 2200))");
                await capture("restart");
                const resumed = await win.webContents.executeJavaScript(`(() => {
                    const sources = [];
                    let appearanceRequests = 0;
                    window.EventSource = class {
                        constructor() { sources.push(this); }
                        close() { this.closed = true; }
                    };
                    window.fetch = () => { appearanceRequests++; return new Promise(() => {}); };
                    const url = location.href;
                    window.setPreviousExitWaiting("");
                    const booting = document.getElementById("details").textContent;
                    window.setPreviousExitWaiting(${JSON.stringify(languages.previousExitWaiting)});
                    sources[0].onmessage({data: JSON.stringify({progress: 100, details: "stale"})});
                    const waiting = document.getElementById("details").textContent;
                    const requestsWhileWaiting = appearanceRequests;
                    window.setPreviousExitWaiting("");
                    sources[1].onmessage({data: JSON.stringify({progress: 100, details: "ready"})});
                    return {booting, waiting, requestsWhileWaiting, appearanceRequests, sources: sources.length,
                        paused: sources[0].closed, completed: sources[1].closed,
                        details: document.getElementById("details").textContent,
                        progress: document.getElementById("progress").style.width, samePage: location.href === url};
                })()`);
                assert.equal(resumed.booting, "vtest Booting kernel...");
                assert.equal(resumed.waiting, languages.previousExitWaiting);
                assert.equal(resumed.requestsWhileWaiting, 1);
                assert.equal(resumed.appearanceRequests, 2);
                assert.equal(resumed.sources, 2);
                assert.equal(resumed.paused, true);
                assert.equal(resumed.completed, true);
                assert.equal(resumed.details, "ready");
                assert.equal(resumed.progress, "100%");
                assert.equal(resumed.samePage, true);
                const html = `<html data-theme-mode="${mode}"><head><style>${theme}\n${width === 360 ? mobileCSS : css}</style></head><body><script src="${icons}"></script></body></html>`;
                const file = path.join(process.argv[2], "dialog.html");
                fs.writeFileSync(file, html);
                await win.loadFile(file);
                await win.webContents.executeJavaScript(`(${createExitDialog.toString()})(${JSON.stringify(sources)}, ${JSON.stringify(languages)}, ${width === 360})`);
                await win.webContents.executeJavaScript("new Promise(resolve => setTimeout(resolve, 200))");
                const waiting = await win.webContents.executeJavaScript(`(() => {
                    const container = document.querySelector("#exitProgress .b3-dialog__loading");
                    const bounds = container.getBoundingClientRect();
                    const status = container.querySelector('[role="status"]');
                    const mask = document.querySelector(".b3-dialog__scrim");
                    const maskBounds = mask.getBoundingClientRect();
                    const segment = getComputedStyle(container.querySelector(".b3-dialog__progressbar"), "::before");
                    const key = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true});
                    document.body.dispatchEvent(key);
                    return {visible: bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth,
                        globalMask: maskBounds.left === 0 && maskBounds.top === 0 && maskBounds.width === innerWidth && maskBounds.height === innerHeight,
                        overflow: status.scrollWidth > status.clientWidth, text: status.textContent,
                        endless: segment.animationName === "b3-progress-slide" && segment.animationIterationCount === "infinite",
                        noDialog: !document.querySelector(".b3-dialog__container"), inputBlocked: key.defaultPrevented};
                })()`);
                assert.equal(waiting.visible, true);
                assert.equal(waiting.globalMask, true);
                assert.equal(waiting.overflow, false);
                assert.equal(waiting.endless, true);
                assert.equal(waiting.noDialog, true);
                assert.equal(waiting.inputBlocked, true);
                assert.ok(waiting.text.includes(languages.exitWaiting));
                const blur = await win.webContents.executeJavaScript(`(() => {
                    const mask = document.querySelector("#exitProgress .b3-dialog__scrim");
                    const animation = mask.getAnimations().find(item => item.animationName === "exit-progress-blur");
                    if (!animation) throw new Error("Exit backdrop must gradually blur");
                    animation.pause();
                    const samples = [0, 2500, 5000].map(time => {
                        animation.currentTime = time;
                        return parseFloat(getComputedStyle(mask).backdropFilter.match(/blur\\(([^)]+)\\)/)[1]);
                    });
                    const duration = animation.effect.getTiming().duration;
                    animation.finish();
                    return {samples, duration};
                })()`);
                assert.equal(blur.duration, 5000);
                assert.equal(blur.samples[0], 0);
                assert.ok(blur.samples[1] > 0 && blur.samples[1] < 8);
                assert.equal(blur.samples[2], 8);
                for (const feature of ["prefers-reduced-motion", "prefers-reduced-transparency", "forced-colors"]) {
                    await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
                        features: [{name: feature, value: feature === "forced-colors" ? "active" : "reduce"}],
                    });
                    const fallback = await win.webContents.executeJavaScript(`(() => {
                        const mask = document.querySelector("#exitProgress .b3-dialog__scrim");
                        return {animation: getComputedStyle(mask).animationName, backdrop: getComputedStyle(mask).backdropFilter};
                    })()`);
                    assert.equal(fallback.animation, "none");
                    if (feature === "prefers-reduced-motion") assert.match(fallback.backdrop, /blur\(8px\)/);
                    else assert.equal(fallback.backdrop, "none");
                }
                await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
                    features: [{name: "prefers-reduced-motion", value: "no-preference"}],
                });
                const merged = await win.webContents.executeJavaScript(`(() => {
                    window.showExitMessage(window.siyuan.languages._kernel[95]);
                    window.showExitMessage(window.siyuan.languages._kernel[81]);
                    const status = document.querySelector("#exitProgress .ft__breakword").textContent;
                    const duplicates = document.querySelectorAll(".b3-snackbar").length;
                    window.showExitMessage("Unrelated warning", 0, "error");
                    return {status, duplicates, error: document.querySelector(".b3-snackbar--error").textContent};
                })()`);
                assert.ok(merged.status.includes(languages.exitWaiting));
                assert.ok(merged.status.includes(languages._kernel[81]));
                assert.equal(merged.duplicates, 0);
                assert.ok(merged.error.includes("Unrelated warning"));
                const detail = "Uploading 2/10 <notes> " + "long-file-name-".repeat(30);
                const statusUpdate = await win.webContents.executeJavaScript(`(() => {
                    window.updateExitProgressStatus("Scanning files");
                    window.updateExitProgressStatus(${JSON.stringify(detail)});
                    const root = document.getElementById("exitProgress");
                    const status = root.querySelector('[data-type="status-message"]');
                    const bounds = root.querySelector(".b3-dialog__loading").getBoundingClientRect();
                    return {text: status.textContent, count: root.querySelectorAll('[data-type="status-message"]').length,
                        markup: status.querySelector("notes"), overflow: status.scrollWidth > status.clientWidth,
                        waiting: root.querySelector('[data-type="message"]').textContent,
                        visible: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight};
                })()`);
                assert.equal(statusUpdate.text, detail);
                assert.equal(statusUpdate.count, 1);
                assert.equal(statusUpdate.markup, null);
                assert.equal(statusUpdate.overflow, false);
                assert.equal(statusUpdate.visible, true);
                assert.ok(statusUpdate.waiting.includes(languages.exitWaiting));
                await capture("exit");
                await win.webContents.executeJavaScript("window.offerExitSync();");
                const afterAction = await win.webContents.executeJavaScript(`(() => {
                    const button = document.querySelector("#exitProgress button");
                    window.showExitMessage(window.siyuan.languages._kernel[81]);
                    window.updateExitProgressStatus("Uploading 3/10");
                    const description = document.getElementById(button.getAttribute("aria-describedby"));
                    return {text: document.querySelector('#exitProgress [data-type="status-message"]').textContent,
                        description: description.innerText, label: button.textContent,
                        sameButton: button === document.querySelector("#exitProgress button"),
                        focused: document.activeElement === button};
                })()`);
                assert.equal(afterAction.text, "Uploading 3/10");
                assert.equal(afterAction.description, languages.skipExitSyncTip);
                assert.equal(afterAction.label, languages.skipExitSync);
                assert.equal(afterAction.sameButton, true);
                assert.equal(afterAction.focused, true);
                await capture("exit-action");
                const cleanup = await win.webContents.executeJavaScript(`(async () => {
                    document.querySelector("#exitProgress button").click();
                    await new Promise(resolve => setTimeout(resolve, 0));
                    const root = document.getElementById("exitProgress");
                    return {requests: window.exitRequests, message: root?.innerText.trim(),
                        button: !!root?.querySelector("button"), dialog: !!document.querySelector(".b3-dialog__container")};
                })()`);
                assert.deepEqual(cleanup, {requests: [{url: "/api/system/exit", force: false},
                    {url: "/api/system/exit", force: true}], message: languages.exitWaiting, button: false, dialog: false});
                await capture("exit-cleanup");
                await win.webContents.executeJavaScript("window.failExit(new Error('offline')); window.exitResult;");
                await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
                    const deadline = performance.now() + 3000;
                    const wait = () => {
                        const container = document.querySelector('.b3-dialog__container');
                        if (container && getComputedStyle(container).visibility !== 'hidden' &&
                            !container.getAnimations().some(animation => animation.playState === 'running')) resolve();
                        else if (performance.now() > deadline) reject(new Error('Failure dialog finishes opening'));
                        else requestAnimationFrame(wait);
                    };
                    requestAnimationFrame(wait);
                })`);
                const failed = await win.webContents.executeJavaScript(`(() => {
                    const dialog = document.querySelector(".b3-dialog__container");
                    const buttons = [...dialog.querySelectorAll("button")];
                    const key = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true});
                    document.body.dispatchEvent(key);
                    return {count: buttons.length, focus: document.activeElement === buttons[1],
                        waiting: !!document.getElementById("exitProgress"), inputBlocked: key.defaultPrevented,
                        message: dialog.querySelector('[role="alert"]').textContent, response: window.exitResponse};
                })()`);
                assert.equal(failed.count, 2);
                assert.equal(failed.waiting, false);
                assert.equal(failed.inputBlocked, false);
                assert.equal(failed.focus, true);
                assert.equal(failed.message, languages.exitWaitFailed);
                assert.equal(failed.response, undefined);
                await win.webContents.executeJavaScript('window.updateExitProgressStatus("Late status");');
                assert.equal(await win.webContents.executeJavaScript('!!document.getElementById("exitProgress")'), false);
                await capture("failure");
                win.destroy();
            }
        }
        clearTimeout(watchdog);
        app.exit(0);
    }).catch(error => { console.error(error); app.exit(1); });
} else {
    const {test} = require("node:test");
    const {execFile} = require("node:child_process");
    const {promisify} = require("node:util");
    test("exit gradually blurs with accessible fallbacks and boot resumes in light, dark and narrow layouts", {timeout: 60000}, async () => {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-exit-wait-test-"));
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        try {
            await promisify(execFile)(require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 55000});
        } finally {
            const relative = path.relative(os.tmpdir(), profile);
            assert.ok(!relative.startsWith("..") && !path.isAbsolute(relative) && relative.startsWith("siyuan-exit-wait-test-"));
            fs.rmSync(profile, {recursive: true, force: true});
        }
    });
}
