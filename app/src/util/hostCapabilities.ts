export type TKernelConnection = {
    kernelMode: "local" | "remote";
    ownsKernel: boolean;
    kernelOrigin: string;
    trustRemoteExtensions?: boolean;
    trustRemoteJSEmbeds?: boolean;
    trustRemoteAppLinks?: boolean;
    extensionScriptNonce?: string;
};

export type THostCapabilities = {
    remoteKernel: boolean;
    ownsKernel: boolean;
    localFileSystem: boolean;
    importExport: boolean;
    documentImportExport: boolean;
    plugins: boolean;
    jsEmbeds: boolean;
    appLinks: boolean;
    workspaces: boolean;
    customAppearance: boolean;
    widgets: boolean;
    oidcAuthentication: boolean;
};

const hasRemoteQuery = (search: string) => new URLSearchParams(search).get("remote") === "1";

export const hasRemoteArgument = (args: readonly string[]) => args.some((arg) =>
    arg === "--remote" || arg.startsWith("--remote="));

export const detectRemoteKernel = (search: string, args: readonly string[]) =>
    hasRemoteQuery(search) || hasRemoteArgument(args);

export const resolveRemoteKernel = (connection: TKernelConnection | undefined, search: string, args: readonly string[]) =>
    connection ? connection.kernelMode === "remote" : detectRemoteKernel(search, args);

const getProcessArgs = () => {
    /// #if !BROWSER
    return process.argv;
    /// #else
    return [];
    /// #endif
};

let hostConnection: TKernelConnection | undefined;

export const setHostConnection = (connection: TKernelConnection | undefined) => {
    if (!connection || !["local", "remote"].includes(connection.kernelMode)) {
        return;
    }
    hostConnection = connection;
};

export const isRemoteKernel = () => resolveRemoteKernel(hostConnection, window.location.search, getProcessArgs());

export const resolveHostCapabilities = (remoteKernel: boolean, connection: TKernelConnection | undefined,
                                        origin: string): THostCapabilities => {
    const ownsKernel = !remoteKernel && connection?.ownsKernel !== false;
    const matchingRemote = remoteKernel && connection?.kernelMode === "remote" &&
        connection.kernelOrigin === origin;
    const trustedExtensions = matchingRemote && connection.trustRemoteExtensions === true;
    return {
        remoteKernel,
        ownsKernel,
        localFileSystem: !remoteKernel,
        importExport: !remoteKernel,
        documentImportExport: true,
        jsEmbeds: !remoteKernel || (matchingRemote && connection.trustRemoteJSEmbeds === true),
        appLinks: !remoteKernel || (matchingRemote && connection.trustRemoteAppLinks === true),
        plugins: !remoteKernel || trustedExtensions,
        workspaces: !remoteKernel,
        customAppearance: !remoteKernel || trustedExtensions,
        widgets: !remoteKernel,
        oidcAuthentication: !remoteKernel,
    };
};

export const getJSEmbedRestriction = (safeMode: boolean, capabilities: THostCapabilities) =>
    safeMode ? "safeModeJSTip" : capabilities.jsEmbeds ? undefined : "remoteJSEmbedsDisabled";

export const getHostCapabilities = (): THostCapabilities =>
    resolveHostCapabilities(isRemoteKernel(), hostConnection, window.location.origin);

export const getExtensionScriptNonce = () => isRemoteKernel() && getHostCapabilities().customAppearance
    ? hostConnection?.extensionScriptNonce : undefined;

export const appendRemoteQuery = (url: URL) => {
    if (isRemoteKernel()) {
        url.searchParams.set("remote", "1");
    }
    return url;
};

export const isExternalURLAllowed = (
    url: string,
    remoteKernel: boolean,
) => {
    if (!remoteKernel) {
        return true;
    }
    try {
        const parsed = new URL(url);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
};

export const canOpenExternalURL = (url: string) =>
    isExternalURLAllowed(url, isRemoteKernel());

// 只在笔记链接的点击和打开快捷键中使用，不能放宽通用导航或自动授权请求的协议限制。
export const canOpenRemoteAppLink = (url: string, trigger: MouseEvent | KeyboardEvent | undefined,
                                     capabilities: THostCapabilities) => {
    if (!capabilities.remoteKernel || !capabilities.appLinks || !trigger?.isTrusted ||
        (trigger.type !== "click" && !(trigger.type === "keydown" && "repeat" in trigger && !trigger.repeat))) {
        return false;
    }
    return /^(?:zotero|vscode|vscode-insiders|obsidian):\/\/\S/i.test(url) &&
        !/[\r\n\t]/.test(url) && URL.canParse(url);
};

export const sanitizeKernelHTML = (html: string) => {
    if (!isRemoteKernel()) {
        return html;
    }
    return window.DOMPurify.sanitize(String(html ?? ""));
};
