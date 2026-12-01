import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "typescript";
import {compile} from "sass";

const browserCase = async (source: string, regionSource: string, css: string) => {
    const style = document.createElement("style");
    style.textContent = css + ".card__v2-image-preview-scroll{flex:none;width:600px;height:440px}" +
        ".fn__none{display:none!important}.block__icon svg{width:14px;height:14px}";
    document.head.appendChild(style);
    const fixture = document.createElement("div");
    fixture.className = "card__v2-session";
    fixture.innerHTML = '<div class="card__block" style="width:400px;height:280px"><span class="card__v2-image-occlusion">' +
        '<img><span data-shape-id="target"></span><span data-shape-id="other"></span></span></div>';
    document.body.appendChild(fixture);
    const layer = fixture.querySelector<HTMLElement>(".card__v2-image-occlusion");
    const img = layer.querySelector("img");
    const bitmap = document.createElement("canvas");
    bitmap.width = 240;
    bitmap.height = 180;
    img.src = bitmap.toDataURL();
    await img.decode();
    class Dialog {
        element = document.createElement("div");
        constructor(private options: {content: string; destroyCallback: () => void}) {
            this.element.innerHTML = options.content;
            document.body.appendChild(this.element);
        }
        destroy() {
            this.element.remove();
            this.options.destroyCallback();
        }
    }
    const exports = {};
    const regionExports = {};
    const preferences: unknown[] = [];
    new Function("exports", regionSource)(regionExports);
    new Function("exports", "require", source)(exports, (path: string) => {
        if (path.includes("adaptiveDialog")) {
            return {AdaptiveDialog: Dialog};
        }
        if (path.endsWith("constants")) {
            return {Constants: {LOCAL_FLASHCARD: "local-flashcard"}};
        }
        if (path.endsWith("compatibility")) {
            return {setStorageVal: (_key: string, value: unknown) => { preferences.push(value); }};
        }
        return path.includes("flashcardV2ImageRegion") ? regionExports : {escapeAttr: (value: string) => value};
    });
    const {bindFlashcardV2ImageViewport} = exports as typeof import("./flashcardV2ImageViewport");
    const view = bindFlashcardV2ImageViewport(layer, img, {left: .2, top: .25, right: .35, bottom: .4});
    const inline = fixture.querySelector<HTMLElement>(".card__v2-image-review-scroll");
    const initialFit = inline.style.getPropertyValue("--card-image-height");
    view.controls.querySelector<HTMLButtonElement>('[data-zoom="auto"]').click();
    const autoFocused = inline.hasAttribute("data-image-focused");
    img.click();
    const fullscreen = document.querySelector(".card__v2-image-preview-scroll");
    const maskedClone = Array.from(fullscreen.querySelectorAll<HTMLElement>("[data-shape-id]"), el => el.dataset.shapeId);
    const originalStillMounted = layer.contains(img);
    view.destroy();
    const closed = !document.querySelector(".card__v2-image-preview-scroll");

    inline.replaceWith(layer);
    view.controls.remove();
    const cropped = bindFlashcardV2ImageViewport(layer, img, {left: .2, top: .25, right: .35, bottom: .4},
        {x: .1, y: .2, width: .5, height: .5});
    const frame = layer.parentElement;
    const clip = getComputedStyle(frame).overflow;
    const inReview = [frame.offsetWidth, frame.offsetHeight, layer.offsetLeft, layer.offsetTop];
    cropped.controls.querySelector<HTMLButtonElement>('[data-zoom="open"]').click();
    const preview = document.querySelector(".card__v2-image-preview-scroll");
    await preview.querySelector("img").decode();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const previewFrame = preview.querySelector<HTMLElement>(".card__v2-image-review-region");
    const enlarged = [previewFrame.offsetWidth, previewFrame.offsetHeight, preview.querySelectorAll("[data-shape-id]").length];
    document.querySelector<HTMLButtonElement>('[data-zoom="in"]').click();
    const zoomed = [previewFrame.offsetWidth, previewFrame.offsetHeight];
    cropped.destroy();

    frame.parentElement.replaceWith(layer);
    cropped.controls.remove();
    const originalMask = layer.querySelector('[data-shape-id="target"]');
    const face = document.createElement("div");
    fixture.style.width = "432px";
    face.setAttribute("data-flashcard-face", "");
    layer.before(face);
    const answer = document.createElement("div");
    answer.style.height = "48px";
    face.append(layer, answer);
    const card = face.parentElement;
    card.style.padding = "16px";
    let fullscreenRequests = 0;
    let reviewFullscreen = false;
    const review = {openFullscreen: () => {
        fullscreenRequests++;
        if (reviewFullscreen) { return false; }
        reviewFullscreen = true;
        return true;
    }};
    const live = bindFlashcardV2ImageViewport(layer, img, undefined, undefined, review);
    const liveViewport = layer.parentElement;
    const answerFits = answer.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom - 16;
    const liveMaskRetained = liveViewport.querySelector('[data-shape-id="target"]') === originalMask &&
        !document.querySelector(".card__v2-image-preview-scroll");
    img.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, pointerId: 1, clientX: 0, clientY: 0}));
    img.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, pointerId: 1, clientX: 8, clientY: 0}));
    img.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 1}));
    img.click();
    const draggedDoesNotRequestFullscreen = fullscreenRequests === 0;
    const beforeZoom = img.offsetWidth;
    liveViewport.dispatchEvent(new WheelEvent("wheel", {bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120}));
    live.controls.querySelector<HTMLButtonElement>('[data-zoom="in"]').click();
    const liveZoomed = img.offsetWidth > beforeZoom && liveViewport.hasAttribute("data-image-zoomed");
    img.click();
    const zoomedDoesNotRequestFullscreen = fullscreenRequests === 0;
    live.controls.querySelector<HTMLButtonElement>('[data-zoom="fit"]').click();
    img.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, pointerId: 2}));
    img.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 2}));
    img.click();
    const fitOpensFullscreen = reviewFullscreen && fullscreenRequests === 1 && document.activeElement === liveViewport;
    const hasOnlyZoomControls = live.controls.querySelectorAll("[data-zoom]").length === 3;
    answer.style.height = "400px";
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const minimumHeight = liveViewport.clientHeight;
    live.destroy();

    const target = {left: .2, top: .25, right: .35, bottom: .4};
    const startReview = () => {
        const surface = document.createElement("div");
        surface.className = "card__v2-session";
        surface.innerHTML = '<div class="card__block" style="width:400px;height:280px"></div>';
        document.body.append(surface);
        const clonedLayer = layer.cloneNode(true) as HTMLElement;
        surface.firstElementChild.append(clonedLayer);
        return {surface, view: bindFlashcardV2ImageViewport(clonedLayer, clonedLayer.querySelector("img"), target,
            undefined, {openFullscreen: () => false})};
    };
    const firstReview = startReview();
    const toggle = (entry: ReturnType<typeof startReview>) => entry.view.controls.querySelector<HTMLButtonElement>('[data-zoom="auto"]');
    const firstDefault = toggle(firstReview).getAttribute("aria-pressed");
    toggle(firstReview).click();
    firstReview.view.destroy();
    firstReview.surface.remove();
    const secondReview = startReview();
    const nextDefault = toggle(secondReview).getAttribute("aria-pressed");
    toggle(secondReview).click();
    secondReview.view.destroy();
    secondReview.surface.remove();
    return {initialFit, autoFocused, maskedClone, originalStillMounted, closed, clip, inReview, enlarged, zoomed,
        answerFits, liveMaskRetained, liveZoomed, draggedDoesNotRequestFullscreen, zoomedDoesNotRequestFullscreen, fitOpensFullscreen, hasOnlyZoomControls, minimumHeight, firstDefault, nextDefault, preferences};
};

test("the enlarged review image preserves both masks and the group crop", async () => {
    const path = mkdtempSync(join(tmpdir(), "siyuan-mask-viewport-"));
    try {
        const source = transpileModule(readFileSync("src/card/flashcardV2ImageViewport.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const regionSource = transpileModule(readFileSync("src/card/flashcardV2ImageRegion.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText;
        const css = compile("src/assets/scss/business/_card.scss").css;
        const lang = {zoomIn: "Zoom in", zoomOut: "Zoom out", fitImage: "Fit image",
            flashcardFocusImageMask: "Focus current mask", flashcardImageOcclusion: "Image occlusion"};
        const command = "const __name = value => value; window.siyuan={storage:{'local-flashcard':{fullscreen:true}},languages:" + JSON.stringify(lang) + "};(" + browserCase.toString() +
            ")(" + [source, regionSource, css].map(value => JSON.stringify(value)).join(",") + ");";
        const script = join(path, "viewport.cjs");
        writeFileSync(script, "const {app,BrowserWindow}=require('electron');" +
            "app.setPath('userData'," + JSON.stringify(join(path, "profile")) + ");" +
            "app.commandLine.appendSwitch('disable-gpu');app.whenReady().then(async()=>{" +
            "const win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false}});" +
            "try {await win.loadURL('data:text/html,<html><body></body></html>');" +
            "const result=await win.webContents.executeJavaScript(" + JSON.stringify(command) + ");" +
            "console.log('VIEWPORT_RESULT='+JSON.stringify(result));app.exit(0);" +
            "} catch(error){console.error(error);app.exit(1);}});", "utf8");
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        const {stdout} = await promisify(execFile)(require("electron"), [script], {env, windowsHide: true, timeout: 30000});
        const match = stdout.match(/VIEWPORT_RESULT=(.*)/);
        assert.ok(match, stdout);
        const result = JSON.parse(match[1]);
        assert.match(result.initialFit, /^\d+px$/);
        assert.equal(result.autoFocused, true);
        assert.deepEqual(result.maskedClone, ["target", "other"]);
        assert.equal(result.originalStillMounted, true);
        assert.equal(result.closed, true);
        assert.equal(result.clip, "hidden");
        assert.deepEqual(result.inReview, [120, 90, -24, -36]);
        assert.deepEqual(result.enlarged, [120, 90, 2]);
        assert.deepEqual(result.zoomed, [180, 135]);
        assert.equal(result.answerFits, true);
        assert.equal(result.liveMaskRetained, true);
        assert.equal(result.liveZoomed, true);
        assert.equal(result.draggedDoesNotRequestFullscreen, true);
        assert.equal(result.zoomedDoesNotRequestFullscreen, true);
        assert.equal(result.fitOpensFullscreen, true);
        assert.equal(result.hasOnlyZoomControls, true);
        assert.equal(result.minimumHeight, 96);
        assert.equal(result.firstDefault, "false");
        assert.equal(result.nextDefault, "true");
        assert.deepEqual(result.preferences, [{fullscreen: true, focusImageMask: true}, {fullscreen: true, focusImageMask: false}]);
    } finally {
        rmSync(path, {recursive: true, force: true});
    }
});
