const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

if (process.versions.electron && process.type === "browser") {
    const {app, BrowserWindow} = require("electron");
    app.setPath("userData", process.argv[2]);
    app.disableHardwareAcceleration();
    app.whenReady().then(async () => {
        const win = new BrowserWindow({show: false, width: 500, height: 400,
            webPreferences: {nodeIntegration: true, contextIsolation: false, backgroundThrottling: false}});
        try {
            win.webContents.on("console-message", event => { if (event.level === "error") console.error(event.message); });
            await win.loadURL("about:blank");
            win.webContents.debugger.attach("1.3");
            await win.webContents.debugger.sendCommand("Page.enable");
            const streaks = ["original", "left", "inward", "right"];
            const drawings = ["pen", "links", "ink", "pixels", "origami", "orbit", "ridges"];
            const variants = [...streaks, ...drawings];
            for (const page of ["electron/static/boot.html", "appearance/boot/index.html"]) {
                const frames = new Set();
                for (const [index, name] of variants.entries()) {
                    // 隐藏窗口可能限帧。手动推进绘制回调，浏览器动画仍使用真实的时间轴和完成事件。
                    const script = `let calls = 0; Math.random = () => calls++ === 0 ? ${(index + 0.5) / variants.length} : 0.5;
                        let id = 0;
                        const callbacks = new Map();
                        window.requestAnimationFrame = callback => { callbacks.set(++id, callback); return id; };
                        window.cancelAnimationFrame = key => callbacks.delete(key);
                        // 提高画布采样率，避免细线只有抗锯齿边缘像素。
                        Object.defineProperty(window, "devicePixelRatio", {value: 3});
                        window.advanceFrame = () => {
                            const pending = [...callbacks.values()];
                            callbacks.clear();
                            pending.forEach(callback => callback(performance.now()));
                        };
                        window.fetch = () => new Promise(() => {});
                        window.sources = [];
                        window.EventSource = class { constructor() { window.sources.push(this); } close() {} };`;
                    const injection = await win.webContents.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", {source: script});
                    win.webContents.setUserAgent(page.startsWith("appearance/") ? "Mozilla/5.0 Chrome/130.0" : "Mozilla/5.0 Electron/44.0");
                    await win.loadFile(path.join(__dirname, "..", page), {query: {v: "test", lang: "en"}});
                    const result = await win.webContents.executeJavaScript(`(async () => {
                        window.advanceFrame();
                        window.advanceFrame();
                        const svg = document.querySelector("#bg svg");
                        const lines = [...svg.querySelectorAll(".streak")];
                        const samples = lines.map(line => ({x: +line.getAttribute("x2"),
                            delay: parseFloat(line.style.getPropertyValue("--fall-delay")),
                            angle: parseFloat(line.style.getPropertyValue("--fall-end"))})).sort((a, b) => a.x - b.x);
                        const animations = svg.getAnimations({subtree: true});
                        const maskCount = svg.querySelectorAll(".boot-reveal").length;
                        const started = svg.classList.contains("started");
                        const canvas = document.querySelector("#bg canvas");
                        let drawing;
                        if (canvas) {
                            const animation = animations[0];
                            const drawAt = time => {
                                animation.currentTime = time;
                                window.advanceFrame();
                                return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
                            };
                            const variant = svg.dataset.bootVariant;
                            const paper = ["origami", "orbit", "ridges"].includes(variant);
                            if (paper || ["pen", "links", "ink"].includes(variant)) {
                                // 折纸从首帧检查，墨滴在落下途中检查，描边和双链等两色都出现再检查。
                                const firstSample = paper ? 0 : variant === "ink" ? 250 : 500;
                                const colors = [...svg.querySelectorAll(".logo path")].map(path =>
                                    parseInt(path.getAttribute("fill").slice(1) + "ff", 16));
                                // 两种原色的绿色分量接近，混色边缘也不应超出上限，允许一档舍入误差。
                                const maxGreen = Math.max(...colors.map(color => (color >>> 16) & 255)) + 1;
                                for (const time of [firstSample, 750, 1500]) {
                                    const missing = new Set(colors);
                                    const rgba = new DataView(drawAt(time).buffer);
                                    for (let i = 0; i < rgba.byteLength; i += 4) {
                                        if (rgba.getUint8(i + 3) === 255 && rgba.getUint8(i + 1) > maxGreen) {
                                            throw new Error("Unexpected highlight in " + variant + " at " + time + "ms");
                                        }
                                        missing.delete(rgba.getUint32(i));
                                    }
                                    if (missing.size) throw new Error("Missing logo colors in " + variant + " at " + time + "ms");
                                }
                            }
                            const data = drawAt(1000);
                            const bounds = canvas.getBoundingClientRect();
                            const logo = svg.getBoundingClientRect();
                            const pixels = new Uint32Array(data.buffer);
                            const signature = pixels.reduce((hash, pixel) => Math.imul(hash ^ pixel, 16777619), 2166136261);
                            applyBootAppearanceOfficialUI({showLogo: false});
                            const hidden = !canvas.getClientRects().length && !svg.getClientRects().length;
                            applyBootAppearanceOfficialUI({showLogo: true});
                            drawing = {signature, hidden, painted: pixels.some(pixel => pixel !== 0),
                                centered: Math.abs(bounds.x + bounds.width / 2 - logo.x - logo.width / 2) < 1 &&
                                    Math.abs(bounds.y + bounds.height / 2 - logo.y - logo.height / 2) < 1};
                        }
                        if (window.sources.length) window.sources[window.sources.length - 1].onmessage({data: JSON.stringify({progress:100,details:"ready"})});
                        const accelerated = animations.length > 0 && animations.every(a => a.playbackRate > 1);
                        animations.forEach(a => a.finish());
                        if (canvas) {
                            await animations[0].finished;
                            drawing.cleaned = !canvas.isConnected && getComputedStyle(svg).opacity === "1";
                        }
                        return {drawing, variant: svg.dataset.bootVariant, count: lines.length, maskCount, started, accelerated,
                            finalOpacity: getComputedStyle(svg.querySelector(".logo path")).opacity,
                            finalMask: svg.querySelector(".boot-reveal-base") && getComputedStyle(svg.querySelector(".boot-reveal-base")).opacity,
                            samples: [samples[0], samples[Math.floor(samples.length / 2)], samples[samples.length - 1]]};
                    })()`);
                    assert.equal(result.variant, name, page);
                    assert.equal(result.count, drawings.includes(name) ? 0 : 128, `${page}/${name}`);
                    assert.equal(result.started, true, `${page}/${name}`);
                    assert.equal(result.finalOpacity, "1", `${page}/${name}`);
                    assert.equal(result.accelerated, true, `${page}/${name}: fast completion`);
                    if (drawings.includes(name)) {
                        const {signature, ...checks} = result.drawing;
                        assert.deepEqual(checks, {hidden: true, painted: true, centered: true, cleaned: true}, `${page}/${name}`);
                        assert.equal(result.maskCount, 0);
                        frames.add(signature);
                    } else if (name !== "original") {
                        assert.equal(result.maskCount, 128, `${page}/${name}`);
                        assert.equal(result.finalMask, "1", `${page}/${name}`);
                        const [left, middle, right] = result.samples;
                        if (name === "left") assert.ok(left.delay < right.delay && left.angle === 90 && right.angle === 90);
                        if (name === "right") assert.ok(left.delay > right.delay && left.angle === -90 && right.angle === -90);
                        if (name === "inward") assert.ok(left.delay < middle.delay && right.delay < middle.delay && left.angle === 90 && right.angle === -90);
                    }
                    await win.webContents.debugger.sendCommand("Page.removeScriptToEvaluateOnNewDocument", {identifier: injection.identifier});
                }
                assert.equal(frames.size, drawings.length, `${page}: distinct mid-animation frames`);
            }
            console.log("Boot animation variants and fast completion passed");
            win.destroy(); app.exit(0);
        } catch (error) {
            console.error(error); win.destroy(); app.exit(1);
        }
    }).catch(error => { console.error(error); app.exit(1); });
} else {
    require("node:test").test("boot pages select all eleven animations and finish them when startup completes", {timeout: 60000}, async () => {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-boot-variants-"));
        const env = {...process.env}; delete env.ELECTRON_RUN_AS_NODE;
        try {
            const {stdout} = await require("node:util").promisify(require("node:child_process").execFile)(
                require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 55000});
            assert.match(stdout, /Boot animation variants and fast completion passed/);
        } finally {
            assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
}
