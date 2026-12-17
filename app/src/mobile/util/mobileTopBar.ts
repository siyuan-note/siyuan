import {isMobileLandscape} from "./orientation";

const MOBILE_TOP_BAR_ELEMENT_IDS = ["toolbarSidebarLeft", "toolbarName", "toolbarNameReadonly", "toolbarSync", "toolbarSidebarRight"] as const;
export const MOBILE_TOP_BAR_MERGE_QUERY = "(min-width: 480px)";

let topBarElements: HTMLElement[];
let mergedBreadcrumbSpace: HTMLElement | undefined;

const getTopBarElements = () => {
    if (!topBarElements) {
        topBarElements = MOBILE_TOP_BAR_ELEMENT_IDS
            .map((id) => document.getElementById(id))
            .filter((element): element is HTMLElement => Boolean(element));
    }
    return topBarElements;
};

export const restoreMobileTopBarLayout = () => {
    const topBarElement = document.getElementById("mobileTopBar");
    if (!topBarElement) {
        return;
    }
    if (mergedBreadcrumbSpace) {
        mergedBreadcrumbSpace.classList.remove("protyle-breadcrumb__space--mobile-title");
        mergedBreadcrumbSpace = undefined;
    }
    getTopBarElements().forEach((element) => {
        if (element.parentElement !== topBarElement) {
            topBarElement.appendChild(element);
        }
    });
    document.body.classList.remove("mobile-topbar--merged");
};

export const updateMobileTopBarLayout = () => {
    const topBarElement = document.getElementById("mobileTopBar");
    const editorElement = document.getElementById("editor");
    if (!topBarElement || !editorElement) {
        return;
    }

    const breadcrumbSpace = editorElement.querySelector<HTMLElement>(".protyle-breadcrumb__space") ||
        document.querySelector<HTMLElement>(".protyle-breadcrumb--fullscreen .protyle-breadcrumb__space");
    // 分屏或窄窗口下即使设备横置，也要为标题和两侧操作保留空间。
    const merged = isMobileLandscape() && window.matchMedia(MOBILE_TOP_BAR_MERGE_QUERY).matches &&
        !editorElement.classList.contains("fn__none") && Boolean(breadcrumbSpace);
    const targetElement = merged ? breadcrumbSpace : topBarElement;
    if (!targetElement) {
        return;
    }

    if (mergedBreadcrumbSpace && mergedBreadcrumbSpace !== targetElement) {
        mergedBreadcrumbSpace.classList.remove("protyle-breadcrumb__space--mobile-title");
        mergedBreadcrumbSpace = undefined;
    }
    getTopBarElements().forEach((element) => {
        if (element.parentElement !== targetElement) {
            targetElement.appendChild(element);
        }
    });
    if (merged && breadcrumbSpace) {
        breadcrumbSpace.classList.add("protyle-breadcrumb__space--mobile-title");
        mergedBreadcrumbSpace = breadcrumbSpace;
    }
    document.body.classList.toggle("mobile-topbar--merged", merged);
};
