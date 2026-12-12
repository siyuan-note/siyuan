import {openInputDialog} from "../../dialog/inputDialog";
import {AdaptiveDialog} from "../../dialog/adaptiveDialog";
import {confirmDialog} from "../../dialog/confirmDialog";
import {config as configApi} from "../util/configApi";
import {fetchWithAppId} from "../../util/fetchWithAppId";
import {escapeHtmlTextAndAttr} from "../../util/escape";
import type {SettingTabBuilder} from "../setting/builder";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {ContractFormData} from "../../util/contractFormData";
import {Constants} from "../../constants";
import {isBrowser, isMobile} from "../../util/functions";
import {showMessage} from "../../dialog/message";
/// #if !BROWSER
import {shell} from "electron";
/// #endif
import {
    isInAndroid, isInHarmony, isInIOS, isInMobileApp, isMac, isWindows, saveExportFile,
} from "../../protyle/util/compatibility";
import {openByMobile, openLink} from "../../editor/openLink";
import {bindPasswordIconaToggle, genConfigItemMainHtml} from "../render/fragments";
import {
    genServerAddressesHTML,
    renderPublishAuthAccounts,
    savePublish,
    sendAccessSetting,
    updatePublishConfig
} from "./accessRuntime";
import {sendAppSetting} from "./appRuntime";
import {fileConfigApi} from "./fileRuntime";
import zxcvbn = require("zxcvbn");
import {canOpenExternalURL, getHostCapabilities} from "../../util/hostCapabilities";
import {openNotebookArchiveDialog, openNotebookArchiveImportDialog} from "../notebookArchive";
import {genLockScreenWallpaperHtml, mountLockScreenWallpaper} from "./lockScreenWallpaper";
import {remountOpenSettingTab} from "../setting/mount";

const getPasswordStrength = (password: string) => {
    const score = zxcvbn(password).score;
    if (score <= 1) {
        return "weak";
    }
    if (score === 2) {
        return "medium";
    }
    return "strong";
};

const updatePasswordStrength = (element: HTMLElement, password: string) => {
    if (!password) {
        element.classList.add("fn__none");
        return;
    }
    const strength = getPasswordStrength(password);
    element.classList.remove("fn__none");
    element.setAttribute("data-strength", strength);
    element.textContent = window.siyuan.languages[`passwordStrength${strength[0].toUpperCase()}${strength.slice(1)}`];
};

const confirmWeakPassword = (password: string, confirm: () => void) => {
    if (getPasswordStrength(password) !== "weak") {
        confirm();
        return;
    }
    confirmDialog({titleIcon: "iconTriangleAlert", title: window.siyuan.languages.weakPasswordConfirmTitle, text: window.siyuan.languages.weakPasswordConfirmTip, confirm: confirm});
};

const registerAccessAuthGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("authentication", window.siyuan.languages.configGroupSignInTokens);
    const onWeb = isBrowser() && !isInMobileApp();

    if (!window.siyuan.config.readonly && !onWeb) {
        group.button({
            id: "authCode",
            title: window.siyuan.languages.about5,
            desc: window.siyuan.languages.about6,
            label: window.siyuan.languages.config,
            icon: "iconLock",
            afterMount: mountAuthCodeButton,
        });
    }
    if (window.siyuan.config.accessAuthCode && !onWeb && (isInMobileApp() || isMac() || isWindows())) {
        group.switch("system.lockScreenMode", {
            title: window.siyuan.languages.about7,
            desc: window.siyuan.languages.about8,
            save: (value) => sendAppSetting("system.lockScreenMode", value),
        });
    }
    if (!window.siyuan.config.readonly && (window.siyuan.config.accessAuthCode || window.siyuan.config.oidc.enabled)) {
        group.slot({
            key: "lockScreenWallpaper",
            keywords: [window.siyuan.languages.lockScreenWallpaper, window.siyuan.languages.lockScreenWallpaperTip],
            html: genLockScreenWallpaperHtml,
            afterMount: mountLockScreenWallpaper,
        });
    }
    if (!window.siyuan.config.readonly && getHostCapabilities().oidcAuthentication) {
        group.button({
            id: "oidcConfig",
            title: window.siyuan.languages.oidcLogin,
            desc: window.siyuan.languages.oidcLoginTip,
            label: window.siyuan.languages.config,
            icon: "iconKey",
            afterMount: mountOIDCButton,
        });
    }
    group.text("api.token", {
        spellcheck: false,
        title: window.siyuan.languages.about13,
        desc: window.siyuan.languages.about14.replace("${token}", window.siyuan.config.api.token),
        save: (value) => sendAccessSetting("api.token", value),
        afterMount: bindApiTokenInput,
    });
};

const applyActivatedOIDC = (config: Config.IOIDC) => {
    window.siyuan.config.oidc = config;
    void remountOpenSettingTab("access");
};

const mountOIDCButton = (root: HTMLElement) => {
    if (!getHostCapabilities().oidcAuthentication) {
        return;
    }
    root.querySelector("#oidcConfig")?.addEventListener("click", () => {
        const config = window.siyuan.config.oidc;
        const escape = (value: string) => escapeHtmlTextAndAttr(value);
        let destroyOIDCDialog: () => void = (): undefined => undefined;
        const dialog = new AdaptiveDialog({
            mobileSheet: {beforeClose: () => !validationActivating},
            titleIcon: "iconAccount",
            title: window.siyuan.languages.oidcLogin,
            content: `<div class="b3-dialog__content" id="oidcConfigForm">
    <label class="b3-label b3-label--inner fn__flex">
        <div class="fn__flex-1"><div class="config-name">${window.siyuan.languages.oidcEnabled}</div></div>
        <span class="fn__space"></span>
        <input type="checkbox" data-field="enabled" class="b3-switch fn__flex-center"${config.enabled ? " checked" : ""}>
    </label>
    <div class="b3-label b3-label--inner">
        <div class="config-name">${window.siyuan.languages.oidcProvider}</div>
        <div class="fn__hr"></div>
        <select data-field="provider" class="b3-select fn__block"><option value="custom"${config.provider === "custom" ? " selected" : ""}>${window.siyuan.languages.custom}</option><option value="google"${config.provider === "google" ? " selected" : ""}>Google</option><option value="microsoft"${config.provider === "microsoft" ? " selected" : ""}>Microsoft</option><option value="github"${config.provider === "github" ? " selected" : ""}>GitHub</option></select>
        <div class="b3-label__text ft__error${config.provider === "google" ? "" : " fn__none"}" data-section="mobileCallbackWarning">${window.siyuan.languages["_kernel"]["368"]}</div>
    </div>
    <div class="b3-label b3-label--inner" data-section="issuer">
        <div class="config-name">${window.siyuan.languages.oidcIssuerURL}</div>
        <div class="fn__hr"></div>
        <input data-field="issuerURL" class="b3-text-field fn__block" spellcheck="false" value="${escape(config.issuerURL)}">
    </div>
    <div class="b3-label b3-label--inner">
        <div class="config-name">${window.siyuan.languages.oidcClientID}</div>
        <div class="fn__hr"></div>
        <input data-field="clientID" class="b3-text-field fn__block" spellcheck="false" value="${escape(config.clientID)}">
    </div>
    <div class="b3-label b3-label--inner">
        <div class="config-name">${window.siyuan.languages.oidcClientSecret}</div>
        <div class="fn__hr"></div>
        <div class="b3-form__icona fn__block">
            <input id="oidcClientSecret" data-field="clientSecret" type="password" class="b3-text-field b3-form__icona-input" spellcheck="false" autocomplete="off" value="${escape(config.clientSecret)}">
            <svg class="b3-form__icona-icon" data-action="togglePassword"><use xlink:href="#iconEye"></use></svg>
        </div>
    </div>
    <div class="b3-label b3-label--inner">
        <div class="config-name">${window.siyuan.languages.oidcScopes}</div>
        <div class="fn__hr"></div>
        <input data-field="scopes" class="b3-text-field fn__block" spellcheck="false" value="${escape(config.scopes.join(", "))}">
    </div>
    <div class="b3-label b3-label--inner">
        <div class="config-name">${window.siyuan.languages.oidcRedirectURL}</div>
        <div class="fn__hr"></div>
        <input data-field="redirectURL" class="b3-text-field fn__block" spellcheck="false" value="${escape(config.redirectURL)}">
    </div>
    <label class="b3-label b3-label--inner fn__flex">
        <div class="fn__flex-1"><div class="config-name ft__error">${window.siyuan.languages.oidcAllowAll}</div></div>
        <span class="fn__space"></span>
        <input type="checkbox" data-field="allowAll" class="b3-switch fn__flex-center"${config.allowAll ? " checked" : ""}>
    </label>
    <div class="b3-label b3-label--inner" data-section="claimRules">
        <div class="config-name">${window.siyuan.languages.oidcClaimRules}</div>
        <div class="b3-label__text">${window.siyuan.languages.oidcClaimRulesRequired}</div>
        <div class="b3-label__text">${window.siyuan.languages.oidcClaimRulesTip}</div>
        <div class="b3-label__text" data-section="githubClaimRules">${window.siyuan.languages.oidcGitHubClaimRulesTip}</div>
        <div class="fn__hr"></div>
        <textarea spellcheck="false" data-field="claimRules" class="b3-text-field fn__block" rows="5" style="resize: vertical;">${escape(JSON.stringify(config.claimRules, null, 2))}</textarea>
    </div>
    <div class="b3-label__text fn__none" data-section="validationStatus">${window.siyuan.languages.oidcVerificationTip}</div>
</div>
<div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
            width: isMobile() ? "92vw" : "620px",
            height: "80vh",
            destroyCallback: () => destroyOIDCDialog(),
        });
        const form = dialog.element.querySelector<HTMLElement>("#oidcConfigForm");
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        const clientSecretInput = form.querySelector<HTMLInputElement>('[data-field="clientSecret"]');
        bindPasswordIconaToggle(form, "oidcClientSecret");
        let validationPollTimer = 0;
        let validationWindow: Window | null = null;
        let validationCancelled = false;
        let validationPollToken = "";
        let validationPollInFlight = false;
        let validationActivating = false;
        let validationPending = false;
        let validationAttempt = 0;
        let mobileCallbackInstalled = false;
        let previousMobileCallback: ((callbackURL: string) => void) | undefined;
        let previousMobileAuthError: ((message: string) => void) | undefined;
        const refreshSections = () => {
            const provider = form.querySelector<HTMLSelectElement>('[data-field="provider"]').value;
            const enabled = form.querySelector<HTMLInputElement>('[data-field="enabled"]').checked;
            const allowAll = form.querySelector<HTMLInputElement>('[data-field="allowAll"]').checked;
            form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
                '[data-field]:not([data-field="enabled"])').forEach((field) => {
                field.disabled = !enabled;
            });
            form.querySelector<HTMLElement>('[data-section="issuer"]').classList.toggle("fn__none",
                provider !== "custom" && provider !== "microsoft");
            form.querySelector<HTMLElement>('[data-section="mobileCallbackWarning"]').classList.toggle("fn__none",
                provider !== "google");
            form.querySelector<HTMLElement>('[data-section="claimRules"]').classList.toggle("fn__none", allowAll);
            form.querySelector<HTMLElement>('[data-section="githubClaimRules"]').classList.toggle("fn__none",
                provider !== "github");
            if (!validationPending) {
                buttons[1].textContent = enabled ? window.siyuan.languages.oidcVerifyAndSave : window.siyuan.languages.confirm;
            }
        };
        form.querySelector<HTMLSelectElement>('[data-field="provider"]').addEventListener("change", refreshSections);
        form.querySelector<HTMLInputElement>('[data-field="enabled"]').addEventListener("change", refreshSections);
        form.querySelector<HTMLInputElement>('[data-field="allowAll"]').addEventListener("change", refreshSections);
        refreshSections();
        const stopValidation = () => {
            window.clearInterval(validationPollTimer);
            validationPollTimer = 0;
        };
        const restoreMobileCallback = () => {
            if (!mobileCallbackInstalled) {
                return;
            }
            window.handleOIDCCallback = previousMobileCallback;
            window.handleOIDCAuthError = previousMobileAuthError;
            previousMobileCallback = undefined;
            previousMobileAuthError = undefined;
            mobileCallbackInstalled = false;
        };
        const cancelValidation = () => {
            validationAttempt += 1;
            validationCancelled = true;
            stopValidation();
            validationWindow?.close();
            validationWindow = null;
            restoreMobileCallback();
            if (validationPollToken && !validationActivating) {
                void fetchSyncPost("/api/system/oidc/validateCancel", {
                    pollToken: validationPollToken,
                }, undefined, false).catch((): undefined => undefined);
            }
            validationPollToken = "";
        };
        destroyOIDCDialog = cancelValidation;
        const setValidationPending = (pending: boolean) => {
            validationPending = pending;
            buttons[1].disabled = false;
            form.querySelector<HTMLElement>('[data-section="validationStatus"]').classList.toggle("fn__none", !pending);
            if (pending) {
                buttons[1].textContent = window.siyuan.languages.retry;
                return;
            }
            refreshSections();
        };
        const validationFailed = (message?: string, attempt = validationAttempt) => {
            if (attempt !== validationAttempt) {
                return;
            }
            validationActivating = false;
            buttons[0].disabled = false;
            cancelValidation();
            if (dialog.element.isConnected) {
                setValidationPending(false);
            }
            showMessage(message || window.siyuan.languages.oidcVerificationFailed, 6000, "error");
        };
        const installMobileCallback = (attempt: number) => {
            if (!isInMobileApp() || mobileCallbackInstalled) {
                return;
            }
            previousMobileCallback = window.handleOIDCCallback;
            previousMobileAuthError = window.handleOIDCAuthError;
            mobileCallbackInstalled = true;
            const handleMobileCallback = (callbackURL: string, retryCount = 0) => {
                if (attempt !== validationAttempt || validationCancelled || !dialog.element.isConnected) {
                    return;
                }
                void fetchSyncPost("/api/system/oidc/mobileCallback", {callbackURL}, undefined, false).then((response) => {
                    if (attempt !== validationAttempt || validationCancelled || !dialog.element.isConnected) {
                        return;
                    }
                    if (response.code !== 0) {
                        validationFailed(response.msg, attempt);
                    }
                }).catch((error) => {
                    if (retryCount < 4 && attempt === validationAttempt && !validationCancelled && dialog.element.isConnected) {
                        window.setTimeout(() => handleMobileCallback(callbackURL, retryCount + 1), 1000 * (retryCount + 1));
                        return;
                    }
                    validationFailed(error instanceof Error ? error.message : String(error), attempt);
                });
            };
            window.handleOIDCCallback = handleMobileCallback;
            window.handleOIDCAuthError = (message: string) => validationFailed(message, attempt);
        };
        const openValidationURL = (url: string, attempt: number) => {
            if (!canOpenExternalURL(url)) {
                validationFailed(window.siyuan.languages.oidcVerificationFailed, attempt);
                return;
            }
            if (validationWindow) {
                validationWindow.location.href = url;
                return;
            }
            if (isInAndroid()) {
                window.JSAndroid.openAuthURL(url);
                return;
            }
            if (isInIOS()) {
                window.webkit.messageHandlers.openAuthURL.postMessage(url);
                return;
            }
            if (isInHarmony()) {
                window.JSHarmony.openAuthURL(url);
                return;
            }
            /// #if !BROWSER
            void shell.openExternal(url).catch((error: Error) => validationFailed(error.message, attempt));
            /// #else
            openByMobile(url);
            /// #endif
        };
        const pollValidation = async (pollToken: string, attempt: number) => {
            if (attempt !== validationAttempt || validationCancelled || validationPollInFlight || validationActivating) {
                return;
            }
            validationPollInFlight = true;
            try {
                const response = await fetchSyncPost("/api/system/oidc/validatePoll", {pollToken}, undefined, false);
                if (attempt !== validationAttempt || validationCancelled || !dialog.element.isConnected) {
                    return;
                }
                if (response.code !== 0) {
                    validationFailed(response.msg, attempt);
                    return;
                }
                if (response.data.status !== "completed") {
                    return;
                }
                stopValidation();
                validationWindow?.close();
                validationActivating = true;
                buttons[0].disabled = true;
                buttons[1].disabled = true;
                const activation = await fetchSyncPost("/api/system/oidc/validateActivate", {pollToken}, undefined, false);
                if (activation.code !== 0) {
                    validationFailed(activation.msg, attempt);
                    return;
                }
                validationPollToken = "";
                restoreMobileCallback();
                applyActivatedOIDC(activation.data.config);
                showMessage(window.siyuan.languages.oidcVerificationSuccess);
                validationActivating = false;
                dialog.destroy();
            } catch (error) {
                validationFailed(error instanceof Error ? error.message : String(error), attempt);
            } finally {
                validationPollInFlight = false;
            }
        };
        buttons[0].addEventListener("click", () => {
            cancelValidation();
            dialog.destroy();
        });
        buttons[1].addEventListener("click", () => {
            try {
                const field = <T extends HTMLElement>(name: string) => form.querySelector<T>(`[data-field="${name}"]`);
                const claimRulesInput = field<HTMLTextAreaElement>("claimRules");
                const claimRules = JSON.parse(claimRulesInput.value.trim() || "[]") as Config.IOIDCClaimRule[];
                if (!Array.isArray(claimRules)) {
                    showMessage(window.siyuan.languages.oidcConfigInvalid, 6000, "error");
                    claimRulesInput.focus();
                    return;
                }
                const nextConfig: Config.IOIDC = {
                    enabled: field<HTMLInputElement>("enabled").checked,
                    provider: field<HTMLSelectElement>("provider").value as Config.IOIDC["provider"],
                    issuerURL: field<HTMLInputElement>("issuerURL").value,
                    clientID: field<HTMLInputElement>("clientID").value,
                    clientSecret: clientSecretInput.value,
                    scopes: field<HTMLInputElement>("scopes").value.split(/[ ,]+/).filter(Boolean),
                    redirectURL: field<HTMLInputElement>("redirectURL").value,
                    allowAll: field<HTMLInputElement>("allowAll").checked,
                    claimRules,
                };
                if (nextConfig.enabled) {
                    if (!nextConfig.allowAll && claimRules.length === 0) {
                        showMessage(window.siyuan.languages.oidcClaimRulesRequired, 6000, "error");
                        claimRulesInput.focus();
                        return;
                    }
                    if (validationPending) {
                        cancelValidation();
                    }
                    validationCancelled = false;
                    validationActivating = false;
                    const attempt = ++validationAttempt;
                    setValidationPending(true);
                    if (isBrowser() && !isInMobileApp()) {
                        validationWindow = window.open("about:blank", "_blank");
                        if (!validationWindow) {
                            validationFailed(undefined, attempt);
                            return;
                        }
                        validationWindow.opener = null;
                    }
                    void fetchSyncPost("/api/system/oidc/validate", nextConfig, undefined, false).then((response) => {
                        if (attempt !== validationAttempt) {
                            if (response.code === 0 && response.data.pollToken) {
                                void fetchSyncPost("/api/system/oidc/validateCancel", {
                                    pollToken: response.data.pollToken,
                                }, undefined, false).catch((): undefined => undefined);
                            }
                            return;
                        }
                        if (validationCancelled || !dialog.element.isConnected) {
                            validationWindow?.close();
                            if (response.code === 0 && response.data.pollToken) {
                                void fetchSyncPost("/api/system/oidc/validateCancel", {
                                    pollToken: response.data.pollToken,
                                }, undefined, false).catch((): undefined => undefined);
                            }
                            return;
                        }
                        if (response.code !== 0) {
                            validationFailed(response.msg, attempt);
                            return;
                        }
                        validationPollToken = response.data.pollToken;
                        installMobileCallback(attempt);
                        openValidationURL(response.data.authURL, attempt);
                        validationPollTimer = window.setInterval(() => {
                            void pollValidation(response.data.pollToken, attempt);
                        }, 1000);
                    }).catch((error) => validationFailed(error instanceof Error ? error.message : String(error), attempt));
                    return;
                }
                if (isMobile()) {
                    void dialog.runPending(async () => {
                        await configApi.set("oidc", nextConfig);
                        return true;
                    });
                } else {
                    configApi.set("oidc", nextConfig, () => dialog.destroy());
                }
            } catch (error) {
                showMessage(window.siyuan.languages.oidcConfigInvalid, 6000, "error");
            }
        });
    });
};

const mountAuthCodeButton = (root: HTMLElement) => {
    root.querySelector("#authCode")?.addEventListener("click", () => {
        const dialog = openInputDialog({
            titleIcon: "iconKey",
            title: window.siyuan.languages.about5,
            value: window.siyuan.config.accessAuthCode,
            placeholder: window.siyuan.languages.about5,
            description: window.siyuan.languages.about6,
            onConfirm: (value, currentDialog) => {
                if (isMobile()) {
                    void currentDialog.runPending(async () => {
                        await configApi.set("accessAuthCode", value);
                        return true;
                    }, {close: false});
                    return;
                }
                configApi.set("accessAuthCode", value);
            },
        });
        dialog.element.setAttribute("data-key", Constants.DIALOG_ACCESSAUTHCODE);
    });
};

const bindApiTokenInput = (root: HTMLElement) => {
    const tokenElement = root.querySelector<HTMLInputElement>(`#${CSS.escape("api.token")}`);
    let tokenFocused = false;
    tokenElement?.addEventListener("focus", () => {
        tokenFocused = true;
    });
    tokenElement?.addEventListener("blur", () => {
        tokenFocused = false;
    });
    tokenElement?.addEventListener("mousedown", (event) => {
        if (!tokenFocused) {
            event.preventDefault();
            tokenElement.select();
        }
    });
};

const registerAccessServerGroup = (tab: SettingTabBuilder) => {
    const hideOnWeb = isBrowser() && !isInMobileApp();
    if (hideOnWeb || !getHostCapabilities().ownsKernel) {
        return;
    }
    const group = tab.group("server", window.siyuan.languages.configGroupServer);

    group.switch("system.networkServe", {
        title: window.siyuan.languages.about11,
        desc: window.siyuan.languages.about12,
        save: (value) => {
            if (getHostCapabilities().ownsKernel) {
                sendAppSetting("system.networkServe", value);
            }
        },
    });
    if (window.siyuan.config.system.networkServe) {
        group.switch("system.networkServeTLS", {
            title: window.siyuan.languages.networkServeTLS,
            desc: `${window.siyuan.languages.networkServeTLSTip}<div class="fn__hr--small"></div>${window.siyuan.languages.networkServeTLSTip2}`,
            save: (value) => {
                if (getHostCapabilities().ownsKernel) {
                    sendAppSetting("system.networkServeTLS", value);
                }
            },
        });
    }
    if (window.siyuan.config.system.networkServe && window.siyuan.config.system.networkServeTLS &&
        getHostCapabilities().importExport) {
        group.button({
            id: "exportCACert",
            title: window.siyuan.languages.exportCACert,
            desc: window.siyuan.languages.exportCACertTip,
            label: window.siyuan.languages.export,
            icon: "iconDownload",
            afterMount: (root) => {
                root.querySelector("#exportCACert")?.addEventListener("click", () => {
                    fetchPost("/api/system/exportTLSCACert", {}, (response) => {
                        void saveExportFile(response.data.path);
                    });
                });
            },
        });
        group.button({
            id: "exportCABundle",
            title: window.siyuan.languages.exportCABundle,
            desc: window.siyuan.languages.exportCABundleTip,
            label: window.siyuan.languages.export,
            icon: "iconDownload",
            afterMount: (root) => {
                root.querySelector("#exportCABundle")?.addEventListener("click", () => {
                    fetchPost("/api/system/exportTLSCABundle", {}, (response) => {
                        void saveExportFile(response.data.path);
                    });
                });
            },
        });
        group.button({
            id: "importCABundle",
            title: window.siyuan.languages.importCABundle,
            desc: window.siyuan.languages.importCABundleTip,
            label: window.siyuan.languages.import,
            icon: "iconUpload",
            afterMount: (root) => {
                root.querySelector("#importCABundle")?.addEventListener("click", () => {
                    const input = document.createElement("input");
                    input.type = "file";
                    input.accept = ".zip";
                    input.onchange = () => {
                        if (input.files && input.files[0]) {
                            const formData = new FormData();
                            formData.append("file", input.files[0]);
                            fetchWithAppId("/api/system/importTLSCABundle", {
                                method: "POST",
                                body: formData,
                            }).then(res => res.json()).then((response) => {
                                if (response.code === 0) {
                                    showMessage(window.siyuan.languages.importCABundleSuccess);
                                } else {
                                    showMessage(response.msg, 6000, "error");
                                }
                            });
                        }
                    };
                    input.click();
                });
            },
        });
    }
    if (getHostCapabilities().localFileSystem) {
        group.stack({
            key: "localServer",
            keywords: [
                window.siyuan.languages.about2,
                window.siyuan.languages.about3,
                window.siyuan.languages.about4,
                window.siyuan.languages.about18,
            ],
            afterMount: (root) => {
                root.querySelector("#openLocalServer")?.addEventListener("click", () => {
                    if (!getHostCapabilities().localFileSystem) {
                        return;
                    }
                    const url = `http://127.0.0.1:${location.port}`;
                    openLink(window.siyuan.ws.app, url);
                });
            },
        }, (stack) => {
            stack.title(window.siyuan.languages.about2);
            stack.button({
                id: "openLocalServer",
                label: window.siyuan.languages.about4,
                icon: "iconLink",
            });
            stack.desc(window.siyuan.languages.about3.replace("${port}", location.port));
            stack.desc(`<span id="serverAddresses">${genServerAddressesHTML(window.siyuan.config.serverAddrs)}</span>`);
            stack.desc(window.siyuan.languages.about18);
        });
    }
};

const registerAccessPublishGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("publish", window.siyuan.languages.configGroupPublish);

    group.switch("publish.enable", {
        title: window.siyuan.languages.publishService,
        desc: window.siyuan.languages.publishServiceTip,
        save: (value) => sendAccessSetting("publish.enable", value),
    });
    group.number("publish.port", {
        title: window.siyuan.languages.publishServicePort,
        desc: window.siyuan.languages.publishServicePortTip,
        min: 0,
        max: 65535,
        save: (value) => sendAccessSetting("publish.port", value),
    });
    group.slot({
        key: "publishAddresses",
        keywords: [
            window.siyuan.languages.publishServiceAddresses,
            window.siyuan.languages.publishServiceAddressesTip,
            window.siyuan.languages.publishServiceNotStarted,
        ],
        html: () => `<div class="b3-label config-item">
    <div class="fn__flex">
        ${genConfigItemMainHtml(window.siyuan.languages.publishServiceAddresses, window.siyuan.languages.publishServiceAddressesTip)}
        <div class="fn__space"></div>
    </div>
    <div id="publishAddresses" class="b3-label__text"></div>
</div>`,
        afterMount: () => {
            fetchPost("/api/setting/getPublish", {}, (response: IWebSocketData) => {
                updatePublishConfig(true, response);
            });
        },
    });
    group.switch("publish.auth.enable", {
        title: window.siyuan.languages.publishServiceAuth,
        desc: window.siyuan.languages.publishServiceAuthTip,
        save: (value) => sendAccessSetting("publish.auth.enable", value),
    });
    group.button({
        id: "publishAuthAccountAdd",
        title: window.siyuan.languages.publishServiceAuthAccounts,
        desc: window.siyuan.languages.publishServiceAuthAccountsTip,
        label: window.siyuan.languages.publishServiceAuthAccountAdd,
        icon: "iconAdd",
        afterMount: (root) => {
            root.querySelector("#publishAuthAccountAdd")?.addEventListener("click", () => {
                window.siyuan.config.publish.auth.accounts.push({
                    username: "",
                    password: "",
                    memo: "",
                });
                renderPublishAuthAccounts();
            });
        },
    });
    group.slot({
        key: "publishAuthAccounts",
        keywords: [
            window.siyuan.languages.userName,
            window.siyuan.languages.password,
            window.siyuan.languages.memo,
            window.siyuan.languages.delete,
        ],
        html: () => '<div class="b3-label config-item fn__none"><div class="fn__flex-1" id="publishAuthAccounts" style="overflow: visible;"></div></div>',
        afterMount: mountPublishAuthAccounts,
    });
};

const mountPublishAuthAccounts = (root: HTMLElement) => {
    renderPublishAuthAccounts(root);
    const publishAuthAccounts = root.querySelector("#publishAuthAccounts");
    publishAuthAccounts?.addEventListener("change", (event) => {
        const input = event.target as HTMLInputElement;
        if (input.tagName !== "INPUT" || !input.dataset.name) {
            return;
        }
        const li = input.closest("li");
        if (li) {
            const index = parseInt(li.dataset.index);
            const name = input.dataset.name as keyof Config.IPublishAuthAccount;
            if (name in window.siyuan.config.publish.auth.accounts[index]) {
                window.siyuan.config.publish.auth.accounts[index][name] = input.value;
                savePublish(false);
            }
        }
    });
    publishAuthAccounts?.addEventListener("click", (event) => {
        const target = event.target as Element;
        const li = target.closest('[data-action="remove"]')?.closest("li");
        if (li) {
            const index = parseInt(li.dataset.index);
            window.siyuan.config.publish.auth.accounts.splice(index, 1);
            savePublish(true);
            return;
        }
        const togglePassword = target.closest('.b3-form__icona-icon[data-action="togglePassword"]');
        if (togglePassword) {
            const isEye = togglePassword.firstElementChild.getAttribute("xlink:href") === "#iconEye";
            togglePassword.firstElementChild.setAttribute("xlink:href", isEye ? "#iconEyeoff" : "#iconEye");
            togglePassword.previousElementSibling.setAttribute("type", isEye ? "text" : "password");
        }
    });
};

export const registerAccessTab = (tab: SettingTabBuilder) => {
    registerAccessAuthGroup(tab);
    registerEncryptedNotebookGroup(tab);
    registerAccessServerGroup(tab);
    registerAccessPublishGroup(tab);
};

const registerEncryptedNotebookGroup = (tab: SettingTabBuilder) => {
    if (window.siyuan.config.readonly) {
        return;
    }
    const disableImportExport = !getHostCapabilities().importExport;
    const group = tab.group("encryptedNotebook", window.siyuan.languages.encryptedNotebook);
    group.slot({
        key: "encryptedNotebookStatus",
        keywords: [
            window.siyuan.languages.encryptedNotebook,
            window.siyuan.languages.enableEncryptedNotebook,
            window.siyuan.languages.masterPassword,
        ],
        html: () =>
            // 开关行：结构与标准 group.switch 一致（label + config-item + b3-switch fn__flex-center）
            `<label class="fn__flex b3-label config-item" data-config-item-id="access.__slot.encryptedNotebookStatus">
	    ${genConfigItemMainHtml(window.siyuan.languages.enableEncryptedNotebook, window.siyuan.languages.encryptedNotebookTip + "<br><span class=\"ft__error\">" + window.siyuan.languages.encryptedNotebookRiskTip + "</span>")}
    <span class="fn__space"></span>
    <input class="b3-switch fn__flex-center" id="encryptedNotebookSwitch" type="checkbox">
</label>
<div class="b3-label config-item fn__none" id="encryptedNotebookSyncAlert" data-config-item-id="access.__slot.encryptedNotebookStatus">
    <div class="ft__error">${window.siyuan.languages["_kernel"]["474"]}</div>
</div>
<div class="b3-label config-item fn__none" id="encryptedNotebookMigrationAlert" data-config-item-id="access.__slot.encryptedNotebookStatus">
    <div class="ft__error">${window.siyuan.languages.masterPasswordMigrationPending}</div>
</div>`,
        afterMount: mountEncryptedNotebook,
    });
    group.slot({
        key: "encryptedNotebookActions",
        keywords: [
            window.siyuan.languages.changeMasterPassword,
            ...(disableImportExport ? [] : [window.siyuan.languages.exportNotebookCryptoBackup,
                window.siyuan.languages.importNotebookCryptoBackup, window.siyuan.languages.importNotebookCryptoBackupDesc]),
        ],
        html: () => `<div class="b3-label config-item fn__none" id="encryptedNotebookActions">
    <div class="fn__flex fn__flex-center">
        <div class="fn__flex-1"><div id="importCryptoBackupDesc">${genConfigItemMainHtml(window.siyuan.languages.importNotebookCryptoBackup, window.siyuan.languages.importNotebookCryptoBackupDesc)}</div></div>
        <div class="fn__flex fn__flex-center" id="encryptedNotebookEnabledActions">
            <button class="b3-button b3-button--outline fn__flex-center fn__size200" id="changeMasterPasswordBtn">
                <svg class="svg"><use xlink:href="#iconLock"></use></svg>
                ${window.siyuan.languages.changeMasterPassword}
            </button>
            <span class="fn__space"></span>
            <button class="b3-button b3-button--outline fn__flex-center fn__size200${disableImportExport ? " fn__none" : ""}" id="exportCryptoBackupBtn">
                <svg class="svg"><use xlink:href="#iconDownload"></use></svg>
                ${window.siyuan.languages.exportNotebookCryptoBackup}
            </button>
        </div>
        <button class="b3-button b3-button--outline fn__flex-center fn__size200${disableImportExport ? " fn__none" : ""}" id="importCryptoBackupBtn">
            <svg class="svg"><use xlink:href="#iconUpload"></use></svg>
            ${window.siyuan.languages.importNotebookCryptoBackup}
        </button>
    </div>
</div>`,
    });
    if (!disableImportExport) {
        group.button({
            id: "archiveEncryptedNotebooks",
            title: window.siyuan.languages.archiveEncryptedNotebooks,
            desc: window.siyuan.languages.archiveEncryptedNotebooksTip,
            label: window.siyuan.languages.archiveEncryptedNotebooks,
            icon: "iconDownload",
            afterMount: (root) => root.querySelector("#archiveEncryptedNotebooks")?.addEventListener("click", () => {
                openNotebookArchiveDialog(() => refreshEncryptedNotebookStatus(root));
            }),
        });
        group.button({
            id: "restoreEncryptedNotebooks",
            title: window.siyuan.languages.restoreEncryptedNotebooks,
            desc: window.siyuan.languages.restoreEncryptedNotebooksTip,
            label: window.siyuan.languages.import,
            icon: "iconUpload",
            afterMount: (root) => root.querySelector("#restoreEncryptedNotebooks")?.addEventListener("click", () => {
                openNotebookArchiveImportDialog(() => {});
            }),
        });
    }
    group.number("notebookCrypto.autoLockMinutes", {
        title: window.siyuan.languages.encryptedNotebookAutoLock,
        desc: window.siyuan.languages.encryptedNotebookAutoLockDesc,
        min: 0,
        save: (value) => {
            if (typeof value === "number") {
                fetchPost("/api/notebook/setNotebookCryptoAutoLock", {autoLockMinutes: value}, () => {
                    window.siyuan.config.notebookCrypto.autoLockMinutes = value;
                });
            }
        },
    });
    if (!isBrowser() && !isMobile() && getHostCapabilities().ownsKernel &&
        (window.siyuan.config.system.os === "windows" || window.siyuan.config.system.os === "darwin")) {
        group.switch("system.encryptedNotebookFollowSystemLock", {
            title: window.siyuan.languages.encryptedNotebookFollowSystemLock,
            desc: window.siyuan.languages.encryptedNotebookFollowSystemLockDesc,
            save: (value) => {
                if (typeof value === "boolean") {
                    fetchPost("/api/notebook/setEncryptedNotebookFollowSystemLock", {enabled: value}, () => {
                        window.siyuan.config.system.encryptedNotebookFollowSystemLock = value;
                    });
                }
            },
        });
    }
    group.switch("fileTree.showLockedNotebooks", {
        title: window.siyuan.languages.showLockedNotebooks,
        desc: window.siyuan.languages.showLockedNotebooksDesc,
        save: (value) => fileConfigApi.patch("showLockedNotebooks", value),
    });
};

const isEncryptedNotebookDisableBlockedBySync = () => {
    const sync = window.siyuan.config.sync;
    const cloudName = sync?.cloudName?.trim();
    return Boolean(sync?.configured || sync?.enabled || sync?.synced || sync?.lastResult || (cloudName && cloudName !== "main") ||
        (sync?.s3?.endpoint?.trim() && sync.s3.bucket?.trim()) || sync?.webdav?.endpoint?.trim() || sync?.local?.endpoint?.trim());
};

const refreshEncryptedNotebookStatus = (root: HTMLElement) => {
    fetchPost("/api/notebook/getEncryptedNotebookStatus", {}, (response) => {
        if (response.code !== 0) {
            return;
        }
        const enabled = response.data.state === "Enabled";
        const switchElement = root.querySelector<HTMLInputElement>("#encryptedNotebookSwitch");
        if (!switchElement) {
            return;
        }
        switchElement.checked = response.data.state !== "Disabled";
        switchElement.disabled = switchElement.checked && isEncryptedNotebookDisableBlockedBySync();
        root.querySelector("#encryptedNotebookSyncAlert").classList.toggle("fn__none", !switchElement.disabled);
        if (switchElement.disabled) {
            switchElement.setAttribute("aria-describedby", "encryptedNotebookSyncAlert");
        } else {
            switchElement.removeAttribute("aria-describedby");
        }
        window.siyuan.config.notebookCrypto.enabled = enabled;
        root.querySelector("#encryptedNotebookEnabledActions").classList.toggle("fn__none", !enabled);
        const canImport = !enabled && getHostCapabilities().importExport;
        root.querySelector("#importCryptoBackupBtn").classList.toggle("fn__none", !canImport);
        root.querySelector("#importCryptoBackupDesc")?.classList.toggle("fn__none", !canImport);
        root.querySelector("#encryptedNotebookActions").classList.toggle("fn__none", !enabled && !canImport);
        root.querySelector("#encryptedNotebookMigrationAlert").classList.toggle("fn__none", !response.data.migrationPending);
        const restoreButton = root.querySelector<HTMLButtonElement>("#restoreEncryptedNotebooks");
        if (restoreButton) {
            restoreButton.disabled = response.data.state !== "Disabled";
        }
    });
};

const mountEncryptedNotebook = (root: HTMLElement) => {
    const switchElement = root.querySelector("#encryptedNotebookSwitch") as HTMLInputElement;
    const actionsElement = root.querySelector("#encryptedNotebookActions");
    const refresh = () => refreshEncryptedNotebookStatus(root);
    refresh();

    actionsElement.querySelector("#changeMasterPasswordBtn")?.addEventListener("click", () => {
        openChangeMasterPasswordDialog(refresh);
    });

    actionsElement.querySelector("#exportCryptoBackupBtn")?.addEventListener("click", () => {
        if (!getHostCapabilities().importExport) {
            return;
        }
        fetchPost("/api/notebook/exportNotebookCryptoBackup", {}, async (response) => {
            const result = await saveExportFile(response.data.file);
            if (result.status === "success") {
                showMessage(window.siyuan.languages.exportNotebookCryptoBackupTip);
            }
        });
    });

    actionsElement.querySelector("#importCryptoBackupBtn")?.addEventListener("click", () => {
        if (!getHostCapabilities().importExport) {
            return;
        }
        // 用隐藏 file input 选备份文件，multipart 上传导入
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = ".json,application/json";
        fileInput.onchange = () => {
            const file = fileInput.files?.[0];
            if (!file) {
                return;
            }
            // 导入前需输入主密码校验（备份文件不含密码，校验用导入备份对应的主密码）
            openInputDialog({
                awaitConfirm: true,
                titleIcon: "iconKey",
                title: window.siyuan.languages.masterPassword,
                value: "",
                type: "password",
                placeholder: window.siyuan.languages.masterPassword,
                width: "520px",
                onConfirm: async (value) => {
                    const password = value.trim();
                    if (!password) {
                        showMessage(window.siyuan.languages.enterMasterPassword);
                        return false;
                    }
                    const formData = new ContractFormData({file, password});
                    const response = await fetchSyncPost("/api/notebook/importNotebookCryptoBackup", formData, undefined, false);
                    if (response.code !== 0) {
                        showMessage(response.msg, 6000, "error");
                        return false;
                    }
                    showMessage(window.siyuan.languages.importNotebookCryptoBackupTip);
                    refresh();
                    return true;
                },
            });
        };
        fileInput.click();
    });

    let disablePending = false;
    switchElement.addEventListener("change", async () => {
        if (disablePending) {
            return;
        }
        if (switchElement.checked) {
            // 切到 ON：弹设密码框
            // onSuccess/onCancel 都用 refresh：开关状态以后端 enabled 真相为准，
            // 避免成功后 destroy 的 setTimeout 回调把开关错误地翻回 OFF（曾因 onCancel 直接置 false 而覆盖成功态）
            openEnableEncryptedDialog(refresh, refresh);
        } else {
            disablePending = true;
            switchElement.disabled = true;
            try {
                const response = await fetchSyncPost("/api/notebook/getEncryptedNotebookStatus", {});
                if (response.code !== 0 || isEncryptedNotebookDisableBlockedBySync()) {
                    switchElement.checked = true;
                    refresh();
                } else if (response.data.count > 0) {
                    showMessage(window.siyuan.languages.encryptedNotebookDisableTip.replace("${x}", String(response.data.count)), 4000);
                    switchElement.checked = true;
                } else if (response.data.hasHistoryDependency) {
                    showMessage(window.siyuan.languages["_kernel"]["323"], 6000, "error");
                    switchElement.checked = true;
                } else {
                    const result = await fetchSyncPost("/api/notebook/disableEncryptedNotebooks", {});
                    if (result.code !== 0) {
                        switchElement.checked = true;
                    } else {
                        showMessage(window.siyuan.languages.encryptedNotebookDisabled);
                    }
                    refresh();
                }
            } catch {
                switchElement.checked = true;
                showMessage(window.siyuan.languages.confirmActionFailed, 6000, "error");
                refresh();
            } finally {
                disablePending = false;
                switchElement.disabled = switchElement.checked && isEncryptedNotebookDisableBlockedBySync();
            }
        }
    });
};

const openEnableEncryptedDialog = (onSuccess: () => void, onCancel: () => void) => {
    const dialog = new AdaptiveDialog({
        titleIcon: "iconLock",
        title: window.siyuan.languages.setMasterPassword,
        content: `<div class="b3-dialog__content">
    <input type="password" placeholder="${window.siyuan.languages.masterPassword}" class="b3-text-field fn__block">
    <div class="password-strength fn__none"></div>
    <div class="fn__hr"></div>
    <input type="password" placeholder="${window.siyuan.languages.confirmMasterPassword}" class="b3-text-field fn__block">
    <div class="fn__hr--b"></div>
    <label class="b3-label__text"><input type="checkbox" id="encRiskConfirm"> ${window.siyuan.languages.encryptedNotebookRiskTip}</label>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text" disabled>${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
        destroyCallback: onCancel,
    });
    const btnsElement = dialog.element.querySelectorAll(".b3-button");
    const inputs = dialog.element.querySelectorAll("input");
    const confirmBtn = btnsElement[1] as HTMLButtonElement;
    const riskCheckbox = dialog.element.querySelector("#encRiskConfirm") as HTMLInputElement;
    const passwordStrength = dialog.element.querySelector(".password-strength") as HTMLElement;
    dialog.focusWhenReady(() => inputs[0] as HTMLInputElement);
    inputs[0].addEventListener("input", () => updatePasswordStrength(passwordStrength, inputs[0].value));
    riskCheckbox.addEventListener("change", () => {
        confirmBtn.disabled = !riskCheckbox.checked;
    });
    btnsElement[0].addEventListener("click", () => {
        dialog.destroy();
    });
    confirmBtn.addEventListener("click", () => {
        const pwd1 = (inputs[0] as HTMLInputElement).value;
        const pwd2 = (inputs[1] as HTMLInputElement).value;
        if (!pwd1) {
            showMessage(window.siyuan.languages.masterPassword);
            return;
        }
        if (pwd1 !== pwd2) {
            showMessage(window.siyuan.languages.passwordNoMatch);
            return;
        }
        confirmWeakPassword(pwd1, async () => {
            const submit = async () => {
                const response = await fetchSyncPost("/api/notebook/enableEncryptedNotebooks", {password: pwd1});
                if (response.code !== 0) return false;
                showMessage(window.siyuan.languages.encryptedNotebookEnabled);
                if (!isMobile()) dialog.destroy();
                onSuccess();
                return true;
            };
            if (isMobile()) await dialog.runPending(submit);
            else await submit();
        });
    });
};

const openChangeMasterPasswordDialog = (onChanged?: () => void) => {
    const dialog = new AdaptiveDialog({
        titleIcon: "iconLock",
        title: window.siyuan.languages.changeMasterPassword,
        content: `<div class="b3-dialog__content">
    <input type="password" placeholder="${window.siyuan.languages.oldMasterPassword}" class="b3-text-field fn__block">
    <div class="fn__hr"></div>
    <input type="password" placeholder="${window.siyuan.languages.newMasterPassword}" class="b3-text-field fn__block">
    <div class="password-strength fn__none"></div>
    <div class="fn__hr"></div>
    <input type="password" placeholder="${window.siyuan.languages.confirmMasterPassword}" class="b3-text-field fn__block">
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        width: isMobile() ? "92vw" : "520px",
    });
    const btnsElement = dialog.element.querySelectorAll(".b3-button");
    const inputs = dialog.element.querySelectorAll("input");
    const passwordStrength = dialog.element.querySelector(".password-strength") as HTMLElement;
    inputs[1].addEventListener("input", () => updatePasswordStrength(passwordStrength, inputs[1].value));
    btnsElement[0].addEventListener("click", () => {
        dialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        const oldPwd = (inputs[0] as HTMLInputElement).value;
        const newPwd = (inputs[1] as HTMLInputElement).value;
        const confirmPwd = (inputs[2] as HTMLInputElement).value;
        if (!oldPwd || !newPwd) {
            return;
        }
        if (newPwd !== confirmPwd) {
            showMessage(window.siyuan.languages.passwordNoMatch);
            return;
        }
        confirmWeakPassword(newPwd, async () => {
            const submit = async () => {
                const response = await fetchSyncPost("/api/notebook/changeMasterPassword", {
                    oldPassword: oldPwd,
                    newPassword: newPwd
                });
                if (response.code !== 0) {
                    showMessage(response.msg, 6000, "error");
                    return false;
                }
                showMessage(window.siyuan.languages.changeMasterPasswordSuccessTip);
                if (!isMobile()) dialog.destroy();
                onChanged?.();
                return true;
            };
            if (isMobile()) await dialog.runPending(submit);
            else await submit();
        });
    });
};
