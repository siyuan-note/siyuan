import {Constants} from "../constants";

export const bindHarmonyTopBarTouch = (toolbar: HTMLElement) => {
    const documentSelf = toolbar.ownerDocument;
    if (!documentSelf.body.classList.contains("body--harmony") ||
        documentSelf.documentElement.dataset.frontend !== "desktop") {
        return;
    }

    const getAction = (target: EventTarget | null) => {
        const action = target instanceof Element ? target.closest("#toolbar > .toolbar__item, #toolbar > [data-topbar-entry]") : null;
        return action instanceof HTMLElement && action.parentElement === toolbar ? action : undefined;
    };

    let pressed: {action: HTMLElement; pointerId: number; x: number; y: number} | undefined;
    let tapped: HTMLElement | undefined;
    documentSelf.addEventListener("pointerdown", event => {
        const action = event.isPrimary && event.pointerType === "touch" ? getAction(event.target) : undefined;
        pressed = action ? {action, pointerId: event.pointerId, x: event.clientX, y: event.clientY} : undefined;
        tapped = undefined;
    }, true);
    documentSelf.addEventListener("pointerup", event => {
        if (pressed?.pointerId !== event.pointerId) {
            return;
        }
        if (getAction(event.target) === pressed.action &&
            Math.abs(event.clientX - pressed.x) < Constants.SIZE_DRAG_THRESHOLD &&
            Math.abs(event.clientY - pressed.y) < Constants.SIZE_DRAG_THRESHOLD) {
            tapped = pressed.action;
        }
        pressed = undefined;
    }, true);
    documentSelf.addEventListener("pointercancel", event => {
        if (pressed?.pointerId === event.pointerId) {
            pressed = undefined;
        }
    }, true);

    // ArkWeb 可能将触摸点击派发给顶栏容器；仅在按下和抬起命中同一按钮时恢复该点击。
    toolbar.addEventListener("click", event => {
        const action = tapped;
        tapped = undefined;
        if (!action || !("pointerType" in event) || event.pointerType !== "touch" ||
            getAction(event.target) || action.parentElement !== toolbar || !action.getClientRects().length ||
            action.matches(":disabled, [aria-disabled=true], .toolbar__item--disabled")) {
            return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();
        action.click();
    }, true);
};
