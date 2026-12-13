const segments = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : undefined;
const prefixes = new WeakSet<Element>();

// 找出与相邻标题共有的最长前缀。排序后只需比较左右邻居，避免逐对测量 DOM。
const commonPrefixLengths = (titles: string[]) => {
    const sorted = Array.from(new Set(titles)).sort();
    const result = new Map<string, number>();
    for (let i = 1; i < sorted.length; i++) {
        const a = sorted[i - 1];
        const b = sorted[i];
        let n = 0;
        while (n < a.length && a[n] === b[n]) n++;
        result.set(a, Math.max(result.get(a) || 0, n));
        result.set(b, n);
    }
    return result;
};

// 差异已清晰可见时不拆分。保留整组表情，英文至少露出三个字母或剩余的整个词。
const splitAt = (title: string, difference: number, width: number, textWidth: (length: number) => number) => {
    if (!segments || !difference || difference >= title.length || width < 64) return 0;
    const chars = Array.from(segments.segment(title));
    const index = chars.findIndex(char => char.index + char.segment.length > difference);
    let end = index;
    if (/^[a-z]$/i.test(chars[index].segment)) {
        while (end - index < 2 && /^[a-z]$/i.test(chars[end + 1]?.segment)) end++;
    }
    if (textWidth(chars[end].index + chars[end].segment.length) <= width - 12) return 0;
    let start = index;
    if (/^[a-z0-9]$/i.test(chars[index].segment)) {
        while (start > 0 && index - start < 3 && /^[a-z0-9]$/i.test(chars[start - 1].segment)) start--;
    } else {
        start = chars.length - index > 3 ? index - 1 : chars.length - 3;
    }
    return start > 1 ? chars[start - 1].index : 0;
};

const measureTitle = (label: HTMLElement, difference: number, active: boolean) => {
    // 重命名或异步加载可能已替换标题。只有自己生成的两个片段可以重新拼接，富文本保持原样。
    const split = prefixes.has(label.firstElementChild);
    const overflow = active && (split || label.scrollWidth > label.clientWidth);
    if (!overflow || (!split && (!difference || label.childNodes.length !== 1 || label.firstChild.nodeType !== Node.TEXT_NODE))) {
        return {label, split, clipped: overflow, offset: 0};
    }
    const style = getComputedStyle(label);
    const width = label.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const title = label.textContent;
    const nodes = split ? [label.firstChild.firstChild, label.lastChild.firstChild] : [label.firstChild];
    const range = document.createRange();
    // 两段分别按原文测量，不必为了判断能否完整显示而先改写 DOM。
    const textWidth = (length: number) => {
        let size = 0;
        for (const node of nodes) {
            if (length <= 0) break;
            range.setStart(node, 0);
            range.setEnd(node, Math.min(length, node.textContent.length));
            size += range.getBoundingClientRect().width;
            length -= node.textContent.length;
        }
        return size;
    };
    const size = textWidth(title.length);
    const clipped = size > width + .5;
    const offset = clipped && style.direction === "ltr" ? splitAt(title, difference, width, textWidth) : 0;
    return {label, split, clipped, offset, fadeEnd: offset > 0 && size - textWidth(offset) > width * .55};
};

export const observeDocumentTabs = (strip: HTMLElement, documents: () => HTMLElement[]) => {
    let frame = 0;
    const update = () => {
        frame = 0;
        if (!strip.isConnected || !strip.clientWidth) return;
        const tabs = documents().filter(item => item?.parentElement === strip);
        const cutout = strip.hasAttribute("data-android-tablet-tab-strip");
        // 只让达到原宽度上限的页签参与伸缩，短标题不补空白。挖孔屏继续使用系统留出的宽度。
        const rows = tabs.flatMap(item => {
            const label = item.querySelector<HTMLElement>(".item__text");
            const close = item.querySelector<HTMLElement>(".item__close");
            if (!label || !close) return [];
            const active = !item.classList.contains("item--pin") && !item.classList.contains("item--document-drop");
            return [{item, label, active, wide: active && !cutout && close.offsetLeft + close.offsetWidth >= 186}];
        });
        for (const row of rows) row.item.classList.toggle("item--wide", row.wide);
        const diff = commonPrefixLengths(rows.filter(row => row.active).map(row => row.label.textContent));
        const changes = rows.map(({label, active}) => measureTitle(label, diff.get(label.textContent), active));
        for (const {label, split, offset, clipped, fadeEnd} of changes) {
            label.classList.toggle("item__text--fade", fadeEnd || (clipped && !offset));
            label.classList.toggle("item__text--split", !!offset);
            if (offset && (!split || label.firstChild.textContent.length !== offset)) {
                const title = label.textContent;
                const head = document.createElement("span");
                prefixes.add(head);
                head.textContent = title.slice(0, offset);
                const tail = document.createElement("span");
                tail.textContent = title.slice(offset);
                label.replaceChildren(head, tail);
            } else if (!offset && split) {
                label.replaceChildren(label.textContent);
            }
        }
        observer.takeRecords();
    };
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(update);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(strip, {childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["class", "data-initdata", "data-android-tablet-tab-strip"]});
    const resize = new ResizeObserver(schedule);
    resize.observe(strip);
    resize.observe(strip.parentElement);
};
