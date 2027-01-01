import {ipcRenderer} from "electron";
import {Dialog} from "./index";
import {escapeAttr, escapeHtml} from "../util/escape";

let activeDialog: Dialog;

export const openRemoteConnection = (initialOrigin = "") => {
    if (activeDialog) {
        activeDialog.element.querySelector<HTMLInputElement>("[data-field='origin']").focus();
        return;
    }
    const languages = window.siyuan.languages;
    const invoke = (cmd: string, data = {}) => ipcRenderer.invoke("siyuan-connections", {cmd, ...data});
    let sequence = 0;
    let closed = false;
    let checked = false;
    let authenticated = false;
    let initialized = false;
    let history: {origin: string, trustRemoteExtensions: boolean, trustRemoteJSEmbeds: boolean, trustRemoteAppLinks: boolean, allowedIframeOrigins: string[]}[] = [];
    const dialog = new Dialog({
        titleIcon: "iconGlobe",
        title: escapeHtml(languages.connectRemoteKernel),
        width: "600px",
        containerClassName: "remote-connection-dialog",
        content: `<div class="b3-dialog__content" style="word-break:normal;overflow-wrap:anywhere">
    <div class="ft__on-surface">${escapeHtml(languages.switchConnectionRestartTip)}</div>
    <div class="fn__hr"></div>
    <form>
        <input data-field="origin" class="b3-text-field fn__block" type="url" placeholder="https://siyuan.example.com" required aria-label="${escapeAttr(escapeHtml(languages.remoteConnection))}">
        <div class="fn__hr"></div>
        <div class="ft__on-surface">${escapeHtml(languages.remoteKernelAddressTip)}</div>
        <div class="fn__hr"></div>
        <label class="fn__flex"><input data-field="trust" type="checkbox" class="b3-switch fn__flex-center"><span class="fn__space"></span>${escapeHtml(languages.trustRemoteExtensions)}</label>
        <div class="fn__hr"></div>
        <div class="ft__on-surface">${escapeHtml(languages.trustRemoteExtensionsTip)}</div>
        <div class="fn__hr"></div>
        <label class="fn__flex"><input data-field="embeds" type="checkbox" class="b3-switch fn__flex-center"><span class="fn__space"></span>${escapeHtml(languages.trustRemoteJSEmbeds)}</label>
        <div class="fn__hr"></div>
        <div class="ft__on-surface">${escapeHtml(languages.trustRemoteJSEmbedsTip)}</div>
        <div class="fn__hr"></div>
        <label class="fn__flex"><input data-field="appLinks" type="checkbox" class="b3-switch fn__flex-center"><span class="fn__space"></span>${escapeHtml(languages.trustRemoteAppLinks)}</label>
        <div class="fn__hr"></div>
        <div class="ft__on-surface">${escapeHtml(languages.trustRemoteAppLinksTip)}</div>
        <div class="fn__hr"></div>
        <details data-field="iframeOptions">
            <summary>
                <svg class="b3-list-item__arrow" aria-hidden="true"><use xlink:href="#iconRight"></use></svg>
                <span>${escapeHtml(languages.remoteIframeOrigins)}</span>
            </summary>
            <div class="fn__hr"></div>
            <div id="remoteIframeTip" class="ft__on-surface">${escapeHtml(languages.remoteIframeOriginsTip)}</div>
            <div class="fn__hr"></div>
            <input data-field="iframes" class="b3-text-field fn__block" type="text" dir="ltr" spellcheck="false" autocomplete="off"
                   aria-label="${escapeAttr(escapeHtml(languages.remoteIframeOrigins))}" aria-describedby="remoteIframeTip"
                   placeholder="https://www.youtube.com, https://player.vimeo.com">
        </details>
        <div data-field="auth" class="fn__none">
            <div class="fn__hr"></div>
            <input data-field="authCode" class="b3-text-field fn__block" type="password" autocomplete="current-password">
            <div data-field="captchaRow" class="fn__none">
                <div class="fn__hr"></div>
                <div class="fn__flex">
                    <input spellcheck="false" data-field="captcha" class="b3-text-field fn__flex-1" autocomplete="off">
                    <div class="fn__space"></div>
                    <button data-field="refreshCaptcha" aria-label="${escapeHtml(languages.refresh)}" class="b3-button b3-button--outline" type="button"><img data-field="captchaImage"></button>
                </div>
            </div>
            <div class="fn__hr"></div>
            <label class="fn__flex"><input data-field="rememberMe" type="checkbox" class="b3-switch fn__flex-center"><span class="fn__space"></span><span data-field="rememberLabel"></span></label>
        </div>
        <button type="submit" class="fn__none" tabindex="-1"></button>
    </form>
    <div data-field="message" class="ft__error" style="white-space:pre-wrap;margin-top:8px" role="status" aria-live="polite"></div>
    <div data-field="historySection" class="fn__none">
        <div class="fn__hr"></div>
        <div class="ft__on-surface">${escapeHtml(languages.remoteConnectionHistory)}</div>
        <div data-field="history" class="b3-list" style="max-height:200px;overflow:auto"></div>
    </div>
</div>
<div class="b3-dialog__action">
    <button data-field="cancel" class="b3-button b3-button--cancel">${escapeHtml(languages.cancel)}</button>
    <div class="fn__space"></div>
    <button data-field="connect" class="b3-button b3-button--text" disabled>${escapeHtml(languages.connect)}</button>
</div>`,
        destroyCallback: () => {
            closed = true;
            sequence++;
            activeDialog = undefined;
            void invoke("close");
        },
    });
    activeDialog = dialog;
    const field = <T extends HTMLElement = HTMLElement>(name: string) =>
        dialog.element.querySelector<T>(`[data-field="${name}"]`);
    const origin = field<HTMLInputElement>("origin");
    const authCode = field<HTMLInputElement>("authCode");
    const captcha = field<HTMLInputElement>("captcha");
    const connect = field<HTMLButtonElement>("connect");
    const trust = field<HTMLInputElement>("trust");
    const embeds = field<HTMLInputElement>("embeds");
    const appLinks = field<HTMLInputElement>("appLinks");
    const iframes = field<HTMLInputElement>("iframes");
    const selectedOrigin = () => {
        try {
            return new URL(origin.value.trim()).origin;
        } catch (error) {
            return "";
        }
    };
    const restoreTrust = () => {
        const address = selectedOrigin();
        const entry = history.find(item => item.origin === address);
        trust.checked = entry?.trustRemoteExtensions === true;
        embeds.checked = entry?.trustRemoteJSEmbeds === true;
        appLinks.checked = entry?.trustRemoteAppLinks === true;
        iframes.value = (entry?.allowedIframeOrigins || []).join(", ");
        field<HTMLDetailsElement>("iframeOptions").open = !!iframes.value;
    };
    const form = dialog.element.querySelector("form");
    const message = (value = "", error = true) => {
        field("message").textContent = value;
        field("message").classList.toggle("ft__error", error);
    };
    const reset = () => {
        sequence++;
        checked = false;
        authenticated = false;
        field("auth").classList.add("fn__none");
        field("captchaRow").classList.add("fn__none");
        authCode.value = "";
        captcha.value = "";
        connect.disabled = !initialized;
        message();
        void invoke("cancel");
    };
    const refreshCaptcha = async () => {
        const requestSequence = sequence;
        try {
            const result = await invoke("captcha", {origin: origin.value.trim()});
            if (closed || sequence !== requestSequence) {
                return;
            }
            if (result.image) {
                field<HTMLImageElement>("captchaImage").src = result.image;
            } else {
                message(result.error);
            }
        } catch (error) {
            if (!closed && sequence === requestSequence) {
                message(String(error.message));
            }
        }
    };
    const renderHistory = (entries: typeof history) => {
        history = entries;
        field("historySection").classList.toggle("fn__none", entries.length === 0);
        field("history").replaceChildren();
        entries.forEach(entry => {
            const row = document.createElement("div");
            row.className = "fn__flex";
            const open = document.createElement("button");
            open.className = "b3-list-item fn__flex-1";
            open.textContent = entry.origin;
            open.addEventListener("click", () => {
                reset();
                origin.value = entry.origin;
                restoreTrust();
                form.requestSubmit();
            });
            const trustLabels = [
                ["trustRemoteExtensions", "trustRemoteExtensionsTip"],
                ["trustRemoteJSEmbeds", "trustRemoteJSEmbedsTip"],
                ["trustRemoteAppLinks", "trustRemoteAppLinksTip"],
            ] as const;
            const labels = trustLabels.map(([key, tip]) => {
                const trustLabel = document.createElement("label");
                trustLabel.className = "fn__flex";
                trustLabel.title = languages[tip];
                const trustEntry = document.createElement("input");
                trustEntry.type = "checkbox";
                trustEntry.className = "b3-switch fn__flex-center";
                trustEntry.checked = entry[key];
                const space = document.createElement("span");
                space.className = "fn__space";
                trustLabel.append(trustEntry, space, document.createTextNode(languages[key]));
                trustEntry.addEventListener("change", async () => {
                    trustEntry.disabled = true;
                    try {
                        const result = await invoke("trust", {origin: entry.origin, [key]: trustEntry.checked});
                        if (!closed) {
                            if (result.entries) {
                                renderHistory(result.entries);
                                if (selectedOrigin() === entry.origin) {
                                    reset();
                                    restoreTrust();
                                }
                            } else {
                                trustEntry.checked = entry[key];
                            }
                            message(result.error);
                        }
                    } catch (error) {
                        trustEntry.checked = entry[key];
                        message(String(error.message));
                    } finally {
                        trustEntry.disabled = false;
                    }
                });
                return trustLabel;
            });
            const edit = document.createElement("button");
            edit.className = "b3-button b3-button--outline";
            edit.textContent = languages.edit;
            edit.addEventListener("click", () => {
                reset();
                origin.value = entry.origin;
                restoreTrust();
                origin.focus();
            });
            const space = document.createElement("span");
            space.className = "fn__space";
            const remove = document.createElement("button");
            remove.className = "b3-button b3-button--outline";
            remove.textContent = languages.remove;
            remove.addEventListener("click", async () => {
                try {
                    const result = await invoke("remove", {origin: entry.origin});
                    if (!closed) {
                        if (result.entries) {
                            renderHistory(result.entries);
                            if (selectedOrigin() === entry.origin) {
                                reset();
                                restoreTrust();
                            }
                        }
                        message(result.error);
                    }
                } catch (error) {
                    if (!closed) {
                        message(String(error.message));
                    }
                }
            });
            row.append(open, edit, space, remove);
            field("history").append(row, ...labels);
        });
    };
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (connect.disabled || closed) {
            return;
        }
        const requestSequence = ++sequence;
        const address = origin.value.trim();
        const trustRemoteExtensions = trust.checked;
        const trustRemoteJSEmbeds = embeds.checked;
        const trustRemoteAppLinks = appLinks.checked;
        const sites = iframes.value.trim();
        const allowedIframeOrigins = sites ? sites.split(",") : [];
        connect.disabled = true;
        message(languages.checkingRemoteKernel, false);
        try {
            let result;
            if (!checked) {
                result = await invoke("check", {origin: address});
            } else if (!authenticated) {
                result = await invoke("login", {origin: address, authCode: authCode.value.trim(),
                    captcha: captcha.value, rememberMe: field<HTMLInputElement>("rememberMe").checked});
                authCode.value = "";
            } else {
                result = {authenticated: true};
            }
            if (closed || sequence !== requestSequence) {
                return;
            }
            if (typeof result.authenticated === "boolean") {
                checked = true;
                authenticated = result.authenticated;
            }
            if (authenticated) {
                const opened = await invoke("open", {origin: address, trustRemoteExtensions, trustRemoteJSEmbeds, trustRemoteAppLinks, allowedIframeOrigins});
                if (!closed && sequence === requestSequence) {
                    message(opened.error || languages.switchConnectionRestartTip, !!opened.error);
                }
            } else {
                message(result.error);
                field("auth").classList.toggle("fn__none", !checked);
                if (result.captcha) {
                    field("captchaRow").classList.remove("fn__none");
                    await refreshCaptcha();
                }
                if (!closed && checked) {
                    authCode.focus();
                }
            }
        } catch (error) {
            if (!closed && sequence === requestSequence) {
                message(String(error.message));
            }
        } finally {
            if (!closed && sequence === requestSequence) {
                connect.disabled = false;
            }
        }
    });
    origin.addEventListener("input", () => {
        reset();
        restoreTrust();
    });
    trust.addEventListener("change", reset);
    embeds.addEventListener("change", reset);
    appLinks.addEventListener("change", reset);
    iframes.addEventListener("input", reset);
    field("cancel").addEventListener("click", () => dialog.destroy());
    field("refreshCaptcha").addEventListener("click", refreshCaptcha);
    connect.addEventListener("click", () => form.requestSubmit());
    [origin, iframes, authCode, captcha].forEach(input => dialog.bindInput(input, () => form.requestSubmit()));
    origin.value = initialOrigin;
    origin.focus();
    void invoke("init", {dialog: true, lang: window.siyuan.config.lang, origin: initialOrigin}).then(result => {
        if (closed) {
            return;
        }
        if (!result.languages) {
            message(result.error);
            return;
        }
        authCode.placeholder = result.languages._kernel["173"];
        authCode.ariaLabel = authCode.placeholder;
        captcha.placeholder = result.languages._kernel["175"];
        captcha.ariaLabel = captcha.placeholder;
        field("refreshCaptcha").ariaLabel = languages.refresh;
        field("rememberLabel").textContent = result.languages._kernel["257"];
        origin.value = result.origin;
        message(result.error);
        renderHistory(result.entries);
        restoreTrust();
        initialized = true;
        connect.disabled = false;
    }).catch(error => {
        if (!closed) {
            message(String(error.message));
        }
    });
};
