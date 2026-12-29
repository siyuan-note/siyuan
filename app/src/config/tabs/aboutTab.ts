import {AdaptiveDialog} from "../../dialog/adaptiveDialog";
import type {SettingTabBuilder} from "../setting/builder";
import {Constants} from "../../constants";
import {fetchPost} from "../../util/fetch";
import {getCloudURL} from "../util/about";
import {openLink} from "../../editor/openLink";
import {sendAppSetting} from "./appRuntime";
import {getHostCapabilities} from "../../util/hostCapabilities";
import {openChangelog} from "../../boot/openChangelog";
import {isInIOS, writeClipboardData} from "../../protyle/util/compatibility";
import {showMessage} from "../../dialog/message";
/// #if !BROWSER
import {ipcRenderer} from "electron";
import {confirmDialog} from "../../dialog/confirmDialog";
import {escapeHtml} from "../../util/escape";
/// #endif

const registerAboutVersionGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("version", "");

    group.slot({
        key: "version",
        keywords: [
            window.siyuan.languages.currentVer,
            window.siyuan.languages.downloadLatestVer,
            window.siyuan.languages.isMsStoreVerTip,
            window.siyuan.languages.checkUpdate,
            window.siyuan.languages.updateChannel,
            window.siyuan.languages.updateChannelTip,
            window.siyuan.languages.changelog,
            window.siyuan.languages.allChangelogs,
            window.siyuan.languages.runtimeInfo,
        ],
        html: genAboutVersionHtml,
        afterMount: mountAboutVersionSlot,
    });
    if (!window.siyuan.config.system.isMicrosoftStore && getHostCapabilities().ownsKernel) {
        group.select("system.updateChannel", {
            title: window.siyuan.languages.updateChannel,
            desc: window.siyuan.languages.updateChannelTip,
            options: [
                {value: "stable", label: window.siyuan.languages.updateChannelStable},
                {value: "beta", label: window.siyuan.languages.updateChannelBeta},
                {value: "alpha", label: window.siyuan.languages.updateChannelAlpha},
            ],
            save: (value) => sendAppSetting("system.updateChannel", value),
        });
    }
    /// #if !BROWSER
    if (!window.siyuan.config.system.isMicrosoftStore && getHostCapabilities().ownsKernel &&
        window.siyuan.config.system.container === "std" && window.siyuan.config.system.os !== "linux") {
        group.switch("system.downloadInstallPkg", {
            title: window.siyuan.languages.autoDownloadUpdatePkg,
            desc: window.siyuan.languages.autoDownloadUpdatePkgTip,
            save: (value) => sendAppSetting("system.downloadInstallPkg", value),
        });
    }
    if (getHostCapabilities().ownsKernel && !window.siyuan.config.system.safeMode) {
        group.button({
            id: "restartInSafeMode",
            title: window.siyuan.languages.restartInSafeMode,
            desc: window.siyuan.languages.restartInSafeModeTip,
            label: window.siyuan.languages.restartApp,
            icon: "iconRefresh",
            afterMount: (root) => {
                const button = root.querySelector<HTMLButtonElement>("#restartInSafeMode");
                button?.addEventListener("click", () => {
                    // 独立设置窗口的配置不包含工作空间路径，确认时从当前内核读取。
                    button.disabled = true;
                    void fetchPost("/api/system/getWorkspaceInfo", {}, ({data}) => {
                        if (!button.isConnected) return;
                        const {workspaceDir} = data;
                        const {languages} = window.siyuan;
                        const dialog = confirmDialog({
                            title: languages.restartInSafeMode,
                            titleIcon: "iconTriangleAlert",
                            text: languages.restartInSafeModeConfirm + '<div class="fn__hr"></div><div class="ft__on-surface">' +
                                escapeHtml(workspaceDir) + "</div>",
                            confirmLabel: languages.restartApp,
                            confirm: () => {
                                ipcRenderer.send(Constants.SIYUAN_CMD, {cmd: "restartInSafeMode", workspaceDir});
                            },
                        });
                        dialog.element.querySelector<HTMLButtonElement>("#cancelDialogConfirmBtn").focus({preventScroll: true});
                    }).catch(() => showMessage(window.siyuan.languages.confirmActionFailed)).finally(() => {
                        button.disabled = false;
                    });
                });
            },
        });
    }
    /// #endif
};

const genAboutVersionHtml = (): string => {
    if (!getHostCapabilities().ownsKernel) {
        return `<div class="fn__flex b3-label config-item">
    <div class="fn__flex-1">
        ${genAboutVersionName()}
        <div class="b3-label__text">${genAllChangelogsLink()}</div>
    </div>
    <div class="fn__space"></div>
    ${genAboutVersionActions(false)}
</div>`;
    }
    if (window.siyuan.config.system.isMicrosoftStore) {
        return `<div class="fn__flex b3-label config-item">
    <div class="fn__flex-1">
        ${genAboutVersionName()}
        <div class="b3-label__text">${window.siyuan.languages.isMsStoreVerTip}<span class="fn__space"></span>${genAllChangelogsLink()}</div>
    </div>
    <div class="fn__space"></div>
    ${genAboutVersionActions(false)}
</div>`;
    }
    return `<div class="fn__flex b3-label config-item">
    <div class="fn__flex-1">
        ${genAboutVersionName()}
        <div class="b3-label__text">${window.siyuan.languages.downloadLatestVer}</div>
        <div class="b3-label__text">${genAllChangelogsLink()}</div>
    </div>
    <div class="fn__space"></div>
    ${genAboutVersionActions(true)}
</div>`;
};

const genAboutVersionName = () => `<div class="config-name">${window.siyuan.languages.currentVer} v${Constants.SIYUAN_VERSION}</div>`;

const genAllChangelogsLink = () => `<a href="https://github.com/siyuan-note/siyuan/releases" target="_blank">${window.siyuan.languages.allChangelogs}</a>`;

const genAboutVersionActions = (showCheckUpdate: boolean) => `<div class="fn__flex-center fn__flex-column fn__size200">
    ${showCheckUpdate ? `<button id="checkUpdateBtn" class="b3-button b3-button--outline fn__block">
        <svg><use xlink:href="#iconRefresh"></use></svg>${window.siyuan.languages.checkUpdate}
    </button>
    <div class="fn__hr--small"></div>` : ""}
    <button id="viewChangelogBtn" class="b3-button b3-button--outline fn__block">
        <svg><use xlink:href="#iconFileText"></use></svg>${window.siyuan.languages.changelog}
    </button>
    <div class="fn__hr--small"></div>
    <button type="button" id="viewRuntimeInfoBtn" class="b3-button b3-button--outline fn__block">
        <svg><use xlink:href="#iconInfo"></use></svg>${window.siyuan.languages.runtimeInfo}
    </button>
</div>`;

const runtimeCustomizationInfo = () => {
    const {config, ws} = window.siyuan;
    const {customAppearance, plugins} = getHostCapabilities();
    const {themeMode, darkTheme, lightTheme} = document.documentElement.dataset;
    const dark = themeMode === "dark";
    const theme = dark ? darkTheme : lightTheme;
    const isDefault = theme === (dark ? "midnight" : "daylight");
    const state = (enabled: boolean, count: number) => `${enabled ? "enabled" : "disabled"} (${count} loaded)`;
    const css = state(customAppearance && config.snippet.enabledCSS, document.head.querySelectorAll('style[id^="snippetCSS"]').length);
    const js = state(customAppearance && config.snippet.enabledJS, document.head.querySelectorAll('script[id^="snippetJS"]').length);
    return [
        `Code snippets: CSS ${css}, JS ${js}`,
        `Plugins: ${state(plugins && !config.bazaar.petalDisabled, ws.app.plugins.length)}`,
        `Theme: ${isDefault ? "default" : "custom"} (${themeMode})`,
    ];
};

const mountAboutVersionSlot = (root: HTMLElement) => {
    let runtimeInfoClicks = 0;
    root.querySelector("#viewRuntimeInfoBtn")?.addEventListener("click", () => {
        const started = performance.now();
        const click = ++runtimeInfoClicks;
        const request = Date.now();
        const logStage = (stage: string) => {
            const msg = `runtime info frontend [request=${request}, click=${click}, stage=${stage}, ` +
                `total=${Math.round(performance.now() - started)}ms, visibility=${document.visibilityState}]`;
            /// #if !BROWSER
            ipcRenderer.send(Constants.SIYUAN_CMD, {cmd: "writeLog", msg});
            /// #else
            console.info(msg);
            /// #endif
        };
        logStage("start");
        let received = false;
        fetchPost("/api/system/getRuntimeInfo", {}, (response) => {
            received = true;
            logStage("response");
            const lines = [response.data.text, `Frontend: ${Constants.SIYUAN_VERSION}`, ...runtimeCustomizationInfo(),
                `User agent: ${navigator.userAgent}`];
            /// #if !BROWSER
            if (typeof process !== "undefined" && process.versions?.electron) {
                lines.push(`Electron: ${process.versions.electron}`, `Chromium: ${process.versions.chrome}`, `Node.js: ${process.versions.node}`);
            }
            /// #endif
            const text = lines.join("\n");
            const dialog = new AdaptiveDialog({
                titleIcon: "iconInfo",
                title: window.siyuan.languages.runtimeInfo,
                width: "min(720px, 92vw)",
                content: `<div class="b3-dialog__content">
    <pre tabindex="0" style="margin: 0; max-height: 55vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;"></pre>
</div>
<div class="b3-dialog__action">
    <button type="button" data-action="copy" class="b3-button b3-button--text">${window.siyuan.languages.copy}</button>
</div>`,
            });
            dialog.element.querySelector("pre").textContent = text;
            dialog.element.querySelector('[data-action="copy"]').addEventListener("click", async () => {
                const result = await writeClipboardData({textPlain: text});
                if (result.status === "failed") {
                    showMessage(window.siyuan.languages.clipboardPermissionDenied, 7000, "error");
                    return;
                }
                showMessage(window.siyuan.languages.copied);
                dialog.destroy();
            });
            logStage("dialog_created");
            // 等待弹窗开启延时后的绘制帧，区分接口等待与渲染线程的调度延迟。
            setTimeout(() => {
                requestAnimationFrame(() => logStage("animation_frame"));
            }, Constants.TIMEOUT_OPENDIALOG);
        }).finally(() => {
            if (!received) logStage("request_failed");
        });
    });
    root.querySelector("#viewChangelogBtn")?.addEventListener("click", (event) => {
        void openChangelog(true, event.currentTarget as HTMLButtonElement);
    });
    const updateElement = root.querySelector("#checkUpdateBtn") as HTMLButtonElement | null;
    updateElement?.addEventListener("click", () => {
        const svgElement = updateElement.querySelector("svg");
        if (!svgElement || svgElement.classList.contains("fn__rotate")) {
            return;
        }
        svgElement.classList.add("fn__rotate");
        fetchPost("/api/system/checkUpdate", {showMsg: true}, () => {
            svgElement.classList.remove("fn__rotate");
        });
    });
};

const registerAboutInfoGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("info", "");
    const motto = "会泽百家 至公天下";
    const showSponsor = !isInIOS();

    group.slot({
        key: "aboutLogo",
        keywords: [
            window.siyuan.languages.siyuanNote,
            window.siyuan.languages.slogan,
            window.siyuan.languages.about1,
            window.siyuan.languages.feedback,
            ...(showSponsor ? [window.siyuan.languages.sponsor] : []),
            motto,
        ],
        html: () => `<div class="fn__flex b3-label config-item">
    <div class="fn__flex-1">
        <div class="config-about__logo">
            <img src="/stage/icon.png">
            <span class="fn__space"></span>
            <span>${window.siyuan.languages.siyuanNote}</span>
            <span class="fn__space"></span>
            <span class="ft__on-surface">${window.siyuan.languages.slogan}</span>
            <span class="fn__space"></span>
            <span class="config-about__motto">${motto}</span>
        </div>
        <div class='fn__hr'></div>
        ${window.siyuan.languages.about1}${window.siyuan.config.system.container === "harmony" ? ` • ${window.siyuan.languages.feedback} 845765@qq.com` : ""}
    </div>
    ${showSponsor ? `<div class="fn__space"></div>
    <div class="fn__flex-center fn__size200">
        <button id="sponsorBtn" class="b3-button b3-button--pink fn__block">
            ${Constants.SIYUAN_IMAGE_SPONSOR}
            ${window.siyuan.languages.sponsor}
        </button>
    </div>` : ""}
</div>`,
        afterMount: (root) => {
            root.querySelector("#sponsorBtn")?.addEventListener("click", () => {
                openLink(window.siyuan.ws.app, getCloudURL("sponsor"));
            });
        },
    });
    group.slot({
        key: "accountSupport",
        keywords: [
            window.siyuan.languages.accountSupport1,
            window.siyuan.languages.accountSupport2,
        ],
        html: () => `<div class="b3-label config-item">
    <div class="b3-label__text">${window.siyuan.languages.accountSupport1}</div>
    <div class="fn__hr"></div>
    <div class="b3-label__text">${window.siyuan.languages.accountSupport2}</div>
</div>`,
    });
};

export const registerAboutTab = (tab: SettingTabBuilder) => {
    registerAboutVersionGroup(tab);
    registerAboutInfoGroup(tab);
};
