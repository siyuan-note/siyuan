import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {showMessage} from "../dialog/message";
import {confirmDialog} from "../dialog/confirmDialog";
import {fetchSyncPost} from "../util/fetch";
import {getColNameByType} from "../protyle/render/av/col";
import {AttributeCatalog, AttributeField, AttributeType, getCatalog, saveCatalog} from "./catalog";
import {escapeHtmlTextAndAttr} from "../util/escape";
import {isValidCustomAttrName} from "../util/functions";

export const makeButton = (label: string, click: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "b3-button b3-button--outline";
    button.textContent = label;
    button.addEventListener("click", click);
    return button;
};

export const labeledControl = <T extends HTMLElement>(container: HTMLElement, label: string, control: T) => {
    const wrapper = document.createElement("label");
    wrapper.className = control instanceof HTMLInputElement && control.type === "checkbox" ?
        "global-attr-label global-attr-label--switch" : "global-attr-label";
    const text = document.createElement("span");
    text.textContent = label;
    wrapper.append(text, control);
    container.append(wrapper);
    return control;
};

export const textControl = (value = "", type = "text") => {
    const input = document.createElement("input");
    input.type = type;
    input.className = "b3-text-field fn__block";
    input.value = value;
    return input;
};

export const selectControl = (items: {id: string, name: string}[], selected: string[] = [], multiple = false) => {
    const input = document.createElement("select");
    input.className = "b3-select fn__block";
    input.multiple = multiple;
    if (multiple) input.size = Math.max(1, Math.min(items.length, 4));
    items.forEach(item => input.add(new Option(item.name, item.id, false, selected.includes(item.id))));
    return input;
};

const selectedIDs = (control: HTMLSelectElement) => Array.from(control.selectedOptions, option => option.value);

export const attributeTypes: AttributeField["type"][] = ["text", "number", "date", "select", "mSelect", "checkbox",
    "url", "phone", "email", "location", "mAsset", "relation", "rollup", "template", "created", "updated"];

const newDialog = (title: string) => {
    const dialog = new AdaptiveDialog({title, width: "520px", containerClassName: "global-attr-dialog",
        content: '<div class="b3-dialog__content global-attr-form" data-form></div><div class="b3-dialog__action global-attr-actions" data-actions></div>'});
    return {dialog, form: dialog.element.querySelector<HTMLElement>("[data-form]"),
        actions: dialog.element.querySelector<HTMLElement>("[data-actions]")};
};

const editDefinition = (blockID: string, catalog: AttributeCatalog, kind: "field" | "type", id: string,
                        done: (catalog: AttributeCatalog, id: string) => void, box?: string) => {
    const lang = window.siyuan.languages;
    const next = structuredClone(catalog);
    const source = kind === "field" ? next.fields.find(field => field.id === id) : next.types.find(type => type.id === id);
    const {dialog, form, actions} = newDialog(kind === "type" ? lang.type : lang.globalAttributes);
    const name = labeledControl(form, lang.name, textControl(source?.name));
    let build: () => void;
    const newID = id || Lute.NewNodeID();
    if (kind === "type") {
        const existing = next.types.find(type => type.id === id);
        const parents = labeledControl(form, lang.globalParentTypes, selectControl(next.types.filter(t => t.id !== id), existing?.parents, true));
        const fields = labeledControl(form, lang.fields, selectControl(next.fields.filter(f => !f.archived), existing?.fields, true));
        build = () => {
            const type: AttributeType = {id: newID, name: name.value.trim(), parents: selectedIDs(parents), fields: selectedIDs(fields)};
            next.types = next.types.filter(t => t.id !== newID).concat(type);
        };
    } else {
        const existing = next.fields.find(field => field.id === id);
        const type = labeledControl(form, lang.type, selectControl(attributeTypes.map(t => ({id: t, name: getColNameByType(t)})), [existing?.type || "text"]));
        type.disabled = Boolean(existing);
        const dom = labeledControl(form, lang.globalShowInDOM, textControl("", "checkbox"));
        dom.className = "b3-switch";
        dom.checked = existing?.showInDOM || false;
        const extra = document.createElement("div");
        extra.className = "global-attr-stack";
        form.append(extra);
        const buildOptions = () => {
            extra.replaceChildren();
            const field: AttributeField = {...existing, id: newID, name: "", type: attributeTypes.find(t => t === type.value)};
            let saveExtra = () => {};
            if (field.type === "select" || field.type === "mSelect") {
                const rows = document.createElement("div");
                rows.className = "global-attr-stack";
                extra.append(rows);
                const append = (optID: string, optName: string, color: string) => {
                    const input = labeledControl(rows, lang.globalAttributeOption, textControl(optName));
                    input.dataset.id = optID;
                    input.dataset.color = color;
                };
                (existing?.options || []).forEach(opt => append(opt.id, opt.name, opt.color));
                extra.append(makeButton(lang.addAttr, () => append(Lute.NewNodeID(), "", "1")));
                saveExtra = () => {
                    field.options = Array.from(rows.querySelectorAll("input")).filter(input => input.value.trim())
                        .map(input => ({id: input.dataset.id, name: input.value.trim(), color: input.dataset.color || "1"}));
                };
            } else if (field.type === "text") {
                const binding = labeledControl(extra, lang.globalAttributeBinding, textControl(field.attribute));
                binding.disabled = Boolean(existing);
                binding.oninput = () => {
                    const value = binding.value.trim();
                    binding.setCustomValidity(value.startsWith("custom-") && !isValidCustomAttrName(value.slice(7)) ? lang._kernel[25] : "");
                };
                saveExtra = () => { field.attribute = binding.value.trim(); };
            } else if (field.type === "template") {
                const template = labeledControl(extra, lang.template, document.createElement("textarea"));
                template.className = "b3-text-field fn__block";
                template.value = field.template || "";
                saveExtra = () => { field.template = template.value; };
            } else if (field.type === "relation") {
                const target = labeledControl(extra, lang.globalTargetDatabaseID, textControl(field.targetAVID));
                target.disabled = Boolean(existing);
                saveExtra = () => { field.targetAVID = target.value.trim(); };
            } else if (field.type === "rollup") {
                const relation = labeledControl(extra, lang.relation, selectControl(next.fields.filter(f => f.type === "relation"), [field.relationFieldID]));
                const target = labeledControl(extra, lang.globalTargetFieldID, textControl(field.targetKeyID));
                const calc = labeledControl(extra, lang.calc, selectControl([
                    {id: "", name: lang.original}, {id: "Count all", name: lang.calcOperatorCountAll},
                    ...["Sum", "Average", "Min", "Max"].map(c => ({id: c, name: lang["calcOperator" + c]})),
                ], [field.calculation]));
                saveExtra = () => { field.relationFieldID = relation.value; field.targetKeyID = target.value.trim(); field.calculation = calc.value; };
            }
            build = () => {
                field.name = name.value.trim();
                field.showInDOM = dom.checked;
                saveExtra();
                next.fields = next.fields.filter(f => f.id !== newID).concat(field);
            };
        };
        type.addEventListener("change", buildOptions);
        buildOptions();
    }
    const commit = async () => {
        await saveCatalog(blockID, next, box);
        dialog.destroy();
        done(next, newID);
    };
    if (source) {
        actions.append(makeButton(lang.delete, async () => {
            const result = await fetchSyncPost("/api/attr/getGlobalAttributeUsage", {blockID, id, box});
            if (result.code !== 0) { showMessage(escapeHtmlTextAndAttr(result.msg)); return; }
            const usage = lang.globalAttributeUsage.replace("${blocks}", String(result.data.blocks))
                .replace("${types}", String(result.data.types)).replace("${databases}", String(result.data.databases));
            confirmDialog({title: lang.delete, text: escapeHtmlTextAndAttr(source.name) + "<br>" + escapeHtmlTextAndAttr(usage),
            isDelete: true, confirm: async () => {
                const removed = next.fields.find(field => field.id === id);
                if (removed) removed.archived = true;
                next.types = next.types.filter(t => t.id !== id).map(t => ({...t,
                    fields: t.fields.filter(f => f !== id), parents: t.parents.filter(p => p !== id)}));
                await commit();
            }});
        }));
    }
    actions.append(makeButton(lang.cancel, () => dialog.destroy()), makeButton(lang.save, () => {
        if (!name.value.trim()) {
            name.focus();
            return;
        }
        if (Array.from(form.querySelectorAll("input")).some(input => !input.reportValidity())) return;
        build();
        void dialog.runPending(async () => { await commit(); return true; });
    }));
    dialog.focusWhenReady(() => name);
};

export const editGlobalAttribute = async (blockID: string, id: string, box?: string) => {
    const catalog = await getCatalog(blockID, box);
    if (catalog.fields.some(field => field.id === id)) editDefinition(blockID, catalog, "field", id, () => {}, box);
};

export const openAttributeLibrary = async (blockID: string, onField: (field: AttributeField) => void,
                                           onType?: (type: AttributeType) => void, onChange?: () => void, box?: string) => {
    let catalog: AttributeCatalog;
    try {
        catalog = await getCatalog(blockID, box);
    } catch (error) {
        showMessage(escapeHtmlTextAndAttr(String(error)));
        return;
    }
    const lang = window.siyuan.languages;
    const {dialog, form, actions} = newDialog(lang.globalAttributes);
    const search = textControl("", "search");
    search.placeholder = lang.search;
    const list = document.createElement("div");
    form.append(search, list);
    type LibraryRow = {name: string, element: HTMLElement};
    const groups: {element: HTMLElement, rows: LibraryRow[], shown: LibraryRow[]}[] = [];
    const filter = () => {
        const query = search.value.toLowerCase();
        for (const group of groups) {
            const matches = query ? group.rows.filter(row => row.name.includes(query)) : group.rows;
            group.element.hidden = matches.length === 0;
            if (!matches.length || (matches.length === group.shown.length && matches.every((row, i) => row === group.shown[i]))) {
                continue;
            }
            group.element.replaceChildren(...matches.map(row => row.element));
            group.element.style.setProperty("--global-attr-visible-rows", String(matches.length));
            group.shown = matches;
        }
    };
    const render = () => {
        groups.length = 0;
        const fields = catalog.fields.filter(field => !field.archived);
        const counts = new Map<string, number>();
        for (const entry of [...fields, ...catalog.types]) {
            counts.set(entry.name, (counts.get(entry.name) || 0) + 1);
        }
        const fragment = document.createDocumentFragment();
        const append = (entry: AttributeField | AttributeType, kind: "field" | "type") => {
            const row = document.createElement("div");
            row.className = "global-attr-list__row";
            const sameName = counts.get(entry.name) > 1;
            const label = sameName ? entry.name + " · " + ("type" in entry ? getColNameByType(entry.type) : lang.type) + " · " + entry.id.slice(-7) : entry.name;
            const choose = makeButton(label, () => {
                dialog.destroy();
                if ("type" in entry) {
                    onField(entry);
                } else {
                    onType?.(entry);
                }
            });
            choose.className = "b3-button b3-button--text";
            choose.title = "type" in entry ? getColNameByType(entry.type) : lang.type;
            row.append(choose, makeButton(lang.edit, () => edit(kind, entry.id)));
            // Keep offscreen layout and filter updates bounded while preserving native scrolling and keyboard navigation.
            let group = groups.at(-1);
            if (!group || group.rows.length === 32) {
                group = {element: document.createElement("div"), rows: [], shown: []};
                group.element.className = "global-attr-list__group";
                groups.push(group);
                fragment.append(group.element);
            }
            group.rows.push({name: entry.name.toLowerCase(), element: row});
        };
        fields.forEach(field => append(field, "field"));
        if (onType) {
            catalog.types.forEach(type => append(type, "type"));
        }
        filter();
        list.replaceChildren(fragment);
    };
    const edit = (kind: "field" | "type", id = "") => editDefinition(blockID, catalog, kind, id, (updated, savedID) => {
        catalog = updated;
        onChange?.();
        if (!id) {
            dialog.destroy();
            if (kind === "field") {
                onField(catalog.fields.find(field => field.id === savedID));
            } else {
                onType?.(catalog.types.find(type => type.id === savedID));
            }
        } else {
            render();
        }
    }, box);
    actions.append(makeButton(lang.globalNewField, () => edit("field")));
    if (onType) {
        actions.append(makeButton(lang.globalNewType, () => edit("type")));
    }
    search.addEventListener("input", filter);
    render();
    dialog.focusWhenReady(() => search);
};
