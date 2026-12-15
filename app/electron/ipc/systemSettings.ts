// `siyuan-get` 的系统与界面设置命令：启动时选择工作空间、Linux 输入法兼容、辅助功能、代理、麦克风与拼写检查语言。
import * as electron from "electron";
import {paths} from "../shared/runtime";
import {readEnabledSetting, writeEnabledSetting} from "../startup/enabledSettingFile";
import {workspaceSelectionFile} from "../startup/lastWorkspace";
import {getAccessibilityState, setAccessibilityEnabled} from "../startup/accessibility";
import {getLinuxInputMethodState, setLinuxInputMethodEnabled} from "../startup/linuxInputMethod";
import {setProxy} from "../window/windowNavigation";
import type {GetHandler} from "./getContract";

const workspaceSelectionSetting: GetHandler = ({data, kernelTarget, isMainFrame, initialized}) => {
    if (!initialized || kernelTarget?.mode !== "local" || !isMainFrame) {
        throw new Error("Workspace selection setting is unavailable");
    }
    if (data.cmd === "setWorkspaceSelection") {
        if (typeof data.enabled !== "boolean") {
            throw new TypeError("Invalid workspace selection setting");
        }
        writeEnabledSetting(workspaceSelectionFile(paths.confDir), data.enabled);
        return {enabled: data.enabled};
    }
    return {enabled: readEnabledSetting(workspaceSelectionFile(paths.confDir))};
};

const getLinuxInputMethodSetting: GetHandler = ({data, kernelTarget, isMainFrame, initialized}) => {
    if (process.platform !== "linux" || !initialized || !kernelTarget || !isMainFrame) {
        throw new Error("Linux input method setting is unavailable");
    }
    const current = getLinuxInputMethodState();
    if (current.argumentsError) {
        throw current.argumentsError;
    }
    if (data.cmd === "setLinuxInputMethodSetting") {
        setLinuxInputMethodEnabled(data.enabled as boolean);
    }
    return {enabled: getLinuxInputMethodState().enabled, override: current.override};
};

const getAccessibilitySetting: GetHandler = ({data, kernelTarget, isMainFrame, initialized}) => {
    if (!initialized || !kernelTarget || !isMainFrame) {
        throw new Error("Accessibility setting is unavailable");
    }
    if (data.cmd === "setAccessibilitySetting") {
        setAccessibilityEnabled(paths.accessibilitySettingPath, data.enabled as boolean);
    }
    return getAccessibilityState();
};

const availableSpellCheckerLanguages: GetHandler = ({event}) =>
    event.sender.session.availableSpellCheckerLanguages;

const getMicrophone: GetHandler = () => electron.systemPreferences.getMediaAccessStatus("microphone");

const askMicrophone: GetHandler = () => electron.systemPreferences.askForMediaAccess("microphone");

const systemSettingHandlers: Record<string, GetHandler> = {
    "getWorkspaceSelection": workspaceSelectionSetting,
    "setWorkspaceSelection": workspaceSelectionSetting,
    "getLinuxInputMethodSetting": getLinuxInputMethodSetting,
    "setLinuxInputMethodSetting": getLinuxInputMethodSetting,
    "getAccessibilitySetting": getAccessibilitySetting,
    "setAccessibilitySetting": getAccessibilitySetting,
    "availableSpellCheckerLanguages": availableSpellCheckerLanguages,
    "setProxy": ({event, data}) => setProxy(data.proxyURL as string, event.sender, data.proxyMode as string),
    "getMicrophone": getMicrophone,
    "askMicrophone": askMicrophone,
};

export {systemSettingHandlers};
