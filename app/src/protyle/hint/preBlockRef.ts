import {getAllEditor} from "../../layout/getAll";
import {getConfiguredEntryVisibility} from "../../config/entryVisibility/runtime";
import {getSelectionPosition} from "../util/selection";
import {setPosition} from "../../util/setPosition";
import {isMobile} from "../../util/functions";
import {fetchSyncPost} from "../../util/fetch";
import {escapeHtmlTextAndAttr as escape} from "../../util/escape";
import {canReferenceDailyNoteNotebook} from "../../util/dailyNote";
import {isEncryptedBox} from "../../util/pathName";
import type {PreBlockRefHint, PreBlockRefTargetInput} from "../../types/api";

export const notifyPreRefDocks = (cmd: string) => {
    if (cmd === "preRefChanged" || cmd === "preRefConverted" || cmd === "removeDoc" || cmd === "syncMergeResult" ||
        cmd === "closeBox" || cmd === "openBox" || cmd === "notebookSortChanged" || cmd === "renameBox") {
        document.querySelectorAll(".sy__preRef").forEach(panel => panel.dispatchEvent(new Event("preRefChanged")));
    }
};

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

// 手动闭合时只匹配当前笔记本内的完整标题。普通引用搜索只返回首个精确匹配，不能判断重名。
export const getPreRefCloseItems = async (protyle: IProtyle, key: string): Promise<IHintData[]> => {
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    const target = preRefTarget(notebook, key);
    if (!target.title || !rootID || protyle.options.history?.created || protyle.options.history?.snapshot ||
        !preRefNotebooks(notebook).some(n => n.id === notebook)) return [];
    const info = await queryPreRef(notebook, target);
    if (!info || protyle.notebookId !== notebook || protyle.block.rootID !== rootID ||
        !preRefNotebooks(notebook).some(n => n.id === notebook)) return [];
    const candidates = info.candidates || [];
    const items: IHintData[] = [];
    for (const candidate of candidates) {
        if (candidate.id === rootID) continue;
        const title = escape(candidate.title);
        items.push({
            value: `<span data-type="block-ref" data-id="${escape(candidate.id)}" data-subtype="d">${title}</span>`,
            html: `<div class="b3-list-item__first"><svg class="b3-list-item__graphic popover__block" data-id="${escape(candidate.id)}" data-notebook-id="${escape(notebook)}"><use xlink:href="#iconFile"></use></svg><span class="b3-list-item__text">${title}</span></div>
<div class="b3-list-item__meta b3-list-item__showall">${escape(candidate.path)}</div>`,
        });
    }
    if (candidates.length !== 1 || !items.length) {
        items.push({
            value: preRefSpan(target),
            html: `<div class="b3-list-item__first"><svg class="b3-list-item__graphic"><use xlink:href="#iconPreRef"></use></svg><span class="b3-list-item__text">${window.siyuan.languages.preBlockRef} <mark>${escape(target.title)}</mark></span></div>`,
        });
    }
    return items;
};

// 计数、日记和关键词建议复用一次查询。正文超过单次上限时分批，避免逐处读取来源路径。
const queryHints = async (notebook: string, targets: PreBlockRefTargetInput[], related: boolean) => {
    const items: PreBlockRefHint[] = [];
    for (let i = 0; i < targets.length; i += 128) {
        const read = () => fetchSyncPost("/api/block/getPreBlockRef", {
            notebook, target: targets[i], hints: {additional: targets.slice(i + 1, i + 128), related: related && i === 0},
        }, undefined, false).catch((): undefined => undefined);
        let response = await read();
        // 索引锁可能正由其他窗口持有。仅移动端预取延迟重试一次，补全菜单不等待。
        if (!related && response?.code === -1) {
            await new Promise(resolve => window.setTimeout(resolve, 180));
            response = await read();
        }
        if (response?.code === 0 && response.data?.hints) items.push(...response.data.hints);
    }
    return items;
};

// 移动端根据来源和候选数决定抽屉初始高度。桌面端在悬停或点击时按需查询。
export const renderPreRefCounts = async (protyle: IProtyle, roots: Element[]) => {
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    if (!isMobile() || !notebook || protyle.lite || window.siyuan.isPublish || protyle.options.history?.created || protyle.options.history?.snapshot) return;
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
            if (hint.count > 1) span.dataset.preRefCount = String(hint.count);
            else delete span.dataset.preRefCount;
            if (hint.matches > 1) span.dataset.candidates = String(hint.matches);
            else delete span.dataset.candidates;
        });
    }
};

let countTimer: number;

// 本地写入不会重新渲染当前段落。合并连续输入，移除最后一个标记时通过撤销数据识别原有预引用。
export const queuePreRefCounts = (protyle: IProtyle, operations: IOperation[], undo?: IOperation[]) => {
    const containsMark = (op: IOperation) => "data" in op && typeof op.data === "string" && op.data.includes("pre-block-ref");
    if (!operations.some(containsMark) && !undo?.some(containsMark)) {
        // 远端和撤销回放没有原始 HTML，替换前检查当前视图中即将移除的标记。
        if (undo) return;
        const replaced = new Set(operations.filter(op => op.action === "delete" || op.action === "update").map(op => op.id));
        if (!replaced.size || !Array.from(protyle.wysiwyg.element.querySelectorAll('span[data-type~="pre-block-ref"]'))
            .some(span => replaced.has(span.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId))) return;
    }
    clearTimeout(countTimer);
    countTimer = window.setTimeout(async () => {
        const open = new Set([protyle, ...getAllEditor().map(editor => editor?.protyle)]);
        const affected = Array.from(open).filter(editor => editor?.wysiwyg?.element?.isConnected &&
            editor.wysiwyg.element.querySelector('span[data-type~="pre-block-ref"]'));
        if (!affected.length) return;
        await fetchSyncPost("/api/sqlite/flushTransaction", {}, undefined, false).catch(() => false);
        // 内核以 TryLock 保护索引，同时请求会使部分页签拿不到计数。
        for (const editor of affected) {
            if (editor.wysiwyg?.element?.isConnected) await renderPreRefCounts(editor, [editor.wysiwyg.element]);
        }
    }, 350);
};

// 划选后首次打开与修改关键词共用插入位置。只补入新候选，保留搜索框选区和已有的键盘焦点。
export const appendPreRefSearchItems = (protyle: IProtyle, list: Element, items: IHintData[], hasCreate: boolean, blockCount: number) => {
    const before = blockCount ? list.children[list.children.length - blockCount] : undefined;
    if (!hasCreate && !before) list.replaceChildren();
    const html = items.map((item, i) => {
        const focus = !i && !hasCreate && !before ? " b3-list-item--focus" : "";
        return `<button class="b3-list-item b3-list-item--two${focus}" data-value="${encodeURIComponent(item.value)}">${item.html}</button>`;
    }).join("");
    if (before) before.insertAdjacentHTML("beforebegin", html);
    else list.insertAdjacentHTML("beforeend", html);
    if (list.parentElement === protyle.hint.element) {
        const position = getSelectionPosition(protyle.wysiwyg.element, protyle.toolbar.range);
        setPosition(protyle.hint.element, position.left, position.top + 26, 30);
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
            html: `<div class="b3-list-item__first"><svg class="b3-list-item__graphic"><use xlink:href="#${target.date ? "iconCalendar" : "iconPreRef"}"></use></svg><span class="b3-list-item__text">${escape(lang.preBlockRef)} <mark>${escape(target.date || target.title)}</mark></span>${countHTML}</div>
<div class="b3-list-item__meta">${dailyLabel}${escape(box.name)}</div>`,
        });
    }
    return rows;
};
