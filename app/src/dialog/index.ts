import {genUUID} from "../util/genID";
import {getZIndex, isAbove} from "../util/zIndex";
import {moveResize} from "./moveResize";
import {isMobile} from "../util/functions";
import {isNotCtrl} from "../protyle/util/compatibility";
import {Protyle} from "../protyle";
import {Constants} from "../constants";
import {destroyDialogBlockPanels, getDialogBlockPanel} from "../block/panelOwnership";
import {getAnchoredInputMask} from "./anchoredInput";
import {isMenuOverlayTarget} from "../menus/overlayOwnership";

export const renderDialogTitle = (title: string, icon?: string) => {
    if (!title || !icon || !/^icon[A-Za-z0-9]+$/.test(icon) || /^\s*(?:<svg\b|<img\b|\p{Extended_Pictographic})/iu.test(title)) {
        return title || "";
    }
    const tone = icon === "iconTriangleAlert" ? " ft__secondary" : icon === "iconTrashcan" ? " ft__error" : "";
    return `<span class="b3-dialog__title"><svg class="b3-dialog__icon${tone}" aria-hidden="true"><use xlink:href="#${icon}"></use></svg><span class="b3-dialog__title-text">${title}</span></span>`;
};

export class Dialog {
    private destroyCallback: (options?: IObject) => void;
    public element: HTMLElement;
    private id: string;
    private disableClose: boolean;
    private closeGuard: () => boolean;
    public editors: { [key: string]: Protyle };
    public data: any;
    private resizeCallback: (type: string) => void;
    private previousFocus: HTMLElement;
    private previousMenuTrigger: HTMLElement;
    private previousRange: Range;
    private destroying = false;
    private trapFocus = (event: KeyboardEvent) => {
        if (event.key !== "Tab" || this.destroying ||
            window.siyuan.dialogs[window.siyuan.dialogs.length - 1] !== this) {
            return;
        }
        // 对话框上方的菜单也需要约束 Tab，避免从菜单末尾进入背景。
        const menu = window.siyuan.menus.menu.element;
        const dialog = this.element.querySelector(".b3-dialog") as HTMLElement;
        const inputMask = getAnchoredInputMask();
        if (inputMask?.contains(document.activeElement) && isAbove(inputMask, dialog)) {
            return;
        }
        const popover = getDialogBlockPanel(this.element, document.activeElement);
        const activePopover = popover && isAbove(popover, dialog) ? popover : undefined;
        // 浮窗正文中的 Tab 由编辑器处理，保留列表、表格和代码块的缩进操作。
        if (activePopover && (document.activeElement as HTMLElement).isContentEditable &&
            document.activeElement.closest(".protyle-wysiwyg")) {
            return;
        }
        const ownedMenu = document.activeElement?.closest<HTMLElement>(".b3-menu");
        const activeOwnedMenu = ownedMenu && isMenuOverlayTarget(this.element, ownedMenu) ? ownedMenu : undefined;
        const reviewOutline = this.element.hasAttribute("data-flashcard-v2-review") &&
            document.activeElement?.closest<HTMLElement>("[data-workspace-review-outline-content]");
        const container = activeOwnedMenu || reviewOutline || (menu.contains(document.activeElement) && isAbove(menu, this.element.querySelector(".b3-dialog")) ?
            menu : activePopover || this.element.querySelector(".b3-dialog__container") as HTMLElement);
        const elements = Array.from(container.querySelectorAll<HTMLElement>(
            "a[href], button, input, select, textarea, [tabindex], [contenteditable]"
        )).filter(element => (element.tabIndex >= 0 || (element.isContentEditable && !element.hasAttribute("tabindex"))) &&
            !element.matches(":disabled") &&
            !element.closest("[inert]") && element.getClientRects().length &&
            getComputedStyle(element).visibility === "visible");
        elements.sort((a, b) => (a.tabIndex > 0 ? a.tabIndex : Infinity) - (b.tabIndex > 0 ? b.tabIndex : Infinity));
        const active = document.activeElement;
        if (!elements.length || !container.contains(active) || active === container ||
            (activePopover && container === activePopover && !elements.includes(active as HTMLElement)) ||
            (event.shiftKey ? active === elements[0] : active === elements[elements.length - 1])) {
            event.preventDefault();
            event.stopPropagation();
            (elements.length ? elements[event.shiftKey ? elements.length - 1 : 0] : container).focus({preventScroll: true});
        }
    };

    constructor(options: {
        positionId?: string,
        title?: string,
        titleIcon?: string,
        transparent?: boolean,
        content: string,
        width?: string,
        height?: string,
        destroyCallback?: (options?: IObject) => void,
        // 返回 false 时保留对话框，覆盖按钮、键盘、移动端返回和直接销毁调用。
        beforeClose?: () => boolean,
        disableClose?: boolean,
        hideCloseIcon?: boolean,
        disableAnimation?: boolean,
        resizeCallback?: (type: string) => void,
        containerClassName?: string
    }) {
        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement && activeElement !== document.body) {
            this.previousFocus = activeElement;
            // 菜单项打开对话框后通常会被移除，提前记住触发菜单的控件。
            const menu = window.siyuan.menus?.menu;
            if (menu?.data instanceof HTMLElement && menu.data.dataset.menu === "true" && menu.element.contains(activeElement)) {
                this.previousMenuTrigger = menu.data;
            }
            const selection = window.getSelection();
            if (activeElement.isContentEditable && selection?.rangeCount &&
                activeElement.contains(selection.getRangeAt(0).commonAncestorContainer)) {
                this.previousRange = selection.getRangeAt(0).cloneRange();
            }
        }
        this.resizeCallback = options.resizeCallback;
        this.disableClose = options.disableClose;
        this.closeGuard = options.beforeClose;
        this.id = genUUID();
        window.siyuan.dialogs.push(this);
        this.destroyCallback = options.destroyCallback;
        this.element = document.createElement("div") as HTMLElement;
        let left;
        let top;
        if (!isMobile() && options.positionId) {
            const dialogPosition = window.siyuan.storage[Constants.LOCAL_DIALOGPOSITION][options.positionId];
            if (dialogPosition) {
                if (dialogPosition.left + dialogPosition.width + 34 <= window.innerWidth &&
                    dialogPosition.top + dialogPosition.height <= window.innerHeight) {
                    left = dialogPosition.left + "px";
                    top = dialogPosition.top + "px";
                    options.width = dialogPosition.width + "px";
                    options.height = dialogPosition.height + "px";
                }
            }
        }
        this.element.innerHTML = `<div class="b3-dialog" style="z-index: ${++window.siyuan.zIndex};${typeof left === "string" ? "display:block" : ""}">
<div class="b3-dialog__scrim"${options.transparent ? ' style="background-color:transparent"' : ""}></div>
<div role="dialog" aria-modal="true" ${options.title ? `aria-labelledby="dialog-title-${this.id}" ` : ""}tabindex="-1" class="b3-dialog__container ${options.containerClassName || ""}" style="width:${options.width || "auto"};height:${options.height?.replace(/dvh/g, "vh") || "auto"};height:${options.height || "auto"};
left:${left || "auto"};top:${top || "auto"}">
  <svg class="b3-dialog__close${(!isMobile() || this.disableClose || options.hideCloseIcon) ? " fn__none" : ""}"><use xlink:href="#iconCloseRound"></use></svg>
  <div id="dialog-title-${this.id}" class="resize__move b3-dialog__header${options.title ? "" : " fn__none"}" ${(isMobile() &&options.title) ? 'style="padding-right: 38px;"' : ""} onselectstart="return false;">${renderDialogTitle(options.title, options.titleIcon)}</div>
  <div class="b3-dialog__body">${options.content}</div>
  <div class="resize__rd"></div><div class="resize__ld"></div><div class="resize__lt"></div><div class="resize__rt"></div><div class="resize__r"></div><div class="resize__d"></div><div class="resize__t"></div><div class="resize__l"></div>
</div></div>`;

        this.element.querySelector(".b3-dialog__scrim").addEventListener("click", (event) => {
            if (!this.disableClose) {
                this.destroy();
            }
            event.preventDefault();
            event.stopPropagation();
        });
        if (!this.disableClose) {
            this.element.querySelector(".b3-dialog__close").addEventListener("click", (event) => {
                this.destroy();
                event.preventDefault();
                event.stopPropagation();
            });
        }
        if (options.disableAnimation) {
            // 禁用动画时先设置打开状态，确保聚焦和定位使用最终尺寸。
            this.element.classList.add("b3-dialog--open");
        }
        document.body.append(this.element);
        document.addEventListener("keydown", this.trapFocus, true);
        (this.element.querySelector(".b3-dialog__container") as HTMLElement).focus({preventScroll: true});
        if (!options.disableAnimation) {
            setTimeout(() => {
                this.element.classList.add("b3-dialog--open");
            }, Constants.TIMEOUT_OPENDIALOG);
        }
        moveResize(this.element.querySelector(".b3-dialog__container"), options.resizeCallback);
    }

    public resize() {
        if (this.resizeCallback) {
            const containerElement = this.element.querySelector(".b3-dialog__container") as HTMLElement;
            if (containerElement && containerElement.style.maxWidth !== "none") {
                this.resizeCallback("l");
            }
        }
    }

    public destroy(options?: IObject) {
        if (this.destroying || this.closeGuard?.() === false) {
            return;
        }
        this.destroying = true;
        this.element.dataset.dialogClosing = "true";
        document.removeEventListener("keydown", this.trapFocus, true);
        this.element.classList.remove("b3-dialog--open");
        const menu = window.siyuan.menus.menu;
        const menuZIndex = isAbove(menu.element, this.element.querySelector(".b3-dialog")) ? getZIndex(menu.element) : undefined;
        setTimeout(() => {
            // 仅清理关闭开始时位于对话框上方的同一次菜单，保留之后打开的内容。
            if (menuZIndex !== undefined && window.siyuan.menus.menu === menu && getZIndex(menu.element) === menuZIndex) {
                menu.remove();
            }
            const activeElement = document.activeElement;
            const restoreFocus = activeElement === document.body || this.element.contains(activeElement);
            this.element.remove();
            try {
                this.destroyCallback?.(options);
            } finally {
                // 关闭回调失败时也注销对话框，避免残留状态阻止再次打开。
                window.siyuan.dialogs.find((item, index) => {
                    if (item.id === this.id) {
                        window.siyuan.dialogs.splice(index, 1);
                        return true;
                    }
                });
                // 调用方和上层对话框已接管焦点时，不覆盖其焦点；失效或隐藏的触发元素不再恢复。
                const target = this.previousFocus?.isConnected ? this.previousFocus : this.previousMenuTrigger;
                const topDialog = window.siyuan.dialogs[window.siyuan.dialogs.length - 1];
                const targetPopover = topDialog && getDialogBlockPanel(topDialog.element, target);
                if (restoreFocus && document.activeElement === document.body && target?.isConnected &&
                    target.getClientRects().length && getComputedStyle(target).visibility === "visible" &&
                    !target.closest("[inert]") && (!topDialog || topDialog.element.contains(target) ||
                        (targetPopover && isAbove(targetPopover, topDialog.element.querySelector(".b3-dialog"))))) {
                    target.focus({preventScroll: true});
                    if (document.activeElement === target && this.previousRange?.startContainer.isConnected &&
                        this.previousRange.endContainer.isConnected && target.contains(this.previousRange.commonAncestorContainer)) {
                        const selection = window.getSelection();
                        selection.removeAllRanges();
                        selection.addRange(this.previousRange);
                    }
                }
                // https://github.com/siyuan-note/siyuan/issues/10475
                document.getElementById("drag")?.classList.remove("fn__hidden");
            }
        }, Constants.TIMEOUT_DBLCLICK);
        destroyDialogBlockPanels(this.element);
    }

    public bindInput(inputElement: HTMLInputElement | HTMLTextAreaElement, enterEvent?: () => void, bindEnter = true) {
        inputElement.focus();
        let timeStamp: number;
        inputElement.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.isComposing) {
                event.preventDefault();
                return;
            }
            if (event.key === "Escape" && !event.repeat) {
                this.destroy();
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (!event.shiftKey && isNotCtrl(event) && event.key === "Enter" && enterEvent && bindEnter && !event.repeat) {
                if (timeStamp && event.timeStamp - timeStamp < Constants.TIMEOUT_INPUT) {
                    return;
                }
                timeStamp = event.timeStamp;
                enterEvent();
                event.preventDefault();
                event.stopPropagation();
            }
        });
    }
}
