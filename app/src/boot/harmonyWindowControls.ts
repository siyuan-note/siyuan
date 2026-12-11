interface IHarmonyWindowControlsGeometry {
    windowWidth: number;
    rightInset: number;
    bottom: number;
    movable: boolean;
}

type DragBounds = [left: number, top: number, right: number, bottom: number];

const getGeometry = (value: unknown): IHarmonyWindowControlsGeometry | undefined => {
    if (!value || typeof value !== "object" || !("windowWidth" in value) || !("rightInset" in value) ||
        !("bottom" in value) || !("movable" in value)) {
        return;
    }
    const {windowWidth, rightInset, bottom, movable} = value;
    if (typeof windowWidth === "number" && Number.isFinite(windowWidth) &&
        typeof rightInset === "number" && rightInset > 0 && rightInset < windowWidth &&
        typeof bottom === "number" && Number.isFinite(bottom) && bottom > 0 && typeof movable === "boolean") {
        return {windowWidth, rightInset, bottom, movable};
    }
};

export const initHarmonyWindowControls = () => {
    const bridge = window.SiYuanHarmonyWindowControls;
    const toolbar = document.getElementById("toolbar");
    const gap = toolbar?.querySelector<HTMLElement>(".toolbar__window-gap");
    if (!bridge || window !== window.top || !gap || !document.body.classList.contains("body--harmony")) {
        return;
    }
    const root = document.documentElement;
    const rail = toolbar.querySelector<HTMLElement>("#drag");
    const multiAreaBridge = bridge as typeof bridge & {setDragAreas?(bounds: string): void};
    const supportsDragAreas = typeof multiAreaBridge.setDragAreas === "function";
    let geometry: IHarmonyWindowControlsGeometry | undefined;
    let dragArea = "";
    let frame = 0;
    let tabSpacers: HTMLElement[] = [];

    const getDragAreas = (): DragBounds[] => {
        if (!geometry?.movable || window.innerWidth <= 0) {
            return [];
        }
        const scale = geometry.windowWidth / window.innerWidth;
        const rightLimit = geometry.windowWidth - geometry.rightInset;
        const toolbarRect = toolbar.getBoundingClientRect();
        const bounds: DragBounds[] = [];
        const addBounds = (element: HTMLElement, clipLeft = toolbarRect.left, clipRight = toolbarRect.right) => {
            const rect = element.getBoundingClientRect();
            const left = Math.max(rect.left, clipLeft, 0);
            const right = Math.min(rect.right, clipRight, rightLimit / scale);
            const top = Math.max(rect.top, toolbarRect.top, 0);
            const bottom = Math.min(rect.bottom, toolbarRect.bottom);
            if (left < right && top < bottom &&
                document.elementFromPoint((left + right) / 2, (top + bottom) / 2) === element) {
                bounds.push([left * scale, top * scale, Math.min(right * scale, rightLimit), bottom * scale]);
            }
        };

        addBounds(gap);
        if (!rail || rail.dataset.topbarReordering === "true") {
            return bounds;
        }
        if (!document.body.classList.contains("body--toolbar-hide")) {
            addBounds(rail);
            return bounds;
        }
        const railRect = rail.getBoundingClientRect();
        // 沿用桌面端由页签布局给出的两侧留白，以及页签操作按钮之间的空白。
        const leftWidth = parseFloat(getComputedStyle(rail, "::before").width) || 0;
        const rightWidth = parseFloat(getComputedStyle(rail, "::after").width) || 0;
        addBounds(rail, railRect.left, railRect.left + leftWidth);
        addBounds(rail, railRect.right - rightWidth, railRect.right);
        tabSpacers.forEach(spacer => addBounds(spacer, railRect.left, railRect.right));
        return bounds;
    };

    const updateDragArea = () => {
        frame = 0;
        if (supportsDragAreas) {
            const next = JSON.stringify(getDragAreas());
            if (next !== dragArea) {
                multiAreaBridge.setDragAreas(next);
                dragArea = next;
            }
            return;
        }
        const rect = gap.getBoundingClientRect();
        const visible = geometry?.movable && window.innerWidth > 0 && rect.width > 0 && rect.height > 0 &&
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === gap;
        const scale = visible ? geometry.windowWidth / window.innerWidth : 0;
        const bounds = visible ? [rect.left * scale, rect.top * scale, rect.right * scale, rect.bottom * scale] : [0, 0, 0, 0];
        const next = bounds.join(",");
        if (next !== dragArea) {
            bridge.setDragArea(bounds[0], bounds[1], bounds[2], bounds[3]);
            dragArea = next;
        }
    };
    const scheduleDragArea = () => {
        if (!frame) {
            frame = window.requestAnimationFrame(updateDragArea);
        }
    };
    const applyGeometry = () => {
        if (geometry && window.innerWidth > 0) {
            const scale = window.innerWidth / geometry.windowWidth;
            root.setAttribute("data-harmony-window-controls", geometry.movable ? "movable" : "visible");
            root.style.setProperty("--harmony-window-controls-inset", `${Math.ceil(geometry.rightInset * scale)}px`);
            root.style.setProperty("--harmony-window-controls-bottom", `${Math.ceil(geometry.bottom * scale)}px`);
        } else {
            root.removeAttribute("data-harmony-window-controls");
            root.style.removeProperty("--harmony-window-controls-inset");
            root.style.removeProperty("--harmony-window-controls-bottom");
        }
        scheduleDragArea();
    };

    try {
        geometry = getGeometry(JSON.parse(bridge.connect()));
    } catch (error) {
        console.warn("connect Harmony window controls failed:", error);
        return;
    }
    window.addEventListener("siyuan-harmony-window-controls", (event: CustomEvent<unknown>) => {
        geometry = getGeometry(event.detail);
        dragArea = "";
        window.dispatchEvent(new Event("resize"));
    });
    window.addEventListener("resize", applyGeometry);
    const resizeObserver = new ResizeObserver(scheduleDragArea);
    resizeObserver.observe(toolbar);
    resizeObserver.observe(gap);
    const observer = new MutationObserver(scheduleDragArea);
    observer.observe(toolbar, {attributes: true, attributeFilter: ["class", "data-hide"], childList: true, subtree: true});
    observer.observe(document.body, {attributes: true, attributeFilter: ["class"], childList: true});
    if (supportsDragAreas && rail) {
        resizeObserver.observe(rail);
        observer.observe(rail, {attributes: true, attributeFilter: ["style", "data-topbar-reordering"]});
        const updateTabSpacers = () => {
            const next = Array.from(document.querySelectorAll<HTMLElement>(
                ".layout-tab-row--harmony-controls > .layout-tab-bar--readonly .item--readonly > .fn__flex-1"));
            tabSpacers.filter(spacer => !next.includes(spacer)).forEach(spacer => resizeObserver.unobserve(spacer));
            next.filter(spacer => !tabSpacers.includes(spacer)).forEach(spacer => resizeObserver.observe(spacer));
            tabSpacers = next;
            scheduleDragArea();
        };
        window.addEventListener("siyuan-harmony-tab-layout", updateTabSpacers);
        updateTabSpacers();
    }
    applyGeometry();
    if (geometry) {
        window.dispatchEvent(new Event("resize"));
    }
};
