import {getIconByType} from "../../editor/getIcon";
import {decodeHTML, escapeAttr, escapeHtml, escapeSearchHighlight} from "../../util/escape";
import type {GlobalBreadcrumb} from "./globalPath";
import {getBreadcrumbCustomIcon} from "./icon";

export const breadcrumbItemContents = (item: GlobalBreadcrumb, options: {
    iconOnly?: boolean;
    hideIcon?: boolean;
    customIcon?: boolean;
    previewOnIcon?: boolean;
}) => {
    const previewAttrs = options.previewOnIcon && item.globalType !== "notebook" ?
        ` class="popover__block" data-id="${escapeAttr(item.id)}"` : "";
    const customIcon = !options.hideIcon && options.customIcon && getBreadcrumbCustomIcon(item.icon, "protyle-breadcrumb__graphic");
    const icon = options.hideIcon ? "" : customIcon ?
        (previewAttrs ? `<span class="popover__block protyle-breadcrumb__graphic" data-id="${escapeAttr(item.id)}">${customIcon}</span>` : customIcon) :
        `<svg aria-hidden="true"${previewAttrs}><use xlink:href="#${item.globalType === "notebook" ?
            "iconNotebook" : getIconByType(item.type, item.subType)}"></use></svg>`;
    const text = !options.iconOnly && item.name ?
        `<span class="protyle-breadcrumb__text" title="${escapeAttr(escapeHtml(decodeHTML(item.name)))}">${escapeSearchHighlight(item.name)}</span>` : "";
    return icon + text;
};

export const breadcrumbArrow = '<svg class="protyle-breadcrumb__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg>';
