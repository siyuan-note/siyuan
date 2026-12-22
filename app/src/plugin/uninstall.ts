import type {App} from "../index";
import type {Plugin} from "./index";
import {cancelPluginColorPickers} from "../colorPicker/owners";
import {cancelPluginDatePickers} from "../datePicker/owners";
/// #if !MOBILE
import {getAllModels, getAllTabs} from "../layout/getAll";
import {deactivateTabHistory} from "./tabHistory";
import {updateNavigationButtons} from "../util/backForward";
import {Custom} from "../layout/dock/Custom";
import {resizeTopBar} from "../layout/util";
import {setTabPosition} from "../layout/tabUtil";
/// #endif
import {Constants} from "../constants";
import {setStorageVal} from "../protyle/util/compatibility";
import {getAllEditor} from "../layout/getAll";
import {unregisterCapability} from "../layout/dock/agent/frontendCapabilities";
import {unregisterFlashcardV2PluginTypes} from "../card/flashcardV2Plugin";
import {cancelAssetUploadsByPlugin} from "../protyle/upload/pluginEvent";
import {removeBreadcrumbButtons} from "./breadcrumbButton";
import {refreshDockCatalog} from "../config/entryVisibility/catalog";
import {isWindow} from "../util/functions";
import {destroyEventBus} from "./EventBusCore";
import {unregisterPluginCommands} from "./commandAdapter";
import {sendGlobalShortcut} from "../boot/globalEvent/globalShortcut";
import {releaseTrackedRangesByPlugin} from "../protyle/util/trackedRange";
import {isSettingsWindow} from "../config/setting/windowContext";
import {markCustomTabUninstalled, rememberCustomTabPlugins, resolveCustomTabOwner} from "./customTabOwner";
/// #if !MOBILE
import {applyTopBarEntryVisibility} from "../config/entryVisibility/runtime";
/// #endif

const runCleanup = (plugin: Pick<Plugin, "name">, step: string, callback: () => unknown) => {
    try {
        const result = callback();
        if (result && typeof (result as Promise<void>).then === "function") {
            void Promise.resolve(result).catch(error => {
                console.error(`plugin ${plugin.name} ${step} cleanup error:`, error);
            });
        }
    } catch (error) {
        console.error(`plugin ${plugin.name} ${step} cleanup error:`, error);
    }
};

export const destroyPluginByName = (app: App, name: string) => {
    const plugin = {name};
    rememberCustomTabPlugins(app, [name]);
    if (!isSettingsWindow()) {
        runCleanup(plugin, "dock storage", () => {
            const pluginDocks = window.siyuan.storage?.[Constants.LOCAL_PLUGIN_DOCKS] || {};
            delete pluginDocks[name];
            if (window.siyuan.storage) { window.siyuan.storage[Constants.LOCAL_PLUGIN_DOCKS] = pluginDocks; }
            setStorageVal(Constants.LOCAL_PLUGIN_DOCKS, pluginDocks);
        });
        /// #if !MOBILE
        getAllTabs().forEach(tab => runCleanup(plugin, "custom tab", () => {
            if (!tab.headElement) { return; }
            const data = tab.headElement.getAttribute("data-initdata");
            const saved = data ? JSON.parse(data) as ILayoutJSON : undefined;
            const type = tab.model instanceof Custom ? tab.model.type :
                saved?.instance === "Custom" ? saved.customModelType : undefined;
            if (resolveCustomTabOwner(app, type, tab) === name) {
                markCustomTabUninstalled(tab);
                tab.parent.removeTab(tab.id, false, false);
            }
        }));
        runCleanup(plugin, "closed tabs", () => {
            const belongsToPlugin = (data: ILayoutJSON): boolean => {
                if (data.instance === "Custom" && resolveCustomTabOwner(app, data.customModelType) === name) { return true; }
                const children = Array.isArray(data.children) ? data.children : data.children ? [data.children] : [];
                return children.some(child => belongsToPlugin(child));
            };
            const closed = window.siyuan.storage?.[Constants.LOCAL_CLOSED_TABS];
            if (Array.isArray(closed)) {
                const retained = closed.filter(item => !belongsToPlugin(item));
                window.siyuan.storage[Constants.LOCAL_CLOSED_TABS] = retained;
                setStorageVal(Constants.LOCAL_CLOSED_TABS, retained);
            }
        });
        /// #endif
    }
    runCleanup(plugin, "icons", () => document.querySelector(`svg[data-name="${name}"]`)?.remove());
    runCleanup(plugin, "style", () => document.getElementById("pluginsStyle" + name)?.remove());
};

export const beginPluginTeardown = (plugin: Plugin) => {
    /// #if !MOBILE
    if (!isSettingsWindow()) {
        runCleanup(plugin, "tab history", () => {
            deactivateTabHistory(plugin);
            updateNavigationButtons();
        });
    }
    /// #endif
    cancelPluginColorPickers(plugin);
    cancelPluginDatePickers(plugin);
    runCleanup(plugin, "commands", () => unregisterPluginCommands(plugin));
    runCleanup(plugin, "asset upload", () => cancelAssetUploadsByPlugin(plugin));
    runCleanup(plugin, "tracked ranges", () => releaseTrackedRangesByPlugin(plugin));
};

export const destroyPlugin = (app: App, plugin: Plugin, isUninstall: boolean) => {
    beginPluginTeardown(plugin);
    runCleanup(plugin, "kernel", () => plugin.kernel.destroy());
    runCleanup(plugin, "event bus", () => destroyEventBus(plugin.eventBus));
    if (isUninstall) { destroyPluginByName(app, plugin.name); }
    // 移除插件页签。
    /// #if !MOBILE
    runCleanup(plugin, "custom tabs", () => {
        getAllModels().custom.forEach(custom => {
            if (!isUninstall && custom.tab?.headElement && resolveCustomTabOwner(app, custom.type, custom.tab) === plugin.name) {
                runCleanup(plugin, "custom tab", () => {
                    if (custom.update) {
                        return custom.update();
                    }
                });
            }
        });
    });
    /// #endif
    // 移除顶栏按钮。
    runCleanup(plugin, "top bar", () => {
        plugin.topBarIcons.forEach(item => runCleanup(plugin, "top bar", () => item.remove()));
        plugin.topBarIcons.length = 0;
    });
    runCleanup(plugin, "breadcrumb", () => removeBreadcrumbButtons(plugin.name));
    // 移除插件注册的 Agent 能力。
    runCleanup(plugin, "agent capability", () => {
        plugin.agentCapabilities.forEach((capability) => runCleanup(plugin, "agent capability", () =>
            unregisterCapability(capability.id, capability.generation)));
    });
    runCleanup(plugin, "flashcard type", () => unregisterFlashcardV2PluginTypes(plugin.name));
    /// #if !MOBILE
    // 移除状态栏元素。
    runCleanup(plugin, "status bar", () => {
        plugin.statusBarIcons.forEach(item => runCleanup(plugin, "status bar", () => item.remove()));
    });
    // 移除插件停靠栏。
    runCleanup(plugin, "dock", () => {
        Object.keys(plugin.docks).forEach(key => {
            runCleanup(plugin, "dock", () => {
                if (window.siyuan.layout.leftDock && Object.keys(window.siyuan.layout.leftDock.data).includes(key)) {
                    window.siyuan.layout.leftDock.remove(key);
                } else if (window.siyuan.layout.rightDock && Object.keys(window.siyuan.layout.rightDock.data).includes(key)) {
                    window.siyuan.layout.rightDock.remove(key);
                } else if (window.siyuan.layout.bottomDock && Object.keys(window.siyuan.layout.bottomDock.data).includes(key)) {
                    window.siyuan.layout.bottomDock.remove(key);
                }
            });
        });
    });
    /// #endif
    const index = app.plugins.indexOf(plugin);
    if (index > -1) {
        app.plugins.splice(index, 1);
    }
    if (!isSettingsWindow()) runCleanup(plugin, "dock catalog", () => refreshDockCatalog(app.plugins));
    /// #if !MOBILE
    if (!isSettingsWindow()) {
        runCleanup(plugin, "top bar catalog", () => applyTopBarEntryVisibility());
        runCleanup(plugin, "top bar layout", () => resizeTopBar());
        runCleanup(plugin, "tab layout", () => setTabPosition(true));
    }
    /// #endif
    /// #if MOBILE
    // 移动端卸载插件后，若无任何插件停靠栏则隐藏插件入口图标。
    runCleanup(plugin, "mobile plugin entry", () => {
        if (app.plugins.every(item => Object.keys(item.docks).length === 0)) {
            const pluginTabElement = document.querySelector("[data-type='sidebar-plugin-tab']");
            pluginTabElement?.classList.add("fn__none");
            if (pluginTabElement?.classList.contains("toolbar__icon--active")) {
                const fallbackTabElement = pluginTabElement.parentElement?.querySelector<HTMLElement>(
                    "[data-type$='-tab']:not(.fn__none)"
                );
                if (fallbackTabElement) {
                    fallbackTabElement.dispatchEvent(new MouseEvent("click", {bubbles: true}));
                } else {
                    pluginTabElement.classList.remove("toolbar__icon--active");
                    document.querySelector("[data-type='sidebar-plugin']")?.classList.add("fn__none");
                    const sidePanel = pluginTabElement.closest<HTMLElement>(".side-panel");
                    if (sidePanel) {
                        sidePanel.style.transform = "";
                    }
                }
            }
        }
    });
    /// #endif
    runCleanup(plugin, "icons", () => document.querySelector(`svg[data-name="${plugin.name}"]`)?.remove());
    runCleanup(plugin, "editor toolbar", () => {
        getAllEditor().forEach(editor => {
            runCleanup(plugin, "editor toolbar", () => editor.protyle.toolbar.update(editor.protyle));
        });
    });
    runCleanup(plugin, "style", () => document.getElementById("pluginsStyle" + plugin.name)?.remove());
    runCleanup(plugin, "commands", () => unregisterPluginCommands(plugin));
    /// #if !BROWSER
    if (!isWindow()) {
        if (window.siyuan.languages?.["_trayMenu"]) {
            runCleanup(plugin, "global shortcut sync", () => sendGlobalShortcut(app));
        }
    }
    /// #endif
};
