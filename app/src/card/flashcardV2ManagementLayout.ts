import {escapeAttr, escapeHtml} from "../util/escape";

export const flashcardManagementColumns = [
    {key: "flag", label: "flashcardFlag", width: 42},
    {key: "parent", label: "flashcardManagementParentBlock", width: 110},
    {key: "front", label: "flashcardManagementPrompt", width: 150, flexible: true},
    {key: "back", label: "flashcardManagementAnswer", width: 150, flexible: true},
    {key: "status", label: "cardStatus", width: 88},
    {key: "due", label: "flashcardDueCard", width: 86, sortable: true},
    {key: "kind", label: "type", width: 72},
    {key: "reps", label: "flashcardReviews", width: 58, sortable: true},
    {key: "interval", label: "flashcardInterval", width: 58, sortable: true},
    {key: "difficulty", label: "flashcardDifficulty", width: 65, sortable: true},
    {key: "stability", label: "flashcardStability", width: 66, sortable: true},
    {key: "tags", label: "tag", width: 120},
] as const;

type TColumn = typeof flashcardManagementColumns[number];
type TColumnKey = TColumn["key"];
export type TFlashcardManagementSort = Extract<TColumn, {sortable: true}>["key"];
export const flashcardManagementSortColumns = flashcardManagementColumns
    .filter((column): column is Extract<TColumn, {sortable: true}> => "sortable" in column);

export interface IFlashcardManagementColumnLayout {
    key: TColumnKey;
    width?: number;
}

const clampWidth = (width: number) => Math.min(640, Math.max(40, Math.round(width)));

export const normalizeFlashcardManagementColumns = (value: unknown): IFlashcardManagementColumnLayout[] => {
    const columns = new Map<TColumnKey, IFlashcardManagementColumnLayout>();
    for (const item of Array.isArray(value) ? value : []) {
        const column = item && flashcardManagementColumns.find(({key}) => key === item.key);
        if (column && !columns.has(column.key)) {
            columns.set(column.key, {key: column.key, width: Number.isFinite(item.width) ? clampWidth(item.width) : undefined});
        }
    }
    flashcardManagementColumns.forEach(({key}) => {
        if (!columns.has(key)) { columns.set(key, {key}); }
    });
    return [...columns.values()];
};

export const bindFlashcardManagementColumns = (list: HTMLElement, columns: IFlashcardManagementColumnLayout[],
    showAnswer: () => boolean, save: () => void, signal: AbortSignal) => {
    const header = list.querySelector<HTMLElement>(".card__v2-managed-header");
    const definitions = new Map(flashcardManagementColumns.map(column => [column.key, column]));
    const refresh = () => {
        let minWidth = 112;
        const visible = columns.filter(column => column.key !== "back" || showAnswer());
        list.style.setProperty("--flashcard-management-columns", ["28px", ...visible.map(({key, width}, index) => {
            list.style.setProperty(`--flashcard-column-${key}`, String(index + 2));
            const definition = definitions.get(key);
            minWidth += width ?? definition.width;
            return width === undefined && "flexible" in definition ? `minmax(${definition.width}px, 1fr)` : `${width ?? definition.width}px`;
        }), "72px"].join(" "));
        list.style.setProperty("--flashcard-management-width", minWidth + "px");
    };
    refresh();
    if (!header) { return refresh; }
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
        let pointer: {id: number; start: number; width: number; previous: number};
        handle.addEventListener("pointerdown", event => {
            if (event.button !== 0 || pointer) { return; }
            pointer = {id: event.pointerId, start: event.clientX, width: cell.offsetWidth, previous: column.width};
            handle.setPointerCapture(pointer.id);
            event.preventDefault();
        }, options);
        handle.addEventListener("pointermove", event => {
            if (event.pointerId !== pointer?.id) { return; }
            column.width = clampWidth(pointer.width + (event.clientX - pointer.start) * direction());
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
        handle.addEventListener("keydown", event => {
            const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
            if (!step) { return; }
            event.preventDefault();
            if (event.altKey) {
                let sibling = step * direction() < 0 ? cell.previousElementSibling : cell.nextElementSibling;
                if (!showAnswer() && sibling instanceof HTMLElement && sibling.dataset.managementColumn === "back") {
                    sibling = step * direction() < 0 ? sibling.previousElementSibling : sibling.nextElementSibling;
                }
                move(cell, sibling instanceof HTMLElement && sibling.hasAttribute("data-management-column") ? sibling : undefined);
                handle.focus();
            } else {
                column.width = clampWidth(cell.offsetWidth + step * direction() * 8);
                refresh();
                save();
            }
        }, options);
    });
    return refresh;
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
        const button = `<button type="button" class="b3-button b3-button--text card__manage-tag" data-type="managementTagChoice" data-tag-id="${escapeAttr(id)}" aria-pressed="${active.has(id)}">${escapeHtml(name)}</button>`;
        const nested = render(children.get(id) ?? []);
        return nested ? `<li class="card__manage-tag-branch">${button}<details data-management-tag="${escapeAttr(id)}"${expanded.has(id) || ancestors.has(id) ? " open" : ""}><summary aria-label="${escapeAttr(name)}"></summary><ul>${nested}</ul></details></li>` : `<li>${button}</li>`;
    }).join("");
    const roots = render(children.get("") ?? []);
    const detached = render(tags.filter(tag => !rendered.has(tag.id)));
    return `<ul class="card__manage-tag-tree" aria-label="${escapeAttr(label)}">${roots}${detached}</ul>`;
};
