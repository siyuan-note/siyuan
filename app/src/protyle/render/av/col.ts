import {getAVCellShowIcon} from "./entryIcon";
import {AdaptiveDialog} from "../../../dialog/adaptiveDialog";
import {prepareAVColumnWindow} from "./columnWindow";
import {insertAVTableColumn} from "./columnPresentation";
import {getTablePinIndex} from "./groupTableVirtual";
import {bindTemplateHTTPPermission, templateHTTPPermissionHTML} from "../../../template/httpPermission";
import {hasAVCapability, isAVReadonlyType, isAVSelectType, isAVTimestampType} from "./capabilities";
import {isAVCardView, isTableLikeView} from "./viewType";
import {isAVRenderData} from "./renderData";
import {Menu} from "../../../plugin/Menu";
import {MenuItem} from "../../../menus/Menu";
import {transaction} from "../../wysiwyg/transaction";
import {fetchPost, fetchSyncPost} from "../../../util/fetch";
import {getDefaultOperatorByType, getEditableFilters, hasFilterForColumn} from "./filter";
import {genCellValue, getCellValueText, renderCell} from "./cell";
import {openMenuPanel} from "./openMenuPanel";
import {getPropertiesHTML} from "./panels/properties";
import {getLabelByNumberFormat} from "./number";
import {getDefaultDateFormat, getLabelByDateFormat} from "./dateFormat";
import {bindFieldMenus} from "./fieldMenu";
import {bindRelatedViewConfig, getRelatedViewConfigHTML} from "./relatedViewConfig";
import {removeAttrViewColAnimation, updateAttrViewCellAnimation, updateAttrViewColAnimation} from "./action";
import {openEmojiPanel, unicode2Emoji} from "../../../emoji";
import {focusBlock} from "../../util/selection";
import {toggleUpdateRelationBtn} from "./relation";
import {bindRollupData, getRollupHTML} from "./rollup";
import {Constants} from "../../../constants";
import dayjs from "dayjs";
import {setPosition} from "../../../util/setPosition";
import {duplicateNameAddOne, isMobile} from "../../../util/functions";
import {escapeAriaLabel, escapeAttr, escapeHtml, escapeHtmlTextAndAttr} from "../../../util/escape";
import {getFieldsByData} from "./view";
import {hasClosestByClassName} from "../../util/hasClosest";
import {openFieldVisibility} from "./fieldVisibility";
import {createEmptyAVValue, genAVAttributeRowHTML} from "./attributeValue";
import {getAVColumnIconWidth, getAVColumnTextMeasurer, getAVDistributedColumnWidth, getAVTableFitWidths} from "./columnWidth";
import {getAVData} from "./virtualScroll";
import {getAVColorStyle, getNextAVOptionColor} from "./color";
/// #if MOBILE
import {activeBlur} from "../../../mobile/util/keyboardToolbar";
/// #endif

export const getColId = (element: Element, viewType: TAVView) => {
    if (isTableLikeView(viewType) || hasClosestByClassName(element, "custom-attr")) {
        return element.getAttribute("data-col-id");
    } else if (["gallery", "kanban"].includes(viewType)) {
        return element.getAttribute("data-field-id");
    }
};

export const duplicateCol = (options: {
    protyle: IProtyle,
    colId: string,
    viewID: string,
    blockElement: Element,
    data: IAV,
}) => {
    let newColData: IAVColumn;
    const fields = getFieldsByData(options.data);
    fields.find((item: IAVColumn, index) => {
        if (item.id === options.colId) {
            newColData = JSON.parse(JSON.stringify(item));
            fields.splice(index + 1, 0, newColData);
            return true;
        }
    });
    newColData.name = duplicateNameAddOne(newColData.name);
    delete newColData.globalID;
    newColData.id = Lute.NewNodeID();
    const newUpdated = dayjs().format("YYYYMMDDHHmmss");
    const blockId = options.blockElement.getAttribute("data-node-id");
    transaction(options.protyle, [{
        action: "duplicateAttrViewKey",
        keyID: options.colId,
        nextID: newColData.id,
        avID: options.data.id,
    }, {
        action: "doUpdateUpdated",
        id: blockId,
        data: newUpdated,
    }], [{
        action: "removeAttrViewCol",
        id: newColData.id,
        avID: options.data.id,
    }, {
        action: "doUpdateUpdated",
        id: blockId,
        data: options.blockElement.getAttribute("updated")
    }]);
    addAttrViewColAnimation({
        blockElement: options.blockElement,
        protyle: options.protyle,
        type: newColData.type,
        name: newColData.name,
        icon: newColData.icon,
        previousID: options.colId,
        data: options.data,
        id: newColData.id,
    });
    options.blockElement.setAttribute("updated", newUpdated);
};

const getColOptionHTML = (item: IAVColumn["options"][number]) => {
    const ariaLabel = item.desc ? `${escapeAriaLabel(item.name)}<div class='ft__on-surface'>${escapeAriaLabel(item.desc)}</div>` : "";
    return `<button class="b3-menu__item" data-option-row="true" data-name="${escapeAttr(item.name)}" data-desc="${escapeAttr(item.desc || "")}" data-color="${escapeAttr(item.color)}">
    <span draggable="true" class="b3-menu__icon b3-menu__icon--custom fn__grab"><svg><use xlink:href="#iconDrag"></use></svg></span>
    <div class="fn__flex-1 ariaLabel" data-position="parentW" aria-label="${ariaLabel}">
        <span class="b3-chip" style="${getAVColorStyle(item)}">
            <span class="fn__ellipsis">${escapeHtml(item.name)}</span>
        </span>
    </div>
    <svg class="b3-menu__action" data-type="setColOption"><use xlink:href="#iconEdit"></use></svg>
</button>`;
};

export const getEditHTML = (options: {
    protyle: IProtyle,
    colId: string,
    data: IAV,
    isCustomAttr: boolean
}) => {
    let colData: IAVColumn;
    getFieldsByData(options.data).find((item) => {
        if (item.id === options.colId) {
            colData = item;
            return true;
        }
    });
    const protectedSubItem = options.data.subItems?.enabled &&
        [options.data.subItems.parentKeyID, options.data.subItems.childrenKeyID].includes(options.colId);
    let html = `<button class="b3-menu__item" data-type="nobg" data-col-id="${escapeHtmlTextAndAttr(options.colId)}">
    <span class="block__icon block__icon--menu-back${options.isCustomAttr ? " fn__none" : ""}" data-type="go-properties">
        <svg><use xlink:href="#iconLeft"></use></svg>
    </span>
    <span class="b3-menu__label ft__center">${window.siyuan.languages.edit}</span>
</button>
<button class="b3-menu__separator" data-id="separator_1"></button>
<button class="b3-menu__item av__panel-name" data-type="nobg">
    <div class="fn__block">
        <div class="fn__flex">
            <span class="b3-menu__avemoji" data-col-type="${escapeHtmlTextAndAttr(colData.type)}" data-icon="${escapeAttr(colData.icon)}" data-type="update-icon">${colData.icon ? unicode2Emoji(colData.icon) : `<svg style="width: 14px;height: 14px"><use xlink:href="#${getColIconByType(colData.type)}"></use></svg>`}</span>
            <div class="b3-form__icona fn__block">
                <input data-type="name" class="b3-text-field b3-form__icona-input" type="text">
                <svg data-position="north" class="b3-form__icona-icon ariaLabel" aria-label="${colData.desc ? escapeAriaLabel(colData.desc) : window.siyuan.languages.addDesc}"><use xlink:href="#iconInfo"></use></svg>
            </div>
        </div>
        <div class="fn__none">
            <div class="fn__hr"></div>
            <textarea placeholder="${window.siyuan.languages.addDesc}" rows="1" data-type="desc" class="b3-text-field fn__block" type="text" data-value="${escapeAttr(colData.desc)}">${escapeHtml(colData.desc)}</textarea>
        </div>
        <div class="fn__hr--small"></div>
    </div>
</button>
<button class="b3-menu__item" data-type="goUpdateColType" ${colData.type === "block" || colData.globalID || protectedSubItem ? "disabled" : ""}>
    <span class="b3-menu__label">${window.siyuan.languages.type}</span>
    <span class="fn__space"></span>
    <svg class="b3-menu__icon"><use xlink:href="#${getColIconByType(colData.type)}"></use></svg>
    <span class="b3-menu__accelerator" style="margin-left: 0">${getColNameByType(colData.type)}</span>
    <svg class="b3-menu__icon b3-menu__icon--small"><use xlink:href="#iconRight"></use></svg>
</button>`;
    if (colData.globalID) {
        html += `<button class="b3-menu__item" data-type="editGlobalAttribute"><svg class="b3-menu__icon"><use xlink:href="#iconEdit"></use></svg>
<span class="b3-menu__label">${window.siyuan.languages.globalAttributes}</span></button>`;
    }
    if (isAVSelectType(colData.type) && !colData.globalID) {
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="nobg">
    <svg class="b3-menu__icon"><use xlink:href="#iconAdd"></use></svg>
    <input data-type="addOption" class="b3-text-field fn__block" type="text" placeholder="${window.siyuan.languages.enterKey} ${window.siyuan.languages.addAttr}" style="margin: 4px 0">
</button>`;
        if (!colData.options) {
            colData.options = [];
        }
        colData.options.forEach(item => {
            html += getColOptionHTML(item);
        });
    } else if (colData.type === "number") {
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="numberFormat" data-format="${escapeHtmlTextAndAttr(colData.numberFormat || "")}">
    <svg class="b3-menu__icon"><use xlink:href="#iconFormat"></use></svg>
    <span class="b3-menu__label">${window.siyuan.languages.format}</span>
    <span class="b3-menu__accelerator">${getLabelByNumberFormat(colData.numberFormat)}</span>
</button>`;
    } else if (colData.type === "template" && !colData.globalID) {
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="nobg">
    <textarea spellcheck="false" rows="${Math.min(colData.template.split("\n").length, 8)}" placeholder="${window.siyuan.languages.template}" data-type="updateTemplate" style="margin: 4px 0" rows="1" class="fn__block b3-text-field">${escapeHtml(colData.template)}</textarea>
</button>${templateHTTPPermissionHTML("template")}`;
    } else if (colData.type === "relation" && !colData.globalID) {
        const isSelf = colData.relation?.avID === options.data.id;
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="goSearchAV" ${protectedSubItem ? "disabled" : ""} data-av-id="${escapeHtmlTextAndAttr(colData.relation?.avID || "")}" data-old-value="${escapeHtmlTextAndAttr(JSON.stringify(colData.relation || {}))}">
    <span class="b3-menu__label">${window.siyuan.languages.relatedTo}</span>
    <span class="b3-menu__accelerator">${isSelf ? window.siyuan.languages.thisDatabase : ""}</span>
    <svg class="b3-menu__icon b3-menu__icon--small"><use xlink:href="#iconRight"></use></svg>
</button>
<button class="b3-menu__item${colData.relation?.avID ? "" : " b3-menu__item--disabled"}" data-type="goAttrViewColFilters" data-filter-type="relation">
    <span class="b3-menu__label">${window.siyuan.languages.filter}</span>
    <svg class="b3-menu__icon b3-menu__icon--small"><use xlink:href="#iconRight"></use></svg>
</button>
<label class="b3-menu__item">
    <span class="fn__flex-center">${window.siyuan.languages.backRelation}</span>
    <svg class="b3-menu__icon b3-menu__icon--small fn__none"><use xlink:href="#iconHelp"></use></svg>
    <span class="fn__space fn__flex-1"></span>
    <input data-type="backRelation" type="checkbox" class="b3-switch b3-switch--menu" ${protectedSubItem ? "disabled" : ""} ${colData.relation?.isTwoWay ? "checked" : ""}>
</label>
<div class="b3-menu__item fn__flex-column fn__none" data-type="nobg">
    <input data-old-value="" data-type="colName" style="margin: 8px 0 4px" class="b3-text-field fn__block" placeholder="${escapeAttr(options.data.name)} ${escapeAttr(colData.name)}">
</div>
<div class="b3-menu__item fn__flex-column fn__none" data-type="nobg">
    <button style="margin: 4px 0 8px;" class="b3-button fn__block" data-type="updateRelation">${window.siyuan.languages.confirm}</button>
    </div>${getRelatedViewConfigHTML(colData, options.protyle)}`;
    } else if (colData.type === "rollup" && !colData.globalID) {
        html += '<button class="b3-menu__separator" data-id="separator_2"></button>' +
            getRollupHTML({data: options.data, colData});
    } else if (colData.type === "date") {
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="dateCalendar"><svg class="b3-menu__icon"><use xlink:href="#iconMode"></use></svg><span class="b3-menu__label">${window.siyuan.languages._attrView.dateCalendar}</span><span class="b3-menu__accelerator">${colData.dateFormat === "lunar" ? window.siyuan.languages._attrView.lunarCalendar : window.siyuan.languages._attrView.solarCalendar}</span><svg class="b3-menu__icon b3-menu__icon--small"><use xlink:href="#iconRight"></use></svg></button>
<button class="b3-menu__item${colData.dateFormat === "lunar" ? " fn__none" : ""}" data-type="dateFormat" data-format="${escapeHtmlTextAndAttr(colData.dateFormat || "")}">
    <svg class="b3-menu__icon"><use xlink:href="#iconFormat"></use></svg>
    <span class="b3-menu__label">${window.siyuan.languages._attrView.dateFormat}</span>
    <span class="b3-menu__accelerator">${getLabelByDateFormat(colData.dateFormat)}</span>
</button>
<label class="b3-menu__item">
    <span class="b3-menu__icon"></span>
    <span class="fn__flex-center">${window.siyuan.languages.fillCreated}</span>
    <span class="fn__space fn__flex-1"></span>
    <input data-type="fillCreated" type="checkbox" class="b3-switch b3-switch--menu" ${colData.date?.autoFillNow ? "checked" : ""}>
</label>
<label class="b3-menu__item">
    <span class="b3-menu__icon"></span>
    <span class="fn__flex-center">${window.siyuan.languages.fillSpecificTime}</span>
    <span class="fn__space fn__flex-1"></span>
    <input data-type="fillSpecificTime" type="checkbox" class="b3-switch b3-switch--menu" ${colData.date?.fillSpecificTime ? "checked" : ""}>
</label>`;
    } else if (isAVTimestampType(colData.type)) {
        html += `<button class="b3-menu__separator" data-id="separator_2"></button>
<button class="b3-menu__item" data-type="dateFormat" data-format="${escapeHtmlTextAndAttr(colData.dateFormat || "")}">
    <svg class="b3-menu__icon"><use xlink:href="#iconFormat"></use></svg>
    <span class="b3-menu__label">${window.siyuan.languages._attrView.dateFormat}</span>
    <span class="b3-menu__accelerator">${getLabelByDateFormat(colData.dateFormat)}</span>
</button>
<label class="b3-menu__item">
    <span class="fn__flex-center">${window.siyuan.languages.includeTime}</span>
    <span class="fn__space fn__flex-1"></span>
    <input data-type="includeTime" type="checkbox" class="b3-switch b3-switch--menu" ${(!colData[colData.type as "updated"] || colData[colData.type as "updated"].includeTime) ? "checked" : ""}>
</label>`;
    }
    if (!isAVReadonlyType(colData.type)) {
        const renderTemplate = colData.renderTemplate || "";
        html += `<button class="b3-menu__separator" data-id="separator_render_template"></button>
<button class="b3-menu__item" data-type="nobg">
    <textarea spellcheck="false" rows="${Math.min(renderTemplate.split("\n").length, 8)}" placeholder="${window.siyuan.languages.template}" data-type="updateRenderTemplate" style="margin: 4px 0" class="fn__block b3-text-field">${escapeHtml(renderTemplate)}</textarea>
</button>${templateHTTPPermissionHTML("renderTemplate")}`;
    }
    html += `<button class="b3-menu__separator" data-id="separator_3"></button>
<label class="b3-menu__item">
    <svg class="b3-menu__icon" style=""><use xlink:href="#iconSoftWrap"></use></svg>
    <span class="fn__flex-center">${window.siyuan.languages.wrap}</span>
    <span class="fn__space fn__flex-1"></span>
    <input type="checkbox" data-type="wrap" class="b3-switch b3-switch--menu"${colData.wrap ? " checked" : ""}>
</label>`;
    if (colData.type !== "block" || isAVCardView(options.data.viewType)) {
        html += options.isCustomAttr ? "" : `<button class="b3-menu__item" data-type="${colData.hidden ? "showCol" : "hideCol"}">
    <svg class="b3-menu__icon"><use xlink:href="#${colData.hidden ? "iconEye" : "iconEyeoff"}"></use></svg>
    <span class="b3-menu__label">${colData.hidden ? window.siyuan.languages.showCol : window.siyuan.languages.hide}</span>
    <svg class="b3-menu__action ariaLabel" data-position="4west" aria-label="${window.siyuan.languages.fieldVisibility}" data-type="fieldVisibility"><use xlink:href="#iconEdit"></use></svg>
</button>`;
    }
    if (options.isCustomAttr) {
        html += '<button class="b3-menu__item" data-type="attributePanelVisibility"></button>';
    }
    if (colData.type !== "block") {
        html += `<button class="b3-menu__item${colData.type === "relation" ? " fn__none" : ""}" data-type="duplicateCol">
    <svg class="b3-menu__icon" style=""><use xlink:href="#iconCopy"></use></svg>
    <span class="b3-menu__label">${window.siyuan.languages.duplicateCopy}</span>
</button>
<button class="b3-menu__item  b3-menu__item--warning" data-type="removeCol" ${protectedSubItem ? "disabled" : ""}>
    <svg class="b3-menu__icon" style=""><use xlink:href="#iconTrashcan"></use></svg>
    <span class="b3-menu__label">${window.siyuan.languages.delete}</span>
</button>`;
    }
    if (protectedSubItem) {
        html += `<div class="b3-menu__item b3-menu__item--readonly"><span class="b3-menu__label ft__secondary">${window.siyuan.languages.avSubItemsProtectedTip}</span></div>`;
    }
    return `<div class="b3-menu__items">
    ${html}
</div>
<div class="b3-menu__items fn__none">
    <button class="b3-menu__item" data-type="nobg" data-col-id="${escapeHtmlTextAndAttr(colData.id)}">
        <span class="block__icon block__icon--menu-back" data-type="goEditCol">
            <svg><use xlink:href="#iconLeft"></use></svg>
        </span>
        <span class="b3-menu__label ft__center">${window.siyuan.languages.edit}</span>
    </button>
    <button class="b3-menu__separator"></button>
    ${genUpdateColItem("text", colData.type)}
    ${genUpdateColItem("number", colData.type)}
    ${genUpdateColItem("select", colData.type)}
    ${genUpdateColItem("mSelect", colData.type)}
    ${genUpdateColItem("date", colData.type)}
    ${genUpdateColItem("mAsset", colData.type)}
    ${genUpdateColItem("checkbox", colData.type)}
    ${genUpdateColItem("url", colData.type)}
    ${genUpdateColItem("email", colData.type)}
    ${genUpdateColItem("phone", colData.type)}
    ${genUpdateColItem("location", colData.type)}
    ${genUpdateColItem("template", colData.type)}
    ${genUpdateColItem("relation", colData.type)}
    ${genUpdateColItem("rollup", colData.type)}
    ${genUpdateColItem("lineNumber", colData.type)}
    ${genUpdateColItem("created", colData.type)}
    ${genUpdateColItem("updated", colData.type)}
</div>`;
};

export const bindEditEvent = (options: {
    protyle: IProtyle,
    data: IAV,
    blockID: string,
    menuElement: HTMLElement,
    isCustomAttr: boolean
}) => {
    const avID = options.data.id;
    const colId = options.menuElement.querySelector(".b3-menu__item").getAttribute("data-col-id");
    const colData = getFieldsByData(options.data).find((item: IAVColumn) => item.id === colId);
    options.menuElement.querySelector('[data-type="editGlobalAttribute"]')?.addEventListener("click", async () => {
        const {editGlobalAttribute} = await import("../../../attributes/library");
        await editGlobalAttribute(options.blockID, colData.globalID, options.protyle.notebookId);
    });
    bindFieldMenus(options.protyle, avID, colData, options.menuElement);
    if (colData.type === "relation" && !colData.globalID) {
        void bindRelatedViewConfig(options.protyle, avID, colData, options.menuElement, options.blockID);
    }
    (["template", "renderTemplate"] as const).forEach(slot => {
        bindTemplateHTTPPermission(options.menuElement, {kind: "av", avID, keyID: colId, slot});
    });
    const visibilityElement = options.menuElement.querySelector('[data-type="attributePanelVisibility"]');
    if (visibilityElement) {
        const choices: Array<[IAVColumn["attributePanelVisibility"], string]> = [
            ["", window.siyuan.languages.default], ["always", window.siyuan.languages.alwaysShow],
            ["hide-empty", window.siyuan.languages.hideWhenEmpty], ["hide", window.siyuan.languages.alwaysHide],
        ];
        const items: IMenu[] = choices.map(([visibility, label]) => ({
            label, iconHTML: "", checked: (colData.attributePanelVisibility || "") === visibility,
            click: () => {
                const previous = colData.attributePanelVisibility || "";
                if (visibility !== previous) {
                    transaction(options.protyle, [{
                        action: "setAttrViewColAttributePanelVisibility", id: colId, avID, data: visibility,
                    }], [{
                        action: "setAttrViewColAttributePanelVisibility", id: colId, avID, data: previous,
                    }]);
                    colData.attributePanelVisibility = visibility;
                }
                options.menuElement.closest(".av__panel")?.remove();
            },
        }));
        const item = new MenuItem({icon: "iconEye", label: window.siyuan.languages.attributePanelVisibility, submenu: items});
        visibilityElement.replaceWith(item.element);
        item.element.dataset.type = "attributePanelVisibility";
        const submenu = item.element.querySelector<HTMLElement>(".b3-menu__submenu");
        const showSubmenu = () => {
            item.element.classList.add("b3-menu__item--show");
            window.siyuan.menus.menu.showSubMenu(submenu);
        };
        if (!isMobile()) {
            item.element.addEventListener("mouseenter", showSubmenu);
            item.element.addEventListener("keydown", event => {
                if (event.key === "ArrowRight") {
                    event.preventDefault();
                    event.stopPropagation();
                    showSubmenu();
                    submenu.querySelector<HTMLButtonElement>(".b3-menu__item").focus();
                } else if (event.key === "ArrowLeft" || event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    item.element.classList.remove("b3-menu__item--show");
                    item.element.focus();
                }
            });
            options.menuElement.addEventListener("mouseover", event => {
                const hoveredItem = (event.target as Element).closest(".b3-menu__item");
                if (hoveredItem && !item.element.contains(hoveredItem)) {
                    item.element.classList.remove("b3-menu__item--show");
                }
            });
        }
        item.element.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            if (isMobile()) {
                const menu = new Menu(undefined, undefined, true);
                items.forEach(choice => menu.addItem(choice));
                const rect = item.element.getBoundingClientRect();
                menu.open({x: rect.left, y: rect.bottom, h: rect.height});
            } else {
                showSubmenu();
            }
        });
    }
    const nameElement = options.menuElement.querySelector('[data-type="name"]') as HTMLInputElement;
    nameElement.addEventListener("blur", () => {
        const newValue = nameElement.value;
        if (newValue === colData.name) {
            return;
        }
        transaction(options.protyle, [{
            action: "updateAttrViewCol",
            id: colId,
            avID,
            name: newValue,
            type: colData.type,
        }], [{
            action: "updateAttrViewCol",
            id: colId,
            avID,
            name: colData.name,
            type: colData.type,
        }]);
        colData.name = newValue;
        updateAttrViewColAnimation(options.protyle, avID, colId, {name: newValue});
    });
    nameElement.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.isComposing) {
            return;
        }
        if (event.key === "Escape") {
            options.menuElement.parentElement.remove();
        } else if (event.key === "Enter") {
            nameElement.dispatchEvent(new CustomEvent("blur"));
            options.menuElement.parentElement.remove();
        }
    });
    nameElement.addEventListener("keyup", (event: KeyboardEvent) => {
        if (event.isComposing) {
            return;
        }
        const inputElement = options.menuElement.querySelector('[data-type="colName"]') as HTMLInputElement;
        if (inputElement) {
            inputElement.setAttribute("placeholder", `${options.data.name} ${nameElement.value}`);
        }
    });
    if (!isMobile()) {
        nameElement.select();
    }
    nameElement.value = colData.name;
    const descElement = options.menuElement.querySelector('.b3-text-field[data-type="desc"]') as HTMLTextAreaElement;
    nameElement.nextElementSibling.addEventListener("click", () => {
        const descPanelElement = descElement.parentElement;
        descPanelElement.classList.toggle("fn__none");
        if (!descPanelElement.classList.contains("fn__none")) {
            descElement.focus();
        }
    });
    descElement.addEventListener("blur", () => {
        const newValue = descElement.value;
        if (newValue === colData.desc) {
            return;
        }
        transaction(options.protyle, [{
            action: "setAttrViewColDesc",
            id: colId,
            avID,
            data: newValue,
        }], [{
            action: "setAttrViewColDesc",
            id: colId,
            avID,
            data: colData.desc,
        }]);
        colData.desc = newValue;
    });
    descElement.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.isComposing) {
            return;
        }
        if (event.key === "Escape") {
            options.menuElement.parentElement.remove();
        } else if (event.key === "Enter") {
            descElement.dispatchEvent(new CustomEvent("blur"));
            options.menuElement.parentElement.remove();
        }
    });
    descElement.addEventListener("input", () => {
        nameElement.nextElementSibling.setAttribute("aria-label", descElement.value ? escapeHtml(descElement.value) : window.siyuan.languages.addDesc);
    });
    const tplElement = options.menuElement.querySelector('[data-type="updateTemplate"]') as HTMLTextAreaElement;
    if (tplElement) {
        tplElement.addEventListener("blur", () => {
            const newValue = tplElement.value;
            if (newValue === colData.template) {
                return;
            }
            transaction(options.protyle, [{
                action: "updateAttrViewColTemplate",
                id: colId,
                avID,
                data: newValue,
                type: colData.type,
            }], [{
                action: "updateAttrViewColTemplate",
                id: colId,
                avID,
                data: colData.template,
                type: colData.type,
            }]);
            colData.template = newValue;
        });
        tplElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.isComposing) {
                return;
            }
            if (event.key === "Escape") {
                options.menuElement.parentElement.remove();
            } else if (event.key === "Enter" && !event.shiftKey) {
                tplElement.dispatchEvent(new CustomEvent("blur"));
                options.menuElement.parentElement.remove();
            }
        });
    }
    const renderTplElement = options.menuElement.querySelector('[data-type="updateRenderTemplate"]') as HTMLTextAreaElement;
    if (renderTplElement) {
        renderTplElement.addEventListener("blur", () => {
            const newValue = renderTplElement.value;
            const oldValue = colData.renderTemplate || "";
            if (newValue === oldValue) {
                return;
            }
            transaction(options.protyle, [{
                action: "updateAttrViewColTemplate",
                id: colId,
                avID,
                data: newValue,
                type: colData.type,
            }], [{
                action: "updateAttrViewColTemplate",
                id: colId,
                avID,
                data: oldValue,
                type: colData.type,
            }]);
            colData.renderTemplate = newValue;
        });
        renderTplElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.isComposing) {
                return;
            }
            if (event.key === "Escape") {
                options.menuElement.parentElement.remove();
            } else if (event.key === "Enter" && !event.shiftKey) {
                renderTplElement.dispatchEvent(new CustomEvent("blur"));
                options.menuElement.parentElement.remove();
            }
        });
    }

    const includeTimeElement = options.menuElement.querySelector('.b3-switch[data-type="includeTime"]') as HTMLInputElement;
    if (includeTimeElement) {
        includeTimeElement.addEventListener("change", () => {
            transaction(options.protyle, [{
                action: colData.type === "updated" ? "setAttrViewUpdatedIncludeTime" : "setAttrViewCreatedIncludeTime",
                id: colId,
                avID,
                data: includeTimeElement.checked,
            }], [{
                action: colData.type === "updated" ? "setAttrViewUpdatedIncludeTime" : "setAttrViewCreatedIncludeTime",
                id: colId,
                avID,
                data: !includeTimeElement.checked,
            }]);
            if (colData[colData.type as "updated"]) {
                colData[colData.type as "updated"].includeTime = includeTimeElement.checked;
            } else {
                colData[colData.type as "updated"] = {includeTime: includeTimeElement.checked};
            }
        });
    }

    const wrapElement = options.menuElement.querySelector('.b3-switch[data-type="wrap"]') as HTMLInputElement;
    if (wrapElement) {
        wrapElement.addEventListener("change", () => {
            transaction(options.protyle, [{
                action: "setAttrViewColWrap",
                id: colId,
                avID,
                data: wrapElement.checked,
                blockID: options.blockID,
                viewID: options.data.viewID,
            }], [{
                action: "setAttrViewColWrap",
                id: colId,
                avID,
                data: !wrapElement.checked,
                viewID: options.data.viewID,
                blockID: options.blockID
            }]);
            colData.wrap = wrapElement.checked;
            options.data.view.wrapField = options.data.view.wrapField && wrapElement.checked;
        });
    }

    const addOptionElement = options.menuElement.querySelector('[data-type="addOption"]') as HTMLInputElement;
    if (addOptionElement) {
        addOptionElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.isComposing) {
                return;
            }
            if (event.key === "Escape") {
                options.menuElement.parentElement.remove();
            }
            if (event.key === "Enter") {
                event.preventDefault();
                let hasSelected = false;
                colData.options.find((item) => {
                    if (addOptionElement.value === item.name) {
                        hasSelected = true;
                        return true;
                    }
                });
                if (hasSelected || !addOptionElement.value) {
                    return;
                }
                colData.options.push({
                    color: getNextAVOptionColor(colData.options.length || 0),
                    name: addOptionElement.value
                });
                transaction(options.protyle, [{
                    action: "updateAttrViewColOptions",
                    id: colId,
                    avID,
                    data: colData.options
                }], [{
                    action: "removeAttrViewColOption",
                    id: colId,
                    avID,
                    data: addOptionElement.value
                }]);
                // 保留输入框及其焦点，避免移动端软键盘因菜单重建而收起和弹出。
                const optionElements = options.menuElement.querySelectorAll('[data-option-row="true"]');
                const lastOptionElement = optionElements.length > 0 ?
                    optionElements[optionElements.length - 1] : addOptionElement.parentElement;
                lastOptionElement.insertAdjacentHTML("afterend", getColOptionHTML(colData.options[colData.options.length - 1]));
                addOptionElement.value = "";
                // 添加选项后面板增高，需按首次锚点重新定位（sticky 锁底部，顶部上移避免溢出视口）
                const prevTop = parseFloat(options.menuElement.dataset.positionTop);
                if (!isNaN(prevTop)) {
                    setPosition(options.menuElement, parseFloat(options.menuElement.dataset.positionX), prevTop, 0, 0, true);
                }
            }
        });
    }

    const fillCreatedElement = options.menuElement.querySelector('[data-type="fillCreated"]') as HTMLInputElement;
    if (fillCreatedElement) {
        fillCreatedElement.addEventListener("change", () => {
            transaction(options.protyle, [{
                avID,
                action: "setAttrViewColDateFillCreated",
                id: colId,
                data: fillCreatedElement.checked
            }], [{
                avID,
                action: "setAttrViewColDateFillCreated",
                id: colId,
                data: !fillCreatedElement.checked
            }]);
        });
    }

    const fillSpecificTimeElement = options.menuElement.querySelector('[data-type="fillSpecificTime"]') as HTMLInputElement;
    if (fillSpecificTimeElement) {
        fillSpecificTimeElement.addEventListener("change", () => {
            transaction(options.protyle, [{
                avID,
                action: "setAttrViewColDateFillSpecificTime",
                id: colId,
                data: fillSpecificTimeElement.checked
            }], [{
                avID,
                action: "setAttrViewColDateFillSpecificTime",
                id: colId,
                data: !fillSpecificTimeElement.checked
            }]);
        });
    }

    const backRelationElement = options.menuElement.querySelector('[data-type="backRelation"]') as HTMLInputElement;
    if (backRelationElement) {
        backRelationElement.addEventListener("change", () => {
            toggleUpdateRelationBtn(options.menuElement, avID);
        });
        const goSearchElement = options.menuElement.querySelector('[data-type="goSearchAV"]') as HTMLElement;
        const oldValue = JSON.parse(goSearchElement.getAttribute("data-old-value"));
        const inputElement = options.menuElement.querySelector('[data-type="colName"]') as HTMLInputElement;
        inputElement.addEventListener("input", () => {
            toggleUpdateRelationBtn(options.menuElement, avID);
        });
        if (oldValue.avID) {
            fetchPost("/api/av/getAttributeView", {id: oldValue.avID}, (response) => {
                if (!goSearchElement.isConnected || !response.data?.av) {
                    return;
                }
                goSearchElement.querySelector(".b3-menu__accelerator").textContent = oldValue.avID === avID ? window.siyuan.languages.thisDatabase : (response.data.av.name || window.siyuan.languages._kernel[267]);
                response.data.av.keyValues.find((item: { key: { id: string, name: string } }) => {
                    if (item.key.id === oldValue.backKeyID) {
                        inputElement.setAttribute("data-old-value", item.key.name || window.siyuan.languages._kernel[272]);
                        inputElement.value = item.key.name || window.siyuan.languages._kernel[272];
                        return true;
                    }
                });
                toggleUpdateRelationBtn(options.menuElement, avID);
            });
        } else {
            toggleUpdateRelationBtn(options.menuElement, avID);
        }
    }
    bindRollupData(options);
};

export const getColNameByType = (type: TAVCol) => {
    switch (type) {
        case "text":
        case "number":
        case "select":
        case "date":
        case "phone":
        case "email":
        case "location":
        case "template":
            return window.siyuan.languages[type];
        case "mSelect":
            return window.siyuan.languages.multiSelect;
        case "relation":
            return window.siyuan.languages.relation;
        case "rollup":
            return window.siyuan.languages.rollup;
        case "updated":
            return window.siyuan.languages.updatedTime;
        case "created":
            return window.siyuan.languages.createdTime;
        case "url":
            return window.siyuan.languages.link;
        case "mAsset":
            return window.siyuan.languages.assets;
        case "checkbox":
            return window.siyuan.languages.checkbox;
        case "block":
            return window.siyuan.languages["_attrView"].key;
        case "lineNumber":
            return window.siyuan.languages.lineNumber;
    }
};

export const getColIconByType = (type: TAVCol) => {
    switch (type) {
        case "text":
            return "iconAlignLeft";
        case "block":
            return "iconKey";
        case "number":
            return "iconNumber";
        case "select":
            return "iconListItem";
        case "mSelect":
            return "iconList";
        case "relation":
            return "iconOpen";
        case "rollup":
            return "iconSearch";
        case "date":
            return "iconCalendar";
        case "updated":
        case "created":
            return "iconClock";
        case "url":
            return "iconLink";
        case "mAsset":
            return "iconImage";
        case "email":
            return "iconEmail";
        case "phone":
            return "iconPhone";
        case "location":
            return "iconMapPin";
        case "template":
            return "iconMath";
        case "checkbox":
            return "iconCheck";
        case "lineNumber":
            return "iconOrderedList";
    }
};

export const addAttrViewColAnimation = (options: {
    blockElement: Element,
    protyle: IProtyle,
    type: TAVCol,
    name: string,
    id: string,
    icon?: string,
    dateFormat?: TAVDateFormat,
    previousID: string,
    data?: IAV
}) => {
    if (!options.blockElement) {
        return;
    }
    const nodeId = options.blockElement.getAttribute("data-node-id");
    const colData = options.data ? getFieldsByData(options.data).find(item => item.id === options.id) : undefined;
    const dateFormat = options.dateFormat ?? colData?.dateFormat ?? getDefaultDateFormat(options.type);
    const insertTableColumn = (blockElement: Element) => {
        prepareAVColumnWindow(blockElement as HTMLElement);
        const data = getAVData(blockElement as HTMLElement);
        if (data && isTableLikeView(data.viewType)) {
            const column = {...colData, id: options.id, name: options.name, type: options.type,
                icon: options.icon || "", dateFormat, width: "200px", wrap: false, hidden: false, pin: false} as IAVColumn;
            insertAVTableColumn(data.view as IAVTable, column, options.previousID, rowID => ({
                id: "", color: "", bgColor: "", valueType: options.type,
                value: createEmptyAVValue(options.id, options.type, rowID),
            }));
        }
        blockElement.querySelector(":scope > .av__container > .av__group-width > .block__icons")?.insertAdjacentHTML(
            "beforebegin", `<span data-col-id="${escapeAttr(options.id)}" style="width: 200px"></span>`);
        blockElement.querySelectorAll(".av__row").forEach((item) => {
            let previousElement;
            if (options.previousID) {
                previousElement = item.querySelector(`[data-col-id="${options.previousID}"]`);
            } else {
                previousElement = item.querySelector(".av__cell").previousElementSibling;
            }
            // 分组视图下空分组或被虚拟滚动裁剪的行内可能找不到锚点单元格，此时跳过该行，
            // 避免在 null 上调用 insertAdjacentHTML 抛出异常而中断整轮遍历 https://github.com/siyuan-note/siyuan/issues/18014
            if (!previousElement) {
                return;
            }
            let html = "";
            if (item.classList.contains("av__row--header")) {
                html = `<div class="av__cell av__cell--header" draggable="true" data-icon="${escapeAttr(options.icon || "")}" data-col-id="${escapeAttr(options.id)}" data-dtype="${escapeAttr(options.type)}" data-date-format="${escapeAttr(dateFormat)}" data-wrap="false" data-align="" style="width: 200px;">
    ${options.icon ? unicode2Emoji(options.icon, "av__cellheadericon", true) : `<svg class="av__cellheadericon"><use xlink:href="#${getColIconByType(options.type)}"></use></svg>`}
    <span class="av__celltext fn__flex-1">${escapeHtml(options.name)}</span>
    <div class="av__widthdrag"></div>
</div>`;
            } else {
                const value = genCellValue(options.type, null);
                html = `<div class="av__cell${options.type === "checkbox" ? " av__cell-uncheck" : ""}" data-col-id="${escapeAttr(options.id)}"
data-wrap="false" data-dtype="${escapeAttr(options.type)}" data-date-format="${escapeAttr(dateFormat)}" data-align="" style="width: 200px">${renderCell(value,
                    parseInt(item.getAttribute("data-index")) || 0, getAVCellShowIcon(data?.view, value.type))}</div>`;
            }
            const sticky = previousElement.parentElement;
            if (sticky.classList.contains("av__colsticky") && sticky.lastElementChild === previousElement) {
                sticky.insertAdjacentHTML("afterend", html);
            } else {
                previousElement.insertAdjacentHTML("afterend", html);
            }
            if (data && item.classList.contains("av__row--header")) {
                const icons = item.querySelector<HTMLElement>(":scope > .block__icons");
                if (icons) icons.dataset.pinindex = getTablePinIndex(data.view as IAVTable).toString();
            }
        });
    };
    if (options.blockElement.classList.contains("av")) {
        insertTableColumn(options.blockElement);
    } else {
        const rowID = options.blockElement.querySelector<HTMLElement>("[data-row-id]")?.dataset.rowId || nodeId;
        options.blockElement.querySelector(".fn__hr").insertAdjacentHTML("beforebegin", genAVAttributeRowHTML({
            nodeID: nodeId,
            avID: options.blockElement.getAttribute("data-av-id"),
            keyID: options.id,
            type: options.type,
            name: options.name,
            desc: colData?.desc,
            icon: options.icon,
            typeIcon: getColIconByType(options.type),
            selectOptions: colData?.options,
            dateFormat,
            renderTemplate: colData?.renderTemplate,
            value: createEmptyAVValue(options.id, options.type, rowID),
            empty: true,
        }));
        options.protyle.wysiwyg.element.querySelectorAll(
            `.av[data-av-id="${options.blockElement.getAttribute("data-av-id")}"]`
        ).forEach(item => {
            insertTableColumn(item);
        });
    }
    const menuElement = document.querySelector(".av__panel .b3-menu") as HTMLElement;
    if (menuElement && options.data && options.blockElement.classList.contains("av")) {
        menuElement.innerHTML = getEditHTML({
            protyle: options.protyle,
            data: options.data,
            colId: options.id,
            isCustomAttr: false
        });
        bindEditEvent({
            protyle: options.protyle,
            data: options.data,
            menuElement,
            isCustomAttr: false,
            blockID: nodeId
        });
        const tabRect = options.blockElement.querySelector(".av__views").getBoundingClientRect();
        if (tabRect) {
            setPosition(menuElement, tabRect.right - menuElement.clientWidth, tabRect.bottom, tabRect.height, 0, true);
        }
        return;
    }
    // https://github.com/siyuan-note/siyuan/issues/14724
    openMenuPanel({
        protyle: options.protyle,
        blockElement: options.blockElement,
        type: "edit",
        colId: options.id,
        editData: {
            previousID: options.previousID,
            colData: colData || genColDataByType(options.type, options.id, options.name),
        }
    });
    window.siyuan.menus.menu.remove();
};

export const setFreezeColumn = (protyle: IProtyle, blockElement: Element, freezeColId: string) => {
    const freezeElement = blockElement.querySelector<HTMLElement>(".av__row--header .av__cell[data-freeze=\"true\"]");
    const oldFreezeColId = freezeElement?.dataset.colId || "";
    if (freezeColId === oldFreezeColId) {
        return;
    }
    const operation: Extract<IOperation, {action: "setAttrViewColPin"}> = {
        action: "setAttrViewColPin",
        id: freezeColId || oldFreezeColId,
        avID: blockElement.getAttribute("data-av-id"),
        data: !!freezeColId,
        blockID: blockElement.getAttribute("data-node-id"),
        viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW),
    };
    const undoOperation: Extract<IOperation, {action: "setAttrViewColPin"}> = {
        action: "setAttrViewColPin",
        id: oldFreezeColId || freezeColId,
        avID: operation.avID,
        data: !!oldFreezeColId,
        blockID: operation.blockID,
        viewID: operation.viewID,
    };
    transaction(protyle, [operation], [undoOperation]);
};

const setAVColumnWidths = (protyle: IProtyle, blockElement: HTMLElement, widths: Record<string, string>) => {
    const oldWidths: Record<string, string> = {};
    const newWidths: Record<string, string> = {};
    Object.entries(widths).forEach(([columnID, width]) => {
        const headerElement = blockElement.querySelector<HTMLElement>(
            `.av__row--header .av__cell[data-col-id="${columnID}"]`,
        );
        if (!headerElement || headerElement.style.width === width) {
            return;
        }
        oldWidths[columnID] = headerElement.style.width || "200px";
        newWidths[columnID] = width;
    });
    if (Object.keys(newWidths).length === 0) {
        return;
    }
    const operation: Extract<IOperation, {action: "setAttrViewColsWidth"}> = {
        action: "setAttrViewColsWidth",
        avID: blockElement.dataset.avId,
        blockID: blockElement.dataset.nodeId,
        viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW),
    };
    transaction(protyle, [{
        ...operation,
        data: newWidths,
    }], [{
        ...operation,
        data: oldWidths,
    }]);
};

export const autoFitAVColumns = (protyle: IProtyle, blockElement: HTMLElement, columnIDs?: string[]) => {
    const data = getAVData(blockElement);
    if (!data || data.viewType !== "table") {
        return;
    }
    setAVColumnWidths(protyle, blockElement, getAVTableFitWidths(
        data.view as IAVTable,
        getCellValueText,
        getAVColumnTextMeasurer(blockElement),
        columnIDs,
        getAVColumnIconWidth(blockElement),
    ));
};

const getAVColumnElementWidth = (element: HTMLElement) => {
    return Math.round(parseFloat(element.style.width) || element.getBoundingClientRect().width);
};

export const showAVColumnWidthMenu = (protyle: IProtyle, blockElement: HTMLElement,
                                      widthDragElement: HTMLElement, position: IPosition) => {
    const columnElement = widthDragElement.parentElement as HTMLElement;
    const headerElement = hasClosestByClassName(widthDragElement, "av__row--header") as HTMLElement;
    if (!columnElement || !headerElement) {
        return;
    }
    const columnElements = Array.from(headerElement.querySelectorAll<HTMLElement>(".av__cell--header"));
    const columnIndex = columnElements.indexOf(columnElement);
    const columnID = columnElement.dataset.colId;
    if (columnIndex < 0 || !columnID) {
        return;
    }
    const previousElement = columnIndex > 0 ? columnElements[columnIndex - 1] : undefined;
    const nextElement = columnIndex < columnElements.length - 1 ? columnElements[columnIndex + 1] : undefined;
    const setCurrentColumnWidth = (sourceElement?: HTMLElement) => {
        if (sourceElement) {
            setAVColumnWidths(protyle, blockElement, {
                [columnID]: `${getAVColumnElementWidth(sourceElement)}px`,
            });
        }
    };
    const menu = new Menu();
    menu.addItem({
        icon: "iconWidth",
        label: window.siyuan.languages.autoFitColWidth,
        click() {
            autoFitAVColumns(protyle, blockElement, [columnID]);
        }
    });
    menu.addItem({
        icon: "iconInsertLeft",
        label: window.siyuan.languages.sameWidthAsLeftColumn,
        disabled: !previousElement,
        click() {
            setCurrentColumnWidth(previousElement);
        }
    });
    menu.addItem({
        icon: "iconInsertRight",
        label: window.siyuan.languages.sameWidthAsRightColumn,
        disabled: !nextElement,
        click() {
            setCurrentColumnWidth(nextElement);
        }
    });
    menu.addItem({
        icon: "iconScale",
        label: window.siyuan.languages.distributeAllColWidths,
        click() {
            const width = `${getAVDistributedColumnWidth(columnElements.map(getAVColumnElementWidth))}px`;
            setAVColumnWidths(protyle, blockElement, Object.fromEntries(columnElements.map(item => [
                item.dataset.colId,
                width,
            ])));
        }
    });
    menu.addSeparator();
    menu.addItem({
        icon: "iconWidth",
        label: window.siyuan.languages.autoFitAllColWidths,
        click() {
            autoFitAVColumns(protyle, blockElement);
        }
    });
    menu.addItem({
        icon: "iconRefresh",
        label: window.siyuan.languages.applyColWidthToOtherViews,
        click() {
            transaction(protyle, [{
                action: "syncAttrViewTableColWidth",
                keyID: columnID,
                avID: blockElement.dataset.avId,
                blockID: blockElement.dataset.nodeId,
                id: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW),
            }]);
        }
    });
    menu.open(position);
};

export const showColMenu = (protyle: IProtyle, blockElement: Element, cellElement: HTMLElement) => {
    /// #if MOBILE
    activeBlur(true);
    /// #endif
    const type = cellElement.getAttribute("data-dtype") as TAVCol;
    const colId = cellElement.getAttribute("data-col-id");
    const avID = blockElement.getAttribute("data-av-id");
    const blockID = blockElement.getAttribute("data-node-id");
    const viewID = blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW);
    const oldValue = cellElement.querySelector(".av__celltext").textContent.trim();
    const oldDesc = cellElement.dataset.desc;
    const menu = new Menu(Constants.MENU_AV_HEADER_CELL, () => {
        const newValue = (menu.element.querySelector(".b3-text-field") as HTMLInputElement).value;
        if (newValue !== oldValue) {
            transaction(protyle, [{
                action: "updateAttrViewCol",
                id: colId,
                avID,
                name: newValue,
                type,
            }], [{
                action: "updateAttrViewCol",
                id: colId,
                avID,
                name: oldValue,
                type,
            }]);
            updateAttrViewColAnimation(protyle, avID, colId, {name: newValue});
        }
        const newDesc = menu.element.querySelector("textarea").value;
        if (newDesc !== oldDesc) {
            transaction(protyle, [{
                action: "setAttrViewColDesc",
                id: colId,
                avID,
                data: newDesc,
            }], [{
                action: "setAttrViewColDesc",
                id: colId,
                avID,
                data: oldDesc,
            }]);
        }
        // https://github.com/siyuan-note/siyuan/issues/9862
        focusBlock(blockElement);
    });
    menu.addItem({
        iconHTML: "",
        type: "empty",
        label: `<div class="fn__hr"></div><div class="fn__flex">
    <div class="fn__space"></div>
    <span class="b3-menu__avemoji">${cellElement.dataset.icon ? unicode2Emoji(cellElement.dataset.icon) : `<svg style="height: 14px;width: 14px;"><use xlink:href="#${getColIconByType(type)}"></use></svg>`}</span>
    <div class="b3-form__icona fn__block">
        <input ${Constants.ATTRIBUTE_MENU_KEYMAP}="true" class="b3-text-field b3-form__icona-input" type="text">
        <svg data-position="north" class="b3-form__icona-icon ariaLabel" aria-label="${oldDesc ? escapeAriaLabel(oldDesc) : window.siyuan.languages.addDesc}"><use xlink:href="#iconInfo"></use></svg>
    </div>
    <div class="fn__space"></div>
</div>
<div class="fn__none">
    <div class="fn__hr"></div>
    <div class="fn__flex">
        <span class="fn__space"></span>
        <textarea placeholder="${window.siyuan.languages.addDesc}" rows="1" class="b3-text-field fn__block" type="text" data-value="${escapeAttr(oldDesc)}">${escapeHtml(oldDesc)}</textarea>
        <span class="fn__space"></span>    
    </div>
</div>
<div class="fn__hr--small"></div>`,
        bind(element) {
            const iconElement = element.querySelector(".b3-menu__avemoji") as HTMLElement;
            iconElement.addEventListener("click", (event) => {
                const rect = iconElement.getBoundingClientRect();
                openEmojiPanel("", "av", {
                    x: rect.left,
                    y: rect.bottom + 4,
                    h: rect.height,
                    w: rect.width
                }, (unicode) => {
                    transaction(protyle, [{
                        action: "setAttrViewColIcon",
                        id: colId,
                        avID,
                        data: unicode,
                    }], [{
                        action: "setAttrViewColIcon",
                        id: colId,
                        avID,
                        data: cellElement.dataset.icon,
                    }]);
                    iconElement.innerHTML = unicode ? unicode2Emoji(unicode) : `<svg style="height: 14px;width: 14px"><use xlink:href="#${getColIconByType(type)}"></use></svg>`;
                    updateAttrViewCellAnimation(blockElement.querySelector(`.av__row--header .av__cell[data-col-id="${colId}"]`), undefined, {icon: unicode});
                }, iconElement.querySelector("img"), {
                    ownerElement: protyle.element,
                    targetID: protyle.block.rootID,
                });
                event.preventDefault();
                event.stopPropagation();
            });
            const inputElement = element.querySelector("input");
            inputElement.value = oldValue;
            const descElement = element.querySelector("textarea");
            inputElement.nextElementSibling.addEventListener("click", () => {
                const descPanelElement = descElement.parentElement.parentElement;
                descPanelElement.classList.toggle("fn__none");
                if (!descPanelElement.classList.contains("fn__none")) {
                    descElement.focus();
                }
            });
            descElement.addEventListener("keydown", (event: KeyboardEvent) => {
                if (event.isComposing) {
                    return;
                }
                if (event.key === "Enter") {
                    menu.close();
                    event.preventDefault();
                }
            });
            descElement.addEventListener("input", () => {
                inputElement.nextElementSibling.setAttribute("aria-label", descElement.value ? escapeHtml(descElement.value) : window.siyuan.languages.addDesc);
            });
        }
    });
    menu.addItem({
        id: "edit",
        icon: "iconEdit",
        label: window.siyuan.languages.edit,
        click() {
            const colName = (menu.element.querySelector(".b3-text-field") as HTMLInputElement).value;
            openMenuPanel({
                protyle,
                blockElement,
                type: "edit",
                colId,
                cb(avElement) {
                    // 修改名字后点击编辑，需要更新名字
                    const editNameElement = avElement.querySelector('.b3-text-field[data-type="name"]') as HTMLInputElement;
                    editNameElement.value = colName;
                    editNameElement.select();
                }
            });
        }
    });
    menu.addSeparator({id: "separator_1"});

    // 行号类型不参与筛选和排序
    if (hasAVCapability(type, "filterable")) {
        menu.addItem({
            id: "filter",
            icon: "iconFilter",
            label: window.siyuan.languages.filter,
            click() {
                fetchPost("/api/av/renderAttributeView", {
                    id: avID,
                    viewID,
                    ignoreRows: true,
                }, (response) => {
                    const avData = response.data as IAV;
                    // 该字段还没有筛选条件时，创建它的默认筛选条件（其他字段的筛选不影响）；
                    // 已有该字段筛选时直接打开总筛选配置面板，避免每次重复新建
                    if (!hasFilterForColumn(avData.view.filters, colId)) {
                        const filter: IAVFilter = {
                            column: colId,
                            operator: getDefaultOperatorByType(type),
                            value: genCellValue(type, ""),
                        };
                        // 深拷贝旧值用于 undo，撤销时恢复完整筛选状态而非清空全部
                        const oldFilters = JSON.parse(JSON.stringify(avData.view.filters));
                        getEditableFilters(avData).push(filter);
                        transaction(protyle, [{
                            action: "setAttrViewFilters",
                            avID,
                            data: avData.view.filters,
                            blockID: blockElement.getAttribute("data-node-id")
                        }], [{
                            action: "setAttrViewFilters",
                            avID,
                            data: oldFilters,
                            blockID: blockElement.getAttribute("data-node-id")
                        }]);
                    }
                    // 打开总筛选配置面板，复用已含新筛选条件的 avData，避免 openMenuPanel 二次 fetch 与刚提交的事务竞争而读到旧数据
                    openMenuPanel({
                        protyle,
                        blockElement,
                        type: "filters",
                        data: avData,
                    });
                });
            }
        });
        menu.addItem({
            id: "asc",
            icon: "iconUp",
            label: window.siyuan.languages.asc,
            click() {
                fetchPost("/api/av/renderAttributeView", {
                    id: avID,
                    blockID,
                }, (response) => {
                    transaction(protyle, [{
                        action: "setAttrViewSorts",
                        avID: response.data.id,
                        data: [{
                            column: colId,
                            order: "ASC"
                        }],
                        blockID
                    }], [{
                        action: "setAttrViewSorts",
                        avID: response.data.id,
                        data: response.data.view.sorts,
                        blockID
                    }]);
                });
            }
        });
        menu.addItem({
            id: "desc",
            icon: "iconDown",
            label: window.siyuan.languages.desc,
            click() {
                fetchPost("/api/av/renderAttributeView", {
                    id: avID,
                    blockID,
                }, (response) => {
                    transaction(protyle, [{
                        action: "setAttrViewSorts",
                        avID: response.data.id,
                        data: [{
                            column: colId,
                            order: "DESC"
                        }],
                        blockID
                    }], [{
                        action: "setAttrViewSorts",
                        avID: response.data.id,
                        data: response.data.view.sorts,
                        blockID
                    }]);
                });
            }
        });
    }
    const isFreeze = cellElement.dataset.freeze === "true";
    menu.addItem({
        id: isFreeze ? "unfreezeCol" : "freezeCol",
        icon: isFreeze ? "iconUnpin" : "iconPin",
        label: isFreeze ? window.siyuan.languages.unfreezeCol : window.siyuan.languages.freezeCol,
        click() {
            setFreezeColumn(protyle, blockElement, isFreeze ? "" : colId);
        }
    });
    const align = (cellElement.dataset.align || "") as TAVAlign;
    const setAlign = (newAlign: TAVAlign) => {
        if (newAlign === align) {
            return;
        }
        transaction(protyle, [{
            action: "setAttrViewColAlign",
            id: colId,
            avID,
            data: newAlign,
            blockID,
            viewID
        }], [{
            action: "setAttrViewColAlign",
            id: colId,
            avID,
            data: align,
            blockID,
            viewID
        }]);
    };
    menu.addItem({
        id: "alignment",
        icon: "iconAlignSettings",
        label: window.siyuan.languages.alignment,
        type: "submenu",
        submenu: [{
            id: "alignLeft",
            icon: "iconAlignLeft",
            label: window.siyuan.languages.alignLeft,
            checked: align === "left",
            click() {
                setAlign("left");
            }
        }, {
            id: "alignCenter",
            icon: "iconAlignCenter",
            label: window.siyuan.languages.alignCenter,
            checked: align === "center",
            click() {
                setAlign("center");
            }
        }, {
            id: "alignRight",
            icon: "iconAlignRight",
            label: window.siyuan.languages.alignRight,
            checked: align === "right",
            click() {
                setAlign("right");
            }
        }, {
            id: "separator_1",
            type: "separator"
        }, {
            id: "useDefaultAlign",
            icon: "",
            label: window.siyuan.languages.useDefaultAlign,
            checked: align === "",
            click() {
                setAlign("");
            }
        }]
    });
    if (type !== "block") {
        menu.addItem({
            id: "hide",
            icon: "iconEyeoff",
            label: window.siyuan.languages.hide,
            action: "iconEdit",
            click() {
                transaction(protyle, [{
                    action: "setAttrViewColHidden",
                    id: colId,
                    avID,
                    data: true,
                    blockID,
                    viewID,
                }], [{
                    action: "setAttrViewColHidden",
                    id: colId,
                    avID,
                    data: false,
                    blockID,
                    viewID,
                }]);
            },
            bind(element) {
                const actionElement = element.querySelector(".b3-menu__action") as HTMLElement;
                actionElement.classList.add("ariaLabel");
                actionElement.setAttribute("data-position", "4west");
                actionElement.setAttribute("aria-label", window.siyuan.languages.fieldVisibility);
                actionElement.addEventListener("click", (event) => {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    openFieldVisibility({
                        protyle,
                        blockElement,
                        colId,
                        fieldType: type,
                    });
                });
            }
        });
    }
    menu.addItem({
        icon: "iconSoftWrap",
        label: `<label class="fn__flex fn__pointer"><span>${window.siyuan.languages.wrap}</span><span class="fn__space fn__flex-1"></span>
<input type="checkbox" class="b3-switch b3-switch--menu"${cellElement.dataset.wrap === "true" ? " checked" : ""}></label>`,
        bind(element) {
            const wrapElement = element.querySelector(".b3-switch") as HTMLInputElement;
            wrapElement.addEventListener("change", () => {
                cellElement.dataset.wrap = wrapElement.checked.toString();
                transaction(protyle, [{
                    action: "setAttrViewColWrap",
                    id: colId,
                    avID,
                    data: wrapElement.checked,
                    blockID,
                    viewID
                }], [{
                    action: "setAttrViewColWrap",
                    id: colId,
                    avID,
                    data: !wrapElement.checked,
                    blockID,
                    viewID
                }]);
                menu.close();
            });
        }
    });
    menu.addSeparator({id: "separator_2"});
    menu.addItem({
        id: "insertColumnLeft",
        icon: "iconInsertLeft",
        label: window.siyuan.languages.insertColumnLeft,
        click() {
            const addMenu = addCol(protyle, blockElement, cellElement.previousElementSibling?.getAttribute("data-col-id") || "");
            if (!blockElement.contains(cellElement)) {
                cellElement = blockElement.querySelector(`.av__row--header .av__cell--header[data-col-id="${colId}"]`);
            }
            const addRect = cellElement.getBoundingClientRect();
            addMenu.open({
                x: addRect.left,
                y: addRect.bottom,
                h: addRect.height
            });
        }
    });
    menu.addItem({
        id: "insertColumnRight",
        icon: "iconInsertRight",
        label: window.siyuan.languages.insertColumnRight,
        click() {
            const addMenu = addCol(protyle, blockElement, colId);
            if (!blockElement.contains(cellElement)) {
                cellElement = blockElement.querySelector(`.av__row--header .av__cell--header[data-col-id="${colId}"]`);
            }
            const addRect = cellElement.getBoundingClientRect();
            addMenu.open({
                x: addRect.left,
                y: addRect.bottom,
                h: addRect.height
            });
        }
    });
    if (type !== "block") {
        if (type !== "relation") {
            menu.addItem({
                id: "duplicate",
                icon: "iconCopy",
                label: window.siyuan.languages.duplicateCopy,
                click() {
                    fetchPost("/api/av/renderAttributeView", {
                        id: avID,
                        blockID,
                    }, (response) => {
                        if (!isAVRenderData(response.data)) {
                            return;
                        }
                        duplicateCol({
                            blockElement,
                            viewID,
                            protyle,
                            colId,
                            data: response.data
                        });
                    });
                }
            });
        }
        menu.addItem({
            id: "delete",
            icon: "iconTrashcan",
            label: window.siyuan.languages.delete,
            disabled: Boolean(getAVData(blockElement as HTMLElement)?.subItems?.enabled &&
                [getAVData(blockElement as HTMLElement).subItems.parentKeyID,
                    getAVData(blockElement as HTMLElement).subItems.childrenKeyID].includes(colId)),
            async click() {
                if (type === "relation") {
                    const response = await fetchSyncPost("/api/av/getAttributeView", {id: avID});
                    if (response.code !== 0) {
                        return;
                    }
                    const colData = response.data.av.keyValues.find((item: {
                        key: { id: string }
                    }) => item.key.id === colId);
                    if (colData.key.relation?.isTwoWay) {
                        const relResponse = await fetchSyncPost("/api/av/getAttributeView", {id: colData.key.relation.avID});
                        if (relResponse.code !== 0) {
                            return;
                        }
                        const dialog = new AdaptiveDialog({
                            titleIcon: "iconTrashcan",
                            title: window.siyuan.languages.removeColConfirm,
                            content: `<div class="b3-dialog__content">
    ${window.siyuan.languages.confirmRemoveRelationField
                                .replace("${x}", colData.key.name || window.siyuan.languages._kernel[272])
                                .replace("${y}", relResponse.data.av.name || window.siyuan.languages._kernel[267])
                                .replace("${z}", relResponse.data.av.keyValues.find((item: {
                                    key: { id: string }
                                }) => item.key.id === colData.key.relation.backKeyID).key.name || window.siyuan.languages._kernel[272])}
    <div class="fn__hr--b"></div>
    <button class="fn__block b3-button b3-button--remove" data-action="delete">${window.siyuan.languages.removeBothRelationField}</button>
    <div class="fn__hr"></div>
    <button class="fn__block b3-button b3-button--remove" data-action="keep-relation">${window.siyuan.languages.removeButKeepRelationField}</button>
    <div class="fn__hr"></div>
    <button class="fn__block b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button>
</div>`,
                            width: isMobile() ? "92vw" : "520px",
                        });
                        dialog.element.addEventListener("click", (event) => {
                            let target = event.target as HTMLElement;
                            const isDispatch = typeof event.detail === "string";
                            while (target && target !== dialog.element || isDispatch) {
                                const action = target.getAttribute("data-action");
                                if (action === "delete" || (isDispatch && event.detail === "Enter")) {
                                    removeColByMenu({
                                        protyle,
                                        colId,
                                        avID,
                                        blockID,
                                        oldValue,
                                        type,
                                        cellElement,
                                        blockElement,
                                        removeDest: true
                                    });
                                    dialog.destroy();
                                    break;
                                } else if (action === "keep-relation") {
                                    removeColByMenu({
                                        protyle,
                                        colId,
                                        avID,
                                        blockID,
                                        oldValue,
                                        type,
                                        cellElement,
                                        blockElement,
                                        removeDest: false
                                    });
                                    dialog.destroy();
                                    break;
                                } else if (target.classList.contains("b3-button--cancel") || (isDispatch && event.detail === "Escape")) {
                                    dialog.destroy();
                                    break;
                                }
                                target = target.parentElement;
                            }
                        });
                        dialog.focusWhenReady(() => dialog.element.querySelector("button"));
                        dialog.element.setAttribute("data-key", Constants.DIALOG_CONFIRM);
                        return;
                    }
                }
                removeColByMenu({
                    protyle,
                    colId,
                    avID,
                    blockID,
                    oldValue,
                    type,
                    cellElement,
                    blockElement,
                    removeDest: false
                });
            }
        });
    }
    const cellRect = cellElement.getBoundingClientRect();
    menu.open({
        x: cellRect.left,
        y: cellRect.bottom,
        h: cellRect.height
    });
    /// #if !MOBILE
    const inputElement = window.siyuan.menus.menu.element.querySelector(".b3-text-field") as HTMLInputElement;
    if (inputElement) {
        inputElement.select();
        inputElement.focus();
    }
    /// #endif
};

const removeColByMenu = (options: {
    protyle: IProtyle,
    colId: string,
    avID: string,
    blockID: string,
    oldValue: string,
    type: TAVCol,
    cellElement: HTMLElement,
    blockElement: Element,
    removeDest: boolean
}) => {
    const newUpdated = dayjs().format("YYYYMMDDHHmmss");
    transaction(options.protyle, [{
        action: "removeAttrViewCol",
        id: options.colId,
        avID: options.avID,
        blockID: options.blockID,
        removeDest: options.removeDest
    }, {
        action: "doUpdateUpdated",
        id: options.blockID,
        data: newUpdated,
    }], [{
        action: "addAttrViewCol",
        name: options.oldValue,
        avID: options.avID,
        blockID: options.blockID,
        type: options.type,
        format: options.cellElement.dataset.dateFormat || "",
        id: options.colId,
        previousID: options.cellElement.previousElementSibling?.getAttribute("data-col-id") || "",
    }, {
        action: "doUpdateUpdated",
        id: options.blockID,
        data: options.blockElement.getAttribute("updated")
    }]);
    removeAttrViewColAnimation(options.blockElement, options.colId);
    options.blockElement.setAttribute("updated", newUpdated);
};

export const removeCol = (options: {
    protyle: IProtyle,
    fields: IAVColumn[],
    avID: string,
    blockID: string,
    isCustomAttr: boolean
    menuElement: HTMLElement,
    blockElement: Element
    avPanelElement: Element
    tabRect: DOMRect,
    isTwoWay: boolean
}) => {
    const colId = options.menuElement.querySelector(".b3-menu__item").getAttribute("data-col-id");
    let previousID = "";
    const colData = options.fields.find((item: IAVColumn, index) => {
        if (item.id === colId) {
            previousID = options.fields[index - 1]?.id;
            options.fields.splice(index, 1);
            return true;
        }
    });
    const newUpdated = dayjs().format("YYYYMMDDHHmmss");
    transaction(options.protyle, [{
        action: "removeAttrViewCol",
        id: colId,
        avID: options.avID,
        blockID: options.blockID,
        removeDest: options.isTwoWay
    }, {
        action: "doUpdateUpdated",
        id: options.blockID,
        data: newUpdated,
    }], [{
        action: "addAttrViewCol",
        name: colData.name,
        avID: options.avID,
        blockID: options.blockID,
        type: colData.type,
        format: colData.dateFormat || "",
        id: colId,
        previousID: previousID
    }, {
        action: "doUpdateUpdated",
        id: options.blockID,
        data: options.blockElement.getAttribute("updated")
    }]);
    removeAttrViewColAnimation(options.blockElement, colId);
    options.blockElement.setAttribute("updated", newUpdated);

    if (options.isCustomAttr) {
        options.avPanelElement.remove();
    } else {
        options.menuElement.innerHTML = getPropertiesHTML(
            options.fields,
            options.blockElement.getAttribute("data-av-type") as TAVView
        );
        setPosition(options.menuElement,
            options.tabRect.right - options.menuElement.clientWidth, options.tabRect.bottom,
            options.tabRect.height, 0, true);
    }
};

const genUpdateColItem = (type: TAVCol, oldType: TAVCol) => {
    return `<button class="b3-menu__item" data-type="updateColType" data-old-type="${escapeHtmlTextAndAttr(oldType)}" data-new-type="${type}">
    <svg class="b3-menu__icon"><use xlink:href="#${getColIconByType(type)}"></use></svg>
    <span class="b3-menu__label">${getColNameByType(type)}</span>
    ${type === oldType ? '<svg class="b3-menu__checked"><use xlink:href="#iconSelect"></use></svg></span>' : ""}
</button>`;
};

export const addCol = (protyle: IProtyle, blockElement: Element, previousID?: string) => {
    /// #if MOBILE
    activeBlur(true);
    /// #endif
    const menu = new Menu(Constants.MENU_AV_HEADER_ADD);
    const avID = blockElement.getAttribute("data-av-id");
    if (typeof previousID === "undefined" && isTableLikeView(blockElement.getAttribute("data-av-type"))) {
        previousID = Array.from(blockElement.querySelectorAll(".av__row--header .av__cell")).pop().getAttribute("data-col-id");
    }
    const blockId = blockElement.getAttribute("data-node-id");
    menu.addItem({
        id: "globalAttribute",
        icon: "iconDatabase",
        label: window.siyuan.languages.globalAttributes,
        click: async () => {
            const {openAttributeLibrary} = await import("../../../attributes/library");
            await openAttributeLibrary(blockId, field => {
                void transaction(protyle, [{action: "addAttrViewCol", globalID: field.id, id: field.id, avID,
                    blockID: blockId, context: {globalAttributeBox: protyle.notebookId}, viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                    type: field.type, name: field.name, previousID}],
                [{action: "removeAttrViewCol", id: field.id, avID, blockID: blockId, context: {globalAttributeBox: protyle.notebookId}}]);
            }, undefined, undefined, protyle.notebookId);
        }
    });
    menu.addItem({
        id: "text",
        icon: "iconAlignLeft",
        label: window.siyuan.languages.text,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.text,
                avID,
                type: "text",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "text",
                name: window.siyuan.languages.text,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "number",
        icon: "iconNumber",
        label: window.siyuan.languages.number,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.number,
                avID,
                type: "number",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "number",
                name: window.siyuan.languages.number,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "select",
        icon: "iconListItem",
        label: window.siyuan.languages.select,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.select,
                avID,
                type: "select",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "select",
                name: window.siyuan.languages.select,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "multiSelect",
        icon: "iconList",
        label: window.siyuan.languages.multiSelect,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.multiSelect,
                avID,
                type: "mSelect",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "mSelect",
                name: window.siyuan.languages.multiSelect,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "date",
        icon: "iconCalendar",
        label: window.siyuan.languages.date,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.date,
                avID,
                type: "date",
                format: "full",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "date",
                name: window.siyuan.languages.date,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "assets",
        icon: "iconImage",
        label: window.siyuan.languages.assets,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.assets,
                avID,
                type: "mAsset",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "mAsset",
                name: window.siyuan.languages.assets,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "checkbox",
        icon: "iconCheck",
        label: window.siyuan.languages.checkbox,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.checkbox,
                avID,
                type: "checkbox",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "checkbox",
                name: window.siyuan.languages.checkbox,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "link",
        icon: "iconLink",
        label: window.siyuan.languages.link,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.link,
                avID,
                type: "url",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "url",
                name: window.siyuan.languages.link,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "email",
        icon: "iconEmail",
        label: window.siyuan.languages.email,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.email,
                avID,
                type: "email",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "email",
                name: window.siyuan.languages.email,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "phone",
        icon: "iconPhone",
        label: window.siyuan.languages.phone,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.phone,
                avID,
                type: "phone",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "phone",
                name: window.siyuan.languages.phone,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "location",
        icon: "iconMapPin",
        label: window.siyuan.languages.location,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.location,
                avID,
                type: "location",
                id,
                previousID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated"),
            }]);
            addAttrViewColAnimation({
                blockElement,
                protyle,
                type: "location",
                name: window.siyuan.languages.location,
                id,
                previousID,
            });
            blockElement.setAttribute("updated", newUpdated);
        },
    });
    menu.addItem({
        id: "template",
        icon: "iconMath",
        label: window.siyuan.languages.template,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.template,
                avID,
                type: "template",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "template",
                name: window.siyuan.languages.template,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "relation",
        icon: "iconOpen",
        label: window.siyuan.languages.relation,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.relation,
                avID,
                type: "relation",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "relation",
                name: window.siyuan.languages.relation,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "rollup",
        icon: "iconSearch",
        label: window.siyuan.languages.rollup,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.rollup,
                avID,
                type: "rollup",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "rollup",
                name: window.siyuan.languages.rollup,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    // 在创建时间前插入 lineNumber
    menu.addItem({
        id: "lineNumber",
        icon: "iconOrderedList",
        label: window.siyuan.languages.lineNumber,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.lineNumber,
                avID,
                type: "lineNumber",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "lineNumber",
                name: window.siyuan.languages.lineNumber,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "createdTime",
        icon: "iconClock",
        label: window.siyuan.languages.createdTime,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.createdTime,
                avID,
                type: "created",
                format: "full",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "created",
                name: window.siyuan.languages.createdTime,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    menu.addItem({
        id: "updatedTime",
        icon: "iconClock",
        label: window.siyuan.languages.updatedTime,
        click() {
            const id = Lute.NewNodeID();
            const newUpdated = dayjs().format("YYYYMMDDHHmmss");
            transaction(protyle, [{
                action: "addAttrViewCol",
                blockID: blockId,
                viewID: blockElement.getAttribute(Constants.CUSTOM_SY_AV_VIEW) || "",
                name: window.siyuan.languages.updatedTime,
                avID,
                type: "updated",
                format: "full",
                id,
                previousID
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: newUpdated,
            }], [{
                action: "removeAttrViewCol",
                id,
                avID,
            }, {
                action: "doUpdateUpdated",
                id: blockId,
                data: blockElement.getAttribute("updated")
            }]);
            addAttrViewColAnimation({
                blockElement: blockElement,
                protyle: protyle,
                type: "updated",
                name: window.siyuan.languages.updatedTime,
                id,
                previousID
            });
            blockElement.setAttribute("updated", newUpdated);
        }
    });
    return menu;
};

const genColDataByType = (type: TAVCol, id: string, name: string) => {
    const colData: IAVColumn = {
        hidden: false,
        icon: "",
        id,
        name,
        desc: "",
        numberFormat: "",
        dateFormat: getDefaultDateFormat(type),
        pin: false,
        template: "",
        renderTemplate: "",
        type,
        width: "",
        align: "",
        wrap: undefined,
        calc: null
    };
    return colData;
};
