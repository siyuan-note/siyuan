// `siyuan-cmd` 通道：渲染进程发来的窗口与桌面能力命令。
// 所有命令都登记在同一张表里，新增命令只需增加一个表项；需要前置校验的命令在校验不通过时直接返回。
import * as electron from "electron";
import * as path from "node:path";
import {fileURLToPath} from "node:url";
import {state, writeLog} from "../shared/runtime";
import {WINDOW_PAGE} from "../shared/pagePaths";
import {getWindowByContentId} from "../window/windowLookup";
import {showWindow} from "../window/windowVisibility";
import {finishWindowCloseOnHide} from "../window/closeRecovery";
import {updateTitleBarOverlay} from "../window/windowControlsOverlay";
import {openDevTools, toggleDevTools} from "../window/devToolsDock";
import {hotKey2Electron} from "../window/appMenu";
import {findWorkspaceByWebContents, getWindowKernelTarget} from "../window/windowRegistry";
import type {BrowserWindow, WebContents} from "electron";
import type {Workspace} from "../shared/types";
import {Channel} from "../shared/channels";
import {handleAgentNotification} from "./agentNotifications";
import {loadAppMenuLanguages} from "../shared/language";
import {getLocalDocumentToOpen} from "./localDocument";
import {getConnectionManager} from "../remote/connectionRuntime";
import {confirmLocalFile} from "../window/localFileDialog";

/** 一条命令执行时可见的上下文。载荷形状随命令变化，由各命令自行解释。 */
type CommandContext = {
    /** 命令载荷。以字符串形式发送的命令没有载荷，读取字段得到 undefined。 */
    data: Record<string, any>;
    /** 执行命令的窗口；窗口已关闭或 id 无法解析时为 undefined。 */
    window: BrowserWindow | undefined;
    sender: WebContents;
    /** 发送方属于远程内核窗口，本机文件与剪贴板能力对它关闭。 */
    remoteSender: boolean;
    /** 载荷未指向其他窗口，且发送方处于主框架。 */
    isSenderMainFrame: boolean;
};

type CommandHandler = (context: CommandContext) => void;

const isLocalShellPath = (filePath: unknown): filePath is string =>
    typeof filePath === "string" && !filePath.includes("\0") &&
    (process.platform === "win32" ? /^[a-z]:[\\/]/i.test(filePath) :
        path.isAbsolute(filePath) && !filePath.startsWith("//"));

// 系统打开和定位都使用同一个已解码的本机路径。
const resolveLocalShellPath = (value: unknown): string | undefined => {
    if (typeof value !== "string" || value.includes("\0")) {
        return;
    }
    let filePath = value;
    if (/^file:/i.test(value.trim())) {
        try {
            filePath = fileURLToPath(value);
        } catch {
            return;
        }
    }
    return isLocalShellPath(filePath) ? filePath : undefined;
};

// 全局快捷键切换窗口后，Windows 与 Linux 的托盘菜单文案需要随可见状态刷新。
const getActiveWorkspace = (fallbackWorkspace?: Workspace): Workspace | undefined => {
    const focusedWorkspace = state.workspaces.find(item => item.browserWindow &&
        !item.browserWindow.isDestroyed() && item.browserWindow.isFocused());
    if (focusedWorkspace) {
        return focusedWorkspace;
    }
    if (fallbackWorkspace?.browserWindow && !fallbackWorkspace.browserWindow.isDestroyed()) {
        return fallbackWorkspace;
    }
};

const registerGlobalShortcut = ({data, sender}: CommandContext): void => {
    const workspaceItem = findWorkspaceByWebContents(sender.id);
    if (!workspaceItem || !data.accelerator) {
        return;
    }
    const accelerator = hotKey2Electron(data.accelerator);
    if (!accelerator) {
        return;
    }
    electron.globalShortcut.unregister(accelerator);
    electron.globalShortcut.register(accelerator, () => {
        const targetWorkspace = getActiveWorkspace(workspaceItem);
        if (targetWorkspace) {
            targetWorkspace.browserWindow.webContents.send(Channel.SIYUAN_HOTKEY, {hotkey: data.accelerator});
        }
    });
};

const commands: Record<string, CommandHandler> = {
    restartInSafeMode: ({window, isSenderMainFrame, data}) => {
        if (window && isSenderMainFrame && typeof data.workspaceDir === "string") {
            void getConnectionManager()?.restartInSafeMode(window, data.workspaceDir)
                .catch(error => writeLog("safe mode restart failed: " + error));
        }
    },
    // 只作用于窗口自身的命令：窗口已不可用时静默跳过。
    hide: ({window}) => window?.hide(),
    minimize: ({window}) => window?.minimize(),
    maximize: ({window}) => window?.maximize(),
    focus: ({window}) => window?.focus(),
    destroy: ({window}) => window?.destroy(),
    restore: ({window}) => {
        if (!window) {
            return;
        }
        if (window.isFullScreen()) {
            window.setFullScreen(false);
        } else {
            window.unmaximize();
        }
    },
    setAlwaysOnTopFalse: ({window}) => window?.setAlwaysOnTop(false),
    // Windows 置顶窗口使用不受任务栏后置限制的级别。
    setAlwaysOnTopTrue: ({window}) => window?.setAlwaysOnTop(true,
        "win32" === process.platform ? "pop-up-menu" : "floating"),
    closeButtonBehavior: ({window}) => {
        if (!window) {
            return;
        }
        const hide = () => {
            window.hide();
            finishWindowCloseOnHide(window);
        };
        if (window.isFullScreen()) {
            window.once("leave-full-screen", hide);
            window.setFullScreen(false);
        } else {
            hide();
        }
    },

    show: ({window}) => showWindow(window),
    showItemInFolder: ({data, remoteSender, isSenderMainFrame}) => {
        if (remoteSender) {
            writeLog("ignored showing a server path in remote kernel mode");
            return;
        }
        if (!isSenderMainFrame) return;
        const filePath = resolveLocalShellPath(data.filePath);
        if (filePath) electron.shell.showItemInFolder(filePath);
    },
    openPath: async ({data, window, sender, remoteSender, isSenderMainFrame}) => {
        if (remoteSender) {
            writeLog("ignored opening a server path in remote kernel mode");
            return;
        }
        if (!window || !isSenderMainFrame) {
            return;
        }
        const filePath = resolveLocalShellPath(data.filePath);
        if (!filePath) {
            return;
        }
        const target = getWindowKernelTarget(sender.id);
        const senderFrame = sender.mainFrame;
        try {
            const workspace = target?.mode === "local" ? state.workspaces.find(item =>
                item.kernelTarget.mode === "local" && item.kernelTarget.origin === target.origin && item.workspaceDir) : undefined;
            if (workspace?.workspaceDir) {
                const workspaceDir = workspace.workspaceDir;
                const documentPath = await getLocalDocumentToOpen(filePath, workspaceDir);
                if (window.isDestroyed() || sender.mainFrame !== senderFrame || getWindowKernelTarget(sender.id) !== target ||
                    !state.workspaces.includes(workspace) || workspace.workspaceDir !== workspaceDir) {
                    return;
                }
                if (documentPath) {
                    await electron.shell.openPath(documentPath);
                    return;
                }
            }
            const languages = loadAppMenuLanguages(electron.app.getLocale());
            const fallback = loadAppMenuLanguages("en");
            const message = languages.useDefault ?? fallback.useDefault;
            const cancel = languages.cancel ?? fallback.cancel;
            const open = languages.openBy ?? fallback.openBy;
            if (!message || !cancel || !open) {
                return;
            }
            const confirmed = await confirmLocalFile(window, {message, filePath, cancel, open}, data.themeMode, data.compact === true);
            if (confirmed && !window.isDestroyed() &&
                sender.mainFrame === senderFrame && getWindowKernelTarget(sender.id) === target) {
                await electron.shell.openPath(filePath);
            }
        } catch (error) {
            writeLog("opening local file failed: " + error);
        }
    },
    notification: ({data, window}) => {
        const notification = new electron.Notification({
            title: data.title,
            body: data.body,
            timeoutType: data.timeoutType,
        });
        notification.on("click", () => {
            window?.focus();
            window?.show();
        });
        notification.show();
    },
    agentNotification: ({data, window, sender, isSenderMainFrame}) => {
        if (process.platform === "win32" && window && isSenderMainFrame) {
            handleAgentNotification(window, sender, data);
        }
    },
    setSpellCheckerLanguages: ({data}) => {
        electron.BrowserWindow.getAllWindows().forEach(item => {
            item.webContents.session.setSpellCheckerLanguages(data.languages);
        });
    },
    openDevTools: ({sender, data}) => openDevTools(sender, process.platform, data),
    toggleDevTools: ({sender}) => toggleDevTools(sender),
    unregisterGlobalShortcut: ({data, sender}) => {
        if (!findWorkspaceByWebContents(sender.id) || !data.accelerator) {
            return;
        }
        const accelerator = hotKey2Electron(data.accelerator);
        if (accelerator) {
            electron.globalShortcut.unregister(accelerator);
        }
    },
    registerGlobalShortcut,
    setTitleBarOverlay: ({data, window, isSenderMainFrame}) => {
        if (window && isSenderMainFrame) {
            updateTitleBarOverlay(window, data);
        }
    },
    setTrafficLightPosition: ({data, window}) => {
        if (!window || !window.setWindowButtonPosition) {
            return;
        }
        if (new URL(window.webContents.getURL()).pathname === WINDOW_PAGE) {
            data.position.y += 5 * data.zoom;
        }
        window.setWindowButtonPosition(data.position);
    },
    clearCache: ({sender}) => {
        sender.session.clearCache();
    },
    redo: ({sender}) => sender.redo(),
    undo: ({sender}) => sender.undo(),
    writeLog: ({data}) => writeLog(data.msg),
};

const registerCommandIpc = (): void => {
    electron.ipcMain.on(Channel.SIYUAN_CMD, (event, data) => {
        const payload: Record<string, any> = data;
        let cmd = data;
        let webContentsId = event.sender.id;
        if (typeof data !== "string") {
            cmd = data.cmd;
            if (data.webContentsId) {
                webContentsId = data.webContentsId;
            }
        }
        const handler = commands[cmd];
        if (!handler) {
            return;
        }
        handler({
            data: payload,
            window: getWindowByContentId(webContentsId),
            sender: event.sender,
            remoteSender: getWindowKernelTarget(event.sender.id)?.mode === "remote",
            // 载荷借用了其他窗口时不代表发送方自己，主题与标题栏只按发送方主框架生效。
            isSenderMainFrame: event.senderFrame === event.sender.mainFrame && webContentsId === event.sender.id,
        });
    });
};

export {registerCommandIpc};
