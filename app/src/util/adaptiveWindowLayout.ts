import {showMessage} from "../dialog/message";
import {getAllEditor} from "../layout/getAll";
import {flushPendingEditorSaves, getEditorSaveFailureVersion} from "../protyle/util/editorSave";
import {desktopModeCookie} from "./cookie";

type Layout = "desktop" | "mobile";

export const watchAdaptiveWindowLayout = (layout: Layout, getDocumentID: () => string,
                                            saveLayout: () => Promise<boolean>) => {
    if (!window.JSAndroid && !window.JSHarmony) return;
    const harmony = !!window.JSHarmony;
    const transitionParam = harmony ? "harmonyWindowLayout" : "androidFoldableLayout";
    const attribute = harmony ? "data-harmony-window-layout" : "data-android-foldable-layout";

    const startupURL = new URL(window.location.href);
    if (startupURL.searchParams.get(transitionParam) === "1") {
        startupURL.searchParams.delete(transitionParam);
        startupURL.searchParams.delete("url");
        window.history.replaceState(window.history.state, "", startupURL);
    }

    const root = document.documentElement;
    let switching = false;
    let retry: number;
    let composing = false;
    let inputVersion = 0;
    let failedTarget: Layout;
    const targetLayout = (): Layout | undefined => {
        const target = root.getAttribute(attribute);
        if (target !== "desktop" && target !== "mobile" || target === layout || desktopModeCookie.hasOverride()) return;
        return target;
    };
    const blocked = () => composing || document.hidden || window.siyuan.dialogs.length > 0 ||
        getAllEditor().some(editor => editor?.isUploading());
    const schedule = () => {
        if (!retry) retry = window.setTimeout(() => {
            retry = undefined;
            void switchLayout();
        }, 1000);
    };
    const switchLayout = async () => {
        if (switching) return;
        const target = targetLayout();
        if (!target || failedTarget === target) return;
        if (blocked()) {
            schedule();
            return;
        }
        switching = true;
        let navigating = false;
        const version = inputVersion;
        const failureVersion = getEditorSaveFailureVersion();
        try {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            await Promise.all(getAllEditor().filter(editor => editor?.protyle?.wysiwyg)
                .map(editor => editor.flushPendingTransactions()));
            await flushPendingEditorSaves(failureVersion);
            if (target !== targetLayout()) return;
            if (!await saveLayout()) throw new Error(window.siyuan.languages.settingsPendingSaveError);
            if (target !== targetLayout() || blocked() || inputVersion !== version) return;
            const destination = new URL(`/stage/build/${target}/`, window.location.origin);
            const id = getDocumentID();
            if (id) {
                destination.searchParams.set(transitionParam, "1");
                destination.searchParams.set("url", `siyuan://blocks/${id}`);
            }
            window.location.replace(destination);
            navigating = true;
            observer.disconnect();
        } catch (error) {
            failedTarget = target;
            console.warn("Could not switch the window layout", error);
            showMessage(window.siyuan.languages.settingsPendingSaveError, 6000, "error");
        } finally {
            if (!navigating) {
                switching = false;
                // 保存期间可能再次折叠或继续输入，重新读取当前目标。
                if (targetLayout() && !failedTarget) schedule();
            }
        }
    };
    const observer = new MutationObserver(() => {
        failedTarget = undefined;
        void switchLayout();
    });
    observer.observe(root, {attributes: true, attributeFilter: [attribute]});
    document.addEventListener("compositionstart", () => { composing = true; }, true);
    document.addEventListener("compositionend", () => { composing = false; }, true);
    document.addEventListener("input", () => { inputVersion++; }, true);
    document.addEventListener("visibilitychange", () => void switchLayout());
    void switchLayout();
};
