import type {App} from "../index";
import {appendTagNavigation} from "../util/tagNavigation";
import {toggleMenu} from "./menuToggle";
import {MenuItem} from "./Menu";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {confirmCollectionRemoval} from "../protyle/util/collectionRemoval";
import {escapeHtml} from "../util/escape";
import {renameTag} from "../util/noRelyPCFunction";
import {getDockByType} from "../layout/tabUtil";
import {Tag} from "../layout/dock/Tag";
import {Constants} from "../constants";

export const openTagMenu = (element: HTMLElement, event: MouseEvent, labelName: string, app: App) => {
    toggleMenu({
        target: event.type === "contextmenu" ? element : (event.target as Element).closest(".b3-list-item__action") || element,
        toggle: event.type !== "contextmenu",
        build: (_menu, session) => {
            appendTagNavigation(app, labelName);
            if (!window.siyuan.config.readonly) {
                window.siyuan.menus.menu.append(new MenuItem({
                    icon: "iconEdit",
                    label: window.siyuan.languages.rename,
                    click: () => {
                        renameTag(labelName);
                    }
                }).element);
                window.siyuan.menus.menu.append(new MenuItem({
                    icon: "iconTrashcan",
                    label: window.siyuan.languages.remove,
                    click: async () => {
                        const preview = await fetchSyncPost("/api/tag/previewTagRemoval", {label: labelName});
                        if (preview.code !== 0) { return; }
                        const collections = await confirmCollectionRemoval(preview.data, `${window.siyuan.languages.confirmDelete} <b>${escapeHtml(labelName)}</b>?`);
                        if (collections === null) { return; }
                        fetchPost("/api/tag/removeTagWithCollections", {label: labelName, collections}, () => {
                            /// #if MOBILE
                            window.siyuan.mobile.docks.tag.update();
                            /// #else
                            const dockTag = getDockByType("tag");
                            (dockTag.data.tag as Tag).update();
                            /// #endif
                        });
                    }
                }).element);
            }
            window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_TAG);
            const button = event.type === "contextmenu" ? null : (event.target as Element).closest(".b3-list-item__action");
            const rect = (button || element).getBoundingClientRect();
            session.show(() => window.siyuan.menus.menu.popup({x: button ? rect.left : event.clientX, y: rect.bottom, h: rect.height}));
        },
    });
};
