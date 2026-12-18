import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compileString} from "sass";
import {createSourceFile, isIfStatement, ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

const browserCases = async (source: string, resizeSource: string, luteSource: string, css: string,
                            bridgeSource: string, coreSource: string, selectionSource: string, touchMode: boolean,
                            displaySource: string) => {
    const check: typeof assert = require("node:assert/strict");
    check.equal(matchMedia("(hover: none) and (pointer: coarse)").matches, touchMode,
        "the test exercises the requested input mode");
    new Function(luteSource)();
    const lute = Lute.New();
    const api = new Function(source + "\nreturn {bindImageResize, getImageResizeWidth};")() as typeof import("./imageResize");
    const style = document.createElement("style");
    style.textContent = css + `
        body { margin: 24px; }
        :root { --b3-theme-on-surface-light: #888; --b3-theme-on-surface: #555; --b3-theme-primary: #4285f4; }
        .protyle-wysiwyg { width: min(600px, calc(100vw - 48px)); font-size: 24px; }
    `;
    document.head.appendChild(style);
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    root.dataset.readonly = "false";
    document.body.appendChild(root);
    const dispose = api.bindImageResize(root);
    const urls = new Map<string, string>();
    const imageURL = (width: number) => {
        const height = width / 2;
        const key = `${width}x${height}`;
        if (!urls.has(key)) {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            context.fillStyle = "#6495ed";
            context.fillRect(0, 0, width, height);
            urls.set(key, canvas.toDataURL());
        }
        return urls.get(key);
    };
    const url = imageURL(200);
    const settle = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    {
        const editor = {displayImgName: false, displayImgTitleAbove: false, displayImgAlt: true};
        Object.assign(window, {siyuan: {config: {editor}, languages: {title: "Title", rename: "Rename"}}});
        const renderDisplay = new Function("getAssetName", "getAssetExtension", displaySource +
            "\nreturn renderImageDisplay;")(() => "sample", () => ".png") as typeof import("./imageDisplay").renderImageDisplay;
        for (const [path, align] of [["assets/sample.png", "center"], ["https://example.invalid/sample.png", "left"]]) {
            const captionText = "A long image title that wraps without widening the image or covering its controls";
            root.innerHTML = lute.Md2BlockDOM(`![description](${path} "${captionText}")`);
            const image = root.querySelector<HTMLImageElement>("img");
            image.loading = "eager";
            image.src = url;
            const container = image.parentElement;
            container.style.textAlign = align;
            if (!container.querySelector(".img__net") && path.startsWith("https:")) {
                image.after(Object.assign(document.createElement("span"), {className: "img__net"}));
            }
            const title = container.querySelector<HTMLElement>(".protyle-action__title");
            await image.decode();
            await settle();
            const original = lute.BlockDOM2StdMd(root.innerHTML);
            const rect = () => image.getBoundingClientRect();
            for (const [preferAbove, showName, expectedAbove] of [
                [false, false, false], [true, false, true], [true, true, false], [true, false, true], [false, false, false],
            ]) {
                editor.displayImgTitleAbove = preferAbove;
                editor.displayImgName = showName;
                renderDisplay(root);
                renderDisplay(root);
                await settle();
                await settle();
                const titleRect = title.getBoundingClientRect();
                const frame = container.querySelector(".protyle-image-resize");
                const mode = `${path} titleAbove=${expectedAbove} fileName=${showName} touch=${touchMode}`;
                check.ok(Math.abs(frame.getBoundingClientRect().top - rect().top) <= 1,
                    `${mode}: frame top ${frame.getBoundingClientRect().top}, image top ${rect().top}, offset ${image.offsetTop}, ` +
                    `style ${frame.getAttribute("style")}, margin ${getComputedStyle(frame).marginTop}`);
                check.ok(Math.abs(frame.getBoundingClientRect().bottom - rect().bottom) <= 1, `${mode}: frame bottom`);
                check.equal(getComputedStyle(title).textAlign, align);
                check.equal(titleRect.width, rect().width, `${mode}: title width`);
                check.equal(title.classList.contains("protyle-image-title--above"), expectedAbove);
                check.ok(expectedAbove ? titleRect.bottom <= rect().top : titleRect.top >= rect().bottom);
                const filename = container.querySelector(".img__name");
                check.equal(!!filename, showName && path.startsWith("assets/"));
                if (filename) check.ok(filename.getBoundingClientRect().bottom <= rect().top);
                const alt = container.querySelector<HTMLElement>(".img__alt");
                check.ok(alt.getBoundingClientRect().top >= rect().bottom);
                check.equal(alt.classList.contains("protyle-image-caption"), expectedAbove);
                const hit = document.elementFromPoint(titleRect.left + 10, titleRect.top + 8);
                check.equal(hit.closest(".protyle-action__title"), title);
                if (expectedAbove) {
                    container.querySelectorAll<HTMLElement>(".protyle-icons, .img__net").forEach(control => {
                        if (getComputedStyle(control).display !== "none") {
                            check.ok(Math.abs(control.getBoundingClientRect().top - rect().top - 4) <= 1,
                                `the image overlay follows the image: ${control.className}`);
                        }
                    });
                }
                check.equal(lute.BlockDOM2StdMd(root.innerHTML), original, "the title position is not stored in the note");
            }
        }
    }
    {
        const batch = document.createElement("div");
        batch.className = "protyle-wysiwyg";
        batch.innerHTML = lute.Md2BlockDOM(Array.from({length: 24}, () => "![batch](assets/sample.png)").join("\n\n"));
        document.body.append(batch);
        let measuring = true;
        let reads = 0;
        batch.querySelectorAll("img").forEach(image => {
            for (const property of ["clientWidth", "clientHeight", "offsetLeft", "offsetTop"]) {
                const getter = Object.getOwnPropertyDescriptor(
                    property.startsWith("client") ? Element.prototype : HTMLElement.prototype, property).get;
                Object.defineProperty(image, property, {get() {
                    if (measuring) {
                        reads++;
                        check.equal(batch.querySelector(".protyle-image-resize[style]"), null,
                            "all image geometry is read before any frame receives positioning styles");
                    }
                    return getter.call(this);
                }});
            }
        });
        const stop = api.bindImageResize(batch);
        check.equal(reads, 0, "initializing image controls defers layout reads");
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        measuring = false;
        check.equal(reads, 24 * 4, "each image is measured once in the batch");
        check.equal(batch.querySelectorAll(".protyle-image-resize[style]").length, 24);
        let initializations = 0;
        let configurations = 0;
        batch.querySelectorAll("img").forEach(image => {
            const classes = image.parentElement.classList;
            const add = classes.add.bind(classes);
            classes.add = (...tokens: string[]) => {
                if (tokens.includes("protyle-image-container")) {
                    configurations++;
                }
                add(...tokens);
            };
        });
        const editable = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "contentEditable");
        batch.querySelectorAll<HTMLElement>(".protyle-image-resize").forEach(frame => {
            Object.defineProperty(frame, "contentEditable", {
                get: () => editable.get.call(frame),
                set: value => {
                    initializations++;
                    editable.set.call(frame, value);
                },
            });
        });
        batch.querySelectorAll(".img > span").forEach(container => {
            for (let i = 0; i < 4; i++) {
                container.append(document.createTextNode(" "));
            }
        });
        await settle();
        check.equal(configurations, 0, "stable image controls survive unrelated child mutations without reconfiguration");
        check.ok(initializations <= 24, `a mutation batch initializes each image at most once: ${initializations}`);
        check.equal(batch.querySelectorAll(".protyle-image-resize").length, 24);
        const caption = batch.querySelector(".protyle-action__title");
        caption.textContent = "new caption";
        await settle();
        check.equal(configurations, 1, "caption changes configure only their image");
        check.equal(caption.classList.contains("protyle-image-caption"), true);
        const brokenFrame = batch.querySelector(".protyle-image-resize");
        brokenFrame.firstElementChild.remove();
        // 控件内部变更由布局节点变更触发校验。
        brokenFrame.parentElement.append(document.createTextNode(" "));
        await settle();
        check.equal(brokenFrame.childElementCount, 3, "an incomplete frame is repaired");
        stop();
        batch.remove();
    }
    const create = async (legacy = false, limit?: {percent?: number, naturalWidth: number}) => {
        root.style.zoom = "";
        root.innerHTML = lute.Md2BlockDOM('![description](assets/sample.png "caption")');
        const image = root.querySelector<HTMLImageElement>("img");
        image.loading = "eager";
        image.src = limit ? imageURL(limit.naturalWidth) : url;
        if (limit?.percent) {
            image.parentElement.style.maxWidth = `calc(${limit.percent}% - 8px)`;
        }
        if (legacy) {
            image.style.width = "200px";
            image.style.height = "80px";
            image.setAttribute("width", "200");
            image.setAttribute("height", "80");
            image.closest<HTMLElement>(".img").style.width = "200px";
        }
        const original = lute.BlockDOM2StdMd(root.innerHTML);
        await image.decode();
        await settle();
        check.equal(lute.BlockDOM2StdMd(root.innerHTML), original, "initializing controls does not alter image data");
        return image;
    };
    const updates: {before: string, after: string}[] = [];
    const selection = new Function("clearSelect", "hideElements", "hasClosestByAttribute", "hasClosestByClassName",
        selectionSource)(
        (types: string[], element: HTMLElement) => {
            if (types.includes("img")) {
                element.querySelectorAll(".img--select").forEach(item => item.classList.remove("img--select"));
            }
        }, () => {},
        (element: HTMLElement, name: string, value: string) => element.closest(`[${name}="${value}"]`),
        (element: HTMLElement, name: string) => element.closest(`.${name}`),
    );
    root.addEventListener("mousedown", event => selection.clear(event.target, root));
    root.addEventListener("click", event => selection.select(event));
    const tap = (element: HTMLElement) => {
        element.dispatchEvent(new MouseEvent("mousedown", {bubbles: true}));
        element.dispatchEvent(new MouseEvent("click", {bubbles: true}));
    };
    const start = new Function("getImageResizeWidth", "protyle", "target", "nodeElement", "event", "documentSelf",
        "mostRight", "mostBottom", "y", "focusBlock", "updateTransaction", "img3115", resizeSource);
    const begin = (image: HTMLImageElement, axis: string, event: MouseEvent) => {
        const block = root.firstElementChild as HTMLElement;
        const handle = image.parentElement.querySelector<HTMLElement>(`.protyle-block-resize[data-resize-axis="${axis}"]`);
        start(api.getImageResizeWidth, {disabled: false}, handle, block, event, document,
            root.getBoundingClientRect().right, 1000, event.clientY, () => {},
            (_owner: unknown, node: HTMLElement, old: string) => updates.push({before: old, after: node.outerHTML}),
            (container: HTMLElement) => {
                if (container.style.minWidth) container.style.width = "";
                else container.removeAttribute("style");
            });
    };
    const assertCompactCorner = (image: HTMLImageElement) => {
        const corner = image.parentElement.querySelector<HTMLElement>('[data-resize-axis="both"]');
        const imageRect = image.getBoundingClientRect();
        const handleRect = corner.getBoundingClientRect();
        const dot = getComputedStyle(corner, "::after");
        const scale = handleRect.width / corner.offsetWidth;
        const right = handleRect.right - parseFloat(dot.right) * scale;
        const bottom = handleRect.bottom - parseFloat(dot.bottom) * scale;
        check.ok(Math.abs(right - imageRect.right) <= 1, `compact dot right=${right}, image right=${imageRect.right}`);
        check.ok(Math.abs(bottom - imageRect.bottom) <= 1, `compact dot bottom=${bottom}, image bottom=${imageRect.bottom}`);
    };
    for (const legacy of [false, true]) {
        for (const axis of ["width", "height", "both"]) {
            const image = await create(legacy);
            tap(image);
            const block = root.firstElementChild as HTMLElement;
            const before = block.outerHTML;
            const frame = image.parentElement.querySelector<HTMLElement>(".protyle-image-resize");
            check.equal(frame.querySelectorAll(".protyle-block-resize").length, 3);
            const handle = frame.querySelector<HTMLElement>(`[data-resize-axis="${axis}"]`);
            const width = image.clientWidth;
            const height = width / 2;
            const imageRect = image.getBoundingClientRect();
            const frameRect = frame.getBoundingClientRect();
            check.equal(frameRect.top, imageRect.top);
            check.equal(frameRect.left, imageRect.left);
            check.equal(frameRect.width, imageRect.width);
            check.equal(frameRect.height, imageRect.height, "captions do not displace image handles");
            const handleRect = handle.getBoundingClientRect();
            if (axis !== "height") {
                check.ok(handleRect.right <= imageRect.right + 1, "right handles stay within the image");
            }
            if (axis !== "width") {
                check.ok(handleRect.bottom <= imageRect.bottom + 1, "bottom handles stay within the image");
            }
            check.equal(document.elementFromPoint(handleRect.left + handleRect.width / 2,
                handleRect.top + handleRect.height / 2), handle, "resize handles remain reachable");
            check.equal(handle.dataset.preventSwipe, "true");
            const caption = image.parentElement.querySelector<HTMLElement>(".protyle-action__title");
            const captionRect = caption.getBoundingClientRect();
            check.equal(document.elementFromPoint(captionRect.left + captionRect.width / 2,
                captionRect.top + captionRect.height / 2).closest(".protyle-action__title"), caption,
            "the bottom resize handle does not intercept caption editing");
            const sourceWithControls = lute.BlockDOM2StdMd(block.outerHTML);
            frame.remove();
            check.equal(lute.BlockDOM2StdMd(block.outerHTML), sourceWithControls, "derived controls preserve serialized image source");
            await settle();
            const currentHandle = image.parentElement.querySelector<HTMLElement>(`.protyle-block-resize[data-resize-axis="${axis}"]`);
            const dx = axis === "height" ? 0 : 20;
            const dy = axis === "width" ? 0 : 10;
            updates.length = 0;
            start(api.getImageResizeWidth, {disabled: false}, currentHandle, block, {clientX: 300}, document,
                root.getBoundingClientRect().right, 1000, 200, () => {},
                (_owner: unknown, node: HTMLElement, old: string) => updates.push({before: old, after: node.outerHTML}),
                (container: HTMLElement) => {
                    if (container.style.minWidth) container.style.width = "";
                    else container.removeAttribute("style");
                });
            document.onmousemove(new MouseEvent("mousemove", {clientX: 300 + dx, clientY: 200 + dy}));
            document.onmouseup(new MouseEvent("mouseup"));
            await settle();
            check.equal(image.clientWidth, width + 20, `${axis} resizes the newly inserted image`);
            check.equal(image.clientHeight, height + 10, `${axis} retains the natural aspect ratio`);
            check.equal(updates.length, 1);
            check.equal(lute.BlockDOM2StdMd(updates[0].before), lute.BlockDOM2StdMd(before), "undo preserves historical image styles");
            check.equal(image.style.height, "");
            check.equal(image.getAttribute("height"), null);
            check.equal(image.closest(".img").classList.contains("img--drag"), false);
            check.equal(currentHandle.classList.contains("touch-resize-active"), false);
            const after = lute.BlockDOM2StdMd(block.outerHTML);
            block.outerHTML = updates[0].before;
            await settle();
            check.equal(lute.BlockDOM2StdMd(root.innerHTML), sourceWithControls, "undo restores the image source");
            root.innerHTML = updates[0].after;
            await settle();
            check.equal(lute.BlockDOM2StdMd(root.innerHTML), after, "redo restores the new width");
            check.equal(root.querySelectorAll(".protyle-block-resize").length, 3, "replay does not duplicate controls");
        }
    }
    // 上传限制只缩小超出比例的大图，手动拖拽时解除限制并保存实际宽度。
    {
        const unconstrained = await create(false, {naturalWidth: 800});
        const fullWidth = unconstrained.clientWidth;
        const limited = await create(false, {percent: 50, naturalWidth: 800});
        const block = limited.closest<HTMLElement>("[data-node-id]");
        const blockStyle = getComputedStyle(block);
        const limit = (block.clientWidth - parseFloat(blockStyle.paddingLeft) - parseFloat(blockStyle.paddingRight)) / 2 - 8;
        check.ok(fullWidth > limit, `the unconstrained image is wider than the upload limit: ${fullWidth} > ${limit}`);
        check.ok(Math.abs(limited.clientWidth - limit) <= 1,
            `the upload limit constrains oversized images: image=${limited.clientWidth}, limit=${limit}`);
        check.ok(limited.clientWidth * 2 < 800, "the constrained image is narrower than its natural width");
        check.equal(limited.parentElement.style.maxWidth, "calc(50% - 8px)");
        const small = await create(false, {percent: 50, naturalWidth: 120});
        check.equal(small.clientWidth, 120, "the upload limit does not enlarge smaller images");
        const dragged = await create(false, {percent: 50, naturalWidth: 800});
        check.equal(dragged.clientWidth, limit, "the dragged image starts at the upload limit");
        updates.length = 0;
        begin(dragged, "width", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
        document.onmousemove(new MouseEvent("mousemove", {clientX: 340, clientY: 200}));
        check.equal(dragged.parentElement.style.maxWidth, "", "dragging removes the upload width limit");
        check.equal(dragged.clientWidth, limit + 40, "dragging grows the image beyond the upload limit");
        document.onmouseup(new MouseEvent("mouseup"));
        check.equal(updates.length, 1);
        const replayed = document.createElement("div");
        replayed.innerHTML = updates[0].after;
        const saved = replayed.querySelector<HTMLElement>(".img > span:nth-child(2)");
        check.equal(parseFloat(saved.style.width), dragged.clientWidth, "the saved image keeps the dragged width");
        check.equal(saved.style.maxWidth, "", "the saved image keeps the manual width without the upload limit");
    }
    // 脑图隔离冒泡事件，图片缩放仍需收到节点内部的移动和松开事件。
    for (const isolated of [false, true]) {
        const image = await create();
        tap(image);
        const events = new AbortController();
        if (isolated) {
            for (const type of ["mousemove", "mouseup"]) {
                root.addEventListener(type, event => event.stopPropagation(), {signal: events.signal});
            }
        }
        updates.length = 0;
        const width = image.clientWidth;
        begin(image, "width", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
        image.dispatchEvent(new MouseEvent("mousemove", {bubbles: true, clientX: 280, clientY: 200}));
        check.equal(image.clientWidth, width - 20, "native movement resizes once, including inside an isolated editor");
        image.dispatchEvent(new MouseEvent("mouseup", {bubbles: true}));
        check.equal(updates.length, 1, "releasing inside the image commits one resize");
        check.equal(image.closest(".img").classList.contains("img--drag"), false);
        check.equal(image.parentElement.querySelector(".touch-resize-active"), null);
        check.equal(document.onmousemove, null);
        image.dispatchEvent(new MouseEvent("mousemove", {bubbles: true, clientX: 260, clientY: 200}));
        check.equal(image.clientWidth, width - 20, "release removes the capture listener");
        events.abort();
    }
    const mindmapNode = document.createElement("div");
    mindmapNode.className = "mindmap-view__node mindmap-view__node--editing";
    mindmapNode.style.position = "relative";
    document.body.append(mindmapNode);
    mindmapNode.append(root);
    root.style.width = "max-content";
    root.style.maxWidth = "100%";
    root.style.padding = "0";
    const isolatedEvents = new AbortController();
    for (const type of ["mousemove", "mouseup"]) {
        mindmapNode.addEventListener(type, event => event.stopPropagation(), {signal: isolatedEvents.signal});
    }
    for (const scale of [0.65, 1, 1.5]) {
        for (const centered of [false, true]) {
            const image = await create();
            mindmapNode.style.transform = `scale(${scale})`;
            const block = root.firstElementChild as HTMLElement;
            block.style.textAlign = centered ? "center" : "";
            await settle();
            updates.length = 0;
            begin(image, "width", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
            image.dispatchEvent(new MouseEvent("mousemove", {bubbles: true,
                clientX: 300 + 40 * scale / (centered ? 2 : 1), clientY: 200}));
            check.equal(image.clientWidth, 240, "mindmap images can grow beyond the current editor width at every canvas scale");
            image.dispatchEvent(new MouseEvent("mousemove", {bubbles: true, clientX: 3000, clientY: 200}));
            check.ok(image.clientWidth > 240 && image.clientWidth <= 288,
                `enlarging respects the node maximum width and padding: width=${image.clientWidth}, scale=${scale}, centered=${centered}`);
            check.equal(mindmapNode.offsetWidth, 300, "the image can fill the node up to its width limit");
            image.dispatchEvent(new MouseEvent("mouseup", {bubbles: true}));
            check.equal(updates.length, 1);
            check.equal(document.onmousemove, null);
        }
    }
    isolatedEvents.abort();
    mindmapNode.replaceWith(root);
    root.style.width = "";
    root.style.maxWidth = "";
    root.style.padding = "";
    const bridgeCore = {};
    new Function("exports", coreSource)(bridgeCore);
    const bridge = {} as {initTouchDragBridge: () => void};
    new Function("exports", "require", bridgeSource)(bridge, (id: string) => id === "./touchDragBridgeCore" ? bridgeCore : {
        Constants: {SIZE_DRAG_THRESHOLD: 5, TIMEOUT_LONGPRESS: 460, TIMEOUT_MOUSE_DRAG_DELAY: 150},
        isInAndroid: () => false, isInHarmony: () => false, isMobile: () => false,
        ipcRenderer: {on() {}}, stopScrollAnimation() {},
    });
    Object.assign(window, {siyuan: {touchDragActive: false}});
    bridge.initTouchDragBridge();
    const touchIsolation = new AbortController();
    for (const type of ["mousemove", "mouseup"]) {
        root.addEventListener(type, event => event.stopPropagation(), {signal: touchIsolation.signal});
    }
    for (const axis of ["width", "height", "both"]) {
        const image = await create();
        tap(image);
        const width = image.clientWidth;
        const handle = image.parentElement.querySelector<HTMLElement>(`.protyle-block-resize[data-resize-axis="${axis}"]`);
        handle.addEventListener("mousedown", event => begin(image, axis, event));
        const rect = handle.getBoundingClientRect();
        const dx = axis === "height" ? 0 : 20;
        const dy = axis === "width" ? 0 : 10;
        const dispatch = (type: string, moved: boolean) => {
            const touch = new Touch({identifier: 1, target: handle, clientX: rect.left + rect.width / 2 + (moved ? dx : 0),
                clientY: rect.top + rect.height / 2 + (moved ? dy : 0), radiusX: 1, radiusY: 1});
            const event = new TouchEvent(type, {bubbles: true, cancelable: true,
                touches: type === "touchend" || type === "touchcancel" ? [] : [touch], changedTouches: [touch]});
            handle.dispatchEvent(event);
            return event;
        };
        updates.length = 0;
        dispatch("touchstart", false);
        check.equal(image.closest(".img").classList.contains("img--select"), true,
            "pressing a resize handle preserves image selection");
        check.equal(getComputedStyle(handle).visibility, "visible", "the active handle remains visible");
        check.equal(dispatch("touchmove", true).defaultPrevented, true);
        dispatch("touchend", true);
        check.equal(image.clientWidth, width + 20, `${axis} touch drag resizes the image`);
        check.equal(image.clientHeight * 2, image.clientWidth);
        check.equal(updates.length, 1);
        check.equal(document.onmousemove, null);
        check.equal(getComputedStyle(handle).visibility, "visible", "handles remain available for another drag");
        dispatch("touchstart", false);
        dispatch("touchmove", true);
        dispatch("touchend", true);
        check.equal(image.clientWidth, width + 40, `${axis} supports another drag without reselecting the image`);
        dispatch("touchstart", false);
        dispatch("touchcancel", false);
        check.equal(document.onmousemove, null, "cancelled resizing releases the touch bridge");
        check.equal(handle.classList.contains("touch-resize-active"), false);
        check.equal(getComputedStyle(handle).visibility, "visible", "cancelling a drag preserves selected handles");
    }
    touchIsolation.abort();
    const short = await create();
    short.parentElement.style.width = "96px";
    tap(short);
    await settle();
    const right = short.parentElement.querySelector('[data-resize-axis="width"]');
    const corner = short.parentElement.querySelector('[data-resize-axis="both"]');
    const rightRect = right.getBoundingClientRect();
    check.ok(rightRect.height > 0 && rightRect.bottom <= corner.getBoundingClientRect().top + 1);
    check.equal(document.elementFromPoint(rightRect.left + rightRect.width / 2, rightRect.top + rightRect.height / 2), right,
        "short images keep the right handle reachable above the corner");

    for (const [width, height] of [[24, 12], [200, 20], [40, 100]]) {
        const compact = await create();
        compact.style.width = width + "px";
        compact.style.height = height + "px";
        compact.parentElement.insertAdjacentHTML("beforeend", '<span class="img__net">network</span>');
        await settle();
        tap(compact);
        const container = compact.parentElement;
        check.equal(getComputedStyle(container.querySelector(".protyle-icons")).display, "none",
            "small images hide overlay menus");
        check.equal(getComputedStyle(container.querySelector(".img__net")).display, "none",
            "network markers do not obscure small images");
        for (const axis of ["width", "height"]) {
            check.equal(getComputedStyle(container.querySelector(`[data-resize-axis="${axis}"]`)).display, "none");
        }
        const corner = container.querySelector<HTMLElement>('[data-resize-axis="both"]');
        check.equal(getComputedStyle(corner, "::after").width, "5px");
        assertCompactCorner(compact);
        const rect = corner.getBoundingClientRect();
        check.equal(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2), corner,
            "the compact corner retains its pointer and touch target");
        begin(compact, "both", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
        document.onmousemove(new MouseEvent("mousemove", {clientX: 320, clientY: 210}));
        document.onmouseup(new MouseEvent("mouseup"));
        check.ok(compact.clientWidth > width, "small images can still be enlarged");
        container.style.width = "200px";
        compact.style.width = "";
        compact.style.height = "";
        await settle();
        check.notEqual(getComputedStyle(container.querySelector(".protyle-icons")).display, "none",
            "enlarging restores overlay menus");
        check.equal(getComputedStyle(corner, "::after").width, "16px");
    }
    for (const alt of ["", "missing image"]) {
        root.innerHTML = lute.Md2BlockDOM(`![${alt}](assets/missing.png)`);
        const broken = root.querySelector<HTMLImageElement>("img");
        broken.loading = "eager";
        broken.src = "data:image/png;base64,broken";
        await broken.decode().catch(() => {});
        await settle();
        const brokenFrame = broken.parentElement.querySelector<HTMLElement>(".protyle-image-resize");
        const assertFrame = () => {
            const imageRect = broken.getBoundingClientRect();
            const frameRect = brokenFrame.getBoundingClientRect();
            check.ok(imageRect.width > 0 && imageRect.height > 0, "the browser displays a broken image placeholder");
            for (const edge of ["left", "top", "right", "bottom"] as const) {
                check.ok(Math.abs(frameRect[edge] - imageRect[edge]) <= 1,
                    `broken image ${JSON.stringify(alt)} ${edge}: frame=${frameRect[edge]}, image=${imageRect[edge]}, client=${broken.clientWidth}x${broken.clientHeight}`);
            }
            if (broken.parentElement.classList.contains("protyle-image-container--compact")) {
                assertCompactCorner(broken);
            }
        };
        assertFrame();
        root.style.zoom = "1.5";
        root.style.fontSize = "48px";
        root.dir = "rtl";
        await settle();
        assertFrame();
        root.style.zoom = "";
        root.style.fontSize = "";
        root.dir = "";
        broken.src = url;
        await broken.decode();
        await settle();
        assertFrame();
    }
    const captioned = await create();
    const captionContainer = captioned.parentElement;
    captionContainer.insertAdjacentHTML("afterbegin", '<span class="img__name"><span>sample.png</span></span>');
    captionContainer.insertAdjacentHTML("beforeend", '<span class="img__alt"><span>description</span></span>');
    const captions = Array.from(captionContainer.querySelectorAll<HTMLElement>(".img__name, .protyle-action__title, .img__alt"));
    const markdown = lute.BlockDOM2StdMd(root.innerHTML);
    const fontSizes = () => captions.map(caption => parseFloat(getComputedStyle(caption).fontSize));
    for (const [width, expected] of [[160, 16], [80, 8], [24, 8], [120, 12]]) {
        captionContainer.style.width = width + "px";
        await settle();
        check.equal(captioned.clientWidth, width, "caption styles preserve the image's percentage width rule");
        fontSizes().forEach(size => check.equal(size, expected, "all three caption types follow the displayed image width"));
        check.ok(captions.every(caption => getComputedStyle(caption).display !== "none"), "small images retain their captions");
    }
    begin(captioned, "width", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
    document.onmousemove(new MouseEvent("mousemove", {clientX: 320, clientY: 200}));
    document.onmouseup(new MouseEvent("mouseup"));
    await settle();
    check.equal(captioned.clientWidth, 140);
    check.deepEqual(fontSizes(), [14, 14, 14], "drag resizing updates the caption fonts");
    root.style.zoom = "1.5";
    await settle();
    check.deepEqual(fontSizes(), [14, 14, 14], "editor zoom scales images and captions together without applying the ratio twice");
    root.style.zoom = "";
    captionContainer.style.width = "400px";
    await settle();
    fontSizes().forEach((size, i) => check.ok(Math.abs(size - (i === 0 ? 24 : 20.4)) < 0.01,
        "large images retain the original caption font sizes"));
    captionContainer.style.width = "";
    await settle();
    check.equal(captioned.clientWidth, 200);
    check.equal(lute.BlockDOM2StdMd(root.innerHTML), markdown, "caption font styles do not enter the saved image source");
    const restored = lute.BlockDOM2StdMd(root.innerHTML);
    root.innerHTML = lute.Md2BlockDOM(restored);
    const restoredImage = root.querySelector<HTMLImageElement>("img");
    restoredImage.src = url;
    await restoredImage.decode();
    await settle();
    check.equal(parseFloat(getComputedStyle(restoredImage.parentElement.querySelector(".protyle-action__title")).fontSize), 20,
        "reopening derives the same font size from the current image width");
    const centered = await create();
    root.firstElementChild.setAttribute("style", "text-align: center");
    begin(centered, "width", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
    document.onmousemove(new MouseEvent("mousemove", {clientX: 310, clientY: 200}));
    document.onmouseup(new MouseEvent("mouseup"));
    check.equal(centered.clientWidth, 220, "centered images expand symmetrically");
    const zoomed = await create();
    root.style.zoom = "1.5";
    await settle();
    begin(zoomed, "height", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
    document.onmousemove(new MouseEvent("mousemove", {clientX: 300, clientY: 215}));
    document.onmouseup(new MouseEvent("mouseup"));
    check.equal(zoomed.clientWidth, 220, "vertical dragging accounts for editor scale");
    const bounded = await create();
    begin(bounded, "height", new MouseEvent("mousedown", {clientX: 300, clientY: 200}));
    document.onmousemove(new MouseEvent("mousemove", {clientX: 300, clientY: 2000}));
    document.onmouseup(new MouseEvent("mouseup"));
    check.ok(bounded.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1,
        "vertical resizing respects the editor's right boundary");
    for (const fontSize of [24, 48]) {
        for (const background of ["#fff", "#202124"]) {
            const adjacent = await create();
            root.classList.add("protyle-wysiwyg--attr");
            root.style.width = "280px";
            root.style.fontSize = fontSize + "px";
            root.style.background = background;
            adjacent.parentElement.style.width = "1000px";
            adjacent.parentElement.querySelectorAll(".img__name, .img__alt, .protyle-action__title")
                .forEach(caption => caption.remove());
            root.insertAdjacentHTML("beforeend", lute.Md2BlockDOM("Following paragraph"));
            const attr = root.lastElementChild.querySelector(".protyle-attr");
            attr.innerHTML = '<div class="protyle-attr--refcount">1</div>';
            const badge = attr.firstElementChild as HTMLElement;
            if (touchMode) {
                tap(adjacent);
            }
            await settle();
            const corner = adjacent.parentElement.querySelector<HTMLElement>('[data-resize-axis="both"]');
            const handleRect = corner.getBoundingClientRect();
            const badgeRect = badge.getBoundingClientRect();
            const left = Math.max(handleRect.left, badgeRect.left);
            const right = Math.min(handleRect.right, badgeRect.right);
            const top = Math.max(handleRect.top, badgeRect.top);
            const bottom = Math.min(handleRect.bottom, badgeRect.bottom);
            check.ok(left >= right || top >= bottom, "the resize corner leaves room for the next block's badge");
            const x = badgeRect.left + badgeRect.width / 2;
            const y = badgeRect.top + badgeRect.height / 2;
            check.equal(document.elementFromPoint(x, y), badge,
                "the following block's reference badge accepts input");
            let clicked = false;
            badge.addEventListener("click", () => clicked = true);
            (document.elementFromPoint(x, y) as HTMLElement).click();
            check.equal(clicked, true);
        }
    }
    root.classList.remove("protyle-wysiwyg--attr");
    root.style.width = "";
    root.style.fontSize = "";
    root.style.background = "";
    for (const sameParagraph of [false, true]) {
        const adjacent = await create();
        adjacent.parentElement.querySelector(".protyle-action__title").remove();
        tap(adjacent);
        const text = document.createTextNode("Text below the image ".repeat(4));
        let editor = root.firstElementChild.firstElementChild as HTMLElement;
        if (sameParagraph) {
            editor.append(document.createElement("br"), text);
        } else {
            root.insertAdjacentHTML("beforeend", lute.Md2BlockDOM(text.data));
            editor = root.lastElementChild.firstElementChild as HTMLElement;
            editor.replaceChildren(text);
        }
        editor.contentEditable = "true";
        await settle();
        const range = document.createRange();
        range.selectNodeContents(text);
        const line = range.getClientRects()[0];
        for (const axis of ["height", "both"]) {
            const rect = adjacent.parentElement.querySelector(`[data-resize-axis="${axis}"]`).getBoundingClientRect();
            const x = Math.min(rect.left + rect.width / 2, line.right - 2);
            const y = Math.floor((line.top + line.bottom) / 2);
            check.ok(editor.contains(document.elementFromPoint(x, y)), "the line below the image accepts clicks");
            getSelection().removeAllRanges();
            await require("electron").ipcRenderer.invoke("image-resize-click", x, y);
            check.equal(getSelection().anchorNode, text, `the line below the image accepts the caret (same paragraph: ${sameParagraph}, axis: ${axis})`);
        }
    }
    const image = await create();
    const frame = image.parentElement.querySelector<HTMLElement>(".protyle-image-resize");
    const move = (x: number, y: number) => require("electron").ipcRenderer.invoke("image-resize-pointer", x, y);
    await move(1, 1);
    if (matchMedia("(hover: none) and (pointer: coarse)").matches) {
        const handles = Array.from(frame.querySelectorAll<HTMLElement>(".protyle-block-resize"));
        const visible = () => handles.map(handle => getComputedStyle(handle).visibility);
        const hit = (handle: HTMLElement) => {
            const rect = handle.getBoundingClientRect();
            return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        };
        check.deepEqual(visible(), ["hidden", "hidden", "hidden"], "touch images initially hide all handles");
        handles.forEach(handle => check.notEqual(hit(handle), handle, "hidden handles do not intercept touches"));
        const rect = image.getBoundingClientRect();
        await move(rect.left + rect.width / 2, rect.top + rect.height / 2);
        check.deepEqual(visible(), ["hidden", "hidden", "hidden"], "touch hover does not reveal unselected handles");
        tap(image);
        check.deepEqual(visible(), ["visible", "visible", "visible"], "tapping an image reveals its handles");
        handles.forEach(handle => check.equal(hit(handle), handle, "selected handles accept touches"));
        root.insertAdjacentHTML("beforeend", lute.Md2BlockDOM("![another](assets/sample.png)"));
        const another = root.lastElementChild.querySelector<HTMLImageElement>("img");
        another.src = url;
        await another.decode();
        await settle();
        tap(another);
        check.deepEqual(visible(), ["hidden", "hidden", "hidden"], "selecting another image hides the previous handles");
        const anotherHandle = another.parentElement.querySelector<HTMLElement>(".protyle-block-resize");
        check.equal(getComputedStyle(anotherHandle).visibility, "visible");
        tap(root);
        check.equal(getComputedStyle(anotherHandle).visibility, "hidden", "tapping elsewhere clears selection");
        root.lastElementChild.remove();
        tap(image);
    } else {
        const opacity = () => Array.from(frame.querySelectorAll(".protyle-block-resize")).map(handle => getComputedStyle(handle).opacity);
        check.deepEqual(opacity(), ["0", "0", "0"]);
        const rect = image.getBoundingClientRect();
        await move(rect.left + rect.width / 2, rect.top + rect.height / 2);
        check.deepEqual(opacity(), ["1", "1", "1"], "mouse hover reveals the handles");
        await move(1, 1);
        check.deepEqual(opacity(), ["0", "0", "0"], "leaving the image hides the handles");
    }
    if (process.env.SIYUAN_IMAGE_RESIZE_PREVIEW) {
        frame.querySelectorAll(".protyle-block-resize").forEach(handle => handle.classList.add("touch-resize-active"));
        await settle();
        const mode = matchMedia("(pointer: coarse)").matches ? "touch" : "desktop";
        await require("electron").ipcRenderer.invoke("image-resize-preview", mode);
        document.body.style.background = "#202124";
        document.documentElement.style.setProperty("--b3-theme-on-surface", "#ddd");
        await settle();
        await require("electron").ipcRenderer.invoke("image-resize-preview", mode + "-dark");
        document.body.style.background = "";
        document.documentElement.style.setProperty("--b3-theme-on-surface", "#555");
        frame.querySelectorAll(".protyle-block-resize").forEach(handle => handle.classList.remove("touch-resize-active"));
    }
    root.dataset.readonly = "true";
    check.equal(getComputedStyle(frame).display, "none");
    root.dataset.readonly = "false";
    const preview = document.createElement("div");
    preview.className = "protyle-wysiwyg__embed";
    preview.innerHTML = lute.Md2BlockDOM("![preview](assets/sample.png)");
    root.appendChild(preview);
    await settle();
    check.equal(preview.querySelector(".protyle-image-resize"), null);
    root.style.zoom = "1.5";
    await settle();
    const rect = image.getBoundingClientRect();
    const overlay = frame.getBoundingClientRect();
    check.equal(overlay.width, rect.width);
    check.equal(overlay.height, rect.height);
    root.style.fontSize = "80px";
    root.dir = "rtl";
    await settle();
    check.equal(frame.getBoundingClientRect().top, image.getBoundingClientRect().top, "large fonts retain vertical alignment");
    check.equal(frame.getBoundingClientRect().left, image.getBoundingClientRect().left, "RTL retains image-edge alignment");
    dispose();
    root.innerHTML = lute.Md2BlockDOM("![after](assets/sample.png)");
    await settle();
    check.equal(root.querySelector(".protyle-image-resize"), null, "destroy disconnects image initialization");
    root.remove();
    return "Image resize cases passed";
};

test("image handles batch mutations and retain selection, touch visibility, source, aspect ratio and replay compatibility", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 60000,
}, async () => {
    const transpile = (file: string) => transpileModule(readFileSync(file, "utf8").replace(/^export /gm, ""),
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const source = createSourceFile("index.ts", readFileSync("src/protyle/wysiwyg/index.ts", "utf8"));
    let resize = "";
    let clearSelection = "";
    let selectImage = "";
    const visit = (node: import("../../testSupport/typescript.mjs").Node) => {
        if (isIfStatement(node) && node.expression.getText(source) === '!protyle.disabled && target.classList.contains("protyle-action__drag")') {
            resize = node.getText(source);
        }
        if (isIfStatement(node) && node.expression.getText(source) === "!isToggleBlockDrag" &&
            node.getText(source).includes('hideElements(["select"], protyle)')) {
            clearSelection = node.getText(source);
        }
        if (isIfStatement(node) && node.expression.getText(source) === "!event.shiftKey && !ctrlIsPressed && imgElement") {
            selectImage = node.getText(source);
        }
        node.forEachChild(visit);
    };
    visit(source);
    assert.ok(resize);
    assert.ok(clearSelection);
    assert.ok(selectImage);
    const selectionSource = transpileModule(`
        function clear(target, root) {
            const protyle = {wysiwyg: {element: root}};
            const isToggleBlockDrag = false;
            const avDragFillElement = null;
            ${clearSelection}
        }
        function select(event) {
            const imgElement = event.target.closest(".img");
            const ctrlIsPressed = false;
            const hasNextSibling = () => null;
            ${selectImage}
        }
    `, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText + "\nreturn {clear, select};";
    const resizeSource = transpileModule(`function resize() { ${resize} }`, {compilerOptions: {target: ScriptTarget.ES2021}})
        .outputText + "\nreturn resize.call(this);";
    const css = compileString('@use "protyle/protyle"; @use "component/typography"; @use "business/resize";',
        {loadPaths: ["src/assets/scss"], logger: {warn() {}, debug() {}}}).css;
    const mobileCSS = compileString('@use "main/mobile";',
        {loadPaths: ["src/assets/scss"], logger: {warn() {}, debug() {}}}).css;
    const bridgeSources = ["src/util/touchDragBridge.ts", "src/util/touchDragBridgeCore.ts"].map(file =>
        transpileModule(readFileSync(file, "utf8"), {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText);
    const displaySource = ["imageTitle.ts", "imageDisplay.ts"].map(file =>
        transpileModule(readFileSync(path.resolve(__dirname, file), "utf8").replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, ""),
            {compilerOptions: {target: ScriptTarget.ES2021}}).outputText).join("\n");
    const makeCode = (styles: string, touchMode: boolean) => "const __name = value => value; (" + browserCases.toString() + ")(" +
        [transpile("src/protyle/render/imageResize.ts"), resizeSource,
            readFileSync("stage/protyle/js/lute/lute.min.js", "utf8"), styles, ...bridgeSources, selectionSource, touchMode, displaySource]
            .map(value => JSON.stringify(value)).join(",") + ")";
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-image-resize-test-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, width: 900, height: 700,
        webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    win.webContents.setBackgroundThrottling(false);
    win.webContents.debugger.attach("1.3");
    require("electron").ipcMain.handle("image-resize-pointer", (_event, x, y) =>
        win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x, y}));
    require("electron").ipcMain.handle("image-resize-click", async (_event, x, y) => {
        await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", button: "left", clickCount: 1, x, y});
        await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", button: "left", clickCount: 1, x, y});
    });
    require("electron").ipcMain.handle("image-resize-preview", async (_event, mode) => {
        require("fs").writeFileSync(process.env.SIYUAN_IMAGE_RESIZE_PREVIEW + "-" + mode + ".png", (await win.webContents.capturePage()).toPNG());
    });
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(makeCode(css, false))}));
        await win.webContents.debugger.sendCommand("Emulation.setTouchEmulationEnabled", {enabled: true});
        win.setSize(390, 700);
        await win.loadURL("data:text/html,<html><body></body></html>");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(makeCode(css + mobileCSS, true))}));
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const result = await promisify(execFile)(require("electron") as unknown as string, [script], {env, windowsHide: true, timeout: 55000});
        assert.match(result.stdout, /Image resize cases passed/);
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) && path.basename(temporary).startsWith("siyuan-image-resize-test-")) {
            rmSync(temporary, {recursive: true, force: true, maxRetries: 20, retryDelay: 100});
        }
    }
});
