// 白名单由本机管理。每项必须是独立的 HTTPS 源，不能把任意输入拼入 CSP。
const normalizeIframeOrigins = (values: unknown, kernel: string): string[] => {
    if (!Array.isArray(values)) {
        throw new Error("Invalid iframe origins");
    }
    const origins = new Set<string>();
    for (const value of values) {
        if (typeof value !== "string" || !/^https:\/\/[^\s/\\?#@*,%;]+\/?$/i.test(value.trim())) {
            throw new Error("Expected an HTTPS iframe origin");
        }
        const url = new URL(value.trim());
        if (url.origin === kernel || !/^[a-z0-9.-]+$/i.test(url.hostname) || url.hostname.endsWith(".")) {
            throw new Error("Expected an external HTTPS iframe origin");
        }
        origins.add(url.origin);
    }
    return [...origins];
};

const iframeOriginsFromArgs = (args: string[], origin: string): string[] => {
    const options = args.filter(arg => arg.split("=", 1)[0] === "--allowed-iframe-origins");
    if (!options.length) {
        return [];
    }
    if (options.length !== 1 || !options[0].includes("=")) {
        throw new Error("Expected --allowed-iframe-origins=https://example.com");
    }
    return normalizeIframeOrigins(options[0].slice(options[0].indexOf("=") + 1).split(","), origin);
};

const allowsIframeURL = (value: string | undefined, origins?: string[]): boolean => {
    if (!value || !origins?.length) {
        return false;
    }
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password && origins.includes(url.origin);
    } catch {
        return false;
    }
};

// Electron 的自定义协议不保证提供请求目标类型，在允许嵌入的源返回响应时附加文档策略。
// 站点自身的 CSP 与附加策略同时生效。限制第三方页面打开新窗口、导航顶层、下载和调用设备。
const restrictIframeResponse = (response: Response): Response => {
    if (response.status === 0) {
        return Response.error();
    }
    const headers = new Headers(response.headers);
    headers.append("Content-Security-Policy", "sandbox allow-scripts allow-same-origin; frame-src 'none'; object-src 'none'; worker-src 'none'");
    headers.append("Permissions-Policy", "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), payment=()");
    return new Response(response.body, {headers, status: response.status, statusText: response.statusText});
};

export {normalizeIframeOrigins, iframeOriginsFromArgs, allowsIframeURL, restrictIframeResponse};
