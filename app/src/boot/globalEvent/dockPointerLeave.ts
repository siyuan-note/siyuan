import {setDockBarPointerOver} from "../../layout/dock/barVisibility";

export const bindDockPointerLeave = (host: Window, ios: boolean, isTouchHoverInput: () => boolean) => {
    const leave = () => {
        const {leftDock, rightDock, bottomDock} = host.siyuan.layout;
        for (const dock of [leftDock, rightDock]) {
            if (dock) {
                // 跨窗口后不再收到鼠标移动事件，收起面板前清除图标栏的悬停状态。
                setDockBarPointerOver(dock.elements[0].parentElement, false);
                dock.hideDockByHover();
            }
        }
        bottomDock?.hideDockByHover();
    };
    // 分屏移出时可能只收到鼠标事件。iPad 无坐标离开仍由原有的延迟逻辑处理。
    host.addEventListener("mouseout", (event) => {
        if (event.relatedTarget || event.buttons || isTouchHoverInput() || ios && event.clientX < 0 && event.clientY < 0) {
            return;
        }
        leave();
    });
    host.addEventListener("blur", () => {
        if (!isTouchHoverInput() && !host.document.activeElement?.matches("iframe, webview")) {
            leave();
        }
    });
    return leave;
};
