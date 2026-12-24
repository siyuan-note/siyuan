import {TABLE_CELL_RICH_ATTRIBUTE} from "../protyle/util/tableCellRichValue";

export interface IFlashcardV2InlineOcclusion {
    id: string;
    blockID: string;
    displayOrder: number;
    label: string;
}

export const appendFlashcardV2ClozeTargets = (current: {
    targets: IFlashcardV2InlineOcclusion[],
    groupOrder: string[],
    assignments: Record<string, string[]>,
}, candidates: IFlashcardV2InlineOcclusion[], newGroupID: () => string) => {
    const targets = [...current.targets];
    const groupOrder = [...current.groupOrder];
    const assignments = Object.fromEntries(Object.entries(current.assignments)
        .map(([id, groups]) => [id, [...groups]]));
    const included = new Set(targets.map((target) => target.id));
    candidates.forEach((target) => {
        if (included.has(target.id)) {
            return;
        }
        included.add(target.id);
        const groupID = newGroupID();
        targets.push(target);
        groupOrder.push(groupID);
        assignments[target.id] = [groupID];
    });
    return {targets, groupOrder, assignments};
};

export const resolveFlashcardV2InlineOcclusions = (
    marks: Array<{id?: string, blockID: string, label: string}>, newID: () => string) => {
    const owners = new Map<string, string>();
    const replacements = new Map<string, Map<string, string>>();
    const targets = new Map<string, IFlashcardV2InlineOcclusion>();
    const ids = marks.map((mark) => {
        const original = mark.id;
        let id = original || newID();
        const blockReplacements = replacements.get(mark.blockID) || new Map<string, string>();
        if (original && blockReplacements.has(original)) {
            id = blockReplacements.get(original);
        } else if (owners.has(id) && owners.get(id) !== mark.blockID) {
            id = newID();
            blockReplacements.set(original, id);
            replacements.set(mark.blockID, blockReplacements);
        }
        owners.set(id, mark.blockID);
        const target = targets.get(id);
        if (target) {
            target.label += mark.label;
        } else {
            targets.set(id, {id, blockID: mark.blockID, displayOrder: targets.size, label: mark.label});
        }
        return id;
    });
    return {
        ids,
        targets: [...targets.values()].map((target) => ({
            ...target,
            label: target.label.replace(/\s+/g, " ").trim() || target.blockID,
        })),
    };
};

// 卡源仍引用原来选择的文档或容器。写入挖空标识时只能更新高亮所在的内容块，文档 ID 会触发整篇替换。
export const prepareFlashcardV2InlineOcclusions = (blockIDs: string[], doms: Record<string, string>, newID: () => string) => {
    const selector = 'span[data-type~="mark"]';
    const marks = [...new Set(blockIDs)].flatMap(blockID => {
        const template = document.createElement("template");
        template.innerHTML = doms[blockID] || "";
        return [...template.content.querySelectorAll<HTMLElement>(selector)].map(mark => ({
            mark, id: mark.dataset.occlusionId, blockID, label: mark.textContent || "",
        }));
    });
    const resolved = resolveFlashcardV2InlineOcclusions(marks, newID);
    const continuations = new Set<string>();
    const pending = new Set<string>();
    const richCellIDs = new Set<string>();
    const owners = new Map<HTMLElement, Map<HTMLElement, string>>();
    marks.forEach(({mark, id}, index) => {
        const nextID = resolved.ids[index];
        const previous = marks[index - 1]?.mark;
        // 字色等格式会把连续高亮拆成多个节点，保留各自的 ID 供单独分组。
        if (previous && mark.previousSibling === previous && !previous.dataset.occlusionId && !id) {
            continuations.add(nextID);
        }
        // 富文本单元格会从独立的 Markdown 源重建显示内容，直接改动投影中的标记无法持久化。
        if (mark.closest(`[${TABLE_CELL_RICH_ATTRIBUTE}]`)) {
            richCellIDs.add(nextID);
        }
        if (id === nextID) { return; }
        pending.add(nextID);
        const owner = mark.closest<HTMLElement>("[data-node-id]");
        if (!owners.has(owner)) { owners.set(owner, new Map()); }
        owners.get(owner).set(mark, nextID);
    });
    const changesFor = (selected: ReadonlySet<string>) => {
        const changes = new Map<string, {before: HTMLElement, after: HTMLElement}>();
        for (const [owner, assignments] of owners) {
            if (![...assignments.values()].some(id => selected.has(id))) { continue; }
            const id = owner?.dataset.nodeId;
            if (!id || changes.has(id) || owner.querySelector("[data-node-id]") ||
                !["NodeParagraph", "NodeHeading", "NodeTable"].includes(owner.dataset.type)) {
                return;
            }
            const after = owner.cloneNode(true) as HTMLElement;
            const copies = after.querySelectorAll<HTMLElement>(selector);
            const originals = owner.querySelectorAll<HTMLElement>(selector);
            for (let index = 0; index < originals.length; index++) {
                const markID = assignments.get(originals[index]);
                if (markID && selected.has(markID)) {
                    if (richCellIDs.has(markID)) { return; }
                    copies[index].dataset.occlusionId = markID;
                }
            }
            changes.set(id, {before: owner, after});
        }
        return changes;
    };
    return {targets: resolved.targets, continuations, pending, richCellIDs, changesFor};
};

// 单独读取内容块时序号与整篇渲染时不同。提交前检查正文是否变化，重试时跳过已经写入的标记。
export const flashcardV2MarkUpdates = (changes: ReadonlyMap<string, {before: HTMLElement, after: HTMLElement}>,
    current: Record<string, string>) => {
    const blocks: Array<{id: string, data: string, dataType: "dom"}> = [];
    for (const [id, {before, after}] of changes) {
        const template = document.createElement("template");
        template.innerHTML = current[id] || "";
        const block = template.content.firstElementChild;
        if (template.content.childElementCount !== 1 || block.getAttribute("data-node-id") !== id) { return; }
        const matchAttribute = (attribute: string) => {
            if (before.hasAttribute(attribute)) {
                block.setAttribute(attribute, before.getAttribute(attribute));
            } else {
                block.removeAttribute(attribute);
            }
        };
        matchAttribute("data-node-index");
        matchAttribute("updated");
        if (block.isEqualNode(after)) { continue; }
        if (!block.isEqualNode(before)) { return; }
        blocks.push({id, data: after.outerHTML, dataType: "dom"});
    }
    return blocks;
};
