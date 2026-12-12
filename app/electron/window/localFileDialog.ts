import {dialog, WebContentsView} from "electron";
import type {BrowserWindow} from "electron";

type Prompt = {message: string; filePath: string; cancel: string; open: string};
const pending = new WeakSet<BrowserWindow>();

// 只加载固定的对话框结构，路径和文案以纯文本写入，不进入页面地址。
const page = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<div class="b3-dialog b3-dialog--open">
    <div class="b3-dialog__scrim"></div>
    <div class="b3-dialog__container" role="alertdialog" aria-modal="true" aria-labelledby="title" aria-describedby="path">
        <div class="b3-dialog__header">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>
            </svg>
            <span id="title"></span>
        </div>
        <div class="b3-dialog__content" id="path" dir="ltr"></div>
        <div class="b3-dialog__action">
            <button class="b3-button b3-button--cancel" id="cancel"></button>
            <button class="b3-button b3-button--text" id="open"></button>
        </div>
    </div>
</div>`;

// 在独立的沙箱页面中执行。只有用户操作打开按钮才能确认，原窗口没有提交决定的 IPC。
const present = (prompt: Prompt, mode: string, compact: boolean) => new Promise<boolean>(resolve => {
    document.documentElement.dataset.themeMode = mode;
    if (compact) document.documentElement.dataset.uiDensity = "compact";
    const cancel = document.getElementById("cancel")!;
    const open = document.getElementById("open")!;
    document.getElementById("title")!.textContent = prompt.message;
    document.getElementById("path")!.textContent = prompt.filePath;
    cancel.textContent = prompt.cancel;
    open.textContent = prompt.open;
    cancel.onclick = () => resolve(false);
    document.querySelector(".b3-dialog__scrim")!.addEventListener("click", () => resolve(false));
    open.onclick = event => resolve(event.isTrusted);
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") resolve(false);
        if (event.key === "Tab") {
            event.preventDefault();
            (document.activeElement === cancel ? open : cancel).focus();
        }
    });
    cancel.focus();
});

const confirmLocalFile = async (parent: BrowserWindow, prompt: Prompt, mode: unknown, compact: boolean): Promise<boolean> => {
    if (pending.has(parent)) return false;
    // 启动错误页等没有编辑器主题的窗口仍使用原生确认。
    if (mode !== "light" && mode !== "dark") {
        const {response} = await dialog.showMessageBox(parent, {
            type: "warning", message: prompt.message, detail: prompt.filePath,
            buttons: [prompt.cancel, prompt.open], defaultId: 0, cancelId: 0, noLink: true,
        });
        return response === 1;
    }
    const theme = mode === "dark" ? require("../../appearance/themes/midnight/theme.css") :
        require("../../appearance/themes/daylight/theme.css");
    const styles = require("../../src/assets/scss/localFileDialog.scss");
    const view = new WebContentsView({webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
    }});
    const contents = view.webContents;
    const sender = parent.webContents;
    const resize = () => {
        const [width, height] = parent.getContentSize();
        view.setBounds({x: 0, y: 0, width, height});
    };
    let cancelled = false;
    let cancel!: () => void;
    const closed = new Promise<boolean>(resolve => {
        cancel = () => {
            cancelled = true;
            resolve(false);
        };
    });
    const navigate = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (event.isMainFrame) cancel();
    };
    pending.add(parent);
    parent.on("resize", resize);
    parent.once("closed", cancel);
    parent.once("hide", cancel);
    sender.on("did-start-navigation", navigate);
    contents.once("destroyed", cancel);
    contents.once("render-process-gone", cancel);
    try {
        view.setBackgroundColor("#00000000");
        contents.setWindowOpenHandler(() => ({action: "deny"}));
        contents.on("will-navigate", event => event.preventDefault());
        await contents.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page));
        await contents.insertCSS(theme + "\n" + styles);
        if (cancelled || parent.isDestroyed() || sender.isDestroyed()) return false;
        contents.setZoomFactor(sender.getZoomFactor());
        resize();
        parent.contentView.addChildView(view);
        contents.focus();
        const args = JSON.stringify([prompt, mode, compact]);
        const decision = contents.executeJavaScript(`(${present.toString()})(...${args})`);
        return await Promise.race([decision, closed]) === true && !cancelled;
    } finally {
        pending.delete(parent);
        parent.off("resize", resize);
        parent.off("closed", cancel);
        parent.off("hide", cancel);
        sender.off("did-start-navigation", navigate);
        if (!parent.isDestroyed()) parent.contentView.removeChildView(view);
        if (!contents.isDestroyed()) contents.close();
        if (!parent.isDestroyed() && !sender.isDestroyed() && parent.isFocused()) sender.focus();
    }
};

export {confirmLocalFile};
