import dayjs from "dayjs";
import {Constants} from "../constants";
import {getCatalog, attributeName, pinnedAttribute, inheritedFields, AttributeField} from "./catalog";
import {makeButton, openAttributeLibrary, labeledControl, selectControl, textControl} from "./library";
import {fetchSyncPost} from "../util/fetch";
import {transaction} from "../protyle/wysiwyg/transaction";
import {getCellValueText} from "../protyle/render/av/cell";
import {getAVRichTextBlockDOM, getAVRichTextLute, serializeAVRichTextBlockDOM} from "../protyle/render/av/richText";
import {createAVRichTextValue} from "../protyle/render/av/richTextValue";
import {showMessage} from "../dialog/message";
import {escapeHtmlTextAndAttr} from "../util/escape";

const editableMarkdown = (source: string) => {
    const markdown = getAVRichTextLute().BlockDOM2StdMd(getAVRichTextBlockDOM(source)).trimEnd();
    // 普通 Markdown 能完整还原原有标记时才用于编辑，保留行内备注、样式等扩展语法。
    if (markdown === source || serializeAVRichTextBlockDOM(getAVRichTextBlockDOM(markdown)).markdown === source) {
        return markdown;
    }
    return source;
};

export const valueEditor = (parent: HTMLElement, field: AttributeField, raw: string): (() => string) => {
    const lang = window.siyuan.languages;
    const data = raw && !field.attribute ? JSON.parse(raw) : undefined;
    const label = (text: string, input: HTMLInputElement) => labeledControl(parent, text, input);
    if (field.type === "text" && !field.attribute) {
        const rich = label("Markdown", textControl("", "checkbox"));
        rich.className = "b3-switch";
        rich.checked = Boolean(data?.rich);
        const input = document.createElement("textarea");
        input.className = "b3-text-field fn__block";
        const initialValue = data?.rich?.content ? editableMarkdown(data.rich.content) : data?.content ?? "";
        input.value = initialValue;
        parent.append(input);
        return () => {
            if (rich.checked === Boolean(data?.rich) && input.value === initialValue) return raw;
            if (!input.value) return "";
            if (!rich.checked) return JSON.stringify({content: input.value});
            const {markdown, plainText} = serializeAVRichTextBlockDOM(getAVRichTextBlockDOM(input.value));
            return JSON.stringify(createAVRichTextValue(markdown, plainText).text);
        };
    }
    if (field.type === "select" || field.type === "mSelect") {
        const multiple = field.type === "mSelect";
        const options = field.options || [];
        const select = selectControl(multiple ? options : [{id: "", name: lang.empty}, ...options], data || [], multiple);
        parent.append(select);
        return () => {
            const ids = Array.from(select.selectedOptions, option => option.value).filter(Boolean);
            return ids.length ? JSON.stringify(ids) : "";
        };
    }
    if (field.type === "checkbox") {
        const checkbox = textControl("", "checkbox");
        checkbox.className = "b3-switch";
        checkbox.checked = data?.checked || false;
        parent.append(checkbox);
        return () => JSON.stringify({checked: checkbox.checked});
    }
    if (field.type === "location") {
        const name = label(lang.locationName, textControl(data?.name));
        const lat = label(lang.latitude, textControl(data?.latitude?.toString(), "number"));
        const lon = label(lang.longitude, textControl(data?.longitude?.toString(), "number"));
        lat.step = lon.step = "any";
        lat.min = "-90";
        lat.max = "90";
        lon.min = "-180";
        lon.max = "180";
        return () => {
            if (Boolean(lat.value) !== Boolean(lon.value) || !lat.reportValidity() || !lon.reportValidity()) {
                throw new Error(lang.location);
            }
            if (!lat.value && !name.value.trim()) return "";
            return JSON.stringify({name: name.value.trim(), latitude: lat.value ? lat.valueAsNumber : null,
                longitude: lon.value ? lon.valueAsNumber : null});
        };
    }
    if (field.type === "date") {
        const time = label(lang.includeTime, textControl("", "checkbox"));
        time.className = "b3-switch";
        time.checked = data ? !data.isNotTime : false;
        const format = (stamp: number, set: boolean, timed: boolean) => set ?
            dayjs(stamp).format(timed ? "YYYY-MM-DDTHH:mm:ss.SSS" : "YYYY-MM-DD") : "";
        const start = label(lang.date, textControl(""));
        const end = label(lang.endDate, textControl(""));
        const display = (input: HTMLInputElement, stamp: number, set: boolean) => {
            input.type = time.checked ? "datetime-local" : "date";
            input.step = time.checked ? "0.001" : "1";
            input.value = format(stamp, set, time.checked);
            return input.value;
        };
        const initialStart = display(start, data?.content, data?.isNotEmpty);
        const initialEnd = display(end, data?.content2, data?.isNotEmpty2);
        time.onchange = () => {
            for (const input of [start, end]) {
                display(input, dayjs(input.value).valueOf(), Boolean(input.value));
            }
        };
        return () => {
            if (!start.value) return "";
            const sameMode = Boolean(data) && time.checked === !data.isNotTime;
            if (sameMode && start.value === initialStart && end.value === initialEnd) return raw;
            return JSON.stringify({...data,
                content: sameMode && start.value === initialStart ? data.content : dayjs(start.value).valueOf(), isNotEmpty: true,
                content2: sameMode && end.value === initialEnd ? data.content2 : end.value ? dayjs(end.value).valueOf() : 0,
                isNotEmpty2: Boolean(end.value), hasEndDate: sameMode && end.value === initialEnd ? data.hasEndDate : Boolean(end.value),
                isNotTime: !time.checked});
        };
    }
    if (field.type === "relation" || field.type === "mAsset") {
        const input = document.createElement("textarea");
        input.className = "b3-text-field fn__block";
        input.value = field.type === "relation" ? (data?.blockIDs || []).join("\n") :
            (data || []).map((asset: {content: string}) => asset.content).join("\n");
        input.placeholder = field.type === "relation" ? lang.globalRelatedItemIDs : lang.globalAssetPaths;
        parent.append(input);
        return () => {
            const lines = [...new Set(input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
            if (!lines.length) return "";
            if (field.type === "relation") {
                if (lines.some(id => !/^\d{14}-[a-z0-9]{7}$/.test(id))) throw new Error(lang.globalRelatedItemIDs);
                return JSON.stringify({blockIDs: lines});
            }
            return JSON.stringify(lines.map(path => (data || []).find((asset: {content: string}) => asset.content === path) ||
                {type: /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(path) ? "image" : "file", name: path.split("/").pop(), content: path}));
        };
    }
    const number = field.type === "number";
    const control = textControl(field.attribute ? raw : data?.content?.toString(), number ? "number" :
        field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text");
    if (number) control.step = "any";
    parent.append(control);
    return () => {
        if (!control.reportValidity()) throw new Error(field.name);
        if (!control.value || field.attribute) return control.value;
        if (number) return JSON.stringify({content: control.valueAsNumber, isNotEmpty: true});
        if (control.value === data?.content) return raw;
        return JSON.stringify({content: control.value});
    };
};

export const setGlobalBlockAttrs = async (protyle: IProtyle, changes: {id: string, box?: string, before: Record<string, string>, after: Record<string, string>}[], fieldID?: string) => {
    if (!changes.length) return;
    const ops = (key: "before" | "after"): IOperation[] => changes.map(change => ({
        action: "setAttrs", id: change.id, globalID: fieldID, data: JSON.stringify(change[key]),
        context: {globalAttributeBox: change.box || protyle?.notebookId, expectedGlobalAttrs: JSON.stringify(change[key === "before" ? "after" : "before"])},
    }));
    if (!protyle) {
        const result = await fetchSyncPost("/api/transactions", {reqId: Date.now(), app: Constants.SIYUAN_APPID,
            session: Constants.SIYUAN_APPID, transactions: [{doOperations: ops("after"), undoOperations: ops("before")}]});
        if (result.code !== 0) throw new Error(result.msg);
        return;
    }
    await transaction(protyle, ops("after"), ops("before"), {awaitResponse: true});
};

const panelRequests = new WeakMap<HTMLElement, symbol>();

export const renderGlobalPanel = async (element: HTMLElement, blockID: string, protyle: IProtyle, readonly: boolean, box?: string) => {
    const lang = window.siyuan.languages;
    const request = Symbol();
    panelRequests.set(element, request);
    try {
        const [catalog, result] = await Promise.all([getCatalog(blockID, box), fetchSyncPost("/api/attr/getBlockAttrs", {id: blockID, box})]);
        if (result.code !== 0 || !element.isConnected) return;
        const attrs = result.data;
        const dbResult = attrs["custom-avs"] ? await fetchSyncPost("/api/av/getAttributeViewKeys", {id: blockID, box}) : undefined;
        const databases = dbResult?.code === 0 && Array.isArray(dbResult.data) ? dbResult.data : [];
        if (!element.isConnected || panelRequests.get(element) !== request) return;
        const chosen = (attrs[Constants.CUSTOM_SY_GLOBAL_TYPES] || "").split(",").filter(id => catalog.types.some(type => type.id === id));
        const inherited = inheritedFields(catalog, chosen);
        const reload = () => renderGlobalPanel(element, blockID, protyle, readonly, box);
        const change = async (updated: Record<string, string>, fieldID?: string, saved?: () => void) => {
            const before = Object.fromEntries(Object.keys(updated).map(name => [name, attrs[name] || ""]));
            try {
                await setGlobalBlockAttrs(protyle, [{id: blockID, box, before, after: updated}], fieldID);
                Object.assign(attrs, updated);
                saved?.();
                await reload();
            } catch (error) {
                showMessage(escapeHtmlTextAndAttr(String(error)));
            }
        };
        const scope = JSON.stringify([blockID, box, readonly]);
        const drafts = new Map<string, HTMLElement>();
        if (element.dataset.scope === scope) {
            element.querySelectorAll<HTMLElement>("[data-draft]").forEach(row => drafts.set(row.dataset.field, row));
        }
        element.dataset.scope = scope;
        const children: HTMLElement[] = [];
        const types = document.createElement("div");
        types.className = "global-attr-panel__types";
        chosen.forEach(id => {
            const type = catalog.types.find(t => t.id === id);
            if (!type) return;
            const button = makeButton(type.name, () => void change({[Constants.CUSTOM_SY_GLOBAL_TYPES]: chosen.filter(item => item !== id).join(",")}));
            button.disabled = readonly;
            button.title = lang.remove;
            types.append(button);
        });
        if (types.childElementCount) children.push(types);
        for (const field of catalog.fields) {
            const name = attributeName(field);
            const sources = databases.filter(db => db.keyValues?.some(kv => kv.key?.globalID === field.id));
            if (!attrs[pinnedAttribute(field.id)] && !attrs[name] && !inherited.has(field.id) && !sources.length) continue;
            if (drafts.has(field.id)) {
                children.push(drafts.get(field.id));
                continue;
            }
            const row = document.createElement("div");
            row.dataset.field = field.id;
            row.className = "global-attr-panel__row";
            const heading = document.createElement("div");
            heading.className = "global-attr-panel__heading";
            const title = document.createElement("strong");
            title.textContent = field.name;
            heading.append(title);
            const origins = document.createElement("div");
            origins.className = "global-attr-panel__sources";
            const sourceNames = (inherited.get(field.id) || []).map(id => catalog.types.find(type => type.id === id)?.name).filter(Boolean);
            for (const sourceName of sourceNames) {
                const origin = document.createElement("span");
                origin.textContent = sourceName;
                origins.append(origin);
            }
            for (const source of sources) {
                if (!source.blockIDs?.[0]) continue;
                const link = document.createElement("a");
                link.href = "siyuan://blocks/" + encodeURIComponent(source.blockIDs[0]);
                link.textContent = source.avName || lang.database;
                origins.append(link);
            }
            if (origins.childElementCount) heading.append(origins);
            const controls = document.createElement("fieldset");
            controls.className = "global-attr-stack";
            controls.setAttribute("aria-label", field.name);
            controls.disabled = readonly;
            const actions = document.createElement("div");
            actions.className = "global-attr-actions";
            row.append(heading, controls);
            if (field.type === "created" || field.type === "updated") {
                const stamp = field.type === "created" ? blockID.slice(0, 14) : attrs.updated;
                controls.textContent = stamp ? dayjs(stamp).format("YYYY-MM-DD HH:mm:ss") : "";
            } else if (field.type === "template" || field.type === "rollup") {
                const kv = sources[0]?.keyValues?.find(kv => kv.key?.globalID === field.id);
                controls.textContent = kv?.values?.[0] ? getCellValueText(kv.values[0] as IAVCellValue) : lang.globalRequiresDatabase;
            } else {
                try {
                    const read = valueEditor(controls, field, attrs[name] || "");
                    let version = 0;
                    const markDirty = () => { row.dataset.draft = String(++version); };
                    controls.addEventListener("input", markDirty);
                    controls.addEventListener("change", markDirty);
                    if (!readonly) actions.append(makeButton(lang.save, async () => {
                        try {
                            const submitted = version;
                            await change({[name]: read()}, field.id, () => {
                                if (submitted === version) delete row.dataset.draft;
                            });
                        } catch (error) {
                            showMessage(escapeHtmlTextAndAttr(String(error)));
                        }
                    }));
                } catch (error) {
                    controls.textContent = String(error);
                }
            }
            if (!readonly && attrs[pinnedAttribute(field.id)]) {
                actions.prepend(makeButton(lang.remove, () => void change({[pinnedAttribute(field.id)]: ""})));
            }
            if (actions.childElementCount) controls.append(actions);
            children.push(row);
        }
        if (!readonly) {
            children.push(makeButton(lang.addAttr, () => void openAttributeLibrary(blockID,
                field => void change({[pinnedAttribute(field.id)]: "1"}),
                type => void change({[Constants.CUSTOM_SY_GLOBAL_TYPES]: [...new Set([...chosen, type.id])].join(",")}), reload, box)));
        }
        const kept = new Set<Element>(children);
        Array.from(element.children).forEach(child => { if (!kept.has(child)) child.remove(); });
        children.forEach((child, i) => {
            if (element.children[i] !== child) element.insertBefore(child, element.children[i] || null);
        });
    } catch (error) {
        if (panelRequests.get(element) === request) showMessage(escapeHtmlTextAndAttr(String(error)));
    }
};
