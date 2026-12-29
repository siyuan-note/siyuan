import {AdaptiveDialog} from "../../dialog/adaptiveDialog";
import {showMessage} from "../../dialog/message";
import {createConfiguredDocument} from "../../util/configuredDocument";
import {documentParentID} from "../../util/documentCreate";
import {escapeHtmlTextAndAttr as escape, stripSearchMark} from "../../util/escape";
import {fetchSyncPost} from "../../util/fetch";
import {getConfiguredEntryVisibility} from "../../config/entryVisibility/runtime";
import type {PreBlockRefSource, SearchBlock} from "../../types/api";
import type {App} from "../../index";
import {toggleMenu} from "../../menus/menuToggle";
import {isMobile} from "../../util/functions";
import {setPosition} from "../../util/setPosition";
import {isConfiguredCreateTargetCurrentSubDoc, newFileAtPath, newSubDocByRefHint} from "../../util/newFile";
import {getNotebookName, isEncryptedBox} from "../../util/pathName";
import {processSiYuanUri} from "../../util/uri";
import {hasClosestBlock} from "../util/hasClosest";
import {updateTransaction} from "../wysiwyg/transaction";
import {createDailyNoteReference} from "./dailyNote";
import {preRefNotebooks, preRefTarget, queryPreRef, registerPreRefPanel} from "./preBlockRef";
import {showPreRefConversion} from "./preBlockRefNotice";
import {searchRef} from "./searchRef";

export const preRefCountLabel = (label: string, count: number) =>
    `<span class="pre-ref__count">${escape(label)} <span class="counter">${count}</span></span>`;

const chooseDestinationScope = (notebook: string, destination: string, count: number) => new Promise<"current" | "all" | undefined>(resolve => {
    const lang = window.siyuan.languages;
    const dialog = new AdaptiveDialog({
        title: lang.preBlockRef,
        width: "440px",
        content: `<div class="b3-dialog__content pre-ref">
    <div>${escape(lang.preRefDestination.replace("${x}", () => getNotebookName(destination)))}</div>
    <div>${preRefCountLabel(lang.preRefSources, count)}</div>
    <label class="pre-ref__field"><span>${lang.preRefScope}</span>
        <select class="b3-select fn__block">
            <option value="current">${lang.preRefCurrent}</option>
            <option value="all">${lang.preRefAll}</option>
        </select></label>
</div>
<div class="b3-dialog__action pre-ref__footer">
    <button class="b3-button b3-button--cancel">${lang.cancel}</button>
    <button class="b3-button">${lang.confirm}</button>
</div>`,
        destroyCallback: () => {
            unregister();
            resolve(undefined);
        },
    });
    const unregister = registerPreRefPanel(notebook, () => dialog.invalidate());
    const [cancel, confirm] = Array.from(dialog.element.querySelectorAll<HTMLButtonElement>(".pre-ref__footer button"));
    cancel.onclick = () => void dialog.requestClose("cancel");
    confirm.onclick = () => {
        resolve(dialog.element.querySelector("select").value === "all" ? "all" : "current");
        dialog.destroy();
    };
});

const sourceExcerpt = (text: string, anchor: string) => {
    const start = Math.max(0, text.indexOf(anchor) - 36);
    const end = start + Math.max(100, anchor.length + 36);
    return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
};

const renderSources = (protyle: IProtyle, span: HTMLElement, block: HTMLElement, section: HTMLElement, rows: PreBlockRefSource[], selectable: boolean, close: () => void) =>
    renderPreRefSources(protyle.app, section, rows.filter(row => !!row.tag === span.dataset.type.split(" ").includes("tag")),
        selectable, close, {protyle, span, block});

export const renderPreRefSources = (app: App, section: HTMLElement, rows: PreBlockRefSource[], selectable: boolean, close: () => void,
                                    editor?: {protyle: IProtyle, span: HTMLElement, block: HTMLElement}) => {
    const lang = window.siyuan.languages;
    const sources = new Map<string, {rootID: string, notebook: string, path: string, context: string, anchor: string, count: number}>();
    for (const s of rows) {
        const row = sources.get(s.id);
        if (row) row.count++;
        else sources.set(s.id, {rootID: s.rootID, notebook: s.notebook, path: getNotebookName(s.notebook) + s.path, context: s.context, anchor: s.anchor, count: 1});
    }
    let count = rows.length;
    if (editor) {
        const {protyle, span, block} = editor;
        const {target: name, notebook: box, kind} = span.dataset;
        const anchor = span.textContent;
        const notebook = protyle.notebookId;
        const rootID = protyle.block.rootID;
        // 编辑器尚在合并输入时，本块以当前 DOM 为准。其他来源仍由内核校验。
        const local = Array.from(block.querySelectorAll<HTMLElement>('span[data-type~="pre-block-ref"]')).filter(item =>
            item.dataset.target === name && item.dataset.notebook === box && item.dataset.kind === kind &&
            item.dataset.type.split(" ").includes("tag") === span.dataset.type.split(" ").includes("tag"));
        const localID = block.dataset.nodeId;
        count = rows.length - (sources.get(localID)?.count || 0) + local.length;
        const localText = block.innerText.replace(/\u200b/g, "");
        sources.set(localID, {rootID, notebook, path: sources.get(localID)?.path || getNotebookName(notebook) + "/" + (protyle.title?.editElement?.textContent || ""),
            anchor, context: sourceExcerpt(localText, anchor), count: local.length});
        for (const item of local) {
            if (count > 1) item.dataset.preRefCount = String(count);
            else delete item.dataset.preRefCount;
        }
    }
    const heading = document.createElement("div");
    heading.innerHTML = preRefCountLabel(lang.preRefSources, count);
    const list = document.createElement("div");
    list.className = "b3-list pre-ref__group pre-ref__sources";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", heading.textContent);
    const checkboxes = new Map<string, HTMLInputElement>();
    for (const [id, row] of sources) {
        const line = document.createElement("div");
        line.className = "pre-ref__source";
        if (selectable) {
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.hidden = true;
            checkbox.setAttribute("aria-label", row.path + " · " + row.anchor);
            checkboxes.set(id, checkbox);
            line.appendChild(checkbox);
        }
        const link = document.createElement("button");
        link.onclick = () => {
            close();
            processSiYuanUri(app, "siyuan://blocks/" + id);
        };
        line.appendChild(link);
        link.className = "b3-button b3-button--text pre-ref__link pre-ref__preview" + (selectable ? " popover__block" : "");
        link.dataset.id = id;
        link.dataset.notebookId = row.notebook;
        const context = row.context || row.anchor;
        const index = context.indexOf(row.anchor);
        link.innerHTML = `<span class="ft__on-surface">${escape(row.path)}${row.count > 1 ? " × " + row.count : ""}</span>
<span>${index < 0 ? escape(context) : escape(context.slice(0, index)) + "<mark>" + escape(row.anchor) + "</mark>" + escape(context.slice(index + row.anchor.length))}</span>`;
        list.appendChild(line);
    }
    section.append(heading, list);
    return {heading, sources, count, checkboxes};
};

// 同一时间只显示一组来源。鼠标可从预引用文字移入浮窗。
let activeHover: {span: HTMLElement, close: () => void} | undefined;

export const bindPreRefHover = (protyle: IProtyle, editor: HTMLElement) => {
    editor.addEventListener("pointerover", event => {
        const span = event.target;
        if (event.pointerType !== "mouse" || event.buttons || window.siyuan.dragElement || !(span instanceof HTMLElement) ||
            !span.matches('span[data-type~="pre-block-ref"]') || activeHover?.span === span ||
            protyle.disabled || protyle.lite || window.siyuan.config.readonly || window.siyuan.isPublish ||
            protyle.options.history?.created || protyle.options.history?.snapshot ||
            span.closest('[data-type="NodeBlockQueryEmbed"], [data-type="NodeAttributeView"]')) return;
        const block = hasClosestBlock(span);
        if (!block || window.siyuan.menus.menu.data === span) return;
        activeHover?.close();
        const notebook = protyle.notebookId;
        const rootID = protyle.block.rootID;
        const {notebook: box, target: name, kind} = span.dataset;
        const doc = editor.ownerDocument;
        const controller = new AbortController();
        const {signal} = controller;
        const panel = doc.createElement("div");
        panel.className = "b3-menu pre-ref pre-ref__popover";
        let leave: number;
        const close = () => {
            if (signal.aborted) return;
            clearTimeout(timer);
            clearTimeout(leave);
            controller.abort();
            panel.remove();
            activeHover = undefined;
            unregister();
        };
        activeHover = {span, close};
        const unregister = registerPreRefPanel(notebook, close);
        const valid = () => !signal.aborted && span.isConnected && editor.contains(span) && span.matches('span[data-type~="pre-block-ref"]') &&
            protyle.notebookId === notebook && protyle.block.rootID === rootID && span.dataset.target === name &&
            span.dataset.notebook === box && span.dataset.kind === kind && block.contains(span) &&
            preRefNotebooks(notebook).some(n => n.id === box);
        const show = async () => {
            if (!valid()) return close();
            const info = await queryPreRef(notebook, preRefTarget(box, name, kind === "dailyNote"));
            if (!info || !valid()) return close();
            const rects = Array.from(span.getClientRects());
            const rect = rects.find(r => event.clientY >= r.top && event.clientY <= r.bottom) || rects[0];
            if (!rect) return close();
            renderSources(protyle, span, block, panel, info.sources || [], false, close);
            panel.style.zIndex = String(++window.siyuan.zIndex);
            doc.body.appendChild(panel);
            const x = getComputedStyle(span).direction === "rtl" ? rect.right - panel.offsetWidth : rect.left;
            setPosition(panel, Math.max(0, x), rect.bottom + 4, rect.height + 8);
        };
        const hide = () => {
            if (!panel.isConnected) return close();
            clearTimeout(leave);
            leave = window.setTimeout(close, 220);
        };
        for (const el of [panel, span]) {
            el.addEventListener("pointerenter", () => clearTimeout(leave), {signal});
            el.addEventListener("pointerleave", hide, {signal});
        }
        const timer = window.setTimeout(show, window.siyuan.config.editor.floatWindowDelay);
        doc.addEventListener("pointerdown", e => {
            // 点击文字时保留已显示的来源，菜单就绪后在同一帧替换，避免中间出现空白。
            if (e.button === 0 && e.target === span && panel.isConnected) return;
            if (!panel.contains(e.target as Node)) close();
        }, {signal, capture: true});
        doc.addEventListener("scroll", e => {
            if (!panel.contains(e.target as Node)) close();
        }, {signal, capture: true});
        doc.addEventListener("keydown", close, {signal});
        window.addEventListener("blur", close, {signal});
        window.addEventListener("resize", close, {signal});
    });
};

const button = (parent: HTMLElement, label: string, action: () => void) => {
    const el = document.createElement("button");
    el.className = "b3-button b3-button--outline";
    el.textContent = label;
    el.onclick = action;
    parent.appendChild(el);
    return el;
};

export const renderPreRefResults = (results: HTMLElement, blocks: SearchBlock[], available: (box: string, id: string) => boolean,
                                   select: (id: string, label: string, notebook: string) => void) => {
    results.replaceChildren();
    for (const item of blocks) {
        if (!available(item.box, item.id)) continue;
        const label = Lute.UnEscapeHTMLStr(stripSearchMark(item.name || item.refText));
        const path = Lute.UnEscapeHTMLStr(stripSearchMark(item.hPath));
        const result = button(results, "", () => {
            if (available(item.box, item.id)) select(item.id, label, item.box);
        });
        result.className = "b3-list-item b3-list-item--two pre-ref__result popover__block";
        result.dataset.id = item.id;
        result.dataset.notebookId = item.box;
        result.innerHTML = `<span class="b3-list-item__first"><span class="b3-list-item__text">${escape(label)}</span></span>
<span class="b3-list-item__meta fn__ellipsis">${escape(item.type === "NodeDocument" ? path.replace(/\/$/, "") : path)}</span>`;
    }
    if (!results.childElementCount) results.textContent = window.siyuan.languages.emptyContent;
};

export const openPreRefMenu = (span: HTMLElement, content: string, onClose: () => void) => {
    const panel = span.ownerDocument.createElement("div");
    panel.className = "pre-ref pre-ref--menu";
    panel.tabIndex = -1;
    panel.innerHTML = content;
    const menu = window.siyuan.menus.menu;
    let show: () => void;
    const destroy = () => {
        if (menu.element.contains(panel)) menu.remove();
    };
    // 不在可编辑的预引用上写入菜单按钮属性。使用公共菜单处理外部点击、弹出方向和滚动边界。
    toggleMenu({
        target: span,
        toggle: false,
        build: (menu, session) => {
            menu.append(panel);
            const controller = new AbortController();
            const {signal} = controller;
            let observer: ResizeObserver;
            menu.removeCB = () => {
                controller.abort();
                observer?.disconnect();
                onClose();
            };
            // 菜单显示前按 Esc 或点击别处时取消这次打开，防止迟到的查询重新弹出菜单。
            span.ownerDocument.addEventListener("pointerdown", destroy, {signal, capture: true});
            span.ownerDocument.addEventListener("keydown", destroy, {signal, capture: true});
            show = () => {
                if (!session.isCurrent() || !menu.element.contains(panel)) return;
                controller.abort();
                const rect = span.getBoundingClientRect();
                const position = {x: rect.left, y: rect.bottom + 4, h: rect.height + 8};
                session.show(() => menu.popup(position, session.isCurrent));
                if (!session.isCurrent()) return;
                observer = new ResizeObserver(() => {
                    if (!span.isConnected) return destroy();
                    const anchor = span.getBoundingClientRect();
                    position.x = anchor.left;
                    position.y = anchor.bottom + 4;
                    position.h = anchor.height + 8;
                    menu.resetPosition();
                });
                observer.observe(panel);
                observer.observe(span.parentElement);
                panel.focus({preventScroll: true});
            };
            const focus = span.ownerDocument.activeElement;
            panel.addEventListener("keydown", event => {
                if (event.isComposing) return;
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    destroy();
                    if (focus instanceof HTMLElement && focus.isConnected) focus.focus({preventScroll: true});
                    return;
                }
                if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) return;
                // 让输入框、单选框和下拉列表保留原生按键行为。
                event.stopPropagation();
                if (event.target !== panel && !(event.target instanceof HTMLButtonElement)) return;
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:enabled"))
                    .filter(button => button.getClientRects().length);
                if (!buttons.length) return;
                event.preventDefault();
                const index = buttons.findIndex(button => button === event.target);
                if (index < 0 && event.key === "ArrowDown") {
                    const create = buttons.find(button => button.closest(".pre-ref__create"));
                    (create || buttons[0]).focus();
                } else {
                    const step = event.key === "ArrowDown" ? 1 : -1;
                    buttons[(Math.max(index, 0) + step + buttons.length) % buttons.length].focus();
                }
            });
        },
    });
    return {element: menu.element, destroy, invalidate: destroy, show};
};

export const openPreBlockRef = (protyle: IProtyle, span: HTMLElement) => {
    const block = hasClosestBlock(span);
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    const {target: name, notebook: box, kind, subtype} = span.dataset;
    const anchor = span.textContent;
    const tag = span.dataset.type.split(" ").includes("tag");
    const daily = kind === "dailyNote";
    const target = preRefTarget(box, name || "", daily);
    const lang = window.siyuan.languages;
    const valid = () => !protyle.disabled && !protyle.lite && !window.siyuan.config.readonly && !window.siyuan.isPublish &&
        !protyle.options.history?.created && !protyle.options.history?.snapshot && rootID === protyle.block.rootID &&
        notebook === protyle.notebookId && span.isConnected && protyle.wysiwyg.element.contains(span) && !!block && block.contains(span) &&
        span.dataset.target === name && span.dataset.notebook === box && span.dataset.kind === kind && span.textContent === anchor;
    if (!name || !box || !block || !valid() || span.closest('[data-type="NodeBlockQueryEmbed"], [data-type="NodeAttributeView"]')) {
        return;
    }
    if (activeHover?.span !== span) activeHover?.close();
    const preview = activeHover;
    const notebooks = preRefNotebooks(notebook);
    const options = notebooks.map(n => `<option value="${escape(n.id)}"${n.id === box ? " selected" : ""}>${escape(n.name)}</option>`).join("");
    let closed = false;
    const content = `<div class="pre-ref__actions" data-summary>
        <div class="fn__flex-1"><strong>${escape(name)}</strong><div class="ft__on-surface">${escape(getNotebookName(box) || box)}</div></div>
        <button type="button" class="block__icon block__icon--show b3-tooltips b3-tooltips__w" data-action="edit" aria-label="${escape(lang.edit)}"><svg><use xlink:href="#iconEdit"></use></svg></button>
    </div>
    <div class="pre-ref__group fn__none" data-edit>
        <label class="pre-ref__field"><span>${lang.targetNotebook}</span><select class="b3-select fn__block">${options}</select></label>
        <label class="pre-ref__field"><span>${daily ? lang.dailyNote : lang.docName}</span>
            <input class="b3-text-field fn__block" type="${daily ? "date" : "text"}" value="${escape(name)}"></label>
        <label class="pre-ref__field"><span>${lang.anchor}</span>
            <input class="b3-text-field fn__block" placeholder="${escape(lang.turnToDynamic)}" value="${escape(subtype === "s" ? anchor : "")}"></label>
        <div class="pre-ref__actions">
            <span class="fn__flex-1"></span>
            <button type="button" class="b3-button b3-button--cancel" data-action="cancel">${lang.cancel}</button>
            <button type="button" class="b3-button" data-action="save" disabled>${lang.save}</button>
        </div>
    </div>
    <div class="pre-ref__group pre-ref__section" data-operations>
        <section class="pre-ref__group">${lang.loading}</section>
        <div class="pre-ref__actions">
            <button type="button" class="b3-button b3-button--text" data-action="existing" aria-expanded="false">${lang.preRefExisting}</button>
            <span class="fn__flex-1"></span>
            <button type="button" class="b3-button b3-button--text" data-action="remove">${lang.referenceRemovalOnly}</button>
        </div>
        <form class="pre-ref__search fn__none"><input class="b3-text-field fn__flex-1" type="search" aria-label="${escape(lang.search)}" value="${escape(name)}">
            <button class="b3-button b3-button--outline">${lang.search}</button></form>
        <div class="b3-list b3-list--background" data-results></div>
    </div>`;
    const unregister = registerPreRefPanel(notebook, () => {
        closed = true;
        panel.replaceChildren();
        dialog.invalidate();
    });
    const onClose = () => {
        preview?.close();
        closed = true;
        unregister();
    };
    const desktop = isMobile() ? undefined : openPreRefMenu(span, content, onClose);
    const dialog = desktop || new AdaptiveDialog({
        title: lang.preBlockRef,
        width: "520px",
        mobileSheet: {initiallyExpanded: Number(span.dataset.candidates) > 1 || Number(span.dataset.preRefCount) > 1},
        content: `<div class="b3-dialog__content pre-ref">${content}</div>`,
        destroyCallback: onClose,
    });
    if (closed) return;
    const panel = dialog.element.querySelector<HTMLElement>(".pre-ref");
    const section = panel.querySelector("section");
    const select = panel.querySelector("select");
    const [title, text, search] = Array.from(panel.querySelectorAll("input"));
    if (!notebooks.some(n => n.id === box)) {
        select.selectedIndex = -1;
    }
    if (tag) {
        text.closest("label").hidden = true;
        text.value = "";
    }
    let busy = false;
    const current = () => !closed && dialog.element.dataset.dialogClosing !== "true" && valid();
    const available = (id: string) => preRefNotebooks(notebook).some(n => n.id === id);
    const change = (edit: () => void) => {
        if (!valid() || busy) return;
        const before = block.outerHTML;
        edit();
        updateTransaction(protyle, block, before);
        if (!closed) dialog.destroy();
    };
    const action = (type: string) => panel.querySelector<HTMLButtonElement>(`[data-action="${type}"]`);
    const form = panel.querySelector("form");
    const results = panel.querySelector<HTMLElement>("[data-results]");
    const original = !tag && subtype === "s" ? anchor : "";
    let editing = false;
    const bind = (id = "", label = "") => change(() => {
        const types = span.dataset.type.split(" ").filter(t => t !== "pre-block-ref");
        for (const attr of ["target", "notebook", "kind", "candidates", "preRefCount", "subtype"]) delete span.dataset[attr];
        if (id) {
            types.push("block-ref");
            span.dataset.id = id;
            const fixed = editing ? text.value : original;
            span.dataset.subtype = fixed ? "s" : "d";
            span.textContent = fixed || label;
        }
        if (types.length) span.dataset.type = types.join(" ");
        else span.replaceWith(document.createTextNode(anchor));
    });
    action("remove").onclick = () => bind();
    const save = action("save");
    const edited = () => {
        const targetChanged = select.value !== box || title.value.trim() !== name;
        const changed = targetChanged || text.value !== original;
        save.disabled = !changed || !select.value || !title.value.trim() || !title.validity.valid;
        panel.querySelector("[data-operations]").classList.toggle("fn__none", editing && targetChanged);
        // 仅修改锚文本时允许直接选块，批量操作必须使用已经保存的内容。
        section.classList.toggle("fn__none", editing && changed);
        action("remove").classList.toggle("fn__none", editing);
    };
    const edit = (open: boolean) => {
        editing = open;
        panel.querySelector("[data-edit]").classList.toggle("fn__none", !open);
        panel.querySelector("[data-summary]").classList.toggle("fn__none", open);
        select.value = box;
        title.value = name;
        text.value = original;
        edited();
    };
    action("edit").onclick = () => edit(true);
    action("cancel").onclick = () => edit(false);
    select.onchange = title.oninput = text.oninput = edited;
    save.onclick = async () => {
        const value = title.value.trim();
        if (!editing || save.disabled || !current() || !value || !available(select.value)) return;
        const next = preRefTarget(select.value, value, daily);
        const info = await queryPreRef(notebook, next);
        if (!editing || !current() || value !== title.value.trim() || select.value !== next.notebook) return;
        if (!info) {
            showMessage(lang.retry, 3000, "error");
            return;
        }
        change(() => {
            const unique = info.candidates?.length === 1 && info.candidates[0].id !== rootID ? info.candidates[0] : undefined;
            if (unique) {
                span.dataset.type = span.dataset.type.split(" ").map(t => t === "pre-block-ref" ? "block-ref" : t).join(" ");
                span.dataset.id = unique.id;
                delete span.dataset.target;
                delete span.dataset.notebook;
                delete span.dataset.kind;
            } else {
                span.dataset.target = value;
                span.dataset.notebook = select.value;
            }
            delete span.dataset.candidates;
            delete span.dataset.preRefCount;
            span.dataset.subtype = text.value ? "s" : "d";
            span.textContent = text.value || unique?.title || value;
        });
    };
    const resolve = async (id: string, destination: string, blockIDs?: string[]) => {
        if (busy || !valid() || !available(box) || !available(destination)) return;
        busy = true;
        panel.inert = true;
        const response = await fetchSyncPost("/api/block/resolvePreBlockRef", {
            notebook, target, id, referenceKind: tag ? "tag" : "block", ...(destination !== box ? {destination} : {}),
            ...(blockIDs ? {blockIDs} : {all: true}),
        }, undefined, false).catch((): undefined => undefined);
        busy = false;
        panel.inert = false;
        if (!response || response.code || !response.data || !("converted" in response.data)) {
            showMessage(response?.msg || lang.retry, 3000, "error");
            return;
        }
        const {converted, failed} = response.data;
        if (!closed) dialog.destroy();
        showPreRefConversion(protyle.app, {id, notebook: destination, converted, failed});
    };
    const load = async () => {
        // 插入后立即打开时先提交编辑器已发送的事务，避免显示上一个索引批次的来源数。
        const flushed = await fetchSyncPost("/api/sqlite/flushTransaction", {}, undefined, false).catch(() => false);
        if (!current()) return;
        const info = flushed && available(box) && await queryPreRef(notebook, target);
        if (!current()) return;
        section.replaceChildren();
        if (!info) {
            button(section, lang.retry, load);
            return;
        }
        const candidates = info.candidates || [];
        if (candidates.length > 1) span.dataset.candidates = String(candidates.length);
        else delete span.dataset.candidates;
        const {heading, sources, count, checkboxes} = renderSources(protyle, span, block, section, info.sources || [], true, () => dialog.destroy());
        edited();
        const actions = () => {
            const row = document.createElement("div");
            row.className = "pre-ref__actions";
            section.appendChild(row);
            return row;
        };
        if (candidates.length === 0) {
            const create = async (mode: "configured" | "child" | "path") => {
                if (!current() || !available(box)) return;
                const fresh = await queryPreRef(notebook, target);
                if (!current()) return;
                if (!fresh || fresh.candidates?.length) {
                    void load();
                    return;
                }
                dialog.destroy();
                const isValid = () => valid() && available(box);
                let destination = box;
                let all = false;
                const beforeCreate = async (id: string) => {
                    if (!isValid() || !available(id)) return false;
                    destination = id;
                    if (id === box) return true;
                    const scope = await chooseDestinationScope(notebook, id, count);
                    all = scope === "all";
                    return !!scope && isValid() && available(id);
                };
                const onCreated = async (id: string, label: string) => {
                    if (!isValid() || !available(destination) || id === rootID) return;
                    // 同组由内核统一转换，避免先绑定当前一处导致统计遗漏。
                    if (destination === box && (daily || label === name)) return;
                    if (!all) {
                        bind(id, label);
                        return;
                    }
                    await resolve(id, destination);
                };
                if (daily) createDailyNoteReference(protyle, name, box, onCreated);
                else if (mode === "child" && box === notebook) newSubDocByRefHint(protyle, name, onCreated);
                else if (mode === "path") newFileAtPath({notebookId: box, name, isValid, beforeCreate, onCreated});
                else void createConfiguredDocument({notebook: box, title: name, purpose: "reference",
                    contextID: box === notebook ? documentParentID(protyle.path) : null, reuse: true}, {isValid, beforeCreate, onCreated});
            };
            if (daily) {
                button(actions(), lang.fileTree11, () => create("configured"));
                return;
            }
            const allowChild = box === notebook && getConfiguredEntryVisibility("editor.ref.newSubDoc");
            const sameLocation = allowChild && await isConfiguredCreateTargetCurrentSubDoc(protyle, "ref").catch(() => false);
            if (!current() || !available(box)) return;
            const menu = document.createElement("div");
            menu.className = "b3-list b3-list--background pre-ref__create";
            const add = (mode: "configured" | "child" | "path", label: string) => {
                const item = button(menu, "", () => create(mode));
                item.className = "b3-list-item pre-ref__result";
                item.innerHTML = `<svg class="b3-list-item__graphic"><use xlink:href="#${mode === "path" ? "iconFolder" : "iconFile"}"></use></svg>
<span class="b3-list-item__text">${escape(label)} <mark>${escape(name)}</mark></span>`;
            };
            if (!sameLocation && getConfiguredEntryVisibility("editor.ref.newFile")) add("configured", lang.newFile);
            if (allowChild) add("child", lang.newSubDoc);
            if (getConfiguredEntryVisibility("editor.ref.newFileAtPath")) add("path", lang.newFileAtPath);
            if (menu.childElementCount) section.insertBefore(menu, heading);
            return;
        }
        if (candidates.length === 1) {
            const candidate = candidates[0];
            if (candidate.id === rootID) section.append(lang.preRefSelf);
            else if (tag) {
                const total = Array.from(sources.values()).reduce((n, row) => n + (row.rootID === candidate.id ? 0 : row.count), 0);
                const confirm = button(actions(), lang.convertTagPreRefs, () => void resolve(candidate.id, box));
                confirm.innerHTML = preRefCountLabel(lang.convertTagPreRefs, total);
                confirm.disabled = !total;
            }
            else button(actions(), lang.preRefCurrent, () => bind(candidate.id, candidate.title));
            return;
        }
        const choices = document.createElement("form");
        choices.className = "pre-ref__group";
        choices.innerHTML = preRefCountLabel(lang.preRefTarget, candidates.length);
        for (const candidate of candidates) {
            const label = document.createElement("label");
            label.className = "pre-ref__source";
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = "destination";
            radio.value = candidate.id;
            radio.disabled = candidate.id === rootID && !Array.from(sources.values()).some(row => row.rootID !== rootID);
            label.append(radio, getNotebookName(box) + candidate.path);
            choices.appendChild(label);
        }
        section.insertBefore(choices, heading);
        if (tag) {
            const confirm = button(actions(), lang.convertTagPreRefs, () => {
                const candidate = candidates.find(c => c.id === choices.querySelector<HTMLInputElement>("input:checked")?.value);
                if (candidate) void resolve(candidate.id, box);
            });
            confirm.disabled = true;
            choices.onchange = () => {
                const id = choices.querySelector<HTMLInputElement>("input:checked")?.value;
                const total = Array.from(sources.values()).reduce((n, row) => n + (row.rootID === id ? 0 : row.count), 0);
                confirm.innerHTML = preRefCountLabel(lang.convertTagPreRefs, total);
                confirm.disabled = !id || !total;
            };
            return;
        }
        const controls = actions();
        controls.innerHTML = `<label class="pre-ref__actions"><span>${lang.preRefScope}</span>
<select class="b3-select" disabled>
    <option value="current">${lang.preRefCurrent}</option>
    <option value="selected">${lang.preRefApply}</option>
    <option value="all">${lang.preRefAll}</option>
</select></label><span class="fn__flex-1"></span>`;
        section.insertBefore(controls, heading);
        const scope = controls.querySelector("select");
        const chosen = () => candidates.find(c => c.id === choices.querySelector<HTMLInputElement>("input:checked")?.value);
        const selected = () => Array.from(checkboxes).filter(([, el]) => !el.hidden && el.checked).map(([id]) => id);
        const confirm = button(controls, lang.confirm, () => {
            const candidate = chosen();
            if (!candidate || !current() || !available(box)) return;
            if (scope.value === "current") {
                if (candidate.id !== rootID) bind(candidate.id, candidate.title);
            } else if (scope.value === "all" || selected().length) {
                void resolve(candidate.id, box, scope.value === "all" ? undefined : selected());
            }
        });
        confirm.className = "b3-button";
        const refresh = () => {
            const candidate = chosen();
            scope.disabled = !candidate;
            scope.options[0].disabled = candidate?.id === rootID;
            if (scope.options[0].disabled && scope.value === "current") scope.value = "selected";
            let total = 0;
            for (const [id, el] of checkboxes) {
                const row = sources.get(id);
                const eligible = candidate && candidate.id !== row.rootID;
                el.hidden = !eligible || scope.value !== "selected";
                if (!eligible) el.checked = false;
                if (eligible && (scope.value === "all" || el.checked)) total += row.count;
            }
            confirm.innerHTML = scope.value === "current" ? escape(lang.confirm) : preRefCountLabel(lang.confirm, total);
            confirm.disabled = !candidate || (scope.value !== "current" && !total);
        };
        for (const el of checkboxes.values()) el.onchange = refresh;
        scope.onchange = choices.onchange = refresh;
        refresh();
    };
    action("existing").onclick = () => {
        const open = !form.classList.toggle("fn__none");
        action("existing").setAttribute("aria-expanded", String(open));
        results.replaceChildren();
        if (open) {
            if (!isMobile()) search.focus();
            search.value = name;
            form.requestSubmit();
        }
    };
    form.onsubmit = async event => {
        event.preventDefault();
        const k = search.value.trim();
        if (!current() || !k) return;
        results.textContent = lang.loading;
        const response = await searchRef({k, id: block.dataset.nodeId, rootID, beforeLen: 48, isDatabase: false,
            notebook: isEncryptedBox(notebook) ? notebook : undefined});
        if (!current() || search.value.trim() !== k || form.classList.contains("fn__none")) return;
        renderPreRefResults(results, response?.blocks || [],
            (notebook, id) => available(notebook) && id !== rootID && id !== block.dataset.nodeId,
            (id, label) => {
                if (current() && (!editing || (title.value.trim() === name && select.value === box))) bind(id, label);
            });
    };
    search.oninput = () => results.replaceChildren();
    // 桌面端按完整内容测量并一次定位，避免加载占位、来源和新建选项分三次撑开菜单。
    void load().then(() => {
        if (!desktop) return;
        preview?.close();
        if (current()) desktop.show();
        else desktop.destroy();
    });
};
