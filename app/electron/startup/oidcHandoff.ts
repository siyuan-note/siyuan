import {Channel} from "../shared/channels";
import {CHECK_AUTH_PAGE} from "../shared/pagePaths";
import type {Workspace} from "../shared/types";
import {showWindow} from "../window/windowVisibility";

// 登录凭据仅交给对应的本地登录窗口，普通深链分发不会收到该凭据。
export const dispatchDesktopOIDCHandoff = (link: string, workspaces: Workspace[]): void => {
    const match = /^siyuan:\/\/oidc-login\/([1-9][0-9]{0,4})\/[A-Za-z0-9_-]{43}\/[A-Za-z0-9_-]{43}$/.exec(link);
    if (!match) {
        return;
    }
    const port = match[1];
    const workspace = workspaces.find(item => item.kernelTarget.mode === "local" && item.kernelTarget.port === port);
    if (!workspace || workspace.browserWindow.isDestroyed()) {
        return;
    }
    const window = workspace.browserWindow;
    const current = new URL(window.webContents.getURL() || "about:blank");
    if (current.origin !== new URL(workspace.kernelTarget.origin).origin || current.pathname !== CHECK_AUTH_PAGE) {
        return;
    }
    showWindow(window);
    window.webContents.send(Channel.SIYUAN_OPEN_URL, link);
};
