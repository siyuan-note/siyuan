import {getDocTreeItem, setDocTreeAttribute} from "../../layout/dock/docTree/rowData";

const titleGroup = (title: HTMLElement) => {
    const item = getDocTreeItem(title);
    if (!item || item.kind !== "document" || item.unavailable) return;
    // 展开分支按实际出现位置分组。置顶根节点没有树内父级，按来源笔记本和父路径分组。
    if (item.parentKey) return item.parentKey;
    if (item.path.startsWith("/")) return `pinned:${item.notebookId}:${item.path.slice(0, item.path.lastIndexOf("/"))}`;
};

interface ITitleScroll {
    group: string | undefined;
    range: number;
    left: number;
}

const updateFade = ({range, left}: ITitleScroll, title: HTMLElement) => {
    const start = left > 0;
    const end = left < range - 0.5;
    setDocTreeAttribute(title, "data-title-fade", start ? (end ? "both" : "left") : (end ? "right" : undefined));
};

export const bindTreeTitleScroll = (panel: HTMLElement, signal: AbortSignal) => {
    const titles = new Map<HTMLElement, ITitleScroll>();
    const progress = new Map<string, number>();
    const apply = (changed: Map<HTMLElement, ITitleScroll>) => {
        changed.forEach(({group, range}, title) => {
            if (range && group && progress.has(group)) title.scrollLeft = range * progress.get(group);
        });
        // 浏览器会按设备像素取整，批量记下实际位置，避免联动产生的 scroll 反向驱动其他标题。
        changed.forEach((state, title) => state.left = title.scrollLeft);
        changed.forEach(updateFade);
    };

    panel.addEventListener("scroll", event => {
        const title = event.target;
        if (!(title instanceof HTMLElement)) return;
        const state = titles.get(title);
        if (!state || !state.range || state.left === title.scrollLeft) return;
        if (state.range !== title.scrollWidth - title.clientWidth) {
            schedule();
            return;
        }
        state.left = title.scrollLeft;
        if (state.group) {
            const ratio = state.left >= state.range - 0.5 ? 1 : Math.max(0, state.left / state.range);
            progress.set(state.group, ratio);
            const peers = new Map<HTMLElement, ITitleScroll>();
            titles.forEach((other, peer) => {
                if (peer !== title && other.group === state.group && other.range) peers.set(peer, other);
            });
            apply(peers);
        }
        updateFade(state, title);
    }, {capture: true, passive: true, signal});

    // 虚拟列表只保留已挂载行的分组。新挂载的同级标题和异步更新的富文本标题沿用当前进度。
    let frame = 0;
    const refresh = () => {
        frame = 0;
        const groups = new Set<string>();
        const changed = new Map<HTMLElement, ITitleScroll>();
        const current = new Set(panel.querySelectorAll<HTMLElement>(".file-tree__row > .b3-list-item__text"));
        titles.forEach((_, title) => {
            if (!current.has(title)) {
                resize.unobserve(title);
                titles.delete(title);
            }
        });
        current.forEach(title => {
            const previous = titles.get(title);
            if (!previous) resize.observe(title);
            const group = titleGroup(title);
            if (group) groups.add(group);
            const range = title.scrollWidth - title.clientWidth;
            // 富文本标题可能保留原节点和宽度，但行重绘时会重置节点属性。
            if (previous && previous.range === range && previous.group === group &&
                (!range || title.hasAttribute("data-title-fade"))) return;
            const state = {group, range, left: 0};
            titles.set(title, state);
            changed.set(title, state);
        });
        progress.forEach((_, key) => {
            if (!groups.has(key)) progress.delete(key);
        });
        apply(changed);
    };
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(refresh);
    };
    const resize = new ResizeObserver(schedule);
    const changes = new MutationObserver(schedule);
    changes.observe(panel, {childList: true, characterData: true, subtree: true});
    signal.addEventListener("abort", () => {
        cancelAnimationFrame(frame);
        resize.disconnect();
        changes.disconnect();
    }, {once: true});
    schedule();
};
