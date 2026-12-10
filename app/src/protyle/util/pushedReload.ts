import {Constants} from "../../constants";
import {reloadProtyle} from "./reload";

export const createPushedDocumentReload = (protyle: IProtyle, flushInput: () => Promise<void>, destroyed: () => boolean) => {
    let pendingRoot: string;
    let running = false;
    let compositionTarget: Node;
    let inputVersion = 0;
    let lastInput = 0;
    let timer: ReturnType<typeof setTimeout>;

    const schedule = () => {
        clearTimeout(timer);
        if (pendingRoot && !running && !compositionTarget?.isConnected && !destroyed()) {
            timer = setTimeout(run, Math.max(0, lastInput + Constants.TIMEOUT_INPUT - Date.now()));
        }
    };

    const run = async () => {
        const rootID = pendingRoot;
        pendingRoot = undefined;
        const current = () => !destroyed() && protyle.block.rootID === rootID;
        if (!current()) {
            return;
        }
        running = true;
        const version = inputVersion;
        const canApply = () => {
            if (!current()) {
                return false;
            }
            if (compositionTarget?.isConnected || inputVersion !== version) {
                pendingRoot ||= rootID;
                return false;
            }
            return true;
        };
        try {
            await flushInput();
            if (canApply()) {
                // 读取开始后如果还有新的输入，重新保存并读取，避免用旧快照替换本地正文。
                await new Promise<void>(resolve => reloadProtyle(protyle, false, undefined, resolve, resolve, canApply));
            }
        } catch (error) {
            console.error(error);
        } finally {
            running = false;
            schedule();
        }
    };

    const trackInput = (event: Event) => {
        const target = event.target as Node;
        if (!protyle.wysiwyg.element.contains(target) && !protyle.title?.editElement?.contains(target)) {
            return;
        }
        if (event.type === "compositionstart") {
            compositionTarget = target;
        } else if (event.type === "compositionend") {
            compositionTarget = undefined;
        }
        inputVersion++;
        lastInput = Date.now();
        schedule();
    };
    ["compositionstart", "compositionend", "input"].forEach(type =>
        protyle.element.addEventListener(type, trackInput, true));
    return (rootID: string) => {
        pendingRoot = rootID;
        schedule();
    };
};
