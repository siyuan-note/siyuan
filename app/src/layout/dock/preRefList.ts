import type {PreBlockRefGroup} from "../../types/api";

export type PreRefSort = "refCountDESC" | "fileNameNatASC" | "fileNameNatDESC";
type Row = {group: PreBlockRefGroup, notebook: string};
type Section = {id: string, name: string, rows: Row[]};

// 分组使用目标笔记本 ID。同名笔记本、日记和同名普通文档各自保留独立的操作入口。
export const getPreRefGroups = (groups: PreBlockRefGroup[], notebooks: {id: string, name: string, encrypted?: boolean, closed?: boolean}[],
                                keyword: string, sort: PreRefSort, grouped: boolean) => {
    const sections = new Map<string, Section>();
    const visible = new Map<string, string>();
    for (const box of notebooks) {
        if (box.closed || box.encrypted) continue;
        visible.set(box.id, box.name);
        if (grouped) sections.set(box.id, {id: box.id, name: box.name, rows: []});
    }
    if (!grouped) sections.set("", {id: "", name: "", rows: []});
    const key = keyword.toLowerCase();
    let count = 0;
    for (const group of groups) {
        if (!visible.has(group.notebook) || !group.value.toLowerCase().includes(key)) continue;
        sections.get(grouped ? group.notebook : "").rows.push({group, notebook: visible.get(group.notebook)});
        count++;
    }
    const compare = new Intl.Collator(undefined, {numeric: true}).compare;
    for (const section of sections.values()) {
        section.rows.sort((a, b) => (sort === "refCountDESC" && b.group.count - a.group.count) ||
            (sort === "fileNameNatDESC" ? -1 : 1) * compare(a.group.value, b.group.value) ||
            compare(a.notebook, b.notebook) || compare(a.group.notebook, b.group.notebook) || compare(a.group.kind, b.group.kind));
    }
    return {count, sections: Array.from(sections.values()).filter(section => section.rows.length)};
};
