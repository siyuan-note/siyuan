import {sendGlobalShortcut} from "../boot/globalEvent/globalShortcut";
import {cancelPluginColorPickers, registerColorPickerOwner} from "../colorPicker/owners";
import {cancelPluginDatePickers, registerDatePickerOwner} from "../datePicker/owners";
import type {App} from "../index";
import type {JSONValue} from "../types/api";
import {EventBus} from "./EventBus";
import type {subMenu} from "../menus/Menu";
import {setTopBarContextMenu} from "./topBarContextMenu";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {ContractFormData} from "../util/contractFormData";
import {isMobile, isWindow} from "../util/functions";
import {getAllEditor, getAllModels} from "../layout/getAll";
/// #if !MOBILE
import {Custom} from "../layout/dock/Custom";
import {registerTabHistory, type TabHistoryRestore} from "./tabHistory";
import {writeTabHistory} from "../util/backForward";
import {Tab} from "../layout/Tab";
import {resizeTopBar, setPanelFocus} from "../layout/util";
import {getDockByType, setTabPosition} from "../layout/tabUtil";
import {clearOBG} from "../layout/dock/util";
///#else
import {MobileCustom} from "../mobile/dock/MobileCustom";
/// #endif
import {hasClosestByAttribute} from "../protyle/util/hasClosest";
import {BlockPanel} from "../block/Panel";
import {Setting} from "./Setting";
import {Constants} from "../constants";
import {addPluginDock, removePluginDock} from "./loader";
import {normalizeStoragePath} from "../util/pathName";
import {Kernel} from "./kernel";
import {IAgentCapabilityEffects, registerCapability} from "../layout/dock/agent/frontendCapabilities";
import {
    type IFlashcardV2PluginRegistration,
    registerFlashcardV2PluginType
} from "../card/flashcardV2Plugin";
import {
    addBreadcrumbButton as addPluginBreadcrumbButton,
    removeBreadcrumbButton as removePluginBreadcrumbButton,
} from "./breadcrumbButton";
import type {TCustomBlockRender} from "./customBlockRender";
import {registerPluginCommand} from "./commandAdapter";
import {updatePluginKeymap} from "./keymap";
import {
    clearPluginToolbarItems,
    removePluginToolbarItem,
    resolvePluginToolbar,
    setPluginToolbarItem,
} from "./toolbarItem";
import {isBuiltinToolbarItemName} from "../protyle/toolbar/defaults";
import {getLegacyPluginTopBarEntryKey, getPluginTopBarEntryKey} from "./topBarKey";
import {applyTopBarEntryVisibility} from "../config/entryVisibility/runtime";
import {getSettingsWindowHost, isSettingsWindow} from "../config/setting/windowContext";
import {resolveCustomTabOwner, setCustomTabOwner} from "./customTabOwner";

export type TPluginDataChangeReason = "sync" | "overwrite";

const disposedPlugins = new WeakSet<Plugin>();

const isPluginDisposed = (plugin: Plugin) => disposedPlugins.has(plugin);

// 存储名不含有效文件段时返回 null，调用方据此拒绝，避免操作插件目录自身或其上级。
const getPluginStoragePath = (plugin: Plugin, storageName: string) => {
    const storagePath = normalizeStoragePath(storageName);
    return storagePath === null ? null : `/data/storage/petal/${plugin.name}/${storagePath}`;
};

const getInvalidStorageNameError = (): IWebSocketData => ({code: 400, msg: "Invalid storage name", data: null});

const writePluginStorage = async (request: () => Promise<IWebSocketData>): Promise<IWebSocketData> => {
    let response: IWebSocketData;
    try {
        response = await request();
    } catch (error) {
        throw {code: 400, msg: error instanceof Error ? error.message : String(error), data: null};
    }
    if (typeof response?.code !== "number" || typeof response.msg !== "string") {
        throw {code: 400, msg: "Invalid storage response", data: null};
    }
    if (response.code !== 0) {
        throw response;
    }
    return response;
};

export const markPluginDisposed = (plugin: Plugin) => {
    cancelPluginColorPickers(plugin);
    cancelPluginDatePickers(plugin);
    disposedPlugins.add(plugin);
    clearPluginToolbarItems(plugin);
};

const refreshPluginToolbars = () => {
    getAllEditor().forEach(editor => {
        editor.protyle.toolbar.update(editor.protyle);
    });
};

export class Plugin {
    private app: App;
    public i18n: Record<string, import("../types/api").JSONValue>;
    public eventBus: EventBus;
    public kernel: Kernel;
    /**
     * 当前插件实例的存储数据会话缓存，以传入的 storageName 为键，也是 loadData 读取失败时的回退值。
     * 直接修改此对象不会写入磁盘；其他前端实例删除文件不会自动清除此实例中对应的缓存。
     */
    public data: any = {};
    public displayName: string;
    public readonly name: string;
    public protyleSlash: {
        filter: string[],
        html: string,
        id: string,
        /** 是否在精简版中显示。默认值：false */
        showInLite?: boolean,
        callback: (protyle: import("../protyle").Protyle, nodeElement: HTMLElement) => void
    }[] = [];
    public customBlockRenders: {
        [key: string]: {
            render: TCustomBlockRender
        }
    } = {};
    public topBarIcons: Element[] = [];
    private customTopBarElements = new WeakSet<HTMLElement>();
    public setting: Setting;
    public statusBarIcons: Element[] = [];
    public commands: ICommand[] = [];
    public agentCapabilities: Array<{id: string; generation: number}> = [];
    public models: {
        /// #if !MOBILE
        [key: string]: (options: { tab: Tab, data: any }) => Custom
        /// #endif
    } = {};
    public docks: {
        [key: string]: {
            id: string,
            config: IPluginDockTab,
            /// #if !MOBILE
            model: (options: { tab: Tab }) => Custom
            /// #else
            mobileModel: (element: Element) => MobileCustom
            /// #endif
        }
    } = {};
    private protyleOptionsValue: IProtyleOptions;

    constructor(options: {
        app: App,
        name: string,
        displayName: string,
        i18n: Record<string, import("../types/api").JSONValue>
    }) {
        registerColorPickerOwner(this);
        registerDatePickerOwner(this);
        this.app = options.app;
        this.i18n = options.i18n;
        this.displayName = options.displayName;
        this.eventBus = new EventBus();
        this.kernel = new Kernel({
            appId: options.app.appId,
            name: options.name,
            eventBus: this.eventBus,
        });

        // https://github.com/siyuan-note/siyuan/issues/9943
        Object.defineProperty(this, "name", {
            value: options.name,
            writable: false,
        });

        if (isSettingsWindow()) return;
        resolvePluginToolbar(this, []).forEach(toolbarItem => {
            if (typeof toolbarItem === "string" || Constants.INLINE_TYPE.concat("|").includes(toolbarItem.name)) {
                return;
            }
            if (typeof toolbarItem.hotkey !== "string") {
                toolbarItem.hotkey = "";
            }
            toolbarItem.hotkey = updatePluginKeymap(options.name, toolbarItem.name, toolbarItem.hotkey).default;
        });
    }

    public onload(): Promise<void> | void {
        // 加载
    }

    public onunload(): Promise<void> | void {
        // 禁用
    }

    public uninstall(): Promise<void> | void {
        // 卸载
    }

    /**
     * 插件实例就绪后存储数据发生变化时运行，思源会等待返回的 Promise；
     * 未覆盖该方法时则重载整个插件。
     * @param reason 数据变更来源，sync 为跨设备同步合并，overwrite 为其他前端实例通过文件接口写入
     */
    public onDataChanged(reason?: TPluginDataChangeReason): Promise<void> | void {
        // 存储数据变更，子类可根据来源区分处理
        void reason;
    }

    public async updateCards(options: ICardData) {
        return options;
    }

    public registerFlashcardType(options: IFlashcardV2PluginRegistration) {
        return registerFlashcardV2PluginType(this.name, options);
    }

    public onLayoutReady(): Promise<void> | void {
        // 布局加载完成
    }

    public addToolbarItem(item: IMenuItem) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        if (typeof item?.name !== "string" || !item.name.trim() || item.name !== item.name.trim() ||
            Constants.INLINE_TYPE.includes(item.name) || isBuiltinToolbarItemName(item.name)) {
            console.error(`plugin ${this.name} addToolbarItem error: name must be a unique custom toolbar item name`);
            return;
        }
        const toolbarItem = {...item};
        if (typeof toolbarItem.hotkey !== "string") {
            toolbarItem.hotkey = "";
        }
        toolbarItem.hotkey = updatePluginKeymap(this.name, toolbarItem.name, toolbarItem.hotkey).default;
        setPluginToolbarItem(this, toolbarItem);
        refreshPluginToolbars();
    }

    public removeToolbarItem(name: string) {
        if (isPluginDisposed(this) || !removePluginToolbarItem(this, name)) {
            return;
        }
        refreshPluginToolbars();
    }

    public addCommand(command: ICommand) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        if (typeof command.hotkey !== "string") {
            command.hotkey = "";
        }
        const keymapItem = updatePluginKeymap(this.name, command.langKey, command.hotkey, command.hotkeys);
        command.hotkey = keymapItem.default;
        command.customHotkey = keymapItem.custom;
        if (typeof command.customHotkey !== "string") {
            console.error(`${this.name} - commands data is error and has been removed.`);
        } else {
            this.commands.push(command);
            registerPluginCommand(this.app, this, command);
            /// #if !BROWSER
            if (command.globalCallback) {
                sendGlobalShortcut(this.app);
            }
            /// #endif
        }
    }

    public addIcons(svg: string) {
        if (isPluginDisposed(this)) {
            return;
        }
        const svgElement = document.querySelector(`svg[data-name="${this.name}"] defs`);
        if (svgElement) {
            svgElement.insertAdjacentHTML("afterbegin", svg);
        } else {
            const lastSvgElement = document.querySelector("body > svg:last-of-type");
            if (lastSvgElement) {
                lastSvgElement.insertAdjacentHTML("afterend", `<svg data-name="${this.name}" style="position: absolute; width: 0; height: 0; overflow: hidden;" xmlns="http://www.w3.org/2000/svg">
<defs>${svg}</defs></svg>`);
            } else {
                document.body.insertAdjacentHTML("afterbegin", `<svg data-name="${this.name}" style="position: absolute; width: 0; height: 0; overflow: hidden;" xmlns="http://www.w3.org/2000/svg">
<defs>${svg}</defs></svg>`);
            }
        }
    }

    public addTopBar(options: {
        id?: string,
        icon?: string,
        title: string,
        position?: "right" | "left",
        element?: HTMLElement,
        contextMenu?: (menu: subMenu) => void,
        callback?: (evt: MouseEvent) => void
    }) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        if (options.element && (isMobile() || isWindow())) {
            return;
        }
        if (!options.element) {
            options.icon = options.icon?.trim() || "";
        }
        if (!options.element && !options.icon.startsWith("icon") && !options.icon.startsWith("<svg")) {
            console.error(`plugin ${this.name} addTopBar error: icon must be svg id or svg tag`);
            return;
        }
        let iconElement = typeof options.id === "string" ? this.topBarIcons.find(item =>
            item.getAttribute("data-id") === options.id) as HTMLElement : undefined;
        if (options.element && this.topBarIcons.includes(options.element)) {
            if (typeof options.id !== "string") {
                iconElement = options.element;
            } else if (iconElement !== options.element) {
                console.error(`plugin ${this.name} addTopBar error: element is already registered with another id`);
                return;
            }
        }
        const isNew = !iconElement;
        if (iconElement && (options.element && options.element !== iconElement ||
            !options.element && this.customTopBarElements.has(iconElement))) {
            const replacement = options.element || document.createElement("div");
            ["id", "data-id", "data-topbar-entry", "data-location"].forEach(name => {
                const value = iconElement.getAttribute(name);
                if (value !== null) {
                    replacement.setAttribute(name, value);
                }
            });
            setTopBarContextMenu(iconElement);
            iconElement.replaceWith(replacement);
            this.topBarIcons[this.topBarIcons.indexOf(iconElement)] = replacement;
            iconElement = replacement;
        }
        if (!iconElement) {
            iconElement = options.element || document.createElement("div");
            if (typeof options.id === "string") {
                iconElement.id = `plugin_${encodeURIComponent(this.name)}:${encodeURIComponent(options.id)}`;
                iconElement.setAttribute("data-id", options.id);
                iconElement.setAttribute("data-topbar-entry", getPluginTopBarEntryKey(this.name, options.id));
            } else {
                let index = this.topBarIcons.length;
                do {
                    iconElement.id = `plugin_${this.name}_${index}`;
                    index++;
                } while (this.topBarIcons.some(item => item.getAttribute("id") === iconElement.id));
                iconElement.setAttribute("data-topbar-entry", getLegacyPluginTopBarEntryKey(this.name, index - 1));
            }
        }
        const previousLocation = iconElement.getAttribute("data-location");
        setTopBarContextMenu(iconElement, options.contextMenu ? (menu) => {
            if (!isPluginDisposed(this)) {
                options.contextMenu(menu);
            }
        } : undefined);
        if (options.element) {
            this.customTopBarElements.add(iconElement);
            iconElement.setAttribute("data-topbar-custom", "true");
            iconElement.setAttribute("aria-label", options.title);
            iconElement.setAttribute("data-location", options.position || "right");
        } else {
            iconElement.setAttribute("data-menu", "true");
            iconElement.onclick = options.callback;
        }
        if (!options.element && isMobile()) {
            iconElement.className = "b3-menu__item";
            const iconHTML = options.icon.startsWith("icon") ?
                `<svg class="b3-menu__icon"><use xlink:href="#${options.icon}"></use></svg>` :
                `<span class="b3-menu__icon b3-menu__icon--custom">${options.icon}</span>`;
            iconElement.innerHTML = iconHTML +
                `<span class="b3-menu__label">${options.title}</span>`;
        } else if (!options.element && !isWindow()) {
            iconElement.className = "toolbar__item ariaLabel";
            iconElement.setAttribute("aria-label", options.title);
            iconElement.innerHTML = options.icon.startsWith("icon") ? `<svg><use xlink:href="#${options.icon}"></use></svg>` : options.icon;
            iconElement.setAttribute("data-location", options.position || "right");
        }
        if (isMobile() && window.siyuan.storage) {
            if (!window.siyuan.storage[Constants.LOCAL_PLUGINTOPUNPIN].includes(iconElement.id) &&
                !document.contains(iconElement)) {
                document.getElementById("menuPluginTopBar")?.after(iconElement);
            }
        } else if (!isWindow() && window.siyuan.storage) {
            if (!document.contains(iconElement) ||
                options.element && iconElement.parentElement !== document.getElementById("toolbar") ||
                previousLocation !== iconElement.getAttribute("data-location")) {
                document.querySelector("#" + (iconElement.getAttribute("data-location") === "right" ? "barPlugins" : "drag"))?.before(iconElement);
            }
        }
        if (isNew) {
            this.topBarIcons.push(iconElement);
        }
        /// #if !MOBILE
        if (!isWindow()) {
            applyTopBarEntryVisibility();
            resizeTopBar();
            setTabPosition(true);
        }
        /// #endif
        return iconElement;
    }

    public removeTopBar(id: string) {
        if (isPluginDisposed(this)) {
            return;
        }
        const index = this.topBarIcons.findIndex(item => item.getAttribute("data-id") === id);
        if (index === -1) {
            return;
        }
        setTopBarContextMenu(this.topBarIcons[index]);
        this.topBarIcons[index].remove();
        this.topBarIcons.splice(index, 1);
        /// #if !MOBILE
        if (!isWindow()) {
            applyTopBarEntryVisibility();
            resizeTopBar();
            setTabPosition(true);
        }
        /// #endif
    }

    public addBreadcrumbButton(options: {
        id: string,
        icon: string,
        title: string,
        callback: (event: MouseEvent, protyle: IProtyle) => void,
    }) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return options.id;
        }
        options.icon = options.icon.trim();
        if (!options.icon.startsWith("icon") && !options.icon.startsWith("<svg")) {
            console.error(`plugin ${this.name} addBreadcrumbButton error: icon must be svg id or svg tag`);
            return options.id;
        }
        addPluginBreadcrumbButton(this.name, options);
        return options.id;
    }

    public removeBreadcrumbButton(id: string) {
        if (isPluginDisposed(this)) {
            return;
        }
        removePluginBreadcrumbButton(this.name, id);
    }

    public addStatusBar(options: {
        element: HTMLElement,
        position?: "right" | "left",
    }) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return options.element;
        }
        /// #if !MOBILE
        options.element.setAttribute("data-location", options.position || "right");
        this.statusBarIcons.push(options.element);
        const statusElement = document.getElementById("status");
        if (statusElement) {
            if (options.element.getAttribute("data-location") === "right") {
                statusElement.insertAdjacentElement("beforeend", options.element);
            } else {
                statusElement.insertAdjacentElement("afterbegin", options.element);
            }
        }
        return options.element;
        /// #endif
    }

    public openSetting() {
        if (isPluginDisposed(this) || !this.setting) {
            return;
        }
        if (isSettingsWindow()) {
            void getSettingsWindowHost()?.openPluginSetting(this.name).catch(error => console.error(error));
            return;
        }
        this.setting.open(this.displayName || this.name);
    }

    public async loadPublishData(): Promise<Record<string, string | number | boolean | null>> {
        if (isPluginDisposed(this)) {
            throw {code: 410, msg: "Plugin lifecycle has ended", data: null};
        }
        const response = await fetchSyncPost("/api/petal/loadPluginPublishData", {packageName: this.name}, undefined, false);
        if (response.code !== 0 || !response.data) {
            throw response;
        }
        return response.data;
    }

    public async savePublishData(data: Record<string, string | number | boolean | null>): Promise<void> {
        if (isPluginDisposed(this)) {
            throw {code: 410, msg: "Plugin lifecycle has ended", data: null};
        }
        const response = await fetchSyncPost("/api/petal/savePluginPublishData", {packageName: this.name, data}, undefined, false);
        if (response.code !== 0) {
            throw response;
        }
    }

    /**
     * 读取 /data/storage/petal/ 插件私有目录中的文件，成功回调会更新 data[storageName]。
     * 缓存值为 undefined 时先初始化为 ""；文件不存在（HTTP 202）或触发请求失败回调时，
     * Promise 会兑现为当前缓存值，而非拒绝，因此可能返回其他窗口删除文件前的旧内容。
     * 如需避免旧缓存回退，应在调用前执行 delete this.data[storageName]；
     * 此时读取失败会返回 ""，仍无法区分文件缺失、读取失败与空文件，也不能据此确认磁盘状态。
     * 负数错误码被请求层拦截等未触发回调的情况会使 Promise 持续等待，需要调用方自行设置超时。
     * 只读或发布会话不会在此方法中直接拒绝，但私有文件读取仍受内核权限限制；公开快照应使用 loadPublishData。
     * @returns 文件内容（解析后的 JSON 值或文本），或读取失败时的缓存值，不是统一的内核响应封装。
     * @throws 调用时插件实例已销毁为 410，存储名不含有效文件段（如 ".."、"."、空串）为 400；
     * 拒绝值均为 {code, msg, data: null}，生命周期检查优先于存储名检查。
     */
    public loadData(storageName: string): Promise<any> {
        if (isPluginDisposed(this)) {
            return Promise.reject({code: 410, msg: "Plugin lifecycle has ended", data: null});
        }
        const storagePath = getPluginStoragePath(this, storageName);
        if (storagePath === null) {
            return Promise.reject(getInvalidStorageNameError());
        }
        if (typeof this.data[storageName] === "undefined") {
            this.data[storageName] = "";
        }
        return new Promise((resolve) => {
            fetchPost("/api/file/getFile", {
                path: storagePath
            }, (response) => {
                this.data[storageName] = response;
                resolve(this.data[storageName]);
            }, null, () => {
                resolve(this.data[storageName]);
            });
        });
    }

    /**
     * 写入 /data/storage/petal/ 插件私有目录中的文件；对象会序列化为 JSON，其他值作为文件内容写入。
     * 写入成功后将传入值存入 data[storageName]；请求或内核写入失败时拒绝，缓存保持不变。
     * @returns 成功的内核响应 {code, msg, data}。
     * @throws 调用时插件实例已销毁为 410，只读或发布会话为 403，存储名不含有效文件段、序列化或创建文件失败为 400；
     * 拒绝值均为 {code, msg, data: null}，检查顺序为生命周期、只读或发布会话、存储名。
     */
    public async saveData(storageName: string, data: any): Promise<any | IWebSocketData> {
        if (isPluginDisposed(this)) {
            return Promise.reject({code: 410, msg: "Plugin lifecycle has ended", data: null});
        }
        if (window.siyuan.config.readonly || window.siyuan.isPublish) {
            return Promise.reject({
                code: 403,
                msg: "Readonly mode or publish mode",
                data: null
            });
        }
        const pathString = getPluginStoragePath(this, storageName);
        if (pathString === null) {
            return Promise.reject(getInvalidStorageNameError());
        }
        let file: File;
        try {
            const fileName = pathString.split("/").pop();
            if (typeof data === "object") {
                file = new File([new Blob([JSON.stringify(data)], {
                    type: "application/json"
                })], fileName);
            } else {
                file = new File([new Blob([data])], fileName);
            }
        } catch (e) {
            throw {
                code: 400,
                msg: e instanceof Error ? e.message : String(e),
                data: null,
            };
        }
        const formData = new ContractFormData({
            path: pathString,
            file,
            isDir: "false",
            app: Constants.SIYUAN_APPID,
        });
        const response = await writePluginStorage(() => fetchSyncPost("/api/file/putFile", formData));
        this.data[storageName] = data;
        return response;
    }

    /**
     * 删除 /data/storage/petal/ 插件私有目录中的文件。
     * 删除成功后清除当前实例的 data[storageName]；请求或内核删除失败时拒绝，缓存保持不变。
     * 不会直接清除其他前端实例的缓存，这些实例再次 loadData 时可能回退到旧内容。
     * @returns 成功的内核响应 {code, msg, data}。
     * @throws 调用时插件实例已销毁为 410，只读或发布会话为 403，存储名不含有效文件段为 400，拒绝值为 {code, msg, data: null}；
     * 检查顺序为生命周期、只读或发布会话、存储名。
     */
    public async removeData(storageName: string): Promise<IWebSocketData> {
        if (isPluginDisposed(this)) {
            return Promise.reject({code: 410, msg: "Plugin lifecycle has ended", data: null} as IWebSocketData);
        }
        if (window.siyuan.config.readonly || window.siyuan.isPublish) {
            return Promise.reject({
                code: 403,
                msg: "Readonly mode or publish mode",
                data: null
            } as IWebSocketData);
        }
        const storagePath = getPluginStoragePath(this, storageName);
        if (storagePath === null) {
            return Promise.reject(getInvalidStorageNameError());
        }
        const response = await writePluginStorage(() => fetchSyncPost("/api/file/removeFile", {
            path: storagePath,
            app: Constants.SIYUAN_APPID,
        }));
        if (!this.data) {
            this.data = {};
        }
        delete this.data[storageName];
        return response;
    }

    public getOpenedTab() {
        const tabs: { [key: string]: Custom[] } = {};
        const modelKeys = Object.keys(this.models);
        modelKeys.forEach(item => {
            tabs[item.startsWith(this.name) ? item.slice(this.name.length) : item] = [];
        });
        /// #if !MOBILE
        getAllModels().custom.forEach(item => {
            if (item.tab?.headElement && resolveCustomTabOwner(this.app, item.type, item.tab) === this.name) {
                const type = item.type.startsWith(this.name) ? item.type.slice(this.name.length) : item.type;
                (tabs[type] ||= []).push(item);
            }
        });
        /// #endif
        return tabs;
    }

    public pushNavigationHistory(options: {tabId: string, state: JSONValue}): boolean {
        /// #if !MOBILE
        return !isPluginDisposed(this) && !isSettingsWindow() && writeTabHistory(this, options, false);
        /// #else
        return false;
        /// #endif
    }

    public replaceNavigationHistory(options: {tabId: string, state: JSONValue}): boolean {
        /// #if !MOBILE
        return !isPluginDisposed(this) && !isSettingsWindow() && writeTabHistory(this, options, true);
        /// #else
        return false;
        /// #endif
    }

    public addTab(options: {
        onHistoryRestore?: TabHistoryRestore,
        type: string,
        destroy?: (this: Custom) => void,
        beforeDestroy?: (this: Custom) => void,
        resize?: (this: Custom) => void,
        update?: (this: Custom) => void,
        init: (this: Custom, custom: Custom) => void
    }) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        /// #if !MOBILE
        const type2 = this.name + options.type;
        this.models[type2] = (arg: { data: any, tab: Tab }) => {
            setCustomTabOwner(arg.tab, this.name);
            const customObj = new Custom({
                app: this.app,
                tab: arg.tab,
                type: type2,
                data: arg.data,
                init: (custom) => {
                    // init 内也可提交首条记录，此时 Tab.addModel 尚未执行。
                    registerTabHistory(this, custom, options.onHistoryRestore);
                    options.init.call(custom, custom);
                },
                beforeDestroy: options.beforeDestroy,
                destroy: options.destroy,
                resize: options.resize,
                update: options.update,
            });
            customObj.element.addEventListener("click", () => {
                clearOBG();
                setPanelFocus(customObj.element.parentElement.parentElement);
            });
            return customObj;
        };
        return this.models[type2];
        /// #endif
    }

    // Register a frontend action that the AI agent can discover and invoke. The action is exposed
    // to the LLM under the full name "plugin__<pluginName>__<name>" with the given description, and
    // is dispatched via the "frontend" tool. On uninstall, all registered actions are removed.
    /**
     * 按名称取密钥值（来自「设置 → 密钥和变量」的密钥库）。找不到时返回空字符串。
     * 密钥在内核侧加密存储，此处读到的是运行时明文；仅在本地管理员身份下可用。
     */
    public getSecret(name: string): string {
        const found = window.siyuan.config.secrets?.items?.find((item) => item.name === name);
        return found ? found.value : "";
    }

    /**
     * 按名称取变量值（来自「设置 → 密钥和变量」的变量库）。找不到时返回空字符串。
     * 变量以明文存储，用于非敏感配置。
     */
    public getVariable(name: string): string {
        const found = window.siyuan.config.variables?.items?.find((item) => item.name === name);
        return found ? found.value : "";
    }

    public addAgentCapability(options: {
        name: string,
        title?: string,
        description: string,
        inputSchema: Record<string, unknown>,
        outputSchema?: Record<string, unknown>,
        effects?: IAgentCapabilityEffects,
        actionEffects?: Record<string, IAgentCapabilityEffects>,
        handler: (args: Record<string, unknown>, app: App) => Promise<{
            result?: string;
            structuredContent?: unknown;
            error?: string;
        }>
    }): string {
        const name = options.name.trim();
        if (!name || !options.description.trim()) {
            throw new Error("Agent capability name and description are required");
        }
        const id = "plugin/frontend/" + encodeURIComponent(this.name) + "/" + encodeURIComponent(name);
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return id;
        }
        if (!this.agentCapabilities.some((capability) => capability.id === id)) {
            const generation = registerCapability({
                id,
                title: options.title,
                description: options.description,
                inputSchema: options.inputSchema,
                outputSchema: options.outputSchema,
                effects: options.effects,
                actionEffects: options.actionEffects,
                source: "plugin",
                ownerId: this.name,
                ownerName: this.displayName || this.name,
                handler: options.handler,
            });
            this.agentCapabilities.push({id, generation});
        }
        return id;
    }

    public addDock(options: {
        id?: string,
        config: IPluginDockTab,
        data: any,
        type: string,
        destroy?: (this: Custom | MobileCustom) => void,
        resize?: (this: Custom) => void,
        update?: (this: Custom | MobileCustom) => void,
        init: (this: Custom | MobileCustom, custom: Custom | MobileCustom) => void
    }) {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        const id = options.id || options.type;
        const type2 = this.name + options.type;
        const existingID = this.docks[type2]?.id;
        if (existingID && existingID !== id) {
            removePluginDock(this, existingID);
        }
        removePluginDock(this, id);
        if (typeof options.config.index === "undefined") {
            options.config.index = 1000;
        }
        this.docks[type2] = {
            id,
            config: options.config,
            /// #if MOBILE
            mobileModel: (element) => {
                const customObj = new MobileCustom({
                    element,
                    type: type2,
                    data: options.data,
                    init: options.init,
                    update: options.update,
                    destroy: options.destroy,
                });
                return customObj;
            },
            /// #else
            model: (arg: { tab: Tab }) => {
                const customObj = new Custom({
                    app: this.app,
                    tab: arg.tab,
                    type: type2,
                    data: options.data,
                    init: options.init,
                    destroy: options.destroy,
                    resize: options.resize,
                    update: options.update,
                });
                customObj.element.addEventListener("click", (event: MouseEvent) => {
                    setPanelFocus(customObj.element);
                    if (hasClosestByAttribute(event.target as HTMLElement, "data-type", "min")) {
                        getDockByType(type2).toggleModel(type2);
                    }
                });
                customObj.element.classList.add("sy__" + type2, "dockPanel");
                return customObj;
            }
            /// #endif
        };
        options.config.hotkey = updatePluginKeymap(this.name, type2, options.config.hotkey).default;
        addPluginDock(this);
        return this.docks[type2];
    }

    public removeDock(id: string) {
        if (isPluginDisposed(this)) {
            return;
        }
        removePluginDock(this, id);
    }

    public addFloatLayer = (options: {
        refDefs: IRefDefs[],
        x?: number,
        y?: number,
        targetElement?: HTMLElement,
        originalRefBlockIDs?: Record<string, string>,
        isBacklink: boolean,
    }) => {
        if (isPluginDisposed(this) || isSettingsWindow()) {
            return;
        }
        window.siyuan.blockPanels.push(new BlockPanel({
            app: this.app,
            originalRefBlockIDs: options.originalRefBlockIDs,
            targetElement: options.targetElement,
            isBacklink: options.isBacklink,
            x: options.x,
            y: options.y,
            refDefs: options.refDefs,
        }));
    };

    public updateProtyleToolbar(toolbar: Array<string | IMenuItem>) {
        return toolbar;
    }

    set protyleOptions(options: IProtyleOptions) {
        this.protyleOptionsValue = options;
    }

    get protyleOptions() {
        return this.protyleOptionsValue;
    }
}

export const hasPluginSetting = (plugin: Plugin) => Boolean(plugin.setting) ||
    plugin.openSetting !== Plugin.prototype.openSetting;
