type Cutout = {left: number; right: number};
type HorizontalBounds = {left: number; right: number};
type Corner = [radius: number, horizontal: number, vertical: number];
type CutoutSample = [top: number, left: number, right: number];
type DisplayInsets = number[] & {corners?: Corner[]; cutoutProfile?: CutoutSample[]};

const cornerProperties = ["top-left", "top-right", "bottom-left", "bottom-right"];
const cutoutClearance = 2;
const minTabRowWidth = 112;
let cutout: Cutout | undefined;
let refreshCutout: (() => void) | undefined;

const cornerPadding = ([radius, horizontal, vertical]: Corner, scale: number, edgeDistance: number) => {
    const distance = Math.min(radius, vertical - Math.max(0, edgeDistance) / scale);
    if (distance <= 0) return 0;
    const inset = (horizontal - Math.sqrt(radius * radius - distance * distance)) * scale;
    return inset > 0 ? Math.ceil(inset) + 1 : 0;
};

const edgeDistances = (bar: HTMLElement, isBottom: boolean) => {
    const controls = Array.from(bar.children).filter(element =>
        element.matches(".toolbar__item, [data-topbar-entry], [data-statusbar-entry]:not([data-statusbar-entry=spacer])"));
    const boxes = controls.map(element => element.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0);
    return [boxes[0], boxes.at(-1)].map(box => box ? (isBottom ? innerHeight - box.bottom : box.top) : 0);
};

export const initAndroidTabletInsets = (updateLayout: () => void) => {
    const root = document.documentElement;
    if (root.dataset.frontend !== "desktop" || !document.body.classList.contains("body--android") ||
        root.hasAttribute("data-android-tablet-insets")) return;
    const toolbar = document.getElementById("toolbar");
    const status = document.getElementById("status");
    if (!toolbar || !status) return;
    let values: DisplayInsets;
    let viewportWidth = 0;
    const syncCutout = () => {
        if (!values) return;
        const [width, , , , , cutoutLeft, cutoutRight, cutoutHeight] = values;
        const scale = innerWidth / width;
        if (!cutoutHeight || cutoutLeft >= cutoutRight || cutoutRight >= width) {
            cutout = undefined;
            return;
        }
        const toolbarTop = toolbar.getBoundingClientRect().top;
        const left = Math.floor(cutoutLeft * scale) - cutoutClearance;
        const right = Math.ceil(cutoutRight * scale) + cutoutClearance;
        const toolbarTargets = [...toolbar.querySelectorAll(":scope > .toolbar__item, :scope > [data-topbar-entry]")]
            .map(item => item.getBoundingClientRect()).filter(box => box.right > left && box.left < right);
        const fused = document.body.classList.contains("body--toolbar-hide");
        const tabTargets = fused ? [...document.querySelectorAll(
            ".layout-tab-bar > .item[data-type=tab-header], .layout-tab-bar--readonly .block__icon"
        )].map(item => item.getBoundingClientRect()) : [];
        const targets = [...toolbarTargets, ...tabTargets].filter(box => box.width > 0 && box.height > 0 &&
            box.top >= toolbarTop && box.top < toolbarTop + cutoutHeight * scale);
        const top = targets.length ? Math.min(...targets.map(box => box.top - toolbarTop)) : 0;
        const sample = values.cutoutProfile?.filter(([y]) => y * scale <= Math.max(0, top - 1)).at(-1);
        cutout = {
            left: Math.floor((sample?.[1] ?? cutoutLeft) * scale) - cutoutClearance,
            right: Math.ceil((sample?.[2] ?? cutoutRight) * scale) + cutoutClearance,
        };
    };
    refreshCutout = syncCutout;
    const syncCorners = () => {
        if (!values) return;
        const scale = innerWidth / values[0];
        const corners = values.corners;
        const distances = corners ? [...edgeDistances(toolbar, false), ...edgeDistances(status, true)] : [];
        let changed = false;
        cornerProperties.forEach((name, index) => {
            const padding = corners ? cornerPadding(corners[index], scale, distances[index]) : Math.ceil(values[index + 1] * scale);
            const property = `--android-tablet-${name}`;
            const next = `${padding}px`;
            if (root.style.getPropertyValue(property) === next) return;
            root.style.setProperty(property, next);
            changed = true;
        });
        return changed;
    };
    const sync = () => {
        viewportWidth = window.innerWidth;
        const [width, , , , , cutoutLeft, cutoutRight, cutoutHeight] = values;
        const scale = viewportWidth / width;
        const hasCutout = cutoutHeight > 0 && cutoutLeft < cutoutRight && cutoutRight < width;
        root.style.setProperty("--android-tablet-cutout-height", `${hasCutout ? Math.ceil(cutoutHeight * scale) : 0}px`);
        root.toggleAttribute("data-android-tablet-cutout", hasCutout);
        root.toggleAttribute("data-android-tablet-cutout-profile", hasCutout && !!values.cutoutProfile?.some(([, left, right]) =>
            left > cutoutLeft || right < cutoutRight));
        if (!hasCutout) {
            root.removeAttribute("data-android-tablet-toolbar-fallback");
            root.removeAttribute("data-android-tablet-tabs-fallback");
        }
        syncCutout();
        syncCorners();
        updateLayout();
    };
    window.addEventListener("siyuan-android-tablet-insets", (event: CustomEvent<DisplayInsets>) => {
        const next = event.detail;
        if (!Array.isArray(next) || next.length !== 8 || next[0] <= 0 ||
            next.some(value => !Number.isFinite(value) || value < 0)) return;
        const corners = next.corners;
        const profile = next.cutoutProfile;
        values = [...next];
        if (Array.isArray(corners) && corners.length === 4 && corners.every(corner =>
            Array.isArray(corner) && corner.length === 3 && corner.every(value => Number.isFinite(value) && value >= 0))
        ) values.corners = corners;
        if (Array.isArray(profile) && profile.every(sample => Array.isArray(sample) && sample.length === 3 &&
            sample.every(value => Number.isFinite(value) && value >= 0) &&
            sample[1] >= next[5] && sample[1] < sample[2] && sample[2] <= next[6])) values.cutoutProfile = profile;
        root.setAttribute("data-android-tablet-measured", "");
        sync();
    });
    window.addEventListener("resize", () => {
        if (values && viewportWidth !== window.innerWidth) sync();
    });
    const observer = new ResizeObserver(() => {
        if (!values) return;
        const before = cutout;
        syncCutout();
        if (syncCorners() || before?.left !== cutout?.left || before?.right !== cutout?.right) updateLayout();
    });
    observer.observe(toolbar);
    observer.observe(status);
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
    refreshCutout?.();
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
    refreshCutout?.();
    if (!cutout) return;
    const gap = cutout;
    document.documentElement.toggleAttribute("data-android-tablet-toolbar-fallback",
        toolbar.left > gap.left || toolbar.right < gap.right);
    const needsFallback = rows.some(row => {
        if (row.right <= gap.left || row.left >= gap.right) return false;
        const width = widerSegment({left: Math.max(row.left, toolbar.left), right: Math.min(row.right, toolbar.right)}, gap);
        return width.right - width.left < minTabRowWidth;
    });
    document.documentElement.toggleAttribute("data-android-tablet-tabs-fallback", needsFallback);
};

export const getAndroidTabletTabBounds = (row: HorizontalBounds, toolbar: HorizontalBounds, actionsWidth?: number) => {
    if (!useCutout()) return;
    const bounds = {left: Math.max(row.left, toolbar.left), right: Math.min(row.right, toolbar.right)};
    // 两侧都至少能容纳一个页签时，新建和列表按钮留在右端。
    if (actionsWidth !== undefined && cutout.left - bounds.left >= 64 && bounds.right - cutout.right >= 64 + actionsWidth) {
        return {...bounds, gap: cutout};
    }
    const segment = widerSegment(bounds, cutout);
    if (segment.right - segment.left >= minTabRowWidth) return {...segment, gap: undefined};
};
