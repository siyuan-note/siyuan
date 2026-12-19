// 连接管理器的组装。运行期状态读取、可信发送方判定与切换连接后的重启编排集中在这里，
// 创建时登记为进程内单例，远端启动与错误窗口都从这份登记取用。
import * as path from "node:path";
import {app, BrowserWindow, dialog} from "electron";
import {paths, state, isSystemShuttingDown, writeLog as defaultWriteLog} from "../shared/runtime";
import {argName} from "../shared/builtinArgs";
import {setRemoteErrorPresenter} from "../shared/errorWindow";
import {loadAppMenuLanguages} from "../shared/language";
import {APP_INDEX_PAGE, APP_PAGE, SETTINGS_PAGE, WINDOW_PAGE} from "../shared/pagePaths";
import {createConnectionManager} from "./connectionManager";
import {closeConnectionWindows, connectionArgs} from "./connectionStore";
import type {KernelTarget} from "../shared/types";

type ConnectionManager = ReturnType<typeof createConnectionManager> & {
    restartInSafeMode: (window: BrowserWindow, lang: string) => Promise<void>;
};

let connectionManager: ConnectionManager | undefined;

const getConnectionManager = (): ConnectionManager | undefined => connectionManager;

const createConnectionRuntime = ({
    launchArguments, getWindowPathname, getWindowKernelTarget,
}: {
    /** 本次进程的启动参数，不含可执行文件本身。 */
    launchArguments: string[];
    /** 窗口页面路径。由入口注入，remote 目录因此不引用 window 目录。 */
    getWindowPathname: (window: BrowserWindow | null) => string;
    /** 窗口所属的内核目标。 */
    getWindowKernelTarget: (webContentsId: number) => KernelTarget | undefined;
}): ConnectionManager => {
    const busy = () => state.exit.pendingConnectionArgs || state.exit.updateInstall || isSystemShuttingDown();
    const restart = async (args: string[]) => {
        if (busy()) { return; }
        state.exit.pendingConnectionArgs = args;
        try {
            await closeConnectionWindows(BrowserWindow.getAllWindows().filter(window =>
                !!getWindowKernelTarget(window.webContents.id) &&
                getWindowPathname(window) === WINDOW_PAGE));
            // 先通过现有保存与退出流程关闭全部工作空间，最后一个窗口退出后再安排重启。
            app.quit();
        } catch (error) {
            state.exit.pendingConnectionArgs = undefined;
            throw error;
        }
    };
    let confirming = false;
    const restartInSafeMode = async (window: BrowserWindow, lang: string) => {
        if (busy() || confirming || window.isDestroyed() || state.startup.remoteKernelTarget) { return; }
        const sender = window.webContents;
        const target = getWindowKernelTarget(sender.id);
        if (!target?.ownsKernel || target.mode !== "local" ||
            ![APP_PAGE, APP_INDEX_PAGE, SETTINGS_PAGE, WINDOW_PAGE].includes(getWindowPathname(window)) ||
            new URL(sender.getURL()).origin !== target.origin) { return; }
        const workspace = state.workspaces.find(item => item.ownsKernel && item.kernelTarget.origin === target.origin);
        const directory = workspace?.workspaceDir;
        if (!workspace || !directory || !path.isAbsolute(directory)) { return; }
        const frame = sender.mainFrame;
        const current = () => !window.isDestroyed() && sender.mainFrame === frame && getWindowKernelTarget(sender.id) === target &&
            state.workspaces.includes(workspace) && workspace.workspaceDir === directory;
        const text = loadAppMenuLanguages(lang);
        if (!text.restartInSafeMode || !text.restartInSafeModeConfirm || !text.cancel || !text.restartApp) { return; }
        confirming = true;
        try {
            const {response} = await dialog.showMessageBox(window, {
                type: "warning", title: "SiYuan", message: text.restartInSafeMode,
                detail: text.restartInSafeModeConfirm + "\n\n" + directory,
                buttons: [text.cancel, text.restartApp], defaultId: 0, cancelId: 0, noLink: true,
            });
            if (response !== 1 || !current() || busy()) { return; }
            // 独立 Markdown 窗口可能取消退出，确认保存后才能登记重启参数。
            if (state.markdown.lifecycle && !await state.markdown.lifecycle.finish()) { return; }
            if (!current()) { return; }
            // 显式指定发起操作的工作空间，仅本次跳过启动选择器。
            // 独立 Markdown 入口优先于工作空间启动，不能重放文件参数。开发环境下首个参数是应用入口。
            const end = launchArguments.indexOf("--");
            const args = launchArguments.slice(0, end < 0 ? undefined : end).filter((arg, index) =>
                (!app.isPackaged && index === 0) || (arg.startsWith("--") ? argName(arg) !== "--markdown" :
                    launchArguments[index - 1] === "--lang"));
            await restart([...connectionArgs(args, {mode: "local", path: directory}, ""), "--safe-mode=true"]);
        } finally {
            confirming = false;
        }
    };
    const manager = createConnectionManager({
        confDir: paths.confDir,
        languageDir: path.join(paths.appDir, "appearance", "langs"),
        version: paths.appVer,
        currentTarget: () => state.startup.remoteKernelTarget,
        // 只接受主窗口顶层框架的请求，切换连接会重启全部工作空间。
        isTrustedDialogSender: (event) =>
            event.senderFrame === event.sender.mainFrame &&
            !!getWindowKernelTarget(event.sender.id) &&
            getWindowPathname(BrowserWindow.fromWebContents(event.sender)) === APP_PAGE,
        log: defaultWriteLog,
        restart: target => restart(connectionArgs(launchArguments, target, state.startup.remoteKernelTarget?.origin || "")),
    });
    connectionManager = {...manager, restartInSafeMode};
    // 远端模式下的启动失败与连接错误由连接管理窗口展示。
    setRemoteErrorPresenter((options) => manager.show(options));
    return connectionManager;
};

export {createConnectionRuntime, getConnectionManager};
