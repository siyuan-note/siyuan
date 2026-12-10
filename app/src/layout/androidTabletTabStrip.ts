type Gap = {left: number; right: number};
type TabBox = {item: HTMLElement; left: number; right: number};

type Strip = {
    gap: Gap;
    shifted?: {item: HTMLElement; width: number};
    remove: () => void;
};

const strips = new WeakMap<HTMLElement, Strip>();
const stripAttribute = "data-android-tablet-tab-strip";
const breakAttribute = "data-android-tablet-tab-break";
const marginProperty = "--android-tablet-tab-margin-left";

const clearShift = (strip: Strip) => {
    strip.shifted?.item.removeAttribute(breakAttribute);
    strip.shifted?.item.style.removeProperty(marginProperty);
    strip.shifted = undefined;
};

const updateStrip = (element: HTMLElement, strip: Strip, reveal?: HTMLElement) => {
    element.querySelectorAll<HTMLElement>(`:scope > [${breakAttribute}]`).forEach(item => {
        if (item === strip.shifted?.item) return;
        item.removeAttribute(breakAttribute);
        item.style.removeProperty(marginProperty);
    });
    const rect = element.getBoundingClientRect();
    const left = Math.max(0, strip.gap.left - rect.left);
    const right = Math.min(element.clientWidth, strip.gap.right - rect.left);
    if (right <= left || right >= element.clientWidth) return;
    const style = getComputedStyle(element);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingRight = parseFloat(style.paddingRight) || 0;
    const viewportRight = element.clientWidth - paddingRight;
    const rightWidth = viewportRight - right;
    element.style.setProperty("--android-tablet-tab-gap-left", `${left}px`);
    element.style.setProperty("--android-tablet-tab-gap-right", `${right}px`);
    element.style.setProperty("--android-tablet-tab-max-width", `${Math.max(34, Math.floor(Math.min(left - paddingLeft, rightWidth)) - 8)}px`);

    const previousScroll = element.scrollLeft;
    let afterBreak = false;
    const boxes: TabBox[] = Array.from(element.children, (item: HTMLElement) => {
        if (item === strip.shifted?.item) afterBreak = true;
        const box = item.getBoundingClientRect();
        const offset = previousScroll - rect.left - (afterBreak ? strip.shifted?.width ?? 0 : 0);
        return {item, left: box.left + offset, right: box.right + offset};
    }).filter(box => box.right > box.left);
    const last = boxes.at(-1);
    // 保持原有页签顺序，在第一个放不下的页签前留出缺口。
    const breakAt = (scroll: number) => {
        const item = boxes.find(box => box.right - scroll > left);
        return {item, width: item ? Math.max(0, Math.ceil(right - item.left + scroll)) : 0};
    };
    const fits = !last || last.right + breakAt(0).width <= viewportRight;
    // 滚到底时，末尾一组完整页签仍能放进挖孔右侧。
    const rightGroup = fits ? 0 : boxes.findIndex(box => last.right - box.left <= rightWidth + 0.5);
    const maxScroll = !fits && rightGroup > 0 ? Math.max(0, Math.ceil(boxes[rightGroup - 1].right - left)) : 0;
    let scroll = Math.min(previousScroll, maxScroll);
    const selected = reveal && boxes.find(box => box.item === reveal);
    if (selected) {
        const split = breakAt(scroll);
        const shift = split.item && selected.left >= split.item.left ? split.width : 0;
        if (selected.left - scroll < 0 || selected.right - scroll + shift > viewportRight) {
            const index = boxes.indexOf(selected);
            const next = selected.left - scroll < 0 ? selected.left - paddingLeft : (boxes[index - 1]?.right ?? 0) - left;
            scroll = Math.max(0, Math.min(maxScroll, Math.ceil(next)));
        }
    }
    const split = breakAt(scroll);
    const item = split.item?.item;
    if (item !== strip.shifted?.item || split.width !== (strip.shifted?.width ?? 0)) {
        // 移动缺口时先预留变化量，避免浏览器在两次写入之间夹紧滚动位置。
        element.style.setProperty("--android-tablet-tab-tail", `${maxScroll + (strip.shifted?.width ?? 0)}px`);
        clearShift(strip);
        if (item && split.width) {
            const marginLeft = parseFloat(getComputedStyle(item).marginLeft) || 0;
            item.style.setProperty(marginProperty, `${marginLeft + split.width}px`);
            item.setAttribute(breakAttribute, "");
            strip.shifted = {item, width: split.width};
        }
    }
    const tail = fits ? 0 : Math.max(0, Math.ceil(viewportRight + maxScroll - last.right - split.width));
    element.style.setProperty("--android-tablet-tab-tail", `${tail}px`);
    if (Math.abs(element.scrollLeft - scroll) > 0.5) element.scrollLeft = scroll;
};

export const setAndroidTabletTabStripGap = (element: HTMLElement, gap?: Gap) => {
    const current = strips.get(element);
    if (!gap) {
        if (current) {
            current.remove();
            clearShift(current);
            element.removeAttribute(stripAttribute);
            for (const name of ["gap-left", "gap-right", "max-width", "tail"]) {
                element.style.removeProperty(`--android-tablet-tab-${name}`);
            }
            strips.delete(element);
        }
        return;
    }
    if (current) {
        current.gap = gap;
        updateStrip(element, current);
        return;
    }
    const update = () => {
        if (!element.isConnected) {
            setAndroidTabletTabStripGap(element);
            return;
        }
        updateStrip(element, strip);
    };
    const observe = new MutationObserver(update);
    const resize = new ResizeObserver(update);
    const strip: Strip = {gap, remove: () => {
        observe.disconnect();
        resize.disconnect();
        element.removeEventListener("scroll", update);
    }};
    strips.set(element, strip);
    element.setAttribute(stripAttribute, "");
    element.addEventListener("scroll", update, {passive: true});
    observe.observe(element, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"]});
    resize.observe(element);
    updateStrip(element, strip, element.querySelector(".item--focus"));
};

export const revealAndroidTabletTab = (element: HTMLElement, tab: HTMLElement) => {
    const strip = strips.get(element);
    if (!strip) return false;
    updateStrip(element, strip, tab);
    return true;
};
