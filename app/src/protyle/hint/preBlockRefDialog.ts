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
import {showPreRefConversion} from "./preBlockRefNotice";
import {searchRef} from "./searchRef";

const chooseDestinationScope = (notebook: string, destination: string, count: number) => new Promise<"current" | "all" | undefined>(resolve => {
    const lang = window.siyuan.languages;
    const dialog = new AdaptiveDialog({
        title: lang.preBlockRef,
        width: "440px",
        content: `<div class="b3-dialog__content pre-ref">
    <div>${escape(lang.preRefDestination.replace("${x}", () => getNotebookName(destination)))}</div>
    <label class="pre-ref__field"><span>${lang.preRefScope}</span>
        <select class="b3-select fn__block">
            <option value="current">${lang.preRefCurrent}</option>
            <option value="all">${lang.preRefAll} (${count})</option>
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
        title: lang.preBlockRef,
        width: "520px",
        mobileSheet: {initiallyExpanded: Number(span.dataset.candidates) > 1},
        content: `<div class="b3-dialog__content pre-ref">
    <div class="pre-ref__actions" data-summary>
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
        <button type="button" class="b3-button b3-button--text pre-ref__toggle fn__none" aria-expanded="false">
            <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg><span></span></button>
        <section class="pre-ref__group">${lang.loading}</section>
        <div class="pre-ref__actions">
            <button type="button" class="b3-button b3-button--text" data-action="existing" aria-expanded="false">${lang.preRefExisting}</button>
            <span class="fn__flex-1"></span>
            <button type="button" class="b3-button b3-button--text" data-action="remove">${lang.referenceRemovalOnly}</button>
        </div>
        <form class="pre-ref__search fn__none"><input class="b3-text-field fn__flex-1" type="search" aria-label="${escape(lang.search)}" value="${escape(name)}">
            <button class="b3-button b3-button--outline">${lang.search}</button></form>
        <div class="pre-ref__group" data-results></div>
    </div>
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
    const original = subtype === "s" ? anchor : "";
    let editing = false;
    const bind = (id = "", label = "") => change(() => {
        const types = span.dataset.type.split(" ").filter(t => t !== "pre-block-ref");
        for (const attr of ["target", "notebook", "kind", "candidates", "subtype"]) delete span.dataset[attr];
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
        toggle.classList.toggle("fn__none", (editing && changed) || !toggle.onclick);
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
    const resolve = async (id: string, destination: string, blockIDs?: string[]) => {
        if (busy || !valid() || !available(box) || !available(destination)) return;
        busy = true;
        panel.inert = true;
        const response = await fetchSyncPost("/api/block/resolvePreBlockRef", {
            notebook, target, id, ...(destination !== box ? {destination} : {}),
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
        section.before(toggle);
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
        const sources = new Map<string, {rootID: string, path: string, context: string, anchor: string, count: number}>();
        for (const s of info.sources || []) {
            const row = sources.get(s.id);
            if (row) row.count++;
            else sources.set(s.id, {rootID: s.rootID, path: getNotebookName(s.notebook) + s.path, context: s.context, anchor: s.anchor, count: 1});
        }
        // 编辑器尚在合并输入时，本块以当前 DOM 为准。其他来源仍由内核校验。
        const local = Array.from(block.querySelectorAll<HTMLElement>('span[data-type~="pre-block-ref"]')).filter(item =>
            item.dataset.target === name && item.dataset.notebook === box && item.dataset.kind === kind);
        const localID = block.dataset.nodeId;
        const count = (info.sources?.length || 0) - (sources.get(localID)?.count || 0) + local.length;
        const localText = block.innerText.replace(/\u200b/g, "");
        sources.set(localID, {rootID, path: sources.get(localID)?.path || getNotebookName(notebook) + "/" + (protyle.title?.editElement?.textContent || ""),
            anchor, context: sourceExcerpt(localText, anchor), count: local.length});
        const list = document.createElement("div");
        list.className = "b3-list pre-ref__group fn__none";
        toggle.querySelector("span").textContent = `${lang.preRefSources} (${count})`;
        const expand = (open: boolean) => {
            list.classList.toggle("fn__none", !open);
            toggle.setAttribute("aria-expanded", String(open));
            toggle.querySelector(".b3-list-item__arrow").classList.toggle("b3-list-item__arrow--open", open);
        };
        expand(false);
        toggle.onclick = () => expand(toggle.getAttribute("aria-expanded") !== "true");
        edited();
        const checkboxes = new Map<string, HTMLInputElement>();
        for (const [id, row] of sources) {
            const line = document.createElement("div");
            line.className = "pre-ref__source";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.hidden = true;
            checkbox.setAttribute("aria-label", row.path + " · " + row.anchor);
            checkboxes.set(id, checkbox);
            line.appendChild(checkbox);
            const link = button(line, "", () => {
                dialog.destroy();
                processSiYuanUri(protyle.app, "siyuan://blocks/" + id);
            });
            link.className = "b3-button b3-button--text pre-ref__link pre-ref__preview popover__block";
            link.dataset.id = id;
            const context = row.context || row.anchor;
            const index = context.indexOf(row.anchor);
            link.innerHTML = `<span class="ft__on-surface">${escape(row.path)}${row.count > 1 ? " × " + row.count : ""}</span>
<span>${index < 0 ? escape(context) : escape(context.slice(0, index)) + "<mark>" + escape(row.anchor) + "</mark>" + escape(context.slice(index + row.anchor.length))}</span>`;
            list.appendChild(line);
        }
        section.appendChild(list);
        const actions = () => {
            const row = document.createElement("div");
            row.className = "pre-ref__actions";
            section.appendChild(row);
            return row;
        };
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
                else if (atPath) newFileAtPath({notebookId: box, name, isValid, beforeCreate, onCreated});
                else void createConfiguredDocument({notebook: box, title: name, purpose: "reference",
                    contextID: box === notebook ? documentParentID(protyle.path) : null, reuse: true}, {isValid, beforeCreate, onCreated});
            };
            const row = actions();
            button(row, daily ? lang.fileTree11 : lang.newFileRef, () => create(false));
            if (!daily) button(row, lang.newFileAtPath, () => create(true));
            return;
        }
        if (candidates.length === 1) {
            const candidate = candidates[0];
            if (candidate.id === rootID) section.append(lang.preRefSelf);
            else button(actions(), lang.preRefCurrent, () => bind(candidate.id, candidate.title));
            return;
        }
        const choices = document.createElement("form");
        choices.className = "pre-ref__group";
        choices.append(lang.preRefTarget);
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
        section.insertBefore(choices, list);
        const controls = actions();
        controls.innerHTML = `<label class="pre-ref__actions"><span>${lang.preRefScope}</span>
<select class="b3-select" disabled>
    <option value="current">${lang.preRefCurrent}</option>
    <option value="selected">${lang.preRefApply}</option>
    <option value="all">${lang.preRefAll}</option>
</select></label><span class="fn__flex-1"></span>`;
        section.insertBefore(controls, list);
        section.insertBefore(toggle, list);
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
            confirm.textContent = scope.value === "current" ? lang.confirm : `${lang.confirm} (${total})`;
            confirm.disabled = !candidate || (scope.value !== "current" && !total);
        };
        for (const el of checkboxes.values()) el.onchange = refresh;
        scope.onchange = choices.onchange = () => {
            refresh();
            expand(scope.value === "selected");
        };
        refresh();
    };
    action("existing").onclick = () => {
        const open = !form.classList.toggle("fn__none");
        action("existing").setAttribute("aria-expanded", String(open));
        results.replaceChildren();
        if (open) {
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
        results.replaceChildren();
        for (const item of response?.blocks || []) {
            if (!available(item.box) || item.id === rootID || item.id === block.dataset.nodeId) continue;
            const label = Lute.UnEscapeHTMLStr(stripSearchMark(item.name || item.refText));
            const path = Lute.UnEscapeHTMLStr(stripSearchMark(item.hPath));
            button(results, path + " · " + label, () => {
                if (current() && available(item.box) && (!editing || (title.value.trim() === name && select.value === box))) bind(item.id, label);
            }).className = "b3-button b3-button--text pre-ref__link";
        }
        if (!results.childElementCount) results.textContent = lang.emptyContent;
    };
    search.oninput = () => results.replaceChildren();
    void load();
};
