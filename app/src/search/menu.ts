import {searchConfigApi} from "../config/tabs/searchRuntime";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {removeSearchCriterion, removeSearchCriterionSync} from "../config/util/resourceConfig";
import {Dialog} from "../dialog";
import {openInputDialog} from "../dialog/inputDialog";
import {isMobile, objEquals} from "../util/functions";
import {MenuItem} from "../menus/Menu";
import {Constants} from "../constants";
import {showMessage} from "../dialog/message";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {escapeHtml} from "../util/escape";
import {isDisabledFeature, isSensitiveSearchConfig, setStorageVal} from "../protyle/util/compatibility";
import {confirmDialog} from "../dialog/confirmDialog";
import {goUnRef, updateSearchResult} from "../mobile/menu/search";
import {bindSearchSubtypeFilters} from "./subTypes";
import {getDefaultSubType, normalizeSearchTypes} from "./getDefault";
import {hasSearchConfigTemporaryPath, resolvePersistedSearchConfig} from "./config";
import {getSearchMethodCapabilities, isSearchSortAvailable, setSearchControlAvailability} from "./methodCapabilities";

const withSearchMethodAvailability = (item: IMenu, enabled: boolean): IMenu => ({
    ...item,
    disabled: !enabled,
    bind: (element) => {
        item.bind?.(element);
        setSearchControlAvailability(element, enabled, item.label, !enabled);
        element.classList.toggle("ariaLabel", !enabled);
    },
});

export const filterMenu = (config: Config.IUILayoutTabSearchConfig, cb: () => void) => {
    if (!getSearchMethodCapabilities(config.method, config.group).filter) {
        return;
    }
    config.types = normalizeSearchTypes(config.types);
    const filterDialog = new AdaptiveDialog({
        titleIcon: "iconSearch",
        title: window.siyuan.languages.searchType,
        content: `<div class="b3-dialog__content">
    ${(["mindmap", "mindmapItem"] as const).map(type => `<label class="fn__flex b3-label"><svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#${type === "mindmap" ? "iconMindmap" : "iconListItem"}"></use></svg><span class="fn__space"></span><div class="fn__flex-1 fn__flex-center">${window.siyuan.languages[type]} <sup>[1]</sup></div><input class="b3-switch fn__flex-center" data-type="${type}" type="checkbox"${config.types[type] ? " checked" : ""}></label>`).join("")}
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconPlugin"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">${window.siyuan.languages.customBlock}</div>
        <input class="b3-switch fn__flex-center" data-type="customBlock" type="checkbox"${config.types.customBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconMath"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.math}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="mathBlock" type="checkbox"${config.types.mathBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconTable"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.tableBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="table" type="checkbox"${config.types.table ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconParagraph"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.paragraph}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="paragraph" type="checkbox"${config.types.paragraph ? " checked" : ""}>
    </label>
    <div class="fn__flex b3-label">
        <span style="margin:0 4px 0 -20px" class="b3-list-item__toggle b3-list-item__toggle--hl fn__pointer">
            <svg class="b3-list-item__arrow"><use xlink:href="#iconRight"></use></svg>
        </span>
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconHeadings"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.headings}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="heading" type="checkbox"${config.types.heading ? " checked" : ""}>
    </div>
    <div class="fn__none" style="padding-left: 20px">
        ${(["h1", "h2", "h3", "h4", "h5", "h6"] as const).map((h) => `
        <label class="fn__flex b3-label">
            <div class="fn__flex-1 fn__flex-center">
                ${window.siyuan.languages["heading" + h.charAt(1)]}
            </div>
            <span class="fn__space"></span>
            <input class="b3-switch fn__flex-center" data-group="heading" data-subtype="${h}" type="checkbox"${config.subTypes?.heading?.[h] ? " checked" : ""}>
        </label>`).join("")}<div></div>
    </div>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconCode"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.code}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="codeBlock" type="checkbox"${config.types.codeBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconHTML5"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.htmlBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="htmlBlock" type="checkbox"${config.types.htmlBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconDatabase"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.databaseBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="databaseBlock" type="checkbox"${config.types.databaseBlock ? " checked" : ""}>
    </label>    
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconSQL"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.embedBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="embedBlock" type="checkbox"${config.types.embedBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconVideo"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.videoBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="videoBlock" type="checkbox"${config.types.videoBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconRecord"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.audioBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="audioBlock" type="checkbox"${config.types.audioBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconGlobe"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.iframeBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="iframeBlock" type="checkbox"${config.types.iframeBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconBoth"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.widgetBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="widgetBlock" type="checkbox"${config.types.widgetBlock ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconQuote"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.quote} <sup>[1]</sup>
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="blockquote" type="checkbox"${config.types.blockquote ? " checked" : ""}>
    </label>
    ${(["tabs", "tabItem"] as const).map(type => `<label class="fn__flex b3-label"><svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#${type === "tabs" ? "iconTabs" : "iconTabItem"}"></use></svg><span class="fn__space"></span><div class="fn__flex-1 fn__flex-center">${window.siyuan.languages[type]} <sup>[1]</sup></div><input class="b3-switch fn__flex-center" data-type="${type}" type="checkbox"${config.types[type] ? " checked" : ""}></label>`).join("")}
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconCallout"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.callout} <sup>[1]</sup>
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="callout" type="checkbox"${config.types.callout ? " checked" : ""}>
    </label>
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconSuper"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.superBlock} <sup>[1]</sup>
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="superBlock" type="checkbox"${config.types.superBlock ? " checked" : ""}>
    </label>
    ${(["list", "listItem"] as const).map((group) => `
    <div class="fn__flex b3-label">
        <span style="margin:0 4px 0 -20px" class="b3-list-item__toggle b3-list-item__toggle--hl fn__pointer">
            <svg class="b3-list-item__arrow"><use xlink:href="#iconRight"></use></svg>
        </span>
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#${group === "list" ? "iconList" : "iconListItem"}"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages[group === "list" ? "list1" : "listItem"]} <sup>[1]</sup>
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="${group}" type="checkbox"${config.types[group] ? " checked" : ""}>
    </div>
    <div class="fn__none" style="padding-left: 20px">
        ${(["o", "u", "t"] as const).map((subtype) => `
        <label class="fn__flex b3-label">
            <div class="fn__flex-1 fn__flex-center">${window.siyuan.languages[(group === "listItem" ?
                {o: "orderedListItemBlock", u: "unorderedListItemBlock", t: "taskListItemBlock"} :
                {o: "ordered-list", u: "unorderedList", t: "check"})[subtype]]}</div>
            <span class="fn__space"></span>
            <input class="b3-switch fn__flex-center" data-group="${group}" data-subtype="${subtype}" type="checkbox"${config.subTypes?.[group]?.[subtype] ? " checked" : ""}>
        </label>`).join("")}<div></div>
    </div>`).join("")}
    <label class="fn__flex b3-label">
        <svg class="ft__on-surface svg fn__flex-center"><use xlink:href="#iconFile"></use></svg>
        <span class="fn__space"></span>
        <div class="fn__flex-1 fn__flex-center">
            ${window.siyuan.languages.documentBlock}
        </div>
        <span class="fn__space"></span>
        <input class="b3-switch fn__flex-center" data-type="document" type="checkbox"${config.types.document ? " checked" : ""}>
    </label>
    <span class="fn__space"></span>
    <div class="fn__flex-1">
        <div class="b3-label__text">[1] ${window.siyuan.languages.containerBlockTip1}</div>
    </div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "600px",
        height: "70vh",
    });
    filterDialog.element.setAttribute("data-key", Constants.DIALOG_SEARCHTYPE);
    filterDialog.element.querySelectorAll(".b3-list-item__toggle--hl").forEach((item: HTMLElement) => {
        item.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            item.parentElement.nextElementSibling.classList.toggle("fn__none");
            item.firstElementChild.classList.toggle("b3-list-item__arrow--open");
        });
    });
    bindSearchSubtypeFilters(filterDialog.element);
    const btnsElement = filterDialog.element.querySelectorAll(".b3-button");
    btnsElement[0].addEventListener("click", () => {
        filterDialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        config.subTypes = getDefaultSubType();
        filterDialog.element.querySelectorAll(".b3-switch").forEach((item: HTMLInputElement) => {
            const subtype = item.getAttribute("data-subtype");
            if (subtype) {
                const group = item.getAttribute("data-group") as keyof Config.IUILayoutTabSearchConfigSubTypes;
                (config.subTypes[group] as Record<string, boolean>)[subtype] = item.checked;
            } else {
                config.types[item.getAttribute("data-type") as keyof (typeof config.types)] = item.checked;
            }
        });
        cb();
        window.siyuan.storage[Constants.LOCAL_SEARCHDATA] = resolvePersistedSearchConfig(
            config,
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA],
            hasSearchConfigTemporaryPath(config),
        );
        setStorageVal(Constants.LOCAL_SEARCHDATA, window.siyuan.storage[Constants.LOCAL_SEARCHDATA]);
        filterDialog.destroy();
    });
};

export const replaceFilterMenu = (config: Config.IUILayoutTabSearchConfig) => {
    if (!getSearchMethodCapabilities(config.method, config.group).replace) {
        return;
    }
    let html = "";
    Object.keys(Constants.SIYUAN_DEFAULT_REPLACETYPES).forEach((key: keyof Config.IUILayoutTabSearchConfigReplaceTypes) => {
        html += `<label class="fn__flex b3-label">
    <span class="fn__space"></span>
    <div class="fn__flex-1 fn__flex-center">
        ${window.siyuan.languages.replaceTypes[key]}
    </div>
    <span class="fn__space"></span>
    <input class="b3-switch fn__flex-center" data-type="${key}" type="checkbox"${config.replaceTypes[key] ? " checked" : ""}>
</label>`;
    });
    const filterDialog = new AdaptiveDialog({
        titleIcon: "iconReplace",
        title: window.siyuan.languages.replaceType,
        content: `<div class="b3-dialog__content">${html}</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
        height: "70vh",
    });
    filterDialog.element.setAttribute("data-key", Constants.DIALOG_REPLACETYPE);
    const btnsElement = filterDialog.element.querySelectorAll(".b3-button");
    btnsElement[0].addEventListener("click", () => {
        filterDialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        filterDialog.element.querySelectorAll(".b3-switch").forEach((item: HTMLInputElement) => {
            config.replaceTypes[item.getAttribute("data-type") as keyof (typeof config.replaceTypes)] = item.checked;
        });
        window.siyuan.storage[Constants.LOCAL_SEARCHDATA] = resolvePersistedSearchConfig(
            config,
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA],
            hasSearchConfigTemporaryPath(config),
        );
        setStorageVal(Constants.LOCAL_SEARCHDATA, window.siyuan.storage[Constants.LOCAL_SEARCHDATA]);
        filterDialog.destroy();
    });
};

export const queryMenu = (config: Config.IUILayoutTabSearchConfig, cb: () => void) => {
    if (!window.siyuan.menus.menu.element.classList.contains("fn__none") &&
        window.siyuan.menus.menu.element.getAttribute("data-name") === Constants.MENU_SEARCH_METHOD) {
        window.siyuan.menus.menu.remove();
        return;
    }
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_SEARCH_METHOD);
    window.siyuan.menus.menu.append(new MenuItem({
        icon: "iconExact",
        label: window.siyuan.languages.keyword,
        current: config.method === 0,
        click() {
            config.method = 0;
            cb();
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        icon: "iconQuote",
        label: window.siyuan.languages.querySyntax,
        current: config.method === 1,
        click() {
            config.method = 1;
            cb();
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        icon: "iconDatabase",
        label: "SQL",
        current: config.method === 2,
        click() {
            config.method = 2;
            cb();
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        icon: "iconRegex",
        label: window.siyuan.languages.regex,
        current: config.method === 3,
        click() {
            config.method = 3;
            cb();
        }
    }).element);
    if (!isDisabledFeature("ai") && window.siyuan.config.ai.embedding.enabled) {
        window.siyuan.menus.menu.append(new MenuItem({
            icon: "iconSparkles",
            label: window.siyuan.languages.semanticSearch,
            current: config.method === 4,
            click() {
                config.method = 4;
                cb();
            }
        }).element);
    }
};

const removeCriterionData = (criteriaData: Config.IUILayoutTabSearchConfig[], names: string[]) => {
    for (let index = criteriaData.length - 1; index >= 0; index--) {
        if (names.includes(criteriaData[index].name)) {
            criteriaData.splice(index, 1);
        }
    }
};

const saveCriterionData = (config: Config.IUILayoutTabSearchConfig,
                           criteriaData: Config.IUILayoutTabSearchConfig[],
                           element: Element,
                           value: string,
                           saveDialog: Dialog, removeNames: string[] = []) => {
    if (isMobile()) {
        void (saveDialog as AdaptiveDialog).runPending(async () => {
            const criterion = {...config, removed: false, name: value};
            if ((await fetchSyncPost("/api/storage/setCriterion", {criterion})).code !== 0) return false;
            for (const name of removeNames.filter(name => name !== value)) {
                if ((await removeSearchCriterionSync(name)).code !== 0) return false;
            }
            Object.assign(config, criterion);
            removeCriterionData(criteriaData, [value, ...removeNames]);
            criteriaData.push({...criterion});
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA] = {...config};
            setStorageVal(Constants.LOCAL_SEARCHDATA, window.siyuan.storage[Constants.LOCAL_SEARCHDATA]);
            const criteriaElement = element.querySelector("#criteria").firstElementChild;
            Array.from(criteriaElement.children).forEach(item => {
                if ([value, ...removeNames].includes(item.textContent)) item.remove();
            });
            criteriaElement.classList.remove("fn__none");
            criteriaElement.querySelector(".b3-chip--current")?.classList.remove("b3-chip--current");
            criteriaElement.insertAdjacentHTML("beforeend", `<div data-type="set-criteria" class="b3-chip b3-chip--current b3-chip--middle b3-chip--pointer">${escapeHtml(criterion.name)}<svg class="b3-chip__close" data-type="remove-criteria"><use xlink:href="#iconClose"></use></svg></div>`);
            return true;
        });
        return;
    }
    config.removed = false;
    const criterion = config;
    criterion.name = value;
    removeCriterionData(criteriaData, [value]);
    criteriaData.push(Object.assign({}, criterion));
    window.siyuan.storage[Constants.LOCAL_SEARCHDATA] = Object.assign({}, config);
    setStorageVal(Constants.LOCAL_SEARCHDATA, window.siyuan.storage[Constants.LOCAL_SEARCHDATA]);
    fetchPost("/api/storage/setCriterion", {criterion}, () => {
        saveDialog.destroy();
        const criteriaElement = element.querySelector("#criteria").firstElementChild;
        criteriaElement.classList.remove("fn__none");
        criteriaElement.querySelector(".b3-chip--current")?.classList.remove("b3-chip--current");
        criteriaElement.insertAdjacentHTML("beforeend", `<div data-type="set-criteria" class="b3-chip b3-chip--current b3-chip--middle b3-chip--pointer">${escapeHtml(criterion.name)}<svg class="b3-chip__close" data-type="remove-criteria"><use xlink:href="#iconClose"></use></svg></div>`);
    });
};

export const saveCriterion = (config: Config.IUILayoutTabSearchConfig,
                              criteriaData: Config.IUILayoutTabSearchConfig[],
                              element: Element) => {
    if (isSensitiveSearchConfig(config)) {
        return;
    }
    const saveDialog = openInputDialog({
        titleIcon: "iconSave",
        title: window.siyuan.languages.saveCriterion,
        value: element.querySelector("#criteria .b3-chip--current")?.textContent || "",
        placeholder: window.siyuan.languages.memo,
        onConfirm: (inputValue, saveDialog) => {
            const inputElement = saveDialog.element.querySelector("input");
            const value = inputValue.trim();
            if (!value) {
                showMessage(window.siyuan.languages["_kernel"]["142"]);
                return;
            }
            if (isMobile()) {
                config.k = (document.querySelector("#toolbarSearch") as HTMLInputElement).value;
                config.r = (element.querySelector("#toolbarReplace") as HTMLInputElement).value;
            } else {
                config.k = (element.querySelector("#searchInput") as HTMLInputElement).value;
                config.r = (element.querySelector("#replaceInput") as HTMLInputElement).value;
            }
            const criteriaElement = element.querySelector("#criteria").firstElementChild;
            let hasSameName = "";
            let hasSameConfig = "";
            criteriaData.forEach(item => {
                if (item.name === value) {
                    hasSameName = item.name;
                }
                if (configIsSame(item, config)) {
                    hasSameConfig = item.name;
                }
            });
            inputElement.blur();
            if (hasSameName && !hasSameConfig) {
                confirmDialog({
                    titleIcon: "iconTriangleAlert",
                    title: window.siyuan.languages.confirm,
                    text: window.siyuan.languages.searchOverwrite,
                    confirm: () => {
                        if (isMobile()) {
                            saveCriterionData(config, criteriaData, element, value, saveDialog);
                            return;
                        }
                        Array.from(criteriaElement.children).forEach(item => {
                            if (item.textContent === value) {
                                item.remove();
                            }
                        });
                        removeCriterionData(criteriaData, [value]);
                        saveCriterionData(config, criteriaData, element, value, saveDialog);
                    },
                });
            } else if (hasSameName && hasSameConfig) {
                if (hasSameName === hasSameConfig) {
                    saveDialog.destroy();
                } else {
                    const removeName = hasSameName === value ? hasSameConfig : hasSameName;
                    confirmDialog({
                        titleIcon: "iconTrashcan",
                        title: window.siyuan.languages.confirm,
                        text: window.siyuan.languages.searchRemoveName.replace("${x}", () => escapeHtml(removeName)).replace("${y}", () => escapeHtml(value)),
                        confirm: () => {
                            if (isMobile()) {
                                saveCriterionData(config, criteriaData, element, value, saveDialog, [hasSameConfig, hasSameName]);
                                return;
                            }
                            Array.from(criteriaElement.children).forEach(item => {
                                if (item.textContent === hasSameConfig || item.textContent === hasSameName) {
                                    item.remove();
                                }
                            });
                            removeSearchCriterion(removeName);
                            removeCriterionData(criteriaData, [hasSameConfig, hasSameName]);
                            saveCriterionData(config, criteriaData, element, value, saveDialog);
                        },
                    });
                }
            } else if (!hasSameName && hasSameConfig) {
                confirmDialog({
                    titleIcon: "iconSave",
                    title: window.siyuan.languages.confirm,
                    text: window.siyuan.languages.searchUpdateName.replace("${x}", () => escapeHtml(hasSameConfig)).replace("${y}", () => escapeHtml(value)),
                    confirm: () => {
                        if (isMobile()) {
                            saveCriterionData(config, criteriaData, element, value, saveDialog, [hasSameConfig]);
                            return;
                        }
                        Array.from(criteriaElement.children).forEach(item => {
                            if (item.textContent === hasSameConfig) {
                                item.remove();
                            }
                        });
                        removeSearchCriterion(hasSameConfig);
                        removeCriterionData(criteriaData, [hasSameConfig]);
                        saveCriterionData(config, criteriaData, element, value, saveDialog);
                    },
                });
            } else {
                saveCriterionData(config, criteriaData, element, value, saveDialog);
            }
        },
    });
    saveDialog.element.setAttribute("data-key", Constants.DIALOG_SAVECRITERION);
};

export const moreMenu = async (config: Config.IUILayoutTabSearchConfig,
                               criteriaData: Config.IUILayoutTabSearchConfig[],
                               element: Element,
                               cb: () => void,
                               removeCriterion: () => void,
                               layoutMenu?: () => void) => {
    const capabilities = getSearchMethodCapabilities(config.method, config.group);
    if (!window.siyuan.menus.menu.element.classList.contains("fn__none") &&
        window.siyuan.menus.menu.element.getAttribute("data-name") === Constants.MENU_SEARCH_MORE) {
        window.siyuan.menus.menu.remove();
        return;
    }
    window.siyuan.menus.menu.remove();
    window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_SEARCH_MORE);
    if (!window.siyuan.isPublish && !window.siyuan.config?.readonly) {
        window.siyuan.menus.menu.append(new MenuItem({icon: "iconFilter", label: window.siyuan.languages.globalAttributes,
            click: async () => { const {searchGlobalAttributes} = await import("../attributes/search");
                await searchGlobalAttributes(config, element, cb); }}).element);
        window.siyuan.menus.menu.append(new MenuItem({icon: "iconEdit", label: window.siyuan.languages.globalBulkEdit,
            click: async () => { const {bulkGlobalAttributes} = await import("../attributes/search");
                await bulkGlobalAttributes(element); }}).element);
    }
    const updateSearch = () => {
        cb();
        window.siyuan.storage[Constants.LOCAL_SEARCHDATA] = resolvePersistedSearchConfig(
            config,
            window.siyuan.storage[Constants.LOCAL_SEARCHDATA],
            hasSearchConfigTemporaryPath(config),
        );
        setStorageVal(Constants.LOCAL_SEARCHDATA, window.siyuan.storage[Constants.LOCAL_SEARCHDATA]);
    };
    /// #if MOBILE
    window.siyuan.menus.menu.append(new MenuItem({
        iconHTML: "",
        label: window.siyuan.languages.listInvalidRefBlocks,
        click() {
            goUnRef();
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
    window.siyuan.menus.menu.append(new MenuItem(withSearchMethodAvailability({
        iconHTML: "",
        label: window.siyuan.languages.searchType,
        click() {
            filterMenu(config, () => {
                updateSearchResult(config, element, true);
            });
        }
    }, capabilities.filter)).element);
    window.siyuan.menus.menu.append(new MenuItem(withSearchMethodAvailability({
        iconHTML: "",
        label: window.siyuan.languages.replaceType,
        click() {
            replaceFilterMenu(config);
        }
    }, capabilities.replace)).element);
    const searchMethodSubmenu = [{
        icon: "iconExact",
        label: window.siyuan.languages.keyword,
        checked: config.method === 0,
        click() {
            config.method = 0;
            config.page = 1;
            updateSearchResult(config, element, true);
        }
    }, {
        icon: "iconQuote",
        label: window.siyuan.languages.querySyntax,
        checked: config.method === 1,
        click() {
            config.method = 1;
            config.page = 1;
            updateSearchResult(config, element, true);
        }
    }, {
        icon: "iconDatabase",
        label: "SQL",
        checked: config.method === 2,
        click() {
            config.method = 2;
            config.page = 1;
            updateSearchResult(config, element, true);
        }
    }, {
        icon: "iconRegex",
        label: window.siyuan.languages.regex,
        checked: config.method === 3,
        click() {
            config.method = 3;
            config.page = 1;
            updateSearchResult(config, element, true);
        }
    }];
    if (!isDisabledFeature("ai") && window.siyuan.config.ai.embedding.enabled) {
        searchMethodSubmenu.push({
            icon: "iconSparkles",
            label: window.siyuan.languages.semanticSearch,
            checked: config.method === 4,
            click() {
                config.method = 4;
                config.page = 1;
                updateSearchResult(config, element, true);
            }
        });
    }
    window.siyuan.menus.menu.append(new MenuItem({
        iconHTML: "",
        label: window.siyuan.languages.searchMethod,
        type: "submenu",
        submenu: searchMethodSubmenu
    }).element);
    /// #endif
    const sortMenu: IMenu[] = [{
        iconHTML: "",
        label: window.siyuan.languages.type,
        checked: config.sort === 0,
        click() {
            config.sort = 0;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.createdASC,
        checked: config.sort === 1,
        click() {
            config.sort = 1;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.createdDESC,
        checked: config.sort === 2,
        click() {
            config.sort = 2;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.modifiedASC,
        checked: config.sort === 3,
        click() {
            config.sort = 3;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.modifiedDESC,
        checked: config.sort === 4,
        click() {
            config.sort = 4;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.sortByRankAsc,
        checked: config.sort === 6,
        click() {
            config.sort = 6;
            updateSearch();
        }
    }, {
        iconHTML: "",
        label: window.siyuan.languages.sortByRankDesc,
        checked: config.sort === 7,
        click() {
            config.sort = 7;
            updateSearch();
        }
    }];
    if (config.group === 1) {
        sortMenu.push({
            iconHTML: "",
            label: window.siyuan.languages.sortByContent,
            checked: config.sort === 5,
            click() {
                config.sort = 5;
                updateSearch();
            }
        });
    }
    const sortValues = [0, 1, 2, 3, 4, 6, 7, 5];
    window.siyuan.menus.menu.append(new MenuItem(withSearchMethodAvailability({
        iconHTML: "",
        label: window.siyuan.languages.sort,
        type: "submenu",
        submenu: sortMenu.map((item, index) => withSearchMethodAvailability(item,
            isSearchSortAvailable(config.method, config.group, sortValues[index]))),
    }, capabilities.sort)).element);
    window.siyuan.menus.menu.append(new MenuItem(withSearchMethodAvailability({
        iconHTML: "",
        label: window.siyuan.languages.group,
        type: "submenu",
        submenu: [{
            iconHTML: "",
            label: window.siyuan.languages.noGroupBy,
            checked: config.group === 0,
            click() {
                if (isMobile()) {
                    element.querySelector('[data-type="expand"]').classList.add("fn__none");
                    element.querySelector('[data-type="contract"]').classList.add("fn__none");
                } else {
                    element.querySelector("#searchCollapse").parentElement.classList.add("fn__none");
                }
                config.group = 0;
                if (config.sort === 5) {
                    config.sort = 0;
                }
                updateSearch();
            }
        }, {
            iconHTML: "",
            label: window.siyuan.languages.groupByDoc,
            checked: config.group === 1,
            click() {
                if (isMobile()) {
                    element.querySelector('[data-type="expand"]').classList.remove("fn__none");
                    element.querySelector('[data-type="contract"]').classList.remove("fn__none");
                } else {
                    element.querySelector("#searchCollapse").parentElement.classList.remove("fn__none");
                }
                config.group = 1;
                updateSearch();
            }
        }].map(item => withSearchMethodAvailability(item, capabilities.group)),
    }, capabilities.group)).element);
    window.siyuan.menus.menu.append(new MenuItem({
        iconHTML: "",
        label: window.siyuan.languages.searchGroupState,
        type: "submenu",
        disabled: config.group !== 1 || !capabilities.group,
        submenu: [false, true].map(groupFolded => withSearchMethodAvailability({
            iconHTML: "",
            label: window.siyuan.languages[groupFolded ? "collapseByDefault" : "expandByDefault"],
            checked: Boolean(window.siyuan.config.search.groupFolded) === groupFolded,
            click() {
                void searchConfigApi.patch("groupFolded", groupFolded, () => cb());
            }
        }, config.group === 1 && capabilities.group)),
    }).element);
    if (layoutMenu) {
        layoutMenu();
    }
    /// #if MOBILE
    window.siyuan.menus.menu.append(new MenuItem({type: "separator"}).element);
    window.siyuan.menus.menu.append(new MenuItem({
        label: window.siyuan.languages.saveCriterion,
        iconHTML: "",
        click() {
            saveCriterion(config, criteriaData, element);
        }
    }).element);
    window.siyuan.menus.menu.append(new MenuItem({
        iconHTML: "",
        label: window.siyuan.languages.removeCriterion,
        click() {
            removeCriterion();
        }
    }).element);
    /// #endif
};

const configIsSame = (config: Config.IUILayoutTabSearchConfig, config2: Config.IUILayoutTabSearchConfig) => {
    if (config2.group === config.group && config2.hasReplace === config.hasReplace &&
        config2.k === config.k && config2.method === config.method && config2.r === config.r &&
        config2.sort === config.sort && objEquals(config2.types, config.types) &&
        objEquals({...getDefaultSubType(), ...config2.subTypes},
            {...getDefaultSubType(), ...config.subTypes}) && objEquals(config2.replaceTypes, config.replaceTypes) &&
        objEquals(config2.idPath, config.idPath)) {
        return true;
    }
    return false;
};

export const initCriteriaMenu = (element: HTMLElement, data: Config.IUILayoutTabSearchConfig[], config: Config.IUILayoutTabSearchConfig) => {
    fetchPost("/api/storage/getCriteria", {}, (response) => {
        let html = "";
        response.data?.forEach((criterion) => {
            if (!criterion) {
                return;
            }
            const defaults = getDefaultSubType();
            const item: Config.IUILayoutTabSearchConfig = {
                ...criterion,
                types: normalizeSearchTypes(criterion.types),
                subTypes: {
                    heading: {...defaults.heading, ...criterion.subTypes?.heading},
                    list: {...defaults.list, ...criterion.subTypes?.list},
                    listItem: {...defaults.listItem, ...criterion.subTypes?.listItem},
                },
            };
            data.push(item);
            let isSame = false;
            if (configIsSame(item, config)) {
                isSame = true;
            }
            html += `<div data-type="set-criteria" class="${isSame ? "b3-chip--current " : ""}b3-chip b3-chip--middle b3-chip--pointer">${escapeHtml(item.name)}<svg class="b3-chip__close" data-type="remove-criteria"><use xlink:href="#iconClose"></use></svg></div>`;
        });
        /// #if MOBILE
        element.innerHTML = `<div class="b3-chips${html ? "" : " fn__none"}">
    ${html}
</div>`;
        /// #else
        element.innerHTML = `<div class="b3-chips${html ? "" : " fn__none"}">
    ${html}
</div>
<span class="fn__flex-1"></span>
<button data-type="saveCriterion" class="b3-button b3-button--small b3-button--text fn__flex-center">${window.siyuan.languages.saveCriterion}</button>
<span class="fn__space"></span>
<button data-type="removeCriterion" aria-label="${window.siyuan.languages.useCriterion}" class="ariaLabel b3-button b3-button--small b3-button--neutral fn__flex-center fn__flex-shrink" data-position="9south">${window.siyuan.languages.removeCriterion}</button>
<span class="fn__space"></span>`;
        /// #endif
    });
};

export const getKeysByLiElement = (element: HTMLElement) => {
    const keys: string[] = [];
    element.querySelectorAll(".b3-list-item__text mark").forEach(item => {
        keys.push(item.textContent);
    });
    if (keys.length === 0) {
        element.querySelectorAll(".b3-list-item__meta mark").forEach(item => {
            keys.push(item.textContent);
        });
    }
    return [...new Set(keys)];
};

export const getKeyByLiElement = (element: HTMLElement) => {
    return getKeysByLiElement(element).join(" ");
};
