import {dragOverScroll, stopScrollAnimation} from "../boot/globalEvent/dragover";
import {hideTooltip} from "../dialog/tooltip";

const selector = '[data-type="reorder"]';

// 列表的直接子元素与草稿一一对应。只在松开手柄时提交一次移动，渲染期间取消未完成的拖拽。
export const bindFlashcardReorder = (list: HTMLElement, move: (from: number, to: number) => void) => {
    let cancel: () => void;
    const handleFor = (target: EventTarget) => (target as Element).closest<HTMLButtonElement>(selector);
    const commit = (from: number, to: number) => {
        if (from === to || to < 0 || to >= list.childElementCount) { return; }
        move(from, to);
        const handle = list.children[to].querySelector<HTMLButtonElement>(selector);
        handle.focus({preventScroll: true});
        handle.scrollIntoView({block: "nearest"});
    };
    list.addEventListener("keydown", event => {
        const handle = handleFor(event.target);
        if (!handle || handle.disabled || cancel || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
        const from = [...list.children].indexOf(handle.parentElement);
        let to: number;
        switch (event.key) {
            case "ArrowUp": to = from - 1; break;
            case "ArrowDown": to = from + 1; break;
            case "Home": to = 0; break;
            case "End": to = list.childElementCount - 1; break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        commit(from, to);
    });
    list.addEventListener("pointerdown", event => {
        const handle = handleFor(event.target);
        if (!handle || handle.disabled || cancel || event.button !== 0 || !event.isPrimary) { return; }
        const rows = [...list.children];
        const row = handle.parentElement;
        const from = rows.indexOf(row);
        const {pointerId, clientY} = event;
        const controller = new AbortController();
        const {signal} = controller;
        let scroller = list;
        while (scroller.parentElement && !["auto", "scroll"].includes(getComputedStyle(scroller).overflowY)) {
            scroller = scroller.parentElement;
        }
        let y = clientY;
        let marker: Element;
        let to = from;
        const update = () => {
            marker?.classList.remove("card__v2-insert-before", "card__v2-insert-after");
            const index = rows.findIndex(item => {
                const rect = item.getBoundingClientRect();
                return y < rect.top + rect.height / 2;
            });
            const slot = index < 0 ? rows.length : index;
            to = slot > from ? slot - 1 : slot;
            if (to === from) { return; }
            marker = rows[to];
            marker.classList.add(to < from ? "card__v2-insert-before" : "card__v2-insert-after");
        };
        handle.setPointerCapture(pointerId);
        cancel = () => {
            controller.abort();
            cancel = undefined;
            stopScrollAnimation();
            row.classList.remove("card__v2-dragging");
            marker?.classList.remove("card__v2-insert-before", "card__v2-insert-after");
            if (handle.hasPointerCapture(pointerId)) { handle.releasePointerCapture(pointerId); }
        };
        handle.addEventListener("pointermove", e => {
            if (e.pointerId !== pointerId) { return; }
            if (!row.classList.contains("card__v2-dragging")) {
                if (Math.abs(e.clientY - clientY) < 4) { return; }
                hideTooltip();
                row.classList.add("card__v2-dragging");
                scroller.addEventListener("scroll", update, {signal});
            }
            y = e.clientY;
            update();
            dragOverScroll(e, scroller.getBoundingClientRect(), scroller, "y", () => handle.isConnected && !signal.aborted);
        }, {signal});
        handle.addEventListener("pointerup", e => {
            if (e.pointerId !== pointerId) { return; }
            cancel();
            commit(from, to);
        }, {signal});
        // 对话框关闭移除手柄时，浏览器会把丢失捕获的事件发送给 document。
        document.addEventListener("lostpointercapture", e => {
            if (e.pointerId === pointerId) { cancel(); }
        }, {signal});
        handle.addEventListener("pointercancel", cancel, {signal});
        window.addEventListener("blur", cancel, {signal});
        window.addEventListener("keydown", e => {
            if (e.key === "Escape") {
                e.stopPropagation();
                e.preventDefault();
                cancel();
            }
        }, {signal, capture: true});
    });
    return (disabled = false) => {
        cancel?.();
        for (const row of list.children) {
            let handle = row.querySelector<HTMLButtonElement>(selector);
            if (!handle) {
                handle = document.createElement("button");
                handle.type = "button";
                handle.dataset.type = "reorder";
                handle.className = "block__icon block__icon--show block__icon--inset card__v2-handle ariaLabel";
                handle.setAttribute("aria-label", window.siyuan.languages.customSort);
                handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown Home End");
                handle.innerHTML = '<svg aria-hidden="true"><use xlink:href="#iconDrag"></use></svg>';
                row.prepend(handle);
            }
            handle.setAttribute("aria-description", row.getAttribute("aria-label") ||
                row.querySelector("summary, .b3-list-item__text")?.textContent || "");
            handle.disabled = disabled || list.childElementCount < 2;
        }
    };
};
