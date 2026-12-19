import {AdaptiveDialog} from "../../dialog/adaptiveDialog";
import {showMessage} from "../../dialog/message";
import {createConfiguredDocument} from "../../util/configuredDocument";
import {documentParentID} from "../../util/documentCreate";
import {escapeHtmlTextAndAttr as escape, stripSearchMark} from "../../util/escape";
import {fetchSyncPost} from "../../util/fetch";
import {newFileAtPath} from "../../util/newFile";
import {getNotebookName, isEncryptedBox} from "../../util/pathName";
import {processSiYuanUri} from "../../util/uri";
import {hasClosestBlock} from "../util/hasClosest";
import {updateTransaction} from "../wysiwyg/transaction";
import {createDailyNoteReference} from "./dailyNote";
import {preRefNotebooks, preRefTarget, queryPreRef, registerPreRefPanel} from "./preBlockRef";
import {searchRef} from "./searchRef";

export const openPreBlockRef = (protyle: IProtyle, span: HTMLElement) => {
    const block = hasClosestBlock(span);
    const notebook = protyle.notebookId;
    const rootID = protyle.block.rootID;
    const {target: name, notebook: box, kind, subtype} = span.dataset;
    const anchor = span.textContent;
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
    const notebooks = preRefNotebooks(notebook);
    const options = notebooks.map(n => `<option value="${escape(n.id)}"${n.id === box ? " selected" : ""}>${escape(n.name)}</option>`).join("");
    let closed = false;
    const dialog = new AdaptiveDialog({
        title: daily ? lang.preDailyNote : lang.preBlockRef,
        width: "520px",
        content: `<div class="b3-dialog__content pre-ref">
    <label class="pre-ref__field"><span>${lang.targetNotebook}</span><select class="b3-select fn__block">${options}</select></label>
    <label class="pre-ref__field"><span>${daily ? lang.dailyNote : lang.docName}</span>
        <input class="b3-text-field fn__block" type="${daily ? "date" : "text"}" value="${escape(name)}"></label>
    <label class="pre-ref__field"><span>${lang.anchor}</span>
        <input class="b3-text-field fn__block" placeholder="${escape(lang.turnToDynamic)}" value="${escape(subtype === "s" ? anchor : "")}"></label>
    <div class="pre-ref__actions pre-ref__section">
        <button type="button" class="b3-button b3-button--text pre-ref__toggle fn__none" aria-expanded="false">
            <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg><span></span></button>
        <span class="fn__flex-1"></span>
        <button type="button" class="b3-button b3-button--text" data-action="remove">${lang.referenceRemovalOnly}</button>
    </div>
    <section>${lang.loading}</section>
    <form class="pre-ref__search"><input class="b3-text-field fn__flex-1" type="search" aria-label="${escape(lang.search)}" value="${escape(name)}">
        <button class="b3-button b3-button--outline">${lang.search}</button></form>
    <div class="pre-ref__group" data-results></div>
</div>
<div class="b3-dialog__action pre-ref__footer">
    <button type="button" class="b3-button b3-button--cancel" data-action="cancel">${lang.cancel}</button>
    <button type="button" class="b3-button" data-action="save">${lang.save}</button>
</div>`,
        destroyCallback: () => {
            closed = true;
            unregister?.();
        },
    });
    const panel = dialog.element.querySelector<HTMLElement>(".pre-ref");
    const unregister = registerPreRefPanel(notebook, () => {
        closed = true;
        panel.replaceChildren();
        dialog.invalidate();
    });
    const section = panel.querySelector("section");
    const toggle = panel.querySelector<HTMLButtonElement>(".pre-ref__toggle");
    const select = panel.querySelector("select");
    const [title, text, search] = Array.from(panel.querySelectorAll("input"));
    if (!notebooks.some(n => n.id === box)) {
        select.selectedIndex = -1;
    }
    const current = () => !closed && dialog.element.dataset.dialogClosing !== "true" && valid();
    const available = (id: string) => preRefNotebooks(notebook).some(n => n.id === id);
    const change = (edit: () => void) => {
        if (!valid()) return;
        const before = block.outerHTML;
        edit();
        updateTransaction(protyle, block, before);
        if (!closed) dialog.destroy();
    };
    const bind = (id = "", label = "") => change(() => {
        const types = span.dataset.type.split(" ").filter(t => t !== "pre-block-ref");
        for (const attr of ["target", "notebook", "kind", "candidates", "subtype"]) delete span.dataset[attr];
        if (id) {
            types.push("block-ref");
            span.dataset.id = id;
            span.dataset.subtype = subtype;
            if (subtype === "d") span.textContent = label;
        }
        if (types.length) span.dataset.type = types.join(" ");
        else span.replaceWith(document.createTextNode(anchor));
    });
    dialog.element.querySelector<HTMLButtonElement>('[data-action="remove"]').onclick = () => bind();
    dialog.element.querySelector<HTMLButtonElement>('[data-action="cancel"]').onclick = () => void dialog.requestClose("cancel");
    const save = dialog.element.querySelector<HTMLButtonElement>('[data-action="save"]');
    const edited = () => {
        section.hidden = select.value !== box || title.value.trim() !== name || text.value !== (subtype === "s" ? anchor : "");
        toggle.classList.toggle("fn__none", section.hidden || !toggle.onclick);
        save.disabled = !select.value || !title.value.trim() || !title.validity.valid;
    };
    select.onchange = title.oninput = text.oninput = edited;
    edited();
    save.onclick = async () => {
        const value = title.value.trim();
        if (!current() || !value || !available(select.value)) return;
        const next = preRefTarget(select.value, value, daily);
        const info = await queryPreRef(notebook, next);
        if (!current() || value !== title.value.trim() || select.value !== next.notebook) return;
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
            span.dataset.subtype = text.value ? "s" : "d";
            span.textContent = text.value || unique?.title || value;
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
    const load = async () => {
        // 插入后立即打开时先提交编辑器已发送的事务，避免显示上一个索引批次的来源数。
        await fetchSyncPost("/api/sqlite/flushTransaction", {}, undefined, false);
        if (!current()) return;
        const info = available(box) && await queryPreRef(notebook, target);
        if (!current()) return;
        section.replaceChildren();
        toggle.classList.add("fn__none");
        toggle.onclick = null;
        if (!info) {
            button(section, lang.retry, load);
            return;
        }
        const candidates = info.candidates || [];
        if (candidates.length > 1) span.dataset.candidates = String(candidates.length);
        else delete span.dataset.candidates;
        const sources = new Map<string, {name: string, count: number}>();
        for (const s of info.sources || []) {
            const row = sources.get(s.id);
            if (row) row.count++;
            else sources.set(s.id, {name: getNotebookName(s.notebook) + s.path + " · " + s.anchor, count: 1});
        }
        // 编辑器尚在合并输入时，本块以当前 DOM 为准。其他来源仍由内核校验。
        const local = Array.from(block.querySelectorAll<HTMLElement>('span[data-type~="pre-block-ref"]')).filter(item =>
            item.dataset.target === name && item.dataset.notebook === box && item.dataset.kind === kind);
        const localID = block.dataset.nodeId;
        const count = (info.sources?.length || 0) - (sources.get(localID)?.count || 0) + local.length;
        sources.set(localID, {name: sources.get(localID)?.name || getNotebookName(notebook) + " · " + anchor, count: local.length});
        const selected = new Set<string>();
        const group = document.createElement("div");
        group.className = "pre-ref__group";
        section.appendChild(group);
        const list = document.createElement("div");
        list.className = "pre-ref__group fn__none";
        toggle.querySelector("span").textContent = `${lang.preRefSources} (${count})`;
        const expand = (open: boolean) => {
            list.classList.toggle("fn__none", !open);
            toggle.setAttribute("aria-expanded", String(open));
            toggle.querySelector(".b3-list-item__arrow").classList.toggle("b3-list-item__arrow--open", open);
        };
        expand(false);
        toggle.onclick = () => expand(toggle.getAttribute("aria-expanded") !== "true");
        toggle.classList.toggle("fn__none", !!section.hidden);
        group.appendChild(list);
        const actions = () => {
            const row = document.createElement("div");
            row.className = "pre-ref__actions";
            group.appendChild(row);
            return row;
        };
        for (const [id, row] of sources) {
            const line = document.createElement("div");
            line.className = "pre-ref__source";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.setAttribute("aria-label", row.name);
            checkbox.onchange = () => {
                if (checkbox.checked) selected.add(id);
                else selected.delete(id);
            };
            line.appendChild(checkbox);
            button(line, row.name + (row.count > 1 ? " × " + row.count : ""), () => {
                dialog.destroy();
                processSiYuanUri(protyle.app, "siyuan://blocks/" + id);
            }).className = "b3-button b3-button--text pre-ref__link";
            list.appendChild(line);
        }
        if (candidates.length === 0) {
            const create = async (atPath: boolean) => {
                if (!current() || !available(box)) return;
                const fresh = await queryPreRef(notebook, target);
                if (!current()) return;
                if (!fresh || fresh.candidates?.length) {
                    void load();
                    return;
                }
                dialog.destroy();
                const isValid = () => valid() && available(box);
                const onCreated = (id: string, label: string) => {
                    if (isValid() && id !== rootID) bind(id, label);
                };
                if (daily) createDailyNoteReference(protyle, name, box, onCreated);
                else if (atPath) newFileAtPath({notebookId: box, name, isValid, onCreated});
                else void createConfiguredDocument({notebook: box, title: name, purpose: "reference",
                    contextID: box === notebook ? documentParentID(protyle.path) : null, reuse: true}, {isValid, onCreated});
            };
            const row = actions();
            button(row, daily ? lang.fileTree11 : lang.newFileRef, () => create(false));
            if (!daily) button(row, lang.newFileAtPath, () => create(true));
            return;
        }
        for (const candidate of candidates) {
            const label = document.createElement("div");
            label.textContent = getNotebookName(box) + candidate.path;
            group.appendChild(label);
            if (candidate.id === rootID && candidates.length === 1) {
                group.append(lang.preRefSelf);
                continue;
            }
            const resolve = async (all: boolean) => {
                if (!current() || !available(box)) return;
                if (!all && !selected.size) {
                    expand(true);
                    return;
                }
                const response = await fetchSyncPost("/api/block/resolvePreBlockRef", {notebook, target, id: candidate.id,
                    ...(all ? {all} : {blockIDs: Array.from(selected)})}, undefined, false);
                if (closed) return;
                if (response.code || !response.data || !("converted" in response.data)) {
                    showMessage(response.msg || lang.retry, 3000, "error");
                    return;
                }
                const {converted, failed} = response.data;
                if (failed) showMessage(lang.preRefPartial.replace("${x}", String(converted)).replace("${y}", String(failed)), 6000, "error");
                dialog.destroy();
            };
            const row = actions();
            if (candidate.id !== rootID) button(row, lang.preRefCurrent, () => bind(candidate.id, candidate.title));
            button(row, lang.preRefApply, () => resolve(false));
            button(row, lang.preRefAll, () => resolve(true));
        }
    };
    panel.querySelector("form").onsubmit = async event => {
        event.preventDefault();
        const k = search.value.trim();
        if (!current() || !k) return;
        const response = await searchRef({k, id: block.dataset.nodeId, rootID, beforeLen: 48, isDatabase: false,
            notebook: isEncryptedBox(notebook) ? notebook : undefined});
        if (!current() || search.value.trim() !== k) return;
        const results = panel.querySelector<HTMLElement>("[data-results]");
        results.replaceChildren();
        for (const item of response?.blocks || []) {
            if (!available(item.box) || item.id === rootID || item.id === block.dataset.nodeId) continue;
            const label = Lute.UnEscapeHTMLStr(stripSearchMark(item.name || item.refText));
            button(results, getNotebookName(item.box) + stripSearchMark(item.hPath) + " · " + label, () => bind(item.id, label)).className = "b3-button b3-button--text pre-ref__link";
        }
        if (!results.childElementCount) results.textContent = lang.emptyContent;
    };
    void load();
};
