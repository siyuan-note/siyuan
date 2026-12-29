import type {App} from "../index";
import {MenuItem} from "../menus/Menu";
import {isOnlyMeta, updateHotkeyTip} from "../protyle/util/compatibility";
import {isMobile} from "./functions";

export const tagClickAction = (preferBacklinks: boolean, alt: boolean, combine: boolean) =>
    combine ? "combine" : preferBacklinks !== alt ? "backlinks" : "search";

export const openTagTarget = (app: App, label: string, event?: MouseEvent, action?: "search" | "backlinks") => {
    const target = action || tagClickAction(window.siyuan.config.editor.tagClickMode === 1, !!event?.altKey,
        !!event && isOnlyMeta(event));
    const query = `#${label}#`;
    if (target === "backlinks" && !window.siyuan.isPublish) {
        const id = "tag:" + encodeURIComponent(label);
        /// #if MOBILE
        const {openMobileBacklinks}: typeof import("../mobile/util/openBacklinks") = require("../mobile/util/openBacklinks");
        void openMobileBacklinks(window.siyuan.mobile.editor?.protyle, id, undefined, app);
        /// #else
        const {openBacklink}: typeof import("../layout/dock/util") = require("../layout/dock/util");
        void openBacklink({app, blockId: id, rootId: id, title: query, reveal: true});
        /// #endif
        return;
    }
    /// #if MOBILE
    const {popSearch}: typeof import("../mobile/menu/search") = require("../mobile/menu/search");
    popSearch(app, {hasReplace: false, method: 0, hPath: "", idPath: [], k: query, r: "", page: 1});
    /// #else
    const {openGlobalSearch}: typeof import("../search/util") = require("../search/util");
    openGlobalSearch(app, query, target !== "combine", {method: 0});
    /// #endif
};

export const appendTagNavigation = (app: App, label: string) => {
    const lang = window.siyuan.languages;
    for (const action of ["search", "backlinks"] as const) {
        const search = action === "search";
        if (!search && window.siyuan.isPublish) continue;
        const alternate = search === (window.siyuan.config.editor.tagClickMode === 1);
        window.siyuan.menus.menu.append(new MenuItem({
            id: action,
            icon: search ? "iconSearch" : "iconLink",
            label: search ? lang.globalSearch : lang.backlinks,
            accelerator: isMobile() ? "" : (alternate ? updateHotkeyTip("⌥") + " " : "") + lang.click,
            click: () => openTagTarget(app, label, undefined, action),
        }).element);
    }
};
