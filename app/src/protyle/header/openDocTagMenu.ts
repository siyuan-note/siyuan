import {isMobile} from "../../util/functions";
import {isLastPointerMouse} from "../../util/touchDragBridge";
import {appendTagNavigation} from "../../util/tagNavigation";
import {toggleMenu} from "../../menus/menuToggle";
import {escapeHtmlTextAndAttr} from "../../util/escape";
import {MenuItem} from "../../menus/Menu";
import {Constants} from "../../constants";
import {genTagList, renameTag} from "../../util/noRelyPCFunction";
import {upDownHint} from "../../util/upDownHint";
import {setPosition} from "../../util/setPosition";
import {encodeBase64, writeText} from "../util/compatibility";
import {removeZWJ} from "../util/normalizeText";
import {hasClosestByClassName} from "../util/hasClosest";
import {
    buildSemanticInlineHTML,
    getSemanticInlineVisibleText,
    transformSemanticInlineHTML
} from "../util/inlineElementMarker";

interface IDocTagMenuOptions {
    protyle: IProtyle;
    tagsElement: HTMLElement;
    update: (oldTag: string, tag: string) => void;
    remove: (tag: string) => void;
}

const copyTag = async (protyle: IProtyle, tag: string) => {
    const canonicalHTML = buildSemanticInlineHTML("tag", escapeHtmlTextAndAttr(tag));
    const textSiyuan = transformSemanticInlineHTML(canonicalHTML, "legacy");
    const textHTML = `<!--data-siyuan='${encodeBase64(textSiyuan)}'-->${removeZWJ(protyle.lute.BlockDOM2HTML(textSiyuan))}`;
    try {
        await navigator.clipboard.write([
            new ClipboardItem({
                "text/plain": new Blob([tag], {type: "text/plain"}),
                "text/html": new Blob([textHTML], {type: "text/html"}),
            })
        ]);
    } catch (e) {
        writeText(tag);
    }
};

export const bindDocTagMenu = (options: IDocTagMenuOptions) => {
    const {tagsElement, protyle} = options;
    let press: {tag: HTMLElement, touch: Touch, time: number};
    tagsElement.addEventListener("contextmenu", event => {
        press = undefined;
        const tag = (event.target as Element).closest<HTMLElement>(".b3-chip");
        if (event.shiftKey || protyle.disabled || !tag || !tagsElement.contains(tag)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        openDocTagMenu(options, tag, {x: event.clientX, y: event.clientY});
    });
    if (!isMobile()) {
        return;
    }
    // 文档标签由拖动桥接处理，原生长按菜单会被拦截，松手时再区分长按和排序。
    tagsElement.addEventListener("touchstart", event => {
        const tag = event.target as HTMLElement;
        press = !protyle.disabled && event.touches.length === 1 && tag.matches(".b3-chip") && !isLastPointerMouse() ?
            {tag, touch: event.touches[0], time: event.timeStamp} : undefined;
    }, {passive: true});
    tagsElement.addEventListener("touchcancel", () => {
        press = undefined;
    });
    tagsElement.addEventListener("touchend", event => {
        const start = press;
        press = undefined;
        const end = event.changedTouches[0];
        if (!start || event.defaultPrevented || event.touches.length || !end || end.identifier !== start.touch.identifier ||
            event.timeStamp - start.time < Constants.TIMEOUT_LONGPRESS || window.siyuan.touchDragActive ||
            Math.abs(end.clientX - start.touch.clientX) >= Constants.SIZE_DRAG_THRESHOLD ||
            Math.abs(end.clientY - start.touch.clientY) >= Constants.SIZE_DRAG_THRESHOLD ||
            protyle.disabled || !tagsElement.contains(start.tag)) {
            return;
        }
        event.preventDefault();
        openDocTagMenu(options, start.tag, {x: end.clientX, y: end.clientY});
    }, {passive: false});
};

const openDocTagMenu = (options: IDocTagMenuOptions, tagElement: HTMLElement, position: IPosition) => {
    const mobile = isMobile();
    toggleMenu({
        target: tagElement,
        toggle: !mobile,
        build: (_menu, session) => {
            const tagName = getSemanticInlineVisibleText(tagElement).trim();
            let inputElement: HTMLInputElement;
            let skipUpdate = false;
            window.siyuan.menus.menu.removeCB = () => {
                if (!skipUpdate && !options.protyle.disabled && options.tagsElement.contains(tagElement)) {
                    options.update(tagName, inputElement.value.trim());
                }
            };
            window.siyuan.menus.menu.element.setAttribute("data-name", Constants.MENU_DOC_TAG);
            const suggestions = mobile ? '<div class="fn__none b3-list b3-list--background"></div>' :
                '<div class="fn__none b3-list fn__flex-1 b3-list--background protyle-hint" style="position: fixed"></div>';
            window.siyuan.menus.menu.append(new MenuItem({
                id: "tag",
                iconHTML: "",
                type: "readonly",
                label: `<input ${Constants.ATTRIBUTE_MENU_KEYMAP}="true" class="b3-text-field fn__block" style="margin: 4px 0" placeholder="${window.siyuan.languages.tag}">${suggestions}`,
                bind(element) {
                    const listElement = element.querySelector(".b3-list") as HTMLElement;
                    inputElement = element.querySelector("input");
                    inputElement.value = tagName;
                    const renderTagList = () => {
                        genTagList(listElement, inputElement.value.trim());
                        if (!mobile) {
                            const inputRect = inputElement.getBoundingClientRect();
                            setPosition(listElement, inputRect.right + 8, inputRect.top, inputRect.height);
                        }
                    };
                    inputElement.addEventListener("compositionend", renderTagList);
                    inputElement.addEventListener("input", (event: InputEvent) => {
                        event.stopPropagation();
                        if (!event.isComposing) {
                            renderTagList();
                        }
                    });
                    inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
                        if (event.isComposing) {
                            return;
                        }
                        if (!listElement.classList.contains("fn__none")) {
                            event.stopPropagation();
                            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                                upDownHint(listElement, event);
                            } else if (event.key === "Enter" || event.key === "Escape") {
                                event.preventDefault();
                                listElement.classList.add("fn__none");
                            }
                            if (event.key === "Enter") {
                                const currentElement = listElement.querySelector(".b3-list-item--focus") as HTMLElement;
                                if (currentElement) {
                                    inputElement.value = currentElement.dataset.type === "new" ?
                                        currentElement.querySelector("mark").textContent.trim() : currentElement.textContent.trim();
                                }
                            }
                            return;
                        }
                        if (event.key === "Enter") {
                            window.siyuan.menus.menu.remove();
                            event.preventDefault();
                            event.stopPropagation();
                        } else if (event.key === "Escape") {
                            window.siyuan.menus.menu.removeCB = null;
                        }
                    });
                    listElement.addEventListener("click", (event) => {
                        const listItemElement = hasClosestByClassName(event.target as HTMLElement, "b3-list-item");
                        if (!listItemElement) {
                            return;
                        }
                        inputElement.value = listItemElement.dataset.type === "new" ?
                            listItemElement.querySelector("mark").textContent.trim() : listItemElement.textContent.trim();
                        listElement.classList.add("fn__none");
                        inputElement.focus();
                    });
                }
            }).element);
            window.siyuan.menus.menu.append(new MenuItem({id: "separator_1", type: "separator"}).element);
            appendTagNavigation(options.protyle.app, tagName);
            window.siyuan.menus.menu.append(new MenuItem({
                id: "rename",
                label: window.siyuan.languages.rename,
                icon: "iconEdit",
                click() {
                    window.siyuan.menus.menu.remove();
                    renameTag(tagName);
                }
            }).element);
            window.siyuan.menus.menu.append(new MenuItem({id: "separator_2", type: "separator"}).element);
            window.siyuan.menus.menu.append(new MenuItem({
                id: "copy",
                label: window.siyuan.languages.copy,
                icon: "iconCopy",
                click() {
                    void copyTag(options.protyle, tagName);
                }
            }).element);
            window.siyuan.menus.menu.append(new MenuItem({
                id: "remove",
                label: window.siyuan.languages.remove,
                icon: "iconTrashcan",
                click() {
                    skipUpdate = true;
                    if (!options.protyle.disabled && options.tagsElement.contains(tagElement)) {
                        options.remove(tagName);
                    }
                }
            }).element);
            if (mobile) {
                session.show(() => window.siyuan.menus.menu.fullscreen());
            } else {
                session.show(() => window.siyuan.menus.menu.popup(position));
                inputElement.focus();
                inputElement.select();
            }
        },
    });
};
