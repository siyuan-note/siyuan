import {ipcRenderer} from "electron";
import {Constants} from "../constants";
import {setToolbarLeftMac} from "../util/functions";
import {initWindowControlsOverlay} from "./windowControlsOverlay";

type TWindowButton = "minimize" | "maximize" | "close";

export interface IWindowButtonLayout {
    left: TWindowButton[];
    right: TWindowButton[];
}

const WINDOW_BUTTONS: TWindowButton[] = ["minimize", "maximize", "close"];
// 每种按钮对应的元素；最大化与还原按窗口状态二选一显示，位置始终相邻。
const WINDOW_BUTTON_SELECTORS: Record<TWindowButton, string[]> = {
    minimize: ["#minWindow"],
    maximize: ["#maxWindow", "#restoreWindow"],
    close: ["#closeWindow"],
};

let layoutPromise: Promise<IWindowButtonLayout | undefined>;

// 只接受主进程返回的已知按钮，且每个按钮最多出现一次，异常数据回退为默认布局。
export const normalizeWindowButtonLayout = (value: unknown): IWindowButtonLayout | undefined => {
    if (!value || typeof value !== "object" || !("left" in value) || !Array.isArray(value.left) ||
        !("right" in value) || !Array.isArray(value.right)) {
        return;
    }
    const seen = new Set<TWindowButton>();
    const pick = (items: unknown[]) => items.reduce<TWindowButton[]>((buttons, item) => {
        const button = WINDOW_BUTTONS.find(name => name === item);
        if (button && !seen.has(button)) {
            seen.add(button);
            buttons.push(button);
        }
        return buttons;
    }, []);
    const left = pick(value.left);
    const right = pick(value.right);
    // 保留用户明确设置的空布局，无法识别的返回值则沿用默认按钮。
    if (!left.length && !right.length && (value.left.length || value.right.length)) return;
    return {left, right};
};

// Linux 的 KDE Plasma 会话按 KWin 的标题栏按钮设置排列，其他环境返回 undefined 并保持默认布局。
export const loadWindowButtonLayout = () => {
    if (process.platform !== "linux") {
        return Promise.resolve(undefined);
    }
    if (!layoutPromise) {
        layoutPromise = ipcRenderer.invoke(Constants.SIYUAN_GET, {cmd: "getWindowButtonLayout"})
            .then(normalizeWindowButtonLayout, (): undefined => undefined);
    }
    return layoutPromise;
};

// 按布局把按钮移动到左右容器，未出现在布局中的按钮移除；左侧容器仅在需要时创建。
export const placeWindowButtons = (container: HTMLElement, layout: IWindowButtonLayout,
    getLeftContainer?: () => HTMLElement) => {
    // 移动前先取出全部按钮元素，移入左侧容器后不再能从原容器查到。
    const buttonElements = new Map(WINDOW_BUTTONS.map(button => [button, WINDOW_BUTTON_SELECTORS[button]
        .map(selector => container.querySelector<HTMLElement>(selector)).filter(Boolean)]));
    const elements = (button: TWindowButton) => buttonElements.get(button);
    const placed = new Set<TWindowButton>();
    const left = layout.left.length > 0 && getLeftContainer ? getLeftContainer() : undefined;
    // 无法提供左侧容器时，左侧按钮依次排在右侧按钮之前，仍保留 KDE 中的相对顺序。
    const rightButtons = [...(left ? [] : layout.left), ...layout.right];
    rightButtons.forEach(button => {
        elements(button).forEach(item => container.append(item));
        placed.add(button);
    });
    if (left) {
        layout.left.forEach(button => {
            elements(button).forEach(item => left.append(item));
            placed.add(button);
        });
    }
    WINDOW_BUTTONS.forEach(button => {
        if (!placed.has(button)) elements(button).forEach(item => item.remove());
    });
    // 与 KDE 一样，贴近窗口边缘的按钮额外留出边距。按按钮类型标记，最大化与还原切换显示时边距保持不变。
    if (left) elements(layout.left[0]).forEach(item => item.classList.add("toolbar__item--kde-start"));
    if (rightButtons.length > 0) {
        elements(rightButtons[rightButtons.length - 1]).forEach(item => item.classList.add("toolbar__item--kde-end"));
    }
    // 右侧不再有窗口按钮时，恢复工具栏右侧留白，避免最右侧图标贴近窗口边缘。
    container.closest(".toolbar")?.classList.toggle("toolbar--no-right-controls", rightButtons.length === 0);
};

// KDE Breeze 窗口装饰按钮的图形，坐标与 Breeze 绘制按钮时使用的 18×18 网格一致：
// 最小化为向下的折线，最大化为向上的折线，还原为菱形，关闭为叉号。
// 这些图形模仿系统标题栏而不是应用图标，因此直接内联，不随图标主题变化。
const KDE_BUTTON_GLYPHS: Record<string, string> = {
    minWindow: "M4 7L9 12L14 7",
    maxWindow: "M4 11L9 6L14 11",
    restoreWindow: "M4 9L9 4L14 9L9 14Z",
    closeWindow: "M5 5L13 13M13 5L5 13",
};

// 把默认按钮换成 KDE Breeze 外观：圆形悬停底色，关闭按钮悬停时为红色圆形。
export const applyKdeWindowButtonStyle = (container: HTMLElement) => {
    Object.keys(KDE_BUTTON_GLYPHS).forEach(id => {
        const item = container.querySelector<HTMLElement>("#" + id);
        if (!item) return;
        item.classList.remove("toolbar__item--win", "toolbar__item--close");
        item.classList.add("toolbar__item--kde");
        if (id === "closeWindow") item.classList.add("toolbar__item--kde-close");
        item.innerHTML = `<svg viewBox="0 0 18 18"><circle class="toolbar__kde-bg" cx="9" cy="9" r="9"></circle><path class="toolbar__kde-glyph" d="${KDE_BUTTON_GLYPHS[id]}"></path></svg>`;
    });
};

const KDE_BUTTON_SIZE = 18;

// 最外侧按钮到窗口侧边的距离与按钮到窗口顶边的距离相等。按钮在标题栏内垂直居中，
// 因此边距取 (标题栏高度 - 按钮直径) / 2；标题栏高度随窗口类型、界面密度、主题和隐藏顶栏变化，故按实际高度计算。
export const getKdeEdgeSpacing = (height: number) => Math.max(0, (height - KDE_BUTTON_SIZE) / 2);

const observeKdeEdgeSpacing = (element: HTMLElement) => {
    const update = () => {
        const height = element.getBoundingClientRect().height;
        if (height > 0) element.style.setProperty("--b3-kde-edge-spacing", getKdeEdgeSpacing(height) + "px");
    };
    new ResizeObserver(update).observe(element);
    update();
};

// 主窗口和设置窗口共用本机窗口控件及其命令，关闭行为由各窗口提供。
// getLeftContainer 用于桌面环境把按钮放在标题栏左侧时创建对应容器。
export const initWindowControls = (container: HTMLElement, close: () => void, getLeftContainer?: () => HTMLElement) => {
    if (initWindowControlsOverlay(container)) return;
    container.insertAdjacentHTML("beforeend", `<div class="toolbar__item ariaLabel toolbar__item--win" aria-label="${window.siyuan.languages.min}" id="minWindow">
    <svg><use xlink:href="#iconMin"></use></svg>
</div>
<div aria-label="${window.siyuan.languages.max}" class="ariaLabel toolbar__item toolbar__item--win" id="maxWindow">
    <svg><use xlink:href="#iconMax"></use></svg>
</div>
<div aria-label="${window.siyuan.languages.restore}" class="ariaLabel toolbar__item toolbar__item--win" id="restoreWindow">
    <svg><use xlink:href="#iconRestore"></use></svg>
</div>
<div aria-label="${window.siyuan.languages.close}" class="ariaLabel toolbar__item toolbar__item--close" id="closeWindow">
    <svg><use xlink:href="#iconClose"></use></svg>
</div>`);
    container.querySelector("#restoreWindow").addEventListener("click", () => {
        ipcRenderer.send(Constants.SIYUAN_CMD, "restore");
    });
    container.querySelector("#maxWindow").addEventListener("click", () => {
        ipcRenderer.send(Constants.SIYUAN_CMD, "maximize");
    });
    const minimize = container.querySelector("#minWindow");
    minimize.addEventListener("click", () => {
        if (!minimize.classList.contains("window-controls__item--disabled")) {
            ipcRenderer.send(Constants.SIYUAN_CMD, "minimize");
        }
    });
    container.querySelector("#closeWindow").addEventListener("click", close);
    // 只有 KDE 会话会返回布局，此时同时采用 KDE 的按钮位置与外观。
    void loadWindowButtonLayout().then(layout => {
        if (!layout) return;
        applyKdeWindowButtonStyle(container);
        placeWindowButtons(container, layout, getLeftContainer);
        observeKdeEdgeSpacing(container);
        if (layout.left.length > 0 && getLeftContainer) observeKdeEdgeSpacing(getLeftContainer());
    });
};

// 左侧窗口按钮与 macOS 红绿灯一样占用标题栏起始位置，复用 --b3-toolbar-left-mac 让全屏面包屑和页签避让。
export const observeLeftWindowControls = (element: HTMLElement) => {
    const update = () => {
        const width = element.getBoundingClientRect().width;
        if (width > 0) {
            document.body.style.setProperty("--b3-toolbar-left-mac", (width + 8) + "px");
        } else {
            document.body.style.removeProperty("--b3-toolbar-left-mac");
        }
    };
    new ResizeObserver(update).observe(element);
    update();
};

// 默认的全屏右侧留白按三个按钮计算，按钮布局改变后改用右侧容器的实际宽度。
export const observeRightWindowControls = (element: HTMLElement) => {
    const update = () => {
        document.body.style.setProperty("--b3-fullscreen-controls-width", element.getBoundingClientRect().width + "px");
    };
    new ResizeObserver(update).observe(element);
    update();
};

export const applyWindowState = (command: string) => {
    switch (command) {
        case "focus": document.body.classList.remove("body--blur"); break;
        case "blur": document.body.classList.add("body--blur"); break;
        case "maximize": document.body.classList.add("body--maximize"); break;
        case "unmaximize": document.body.classList.remove("body--maximize"); break;
        case "enter-full-screen":
        case "leave-full-screen":
            document.body.classList.toggle("body--fullscreen", command === "enter-full-screen");
            setToolbarLeftMac(window.siyuan.storage[Constants.LOCAL_ZOOM]);
            break;
    }
};
