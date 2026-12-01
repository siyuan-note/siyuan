import {isEncryptedBox} from "../util/pathName";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {getCatalog, attributeName, AttributeField} from "./catalog";
import {labeledControl, makeButton, selectControl, textControl} from "./library";
import {setGlobalBlockAttrs, valueEditor} from "./panel";
import {fetchSyncPost} from "../util/fetch";
import {isMobile} from "../util/functions";

const prefix = "global-attributes ";

interface AttributeFilter {
    field: string;
    operator: string;
    value: string;
    end: string;
}

export const searchGlobalAttributes = async (config: Config.IUILayoutTabSearchConfig, host: Element, apply: () => void) => {
    const lang = window.siyuan.languages;
    const paths = config.idPath || [];
    const box = paths[0]?.split("/")[0];
    const catalog = await getCatalog("", paths.every(path => path.split("/")[0] === box) ? box : undefined);
    const dialog = new AdaptiveDialog({title: lang.globalAttributes, width: "540px",
        content: '<div class="b3-dialog__content global-attr-form"></div><div class="b3-dialog__action global-attr-actions"></div>'});
    const form = dialog.element.querySelector<HTMLElement>(".b3-dialog__content");
    const actions = dialog.element.querySelector<HTMLElement>(".b3-dialog__action");
    let previous: {type?: string, subtypes?: boolean, filters?: AttributeFilter[]} = {};
    if (config.k?.startsWith(prefix)) {
        try { previous = JSON.parse(config.k.slice(prefix.length)); } catch { previous = {}; }
    }
    const type = labeledControl(form, lang.type, selectControl([{id: "", name: ""}, ...catalog.types], [previous.type]));
    const subtypes = labeledControl(form, lang.globalIncludeSubtypes, textControl("", "checkbox"));
    subtypes.className = "b3-switch";
    subtypes.checked = previous.subtypes !== false;
    const fields = catalog.fields.filter(f => f.type !== "template" && f.type !== "rollup");
    const readers = new Map<HTMLElement, () => AttributeFilter>();
    const addFilter = (initial?: AttributeFilter) => {
        const row = document.createElement("div");
        row.className = "global-attr-filter";
        form.append(row);
        const select = labeledControl(row, lang.fields, selectControl(fields, [initial?.field]));
        const operator = selectControl([
            {id: "eq", name: lang.filterOperatorIs}, {id: "contains", name: lang.filterOperatorContains},
            {id: "gte", name: "≥"}, {id: "lte", name: "≤"}, {id: "between", name: lang.filterOperatorIsBetween},
            {id: "empty", name: lang.filterOperatorIsEmpty}, {id: "present", name: lang.filterOperatorIsNotEmpty},
        ], [initial?.operator]);
        const values = document.createElement("div");
        values.className = "global-attr-stack";
        row.append(operator, values, makeButton(lang.remove, () => { readers.delete(row); row.remove(); }));
        const draw = () => {
            const field = fields.find(f => f.id === select.value);
            if (!field) return;
            const kind = field.type;
            const date = ["date", "updated", "created"].includes(kind);
            const range = kind === "number" || date;
            for (const option of Array.from(operator.options)) {
                option.disabled = ["gte", "lte", "between"].includes(option.value) && !range;
            }
            if (operator.selectedOptions[0]?.disabled) operator.value = "eq";
            values.replaceChildren();
            const input = () => {
                if (kind === "mSelect" || kind === "select") return selectControl(field.options || []);
                if (kind === "checkbox") return selectControl([{id: "true", name: lang.checked}, {id: "false", name: lang.unchecked}]);
                return textControl("", date ? "datetime-local" : range ? "number" : "text");
            };
            const first = input();
            const last = input();
            if (!["empty", "present"].includes(operator.value)) values.append(first);
            if (operator.value === "between") values.append(last);
            const val = (control: HTMLInputElement | HTMLSelectElement) => date && control.value ?
                String(new Date(control.value).valueOf()) : control.value;
            const restore = (control: HTMLInputElement | HTMLSelectElement, v: string) => {
                if (!v) return;
                if (date) {
                    const d = new Date(Number(v));
                    if (Number.isFinite(d.valueOf())) control.value = new Date(d.valueOf() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                } else control.value = v;
            };
            restore(first, initial?.value);
            restore(last, initial?.end);
            readers.set(row, () => ({field: field.id, operator: operator.value, value: val(first), end: val(last)}));
        };
        operator.onchange = draw;
        select.onchange = draw;
        draw();
    };
    previous.filters?.forEach(addFilter);
    if (fields.length) actions.append(makeButton(lang.addFilter, () => addFilter()));
    actions.append(makeButton(lang.search, () => {
        if (!readers.size && !type.value) return;
        const query = prefix + JSON.stringify({type: type.value, subtypes: subtypes.checked, filters: [...readers.values()].map(read => read())});
        const input = (isMobile() ? document : host).querySelector<HTMLInputElement>(isMobile() ? "#toolbarSearch" : "#searchInput");
        if (input) input.value = query;
        config.k = config.query = query;
        config.method = 2;
        config.page = 1;
        dialog.destroy();
        apply();
    }));
};

export const bulkGlobalAttributes = async (host: Element) => {
    const allResults = Array.from(host.querySelectorAll<HTMLElement>('#searchList [data-type="search-item"][data-node-id]'));
    if (!allResults.length) return;
    const storage = (box: string) => isEncryptedBox(box) ? box : "";
    const results = allResults.filter(row => storage(row.dataset.box) === storage(allResults[0].dataset.box));
    const lang = window.siyuan.languages;
    const catalog = await getCatalog(results[0].dataset.nodeId, results[0].dataset.box);
    const fields = catalog.fields.filter(field => !["created", "updated", "template", "rollup"].includes(field.type));
    if (!fields.length) return;
    const dialog = new AdaptiveDialog({title: lang.globalBulkEdit, width: "540px",
        content: '<div class="b3-dialog__content global-attr-form"></div><div class="b3-dialog__action global-attr-actions"></div>'});
    const form = dialog.element.querySelector<HTMLElement>(".b3-dialog__content");
    const actions = dialog.element.querySelector<HTMLElement>(".b3-dialog__action");
    const targets = selectControl(results.map(row => ({id: row.dataset.nodeId, name: row.textContent.trim() || row.dataset.nodeId})),
        results.map(row => row.dataset.nodeId), true);
    labeledControl(form, lang.contentBlock, targets);
    const select = labeledControl(form, lang.fields, selectControl(fields));
    const mode = labeledControl(form, lang.edit, selectControl([{id: "set", name: lang.replace}, {id: "append", name: lang.addAttr},
        {id: "remove", name: lang.remove}]));
    const holder = document.createElement("div");
    holder.className = "global-attr-stack";
    form.append(holder);
    let read: () => string;
    let field: AttributeField;
    const draw = () => {
        field = fields.find(f => f.id === select.value);
        mode.disabled = field.type !== "mSelect";
        if (mode.disabled) mode.value = "set";
        holder.replaceChildren();
        read = valueEditor(holder, field, "");
    };
    draw();
    select.onchange = draw;
    actions.append(makeButton(lang.cancel, () => dialog.destroy()), makeButton(lang.save, () => {
        void dialog.runPending(async () => {
            const ids = Array.from(targets.selectedOptions, opt => opt.value);
            if (!ids.length) return false;
            const raw = read();
            const attributes: Record<string, Record<string, string>> = {};
            const byBox = new Map<string, string[]>();
            for (const row of results) {
                if (!ids.includes(row.dataset.nodeId)) continue;
                const box = row.dataset.box;
                if (!byBox.has(box)) byBox.set(box, []);
                byBox.get(box).push(row.dataset.nodeId);
            }
            for (const [box, blockIDs] of byBox) {
                const fetched = await fetchSyncPost("/api/attr/batchGetBlockAttrs", {ids: blockIDs, box});
                if (fetched.code !== 0) return false;
                Object.assign(attributes, fetched.data);
            }
            const name = attributeName(field);
            const changes = ids.map(id => {
                const old = attributes[id]?.[name] || "";
                let value = raw;
                if (field.type === "mSelect" && mode.value !== "set") {
                    const selected: string[] = JSON.parse(raw || "[]");
                    const before: string[] = JSON.parse(old || "[]");
                    const next = mode.value === "append" ? [...new Set([...before, ...selected])] : before.filter(opt => !selected.includes(opt));
                    value = next.length ? JSON.stringify(next) : "";
                }
                return {id, box: results.find(row => row.dataset.nodeId === id)?.dataset.box, before: {[name]: old}, after: {[name]: value}};
            });
            await setGlobalBlockAttrs(undefined, changes, field.id);
            dialog.destroy();
            return true;
        });
    }));
};
