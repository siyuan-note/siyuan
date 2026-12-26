import {isAVDateType} from "../capabilities";
import {transaction} from "../../../wysiwyg/transaction";
import {escapeAttr, escapeHtml} from "../../../../util/escape";
import {getColNameByType} from "../col";
import {Menu} from "../../../../plugin/Menu";
import {openViewSettingMenu} from "../viewSettingMenu";

export const isTimelineDateColumn = (column: IAVColumn) => isAVDateType(column?.type);

const getTimelineSettingItems = (view: IAVTable): Array<{
    key: keyof IAVTimelineSettings;
    label: string;
    choices: Array<{value: string; label: string}>;
}> => {
    const fields = (columns: IAVColumn[]) => [{value: "", label: window.siyuan.languages.calcOperatorNone},
        ...columns.map(column => ({value: column.id, label: column.name}))];
    return [{
        key: "dateKeyID", label: window.siyuan.languages.timelineDateField,
        choices: fields(view.columns.filter(isTimelineDateColumn)),
    }, {
        key: "endDateKeyID", label: window.siyuan.languages.calendarEndDateField,
        choices: [{value: "", label: window.siyuan.languages.calendarSameDateFieldEnd},
            ...view.columns.filter(column => column.id !== view.timeline.dateKeyID && isTimelineDateColumn(column))
                .map(column => ({value: column.id, label: column.name}))],
    }];
};

export const getTimelineSettingsHTML = (view: IAVTable, asMenu = false) => getTimelineSettingItems(view).map(item => {
    const value = (view.timeline[item.key] ?? "").toString();
    if (asMenu) {
        const selected = item.choices.find(choice => choice.value === value);
        return `<button class="b3-menu__item" data-timeline-setting="${item.key}">
    <span class="fn__flex-center">${item.label}</span><span class="fn__flex-1"></span>
    <span class="b3-menu__accelerator">${escapeHtml(selected?.label || window.siyuan.languages.calcOperatorNone)}</span>
    <svg class="b3-menu__icon b3-menu__icon--small"><use xlink:href="#iconRight"></use></svg>
</button>`;
    }
    return `<label class="av__timeline-setting"><span>${item.label}</span>
    <select class="b3-select" data-timeline-setting="${item.key}" aria-label="${item.label}">
        ${item.choices.map(choice => `<option value="${escapeAttr(choice.value)}"${choice.value === value ? " selected" : ""}>${escapeHtml(item.key === "dateKeyID" && choice.value === "" ? window.siyuan.languages.calendarSelectDateField : choice.label)}</option>`).join("")}
    </select>
</label>`;
}).join("");

export const bindTimelineSettings = (options: {
    protyle: IProtyle;
    blockElement: Element;
    data: IAV;
    menuElement: Element;
    onChange?: () => void;
}) => {
    if (options.protyle.disabled || window.siyuan.isPublish || options.protyle.options.history?.created || options.protyle.options.history?.snapshot) {
        options.menuElement.querySelectorAll<HTMLSelectElement | HTMLButtonElement>("[data-timeline-setting]").forEach(select => {
            select.disabled = true;
        });
        return;
    }
    options.menuElement.querySelectorAll<HTMLSelectElement | HTMLButtonElement>("[data-timeline-setting]").forEach(select => {
        const item = getTimelineSettingItems(options.data.view as IAVTable).find(item => item.key === select.dataset.timelineSetting);
        const update = (value: string) => {
            const view = options.data.view as IAVTable;
            const previous = {...view.timeline};
            const setting = item.key;
            if ((previous[setting] ?? "").toString() === value) {
                return;
            }
            const next = {...previous, [setting]: value};
            if (setting === "dateKeyID" && next.dateKeyID === next.endDateKeyID) {
                delete next.endDateKeyID;
            }
            const operation = {
                action: "setAttrViewTimeline" as const,
                avID: options.data.id,
                blockID: options.blockElement.getAttribute("data-node-id"),
                viewID: options.data.viewID,
            };
            transaction(options.protyle, [{...operation, data: next}], [{...operation, data: previous}]);
            view.timeline = next;
            options.onChange?.();
        };
        if (select.tagName === "BUTTON") {
            select.addEventListener("click", (event) => {
                const menu = new Menu();
                const view = options.data.view as IAVTable;
                const current = getTimelineSettingItems(view).find(current => current.key === item.key);
                current.choices.forEach(choice => menu.addItem({
                    iconHTML: "", label: escapeHtml(choice.label),
                    checked: (view.timeline[item.key] ?? "").toString() === choice.value,
                    click: () => update(choice.value),
                }));
                openViewSettingMenu(menu, select);
                event.preventDefault();
                event.stopPropagation();
            });
        } else {
            select.addEventListener("change", () => update(select.value));
        }
    });
};

export const addTimelineDateField = (protyle: IProtyle, blockElement: HTMLElement, data: IAV, type: "date" | "created" | "updated") => {
    if (protyle.disabled || window.siyuan.isPublish || protyle.options.history?.created || protyle.options.history?.snapshot) {
        return;
    }
    const id = Lute.NewNodeID();
    const context = {avID: data.id, blockID: blockElement.dataset.nodeId, viewID: data.viewID};
    const settings = (data.view as IAVTable).timeline;
    transaction(protyle, [{
        ...context, action: "addAttrViewCol", id, type, name: getColNameByType(type),
    }, {
        ...context, action: "setAttrViewTimeline", data: {...settings, dateKeyID: id},
    }, {
        ...context, action: "setAttrViewColHidden", id, viewIDs: [data.viewID], data: true,
    }], [{
        ...context, action: "setAttrViewTimeline", data: settings,
    }, {
        ...context, action: "removeAttrViewCol", id,
    }]);
};
