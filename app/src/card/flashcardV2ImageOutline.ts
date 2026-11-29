import {isEncryptedBox} from "../util/pathName";

interface IImageOutlineShape {
    type: "rectangle" | "ellipse" | "polygon";
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    points?: Array<{x: number, y: number}>;
}

export const canShowFlashcardImageOutline = (image: HTMLImageElement) => {
    const editor = image.closest(".protyle-wysiwyg")?.closest(".protyle");
    const asset = image.getAttribute("data-src");
    return !!editor && editor.getAttribute("data-protyle-lite") !== "true" &&
        !window.siyuan.isPublish && !isEncryptedBox(editor.getAttribute("data-notebook-id")) &&
        asset?.startsWith("assets/") && !/[?&]box=/.test(asset);
};

let removeOutline: (() => void) | undefined;

export const showFlashcardImageOutline = (image: HTMLImageElement, shapes: IImageOutlineShape[], signal?: AbortSignal) => {
    if (!image.isConnected || !shapes.length || signal?.aborted || !canShowFlashcardImageOutline(image)) {
        return;
    }
    removeOutline?.();
    const canvas = document.createElement("canvas");
    canvas.className = "card__v2-image-outline";
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (!context) {
        return;
    }
    document.body.append(canvas);
    const controller = new AbortController();
    const clip = image.closest(".protyle-content");
    const dispose = () => {
        controller.abort();
        observer.disconnect();
        visibility.disconnect();
        signal?.removeEventListener("abort", dispose);
        canvas.remove();
        if (removeOutline === dispose) {
            removeOutline = undefined;
        }
    };
    const update = () => {
        if (!image.isConnected || !canShowFlashcardImageOutline(image)) {
            dispose();
            return;
        }
        const rect = image.getBoundingClientRect();
        const boundary = clip?.getBoundingClientRect();
        const width = rect.width;
        const height = rect.height;
        canvas.hidden = width === 0 || height === 0;
        canvas.style.left = `${rect.left}px`;
        canvas.style.top = `${rect.top}px`;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        if (boundary) {
            const sides = [boundary.top - rect.top, rect.right - boundary.right,
                rect.bottom - boundary.bottom, boundary.left - rect.left];
            canvas.style.clipPath = `inset(${sides.map(size => `${Math.max(0, size)}px`).join(" ")})`;
        }
        const ratio = Math.min(window.devicePixelRatio || 1, 2048 / Math.max(1, width, height));
        const pixelWidth = Math.round(width * ratio);
        const pixelHeight = Math.round(height * ratio);
        if (canvas.width === pixelWidth && canvas.height === pixelHeight && canvas.dataset.ready) {
            return;
        }
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        canvas.dataset.ready = "true";
        context.scale(ratio, ratio);
        context.strokeStyle = context.fillStyle = getComputedStyle(canvas).color;
        context.lineWidth = 2;
        for (const shape of shapes) {
            context.beginPath();
            if (shape.type === "polygon") {
                for (const [index, point] of (shape.points || []).entries()) {
                    if (index === 0) {
                        context.moveTo(point.x * width, point.y * height);
                    } else {
                        context.lineTo(point.x * width, point.y * height);
                    }
                }
                context.closePath();
            } else {
                const x = (shape.x || 0) * width;
                const y = (shape.y || 0) * height;
                const w = (shape.width || 0) * width;
                const h = (shape.height || 0) * height;
                if (shape.type === "ellipse") {
                    context.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
                } else {
                    context.rect(x, y, w, h);
                }
            }
            context.globalAlpha = .12;
            context.fill();
            context.globalAlpha = .68;
            context.stroke();
        }
    };
    const observer = new ResizeObserver(update);
    const visibility = new IntersectionObserver(entries => {
        if (!entries[0]?.isIntersecting) {
            dispose();
        }
    });
    removeOutline = dispose;
    observer.observe(image);
    visibility.observe(image);
    signal?.addEventListener("abort", dispose, {once: true});
    window.addEventListener("scroll", update, {capture: true, signal: controller.signal});
    window.addEventListener("resize", update, {signal: controller.signal});
    if (!signal) {
        window.addEventListener("pointerdown", dispose, {capture: true, once: true, signal: controller.signal});
        window.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                dispose();
            }
        }, {signal: controller.signal});
    }
    update();
};
