import {Constants} from "../constants";
import {hideTooltip, isTooltipOpenFor} from "../dialog/tooltip";
import {toggleMenu} from "../menus/menuToggle";
import {isEncryptedBox} from "../util/pathName";

const sourceSelector = `[data-node-id][${Constants.DATA_FLASHCARD_SOURCE}="true"]`;
const pendingSourceSelector = `[data-node-id][${Constants.DATA_FLASHCARD_SOURCE}="pending"]`;
const sourceSelectors = `${sourceSelector}, ${pendingSourceSelector}`;
const badgeSelector = "[data-flashcard-badge]";
const badgeSources = new WeakMap<HTMLButtonElement, ReadonlyMap<string, Element>>();

const pendingSourceBlocks = new Set<Element>();
const paragraphGroups = new WeakMap<Element, string>();
const observedParents = new WeakSet<Element>();
const paragraphSelector = '[data-type="NodeParagraph"]';

const markerRequests = new WeakMap<Element, symbol>();

// 只连接同一卡源在同一容器中的相邻段落。卡源 ID 不写入块属性，避免复制或拆分时继承。
const updateParagraphBar = (block: Element) => {
    if (!block?.matches(paragraphSelector)) { return; }
    const group = !block.parentElement?.matches('.sb[data-sb-layout="col"]') && paragraphGroups.get(block);
    const before = group && paragraphGroups.get(block.previousElementSibling) === group;
    const after = group && paragraphGroups.get(block.nextElementSibling) === group;
    if (before || after) {
        block.setAttribute("data-flashcard-bar", before ? (after ? "middle" : "end") : "start");
    } else if (block.hasAttribute("data-flashcard-bar")) {
        block.removeAttribute("data-flashcard-bar");
    }
};

const updateParagraphGroup = (block: Element, group?: string) => {
    if (!block.matches(paragraphSelector)) { return; }
    if (group === undefined) {
        paragraphGroups.delete(block);
    } else {
        paragraphGroups.set(block, group);
    }
    // 普通段落的插入、移除或移动也会改变两侧卡片的边界，只观察直接子节点。
    const parent = block.parentElement;
    if (group && parent && !observedParents.has(parent)) {
        observedParents.add(parent);
        new MutationObserver(records => {
            for (const record of records) {
                for (const node of [record.previousSibling, ...Array.from(record.addedNodes), record.nextSibling]) {
                    if (node instanceof Element) { updateParagraphBar(node); }
                }
            }
        }).observe(parent, {childList: true});
    }
    updateParagraphBar(block.previousElementSibling);
    updateParagraphBar(block);
    updateParagraphBar(block.nextElementSibling);
};

const resolveSourceMarkers = async (blocks: Element[], selector: string) => {
    if (!blocks.length) { return; }
    const request = Symbol();
    blocks.forEach(block => markerRequests.set(block, request));
    try {
        await fetchSourceMarkers(blocks, selector, request);
    } finally {
        for (const block of blocks) {
            if (markerRequests.get(block) === request) { markerRequests.delete(block); }
        }
    }
};

const fetchSourceMarkers = async (blocks: Element[], selector: string, request: symbol) => {
    const {fetchSyncPost} = await import("../util/fetch");
    const blocksByID = new Map<string, Element[]>();
    for (const block of blocks) {
        const id = block.getAttribute("data-node-id");
        const group = blocksByID.get(id) || [];
        group.push(block);
        blocksByID.set(id, group);
    }
    const ids = Array.from(blocksByID.keys());
    for (let offset = 0; offset < ids.length; offset += 256) {
        const blockIDs = ids.slice(offset, offset + 256);
        const response = await fetchSyncPost("/api/flashcard/getSourceBlockMarkers", {blockIDs}, undefined, false);
        if (response.code !== 0 || !response.data) { continue; }
        for (const id of blockIDs) {
            for (const block of blocksByID.get(id)) {
                // 加载期间可能已完成编辑、制卡或切换文档，只更新仍在等待的原块。
                if (block.getAttribute("data-node-id") === id && block.matches(selector) && markerRequests.get(block) === request) {
                    updateSourceMarker(block, Object.hasOwn(response.data, id), response.data[id]);
                }
            }
        }
    }
};

const queueSourceMarker = (block: Element) => {
    if (pendingSourceBlocks.has(block) || markerRequests.has(block)) { return; }
    pendingSourceBlocks.add(block);
    if (pendingSourceBlocks.size === 1) {
        queueMicrotask(() => {
            const blocks = Array.from(pendingSourceBlocks);
            pendingSourceBlocks.clear();
            void resolveSourceMarkers(blocks, sourceSelectors).catch((): undefined => undefined);
        });
    }
};

// 一个卡源可能引用多个块，同一块也可能属于其他卡源。移除后按当前标记批量复核。
export const refreshFlashcardV2Badges = () => resolveSourceMarkers(
    Array.from(document.querySelectorAll(`.protyle-title${sourceSelector}, .protyle-wysiwyg ${sourceSelector}`)), sourceSelector)
    .catch(error => console.error("Flashcard badge refresh failed", error));

const firstAlignedBlock = (block: Element) => {
    if (block.matches('[data-type="NodeList"]')) {
        const first = block.firstElementChild;
        return first?.matches('[data-type="NodeListItem"]') ? first : undefined;
    }
    if (block.matches('[data-type="NodeListItem"]')) {
        const first = Array.from(block.children).find(child => child.hasAttribute("data-node-id"));
        return first?.matches('[data-type="NodeParagraph"]') ? first : undefined;
    }
};

// 列表与首个列表项的标记对齐，列表项与其首段的标记也对齐。
const alignedBadgeBlocks = (block: Element) => {
    while (block.parentElement && firstAlignedBlock(block.parentElement) === block) {
        block = block.parentElement;
    }
    const row: Element[] = [];
    for (let member = block; member; member = firstAlignedBlock(member)) {
        row.push(member);
    }
    return row;
};

export const renderFlashcardV2Badge = (block: Element) => {
    const editor = block.closest(".protyle");
    const slots = alignedBadgeBlocks(block).map((source) => {
        const attrs = source.querySelector(":scope > .protyle-attr");
        return {source, attrs, badge: attrs?.querySelector<HTMLButtonElement>(badgeSelector)};
    });
    const enabled = editor && editor.getAttribute("data-protyle-lite") !== "true" &&
        !window.siyuan.isPublish && !isEncryptedBox(editor.getAttribute("data-notebook-id")) &&
        !block.closest(".protyle-wysiwyg__embed, .card__block");
    if (enabled && block.matches(pendingSourceSelector)) {
        queueSourceMarker(block);
    } else if (block.matches(paragraphSelector)) {
        if (!enabled || !block.matches(sourceSelector)) {
            updateParagraphGroup(block);
        } else if (!paragraphGroups.has(block)) {
            block.removeAttribute("data-flashcard-bar");
            queueSourceMarker(block);
        }
    }
    const marked = enabled ? slots.filter(slot => slot.attrs && slot.source.matches(sourceSelector)) : [];
    const host = marked[0];
    for (const slot of slots) {
        if (slot !== host) {
            slot.badge?.remove();
        }
    }
    if (!host) {
        return;
    }
    const sources = new Map(marked.map(({source}) => [source.getAttribute("data-node-id"), source]));
    const badge = host.badge || document.createElement("button");
    const previous = badgeSources.get(badge);
    if (previous?.size === sources.size && Array.from(sources).every(([id, source]) => previous.get(id) === source)) {
        return;
    }
    if (!host.badge) {
        badge.type = "button";
        badge.className = "block__icon block__icon--show block__icon--tap ariaLabel";
        badge.setAttribute("contenteditable", "false");
        badge.setAttribute("aria-haspopup", "menu");
        badge.setAttribute("data-flashcard-badge", "");
        host.attrs.appendChild(badge);
    }
    const lang = window.siyuan.languages;
    const count = String(sources.size);
    const combined = sources.size > 1;
    badge.setAttribute("aria-label", combined ? lang.flashcardBadgeBlockCount.replace("${count}", count) : lang.riffCard);
    badge.innerHTML = '<svg aria-hidden="true"><use xlink:href="#iconRiffCard"></use></svg>' +
        (combined ? `<span class="fn__space"></span><span aria-hidden="true">${count}</span>` : "");
    badgeSources.set(badge, sources);
};

export const renderFlashcardV2Badges = (element: Element) => {
    if (!element.closest(".protyle-wysiwyg") || !element.closest(".protyle") || window.siyuan.isPublish) {
        return;
    }
    if (element.matches(sourceSelectors) || element.querySelector(`:scope > .protyle-attr > ${badgeSelector}`) ||
        element.parentElement?.matches('[data-type="NodeList"], [data-type="NodeListItem"]')) {
        renderFlashcardV2Badge(element);
    }
    element.querySelectorAll(sourceSelectors).forEach(renderFlashcardV2Badge);
};

// 旧块与替换后的块仅按 ID 对应，拆分产生的新块不继承卡源标记。
export const restoreFlashcardV2Badges = (source: Element, replacements: readonly Element[], acceptIncoming = false) => {
    const attribute = Constants.DATA_FLASHCARD_SOURCE;
    const marked = `[data-node-id][${attribute}]`;
    const previous = new Map([source, ...source.querySelectorAll(marked)].filter(block => block.hasAttribute(attribute))
        .map(block => [block.getAttribute("data-node-id"), block.getAttribute(attribute)]));
    for (const replacement of replacements) {
        const blocks = [replacement, ...replacement.querySelectorAll(previous.size ? "[data-node-id]" : marked)];
        for (const block of blocks) {
            const id = block.getAttribute("data-node-id");
            if (!id || (acceptIncoming && block.hasAttribute(attribute))) { continue; }
            if (previous.has(id)) {
                block.setAttribute(attribute, previous.get(id));
            } else if (block.hasAttribute(attribute) && (source.getAttribute("data-node-id") === id ||
                source.querySelector(`[data-node-id="${CSS.escape(id)}"]`))) {
                block.removeAttribute(attribute);
            }
        }
    }
    replacements.forEach(renderFlashcardV2Badges);
};

const updateSourceMarker = (element: Element, marked: boolean, group?: string) => {
    markerRequests.delete(element);
    updateParagraphGroup(element, marked ? group : undefined);
    if (marked || element.hasAttribute(Constants.CUSTOM_RIFF_DECKS)) {
        element.setAttribute(Constants.DATA_FLASHCARD_SOURCE, String(marked));
    } else {
        element.removeAttribute(Constants.DATA_FLASHCARD_SOURCE);
    }
    renderFlashcardV2Badge(element);
};

export const markFlashcardV2SourceBlock = (blockID: string, marked = true) => {
    const block = `[data-node-id="${CSS.escape(blockID)}"]`;
    document.querySelectorAll(`.protyle-title${block}, .protyle-wysiwyg ${block}`)
        .forEach(element => updateSourceMarker(element, marked));
};

export const handleFlashcardV2Badge = (event: MouseEvent, protyle: IProtyle) => {
    const badge = (event.target as Element).closest<HTMLButtonElement>(badgeSelector);
    const sources = badge && badgeSources.get(badge);
    if (!sources) {
        return false;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!window.siyuan.isPublish && !protyle.lite && !isEncryptedBox(protyle.notebookId)) {
        const isCurrent = () => badge.isConnected && badgeSources.get(badge) === sources &&
            Array.from(sources).every(([id, source]) => source.isConnected && source.matches(sourceSelector) &&
                source.getAttribute("data-node-id") === id);
        void toggleMenu({target: badge, build: async (menu, session) => {
            if (isTooltipOpenFor(badge)) {
                hideTooltip();
            }
            badge.classList.remove("ariaLabel");
            menu.removeCB = () => badge.classList.add("ariaLabel");
            const lang = window.siyuan.languages;
            const loading = menu.addItem({label: lang.loading, disabled: true});
            session.show(() => {
                const rect = badge.getBoundingClientRect();
                menu.popup({x: rect.left, y: rect.bottom, h: rect.height, w: rect.width, target: badge}, session.isCurrent);
            });
            let items: IMenu[];
            try {
                const {getFlashcardV2BadgeMenuItems} = await import("./flashcardV2");
                if (!session.isCurrent()) { return; }
                items = isCurrent() ? await getFlashcardV2BadgeMenuItems(sources,
                    !protyle.disabled && !window.siyuan.config.readonly, isCurrent) : [];
            } catch {
                items = [{label: lang.flashcardLoadFailed, disabled: true}];
            }
            if (!session.isCurrent()) { return; }
            if (!isCurrent()) {
                menu.remove();
                return;
            }
            loading.remove();
            items.forEach(item => menu.addItem(item));
            menu.resetPosition();
        }});
    }
    return true;
};
