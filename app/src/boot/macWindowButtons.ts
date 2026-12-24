import {ipcRenderer} from "electron";
import {Constants} from "../constants";

const sendPosition = (zoom: number, height?: number) => {
    const size = Constants.SIZE_ZOOM.find(item => item.zoom === zoom);
    if (!size) return;
    if (height === 0) return;
    const {x, y} = size.position;
    // 缩放表以 32px 顶栏为基准，顶栏高度变化时将按钮移动高度差的一半。
    const offset = height === undefined ? 0 : (height - 32) * zoom / 2;
    ipcRenderer.send(Constants.SIYUAN_CMD, {
        cmd: "setTrafficLightPosition",
        zoom,
        position: {x, y: Math.max(0, Math.round(y + offset))},
    });
};

export const updateMacWindowButtonPosition = (zoom: number) => {
    if (process.platform !== "darwin") return;
    sendPosition(zoom, document.getElementById("toolbar")?.getBoundingClientRect().height);
};

export const observeMacWindowButtonPosition = (toolbar: HTMLElement) => {
    if (process.platform !== "darwin") return;
    let previousHeight = toolbar.getBoundingClientRect().height;
    sendPosition(window.siyuan.storage[Constants.LOCAL_ZOOM], previousHeight);
    new ResizeObserver(([entry]) => {
        const height = entry.borderBoxSize[0].blockSize;
        if (height === previousHeight) return;
        previousHeight = height;
        sendPosition(window.siyuan.storage[Constants.LOCAL_ZOOM], height);
    }).observe(toolbar, {box: "border-box"});
};
