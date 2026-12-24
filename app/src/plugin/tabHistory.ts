import type {Custom} from "../layout/dock/Custom";
import {Tab} from "../layout/Tab";
import {getActiveTab} from "../layout/tabUtil";
import {getInstanceById} from "../layout/util";
import type {JSONValue} from "../types/api";
import type {Plugin} from "./index";
import {getCustomTabOwner} from "./customTabOwner";

export type TabHistoryDirection = "back" | "forward";
export type TabHistoryRestore = (this: Custom, state: JSONValue, direction: TabHistoryDirection) => void | Promise<void>;

interface TabBinding {
    plugin: Plugin;
    custom: Custom;
    restore?: TabHistoryRestore;
    instance: symbol;
    restoring?: boolean;
}

// 历史仅保留实例标识和快照，避免通过历史引用已关闭的页签、DOM 和插件回调。
const bindings = new WeakMap<Tab, TabBinding>();
const inactive = new WeakSet<Plugin>();
const snapshots = new WeakMap<IBackStack, {instance: symbol, json: string}>();

export const registerTabHistory = (plugin: Plugin, custom: Custom, restore?: TabHistoryRestore) => {
    bindings.set(custom.tab, {plugin, custom, restore, instance: Symbol()});
};

export const deactivateTabHistory = (plugin: Plugin) => {
    inactive.add(plugin);
};

// 将页签解析与导航栈分开。当前仅恢复原窗口中仍然存活的同一实例。
const resolveTab = (tabId: string) => {
    if (!tabId || !window.siyuan.layout?.centerLayout) {
        return;
    }
    const tab = getInstanceById(tabId);
    if (!(tab instanceof Tab) || !tab.headElement?.isConnected || !tab.panelElement.isConnected) {
        return;
    }
    const binding = bindings.get(tab);
    if (!binding || inactive.has(binding.plugin) || getCustomTabOwner(tab) !== binding.plugin.name ||
        !binding.custom.app.plugins.includes(binding.plugin) || (tab.model && tab.model !== binding.custom)) {
        return;
    }
    return binding;
};

export const createTabEntry = (plugin: Plugin, tabId: string, state: JSONValue): IBackStack | undefined => {
    const binding = resolveTab(tabId);
    if (!binding || binding.plugin !== plugin || binding.restoring) {
        return;
    }
    try {
        const json = JSON.stringify(state, (_key, value) => {
            if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol" ||
                (typeof value === "number" && !Number.isFinite(value))) {
                throw new TypeError("Invalid JSON value");
            }
            return value;
        });
        const entry: IBackStack = {id: tabId, type: "plugin"};
        snapshots.set(entry, {instance: binding.instance, json});
        return entry;
    } catch {
        return;
    }
};

export const canRestoreTab = (entry: IBackStack) => {
    const snapshot = snapshots.get(entry);
    return !!snapshot && resolveTab(entry.id)?.instance === snapshot.instance;
};

export const restoreTab = async (entry: IBackStack, direction: TabHistoryDirection) => {
    const binding = resolveTab(entry.id);
    const snapshot = snapshots.get(entry);
    if (!binding || binding.instance !== snapshot?.instance) {
        return false;
    }
    if (binding.restoring) {
        return "cancelled";
    }
    const {custom, restore} = binding;
    const tab = custom.tab;
    const previous = getActiveTab();
    binding.restoring = true;
    try {
        tab.parent.switchTab(tab.headElement);
        if (restore) {
            await restore.call(custom, JSON.parse(snapshot.json), direction);
        }
        if (!canRestoreTab(entry)) {
            return false;
        }
        // 用户可以切到不写历史的其他页签，完成旧回调时不要再移动导航位置。
        return getActiveTab() === tab ? true : "cancelled";
    } catch (error) {
        console.error("Failed to restore plugin tab history", error);
        // 回调失败且没有其他目标时，不能停留在恢复失败的页签上。
        if (previous && previous !== tab && previous.panelElement.isConnected && getActiveTab() === tab) {
            previous.parent.switchTab(previous.headElement);
        }
        return false;
    } finally {
        binding.restoring = false;
    }
};
