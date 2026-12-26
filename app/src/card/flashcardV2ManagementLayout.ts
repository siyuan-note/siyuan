import {escapeAttr, escapeHtml} from "../util/escape";
import {flashcardV2ReviewDay} from "./flashcardV2Calendar";

export const flashcardManagementTitle = (name: string, scope: "deck" | "document" | "notebook" | undefined,
    lang: Record<string, string>) => {
    if (scope === "deck") { return lang.flashcardManageDeckTitle.replace("${name}", () => name); }
    if (scope === "document") { return lang.flashcardManageDocumentTitle.replace("${name}", () => name); }
    return name;
};

export const flashcardManagementColumns = [
    {key: "flag", label: "flashcardFlag", width: 42, min: 38},
    {key: "front", label: "flashcardManagementQA", width: 220, min: 220, flexible: true},
    {key: "deck", label: "flashcardReviewSet", width: 150, min: 78},
    {key: "status", label: "cardStatus", width: 110, min: 62},
    {key: "due", label: "flashcardDueTime", width: 86, min: 60, sortable: true},
    {key: "kind", label: "type", width: 100, min: 60},
    {key: "priority", label: "flashcardPriority", width: 90, min: 64, sortable: true},
    {key: "reps", label: "flashcardReviews", width: 98, min: 94, sortable: true},
    {key: "interval", label: "flashcardInterval", width: 58, min: 48, sortable: true},
    {key: "difficulty", label: "flashcardDifficulty", width: 65, min: 50, sortable: true},
    {key: "stability", label: "flashcardStability", width: 66, min: 54, sortable: true},
    {key: "tags", label: "flashcardTag", width: 150, min: 78},
] as const;

type TColumn = typeof flashcardManagementColumns[number];
type TColumnKey = TColumn["key"];
export const flashcardManagementSortColumns = flashcardManagementColumns
    .filter((column): column is Extract<TColumn, {sortable: true}> => "sortable" in column);

export const flashcardManagementSortOptions = [
    ...flashcardManagementSortColumns,
    {key: "createdAt", label: "createdTime"},
] as const;

type TFlashcardManagementSort = typeof flashcardManagementSortOptions[number]["key"];

export interface IFlashcardManagementSort {
    sortBy: TFlashcardManagementSort;
    sortDescending: boolean;
}

export const normalizeFlashcardManagementSort = (value: unknown): IFlashcardManagementSort | undefined => {
    if (!value || typeof value !== "object" || !("sortBy" in value) ||
        !("sortDescending" in value) || typeof value.sortDescending !== "boolean") {
        return undefined;
    }
    const option = flashcardManagementSortOptions.find(({key}) => key === value.sortBy);
    return option ? {sortBy: option.key, sortDescending: value.sortDescending} : undefined;
};

export interface IFlashcardManagementColumnLayout {
    key: TColumnKey;
    width?: number;
}

const clampWidth = (column: TColumn, width: number) =>
    Math.min(640, Math.max("flexible" in column ? column.min : 40, Math.round(width)));

export const normalizeFlashcardManagementColumns = (value: unknown): IFlashcardManagementColumnLayout[] => {
    const columns = new Map<TColumnKey, IFlashcardManagementColumnLayout>();
    for (const item of Array.isArray(value) ? value : []) {
        const column = item && flashcardManagementColumns.find(({key}) => key === item.key);
        if (column && !columns.has(column.key)) {
            columns.set(column.key, {key: column.key, width: Number.isFinite(item.width) ? clampWidth(column, item.width) : undefined});
        }
    }
    flashcardManagementColumns.forEach(({key}) => {
        if (!columns.has(key)) { columns.set(key, {key}); }
    });
    return [...columns.values()];
};

export const fillFlashcardDeckCell = (cell: HTMLElement, ids: readonly string[] | undefined, names: ReadonlyMap<string, string>) => {
    const decks = (ids || []).map(id => names.get(id)).filter(Boolean).join(" · ");
    cell.title = decks;
    cell.textContent = decks || "—";
};

export const bindFlashcardManagementColumns = (list: HTMLElement, columns: IFlashcardManagementColumnLayout[],
    save: () => void, signal: AbortSignal) => {
    const header = list.querySelector<HTMLElement>(".card__v2-managed-header");
    const definitions = new Map(flashcardManagementColumns.map(column => [column.key, column]));
    const refresh = () => {
        let minWidth = 110;
        list.style.setProperty("--flashcard-management-columns", ["38px", ...columns.map(({key, width}, index) => {
            list.style.setProperty(`--flashcard-column-${key}`, String(index + 2));
            const definition = definitions.get(key);
            minWidth += width ?? definition.min;
            if (width !== undefined) { return `${width}px`; }
            return "flexible" in definition ? `minmax(${definition.min}px, 1fr)` :
                `minmax(${definition.min}px, ${definition.width}px)`;
        }), "72px"].join(" "));
        list.style.setProperty("--flashcard-management-width", minWidth + "px");
    };
    refresh();
    if (!header) { return; }
    const options = {signal};
    const find = (target: EventTarget) => (target as HTMLElement).closest<HTMLElement>("[data-management-column]");
    const direction = () => getComputedStyle(header).direction === "rtl" ? -1 : 1;
    const move = (source: HTMLElement, target: HTMLElement) => {
        if (!target || source === target) { return; }
        const from = columns.findIndex(column => column.key === source.dataset.managementColumn);
        const to = columns.findIndex(column => column.key === target.dataset.managementColumn);
        if (from < 0 || to < 0) { return; }
        const [column] = columns.splice(from, 1);
        columns.splice(to, 0, column);
        if (from < to) { target.after(source); }
        else { target.before(source); }
        refresh();
        save();
    };
    let dragged: HTMLElement;
    header.addEventListener("dragstart", event => {
        dragged = find(event.target);
        if (!dragged) { return; }
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", dragged.dataset.managementColumn);
    }, options);
    header.addEventListener("dragover", event => {
        if (dragged && find(event.target)) { event.preventDefault(); }
    }, options);
    header.addEventListener("drop", event => {
        if (!dragged) { return; }
        event.preventDefault();
        move(dragged, find(event.target));
        dragged = undefined;
    }, options);
    header.addEventListener("dragend", () => { dragged = undefined; }, options);
    header.querySelectorAll<HTMLButtonElement>("[data-resize-column]").forEach(handle => {
        const cell = find(handle);
        const column = columns.find(item => item.key === cell.dataset.managementColumn);
        const definition = definitions.get(column.key);
        const trackWidth = () => {
            // 表头两侧的留白也占用网格列宽，拖动和键盘调宽时都要计入。
            const style = getComputedStyle(cell);
            return cell.offsetWidth + parseFloat(style.marginInlineStart) + parseFloat(style.marginInlineEnd);
        };
        let pointer: {id: number; start: number; width: number; previous: number};
        handle.addEventListener("pointerdown", event => {
            if (event.button !== 0 || pointer) { return; }
            pointer = {id: event.pointerId, start: event.clientX, width: trackWidth(), previous: column.width};
            handle.setPointerCapture(pointer.id);
            event.preventDefault();
        }, options);
        handle.addEventListener("pointermove", event => {
            if (event.pointerId !== pointer?.id) { return; }
            column.width = clampWidth(definition, pointer.width + (event.clientX - pointer.start) * direction());
            refresh();
        }, options);
        handle.addEventListener("pointerup", event => {
            if (event.pointerId !== pointer?.id) { return; }
            const changed = column.width !== pointer.previous;
            pointer = undefined;
            if (changed) { save(); }
        }, options);
        handle.addEventListener("lostpointercapture", () => {
            if (!pointer) { return; }
            column.width = pointer.previous;
            pointer = undefined;
            refresh();
        }, options);
        handle.addEventListener("dblclick", () => {
            if (column.width === undefined) { return; }
            column.width = undefined;
            refresh();
            save();
        }, options);
        handle.addEventListener("keydown", event => {
            const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
            if (!step) { return; }
            event.preventDefault();
            if (event.altKey) {
                const sibling = step * direction() < 0 ? cell.previousElementSibling : cell.nextElementSibling;
                move(cell, sibling instanceof HTMLElement && sibling.hasAttribute("data-management-column") ? sibling : undefined);
                handle.focus();
            } else {
                column.width = clampWidth(definition, trackWidth() + step * direction() * 8);
                refresh();
                save();
            }
        }, options);
    });
};

export const bindFlashcardSidebarSearch = (groups: HTMLElement, expandedTags: Set<string>, close: string, signal: AbortSignal) => {
    const options = {signal};
    let refreshDecks: () => void;
    groups.querySelectorAll<HTMLButtonElement>("[data-section-search]").forEach(toggle => {
        const section = toggle.parentElement.querySelector<HTMLButtonElement>("[data-section-toggle]");
        const panel = toggle.parentElement.nextElementSibling as HTMLElement;
        const input = panel.querySelector<HTMLInputElement>("input");
        const empty = panel.querySelector<HTMLElement>('[role="status"]');
        const decks = toggle.dataset.sectionSearch === "decks";
        const branches = panel.querySelectorAll<HTMLDetailsElement>("[data-management-tag]");
        let saved: Set<HTMLDetailsElement>;
        branches.forEach(branch => branch.addEventListener("toggle", () => {
            if (saved) { return; }
            if (branch.open) { expandedTags.add(branch.dataset.managementTag); }
            else { expandedTags.delete(branch.dataset.managementTag); }
        }, options));
        const filter = () => {
            const query = input.value.trim().toLowerCase();
            let found = false;
            if (decks) {
                panel.querySelectorAll<HTMLButtonElement>("[data-deck-id]").forEach(button => {
                    const match = !query || !!button.dataset.deckId && button.title.toLowerCase().includes(query);
                    button.classList.toggle("fn__none", !match);
                    found ||= match;
                });
            } else {
                // 从叶子向上保留匹配标签的路径，搜索期间的展开操作不改变原有状态。
                if (query && !saved) { saved = new Set([...branches].filter(branch => branch.open)); }
                const parents = new Set<HTMLElement>();
                for (const button of [...panel.querySelectorAll<HTMLButtonElement>("[data-tag-id]")].reverse()) {
                    const item = button.parentElement;
                    const match = parents.has(item) || button.title.toLowerCase().includes(query);
                    item.classList.toggle("fn__none", !match);
                    if (match) {
                        found = true;
                        const parent = item.parentElement.closest("li");
                        if (parent) { parents.add(parent); }
                    }
                    const branch = button.nextElementSibling;
                    if (branch instanceof HTMLDetailsElement && saved) {
                        branch.classList.toggle("fn__none", !!query && !parents.has(item));
                        branch.open = query ? parents.has(item) : saved.has(branch);
                    }
                }
                if (!query) { saved = undefined; }
            }
            empty.classList.toggle("fn__none", !query || found);
        };
        if (decks) { refreshDecks = () => { if (input.value) { filter(); } }; }
        const show = (open: boolean) => {
            toggle.setAttribute("aria-expanded", String(open));
            toggle.setAttribute("aria-label", open ? close : input.placeholder);
            toggle.querySelector("use").setAttribute("href", open ? "#iconClose" : "#iconSearch");
            input.classList.toggle("fn__none", !open);
            if (open) {
                if (panel.hidden) { section.click(); }
                if (decks) { groups.scrollTop = 0; }
                input.focus();
                input.scrollIntoView({block: "nearest"});
            } else {
                input.value = "";
                filter();
                toggle.focus();
            }
        };
        toggle.addEventListener("click", () => show(input.classList.contains("fn__none")), options);
        input.addEventListener("input", filter, options);
        input.addEventListener("keydown", event => {
            if (event.isComposing || event.key !== "Escape") { return; }
            event.preventDefault();
            event.stopPropagation();
            show(false);
        }, options);
    });
    return refreshDecks;
};

export const renderFlashcardManagementTagTree = (tags: {id: string; name: string; parentID?: string}[],
    selected: readonly string[], expanded: ReadonlySet<string>, label: string) => {
    const children = new Map<string, typeof tags>();
    const known = new Set(tags.map(tag => tag.id));
    for (const tag of tags) {
        const parent = tag.parentID !== tag.id && known.has(tag.parentID) ? tag.parentID : "";
        const siblings = children.get(parent) ?? [];
        siblings.push(tag);
        children.set(parent, siblings);
    }
    const active = new Set(selected);
    const ancestors = new Set<string>();
    const parents = new Map(tags.map(tag => [tag.id, tag.parentID]));
    for (const id of active) {
        let parent = parents.get(id);
        while (parent && !ancestors.has(parent)) {
            ancestors.add(parent);
            parent = parents.get(parent);
        }
    }
    const rendered = new Set<string>();
    const render = (nodes: typeof tags): string => nodes.map(({id, name}) => {
        if (rendered.has(id)) { return ""; }
        rendered.add(id);
        const button = `<button type="button" class="b3-button b3-button--text card__manage-tag" data-type="managementTagChoice" data-tag-id="${escapeAttr(id)}" aria-pressed="${active.has(id)}" title="${escapeAttr(name)}"><svg aria-hidden="true"><use xlink:href="#iconTag"></use></svg><span>${escapeHtml(name)}</span><small data-sidebar-count="tag:${escapeAttr(id)}"></small></button>`;
        const nested = render(children.get(id) ?? []);
        return nested ? `<li class="card__manage-tag-branch">${button}<details data-management-tag="${escapeAttr(id)}"${expanded.has(id) || ancestors.has(id) ? " open" : ""}><summary aria-label="${escapeAttr(name)}"></summary><ul>${nested}</ul></details></li>` : `<li>${button}</li>`;
    }).join("");
    const roots = render(children.get("") ?? []);
    const detached = render(tags.filter(tag => !rendered.has(tag.id)));
    return `<ul class="card__manage-tag-tree" aria-label="${escapeAttr(label)}">${roots}${detached}</ul>`;
};

export const countFlashcardManagementPage = (counts: Map<string, number>, cards: ReadonlyArray<{
    card: {flag: number; generationStatus: string; editLater?: unknown};
    reviewState: {state: string; suspended: boolean; lapses: number; due: number; lastReview?: number; buriedUntil?: number};
    effectiveTagIDs: string[];
    effectivePresetID: string;
    effectivePriority: string;
}>, now: number, leechThresholds: ReadonlyMap<string, number>) => {
    const increment = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
    const {reviewDayStart, reviewDayEnd} = flashcardV2ReviewDay(now);
    for (const {card, reviewState, effectiveTagIDs, effectivePresetID, effectivePriority} of cards) {
        increment("status:all");
        increment("status:" + reviewState.state);
        increment("flag:" + (card.flag || 0));
        if (card.editLater) { increment("status:editLater"); }
        if (reviewState.suspended) { increment("status:suspended"); }
        if (reviewState.buriedUntil > now) { increment("status:buried"); }
        if (card.generationStatus === "active" && !card.editLater && !reviewState.suspended &&
            !(reviewState.buriedUntil > now) && effectivePriority !== "paused" && reviewState.due < reviewDayEnd) {
            increment("status:due");
        }
        if (reviewState.lastReview >= reviewDayStart && reviewState.lastReview < reviewDayEnd) {
            increment("status:reviewed");
        }
        const leechThreshold = leechThresholds.get(effectivePresetID) ?? 8;
        if (leechThreshold > 0 && reviewState.lapses >= leechThreshold) { increment("status:leech"); }
        for (const tag of new Set(effectiveTagIDs)) {
            increment("tag:" + tag);
        }
    }
};
