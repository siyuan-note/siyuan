type Cutout = {left: number; right: number};
type HorizontalBounds = {left: number; right: number};

const cornerProperties = ["top-left", "top-right", "bottom-left", "bottom-right"];
const cutoutClearance = 4;
const minTabRowWidth = 112;
let cutout: Cutout | undefined;

export const initAndroidTabletInsets = (updateLayout: () => void) => {
    const root = document.documentElement;
    if (root.dataset.frontend !== "desktop" || !document.body.classList.contains("body--android") ||
        root.hasAttribute("data-android-tablet-insets")) return;
    let values: number[];
    let viewportWidth = 0;
    const sync = () => {
        viewportWidth = window.innerWidth;
        const [width, topLeft, topRight, bottomLeft, bottomRight, cutoutLeft, cutoutRight, cutoutHeight] = values;
        const scale = viewportWidth / width;
        [topLeft, topRight, bottomLeft, bottomRight].forEach((value, index) => {
            root.style.setProperty(`--android-tablet-${cornerProperties[index]}`, `${Math.ceil(value * scale)}px`);
        });
        cutout = cutoutHeight && cutoutLeft < cutoutRight && cutoutRight < width ? {
            left: Math.floor(cutoutLeft * scale) - cutoutClearance,
            right: Math.ceil(cutoutRight * scale) + cutoutClearance,
        } : undefined;
        root.style.setProperty("--android-tablet-cutout-height", `${cutout ? Math.ceil(cutoutHeight * scale) : 0}px`);
        root.toggleAttribute("data-android-tablet-cutout", !!cutout);
        if (!cutout) {
            root.removeAttribute("data-android-tablet-toolbar-fallback");
            root.removeAttribute("data-android-tablet-tabs-fallback");
        }
        updateLayout();
    };
    window.addEventListener("siyuan-android-tablet-insets", (event: CustomEvent<number[]>) => {
        const next = event.detail;
        if (!Array.isArray(next) || next.length !== 8 || next[0] <= 0 ||
            next.some(value => !Number.isFinite(value) || value < 0)) return;
        values = next;
        sync();
    });
    window.addEventListener("resize", () => {
        if (values && viewportWidth !== window.innerWidth) sync();
    });
    root.setAttribute("data-android-tablet-insets", "");
};

const useCutout = () => cutout &&
    !document.documentElement.hasAttribute("data-android-tablet-toolbar-fallback") &&
    !document.documentElement.hasAttribute("data-android-tablet-tabs-fallback");

const widerSegment = (bounds: HorizontalBounds, gap: Cutout) => {
    if (bounds.right <= gap.left || bounds.left >= gap.right) return bounds;
    const left = {left: bounds.left, right: gap.left};
    const right = {left: gap.right, right: bounds.right};
    return left.right - left.left >= right.right - right.left ? left : right;
};

export const fitAndroidTabletToolbar = (drag: HTMLElement) => {
    if (!cutout) return false;
    const root = document.documentElement;
    const fused = document.body.classList.contains("body--toolbar-hide");
    if (!fused) root.removeAttribute("data-android-tablet-tabs-fallback");
    const bounds = drag.getBoundingClientRect();
    const fits = bounds.left <= cutout.left && bounds.right >= cutout.right;
    root.toggleAttribute("data-android-tablet-toolbar-fallback", !fits);
    if (!useCutout()) return false;
    if (!fused) {
        // 标题与工具栏按钮分开布局，放到挖孔一侧较宽的空间内。
        const title = widerSegment(bounds, cutout);
        drag.style.paddingLeft = `${title.left - bounds.left}px`;
        drag.style.paddingRight = `${bounds.right - title.right}px`;
    }
    return true;
};

export const fitAndroidTabletTabs = (rows: HorizontalBounds[], toolbar: HorizontalBounds) => {
    if (!cutout) return;
    const gap = cutout;
    const needsFallback = rows.some(row => {
        if (row.right <= gap.left || row.left >= gap.right) return false;
        const width = widerSegment({left: Math.max(row.left, toolbar.left), right: Math.min(row.right, toolbar.right)}, gap);
        return width.right - width.left < minTabRowWidth;
    });
    document.documentElement.toggleAttribute("data-android-tablet-tabs-fallback", needsFallback);
};

export const getAndroidTabletTabBounds = (row: HorizontalBounds, toolbar: HorizontalBounds) => {
    if (!useCutout()) return;
    const bounds = {left: Math.max(row.left, toolbar.left), right: Math.min(row.right, toolbar.right)};
    const segment = widerSegment(bounds, cutout);
    if (segment.right - segment.left >= minTabRowWidth) return segment;
};
