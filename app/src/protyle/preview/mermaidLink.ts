import type {App} from "../../index";
import {toggleMenu} from "../../menus/menuToggle";
import {escapeHtml} from "../../util/escape";
import {processSiYuanUri} from "../../util/uri";
import {isOnlyMeta} from "../util/compatibility";
import {getMermaidLinks} from "../render/mermaidLinks";

export const handleMermaidLink = (app: App, event: MouseEvent) => {
    const target = (event.target as Element).closest("[data-mermaid-link]");
    const links = target && getMermaidLinks(target);
    if (!links) {
        return false;
    }
    event.stopPropagation();
    event.preventDefault();
    if (event.type === "dblclick" || event.detail > 1) {
        return true;
    }
    const open = (uri: string) => processSiYuanUri(app, uri, event, isOnlyMeta(event));
    if (links.length === 1) {
        open(links[0].uri);
    } else {
        toggleMenu({
            target,
            build: menu => links.forEach(link => menu.addItem({
                label: escapeHtml(link.label || link.uri),
                click: () => { open(link.uri); },
            })),
            show: menu => {
                const rect = target.getBoundingClientRect();
                menu.popup({x: rect.left, y: rect.bottom, h: rect.height});
            },
        });
    }
    return true;
};
