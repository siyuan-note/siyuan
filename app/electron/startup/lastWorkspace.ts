// 上次打开的工作空间。这里的结果既作为崩溃恢复的默认选项，也用于发现该目录已被删除或移走。
import * as fs from "node:fs";
import * as path from "node:path";
import {readEnabledSetting} from "./enabledSettingFile";
import type {LogFunction} from "../shared/types";

type LastWorkspaceProbe = {
    lastWorkspacePath: string;
    lastWorkspaceMissing: boolean;
    missingWorkspacePath: string;
    availableWorkspaces: string[];
};

const emptyLastWorkspaceProbe = (): LastWorkspaceProbe => ({
    lastWorkspacePath: "",
    lastWorkspaceMissing: false,
    missingWorkspacePath: "",
    availableWorkspaces: [],
});

const isDirectory = (target: unknown): target is string => {
    try {
        return typeof target === "string" && fs.existsSync(target) && fs.statSync(target).isDirectory();
    } catch {
        return false;
    }
};

const workspaceSelectionFile = (confDir: string) => path.join(confDir, "workspace-selection.json");

const readWorkspaceSelection = (confDir: string, writeLog: LogFunction): boolean => {
    try {
        return readEnabledSetting(workspaceSelectionFile(confDir));
    } catch (error) {
        writeLog("read workspace selection setting failed: " + error);
        return false;
    }
};

// 记录损坏或不可读时退回「无上次工作空间」，不影响正常启动。
const readLastWorkspace = (confDir: string, writeLog: LogFunction, openAsHidden = false): LastWorkspaceProbe => {
    const workspaceFile = path.join(confDir, "workspace.json");
    if (!fs.existsSync(workspaceFile)) {
        return emptyLastWorkspaceProbe();
    }
    let workspaceList: unknown;
    try {
        workspaceList = JSON.parse(fs.readFileSync(workspaceFile, "utf8"));
    } catch (error) {
        writeLog("read workspace list failed: " + error);
        return emptyLastWorkspaceProbe();
    }
    if (!Array.isArray(workspaceList) || 0 === workspaceList.length) {
        return emptyLastWorkspaceProbe();
    }
    const last = workspaceList[workspaceList.length - 1];
    if (typeof last !== "string") {
        return emptyLastWorkspaceProbe();
    }
    if (isDirectory(last)) {
        const probe = {...emptyLastWorkspaceProbe(), lastWorkspacePath: last};
        // 仅在需要显示选择窗口时检查其他目录，避免普通启动等待离线磁盘。
        if (!openAsHidden && !process.env.SIYUAN_WORKSPACE_PATH && readWorkspaceSelection(confDir, writeLog)) {
            probe.availableWorkspaces = [...new Set(workspaceList.filter(isDirectory).reverse())];
        }
        return probe;
    }
    // 上次打开的工作空间已丢失 https://github.com/siyuan-note/siyuan/issues/14748
    return {
        lastWorkspacePath: last,
        lastWorkspaceMissing: true,
        missingWorkspacePath: last,
        availableWorkspaces: workspaceList.slice(0, -1).filter(isDirectory),
    };
};

export {emptyLastWorkspaceProbe, readLastWorkspace, workspaceSelectionFile};
