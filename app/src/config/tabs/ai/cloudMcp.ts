import type {CloudMCPStatus} from "../../../types/api";
import {showMessage} from "../../../dialog/message";
import {writeText} from "../../../protyle/util/compatibility";
import {escapeHtmlTextAndAttr} from "../../../util/escape";
import {fetchSyncPost} from "../../../util/fetch";

export const canUseCloudMcp = () => {
    const user = window.siyuan.user;
    return user?.userSiYuanSubscriptionStatus === 0 &&
        (user.userSiYuanProExpireTime === -1 || user.userSiYuanProExpireTime > Date.now());
};

export const genCloudMcpHtml = () => '<div class="b3-label config-item config-cloud-mcp" data-cloud-mcp></div>';

// 仅从内置资源加载图标，兼容旧授权记录中仅有客户端名称的情况。
const clientIcons = new Map([
    ["ChatGPT", "openai.svg"],
    ["Claude", "claude.svg"],
    ["Claude Code", "claude.svg"],
    ["Codex", "codex.svg"],
    ["OpenCode", "opencode.svg"],
    ["千问办公", "qwen.svg"],
    ["豆包工作", "doubao.svg"],
    ["WorkBuddy", "workbuddy.svg"],
    ["CodeBuddy", "codebuddy.svg"],
    ["Qwen Code", "qwen.svg"],
    ["Gemini", "gemini.svg"],
    ["Gemini CLI", "gemini.svg"],
    ["VS Code", "vscode.png"],
    ["GitHub Copilot", "githubcopilot.svg"],
    ["Cursor", "cursor.svg"],
    ["Windsurf", "windsurf.svg"],
    ["Cline", "cline.svg"],
    ["Kilo Code", "kilocode.svg"],
    ["Kiro", "kiro.svg"],
    ["Antigravity", "antigravity.svg"],
    ["TRAE", "trae.svg"],
    ["Qoder", "qoder.svg"],
    ["Kimi", "kimi.svg"],
    ["Kimi CLI", "kimi.svg"],
    ["Cherry Studio", "cherrystudio.svg"],
    ["OpenClaw", "openclaw.svg"],
    ["Goose", "goose.svg"],
    ["LobeHub", "lobehub.svg"],
    ["Coze", "coze.svg"],
    ["Dify", "dify.svg"],
    ["Manus", "manus.svg"],
    ["Perplexity", "perplexity.svg"],
    ["Grok", "grok.svg"],
]);

export const cloudMcpClientHtml = (app: string, question = false, method = "") => {
    const [name, host] = app.split(" · ");
    const icon = clientIcons.get(name);
    const label = question ? window.siyuan.languages.cloudMCPRequest.replace("${app}", () => name) : name;
    const escape = escapeHtmlTextAndAttr;
    return `<span class="config-cloud-mcp__client">
    ${icon ? `<img alt="" src="/stage/images/mcp-clients/${icon}">` : ""}
    <span>${escape(label)}${host ? ` <bdi class="ft__on-surface ft__smaller">${escape(host)}</bdi>` : ""}${method ? " · " + escape(method) : ""}</span>
</span>`;
};

export const cloudMcpWarningHtml = (app: string) => {
    const host = app.split(" · ").pop();
    return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ?
        `<div class="config-cloud-mcp__warning">${escapeHtmlTextAndAttr(window.siyuan.languages.cloudMCPLocalClient)}</div>` : "";
};

const historyHtml = (history: CloudMCPStatus["history"]) => (history || []).map(item =>
    `<div class="config-cloud-mcp__row"><time>${escapeHtmlTextAndAttr(new Date(item.time).toLocaleString())}</time>${cloudMcpClientHtml(item.app, false, item.method)}</div>`).join("");

export const cloudMcpHtml = (status: CloudMCPStatus, expanded = false) => {
    if (status.state === "login" || status.state === "subscription" || status.supported === false) {
        return "";
    }
    const lang = window.siyuan.languages;
    const escape = escapeHtmlTextAndAttr;
    const states: Record<string, string> = {
        online: lang.mcpStatusConnected,
        offline: lang.mcpStatusFailed, connecting: lang.mcpStatusConnecting,
        conflict: lang.cloudMCPConflict, error: lang.confirmActionFailed, disabled: "",
    };
    const locked = window.siyuan.config.readonly;
    const button = (action: string, name: string, id = "") =>
        `<button type="button" class="b3-button ${action === "deny" ? "b3-button--remove" : "b3-button--outline"}" data-action="${action}" data-id="${escape(id)}" ${locked && action === "accept" ? "disabled" : ""}>${escape(name)}</button>`;
    const section = (title: string, items: string[]) => items.length ?
        `<div class="config-cloud-mcp__section"><div class="config-name">${escape(title)}</div>${items.join("")}</div>` : "";
    const state = states[status.state] ?? lang.confirmActionFailed;
    return `<label class="fn__flex">
    <div class="config-item__main fn__flex-1">
        <span class="config-name">${escape(lang.cloudMCPEnable)}</span>
        ${state ? `<span class="fn__space"></span><span class="ft__on-surface ft__smaller" role="status">${escape(state)}</span>` : ""}
        <div class="b3-label__text">${escape(lang.cloudMCPTip)}</div>
        <div class="b3-label__text">${escape(lang.cloudMCPPrivacy)}</div>
    </div>
    <input type="checkbox" class="b3-switch" ${status.enabled ? "checked" : ""} ${locked && !status.enabled ? "disabled" : ""}>
</label>
${status.enabled ? `<div class="config-cloud-mcp__row">
    <input readonly class="b3-text-field fn__flex-1" aria-label="${escape(lang.mcpOAuthEndpoint)}" value="${escape(status.endpoint)}">
    ${button("copy", lang.copy)}
</div>` : ""}
${section(lang.aiBuiltinPending, (status.pending || []).map(item =>
        `<div class="config-cloud-mcp__row">
    <div class="config-cloud-mcp__main">${cloudMcpClientHtml(item.app)}${cloudMcpWarningHtml(item.app)}<div class="b3-label__text">${escape(lang.cloudMCPTools)}</div><div class="b3-label__text">${escape(lang.cloudMCPLimits)}</div></div>
    <div class="config-cloud-mcp__actions">${button("deny", lang.agentConfirmReject, item.id)}${button("accept", lang.mcpAuthorize, item.id)}</div>
</div>`))}
${section(lang.cloudMCPApps, (status.grants || []).map(item =>
        `<div class="config-cloud-mcp__row"><span class="config-cloud-mcp__app">${cloudMcpClientHtml(item.app)}</span>${button("revoke", lang.mcpDisconnectAuthorization, item.id)}</div>`))}
${status.history?.length ? `<div class="config-cloud-mcp__section">
    <div class="config-cloud-mcp__row">
        <div class="config-name fn__flex-1">${escape(lang.cloudMCPHistory)}</div>
        <button type="button" class="block__icon block__icon--show block__icon--touch block__icon--tap" data-action="history" aria-label="${escape(lang.cloudMCPHistory)}" aria-expanded="${expanded}">
            <svg class="b3-list-item__arrow${expanded ? " b3-list-item__arrow--open" : ""}"><use xlink:href="#iconRight"></use></svg>
        </button>
    </div>
    <div data-cloud-history class="config-cloud-mcp__history ft__on-surface ft__smaller${expanded ? "" : " fn__none"}">${expanded ? historyHtml(status.history) : ""}</div>
</div>` : ""}`;
};

const cloudViews = new WeakMap<HTMLElement, (force: boolean) => void>();

export const refreshCloudMcp = (root: ParentNode, force = false) => {
    root.querySelectorAll<HTMLElement>("[data-cloud-mcp]").forEach(block => {
        cloudViews.get(block)?.(force);
    });
};

export const mountCloudMcp = (root: HTMLElement) => {
    const block = root.querySelector<HTMLElement>("[data-cloud-mcp]");
    if (!block) {
        return;
    }
    const group = block.closest<HTMLElement>("[data-config-group-id]");
    let owner: string;
    let version = 0;
    let last = "";
    let history: CloudMCPStatus["history"] = [];
    let expanded = false;
    let timer: number;
    let polling = false;
    const refresh = async (action?: string, id?: string) => {
        if (!block.isConnected) {
            return;
        }
        if (!canUseCloudMcp() || owner !== window.siyuan.user?.userId) {
            syncAccount();
            return;
        }
        window.clearTimeout(timer);
        const current = ++version;
        if (action) {
            block.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach(el => { el.disabled = true; });
            last = "";
        }
        try {
            const response = action ? await fetchSyncPost("/api/mcp/updateCloud", {action, id}) :
                await fetchSyncPost("/api/mcp/getCloud", {});
            if (current !== version || !block.isConnected) {
                return;
            }
            if (!canUseCloudMcp() || owner !== window.siyuan.user?.userId) {
                syncAccount();
                return;
            }
            if (response.code !== 0) {
                showMessage(response.msg);
                if (!action) {
                    polling = false;
                }
                return;
            }
            const status = response.data;
            const html = cloudMcpHtml(status);
            group?.classList.toggle("fn__none", !html);
            polling = Boolean(status.enabled);
            history = status.history || [];
            // 访问记录频繁变化，单独刷新列表，保留当前控件的焦点和展开状态。
            if (last !== html) {
                expanded = expanded && history.length > 0;
                block.innerHTML = expanded ? cloudMcpHtml(status, true) : html;
                last = html;
            } else if (expanded) {
                const list = block.querySelector<HTMLElement>("[data-cloud-history]");
                const entries = historyHtml(history);
                if (list.innerHTML !== entries) {
                    list.innerHTML = entries;
                }
            }
        } catch {
            if (block.isConnected) {
                polling = false;
                showMessage(window.siyuan.languages.confirmActionFailed);
            }
        } finally {
            if ((polling || action) && block.isConnected && current === version) {
                timer = window.setTimeout(() => {
                    if (block.isConnected) {
                        void refresh();
                    }
                }, 3000);
            }
        }
    };
    block.addEventListener("change", event => {
        const toggle = (event.target as HTMLElement).closest<HTMLInputElement>('input[type="checkbox"]');
        if (toggle && !toggle.disabled) {
            void refresh(toggle.checked ? "enable" : "disable");
        }
    });
    block.addEventListener("click", event => {
        const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
        if (!target || target.disabled) {
            return;
        }
        if (target.dataset.action === "history") {
            expanded = !expanded;
            target.setAttribute("aria-expanded", String(expanded));
            target.querySelector("svg").classList.toggle("b3-list-item__arrow--open", expanded);
            const list = block.querySelector<HTMLElement>("[data-cloud-history]");
            list.classList.toggle("fn__none", !expanded);
            list.innerHTML = expanded ? historyHtml(history) : "";
        } else if (target.dataset.action === "copy") {
            writeText(block.querySelector<HTMLInputElement>("input[readonly]").value);
        } else {
            void refresh(target.dataset.action, target.dataset.id);
        }
    });
    // 设置项的注册和 DOM 都会被复用，账号变化后清空旧记录并按新账号重新判断。
    const syncAccount = (force = false) => {
        const next = canUseCloudMcp() ? window.siyuan.user.userId : "";
        if (next === owner) {
            if (force && owner) {
                void refresh();
            }
            return;
        }
        window.clearTimeout(timer);
        version++;
        polling = false;
        expanded = false;
        history = [];
        owner = next;
        last = "";
        block.replaceChildren();
        group?.classList.add("fn__none");
        if (owner) {
            void refresh();
        }
    };
    cloudViews.set(block, syncAccount);
    syncAccount();
};
