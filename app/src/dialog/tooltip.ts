import {escapeHtml} from "../util/escape";
import {isMobile} from "../util/functions";
import {emitToPlugins, forEachPluginSubscriber} from "../plugin/EventBusCore";
import {initHoverInput, isTouchHoverInput} from "../util/hoverInput";
import type {IWindowControlsOverlay} from "../boot/windowControlsOverlay";

const CONTROL_TOOLTIP_SELECTOR = ".ariaLabel, [data-tooltip-shortcut]";
const INTERACTIVE_TOOLTIP_SELECTOR = "a, button, input, select, textarea, [contenteditable='true'], [tabindex], [role='button']";
let tooltipAnchor: Element;

export const isTooltipOpenFor = (target: Element) => tooltipAnchor === target &&
    !document.getElementById("tooltip")?.classList.contains("fn__none");

// 已显示的交互提示保留内部操作，不因切换输入源而提前关闭。
export const isInteractiveTooltipTarget = (target: EventTarget | null) => {
    const tooltip = document.getElementById("tooltip");
    return target instanceof Node && Boolean(tooltip?.classList.contains("tooltip--interactive")) &&
        !tooltip.classList.contains("fn__none") && tooltip.contains(target);
};

export const controlTooltip = (target: Element) => {
    let message = target.getAttribute("aria-label") || "";
    if (target.getAttribute("data-tooltip-encoding") !== "none") {
        try {
            message = decodeURIComponent(message);
        } catch (error) {
            // 保留包含不完整 URI 转义的提示文本。
        }
    }
    const shortcut = target.getAttribute("data-tooltip-shortcut");
    return shortcut ? [message, escapeHtml(shortcut)].filter(Boolean).join(" · ") : message;
};

export const bindKeyboardTooltips = (root: HTMLElement) => {
    let anchor: Element;
    const clear = () => {
        if (anchor && isTooltipOpenFor(anchor)) { hideTooltip(); }
        anchor = undefined;
    };
    root.addEventListener("focusin", (event) => {
        const target = event.target as Element;
        if (target.matches(CONTROL_TOOLTIP_SELECTOR) && target.matches(":focus-visible") &&
            !target.classList.contains("b3-tooltips")) {
            const message = controlTooltip(target);
            if (message) {
                anchor = target;
                showTooltip(message, target);
            }
        }
    });
    root.addEventListener("focusout", clear);
    return clear;
};

// 无编辑器的窗口复用提示框渲染，不注册块预览事件。
export const initTooltips = () => {
    initHoverInput();
    document.addEventListener("mouseover", (event: MouseEvent) => {
        if (isTouchHoverInput()) {
            return;
        }
        const target = (event.target as Element).closest(CONTROL_TOOLTIP_SELECTOR);
        if (target === tooltipAnchor && target?.classList.contains("b3-tooltips")) {
            // 同一控件改用 CSS 提示时，不再保留原先的浮层提示。
            hideTooltip();
            return;
        }
        if (target && !target.classList.contains("b3-tooltips")) {
            const message = controlTooltip(target);
            if (message) {
                showTooltip(message, target, undefined, event);
                return;
            }
        }
        const tooltip = document.getElementById("tooltip");
        if (!tooltip.contains(event.target as Node) || tooltip.clientHeight >= tooltip.scrollHeight) {
            hideTooltip(event.target);
        }
    });
    document.addEventListener("mouseleave", hideTooltip);
};

export const showTooltip = (
    message: string,
    target: Element,
    tooltipClass?: string,
    event?: MouseEvent,
    space: number = 0.5,
    positionOverride?: string,
) => {
    if (isMobile() || !message) {
        return;
    }
    const isHoverTooltip = !!event && tooltipClass !== "error";
    if (isTouchHoverInput() && isHoverTooltip) {
        const content = document.createElement("div");
        content.innerHTML = window.DOMPurify.sanitize(message);
        if (!content.querySelector(INTERACTIVE_TOOLTIP_SELECTOR)) {
            return;
        }
    }
    const messageElement = document.getElementById("tooltip");
    const showDetail = {
        message,
        target,
        tooltipElement: messageElement,
    };
    emitToPlugins("before-show-tooltip", showDetail);
    message = showDetail.message;
    if (!message) {
        hideTooltip();
        return;
    }
    let targetRect = target.getBoundingClientRect();
    // 跨行元素
    const clientRects = Array.from(target.getClientRects());
    if (clientRects.length > 1) {
        if (event) {
            // 选择鼠标附近的矩形
            clientRects.forEach(item => {
                if (event.clientY >= item.top - 3 && event.clientY <= item.bottom) {
                    targetRect = item;
                }
            });
        } else {
            // 选择宽度最大的矩形
            let lastWidth = 0;
            clientRects.forEach(item => {
                if (item.width > lastWidth) {
                    targetRect = item;
                }
                lastWidth = item.width;
            });
        }
    }
    if (targetRect.height === 0) {
        hideTooltip();
        return;
    }
    messageElement.className = tooltipClass ? `tooltip tooltip--${tooltipClass}` : "tooltip";
    tooltipAnchor = target;
    messageElement.innerHTML = window.DOMPurify.sanitize(message);
    const interactive = Boolean(messageElement.querySelector(INTERACTIVE_TOOLTIP_SELECTOR));
    messageElement.classList.toggle("tooltip--interactive", interactive);
    messageElement.classList.toggle("tooltip--hover", isHoverTooltip && !interactive);
    // 避免原本的 top 和 left 影响计算
    messageElement.removeAttribute("style");
    // 普通提示不拦截目标点击，包含链接或控件的提示仍可交互。
    if (!interactive) {
        messageElement.style.pointerEvents = "none";
    }
    const position = positionOverride || target.getAttribute("data-position");
    const parentRect = target.parentElement.getBoundingClientRect();
    const southGap = (gap: number) => isHoverTooltip && !interactive && space !== 0
        ? Math.max(gap, parseFloat(getComputedStyle(messageElement).getPropertyValue("--b3-tooltips-south-gap")) || 0)
        : gap;

    let left;
    let top;
    if (position === "parentE") {
        // parentE: file tree and outline、backlink & viewcard
        top = Math.max(0, parentRect.top - (messageElement.clientHeight - parentRect.height) / 2);
        if (top > window.innerHeight - messageElement.clientHeight) {
            top = window.innerHeight - messageElement.clientHeight;
        }
        left = parentRect.right + 8;
        if (left + messageElement.clientWidth > window.innerWidth) {
            left = parentRect.left - messageElement.clientWidth - 8;
        }
    } else if (position === "parentW") {
        // ${number}parentW: av 属性视图 & col & select
        top = Math.max(0, parentRect.top - (messageElement.clientHeight - parentRect.height) / 2);
        if (top > window.innerHeight - messageElement.clientHeight) {
            top = window.innerHeight - messageElement.clientHeight;
        }
        left = parentRect.left - messageElement.clientWidth;
        if (left < 0) {
            left = parentRect.right;
        }
    } else if (position?.endsWith("west")) {
        // west: gutter & 标题图标 & av relation
        const positionDiff = parseInt(position) || space;
        top = Math.max(0, targetRect.top - (messageElement.clientHeight - targetRect.height) / 2);
        if (top > window.innerHeight - messageElement.clientHeight) {
            top = window.innerHeight - messageElement.clientHeight;
        }
        left = targetRect.left - messageElement.clientWidth - positionDiff;
        if (left < 0) {
            left = targetRect.right;
        }
    } else if (position?.endsWith("east")) {
        // east: 布局菜单
        const positionDiff = parseInt(position) || space;
        top = Math.max(0, targetRect.top - (messageElement.clientHeight - targetRect.height) / 2);
        if (top > window.innerHeight - messageElement.clientHeight) {
            top = window.innerHeight - messageElement.clientHeight;
        }
        left = targetRect.right + positionDiff;
        if (left + messageElement.clientWidth > window.innerWidth) {
            left = targetRect.left - messageElement.clientWidth - positionDiff;
        }
    } else if (position?.endsWith("north")) {
        // north: av 视图，列，多选描述, protyle-icon
        const positionDiff = parseInt(position) || space;
        left = Math.max(0, targetRect.left - (messageElement.clientWidth - targetRect.width) / 2);
        top = targetRect.top - messageElement.clientHeight - positionDiff;
        if (top < 0) {
            const below = targetRect.bottom + southGap(positionDiff);
            if (targetRect.top - positionDiff < window.innerHeight - below) {
                top = below;
                messageElement.style.maxHeight = (window.innerHeight - top) + "px";
            } else {
                top = 0;
                messageElement.style.maxHeight = (targetRect.top - positionDiff) + "px";
            }
        }
        if (left + messageElement.clientWidth > window.innerWidth) {
            left = window.innerWidth - messageElement.clientWidth;
        }
    } else {
        // ${number}south & 默认值
        const positionDiff = parseInt(position) || space;
        left = Math.max(0, targetRect.left - (messageElement.clientWidth - targetRect.width) / 2);
        top = targetRect.bottom + southGap(positionDiff);

        if (top + messageElement.clientHeight > window.innerHeight) {
            if (targetRect.top - positionDiff > window.innerHeight - top) {
                top = Math.max(0, targetRect.top - positionDiff - messageElement.clientHeight);
                messageElement.style.maxHeight = (targetRect.top - positionDiff) + "px";
            } else {
                messageElement.style.maxHeight = (window.innerHeight - top) + "px";
            }
        }
        if (left + messageElement.clientWidth > window.innerWidth) {
            left = window.innerWidth - messageElement.clientWidth;
        }
    }
    // 原生窗口按钮显示在页面之上，提示框进入其区域时向下避让。
    if (document.documentElement.classList.contains("window-controls-overlay") &&
        !document.body.classList.contains("body--fullscreen")) {
        const overlay = (navigator as Navigator & {windowControlsOverlay?: IWindowControlsOverlay}).windowControlsOverlay;
        if (overlay?.visible) {
            const safe = overlay.getTitlebarAreaRect();
            if (top < safe.bottom && (Math.max(0, left) + messageElement.clientWidth > safe.right || left < safe.left)) {
                top = safe.bottom + 4;
                const available = Math.max(0, window.innerHeight - top - 4);
                const maxHeight = parseFloat(getComputedStyle(messageElement).maxHeight);
                messageElement.style.maxHeight = Math.min(Number.isFinite(maxHeight) ? maxHeight : available, available) + "px";
            }
        }
    }
    messageElement.style.top = top + "px";
    messageElement.style.left = Math.max(0, left) + "px";
    // 与 data-position 同套风格：触发元素可用 data-delay 指定悬浮延迟（毫秒），未设置时沿用 SCSS 默认值
    const tooltipDelay = target.getAttribute("data-delay");
    if (tooltipDelay) {
        messageElement.style.animationDelay = tooltipDelay + "ms";
    }
};

export const hideTooltip = (hoverTarget?: EventTarget | Event) => {
    if (hoverTarget instanceof Node && tooltipAnchor?.contains(hoverTarget)) {
        return;
    }
    tooltipAnchor = undefined;
    const messageElement = document.getElementById("tooltip");
    if (messageElement.classList.contains("fn__none")) {
        return;
    }
    forEachPluginSubscriber("before-hide-tooltip", eventBus => {
        eventBus.emit("before-hide-tooltip", {
            tooltipElement: messageElement,
        });
    });
    messageElement.classList.add("fn__none");
};
