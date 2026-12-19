import {getConfiguredEntryVisibility} from "../../config/entryVisibility/runtime";
import {fetchSyncPost} from "../../util/fetch";
import {escapeHtmlTextAndAttr as escape} from "../../util/escape";
import {canReferenceDailyNoteNotebook} from "../../util/dailyNote";
import {isEncryptedBox} from "../../util/pathName";
import type {PreBlockRefHint, PreBlockRefTargetInput} from "../../types/api";

const panels = new Map<() => void, string>();

export const registerPreRefPanel = (notebook: string, close: () => void) => {
    panels.set(close, notebook);
    return () => panels.delete(close);
};

export const closePreRefPanels = (notebook: string) => {
    panels.forEach((box, close) => {
        if (notebook === box) close();
    });
};

export const preRefNotebooks = (source: string) => window.siyuan.notebooks.filter(n => !n.closed && (!n.encrypted || n.unlocked) &&
    canReferenceDailyNoteNotebook(source, n.id, isEncryptedBox(source), isEncryptedBox(n.id)));

export const preRefTarget = (notebook: string, text: string, daily = false): PreBlockRefTargetInput =>
    daily ? {notebook, kind: "dailyNote", date: text} : {notebook, kind: "document", title: text.trim()};

export const preRefSpan = (target: PreBlockRefTargetInput, anchor = "") => {
    const name = target.date || target.title;
    const kind = target.date ? ' data-kind="dailyNote"' : "";
    return `<span data-type="pre-block-ref" data-notebook="${escape(target.notebook)}" data-target="${escape(name)}"${kind} data-subtype="${anchor ? "s" : "d"}">${escape(anchor || name)}</span>`;
};

export const queryPreRef = async (notebook: string, target: PreBlockRefTargetInput) => {
    const response = await fetchSyncPost("/api/block/getPreBlockRef", {notebook, target}, undefined, false).catch((): undefined => undefined);
    return response?.code === 0 ? response.data : undefined;
};

// 计数、日记和关键词建议复用一次查询。正文超过单次上限时分批，避免逐处读取来源路径。
const queryHints = async (notebook: string, targets: PreBlockRefTargetInput[], related: boolean) => {
    const items: PreBlockRefHint[] = [];
    for (let i = 0; i < targets.length; i += 128) {
        const response = await fetchSyncPost("/api/block/getPreBlockRef", {
            notebook, target: targets[i], hints: {additional: targets.slice(i + 1, i + 128), related: related && i === 0},
        }, undefined, false).catch((): undefined => undefined);
        if (response?.code === 0 && response.data?.hints) items.push(...response.data.hints);
    }
    return items;
};

// 按目标合并同一批次的请求。只更新仍在原编辑器中的标记，不持久化候选提示。
export const renderPreRefCounts = async (protyle: IProtyle, roots: Element[]) => {
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    if (!notebook || protyle.lite || window.siyuan.isPublish || protyle.options.history?.created || protyle.options.history?.snapshot) return;
    const groups = new Map<string, {target: PreBlockRefTargetInput, spans: HTMLElement[]}>();
    roots.forEach(root => root.querySelectorAll<HTMLElement>('span[data-type~="pre-block-ref"]').forEach(span => {
        const {notebook: box, kind, target: value} = span.dataset;
        if (!box || !value || span.closest('[data-type="NodeBlockQueryEmbed"]')) return;
        const target = preRefTarget(box, value, kind === "dailyNote");
        const key = JSON.stringify(target);
        if (!groups.has(key)) groups.set(key, {target, spans: []});
        groups.get(key).spans.push(span);
    }));
    if (!groups.size || !protyle.wysiwyg.element.isConnected) return;
    const hints = await queryHints(notebook, Array.from(groups.values(), group => group.target), false);
    if (protyle.block.rootID !== rootID || protyle.notebookId !== notebook) return;
    for (const hint of hints) {
        const target = preRefTarget(hint.notebook, hint.value, hint.kind === "dailyNote");
        groups.get(JSON.stringify(target))?.spans.forEach(span => {
            if (!protyle.wysiwyg.element.contains(span) || span.dataset.target !== hint.value ||
                span.dataset.notebook !== hint.notebook || (span.dataset.kind || "document") !== hint.kind) return;
            if (hint.matches > 1) span.dataset.candidates = String(hint.matches);
            else delete span.dataset.candidates;
        });
    }
};

export const getPreRefHints = async (key: string, protyle: IProtyle, dailyNotes: IHintData[] = [], anchor = ""): Promise<IHintData[]> => {
    if (!key.trim() || !getConfiguredEntryVisibility("editor.ref.preBlockRef") || protyle.lite || protyle.disabled || window.siyuan.config.readonly || window.siyuan.isPublish ||
        !protyle.notebookId || !protyle.block.rootID || protyle.options.history?.created || protyle.options.history?.snapshot) {
        return [];
    }
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    const targets = [preRefTarget(notebook, key)];
    for (const hint of dailyNotes) {
        const [kind, date, box] = hint.value.split(":");
        if (kind === "daily-note" && date && box) {
            targets.push(preRefTarget(box, date, true));
        }
    }
    const allowedBoxes = preRefNotebooks(notebook);
    const allowed = (target: PreBlockRefTargetInput) => allowedBoxes.some(n => n.id === target.notebook);
    const hints = await queryHints(notebook, targets.filter(allowed), true);
    if (notebook !== protyle.notebookId || rootID !== protyle.block.rootID) return [];
    const notebooks = preRefNotebooks(notebook);
    const rows: IHintData[] = [];
    const lang = window.siyuan.languages;
    for (const hint of hints) {
        const box = notebooks.find(item => item.id === hint.notebook);
        if (!box || (hint.matches === 1 && hint.uniqueID !== protyle.block.rootID)) continue;
        const target = preRefTarget(box.id, hint.value, hint.kind === "dailyNote");
        const dailyLabel = target.date ? `<span>${escape(lang.dailyNote)}</span><span class="fn__space"></span>` : "";
        const count = hint.count;
        const countHTML = count ? `<span class="counter b3-tooltips b3-tooltips__w" aria-label="${escape(lang.preRefCount.replace("${x}", String(count)))}">${count}</span>` : "";
        rows.push({
            value: preRefSpan(target, anchor),
            html: `<div class="b3-list-item__first"><svg class="b3-list-item__graphic"><use xlink:href="#${target.date ? "iconCalendar" : "iconRef"}"></use></svg><span class="b3-list-item__text">${escape(lang.preBlockRef)} <mark>${escape(target.date || target.title)}</mark></span>${countHTML}</div>
<div class="b3-list-item__meta">${dailyLabel}${escape(box.name)}</div>`,
        });
    }
    return rows;
};
