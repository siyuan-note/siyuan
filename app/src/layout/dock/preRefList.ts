import type {PreBlockRefGroup} from "../../types/api";

export type PreRefSort = "refCountDESC" | "fileNameNatASC" | "fileNameNatDESC";
type Row = {group: PreBlockRefGroup, notebook: string};

// 同名标题按目标笔记本和类型区分。只给可见的目标附上笔记本名称，所有行一起排序。
export const getPreRefGroups = (groups: PreBlockRefGroup[], notebooks: {id: string, name: string, encrypted?: boolean, closed?: boolean}[],
                                keyword: string, sort: PreRefSort): Row[] => {
    const visible = new Map<string, string>();
    for (const box of notebooks) {
        if (!box.closed && !box.encrypted) visible.set(box.id, box.name);
    }
    const key = keyword.toLowerCase();
    const rows: Row[] = [];
    for (const group of groups) {
        if (!visible.has(group.notebook) || !group.value.toLowerCase().includes(key)) continue;
        rows.push({group, notebook: visible.get(group.notebook)});
    }
    const compare = new Intl.Collator(undefined, {numeric: true}).compare;
    return rows.sort((a, b) => (sort === "refCountDESC" && b.group.count - a.group.count) ||
        (sort === "fileNameNatDESC" ? -1 : 1) * compare(a.group.value, b.group.value) ||
        compare(a.notebook, b.notebook) || compare(a.group.notebook, b.group.notebook) || compare(a.group.kind, b.group.kind));
};
