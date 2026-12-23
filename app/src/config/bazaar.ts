import {confirmDialog} from "../dialog/confirmDialog";
import {config as configApi} from "./util/configApi";
import {showMessage} from "../dialog/message";
import {fetchPost} from "../util/fetch";
import {ContractFormData} from "../util/contractFormData";
import type {APIPOSTRoutes} from "../types/api";
import {highlightRender} from "../protyle/render/highlightRender";
import {isInIOS} from "../protyle/util/compatibility";
import {Constants} from "../constants";
import {getFrontend, isBrowser, isMobile} from "../util/functions";
import {getHostCapabilities} from "../util/hostCapabilities";
import {hasPluginSetting, Plugin} from "../plugin";
import type {App} from "../index";
import {escapeAttr, escapeHtml} from "../util/escape";
import {formatCount} from "../util/number";
import {loadPlugin, unloadPlugin} from "../plugin/loader";
import {subscribeGlobalPluginState} from "../plugin/globalState";
import {getSettingsWindowHost} from "./setting/windowContext";
import {switchSettingPanelSubTab} from "./setting/mount";
import {isThemeFrontendSupported} from "../util/themeCompatibility";
import {
    applyBazaarPackageDeprecation,
    getBazaarBackendSystemLabels,
    getBazaarCompatibilityData,
    getBazaarCompatibilityFieldVisibility,
    getBazaarDeprecationChoices,
    getBazaarDeprecationData,
    getBazaarFrontendLabels,
    getBazaarFundingItems,
    getBazaarKernelSystemLabels,
    getBazaarPackageInvalidLanguageKey,
    getBazaarThemeModeLabels,
    isBazaarPackageEnableDisabled,
    isBazaarPackageRatingLoaded,
    isBazaarPluginEnabledInPublish,
    sortBazaarPackages,
} from "../util/bazaarPackage";
import {BAZAAR_README_SANITIZE_OPTIONS} from "./bazaarReadmeSanitize";
import {hasDataTransferFiles} from "../protyle/upload/localDropFiles";
import {
    BAZAAR_PACKAGE_CONFIG,
    BAZAAR_PACKAGE_TYPES,
    isBazaarPackageType,
} from "./bazaar/packageConfig";
import {genBazaarPackagePanelHTML} from "./bazaar/html";
import {filterBazaarPackagesByCompatibility} from "./bazaar/filters";
import {bindBazaarEvents} from "./bazaar/events";
import {closeBazaarFilterMenu, refreshBazaarFilterMenu} from "./bazaar/filterMenu";
import {getBazaarBatchUpdate, renderBazaarInstall} from "./bazaar/installTask";
import {bazaarConfigApi} from "./bazaar/runtime";
import {isBazaarBatchUpdateExcluded} from "./bazaar/batchUpdatePreference";
import {
    bindRatingUserChange,
    genCardRatingHTML,
    genRatePackageActionHTML,
    genReadmeRatingHTML,
    getRatingKey,
    loadDownloadedRatings,
    loadDownloadedUserRatings,
    loadReadmeRating,
    loadUpdatedRatings,
    refreshVisibleRatingUI,
    syncRatingUser,
} from "./bazaar/rating";
import {
    filterBazaarPackagesByThemeMode,
    getNextBazaarCardBatch,
} from "./bazaar/batchRenderer";

interface IBazaarMountSnapshot {
    element: HTMLElement;
    generation: number;
    requestID?: number;
}

interface IBazaarCardRenderState {
    container: Element;
    panel: HTMLElement;
    cardsElement: HTMLElement;
    packages: IBazaarItem[];
    bazaarType: TBazaarType;
    cursor: number;
    active: boolean;
    mount: IBazaarMountSnapshot;
    observer?: IntersectionObserver;
    scrollHandler?: () => void;
    frameID?: number;
}

/** 集市 Tab 挂载（面板页，不走注册表渲染） */
export const mountBazaarTab = (root: HTMLElement, keywords?: string, app?: App) => {
    if (isMobile()) {
        root.classList.add("config--mobile");
    }
    const isEmpty = root.innerHTML === "";
    bazaar._activateMount(root, isEmpty);
    if (isEmpty) {
        root.innerHTML = bazaar.genHTML();
        if (app) {
            bazaar.bindEvent(app);
        }
    }
    if (syncRatingUser(bazaar)) {
        refreshVisibleRatingUI(bazaar);
    }
    if (keywords) {
        switchSettingPanelSubTab(root, keywords, [
            {type: "downloaded", label: window.siyuan.languages.downloaded},
            {type: "plugin", label: window.siyuan.languages.plugin},
            {type: "theme", label: window.siyuan.languages.theme},
            {type: "icon", label: window.siyuan.languages.icon},
            {type: "template", label: window.siyuan.languages.template},
            {type: "widget", label: window.siyuan.languages.widget},
        ]);
    }
};

/** 释放集市 Tab 挂载状态 */
export const unmountBazaarTab = (root: HTMLElement) => {
    if (bazaar.element === root) {
        bazaar._invalidateMount();
    }
};

/**
 * 渲染集市 README
 */
export const renderReadme = (bazaarType: TBazaarType, from: "downloaded" | "updated" | "bazaar", data: IBazaarItem) => {
    if (bazaar.element == null || data.invalidReason) return;
    bazaar._renderReadme(bazaarType, from, data);
};

export const bazaar = {
    element: undefined as HTMLElement,
    _mountGeneration: 0,
    _bazaarRequestIDs: new Map<TBazaarType, number>(),
    _updateState: "idle" as "idle" | "loading" | "loaded" | "error",
    _updateRequestID: 0,
    _downloadedRequest: undefined as Promise<void> | undefined,
    _detailRequestIDs: new Map<string, number>(),
    _localPackageUploading: false,
    _pluginEnablePending: new Set<string>(),
    _downloadedPluginsReady: false,
    _pluginGlobalRequestPending: false,
    _pluginGlobalLifecyclePending: false,
    _pluginGlobalRequestID: 0,
    _lastGlobalPluginSettledRevision: -1,
    _globalPluginStateUnsubscribe: undefined as (() => void) | undefined,
    _ratingUserID: "",
    _ratingUserChangeHandler: undefined as (() => void) | undefined,
    _bazaarCardRenderStates: new Map<Element, IBazaarCardRenderState>(),
    _activateMount(element: HTMLElement, force = false) {
        if (!force && this.element === element) {
            return;
        }
        this._invalidateMount();
        this.element = element;
    },
    _invalidateMount() {
        closeBazaarFilterMenu(this.element);
        Array.from(this._bazaarCardRenderStates.keys()).forEach((container) => {
            this._disposeBazaarCardRender(container);
        });
        this._mountGeneration++;
        this._updateRequestID++;
        this._downloadedRequest = undefined;
        this._detailRequestIDs.clear();
        this._pluginGlobalRequestID++;
        this._downloadedPluginsReady = false;
        this._pluginGlobalRequestPending = false;
        this._pluginGlobalLifecyclePending = false;
        this._lastGlobalPluginSettledRevision = -1;
        this._globalPluginStateUnsubscribe?.();
        this._globalPluginStateUnsubscribe = undefined;
        this._data.deprecationMetadata.clear();
        this._data.deprecationTypesLoaded.clear();
        this._data.deprecationTypesLoading.clear();
        if (this._ratingUserChangeHandler) {
            window.removeEventListener("siyuan-login-success", this._ratingUserChangeHandler);
            this._ratingUserChangeHandler = undefined;
        }
    },
    _captureMount(): IBazaarMountSnapshot {
        return {
            element: this.element,
            generation: this._mountGeneration,
        };
    },
    _beginBazaarRequest(bazaarType: TBazaarType, mount = this._captureMount()): IBazaarMountSnapshot {
        if (!this._isMountCurrent(mount)) {
            return mount;
        }
        const requestID = (this._bazaarRequestIDs.get(bazaarType) || 0) + 1;
        this._bazaarRequestIDs.set(bazaarType, requestID);
        return {
            ...mount,
            requestID,
        };
    },
    _isMountCurrent(mount: IBazaarMountSnapshot) {
        return mount.element === this.element && mount.generation === this._mountGeneration;
    },
    _isBazaarRequestCurrent(bazaarType: TBazaarType, mount: IBazaarMountSnapshot) {
        return this._isMountCurrent(mount) && (mount.requestID === undefined ||
            this._bazaarRequestIDs.get(bazaarType) === mount.requestID);
    },
    async refreshPackages(types: TBazaarType[], app: App) {
        if (!this.element?.isConnected || !window.siyuan.config.bazaar.trust) return;
        const mount = this._captureMount();
        const currentSide = this.element.querySelector("#configBazaarReadme.config__view--show .item__side");
        const currentDetailKey = currentSide && this._getDetailKey(
            currentSide.getAttribute("data-package-type") as TBazaarType, currentSide.getAttribute("data-name"));
        // 清除隐藏详情的操作数据；当前详情保留到新请求成功，避免网络失败时丢失界面。
        for (const key of this._data.details.keys()) {
            if (key !== currentDetailKey && types.some(type => key.startsWith(type + ":"))) {
                this._data.details.delete(key);
            }
        }
        for (const [key, requestID] of this._detailRequestIDs) {
            if (types.some(type => key.startsWith(type + ":"))) this._detailRequestIDs.set(key, requestID + 1);
        }
        // 等待当前列表请求结束，确保变更通知不会被加载标记吞掉。
        while (this._downloadedRequest) {
            await this._downloadedRequest;
            if (!this._isMountCurrent(mount)) return;
        }
        const requests: Promise<void>[] = [];
        types.forEach(type => {
            const downloaded = this._genMyHTML(type, app, true, false);
            if (downloaded) requests.push(downloaded);
            const panel = this.element.querySelector(`#${BAZAAR_PACKAGE_CONFIG[type].panelID}`)?.parentElement;
            if (panel?.getAttribute("data-init") === "true") {
                requests.push(this._reloadBazaarType(type, true));
            }
        });
        requests.push(this._checkUpdate(true, true));
        await Promise.all(requests);
        if (!this._isMountCurrent(mount) || !this.element.isConnected) return;
        const side = this.element.querySelector("#configBazaarReadme.config__view--show .item__side");
        const type = side?.getAttribute("data-package-type") as TBazaarType;
        if (types.includes(type)) {
            await this._refreshReadmeDetail(type, side.getAttribute("data-name"));
        }
    },
    _syncPluginGlobalSwitch() {
        const switchElement = this.element?.querySelector('[data-type="plugins-enable"]') as HTMLInputElement;
        if (!switchElement) {
            return;
        }
        const petalDisabled = this._pluginGlobalRequestPending ?
            !switchElement.checked : window.siyuan.config.bazaar.petalDisabled;
        if (!this._pluginGlobalRequestPending) {
            switchElement.checked = !petalDisabled;
        }
        switchElement.disabled = !this._downloadedPluginsReady || this._pluginGlobalRequestPending ||
            this._pluginGlobalLifecyclePending;
        switchElement.setAttribute("aria-label", window.siyuan.languages[petalDisabled ? "enable" : "disableAll"]);
    },
    genHTML() {
        if (!window.siyuan.config.bazaar.trust) {
            return `<div class="config-bazaar__trust fn__flex-column" style="margin: 0 48px;">
<div class="fn__flex-1"></div>
<div class="b3-label">
    <div>${window.siyuan.languages.bazaarTrust}</div>
    <div class="fn__hr--b"></div>
    <div>${window.siyuan.languages.bazaarTrust3}</div>
</div>
<div class="fn__flex b3-label">
    <svg class="b3-label__icon"><use xlink:href="#iconEye"></use></svg>
    <div>
        ${window.siyuan.languages.bazaarTrustCodeReview}
        <div class="b3-label__text">${window.siyuan.languages.bazaarTrustCodeReviewTip}</div>
    </div>
</div>
<div class="fn__flex b3-label">
    <svg class="b3-label__icon"><use xlink:href="#iconGithub"></use></svg>
    <div>
        ${window.siyuan.languages.bazaarTrustOpenSource}
        <div class="b3-label__text">${window.siyuan.languages.bazaarTrustOpenSourceTip}</div>
    </div>
</div>
<div class="fn__flex b3-label">
    <svg class="b3-label__icon"><use xlink:href="#iconUsers"></use></svg>
    <div>
        ${window.siyuan.languages.bazaarCommunityReview}
        <div class="b3-label__text">${window.siyuan.languages.bazaarPeerReviewTip}</div>
    </div>
</div>
<div class="fn__flex b3-label">
    <svg class="b3-label__icon"><use xlink:href="#iconInfo"></use></svg>
    <div>
        ${window.siyuan.languages.bazaarUserReport}
        <div class="b3-label__text">${window.siyuan.languages.bazaarUserReportTip}</div>
    </div>
</div>
<div class="b3-label b3-label--noborder">
    <div>${window.siyuan.languages.bazaarTrust1}</div>
    <div class="fn__hr--b"></div>
    <div>${window.siyuan.languages.bazaarTrust2}</div>
</div>
<div class="ft__center b3-label b3-label--noborder">
    <button class="b3-button fn__size200">${window.siyuan.languages.trust}</button>
</div>
<div class="fn__flex-1"></div>
</div>`;
        }
        const localSort = window.siyuan.storage[Constants.LOCAL_BAZAAR];
        const loadingHTML = `<div style="height: ${bazaar.element.clientHeight - 160}px;display: flex;align-items: center;justify-content: center;"><span class="b3-loading" aria-hidden="true"></span></div>`;
        return `<div class="config-bazaar fn__flex-column" style="height: 100%">
<div class="config-bazaar__main fn__flex-column fn__flex-1">
<div class="config-bazaar__drop fn__none">
    <svg><use xlink:href="#iconUpload"></use></svg>
    <div>${window.siyuan.languages.dropLocalBazaarPackage}</div>
</div>
<div class="layout-tab-bar fn__flex">
    <div data-type="downloaded" class="item item--full item--focus"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.downloaded}</span><span class="fn__flex-1"></span></div>
    <div data-type="plugin" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.plugin}</span><span class="fn__flex-1"></span></div>
    <div data-type="theme" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.theme}</span><span class="fn__flex-1"></span></div>
    <div data-type="icon" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.icon}</span><span class="fn__flex-1"></span></div>
    <div data-type="template" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.template}</span><span class="fn__flex-1"></span></div>
    <div data-type="widget" class="item item--full"><span class="fn__flex-1"></span><span class="item__text">${window.siyuan.languages.widget}</span><span class="fn__flex-1"></span></div>
</div>
<div class="fn__flex-1">
    <div class="config-bazaar__panel" data-type="downloaded" data-init="true">
        <div class="fn__flex config-bazaar__title config-bazaar__title--downloaded">
            <div class="fn__flex config-bazaar__tabs">
                <button data-type="myUpdate" class="b3-button b3-button--outline config-bazaar__update-tab">${window.siyuan.languages.update}<span data-type="update-tab-count" class="config-bazaar__update-count fn__none"></span></button>
                <button data-type="myPlugin" class="b3-button">${window.siyuan.languages.plugin}</button>
                <button data-type="myTheme" class="b3-button b3-button--outline">${window.siyuan.languages.theme}</button>
                <button data-type="myIcon" class="b3-button b3-button--outline">${window.siyuan.languages.icon}</button>
                <button data-type="myTemplate" class="b3-button b3-button--outline">${window.siyuan.languages.template}</button>
                <button data-type="myWidget" class="b3-button b3-button--outline">${window.siyuan.languages.widget}</button>
            </div>
            <div class="fn__flex config-bazaar__tools">
                <div class="fn__flex config-bazaar__sort">
                    <svg class="svg ft__on-surface fn__flex-center"><use xlink:href="#iconSort"></use></svg>
                    <select class="b3-select" data-type="downloaded-sort">
                        <option ${localSort.downloadedPlugin === "0" ? "selected" : ""} value="0">${window.siyuan.languages.sortDefault}</option>
                        <option ${localSort.downloadedPlugin === "1" ? "selected" : ""} value="1">${window.siyuan.languages.sortByInstallTimeDesc}</option>
                        <option ${localSort.downloadedPlugin === "2" ? "selected" : ""} value="2">${window.siyuan.languages.sortByInstallTimeAsc}</option>
                        <option ${localSort.downloadedPlugin === "3" ? "selected" : ""} value="3">${window.siyuan.languages.sortByUpdateTimeDesc}</option>
                        <option ${localSort.downloadedPlugin === "4" ? "selected" : ""} value="4">${window.siyuan.languages.sortByUpdateTimeAsc}</option>
                        <option ${localSort.downloadedPlugin === "5" ? "selected" : ""} data-plugin-only="true" value="5">${window.siyuan.languages.sortByEnabledFirst}</option>
                        <option ${localSort.downloadedPlugin === "6" ? "selected" : ""} data-plugin-only="true" value="6">${window.siyuan.languages.sortByDisabledFirst}</option>
                        <option ${localSort.downloadedPlugin === "7" ? "selected" : ""} data-plugin-only="true" value="7">${window.siyuan.languages.customSort}</option>
                    </select>
                </div>
                <input spellcheck="false" data-type="downloaded-filter" class="b3-text-field config-bazaar__filter" placeholder="${escapeAttr(window.siyuan.languages.searchPlaceholder)}">
                <div class="fn__flex config-bazaar__actions">
                    <label class="block__icon block__icon--show config-bazaar__local-package ariaLabel" data-type="install-local-package" data-position="north" aria-label="${window.siyuan.languages.installLocalBazaarPackage}">
                        <svg class="b3-button__icon"><use xlink:href="#iconUpload"></use></svg>
                        <input class="b3-form__upload" data-type="local-package-file" type="file" accept=".zip,application/zip">
                    </label>
                    <button class="b3-button fn__none" data-type="install-all">${window.siyuan.languages.updateAll}</button>
                    <input ${window.siyuan.config.bazaar.petalDisabled ? "" : " checked"} data-type="plugins-enable" data-position="north" type="checkbox" class="b3-switch fn__flex-center ariaLabel" aria-label="${window.siyuan.languages[window.siyuan.config.bazaar.petalDisabled ? "enable" : "disableAll"]}" disabled>
                    <div class="counter counter--bg fn__none fn__flex-center ariaLabel" data-position="north" aria-label="${window.siyuan.languages.total}"></div>
                </div>
            </div>
        </div>
        <div id="configBazaarDownloaded" class="config-bazaar__content b3-cards b3-cards--nowrap">
            ${loadingHTML}
        </div>
    </div>
    ${genBazaarPackagePanelHTML("themes", localSort.theme, loadingHTML)}
    ${genBazaarPackagePanelHTML("templates", localSort.template, loadingHTML)}
    ${genBazaarPackagePanelHTML("plugins", localSort.plugin, loadingHTML)}
    ${genBazaarPackagePanelHTML("icons", localSort.icon, loadingHTML)}
    ${genBazaarPackagePanelHTML("widgets", localSort.widget, loadingHTML)}
</div>
</div>
<div id="configBazaarReadme" class="config-bazaar__readme config__view"></div>
</div>`;
    },
    _genFundingHTML(funding: string, reserveSpace = true): string {
        if (!funding || isInIOS()) {
            return "";
        }
        const space = reserveSpace ? '<span class="fn__space--small"></span>' : "";
        try {
            const url = new URL(funding);
            if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
                throw new Error("not an allowed URL protocol");
            }
            return `${space}<a target="_blank" href="${escapeAttr(funding)}" class="block__icon block__icon--show ariaLabel" data-position="north" aria-label="${window.siyuan.languages.sponsor} ${escapeAttr(funding)}"><svg class="ft__pink"><use xlink:href="#iconHeart"></use></svg></a>`;
        } catch (e) {
            return `${space}<span data-type="copy-funding" data-funding="${escapeAttr(funding)}" class="block__icon block__icon--show ariaLabel" data-position="north" aria-label="${window.siyuan.languages.sponsor} ${escapeAttr(funding)}"><svg class="ft__pink"><use xlink:href="#iconHeart"></use></svg></span>`;
        }
    },
    _genReadmeFundingRow(resourceData: IBazaarItem): string {
        if (isInIOS()) {
            return "";
        }
        const fundingItems = getBazaarFundingItems(resourceData.funding);
        if (fundingItems.length === 0 && resourceData.preferredFunding) {
            fundingItems.push({url: resourceData.preferredFunding});
        }
        return bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarFunding,
            fundingItems.map((item) => bazaar._genReadmeFundingHTML(item)).join("<br>"), true);
    },
    _genReadmeFundingHTML(funding: {url: string, label?: string}): string {
        try {
            const url = new URL(funding.url);
            if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
                throw new Error("not an allowed URL protocol");
            }
            const displayFunding = funding.label?.trim() || url.host || url.pathname || funding.url;
            return `<a target="_blank" href="${escapeAttr(funding.url)}" title="${escapeAttr(funding.url)}" class="item__meta-funding">${escapeHtml(displayFunding)}</a>`;
        } catch (e) {
            const displayFunding = funding.label?.trim() || funding.url;
            return `<span data-type="copy-funding" data-funding="${escapeAttr(funding.url)}" title="${escapeAttr(funding.url)}" class="item__meta-funding ft__primary fn__pointer">${escapeHtml(displayFunding)}</span>`;
        }
    },
    _genPackageIconHTML(iconURL: string, detail = false): string {
        // 图标缺失或加载失败时显示同尺寸的集市图标，避免切换时改变布局
        const bazaarIconHTML = (hidden: boolean) => {
            const placeholderStyle = hidden ? " style=\"display: none\"" : "";
            return detail ?
                `<svg class="item__img item__img--placeholder"${placeholderStyle}><use xlink:href="#iconBazaar"></use></svg>` :
                `<span${placeholderStyle}><svg class="b3-card__icon"><use xlink:href="#iconBazaar"></use></svg></span>`;
        };
        if (!iconURL) {
            return bazaarIconHTML(false);
        }
        const className = detail ? " class=\"item__img\"" : "";
        const onIconError = "this.onerror=null;this.style.display='none';this.nextElementSibling.style.display=''";
        return `<img${className} src="${escapeAttr(iconURL)}" loading="lazy" onerror="${onIconError}">${bazaarIconHTML(true)}`;
    },
    _genIncompatibleChipHTML(item: IBazaarItem, source: "installed" | "bazaar", bazaarType: TBazaarType) {
        const incompatible = bazaarType === "themes" ?
            !isThemeFrontendSupported(item.frontends, getFrontend()) :
            source === "installed" ? item.installedIncompatible : item.bazaarIncompatible;
        if (!incompatible) {
            return "";
        }
        const tooltip = bazaarType === "themes" ? "" :
            ` data-position="north" aria-label="${window.siyuan.languages.incompatiblePluginTip}"`;
        const tooltipClass = bazaarType === "themes" ? "" : " ariaLabel";
        return `<span class="fn__space"></span><span${tooltip} class="fn__flex-center${tooltipClass} b3-chip b3-chip--error b3-chip--small">${window.siyuan.languages.incompatible}</span>`;
    },
    _genInstalledPluginVersionTip(item: IBazaarItem | undefined, bazaarType: TBazaarType) {
        return bazaarType === "plugins" && item?.disallowInstall ?
            window.siyuan.languages.bazaarNeedVersion.replace("${x}", item.minAppVersion) : "";
    },
    _genInstalledPluginSwitchHTML(item: IBazaarItem) {
        return `<span class="fn__space"></span><span class="fn__space"></span>
<input class="ariaLabel b3-switch fn__flex-center" type="checkbox" data-type="plugin-enable" data-position="north"
aria-label="${escapeAttr(window.siyuan.languages[item.enabled ? "disable" : "enable"])}"${item.enabled ? " checked" : ""}${isBazaarPackageEnableDisabled("plugins", item) ? " disabled" : ""}>`;
    },
    _genDeprecatedChipHTML(item: IBazaarItem, reserveSpace = true) {
        if (!item.deprecated) {
            return "";
        }
        const space = reserveSpace ? '<span class="fn__space"></span>' : "";
        const tip = item.preferredDeprecatedReason || window.siyuan.languages.bazaarDeprecatedTip;
        return `${space}<span data-position="north" aria-label="${escapeAttr(tip)}" class="fn__flex-center ariaLabel b3-chip b3-chip--warning b3-chip--small">${escapeHtml(window.siyuan.languages.bazaarDeprecated)}</span>`;
    },
    _genDeprecatedDetailHTML(item: IBazaarItem, bazaarType: TBazaarType) {
        if (!item.deprecated) {
            return "";
        }
        const reason = item.preferredDeprecatedReason || window.siyuan.languages.bazaarDeprecatedTip;
        const choices = getBazaarDeprecationChoices(item);
        // 跨类型替代包需标明目标类型，同类型在同类标签页中不必重复
        const choicesHTML = choices.map((choice) => {
            const typeLabel = choice.packageType === bazaarType ? "" :
                `<span class="config-bazaar__deprecated-type">${escapeHtml(window.siyuan.languages[BAZAAR_PACKAGE_CONFIG[choice.packageType].languageKey])}</span>`;
            return `<button type="button" data-type="bazaar-alternative" data-package-type="${choice.packageType}" data-package-name="${escapeAttr(choice.name)}" class="b3-chip b3-chip--small b3-chip--pointer config-bazaar__deprecated-button">${escapeHtml(choice.name)}${typeLabel}</button>`;
        }).join("");
        return `<section class="config-bazaar__deprecated">
    <div class="config-bazaar__deprecated-title">${escapeHtml(window.siyuan.languages.bazaarDeprecated)}</div>
    <div class="config-bazaar__deprecated-reason">${escapeHtml(reason)}</div>
    ${choicesHTML ? `<div class="config-bazaar__deprecated-alternatives">
        <span class="config-bazaar__deprecated-label">${window.siyuan.languages.bazaarAlternatives}</span>
        <div class="config-bazaar__deprecated-list">${choicesHTML}</div>
    </div>` : ""}
</section>`;
    },
    _genPluginDragHTML(bazaarType: TBazaarType) {
        if (bazaarType !== "plugins") return "";
        return `<button type="button" draggable="true" class="block__icon block__icon--tap config-bazaar__drag ariaLabel" data-position="north" aria-label="${window.siyuan.languages.customSort}" aria-keyshortcuts="ArrowUp ArrowDown"><svg><use xlink:href="#iconDrag"></use></svg></button>`;
    },
    _genInvalidDownloadedCardHTML(item: IBazaarItem, bazaarType: TBazaarType) {
        const tip = window.siyuan.languages[getBazaarPackageInvalidLanguageKey(item.invalidReason)];
        return `<div data-name="${escapeAttr(item.name)}" data-package-type="${bazaarType}" data-package-source="downloaded" class="b3-card">
    ${bazaar._genPluginDragHTML(bazaarType)}
    <div class="b3-card__img">${bazaar._genPackageIconHTML("")}</div>
    <div class="fn__flex-1 fn__flex-column">
        <div class="b3-card__info b3-card__info--left fn__flex-1">${escapeHtml(item.name)}</div>
    </div>
    <div class="b3-card__actions b3-card__actions--right">
        <span data-position="north" aria-label="${escapeAttr(tip)}" class="fn__flex-center ariaLabel b3-chip b3-chip--error b3-chip--small">${window.siyuan.languages.bazaarPackageInvalid}</span>
        <span data-position="north" class="ariaLabel block__icon block__icon--show" data-type="uninstall" aria-label="${window.siyuan.languages.uninstall}">
            <svg><use xlink:href="#iconTrashcan"></use></svg>
        </span>
        <span data-position="north" class="ariaLabel block__icon block__icon--show${isBrowser() || !getHostCapabilities().localFileSystem ? " fn__none" : ""}" data-type="open" aria-label="${window.siyuan.languages.showInFolder}">
            <svg><use xlink:href="#iconFolder"></use></svg>
        </span>
        ${bazaar._genOpenStorageHTML(item, bazaarType)}
    </div>
</div>`;
    },
    _genOpenStorageHTML(item: IBazaarItem, bazaarType: TBazaarType) {
        if (bazaarType !== "plugins" || !item.hasStorageData) {
            return "";
        }
        return `<span data-position="north" class="ariaLabel block__icon block__icon--show${isBrowser() || !getHostCapabilities().localFileSystem ? " fn__none" : ""}" data-type="open-storage" aria-label="${window.siyuan.languages.openStorageLocation}">
    <svg><use xlink:href="#iconDatabase"></use></svg>
</span>`;
    },
    _getDetailKey(bazaarType: TBazaarType, packageName: string) {
        return `${bazaarType}:${packageName}`;
    },
    _getPackageDetail(bazaarType: TBazaarType, packageName: string) {
        return bazaar._data.details.get(bazaar._getDetailKey(bazaarType, packageName));
    },
    _setPackageDetail(bazaarType: TBazaarType, packageName: string, detail: IBazaarPackageDetail) {
        bazaar._data.details.set(bazaar._getDetailKey(bazaarType, packageName), detail);
    },
    _fetchPackageDetail(bazaarType: TBazaarType, packageName: string, callback: (detail: IBazaarPackageDetail) => void) {
        const mount = bazaar._captureMount();
        const key = this._getDetailKey(bazaarType, packageName);
        const requestID = (this._detailRequestIDs.get(key) || 0) + 1;
        this._detailRequestIDs.set(key, requestID);
        return fetchPost("/api/bazaar/getBazaarPackage", {
            packageType: bazaarType,
            packageName,
            frontend: getFrontend(),
        }, response => {
            if (!bazaar._isMountCurrent(mount) || bazaar._detailRequestIDs.get(key) !== requestID) {
                return;
            }
            if (response.code !== 0 || !response.data) {
                callback(bazaar._getPackageDetail(bazaarType, packageName) || {});
                return;
            }
            const detail = response.data;
            bazaar._setPackageDetail(bazaarType, packageName, detail);
            callback(detail);
        }, undefined, undefined, undefined, 30000);
    },
    _openBazaarAlternative(bazaarType: TBazaarType, packageName: string) {
        const detail = bazaar._getPackageDetail(bazaarType, packageName);
        const cached = detail?.available || bazaar._data[bazaarType].find((item) => item.name === packageName) ||
            bazaar._data.deprecationMetadata.get(bazaarType)?.get(packageName);
        if (cached) {
            bazaar._renderReadme(bazaarType, "bazaar", cached, detail);
            return;
        }
        bazaar._fetchPackageDetail(bazaarType, packageName, (packageDetail) => {
            if (packageDetail.available) {
                bazaar._renderReadme(bazaarType, "bazaar", packageDetail.available, packageDetail);
                return;
            }
            showMessage(window.siyuan.languages.bazaarPackageNotFound.replace("${name}", escapeHtml(packageName)));
        });
    },
    _genReadmeMetaRow(label: string, value: string, valueHTML = false) {
        if (!value) {
            return "";
        }
        return `<div class="item__meta-row">
    <span>${escapeHtml(label)}</span>
    <span>${valueHTML ? value : escapeHtml(value)}</span>
</div>`;
    },
    _genReadmeChips(values: string[], plainAll = false) {
        if (plainAll && values.length === 1 && values[0] === window.siyuan.languages.all) {
            return escapeHtml(values[0]);
        }
        return values.map((value) => `<span class="b3-chip b3-chip--small">${escapeHtml(value)}</span>`).join("");
    },
    _genReadmeKeywords(values: string[]) {
        const visibleCount = 5;
        const chips = values.map((value, index) => `<span${index >= visibleCount ? " data-keyword-hidden" : ""} class="b3-chip b3-chip--small${index >= visibleCount ? " fn__none" : ""}">${escapeHtml(value)}</span>`).join("");
        if (values.length <= visibleCount) {
            return chips;
        }
        return `${chips}<button type="button" data-type="keywords-expand" data-position="north" aria-label="${escapeAttr(window.siyuan.languages.showMore)}" class="item__keywords-more b3-chip b3-chip--small b3-chip--hover ariaLabel">...</button>`;
    },
    _genReadmeActionsHTML(bazaarType: TBazaarType, installed?: IBazaarItem, available?: IBazaarItem) {
        if (!installed) {
            if (!available || available.installed) {
                return "";
            }
            return `<button ${available.disallowInstall ? `disabled aria-label="${bazaar._genInstallButtonAriaLabel(available, bazaarType)}" data-position="north"` : ""} class="b3-button ariaLabel fn__block" data-type="install">${window.siyuan.languages.download}</button>`;
        }

        let primaryAction = "";
        const enableDisabled = isBazaarPackageEnableDisabled(bazaarType, installed) ? " disabled" : "";
        if (bazaarType === "plugins") {
            primaryAction = `<button${enableDisabled} class="b3-button fn__block" data-type="${installed.enabled ? "package-disable" : "package-enable"}">${installed.enabled ? window.siyuan.languages.disable : window.siyuan.languages.enable}</button>`;
        } else if (["themes", "icons"].includes(bazaarType)) {
            primaryAction = `<button${enableDisabled} class="b3-button fn__block" data-type="${installed.current ? "package-disable" : "package-enable"}">${installed.current ? window.siyuan.languages.disable : window.siyuan.languages.use}</button>`;
        }

        return `${primaryAction}
${primaryAction ? '<div class="fn__hr"></div>' : ""}
<button class="b3-button b3-button--remove fn__block" data-type="uninstall">${window.siyuan.languages.uninstall}</button>`;
    },
    _genCardHTML(item: IBazaarItem, bazaarType: TBazaarType) {
        const showSwitch = item.installed && !item.current && ["icons", "themes"].includes(bazaarType);
        const showDisable = item.installed && item.current && ["icons", "themes"].includes(bazaarType);
        return `<div data-name="${escapeAttr(item.name)}" data-package-type="${bazaarType}" data-package-source="bazaar" class="b3-card${item.current ? " b3-card--current" : ""}">
    <div class="b3-card__img">
        ${bazaar._genPackageIconHTML(item.iconURL)}
    </div>
    <div class="fn__flex-1 fn__flex-column">
        <div class="b3-card__info fn__flex-1">
            ${escapeHtml(item.preferredName)}
            <div class="b3-card__desc" title="${escapeAttr(item.preferredDesc)}">
                ${escapeHtml(item.preferredDesc)}
            </div>
        </div>
        <div class="b3-card__actions">
            <span class="block__icon block__icon--show block__icon--text">
                <svg><use xlink:href="#iconDownload"></use></svg>
                <span class="fn__space--small"></span>
                ${formatCount(item.downloads)}
            </span>
            ${genCardRatingHTML(item,
                isBazaarPackageRatingLoaded("bazaar", false, item.ratingAvailable))}
            <span class="block__icon block__icon--show block__icon--text">
                <svg><use xlink:href="#iconAccount"></use></svg>
                <span class="fn__space--small"></span>
                <span class="b3-card__author">${escapeHtml(item.author)}</span>
            </span>
            ${bazaar._genFundingHTML(item.preferredFunding)}
            ${bazaar._genIncompatibleChipHTML(item, "bazaar", bazaarType)}
            ${bazaar._genDeprecatedChipHTML(item)}
            <span class="fn__space--small"></span>
            <div class="fn__flex-1"></div>
            <div class="fn__space--small${showSwitch ? "" : " fn__none"}"></div>
            <span data-position="north" class="ariaLabel block__icon block__icon--show${showSwitch ? "" : " fn__none"}" data-type="switch" aria-label="${window.siyuan.languages.use}">
                <svg><use xlink:href="#iconSelect"></use></svg>
            </span>
            <span data-position="north" class="ariaLabel block__icon block__icon--show${showDisable ? "" : " fn__none"}" data-type="package-disable" aria-label="${window.siyuan.languages.disable}">
                <svg><use xlink:href="#iconClose"></use></svg>
            </span>
            <div class="fn__space--small${item.outdated ? "" : " fn__none"}"></div>
            ${bazaar._genUpdateButtonHTML(item, bazaarType)}
        </div>
    </div>
</div>`;
    },
    _genInstallButtonAriaLabel(item: IBazaarItem, bazaarType: TBazaarType) {
        if (!item.disallowInstall) {
            return window.siyuan.languages.download;
        }
        if (item.bazaarIncompatible) {
            return bazaarType === "themes" ? window.siyuan.languages.incompatible :
                window.siyuan.languages.incompatiblePluginTip;
        }
        return window.siyuan.languages.bazaarNeedVersion.replace("${x}", item.minAppVersion || "");
    },
    _genUpdateButtonAriaLabel(item: IBazaarItem, bazaarType: TBazaarType) {
        if (!item.disallowUpdate) {
            return window.siyuan.languages.update;
        }
        if (item.bazaarIncompatible) {
            return bazaarType === "themes" ? window.siyuan.languages.incompatible :
                window.siyuan.languages.incompatiblePluginTip;
        }
        return window.siyuan.languages.bazaarNeedVersion.replace("${x}", item.updateRequiredMinAppVer || "");
    },
    _batchUpdatePreferenceSaving: false,
    _genBatchUpdatePreferenceHTML(type: TBazaarType, name: string) {
        const checked = isBazaarBatchUpdateExcluded(window.siyuan.config.bazaar.batchUpdateExcluded, type, name);
        return `<button type="button" role="switch" aria-checked="${checked}" aria-busy="${bazaar._batchUpdatePreferenceSaving}" data-type="skip-batch-update"
            ${bazaar._batchUpdatePreferenceSaving || getBazaarBatchUpdate() ? "disabled" : ""}
            aria-label="${window.siyuan.languages.bazaarSkipBatchUpdate}" data-position="north"
            class="ariaLabel block__icon block__icon--show config-bazaar__skip-update${checked ? " block__icon--active" : ""}">
            <svg><use xlink:href="#iconLock"></use></svg></button>`;
    },
    _refreshBatchUpdatePreferences() {
        bazaar.element?.querySelectorAll<HTMLButtonElement>('[data-type="skip-batch-update"]').forEach(button => {
            const owner = button.closest("[data-name][data-package-type]");
            const type = owner?.getAttribute("data-package-type");
            if (!isBazaarPackageType(type)) return;
            const checked = isBazaarBatchUpdateExcluded(window.siyuan.config.bazaar.batchUpdateExcluded,
                type, owner.getAttribute("data-name"));
            button.setAttribute("aria-checked", String(checked));
            button.classList.toggle("block__icon--active", checked);
            button.disabled = bazaar._batchUpdatePreferenceSaving || Boolean(getBazaarBatchUpdate());
            button.setAttribute("aria-busy", String(bazaar._batchUpdatePreferenceSaving));
        });
        if (bazaar._isUpdatePanelActive() && bazaar._updateState === "loaded" && !getBazaarBatchUpdate()) {
            bazaar.element?.querySelector('[data-type="install-all"]')?.classList.toggle("fn__none",
                !bazaar._getBatchUpdateItems().some(({item}) => !item.available.disallowUpdate));
        }
    },
    async _toggleBatchUpdatePreference(type: TBazaarType, name: string, source?: HTMLElement) {
        const restoreFocus = source && document.activeElement === source;
        const packageSource = source?.closest("[data-package-source]")?.getAttribute("data-package-source");
        if (bazaar._batchUpdatePreferenceSaving || getBazaarBatchUpdate()) return;
        bazaar._batchUpdatePreferenceSaving = true;
        bazaar._refreshBatchUpdatePreferences();
        const next = !isBazaarBatchUpdateExcluded(window.siyuan.config.bazaar.batchUpdateExcluded, type, name);
        try {
            await bazaarConfigApi.patch(`batchUpdateExcluded.${type}`, {[name]: next});
        } catch (error) {
            showMessage(error instanceof Error ? error.message : String(error));
        } finally {
            const stillOwnsFocus = restoreFocus &&
                (document.activeElement === document.body || document.activeElement === source);
            bazaar._batchUpdatePreferenceSaving = false;
            bazaar._refreshBatchUpdatePreferences();
            if (stillOwnsFocus) {
                bazaar.element?.querySelectorAll<HTMLButtonElement>('[data-type="skip-batch-update"]').forEach(button => {
                    const owner = button.closest("[data-name][data-package-type]");
                    if (owner?.getAttribute("data-name") === name && owner.getAttribute("data-package-type") === type &&
                        owner.getAttribute("data-package-source") === packageSource && button.getClientRects().length > 0) {
                        button.focus();
                    }
                });
            }
        }
    },
    _getBatchUpdateItems(): Array<{type: TBazaarType, item: IUpdatedBazaarItem}> {
        return bazaar._getUpdatedItems().filter(({type, item}) =>
            !isBazaarBatchUpdateExcluded(window.siyuan.config.bazaar.batchUpdateExcluded, type, item.installed.name));
    },
    _genUpdateButtonHTML(item: IBazaarItem | undefined, bazaarType: TBazaarType, keepSlot = false) {
        if (!item?.outdated && !keepSlot) {
            return "";
        }
        const ariaLabel = item ? this._genUpdateButtonAriaLabel(item, bazaarType) : window.siyuan.languages.update;
        return `<span data-position="north" data-type="install-t" ${item?.disallowUpdate ? "disabled" : ""} aria-label="${ariaLabel}" class="ariaLabel block__icon block__icon--show${item?.outdated ? "" : " fn__none"}">
    <svg class="ft__primary"><use xlink:href="#iconRefresh"></use></svg>
</span>`;
    },
    _genReadmeUpdateButtonHTML(item: IBazaarItem | undefined, bazaarType: TBazaarType, reserveSpace = false) {
        if (!item?.outdated && !reserveSpace) {
            return "";
        }
        const ariaLabel = item ? this._genUpdateButtonAriaLabel(item, bazaarType) : window.siyuan.languages.update;
        return `<div data-type="readme-update-slot" class="${item?.outdated ? "" : "fn__none"}">
    <button ${item?.disallowUpdate ? `disabled aria-label="${ariaLabel}" data-position="north"` : ""} class="b3-button ariaLabel" style="width: 168px" data-type="install-t">${window.siyuan.languages.update}</button>
    ${reserveSpace ? '<div class="fn__hr"></div>' : ""}
</div>`;
    },
    _genUpdateItemHTML(item: IUpdatedBazaarItem, bazaarType: TBazaarType) {
        const installed = item.installed;
        const available = item.available;
        const ratingKey = getRatingKey(bazaarType, installed.name);
        const ratingLoaded = isBazaarPackageRatingLoaded("updated", bazaar._data.downloadedRatingKeys.has(ratingKey));
        return `<div class="b3-card" data-name="${escapeAttr(installed.name)}" data-package-type="${bazaarType}" data-package-source="updated">
    <div class="b3-card__img">${bazaar._genPackageIconHTML(installed.iconURL)}</div>
    <div class="fn__flex-1 fn__flex-column">
        <div class="b3-card__info b3-card__info--left fn__flex-1">
            ${escapeHtml(installed.preferredName)}
            <div class="b3-card__desc" title="${escapeAttr(installed.preferredDesc)}">${escapeHtml(installed.preferredDesc)}</div>
        </div>
    </div>
    <div class="b3-card__actions b3-card__actions--right">
        ${genRatePackageActionHTML(ratingLoaded, bazaar._data.userRatings.get(ratingKey))}
        ${bazaar._genIncompatibleChipHTML(available, "bazaar", bazaarType)}
        ${bazaar._genDeprecatedChipHTML(available)}
        ${bazaar._genFundingHTML(installed.preferredFunding, false)}
        <span data-position="north" class="ariaLabel block__icon block__icon--show${isBrowser() || !getHostCapabilities().localFileSystem ? " fn__none" : ""}" data-type="open" aria-label="${window.siyuan.languages.showInFolder}">
            <svg><use xlink:href="#iconFolder"></use></svg>
        </span>
        ${bazaar._genOpenStorageHTML(installed, bazaarType)}
        ${bazaar._genBatchUpdatePreferenceHTML(bazaarType, installed.name)}
        ${bazaar._genUpdateButtonHTML(available, bazaarType)}
    </div>
</div>`;
    },
    _getUpdatedItems(): Array<{type: TBazaarType, item: IUpdatedBazaarItem}> {
        const items: Array<{type: TBazaarType, item: IUpdatedBazaarItem}> = [];
        BAZAAR_PACKAGE_TYPES.forEach((type) => {
            bazaar._data.update[type].forEach((item) => items.push({type, item}));
        });
        return items;
    },
    _getUpdatedItem(type: TBazaarType, name: string): IUpdatedBazaarItem | undefined {
        return bazaar._data.update[type].find((item) => item.installed.name === name);
    },
    _isUpdatePanelActive() {
        return !bazaar.element.querySelector('[data-type="myUpdate"]')?.classList.contains("b3-button--outline");
    },
    _syncUpdateTabCounter() {
        const counterElement = bazaar.element?.querySelector('[data-type="update-tab-count"]');
        if (!counterElement) {
            return;
        }
        const count = this._updateState === "loaded" ? this._getUpdatedItems().length : 0;
        counterElement.classList.toggle("fn__none", count === 0);
        counterElement.textContent = count.toString();
    },
    _checkUpdate(force = false, preserveView = false): Promise<void> | undefined {
        if (!force && ["loading", "loaded"].includes(this._updateState)) {
            return;
        }
        const keepResults = preserveView && this._updateState === "loaded";
        if (!keepResults) this._updateState = "loading";
        this._syncUpdateTabCounter();
        const requestID = ++this._updateRequestID;
        const mount = this._captureMount();
        if (!keepResults && this._isUpdatePanelActive()) {
            this._renderUpdatePanel();
        }
        return fetchPost("/api/bazaar/getUpdatedPackage", {frontend: getFrontend()}, (response) => {
            if (requestID !== this._updateRequestID || !this._isMountCurrent(mount) || !this.element?.isConnected) {
                return;
            }
            if (response.code !== 0 || !response.data) {
                this._updateState = "error";
                this._syncUpdateTabCounter();
                if (this._isUpdatePanelActive()) {
                    this._renderUpdatePanel();
                }
                return;
            }
            this._data.update = response.data;
            this._updateState = "loaded";
            this._syncUpdateTabCounter();
            this._syncDownloadedUpdateButtons();
            if (this._isUpdatePanelActive()) {
                const content = this.element.querySelector("#configBazaarDownloaded");
                const scrollTop = content.scrollTop;
                this._renderUpdatePanel();
                if (preserveView) content.scrollTop = scrollTop;
            }
        }, undefined, undefined, undefined, 30000).finally(() => {
            if (requestID !== this._updateRequestID || !this._isMountCurrent(mount) || !this.element?.isConnected ||
                this._updateState !== "loading") {
                return;
            }
            this._updateState = "error";
            this._syncUpdateTabCounter();
            if (this._isUpdatePanelActive()) {
                this._renderUpdatePanel();
            }
        });
    },
    _renderUpdatePanel() {
        const contentElement = bazaar.element.querySelector("#configBazaarDownloaded");
        const counterElement = contentElement.previousElementSibling.querySelector(".counter");
        const installAllElement = contentElement.previousElementSibling.querySelector('[data-type="install-all"].b3-button');
        installAllElement?.classList.add("fn__none");
        if (this._updateState === "loading" || this._updateState === "idle") {
            counterElement.classList.add("fn__none");
            contentElement.innerHTML = `<div style="height: ${bazaar.element.clientHeight - 160}px;display: flex;align-items: center;justify-content: center;"><span class="b3-loading" aria-hidden="true"></span></div>`;
            renderBazaarInstall(bazaar.element);
            return;
        }
        if (this._updateState === "error") {
            counterElement.classList.add("fn__none");
            contentElement.innerHTML = `<div class="fn__flex-center" style="height: 96px">
    <span>${window.siyuan.languages.bazaarCheckUpdateFailed}</span>
    <span class="fn__space"></span>
    <button class="b3-button" data-type="retry-update">${window.siyuan.languages.retry}</button>
</div>`;
            renderBazaarInstall(bazaar.element);
            return;
        }
        const items: Array<{type: TBazaarType, item: IUpdatedBazaarItem}> = this._getUpdatedItems();
        if (items.length === 0) {
            counterElement.classList.add("fn__none");
            contentElement.innerHTML = `<ul class="b3-list b3-list--background"><li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li></ul>`;
            renderBazaarInstall(bazaar.element);
            return;
        }
        counterElement.classList.remove("fn__none");
        counterElement.textContent = items.length.toString();
        installAllElement?.classList.toggle("fn__none",
            !bazaar._getBatchUpdateItems().some(({item}) => !item.available.disallowUpdate));
        contentElement.innerHTML = items.map(({type, item}) => this._genUpdateItemHTML(item, type)).join("");
        loadUpdatedRatings(this);
        renderBazaarInstall(bazaar.element);
    },
    _syncDownloadedUpdateButtons() {
        bazaar.element.querySelectorAll("#configBazaarDownloaded .b3-card[data-package-source='downloaded']").forEach((card) => {
            const type = card.getAttribute("data-package-type") as TBazaarType;
            const name = card.getAttribute("data-name");
            const slot = card.querySelector('[data-type="install-t"]');
            if (!slot || !type || !name) {
                return;
            }
            const available = bazaar._getUpdatedItem(type, name)?.available;
            slot.outerHTML = bazaar._genUpdateButtonHTML(available, type, true);
        });
        const sideElement = bazaar.element.querySelector("#configBazaarReadme.config__view--show .item__side");
        if (sideElement?.getAttribute("data-from") === "downloaded") {
            const type = sideElement.getAttribute("data-package-type") as TBazaarType;
            const name = sideElement.getAttribute("data-name");
            const slot = sideElement.querySelector('[data-type="readme-update-slot"]');
            const available = type && name ? bazaar._getUpdatedItem(type, name)?.available : undefined;
            if (slot) {
                slot.outerHTML = bazaar._genReadmeUpdateButtonHTML(available, type, true);
                sideElement.setAttribute("data-progress-id", available?.repoURL || sideElement.getAttribute("data-repourl") || "");
            }
        }
        renderBazaarInstall(bazaar.element);
    },
    _cacheBazaarDeprecations(bazaarType: TBazaarType, packages: IBazaarItem[]) {
        const metadata = new Map<string, IBazaarItem>();
        packages.forEach((item) => {
            metadata.set(item.name, item);
        });
        bazaar._data.deprecationMetadata.set(bazaarType, metadata);
        bazaar._data.deprecationTypesLoaded.add(bazaarType);
    },
    _applyDownloadedDeprecations(bazaarType: TBazaarType, packages: IBazaarItem[]) {
        if (!bazaar._data.deprecationTypesLoaded.has(bazaarType)) {
            return;
        }
        const metadata = bazaar._data.deprecationMetadata.get(bazaarType);
        packages.forEach((item) => {
            applyBazaarPackageDeprecation(item, metadata?.get(item.name));
        });
    },
    _loadDownloadedDeprecations(bazaarType: TBazaarType, app: App) {
        if (bazaar._data.deprecationTypesLoaded.has(bazaarType) ||
            bazaar._data.deprecationTypesLoading.has(bazaarType)) {
            return;
        }
        const mount = bazaar._captureMount();
        bazaar._data.deprecationTypesLoading.add(bazaarType);
        const config = BAZAAR_PACKAGE_CONFIG[bazaarType];
        const requestData = config.bazaarRequestUsesFrontend ? {frontend: getFrontend()} : {};
        fetchPost(config.api.bazaar, requestData, response => {
            bazaar._data.deprecationTypesLoading.delete(bazaarType);
            if (!bazaar._isMountCurrent(mount) || response.code !== 0 || !Array.isArray(response.data?.packages)) {
                return;
            }
            bazaar._cacheBazaarDeprecations(bazaarType, response.data.packages);
            if (bazaar._data.downloadedType !== bazaarType) {
                return;
            }
            const contentElement = bazaar.element.querySelector("#configBazaarDownloaded");
            const activeBtn = contentElement?.previousElementSibling?.querySelector(
                '.b3-button[data-type^="my"]:not(.b3-button--outline)'
            ) as HTMLElement;
            if (activeBtn?.getAttribute("data-type") === config.myType) {
                bazaar._genMyHTML(bazaarType, app, true);
            }
        });
    },
    _genMyHTML(bazaarType: TBazaarType, app: App, preserveOrder = false, refreshDetail = true): Promise<void> | false {
        const contentElement = bazaar.element.querySelector("#configBazaarDownloaded");
        const config = BAZAAR_PACKAGE_CONFIG[bazaarType];
        const myType = config.myType;
        const typeBtn = contentElement.previousElementSibling.querySelector(`[data-type="${myType}"]`) as HTMLElement;
        if (contentElement.getAttribute("data-loading") === "true" ||
            typeBtn?.classList.contains("b3-button--outline")) {
            return false;
        }
        if (bazaarType === "plugins") {
            bazaar._downloadedPluginsReady = false;
            bazaar._syncPluginGlobalSwitch();
        }
        bazaar._updateDownloadedToolbar(bazaarType);
        contentElement.setAttribute("data-loading", "true");
        bazaar._updateDownloadedSortSelect(bazaarType);
        const initialSortValue = bazaar._getDownloadedSortValue(bazaarType);
        const mount = bazaar._captureMount();
        const keyword = (contentElement.previousElementSibling.querySelector(".b3-text-field") as HTMLInputElement)?.value || "";
        const request = fetchPost(config.api.installed, {
            frontend: getFrontend(),
            keyword,
        }, response => {
            if (!bazaar._isMountCurrent(mount)) {
                return;
            }
            const activeBtn = contentElement.previousElementSibling.querySelector('.b3-button[data-type^="my"]:not(.b3-button--outline)') as HTMLElement;
            if (activeBtn?.getAttribute("data-type") !== myType) {
                return;
            }
            const packageItems = response.data.packages as IBazaarItem[];
            bazaar._applyDownloadedDeprecations(bazaarType, packageItems);
            const currentSortValue = bazaar._getDownloadedSortValue(bazaarType);
            const packages = preserveOrder && initialSortValue === currentSortValue &&
                bazaar._shouldKeepDownloadedOrder(bazaarType, packageItems) ?
                bazaar._preserveDownloadedOrder(packageItems) :
                bazaar._sortDownloadedPackages(packageItems, currentSortValue);
            let html = "";
            const counterElement = contentElement.previousElementSibling.querySelector(".counter");
            if (packages.length === 0) {
                counterElement.classList.add("fn__none");
            } else {
                counterElement.classList.remove("fn__none");
                counterElement.textContent = packages.length.toString();
                html = packages.map((bazaarItem: IBazaarItem) => {
                    if (bazaarItem.invalidReason) {
                        return bazaar._genInvalidDownloadedCardHTML(bazaarItem, bazaarType);
                    }
                    const showSwitch = ["icons", "themes"].includes(bazaarType) && !bazaarItem.current;
                    const showDisable = ["icons", "themes"].includes(bazaarType) && bazaarItem.current;
                    const plugin = bazaarType === "plugins" ?
                        app.plugins.find((item: Plugin) => item.name === bazaarItem.name) : undefined;
                    const host = getSettingsWindowHost();
                    const hasSetting = bazaarType === "plugins" &&
                        (host ? host.hasPluginSetting(bazaarItem.name) : Boolean(plugin && hasPluginSetting(plugin)));
                    const showPublishSwitch = bazaarType === "plugins" && window.siyuan.config.publish.enable;
                    const publishEnabled = isBazaarPluginEnabledInPublish(bazaarItem);
                    const publishSwitchHTML = showPublishSwitch ? `<span class="config-bazaar__publish-controls"><label data-type="plugin-publish-enable-label" class="config-bazaar__publish-switch ariaLabel" data-position="north" aria-label="${escapeAttr(bazaarItem.disabledInPublish ? window.siyuan.languages.pluginDisabledInPublishTip : window.siyuan.languages.publishService)}">
                <input data-type="plugin-publish-enable" data-position="north" class="b3-switch fn__flex-center" type="checkbox"${publishEnabled ? " checked" : ""}${bazaarItem.disabledInPublish ? " disabled" : ""}>
                <span class="fn__space--small"></span>
                <span class="fn__flex-center ft__on-surface">${window.siyuan.languages.publishService}</span>
            </label>
            ${bazaarItem.disabledInPublish ? "" : `<button type="button" data-type="plugin-publish-data" class="block__icon block__icon--show ariaLabel" data-position="north" aria-label="${escapeAttr(window.siyuan.languages.pluginPublishDataTip)}"><svg aria-hidden="true"><use xlink:href="#iconUpload"></use></svg></button>`}</span>` : "";
                    const available = bazaar._getUpdatedItem(bazaarType, bazaarItem.name)?.available;
                    const ratingKey = getRatingKey(bazaarType, bazaarItem.name);
                    const pluginVersionTip = bazaar._genInstalledPluginVersionTip(bazaarItem, bazaarType);
                    return `<div data-name="${escapeAttr(bazaarItem.name)}" data-package-type="${bazaarType}" data-package-source="downloaded" class="b3-card${bazaarItem.current ? " b3-card--current" : ""}">
    ${bazaar._genPluginDragHTML(bazaarType)}
    <div class="b3-card__img">${bazaar._genPackageIconHTML(bazaarItem.iconURL)}</div>
    <div class="fn__flex-1 fn__flex-column">
        <div class="b3-card__info b3-card__info--left fn__flex-1">
            ${escapeHtml(bazaarItem.preferredName)}
            <div class="b3-card__desc" title="${escapeAttr(bazaarItem.preferredDesc)}">${escapeHtml(bazaarItem.preferredDesc)}</div>
            ${pluginVersionTip ? `<div class="ft__breakword">${escapeHtml(pluginVersionTip)}</div>` : ""}
        </div>
    </div>
    <div class="b3-card__actions b3-card__actions--right">
        ${publishSwitchHTML}
        ${genRatePackageActionHTML(bazaar._data.downloadedRatingKeys.has(ratingKey), bazaar._data.userRatings.get(ratingKey))}
        ${bazaar._genIncompatibleChipHTML(bazaarItem, "installed", bazaarType)}
        ${bazaar._genDeprecatedChipHTML(bazaarItem)}
        ${bazaar._genFundingHTML(bazaarItem.preferredFunding, false)}
        ${hasSetting ? `<span data-position="north" class="ariaLabel block__icon block__icon--show${window.siyuan.config.bazaar.petalDisabled ? " fn__none" : ""}" data-type="setting" aria-label="${window.siyuan.languages.config}">
            <svg><use xlink:href="#iconSettings"></use></svg>
        </span>` : ""}
        <span data-position="north" class="ariaLabel block__icon block__icon--show" data-type="uninstall" aria-label="${window.siyuan.languages.uninstall}">
            <svg><use xlink:href="#iconTrashcan"></use></svg>
        </span>
        <span data-position="north" class="ariaLabel block__icon block__icon--show${isBrowser() || !getHostCapabilities().localFileSystem ? " fn__none" : ""}" data-type="open" aria-label="${window.siyuan.languages.showInFolder}">
            <svg><use xlink:href="#iconFolder"></use></svg>
        </span>
        ${bazaar._genOpenStorageHTML(bazaarItem, bazaarType)}
        ${bazaar._genUpdateButtonHTML(available, bazaarType, true)}
        <span data-position="north" class="ariaLabel block__icon block__icon--show${showSwitch ? "" : " fn__none"}" data-type="switch" aria-label="${window.siyuan.languages.use}">
            <svg><use xlink:href="#iconSelect"></use></svg>
        </span>
        <span data-position="north" class="ariaLabel block__icon block__icon--show${showDisable ? "" : " fn__none"}" data-type="package-disable" aria-label="${window.siyuan.languages.disable}">
            <svg><use xlink:href="#iconClose"></use></svg>
        </span>
        ${bazaarType === "plugins" ? bazaar._genInstalledPluginSwitchHTML(bazaarItem) : ""}
    </div>
</div>`;
                }).join("");
            }
            // 搜索结果只包含部分插件，不能用它覆盖完整顺序。
            contentElement.setAttribute("data-filtered", String(!!keyword));
            contentElement.setAttribute("data-custom-order", String(currentSortValue === "7"));
            bazaar._data.downloadedDefault = packageItems;
            bazaar._data.downloaded = packages;
            bazaar._data.downloadedType = bazaarType;
            const scrollTop = contentElement.scrollTop;
            contentElement.innerHTML = html ? html : `<ul class="b3-list b3-list--background"><li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li></ul>`;
            renderBazaarInstall(bazaar.element);
            if (preserveOrder) contentElement.scrollTop = scrollTop;
            if (bazaarType === "plugins") {
                bazaar._downloadedPluginsReady = true;
                bazaar._syncPluginGlobalSwitch();
            }
            loadDownloadedRatings(bazaar, bazaarType, packageItems);
            loadDownloadedUserRatings(bazaar, bazaarType, packageItems);
            bazaar._loadDownloadedDeprecations(bazaarType, app);
            const sideElement = bazaar.element.querySelector("#configBazaarReadme.config__view--show .item__side");
            // 仅刷新「已下载」详情，避免通过 URI 打开的在线详情被本地数据覆盖
            if (refreshDetail && sideElement?.getAttribute("data-from") === "downloaded" &&
                sideElement.getAttribute("data-package-type") === bazaarType) {
                const packageName = sideElement.getAttribute("data-name");
                const downloadedItem = bazaar._data.downloaded.find((item) => item.name === packageName);
                if (downloadedItem) {
                    const detail = bazaar._getPackageDetail(bazaarType, packageName);
                    bazaar._setPackageDetail(bazaarType, packageName, {
                        ...detail,
                        installed: downloadedItem,
                    });
                    bazaar._refreshReadmeDetail(bazaarType, packageName);
                }
            }
        }, undefined, undefined, undefined, 30000).finally(() => {
            if (bazaar._downloadedRequest === request) {
                contentElement.removeAttribute("data-loading");
                bazaar._downloadedRequest = undefined;
            }
        });
        bazaar._downloadedRequest = request;
        return request;
    },
    _data: {
        themes: [] as IBazaarItem[],
        templates: [] as IBazaarItem[],
        icons: [] as IBazaarItem[],
        widgets: [] as IBazaarItem[],
        plugins: [] as IBazaarItem[],
        downloadedDefault: [] as IBazaarItem[],
        downloaded: [] as IBazaarItem[],
        downloadedType: undefined as TBazaarType | undefined,
        deprecationMetadata: new Map<TBazaarType, Map<string, IBazaarItem>>(),
        deprecationTypesLoaded: new Set<TBazaarType>(),
        deprecationTypesLoading: new Set<TBazaarType>(),
        downloadedRatingKeys: new Set<string>(),
        ratings: new Map<string, IBazaarRating>(),
        userRatings: new Map<string, number>(),
        userRatingKeys: new Set<string>(),
        userRatingLoadingKeys: new Set<string>(),
        userRatingSubmittingKeys: new Set<string>(),
        userRatingSubmitRequestIDs: new Map<string, number>(),
        userRatingBatchRequestIDs: new Map<string, number>(),
        ratingBatchRequestIDs: new Map<TBazaarType, number>(),
        ratingMutationVersions: new Map<string, number>(),
        details: new Map<string, IBazaarPackageDetail>(),
        update: {
            themes: [] as IUpdatedBazaarItem[],
            templates: [] as IUpdatedBazaarItem[],
            icons: [] as IUpdatedBazaarItem[],
            widgets: [] as IUpdatedBazaarItem[],
            plugins: [] as IUpdatedBazaarItem[],
        }
    },
    _upsertReadmeData(bazaarType: TBazaarType, from: "downloaded" | "updated" | "bazaar", data: IBazaarItem) {
        const upsert = (list: IBazaarItem[]) => {
            const index = list.findIndex((item) => item.name === data.name);
            if (index >= 0) {
                list[index] = data;
            } else {
                list.push(data);
            }
        };
        if (from === "downloaded") {
            upsert(bazaar._data.downloaded);
        } else if (from === "updated") {
            const updated = bazaar._data.update[bazaarType].find((item) => item.installed.name === data.name);
            if (updated) {
                updated.available = data;
            }
        } else {
            upsert(bazaar._data[bazaarType]);
        }
    },
    _renderReadme(bazaarType: TBazaarType, from: "downloaded" | "updated" | "bazaar", data: IBazaarItem, detail?: IBazaarPackageDetail, preserveView = false) {
        const mount = bazaar._captureMount();
        const readmeElement = bazaar.element.querySelector("#configBazaarReadme") as HTMLElement;
        const previousScrollTop = preserveView ? readmeElement.querySelector(".item__main")?.scrollTop || 0 : 0;
        const navTitle = window.siyuan.languages[BAZAAR_PACKAGE_CONFIG[bazaarType].languageKey];
        bazaar._upsertReadmeData(bazaarType, from, data);
        const updatedDetail = from === "updated" ? bazaar._getUpdatedItem(bazaarType, data.name) : undefined;
        const installed = detail ? detail.installed : updatedDetail?.installed || (from === "downloaded" ? data : undefined);
        const available = detail ? detail.available : updatedDetail?.available ||
            (from === "downloaded" ? bazaar._getUpdatedItem(bazaarType, data.name)?.available : data);
        const displayData = from === "downloaded" ? installed || data : available || data;
        const ratingKey = getRatingKey(bazaarType, displayData.name);
        const ratingLoaded = isBazaarPackageRatingLoaded(from, bazaar._data.downloadedRatingKeys.has(ratingKey),
            displayData.ratingAvailable);
        if (from !== "bazaar" && ratingLoaded) {
            const rating = bazaar._data.ratings.get(ratingKey);
            if (rating) {
                displayData.rating = rating;
            } else {
                delete displayData.rating;
            }
        }
        const compatibilityData = getBazaarCompatibilityData(from, installed, available, data);
        const deprecationData = getBazaarDeprecationData(installed, available, data);
        const resourceData = available || displayData;
        bazaar._setPackageDetail(bazaarType, data.name, {installed, available});
        const urls = resourceData.repoURL.split("/");
        urls.pop();
        const compatibilityFieldVisibility = getBazaarCompatibilityFieldVisibility(bazaarType);
        const frontendLabels = compatibilityFieldVisibility.frontends ? getBazaarFrontendLabels(
            compatibilityData.frontends,
            {
                all: window.siyuan.languages.all,
                desktop: window.siyuan.languages.bazaarFrontendDesktop,
                desktopWindow: window.siyuan.languages.bazaarFrontendDesktopWindow,
                mobile: window.siyuan.languages.bazaarFrontendMobile,
                browserDesktop: window.siyuan.languages.bazaarFrontendBrowserDesktop,
                browserMobile: window.siyuan.languages.bazaarFrontendBrowserMobile,
            },
            getFrontend(),
            bazaarType === "themes",
        ) : [];
        const systemLabels = compatibilityFieldVisibility.systems ?
            getBazaarBackendSystemLabels(compatibilityData.backends, window.siyuan.languages.all) : [];
        const kernelSystemLabels = compatibilityFieldVisibility.kernelSystems ?
            getBazaarKernelSystemLabels(compatibilityData.kernels, window.siyuan.languages.all) : [];
        const modeLabels = compatibilityFieldVisibility.modes ? getBazaarThemeModeLabels(
            compatibilityData.modes,
            window.siyuan.languages.themeLight,
            window.siyuan.languages.themeDark,
        ) : [];
        const installSection = installed ? `<section class="item__meta-section">
    <div class="item__meta-title">${window.siyuan.languages.bazaarInstallInfo}</div>
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.version, `v${installed.version}`)}
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.installDate, installed.hInstallDate)}
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.installSize, `<span data-type="installed-size">${window.siyuan.languages.loading}</span>`, true)}
</section>` : "";
        const pluginVersionTip = bazaar._genInstalledPluginVersionTip(installed, bazaarType);
        const compatibilitySection = `<section class="item__meta-section">
    <div class="item__meta-title">${window.siyuan.languages.bazaarCompatibility}</div>
    ${pluginVersionTip ? `<div class="ft__breakword">${escapeHtml(pluginVersionTip)}</div>` : ""}
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarMinAppVersion, compatibilityData.minAppVersion ? `v${compatibilityData.minAppVersion}` : "-")}
    ${compatibilityFieldVisibility.frontends ? bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarPlatforms, frontendLabels.length ? bazaar._genReadmeChips(frontendLabels, true) : "-", true) : ""}
    ${compatibilityFieldVisibility.systems ? bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarSystems, bazaar._genReadmeChips(systemLabels, true), true) : ""}
    ${kernelSystemLabels.length ? bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarKernelPlugin, bazaar._genReadmeChips(kernelSystemLabels, true), true) : ""}
    ${compatibilityFieldVisibility.disabledInPublish ? bazaar._genReadmeMetaRow(window.siyuan.languages.publishService, compatibilityData.disabledInPublish ? window.siyuan.languages.disable : window.siyuan.languages.enable) : ""}
    ${compatibilityFieldVisibility.modes ? bazaar._genReadmeMetaRow(window.siyuan.languages.appearanceMode, modeLabels.length ? bazaar._genReadmeChips(modeLabels) : "-", true) : ""}
</section>`;
        const marketSection = available ? `<section class="item__meta-section">
    <div class="item__meta-title">${window.siyuan.languages.bazaarMarketInfo}</div>
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.version, `v${available.version}`)}
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarUpdateDate, available.hUpdated)}
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.pkgSize, available.hSize)}
    ${available.keywords?.length ? bazaar._genReadmeMetaRow(window.siyuan.languages.keywords, bazaar._genReadmeKeywords(available.keywords), true) : ""}
</section>` : "";
        const resourceStats = available ? `<span class="item__resource fn__flex" title="${escapeAttr(window.siyuan.languages.download)}">
    <svg class="svg ft__on-surface" aria-hidden="true"><use xlink:href="#iconDownload"></use></svg>
    <span>${formatCount(resourceData.downloads)}</span>
</span>
<span class="item__resource fn__flex" title="${escapeAttr(window.siyuan.languages.bazaarStars)}">
    <svg class="svg ft__on-surface" aria-hidden="true"><use xlink:href="#iconStar"></use></svg>
    <span>${formatCount(resourceData.stars)}</span>
</span>` : "";
        const packageSection = `<section class="item__meta-section">
    <div class="item__meta-title">${window.siyuan.languages.bazaarPackageInfo}</div>
    ${bazaar._genReadmeMetaRow(window.siyuan.languages.bazaarPackageName, `<a href="${escapeAttr(resourceData.repoURL)}" target="_blank" title="${escapeAttr(resourceData.repoURL)}">${escapeHtml(displayData.name)}</a>`, true)}
    ${displayData.author ? bazaar._genReadmeMetaRow(window.siyuan.languages.author, `<a href="${escapeAttr(urls.join("/"))}" target="_blank" title="${escapeAttr(urls.join("/"))}">${escapeHtml(displayData.author)}</a>`, true) : ""}
    ${bazaar._genReadmeFundingRow(resourceData)}
</section>`;
        const backHeaderHTML = `<div class="item__header fn__pointer" data-type="goBack">
        <svg class="b3-list-item__graphic"><use xlink:href="#iconLeft"></use></svg>
        <span class="b3-list-item__text ft__breakword">${navTitle}</span>
    </div>`;
        const readmeActionsHTML = `<div class="item__actions${isMobile() ? " item__actions--mobile" : ""}" data-from="${from}" data-name="${escapeAttr(displayData.name)}" data-package-type="${bazaarType}">
        ${bazaar._genReadmeUpdateButtonHTML(available, bazaarType, Boolean(installed))}
        ${bazaar._genReadmeActionsHTML(bazaarType, installed, available)}
    </div>`;
        const previewHTML = displayData.previewURL ?
            `<div class="item__preview" data-preview-url="${escapeAttr(displayData.previewURL)}"></div>` : "";
        readmeElement.innerHTML = `${isMobile() ? backHeaderHTML : ""}<div class="item__body"><div class="item__side" data-from="${from}" data-name="${escapeAttr(displayData.name)}" data-package-type="${bazaarType}" data-repourl="${escapeAttr(resourceData.repoURL)}" data-progress-id="${escapeAttr(available?.repoURL || resourceData.repoURL)}">
    ${isMobile() ? "" : backHeaderHTML}
    <div class="fn__flex-1">
        ${bazaar._genPackageIconHTML(displayData.iconURL, true)}
        <div>
            <span class="item__title">${escapeHtml(displayData.preferredName)}</span>
        </div>
        <div class="item__meta">
            ${bazaar._genDeprecatedDetailHTML(deprecationData, bazaarType)}
            ${packageSection}
            ${installSection}
            ${marketSection}
            ${compatibilitySection}
            <div data-type="rating-detail-slot">${genReadmeRatingHTML(bazaar, bazaarType, displayData, ratingLoaded)}</div>
            <section class="item__meta-section item__resources">
                <div class="item__meta-title">${window.siyuan.languages.bazaarResources}</div>
                <div class="item__resource-list fn__flex fn__flex-wrap">
                    ${resourceStats}
                    <span class="item__resource fn__flex">
                        <svg class="svg ft__on-surface" aria-hidden="true"><use xlink:href="#iconGitHubI"></use></svg>
                        <a href="${escapeAttr(resourceData.repoURL)}/issues" target="_blank" title="${escapeAttr(window.siyuan.languages.bazaarFeedbackTip)}" data-type="feedback">${window.siyuan.languages.feedback}${available ? ` (${formatCount(resourceData.openIssues)})` : ""}</a>
                    </span>
                </div>
            </section>
        </div>
        <div class="fn__hr--b"></div>
    </div>
    ${isMobile() ? "" : readmeActionsHTML}
</div>
<div class="item__main">
    ${previewHTML}
    <div class="item__desc b3-typography${displayData.preferredDesc ? "" : " fn__none"}">
        <blockquote>
            <p>
                ${escapeHtml(displayData.preferredDesc)}
            </p>
         </blockquote>
    </div>
    <div class="item__readme b3-typography b3-typography--default">
        <div data-type="img-loading" class="fn__flex" style="height:64px;padding:16px 0;align-items:center;justify-content:center"><span class="b3-loading" aria-hidden="true"></span></div>
    </div>
</div></div>${isMobile() ? readmeActionsHTML : ""}`;
        renderBazaarInstall(bazaar.element);
        const previewElement = readmeElement.querySelector<HTMLElement>(".item__preview");
        if (previewElement) {
            // 加载期间保留预览区域，仅在加载失败后移除容器
            previewElement.style.backgroundImage = `url(${JSON.stringify(displayData.previewURL)})`;
            const previewImage = new Image();
            previewImage.onerror = () => {
                previewElement.remove();
            };
            previewImage.src = displayData.previewURL;
        }
        const isInstalledReadme = from === "downloaded";
        const mainElement = readmeElement.querySelector(".item__main");
        if (isInstalledReadme) {
            const mdElement = readmeElement.querySelector(".item__readme");
            mdElement.innerHTML = window.DOMPurify.sanitize(displayData.preferredReadme || "", BAZAAR_README_SANITIZE_OPTIONS);
            highlightRender(mdElement);
            if (preserveView) mainElement.scrollTop = previousScrollTop;
        } else {
            fetchPost("/api/bazaar/getBazaarPackageREADME", {
                repoURL: displayData.repoURL,
                repoHash: displayData.repoHash,
                packageType: bazaarType
            }, response => {
                if (!bazaar._isMountCurrent(mount) || readmeElement.querySelector(".item__main") !== mainElement) {
                    return;
                }
                const sideElement = readmeElement.querySelector(".item__side");
                if (response.code !== 0 ||
                    sideElement?.getAttribute("data-package-type") !== bazaarType ||
                    sideElement.getAttribute("data-name") !== displayData.name) {
                    return;
                }
                const mdElement = readmeElement.querySelector(".item__readme");
                mdElement.innerHTML = window.DOMPurify.sanitize(response.data.html, BAZAAR_README_SANITIZE_OPTIONS);
                highlightRender(mdElement);
                if (preserveView) mainElement.scrollTop = previousScrollTop;
            });
        }
        const needsPackageDetail = !detail && (from === "downloaded" || (from === "bazaar" && data.installed));
        if (installed && !needsPackageDetail) {
            fetchPost("/api/bazaar/getInstalledPackageSize", {
                packageType: bazaarType,
                packageName: installed.name,
            }, response => {
                if (!bazaar._isMountCurrent(mount)) {
                    return;
                }
                const sideElement = readmeElement.querySelector(".item__side");
                if (sideElement?.getAttribute("data-package-type") !== bazaarType ||
                    sideElement.getAttribute("data-name") !== installed.name) {
                    return;
                }
                const sizeElement = sideElement.querySelector('[data-type="installed-size"]');
                if (sizeElement) {
                    sizeElement.textContent = response.code === 0 && response.data?.hInstallSize ? response.data.hInstallSize : "-";
                }
            });
        }
        readmeElement.classList.add("config__view--show");
        loadReadmeRating(bazaar, bazaarType, displayData.name, from);
        if (needsPackageDetail) {
            bazaar._fetchPackageDetail(bazaarType, data.name, (packageDetail) => {
                if (!readmeElement.classList.contains("config__view--show")) {
                    return;
                }
                const sideElement = readmeElement.querySelector(".item__side");
                if (sideElement?.getAttribute("data-from") !== from ||
                    sideElement.getAttribute("data-package-type") !== bazaarType ||
                    sideElement.getAttribute("data-name") !== data.name) {
                    return;
                }
                const refreshedData = from === "downloaded" ? packageDetail.installed || data : packageDetail.available || data;
                bazaar._renderReadme(bazaarType, from, refreshedData, packageDetail);
            });
        }
    },
    _getDownloadedSortValue(type: TBazaarType) {
        const value = window.siyuan.storage[Constants.LOCAL_BAZAAR][BAZAAR_PACKAGE_CONFIG[type].downloadedSortKey] || "0";
        if (type !== "plugins" && ["5", "6", "7"].includes(value)) {
            return "0";
        }
        return value;
    },
    _updateDownloadedSortSelect(type: TBazaarType) {
        const selectElement = bazaar.element.querySelector('[data-type="downloaded-sort"]') as HTMLSelectElement;
        if (!selectElement) {
            return;
        }
        selectElement.value = bazaar._getDownloadedSortValue(type);
        selectElement.querySelectorAll('[data-plugin-only="true"]').forEach((option: HTMLOptionElement) => {
            option.hidden = type !== "plugins";
        });
    },
    _updateDownloadedToolbar(type: TBazaarType | "update") {
        const titleElement = bazaar.element.querySelector('.config-bazaar__panel[data-type="downloaded"] .config-bazaar__title');
        const isUpdate = type === "update";
        titleElement?.querySelectorAll(".config-bazaar__filter, .config-bazaar__sort").forEach((element) => {
            element.classList.toggle("fn__none", isUpdate);
        });
        titleElement?.querySelector('[data-type="plugins-enable"]')?.classList.toggle("fn__none", type !== "plugins");
        if (!isUpdate) {
            titleElement?.querySelector('[data-type="install-all"].b3-button')?.classList.add("fn__none");
        }
    },
    // 仅在包类型和名称集合均未变化时沿用「已下载」列表的顺序。
    _shouldKeepDownloadedOrder(bazaarType: TBazaarType, packages: IBazaarItem[]) {
        if (bazaar._data.downloadedType !== bazaarType ||
            packages.length !== bazaar._data.downloaded.length) {
            return false;
        }
        const names = new Set(bazaar._data.downloaded.map((item) => item.name));
        return packages.every((item) => names.has(item.name));
    },
    _preserveDownloadedOrder(packages: IBazaarItem[], order: string[] = bazaar._data.downloaded.map(item => item.name)): IBazaarItem[] {
        const positions = new Map(order.map((name, index) => [name, index]));
        return packages.map((item, index) => ({item, index})).sort((a, b) => {
            const aPosition = positions.get(a.item.name);
            const bPosition = positions.get(b.item.name);
            if (aPosition === undefined && bPosition === undefined) {
                return a.index - b.index;
            }
            if (aPosition === undefined) {
                return 1;
            }
            if (bPosition === undefined) {
                return -1;
            }
            return aPosition - bPosition;
        }).map((entry) => entry.item);
    },
    _sortDownloadedPackages(packages: IBazaarItem[], sortValue: string) {
        if (sortValue === "7") {
            const order = window.siyuan.storage[Constants.LOCAL_BAZAAR].pluginOrder;
            return bazaar._preserveDownloadedOrder(packages, Array.isArray(order) ? order : []);
        }
        const indexed = packages.map((item, index) => ({item, index}));
        const sortByTime = (field: "installTime" | "updateTime", descending: boolean) => {
            return indexed.sort((a, b) => {
                const aTime = a.item[field] || 0;
                const bTime = b.item[field] || 0;
                if (aTime < 1 && bTime < 1) {
                    return a.index - b.index;
                }
                if (aTime < 1) {
                    return 1;
                }
                if (bTime < 1) {
                    return -1;
                }
                const result = descending ? bTime - aTime : aTime - bTime;
                return result || a.index - b.index;
            }).map((entry) => entry.item);
        };
        if (sortValue === "1") {
            return sortByTime("installTime", true);
        }
        if (sortValue === "2") {
            return sortByTime("installTime", false);
        }
        if (sortValue === "3") {
            return sortByTime("updateTime", true);
        }
        if (sortValue === "4") {
            return sortByTime("updateTime", false);
        }
        if (["5", "6"].includes(sortValue)) {
            return indexed.sort((a, b) => {
                const aEnabled = a.item.enabled ? 1 : 0;
                const bEnabled = b.item.enabled ? 1 : 0;
                const result = sortValue === "5" ? bEnabled - aEnabled : aEnabled - bEnabled;
                return result || a.index - b.index;
            }).map((entry) => entry.item);
        }
        return [...packages];
    },
    _reorderDownloadedCards(packages: IBazaarItem[]) {
        const contentElement = bazaar.element.querySelector("#configBazaarDownloaded");
        const cards = new Map(Array.from(contentElement.children).filter((item) => item.classList.contains("b3-card")).map((card) => [
            card.getAttribute("data-name"),
            card,
        ]));
        const fragment = document.createDocumentFragment();
        packages.forEach((item) => {
            const card = cards.get(item.name);
            if (card) {
                fragment.append(card);
            }
        });
        contentElement.append(fragment);
        bazaar._data.downloaded = packages;
    },
    _refreshReadmeDetail(bazaarType: TBazaarType, packageName: string) {
        const sideElement = bazaar.element.querySelector("#configBazaarReadme.config__view--show .item__side");
        if (sideElement?.getAttribute("data-package-type") !== bazaarType ||
            sideElement.getAttribute("data-name") !== packageName) {
            return;
        }
        const from = sideElement.getAttribute("data-from") as "downloaded" | "updated" | "bazaar";
        const cached = bazaar._getPackageDetail(bazaarType, packageName);
        const fallback = from === "downloaded" ? cached?.installed : cached?.available;
        if (!fallback) {
            return;
        }
        return bazaar._fetchPackageDetail(bazaarType, packageName, (detail) => {
            const currentSideElement = bazaar.element.querySelector("#configBazaarReadme.config__view--show .item__side");
            if (currentSideElement?.getAttribute("data-from") !== from ||
                currentSideElement.getAttribute("data-package-type") !== bazaarType ||
                currentSideElement.getAttribute("data-name") !== packageName) {
                return;
            }
            const readme = currentSideElement.closest("#configBazaarReadme");
            if (!detail.installed && !detail.available) {
                readme.classList.remove("config__view--show");
                return;
            }
            const scrollTop = readme.scrollTop;
            const refreshedData = from === "downloaded" ? detail.installed || detail.available : detail.available || detail.installed;
            bazaar._renderReadme(bazaarType, !detail.installed ? "bazaar" : from, refreshedData, detail, true);
            readme.scrollTop = scrollTop;
        });
    },
    _reloadBazaarType(bazaarType: TBazaarType, preserveView = false) {
        const config = BAZAAR_PACKAGE_CONFIG[bazaarType];
        const mount = bazaar._beginBazaarRequest(bazaarType);
        const keyword = (mount.element.querySelector(
            `.config-bazaar__panel[data-type="${config.tabType}"] .b3-text-field`) as HTMLInputElement)?.value.trim() || "";
        return fetchPost(config.api.bazaar, {
            ...(config.bazaarRequestUsesFrontend ? {frontend: getFrontend()} : {}),
            keyword,
        }, response => {
            if (response.code === 0) {
                bazaar._onBazaar(response, bazaarType, mount, preserveView);
            }
        }, undefined, undefined, undefined, 30000);
    },
    _refreshPackageUI(bazaarType: TBazaarType, packageName: string, app: App) {
        const sideElement = bazaar.element.querySelector("#configBazaarReadme.config__view--show .item__side");
        const refreshFromDownloadedList = sideElement?.getAttribute("data-from") === "downloaded" &&
            sideElement.getAttribute("data-package-type") === bazaarType;
        const refreshDownloadedList = bazaar._genMyHTML(bazaarType, app);
        if (bazaarType !== "plugins") {
            bazaar._reloadBazaarType(bazaarType);
        }
        if (!refreshFromDownloadedList || !refreshDownloadedList) {
            bazaar._refreshReadmeDetail(bazaarType, packageName);
        }
    },
    _updateReadmePluginAction(packageName: string, enabled?: boolean, disabled = false) {
        const readmeElement = bazaar.element?.querySelector("#configBazaarReadme.config__view--show");
        const sideElement = readmeElement?.querySelector(".item__side");
        if (sideElement?.getAttribute("data-package-type") !== "plugins" ||
            sideElement.getAttribute("data-name") !== packageName) {
            return;
        }
        const actionElement = readmeElement.querySelector(
            '.item__actions [data-type="package-enable"], .item__actions [data-type="package-disable"]'
        ) as HTMLButtonElement;
        if (!actionElement) {
            return;
        }
        if (typeof enabled === "boolean") {
            actionElement.dataset.type = enabled ? "package-disable" : "package-enable";
            actionElement.textContent = window.siyuan.languages[enabled ? "disable" : "enable"];
        }
        const installed = bazaar._getPackageDetail("plugins", packageName)?.installed;
        actionElement.toggleAttribute("disabled", disabled || Boolean(installed && isBazaarPackageEnableDisabled("plugins", installed)));
    },
    _setPluginEnabled(app: App, item: Pick<IBazaarItem, "name" | "enabled">, enabled: boolean, callback: () => void) {
        if (bazaar._pluginEnablePending.has(item.name)) {
            bazaar._updateReadmePluginAction(item.name, undefined, true);
            return;
        }
        bazaar._pluginEnablePending.add(item.name);
        bazaar._updateReadmePluginAction(item.name, undefined, true);
        let pluginOperation: Promise<unknown>;
        fetchPost("/api/petal/setPetalEnabled", {
            packageName: item.name,
            enabled,
            app: Constants.SIYUAN_APPID,
        }, response => {
            if (response.code !== 0) {
                showMessage(response.msg);
                return;
            }
            item.enabled = enabled;
            const installed = bazaar._getPackageDetail("plugins", item.name)?.installed;
            if (installed) {
                installed.enabled = enabled;
            }
            bazaar._updateReadmePluginAction(item.name, enabled, true);
            const pluginApp = getSettingsWindowHost() ? window.siyuan.ws.app : app;
            if (!enabled) {
                pluginOperation = unloadPlugin(pluginApp, item.name);
                return;
            }
            if (window.siyuan.config.bazaar.petalDisabled) {
                showMessage(window.siyuan.languages.pluginGlobalDisabledTip);
                return;
            }
            pluginOperation = loadPlugin(pluginApp, response.data);
        }).finally(async () => {
            try {
                await pluginOperation;
            } catch (error) {
                console.error(error);
            } finally {
                bazaar._pluginEnablePending.delete(item.name);
                bazaar._updateReadmePluginAction(item.name, item.enabled, false);
                callback();
            }
        });
    },
    _setPluginPublishEnabled(item: IBazaarItem, enabled: boolean, callback: () => void) {
        fetchPost("/api/petal/setPetalPublishEnabled", {
            packageName: item.name,
            enabled,
        }, response => {
            if (response.code !== 0) {
                showMessage(response.msg);
                callback();
                return;
            }
            item.userDisabledInPublish = !enabled;
            callback();
        });
    },
    _resolveThemeAppearanceMode(item: IBazaarItem) {
        const appearance = window.siyuan.config.appearance;
        const modes = item.modes || [];
        const currentMode = appearance.mode;
        const supportsCurrentMode = modes.length === 0 ||
            modes.includes(currentMode === 0 ? "light" : "dark");
        if (supportsCurrentMode) {
            return {
                mode: currentMode,
                modeOS: appearance.modeOS,
            };
        }
        return {
            mode: modes.includes("dark") ? 1 : 0,
            modeOS: false,
        };
    },
    _setAppearancePackage(bazaarType: "themes" | "icons", item: IBazaarItem, enabled: boolean, callback: () => void) {
        const appearance = {...window.siyuan.config.appearance};
        if (bazaarType === "icons") {
            appearance.icon = enabled ? item.name : "litheness";
        } else if (enabled) {
            const modes = item.modes || [];
            const supportsLight = modes.length === 0 ? appearance.mode === 0 : modes.includes("light");
            const supportsDark = modes.length === 0 ? appearance.mode === 1 : modes.includes("dark");
            if (supportsLight) {
                appearance.themeLight = item.name;
            }
            if (supportsDark) {
                appearance.themeDark = item.name;
            }
            const themeAppearanceMode = bazaar._resolveThemeAppearanceMode(item);
            appearance.mode = themeAppearanceMode.mode;
            appearance.modeOS = themeAppearanceMode.modeOS;
        } else {
            if (appearance.themeLight === item.name) {
                appearance.themeLight = "daylight";
            }
            if (appearance.themeDark === item.name) {
                appearance.themeDark = "midnight";
            }
        }
        const previous = window.siyuan.config.appearance;
        const patch: {icon?: string; themeLight?: string; themeDark?: string; mode?: number; modeOS?: boolean} = {};
        for (const key of ["icon", "themeLight", "themeDark", "mode", "modeOS"] as const) {
            if (appearance[key] !== previous[key]) {
                Object.assign(patch, {[key]: appearance[key]});
            }
        }
        if (!Object.keys(patch).length) {
            callback();
            return;
        }
        void configApi.set("appearance", patch).catch(error => console.warn("Could not update appearance", error)).finally(callback);
    },
    _initBazaarPanel(bazaarType: TBazaarType, panel: HTMLElement) {
        if (panel.getAttribute("data-init")) {
            return;
        }
        const mount = bazaar._beginBazaarRequest(bazaarType);
        const config = BAZAAR_PACKAGE_CONFIG[bazaarType];
        fetchPost(config.api.bazaar, config.bazaarRequestUsesFrontend ? {frontend: getFrontend()} : {}, response => {
            bazaar._onBazaar(response, bazaarType, mount);
        });
        panel.setAttribute("data-init", "true");
    },
    /** 切换集市顶部 Tab */
    switchBazaarTab(app: App, bazaarType: TBazaarType, from: "downloaded" | "updated" | "bazaar") {
        if (!bazaar.element) {
            return;
        }
        const layoutTabType = from === "bazaar" ? BAZAAR_PACKAGE_CONFIG[bazaarType].tabType : "downloaded";
        const focusItem = bazaar.element.querySelector(`.layout-tab-bar .item[data-type="${layoutTabType}"]`);
        const currentFocus = bazaar.element.querySelector(".layout-tab-bar .item--focus");
        if (focusItem && focusItem !== currentFocus) {
            currentFocus?.classList.remove("item--focus");
            focusItem.classList.add("item--focus");
        }
        bazaar.element.querySelectorAll(".config-bazaar__panel").forEach((panel) => {
            const panelType = panel.getAttribute("data-type");
            const isActive = panelType === layoutTabType;
            panel.classList.toggle("fn__none", !isActive);
            bazaar._setBazaarPanelActive(panel, isActive);
            if (isActive && from === "bazaar") {
                bazaar._initBazaarPanel(bazaarType, panel as HTMLElement);
            }
        });
        if (from !== "bazaar") {
            const myType = from === "updated" ? "myUpdate" : BAZAAR_PACKAGE_CONFIG[bazaarType].myType;
            const titleBar = bazaar.element.querySelector('.config-bazaar__panel[data-type="downloaded"] .config-bazaar__title');
            titleBar?.querySelectorAll('.b3-button[data-type^="my"]').forEach((btn) => {
                btn.classList.toggle("b3-button--outline", btn.getAttribute("data-type") !== myType);
            });
            bazaar.element.querySelector("#configBazaarDownloaded")?.removeAttribute("data-loading");
            if (from === "updated") {
                bazaar._updateDownloadedToolbar("update");
                bazaar._renderUpdatePanel();
                bazaar._checkUpdate();
            } else {
                bazaar._genMyHTML(bazaarType, app);
            }
        }
    },
    _setLocalPackageUploading(uploading: boolean, mount: IBazaarMountSnapshot) {
        bazaar._localPackageUploading = uploading;
        if (!bazaar._isMountCurrent(mount)) {
            return;
        }
        const labelElement = mount.element.querySelector('[data-type="install-local-package"]');
        const inputElement = labelElement?.querySelector('input[type="file"]') as HTMLInputElement;
        labelElement?.toggleAttribute("disabled", uploading);
        if (inputElement) {
            inputElement.disabled = uploading;
        }
    },
    _installLocalPackage(file: File, app: App, mount: IBazaarMountSnapshot, overwrite = false) {
        if (bazaar._localPackageUploading) {
            return;
        }
        bazaar._setLocalPackageUploading(true, mount);
        const formData = new ContractFormData<APIPOSTRoutes["/api/bazaar/installLocalBazaarPackage"]["request"]>({
            file,
            frontend: getFrontend(),
            overwrite: overwrite.toString(),
        });
        fetchPost("/api/bazaar/installLocalBazaarPackage", formData, (response) => {
            const data = response.data;
            if (response.code !== 0) {
                if (data && "reason" in data && data.reason === "package-exists" && data.packageName) {
                    confirmDialog({
                        titleIcon: "iconTriangleAlert",
                        title: window.siyuan.languages.update,
                        text: window.siyuan.languages.confirmOverwriteLocalBazaarPackage.replace("${name}", escapeHtml(data.packageName)),
                        confirm: () => {
                            bazaar._installLocalPackage(file, app, mount, true);
                        },
                    });
                } else if (data && "reason" in data && data.reason === "package-incompatible") {
                    showMessage(data.minAppVersion ?
                        window.siyuan.languages.bazaarNeedVersion.replace("${x}", data.minAppVersion) :
                        window.siyuan.languages.incompatible);
                } else {
                    showMessage(escapeHtml(response.msg));
                }
                return;
            }
            if (!data || !("updated" in data) || !isBazaarPackageType(data.packageType) || !data.packageName) {
                showMessage(window.siyuan.languages.uploadError);
                return;
            }
            bazaar._data.details.delete(bazaar._getDetailKey(data.packageType, data.packageName));
            bazaar._data.update[data.packageType] = bazaar._data.update[data.packageType].filter((item) =>
                item.installed.name !== data.packageName);
            if (bazaar._isMountCurrent(mount)) {
                mount.element.querySelector("#configBazaarReadme")?.classList.remove("config__view--show");
                bazaar._syncUpdateTabCounter();
                bazaar.switchBazaarTab(app, data.packageType, "downloaded");
            }
            if (data.packageType === "plugins" && !data.updated) {
                if (window.siyuan.config.bazaar.petalDisabled) {
                    confirmDialog({titleIcon: "iconPlugin", title: window.siyuan.languages.confirm, text: window.siyuan.languages.enablePluginTip2});
                } else {
                    confirmDialog({
                        titleIcon: "iconPlugin",
                        title: window.siyuan.languages.enablePlugin,
                        text: window.siyuan.languages.enablePluginTip,
                        confirm: () => {
                            bazaar._setPluginEnabled(app, {name: data.packageName, enabled: false}, true, () => {
                                if (bazaar._isMountCurrent(mount)) {
                                    bazaar._genMyHTML("plugins", app, false);
                                }
                            });
                        },
                    });
                }
            }
        }).finally(() => {
            const activeMount = bazaar._isMountCurrent(mount) ? mount : bazaar._captureMount();
            bazaar._setLocalPackageUploading(false, activeMount);
        });
    },
    _getLocalPackageFile(files: FileList | null) {
        if (files?.length !== 1 || !files[0].name.toLowerCase().endsWith(".zip")) {
            showMessage(window.siyuan.languages.localBazaarPackageFileError);
            return;
        }
        return files[0];
    },
    _bindLocalPackageEvent(app: App, mount: IBazaarMountSnapshot) {
        const inputElement = mount.element.querySelector('[data-type="local-package-file"]') as HTMLInputElement;
        inputElement?.addEventListener("change", () => {
            const file = bazaar._getLocalPackageFile(inputElement.files);
            inputElement.value = "";
            if (file) {
                bazaar._installLocalPackage(file, app, mount);
            }
        });
        if (getFrontend() === "mobile") {
            return;
        }

        const dropTarget = mount.element.firstElementChild as HTMLElement;
        const dropElement = dropTarget.querySelector(".config-bazaar__drop");
        let dragDepth = 0;
        // 内部拖拽标记随本次数据传递，拖拽源被移除也不会影响后续本地文件拖入
        const internalDragType = "application/siyuan-bazaar-internal";
        dropTarget.addEventListener("dragstart", (event: DragEvent) => {
            event.dataTransfer?.setData(internalDragType, "1");
        });
        const isFileDrag = (event: DragEvent) =>
            !Array.from(event.dataTransfer?.types || []).includes(internalDragType) &&
            hasDataTransferFiles(event.dataTransfer?.types || []);
        // 系统拖入已知非 ZIP 文件（如图片）时不显示安装遮罩，但拖拽数据里的类型可能缺失，缺失时按未知处理
        const localPackageMimeTypes = ["application/zip", "application/x-zip-compressed", "multipart/x-zip"];
        const isLocalPackageDrag = (event: DragEvent) => {
            const mimes = Array.from(event.dataTransfer?.items || [])
                .filter(item => item.kind === "file")
                .map(item => item.type.toLowerCase());
            return mimes.length === 0 || mimes.some(mime => mime === "" || localPackageMimeTypes.includes(mime));
        };
        dropTarget.addEventListener("dragenter", (event: DragEvent) => {
            if (!isFileDrag(event)) {
                return;
            }
            if (isLocalPackageDrag(event)) {
                dragDepth++;
                dropElement.classList.remove("fn__none");
            }
            event.preventDefault();
            event.stopPropagation();
        });
        dropTarget.addEventListener("dragover", (event: DragEvent) => {
            if (!isFileDrag(event)) {
                return;
            }
            event.dataTransfer.dropEffect = "copy";
            event.preventDefault();
            event.stopPropagation();
        });
        dropTarget.addEventListener("dragleave", (event: DragEvent) => {
            if (dragDepth === 0) {
                return;
            }
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) {
                dropElement.classList.add("fn__none");
            }
            event.stopPropagation();
        });
        dropTarget.addEventListener("drop", (event: DragEvent) => {
            if (!isFileDrag(event)) {
                return;
            }
            dragDepth = 0;
            dropElement.classList.add("fn__none");
            event.preventDefault();
            event.stopPropagation();
            const file = bazaar._getLocalPackageFile(event.dataTransfer.files);
            if (file) {
                bazaar._installLocalPackage(file, app, mount);
            }
        });
    },
    bindEvent(app: App) {
        if (!window.siyuan.config.bazaar.trust) {
            bazaar.element.querySelector("button").addEventListener("click", () => {
                const mount = bazaar._captureMount();
                configApi.set("bazaar.trust", true, () => {
                    if (!bazaar._isMountCurrent(mount)) {
                        return;
                    }
                    bazaar.element.innerHTML = bazaar.genHTML();
                    bazaar.bindEvent(app);
                });
            });
            return;
        }
        this._updateState = "idle";
        this._updateRequestID++;
        this._data.details.clear();
        syncRatingUser(this);
        bindRatingUserChange(this);
        const mount = this._captureMount();
        BAZAAR_PACKAGE_TYPES.forEach((type) => {
            this._data.update[type] = [];
        });
        this._downloadedPluginsReady = false;
        this._pluginGlobalRequestPending = false;
        this._pluginGlobalLifecyclePending = false;
        let initialGlobalPluginState = true;
        this._globalPluginStateUnsubscribe?.();
        this._globalPluginStateUnsubscribe = subscribeGlobalPluginState(app, (state) => {
            const shouldRefresh = !initialGlobalPluginState && !state.pending &&
                state.revision > this._lastGlobalPluginSettledRevision;
            this._pluginGlobalLifecyclePending = state.pending;
            this._syncPluginGlobalSwitch();
            if (!state.pending) {
                this._lastGlobalPluginSettledRevision = Math.max(
                    this._lastGlobalPluginSettledRevision, state.revision);
            }
            initialGlobalPluginState = false;
            if (shouldRefresh && bazaar._isMountCurrent(mount)) {
                this._genMyHTML("plugins", app, true);
            }
        });
        this._genMyHTML("plugins", app);
        this._checkUpdate(true);
        this._setLocalPackageUploading(this._localPackageUploading, mount);
        this._bindLocalPackageEvent(app, mount);
        bindBazaarEvents(this, app, mount);
    },
    _stopBazaarCardWatcher(state: IBazaarCardRenderState) {
        state.observer?.disconnect();
        state.observer = undefined;
        if (state.scrollHandler) {
            state.panel.removeEventListener("scroll", state.scrollHandler);
            state.scrollHandler = undefined;
        }
        if (state.frameID !== undefined) {
            window.cancelAnimationFrame(state.frameID);
            state.frameID = undefined;
        }
    },
    _disposeBazaarCardRender(container: Element) {
        const state = this._bazaarCardRenderStates.get(container);
        if (!state) {
            return;
        }
        state.active = false;
        this._stopBazaarCardWatcher(state);
        this._bazaarCardRenderStates.delete(container);
    },
    _isBazaarCardRenderCurrent(state: IBazaarCardRenderState) {
        return this._bazaarCardRenderStates.get(state.container) === state &&
            this._isMountCurrent(state.mount) && state.container.isConnected && state.cardsElement.isConnected;
    },
    _scheduleBazaarCardBatch(state: IBazaarCardRenderState) {
        if (state.frameID !== undefined || !state.active || !this._isBazaarCardRenderCurrent(state)) {
            return;
        }
        state.frameID = window.requestAnimationFrame(() => {
            state.frameID = undefined;
            if (state.active && this._isBazaarCardRenderCurrent(state)) {
                this._fillVisibleBazaarCards(state);
            }
        });
    },
    _watchBazaarCardBatch(state: IBazaarCardRenderState) {
        if (!state.active || state.cursor >= state.packages.length || !this._isBazaarCardRenderCurrent(state)) {
            return;
        }
        if (typeof window.IntersectionObserver === "function") {
            if (!state.observer) {
                state.observer = new IntersectionObserver((entries) => {
                    if (!state.active || !this._isBazaarCardRenderCurrent(state)) {
                        return;
                    }
                    entries.filter((entry) => entry.isIntersecting).forEach((entry) => {
                        this._fillBazaarCard(state, entry.target as HTMLElement);
                    });
                }, {
                    root: state.panel,
                    rootMargin: "640px 0px",
                });
            }
            state.observer.disconnect();
            state.cardsElement.querySelectorAll("[data-bazaar-index]").forEach((card) => state.observer.observe(card));
            return;
        }
        if (!state.scrollHandler) {
            state.scrollHandler = () => {
                this._scheduleBazaarCardBatch(state);
            };
            state.panel.addEventListener("scroll", state.scrollHandler, {passive: true});
        }
        if (state.panel.clientHeight > 0) {
            this._scheduleBazaarCardBatch(state);
        }
    },
    _fillBazaarCard(state: IBazaarCardRenderState, card: HTMLElement) {
        const index = card.getAttribute("data-bazaar-index");
        if (index === null) {
            return;
        }
        state.observer?.unobserve(card);
        card.removeAttribute("data-bazaar-index");
        const previousCard = card.previousElementSibling;
        card.outerHTML = this._genCardHTML(state.packages[Number(index)], state.bazaarType);
        renderBazaarInstall(previousCard?.nextElementSibling || state.cardsElement.firstElementChild);
        state.cursor++;
        if (state.cursor >= state.packages.length) {
            this._stopBazaarCardWatcher(state);
        }
    },
    _fillVisibleBazaarCards(state: IBazaarCardRenderState) {
        if (!this._isBazaarCardRenderCurrent(state)) {
            return;
        }
        const bounds = state.panel.getBoundingClientRect();
        state.cardsElement.querySelectorAll<HTMLElement>("[data-bazaar-index]").forEach((card) => {
            const cardBounds = card.getBoundingClientRect();
            if (cardBounds.bottom >= bounds.top - 640 && cardBounds.top <= bounds.bottom + 640) {
                this._fillBazaarCard(state, card);
            }
        });
    },
    _setBazaarPanelActive(panel: Element, active: boolean) {
        this._bazaarCardRenderStates.forEach((state: IBazaarCardRenderState) => {
            if (state.panel !== panel) {
                return;
            }
            state.active = active;
            if (active) {
                this._watchBazaarCardBatch(state);
            } else {
                this._stopBazaarCardWatcher(state);
            }
        });
    },
    _refreshCompatibilityFilters() {
        if (!this.element?.isConnected) return;
        refreshBazaarFilterMenu(this.element);
        this._refreshBatchUpdatePreferences();
        BAZAAR_PACKAGE_TYPES.forEach((bazaarType) => {
            const config = BAZAAR_PACKAGE_CONFIG[bazaarType];
            const container = this.element.querySelector(`#${config.panelID}`) as HTMLElement;
            const panel = container?.closest(".config-bazaar__panel");
            if (!panel) return;
            if (panel.getAttribute("data-init") === "true") {
                this._renderBazaarCards(container,
                    sortBazaarPackages(this._data[bazaarType], window.siyuan.storage[Constants.LOCAL_BAZAAR][config.tabType]),
                    bazaarType, bazaarType === "themes" ?
                        (panel.querySelector("#bazaarSelect") as HTMLSelectElement)?.value : undefined);
            }
        });
    },
    _renderBazaarCards(container: Element, packages: IBazaarItem[], bazaarType: TBazaarType, themeModeValue?: string) {
        this._disposeBazaarCardRender(container);
        const compatiblePackages = filterBazaarPackagesByCompatibility(packages,
            window.siyuan.config.bazaar.compatibilityFilters?.[bazaarType]);
        const visiblePackages = filterBazaarPackagesByThemeMode(compatiblePackages, bazaarType, themeModeValue);
        container.parentElement.querySelector(".counter").textContent = visiblePackages.length.toString();
        if (visiblePackages.length === 0) {
            container.innerHTML = `<div class="b3-cards b3-cards--nowrap"><ul class="b3-list b3-list--background"><li class="b3-list--empty">${window.siyuan.languages.emptyContent}</li></ul></div>`;
            return;
        }
        const batch = getNextBazaarCardBatch(visiblePackages, 0);
        container.innerHTML = `<div class="b3-cards config-bazaar__cards">${visiblePackages.map((item, index) =>
            index < batch.nextCursor ? this._genCardHTML(item, bazaarType) :
                `<div class="b3-card" data-bazaar-index="${index}" aria-hidden="true"></div>`).join("")}</div>`;
        const panel = container.closest(".config-bazaar__panel") as HTMLElement;
        const state: IBazaarCardRenderState = {
            container,
            panel,
            cardsElement: container.firstElementChild as HTMLElement,
            packages: visiblePackages,
            bazaarType,
            cursor: batch.nextCursor,
            active: !panel.classList.contains("fn__none"),
            mount: this._captureMount(),
        };
        this._bazaarCardRenderStates.set(container, state);
        this._watchBazaarCardBatch(state);
        renderBazaarInstall(container);
    },
    _onBazaar(response: IWebSocketData, bazaarType: TBazaarType, mount: IBazaarMountSnapshot, preserveView = false) {
        if (!bazaar._isBazaarRequestCurrent(bazaarType, mount)) {
            return;
        }
        const element = bazaar.element.querySelector(`#${BAZAAR_PACKAGE_CONFIG[bazaarType].panelID}`);
        if (!element) {
            return;
        }
        if (response.code === 1) {
            // 安装集市包 /api/bazaar/installBazaar* 失败
            showMessage(response.msg);
            element.querySelectorAll("[data-type='img-loading']").forEach((item) => {
                item.remove();
            });
            return;
        }
        bazaar._data[bazaarType] = response.data.packages;
        bazaar._cacheBazaarDeprecations(bazaarType, response.data.packages);
        const sortValue = window.siyuan.storage[Constants.LOCAL_BAZAAR][BAZAAR_PACKAGE_CONFIG[bazaarType].tabType];
        const packages = sortValue && sortValue !== "0" ? sortBazaarPackages(response.data.packages, sortValue) : response.data.packages;
        const scrollTop = element.scrollTop;
        bazaar._renderBazaarCards(element, packages, bazaarType,
            bazaarType === "themes" ? (bazaar.element.querySelector("#bazaarSelect") as HTMLSelectElement)?.value : undefined);
        if (preserveView) element.scrollTop = scrollTop;
    }
};
