import type {App} from "../../index";
import type {PreBlockRefGroup, PreBlockRefInfo} from "../../types/api";
import {Constants} from "../../constants";
import {AdaptiveDialog} from "../../dialog/adaptiveDialog";
import {confirmDialog} from "../../dialog/confirmDialog";
import {showMessage} from "../../dialog/message";
import {getConfiguredEntryVisibility} from "../../config/entryVisibility/runtime";
import {createConfiguredDocument} from "../../util/configuredDocument";
import {fetchWithDocumentSelection} from "../../util/documentSelectionRequest";
import {escapeHtmlTextAndAttr as escape} from "../../util/escape";
import {fetchSyncPost} from "../../util/fetch";
import {isMobile} from "../../util/functions";
import {newFileAtPath} from "../../util/newFile";
import {getNotebookName} from "../../util/pathName";
import {setPosition} from "../../util/setPosition";
import {preRefTarget, queryPreRef} from "./preBlockRef";
import {openPreRefMenu, preRefCountLabel, renderPreRefResults, renderPreRefSources} from "./preBlockRefDialog";
import {showPreRefConversion} from "./preBlockRefNotice";
import {searchRef} from "./searchRef";

const available = (id: string) => window.siyuan.notebooks.some(n => n.id === id && !n.closed && !n.encrypted);
const targetOf = (group: PreBlockRefGroup) => preRefTarget(group.notebook, group.value, group.kind === "dailyNote");

const resolve = async (app: App, group: PreBlockRefGroup, id: string, destination: string, blockIDs?: string[], existingBlock = false, referenceKind?: "tag" | "block") => {
    if (!available(group.notebook) || !available(destination) || window.siyuan.config.readonly) return;
    const response = await fetchSyncPost("/api/block/resolvePreBlockRef", {
        notebook: group.notebook, target: targetOf(group), destination, id, existingBlock, referenceKind,
        ...(blockIDs ? {blockIDs} : {all: true}),
    }, undefined, false).catch((): undefined => undefined);
    if (!response || response.code || !response.data || !("converted" in response.data)) {
        showMessage(escape(response?.msg || window.siyuan.languages.retry), 3000, "error");
        return false;
    }
    showPreRefConversion(app, {id, notebook: destination, converted: response.data.converted, failed: response.data.failed});
};

const create = (app: App, group: PreBlockRefGroup, atPath: boolean) => {
    const {notebook, value} = group;
    const lang = window.siyuan.languages;
    const isValid = () => available(notebook) && !window.siyuan.config.readonly;
    if (!isValid()) return;
    if (group.kind === "dailyNote") {
        void fetchWithDocumentSelection(selection => fetchSyncPost("/api/filetree/createDailyNote",
            {notebook, date: value, app: Constants.SIYUAN_APPID, selection}, undefined, false), {notebooks: [notebook], isValid});
        return;
    }
    let destination = notebook;
    const beforeCreate = async (box: string) => {
        if (!isValid() || !available(box)) return false;
        const info = await queryPreRef(notebook, targetOf(group));
        if (!info?.sources?.length || info.candidates?.length) {
            showMessage(lang.retry);
            return false;
        }
        destination = box;
        if (notebook === box) return true;
        return new Promise<boolean>(done => confirmDialog({
            title: lang.preBlockRef,
            text: escape(lang.preRefDestination.replace("${x}", () => getNotebookName(box))) + "<br>" +
                preRefCountLabel(lang.preRefAll, info.sources.length),
            confirm: () => done(isValid() && available(box)),
            cancel: () => done(false),
        }));
    };
    const onCreated = (id: string, title: string) => {
        // 同一笔记本内由内核按唯一性自动转换，跨笔记本必须先得到明确确认。
        if (destination !== notebook && title === value) void resolve(app, group, id, destination);
    };
    if (atPath) newFileAtPath({notebookId: notebook, name: value, isValid, beforeCreate, onCreated});
    else void createConfiguredDocument({notebook, title: value, purpose: "reference", contextID: null, reuse: true},
        {isValid, beforeCreate, onCreated});
};

const openGroup = async (app: App, row: HTMLElement, group: PreBlockRefGroup, signal: AbortSignal, hide: () => void) => {
    const {notebook, value} = group;
    const lang = window.siyuan.languages;
    const content = `<div class="pre-ref__actions" data-summary>
    <div class="fn__flex-1"><strong>${escape(value)}</strong><div class="ft__on-surface">${escape(getNotebookName(notebook))}</div></div>
</div>
<section class="pre-ref__group pre-ref__section">${lang.loading}</section>`;
    let closed = false;
    const close = () => {
        closed = true;
        hide();
        signal.removeEventListener("abort", destroy);
    };
    const destroy = () => dialog.destroy();
    const desktop = isMobile() ? undefined : openPreRefMenu(row, content, close);
    const dialog = desktop || new AdaptiveDialog({
        title: lang.preBlockRef, width: "520px", mobileSheet: {initiallyExpanded: group.count > 1},
        content: `<div class="b3-dialog__content pre-ref">${content}</div>`, destroyCallback: close,
    });
    signal.addEventListener("abort", destroy, {once: true});
    const section = dialog.element.querySelector<HTMLElement>(".pre-ref section");
    const current = () => !closed && !signal.aborted && row.isConnected && available(notebook);
    const info = await queryPreRef(notebook, targetOf(group));
    if (!current() || !info?.sources?.length) {
        if (current()) showMessage(info ? lang.emptyContent : lang.retry);
        destroy();
        return;
    }
    section.replaceChildren();
    if (!window.siyuan.config.readonly) renderActions(app, section, group, info, current, destroy);
    else renderPreRefSources(app, section, info.sources, false, destroy);
    hide();
    desktop?.show();
};

const renderActions = (app: App, section: HTMLElement, group: PreBlockRefGroup, info: PreBlockRefInfo,
                       current: () => boolean, destroy: () => void) => {
    const {notebook, value} = group;
    const lang = window.siyuan.languages;
    const actions = document.createElement("div");
    actions.className = "b3-list b3-list--background pre-ref__create";
    section.appendChild(actions);
    const add = (label: string, icon: string, click: () => void) => {
        const item = document.createElement("button");
        item.className = "b3-list-item pre-ref__result";
        item.innerHTML = `<svg class="b3-list-item__graphic"><use xlink:href="#${icon}"></use></svg><span class="b3-list-item__text">${escape(label)}</span>`;
        item.onclick = () => {
            if (!current()) return;
            destroy();
            click();
        };
        actions.appendChild(item);
    };
    const sources = info.sources || [];
    const choose = (id: string, label: string, box: string, existing = false, kind?: "tag" | "block") => {
        const rows = sources.filter(s => s.id !== id && s.rootID !== id && (!kind || !!s.tag === (kind === "tag")));
        if (!rows.length) {
            showMessage(lang.preRefSelf);
            return;
        }
        const ids = Array.from(new Set(rows.map(s => s.id)));
        confirmDialog({
            title: lang.preBlockRef,
            text: `<strong>${escape(value)}</strong> → ${escape(label)}<br>${preRefCountLabel(kind === "tag" ? lang.convertTagPreRefs : lang.preRefAll, rows.length)}`,
            confirm: () => resolve(app, group, id, box, kind === "tag" ? undefined : ids, existing, kind),
        });
    };
    if (info.candidates?.length) {
        const hasTags = sources.some(s => s.tag);
        const hasOrdinary = sources.some(s => !s.tag);
        for (const doc of info.candidates) {
            if (hasTags) add(doc.path + " · " + lang.tagReferenceKind, "iconFile", () => choose(doc.id, doc.path, notebook, false, "tag"));
            if (hasOrdinary) add(doc.path + (hasTags ? " · " + lang.blockReferenceKind : ""), "iconFile", () => choose(doc.id, doc.path, notebook, false, "block"));
        }
    } else if (group.kind === "dailyNote") {
        add(lang.fileTree11, "iconCalendar", () => create(app, group, false));
    } else {
        if (getConfiguredEntryVisibility("editor.ref.newFile")) add(lang.newFile, "iconFile", () => create(app, group, false));
        if (getConfiguredEntryVisibility("editor.ref.newFileAtPath")) add(lang.newFileAtPath, "iconFolder", () => create(app, group, true));
    }
    if (!actions.childElementCount) actions.remove();
    renderPreRefSources(app, section, sources, true, destroy);
    const searchArea = document.createElement("div");
    searchArea.className = "pre-ref__group";
    searchArea.innerHTML = `<div><button class="b3-button b3-button--text" aria-expanded="false">${lang.preRefExisting}</button></div>
<form class="pre-ref__search fn__none"><input type="search" class="b3-text-field fn__flex-1" aria-label="${lang.search}" value="${escape(value)}">
<button class="b3-button b3-button--outline">${lang.search}</button></form>
<div class="b3-list b3-list--background"></div>`;
    section.appendChild(searchArea);
    const form = searchArea.querySelector("form");
    const input = form.querySelector("input");
    const results = searchArea.querySelector<HTMLElement>(".b3-list");
    const toggle = searchArea.querySelector("button");
    toggle.onclick = () => {
        const open = !form.classList.toggle("fn__none");
        toggle.setAttribute("aria-expanded", String(open));
        results.replaceChildren();
        if (open) {
            if (!isMobile()) input.focus();
            form.requestSubmit();
        }
    };
    input.oninput = () => results.replaceChildren();
    form.onsubmit = async e => {
        e.preventDefault();
        const k = input.value.trim();
        if (!current() || !k) return;
        results.textContent = lang.loading;
        // 面板没有当前块。省略 id 时搜索接口仅返回请求标识，所以显式传空字符串。
        const response = await searchRef({k, id: "", rootID: "", beforeLen: 48, isDatabase: false});
        if (!current() || input.value.trim() !== k || form.classList.contains("fn__none")) return;
        renderPreRefResults(results, response?.blocks || [],
            (box, id) => current() && available(box) && !sources.some(s => s.id === id),
            (id, label, box) => {
                destroy();
                choose(id, label, box, true);
            });
    };
};

// 与正文相同，只有鼠标悬停才预览。移入来源浮窗时保留列表，切换到操作菜单时同步收起。
export const bindPreRefGroup = (app: App, row: HTMLButtonElement, group: PreBlockRefGroup, signal: AbortSignal) => {
    let preview: HTMLElement;
    let controller: AbortController;
    let timer: number;
    const hide = () => {
        clearTimeout(timer);
        controller?.abort();
        controller = undefined;
        preview?.remove();
        preview = undefined;
    };
    const leave = () => {
        clearTimeout(timer);
        if (preview) timer = window.setTimeout(hide, 220);
        else hide();
    };
    row.onclick = event => {
        event.stopPropagation();
        clearTimeout(timer);
        if (!preview) hide();
        if (!signal.aborted && available(group.notebook)) void openGroup(app, row, group, signal, hide);
    };
    row.onpointerenter = event => {
        clearTimeout(timer);
        if (preview || event.pointerType !== "mouse" || event.buttons || isMobile() || !window.siyuan.menus.menu.element.classList.contains("fn__none")) return;
        hide();
        controller = new AbortController();
        const options = {signal: controller.signal};
        signal.addEventListener("abort", hide, options);
        document.addEventListener("keydown", hide, options);
        window.addEventListener("blur", hide, options);
        window.addEventListener("resize", hide, options);
        row.closest(".b3-list").addEventListener("scroll", hide, options);
        document.addEventListener("pointerdown", e => {
            if (!row.contains(e.target as Node) && !preview?.contains(e.target as Node)) hide();
        }, {...options, capture: true});
        timer = window.setTimeout(async () => {
            const info = await queryPreRef(group.notebook, targetOf(group));
            if (options.signal.aborted || !info?.sources?.length || !row.getClientRects().length) return;
            preview = document.createElement("div");
            preview.className = "b3-menu pre-ref pre-ref__popover";
            preview.onpointerenter = () => clearTimeout(timer);
            preview.onpointerleave = leave;
            renderPreRefSources(app, preview, info.sources, false, hide);
            preview.style.zIndex = String(++window.siyuan.zIndex);
            document.body.appendChild(preview);
            const rect = row.getBoundingClientRect();
            const x = rect.right + 4 + preview.offsetWidth <= window.innerWidth ? rect.right + 4 : rect.left - preview.offsetWidth - 4;
            setPosition(preview, Math.max(0, x), rect.top);
        }, window.siyuan.config.editor.floatWindowDelay);
    };
    row.onpointerleave = leave;
};
