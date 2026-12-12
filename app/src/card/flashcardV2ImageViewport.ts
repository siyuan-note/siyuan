import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {Constants} from "../constants";
import {setStorageVal} from "../protyle/util/compatibility";
import {escapeAttr} from "../util/escape";
import {isFlashcardV2ImageRegion, type IFlashcardV2ImageRegion} from "./flashcardV2ImageRegion";

const focusedPreviews = new WeakSet<Element>();
const liveImageViewports = new WeakMap<Element, () => void>();

export const resetFlashcardV2ImageViewport = (session: Element) => liveImageViewports.get(session)?.();

export const bindFlashcardV2Pinch = (element: HTMLElement, cancelSingle: () => void,
    update: (scale: number, x: number, y: number, dx: number, dy: number) => void, active = () => true) => {
    const points = new Map<number, {x: number, y: number}>();
    const measure = () => {
        const [first, second] = points.values();
        return second && {x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
            distance: Math.hypot(first.x - second.x, first.y - second.y)};
    };
    let pinching = false;
    let previous: ReturnType<typeof measure>;
    const stop = (event: PointerEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    element.addEventListener("pointerdown", event => {
        if (event.pointerType !== "touch" || !active()) {
            return;
        }
        points.set(event.pointerId, {x: event.clientX, y: event.clientY});
        element.setPointerCapture(event.pointerId);
        if (points.size >= 2) {
            if (!pinching) {
                cancelSingle();
                pinching = true;
            }
            previous = measure();
            stop(event);
        }
    }, true);
    element.addEventListener("pointermove", event => {
        if (!points.has(event.pointerId)) {
            return;
        }
        points.set(event.pointerId, {x: event.clientX, y: event.clientY});
        if (pinching) {
            const current = measure();
            if (current?.distance > 0 && previous?.distance > 0) {
                update(current.distance / previous.distance, previous.x, previous.y,
                    current.x - previous.x, current.y - previous.y);
            }
            previous = current;
            stop(event);
        }
    }, true);
    const release = (event: PointerEvent) => {
        if (points.delete(event.pointerId) && pinching) {
            if (points.size === 0) {
                pinching = false;
            }
            previous = measure();
            stop(event);
        }
    };
    (["pointerup", "pointercancel", "lostpointercapture"] as const).forEach(type => element.addEventListener(type, release, true));
};

const mountImageRegion = (layer: HTMLElement, image: HTMLImageElement, region: IFlashcardV2ImageRegion) => {
    const frame = document.createElement("span");
    frame.className = "card__v2-image-review-region";
    layer.before(frame);
    frame.appendChild(layer);
    return {
        frame,
        fraction: region.width,
        fitWidth: (maxWidth: number, maxHeight: number, scale = 1) => Math.min(image.naturalWidth * region.width * scale, maxWidth,
            maxHeight * image.naturalWidth / image.naturalHeight * region.width / region.height),
        layout: (width: number) => {
            const imageWidth = width / region.width;
            const imageHeight = imageWidth * image.naturalHeight / image.naturalWidth;
            frame.style.width = `${width}px`;
            frame.style.height = `${imageHeight * region.height}px`;
            layer.style.left = `${-region.x * imageWidth}px`;
            layer.style.top = `${-region.y * imageHeight}px`;
            image.style.width = `${imageWidth}px`;
            image.style.height = "auto";
        },
    };
};

export interface IFlashcardV2ImageReview {
    openFullscreen: () => boolean;
}

const bindImageZoom = (viewport: HTMLElement, content: HTMLElement, image: HTMLImageElement, controls: HTMLElement,
    region: ReturnType<typeof mountImageRegion> | undefined, isFullscreen: () => boolean) => {
    const zoomIn = controls.querySelector<HTMLButtonElement>('[data-zoom="in"]');
    const zoomOut = controls.querySelector<HTMLButtonElement>('[data-zoom="out"]');
    let zoom = 1;
    let drag: {pointer: number, x: number, y: number, left: number, top: number} | undefined;
    let dragged = false;
    const fitWidth = () => {
        const scale = isFullscreen() ? 3 : 1;
        return region ? region.fitWidth(viewport.clientWidth, viewport.clientHeight, scale) :
            Math.min(image.naturalWidth * scale, viewport.clientWidth, viewport.clientHeight * image.naturalWidth / image.naturalHeight);
    };
    const maxZoom = (fit: number) => isFullscreen() && fit > 0 ?
        Math.max(1, Math.min(8, image.naturalWidth * (region?.fraction || 1) * 3 / fit)) : 8;
    const layout = () => {
        const fit = fitWidth();
        if (Number.isFinite(fit) && fit > 0) {
            zoom = Math.min(zoom, maxZoom(fit));
            if (region) {
                region.layout(fit * zoom);
            } else {
                image.style.width = `${Math.floor(fit * zoom)}px`;
            }
        }
        zoomIn.disabled = zoom >= maxZoom(fit);
        zoomOut.disabled = zoom <= 1;
        viewport.toggleAttribute("data-image-zoomed", zoom > 1);
    };
    const zoomTo = (value: number, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) => {
        const oldWidth = content.offsetWidth;
        const oldHeight = content.offsetHeight;
        const pointX = (viewport.scrollLeft + x - content.offsetLeft) / Math.max(1, oldWidth);
        const pointY = (viewport.scrollTop + y - content.offsetTop) / Math.max(1, oldHeight);
        zoom = Math.max(1, Math.min(8, value));
        layout();
        viewport.scrollLeft = content.offsetLeft + pointX * content.offsetWidth - x;
        viewport.scrollTop = content.offsetTop + pointY * content.offsetHeight - y;
    };
    controls.querySelector('[data-zoom="fit"]').addEventListener("click", () => zoomTo(1));
    zoomIn.addEventListener("click", () => zoomTo(zoom * 1.5));
    zoomOut.addEventListener("click", () => zoomTo(zoom / 1.5));
    viewport.addEventListener("wheel", (event) => {
        if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            const rect = viewport.getBoundingClientRect();
            zoomTo(zoom * (event.deltaY < 0 ? 1.25 : .8), event.clientX - rect.left, event.clientY - rect.top);
        }
        if (event.shiftKey && !event.ctrlKey && !event.metaKey && event.deltaX === 0) {
            event.preventDefault();
            viewport.scrollLeft += event.deltaY;
        }
    }, {passive: false});
    bindFlashcardV2Pinch(viewport, () => { drag = undefined; dragged = true; }, (scale, x, y, dx, dy) => {
        const rect = viewport.getBoundingClientRect();
        zoomTo(zoom * scale, x - rect.left, y - rect.top);
        viewport.scrollLeft -= dx;
        viewport.scrollTop -= dy;
    });
    viewport.addEventListener("pointerdown", (event) => {
        if (event.button === 0) {
            dragged = false;
            drag = {pointer: event.pointerId, x: event.clientX, y: event.clientY,
                left: viewport.scrollLeft, top: viewport.scrollTop};
        }
    });
    viewport.addEventListener("pointermove", (event) => {
        if (drag?.pointer === event.pointerId) {
            dragged ||= Math.hypot(drag.x - event.clientX, drag.y - event.clientY) > 4;
            if (dragged && zoom > 1) {
                if (!viewport.hasPointerCapture(event.pointerId)) {
                    viewport.setPointerCapture(event.pointerId);
                }
                viewport.scrollLeft = drag.left + drag.x - event.clientX;
                viewport.scrollTop = drag.top + drag.y - event.clientY;
            }
        }
    });
    (["pointerup", "pointercancel", "lostpointercapture"] as const).forEach(type =>
        viewport.addEventListener(type, () => { drag = undefined; }));
    return {
        layout,
        isAtFit: () => zoom === 1 && !dragged,
        focus: (target?: {left: number, top: number, right: number, bottom: number}) => {
            const {clientWidth, clientHeight} = viewport;
            const fit = fitWidth();
            const focusLimit = isFullscreen() ? maxZoom(fit) : image.naturalWidth / fit;
            dragged = false;
            zoom = target && fit > 0 ? Math.max(1, Math.min(2.5, focusLimit,
                clientWidth * .65 / (fit * Math.max(.08, target.right - target.left)),
                clientHeight * .65 * image.naturalWidth / (fit * image.naturalHeight * Math.max(.08, target.bottom - target.top)))) : 1;
            layout();
            if (target) {
                viewport.scrollLeft = content.offsetLeft + (target.left + target.right) / 2 * content.offsetWidth - clientWidth / 2;
                viewport.scrollTop = content.offsetTop + (target.top + target.bottom) / 2 * content.offsetHeight - clientHeight / 2;
            } else {
                viewport.scrollTo(0, 0);
            }
        },
    };
};

export const bindFlashcardV2ImageViewport = (wrapper: HTMLElement, image: HTMLImageElement,
    target: {left: number, top: number, right: number, bottom: number} | undefined,
    visibleRegion?: IFlashcardV2ImageRegion, review?: IFlashcardV2ImageReview) => {
    const lang = window.siyuan.languages;
    const region = isFlashcardV2ImageRegion(visibleRegion) ? visibleRegion : undefined;
    const session = wrapper.closest<HTMLElement>(".card__v2-session");
    const card = wrapper.closest<HTMLElement>(".card__block");
    const face = wrapper.closest<HTMLElement>("[data-flashcard-face], [data-flashcard-front]");
    const inlineViewport = document.createElement("span");
    inlineViewport.className = "card__v2-image-review-scroll";
    if (review) {
        inlineViewport.tabIndex = -1;
        inlineViewport.dataset.imageReviewLive = "";
        image.draggable = false;
    }
    const imageGroup = wrapper.closest(".img");
    const anchor = imageGroup?.querySelectorAll("img").length === 1 ? imageGroup : wrapper;
    const frame = document.createElement("span");
    frame.className = "card__v2-image-review-frame";
    const layout = document.createElement("span");
    layout.className = "card__v2-image-review-layout";
    layout.toggleAttribute("data-image-review-mobile", !!window.siyuan.mobile);
    anchor.before(frame);
    frame.appendChild(layout);
    layout.appendChild(inlineViewport);
    inlineViewport.appendChild(wrapper);
    for (const property of ["width", "height", "max-width", "max-height"]) {
        image.style.removeProperty(property);
    }
    image.removeAttribute("width");
    image.removeAttribute("height");
    if (anchor === imageGroup) {
        const caption = imageGroup.querySelector(".protyle-action__title");
        if (caption?.textContent.trim()) {
            if (caption.classList.contains("protyle-image-title--above")) {
                frame.prepend(caption);
            } else {
                frame.append(caption);
            }
        }
        imageGroup.remove();
        for (const sibling of [frame.previousSibling, frame.nextSibling]) {
            if (sibling?.nodeType === Node.TEXT_NODE && !sibling.textContent.replaceAll(Constants.ZWSP, "").trim()) {
                sibling.remove();
            }
        }
    }
    const inlineRegion = region && mountImageRegion(wrapper, image, region);
    const controls = document.createElement("div");
    controls.className = "card__v2-image-review-controls";
    const actionClasses = window.siyuan.mobile ? " block__icon--touch block__icon--large" : "";
    const iconButton = (action: string, label: string, icon: string, toggle = false) =>
        `<button type="button" data-zoom="${action}" class="block__icon block__icon--show ariaLabel${actionClasses}" aria-label="${escapeAttr(label)}"${toggle ? ' aria-pressed="false"' : ""}><svg aria-hidden="true"><use xlink:href="#icon${icon}"></use></svg></button>`;
    controls.innerHTML = (review ?
        iconButton("out", lang.zoomOut, "ZoomOut") + iconButton("fit", lang.fitImage, "FullscreenExit") +
        iconButton("in", lang.zoomIn, "ZoomIn") : iconButton("open", lang.zoomIn, "ZoomIn")) +
        (target && session && !region ? iconButton("auto", lang.flashcardFocusImageMask, "Focus", true) : "");
    controls.toggleAttribute("data-image-review-controls", !!review);
    layout.appendChild(controls);
    const openButton = controls.querySelector<HTMLButtonElement>('[data-zoom="open"]');
    const focusButton = controls.querySelector<HTMLButtonElement>('[data-zoom="auto"]');
    const isFullscreen = () => !!session?.classList.contains("fullscreen");
    const liveZoom = review && bindImageZoom(inlineViewport, inlineRegion?.frame || wrapper, image, controls, inlineRegion, isFullscreen);
    const fitInline = () => {
        const padding = card && getComputedStyle(card);
        const extraHeight = face ? face.offsetHeight - inlineViewport.offsetHeight : controls.offsetHeight;
        const height = card ? Math.max(96, card.clientHeight - parseFloat(padding.paddingBlockStart) -
            parseFloat(padding.paddingBlockEnd) - extraHeight) : window.innerHeight * .48;
        if (height > 0) {
            inlineViewport.style.setProperty("--card-image-height", `${height}px`);
        }
        if (inlineRegion && !review) {
            if (image.naturalWidth && image.naturalHeight) {
                inlineRegion.layout(inlineRegion.fitWidth(inlineViewport.clientWidth,
                    height > 0 ? height : window.innerHeight * .48));
            }
            return;
        }
        const focus = !!target && !!session && (review ? window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.focusImageMask === true :
            focusedPreviews.has(session));
        const aspect = image.naturalWidth / image.naturalHeight;
        const zoomed = focus && height > 0 && aspect > 0 && inlineViewport.clientWidth > 0;
        inlineViewport.toggleAttribute("data-image-focused", !!zoomed);
        if (focusButton) {
            focusButton.setAttribute("aria-pressed", String(focus));
        }
        if (liveZoom) {
            liveZoom.layout();
            return;
        }
        if (!zoomed) {
            image.style.removeProperty("width");
            image.style.removeProperty("height");
            return;
        }
        const width = inlineViewport.clientWidth;
        const fit = Math.min(image.naturalWidth, width, height * aspect);
        const desired = Math.min(width * .8 / Math.max(.08, target.right - target.left),
            height * aspect * .8 / Math.max(.08, target.bottom - target.top));
        image.style.width = `${Math.max(fit, Math.min(image.naturalWidth, desired))}px`;
        image.style.height = "auto";
        inlineViewport.scrollLeft = wrapper.offsetLeft + (target.left + target.right) / 2 * wrapper.offsetWidth - width / 2;
        inlineViewport.scrollTop = wrapper.offsetTop + (target.top + target.bottom) / 2 * wrapper.offsetHeight - height / 2;
    };
    const inlineSize = new ResizeObserver(fitInline);
    inlineSize.observe(card || inlineViewport);
    if (face) { inlineSize.observe(face); }
    const followTarget = (reset = false) => {
        if (liveZoom) {
            if (!region && window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.focusImageMask) {
                liveZoom.focus(target);
            } else if (reset) {
                liveZoom.focus();
            }
        }
    };
    const fitOnLoad = () => { fitInline(); followTarget(); };
    const reset = () => { fitInline(); followTarget(true); };
    if (liveZoom && session) { liveImageViewports.set(session, reset); }
    image.addEventListener("load", fitOnLoad);
    focusButton?.addEventListener("click", () => {
        if (review) {
            const previous = window.siyuan.storage[Constants.LOCAL_FLASHCARD];
            const preferences = {...previous, focusImageMask: previous?.focusImageMask !== true};
            window.siyuan.storage[Constants.LOCAL_FLASHCARD] = preferences;
            void setStorageVal(Constants.LOCAL_FLASHCARD, preferences);
        } else if (focusedPreviews.has(session)) {
            focusedPreviews.delete(session);
        } else {
            focusedPreviews.add(session);
        }
        fitInline();
        followTarget(true);
    });
    fitOnLoad();

    let preview: AdaptiveDialog | undefined;
    const open = () => {
        if (!wrapper.isConnected || preview) {
            return;
        }
        if (review) {
            if (liveZoom.isAtFit() && review.openFullscreen()) {
                inlineViewport.focus({preventScroll: true});
            }
            return;
        }
        const size = new ResizeObserver(() => zoom.layout());
        const dialog = new AdaptiveDialog({
            titleIcon: "iconImage",
            title: lang.flashcardImageOcclusion,
            width: "100vw",
            height: "100dvh",
            mobileSheet: {initiallyExpanded: true},
            content: `<div class="b3-dialog__content card__v2-image-preview">
<div class="card__v2-image-review-frame">
<div class="card__v2-image-review-layout"${window.siyuan.mobile ? " data-image-review-mobile" : ""}>
<div class="card__v2-image-preview-scroll" tabindex="0"></div>
<div class="card__v2-image-review-controls">
    ${iconButton("out", lang.zoomOut, "ZoomOut")}${iconButton("fit", lang.fitImage, "FullscreenExit")}${iconButton("in", lang.zoomIn, "ZoomIn")}
</div>
</div>
</div>
</div>`,
            destroyCallback: () => {
                size.disconnect();
                preview = undefined;
            },
        });
        preview = dialog;
        const viewport = dialog.element.querySelector<HTMLElement>(".card__v2-image-preview-scroll");
        const clone = wrapper.cloneNode(true) as HTMLElement;
        const previewImage = clone.querySelector("img");
        previewImage.removeAttribute("id");
        previewImage.removeAttribute("style");
        previewImage.draggable = false;
        viewport.appendChild(clone);
        const previewRegion = region && mountImageRegion(clone, previewImage, region);
        const previewContent = previewRegion?.frame || clone;
        const zoom = bindImageZoom(viewport, previewContent, previewImage, dialog.element, previewRegion, () => !window.siyuan.mobile);
        previewImage.addEventListener("load", zoom.layout, {once: true});
        size.observe(viewport);
        zoom.layout();
    };
    openButton?.addEventListener("click", open);
    const openImage = (event: MouseEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        open();
    };
    image.addEventListener("click", openImage, true);
    return {
        controls,
        setTarget: (next: typeof target) => {
            target = next;
            fitOnLoad();
        },
        destroy: () => {
            if (session && liveImageViewports.get(session) === reset) { liveImageViewports.delete(session); }
            inlineSize.disconnect();
            image.removeEventListener("load", fitOnLoad);
            image.removeEventListener("click", openImage, true);
            preview?.destroy();
        },
    };
};
