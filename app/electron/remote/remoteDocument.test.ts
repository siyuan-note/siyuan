import {allowsIframeURL, restrictIframeResponse} from "./iframeOrigins";
import {createRemoteKernelTarget} from "./remoteKernel";
import {createRemoteDocumentContentSecurityPolicy, getRemoteDocumentInlineScriptSources} from "./remoteDocument";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("trusted extension CSP authorizes snippets explicitly while retaining document restrictions", () => {
    const target = createRemoteKernelTarget("https://example.com", ["--trust-remote-extensions"]);
    const policy = createRemoteDocumentContentSecurityPolicy("<script>packaged();</script>", target.origin,
        target.extensionScriptNonce);
    assert.ok(policy.includes("'nonce-" + target.extensionScriptNonce + "'"));
    const directives = Object.fromEntries(policy.split("; ").map(value => {
        const [name, ...sources] = value.split(" ");
        return [name, sources];
    }));
    assert.ok(directives["script-src"].includes("'unsafe-eval'"));
    assert.equal(directives["script-src"].includes("'unsafe-inline'"), false);
    assert.equal(directives["script-src"].includes("'self'"), false);
    for (const pathname of ["/plugins/", "/appearance/themes/", "/appearance/icons/"]) {
        assert.ok(directives["script-src"].includes(target.origin + pathname));
    }
    for (const name of ["script-src-attr", "frame-src", "child-src", "object-src"]) {
        assert.deepEqual(directives[name], ["'none'"]);
    }
    const untrusted = createRemoteDocumentContentSecurityPolicy("", target.origin);
    assert.equal(untrusted.includes("'unsafe-eval'"), false);
    assert.equal(untrusted.includes("'nonce-"), false);
});

test("remote document CSP only permits hashed packaged inline scripts", () => {
    const html = "<!-- <button onclick=\"comment()\"> -->" +
        "<style>.example::after { content: '<button onclick=\"style()\">'; }</style>" +
        "<script src=\"/external.js\">ignored();</script>" +
        "<script>trusted();</script><button onclick=\"reload()\">Reload</button>";
    assert.deepEqual(getRemoteDocumentInlineScriptSources(html), {
        eventHandlers: ["reload()"],
        inlineScripts: ["trusted();"],
    });
    const policy = createRemoteDocumentContentSecurityPolicy(html, "https://example.com");
    assert.ok(policy.includes("'sha256-gy+T9mHal6aj/WinLcmWSKaGzIDuSIxPtm/8HDkG7f4='"));
    assert.equal(policy.includes("'sha256-sC0PQhdi5wMoECrBbPZDMcg4gm1Z2uOfLRLceVFG7RY='"), false);
    assert.ok(policy.includes("script-src https://example.com/stage/ " +
        "https://example.com/appearance/icons/litheness/icon.js blob: 'wasm-unsafe-eval'"));
    assert.ok(policy.includes("base-uri https://example.com/"));
    assert.ok(policy.includes("script-src-attr 'none'"));
    assert.ok(policy.includes("style-src 'unsafe-inline' https://example.com/stage/ " +
        "https://example.com/appearance/"));
    assert.equal(policy.includes("'unsafe-hashes'"), false);
    assert.ok(policy.includes("worker-src https://example.com/stage/"));
    assert.equal(policy.includes("worker-src https://example.com/stage/ blob:"), false);
    assert.equal(policy.includes("script-src 'self'"), false);
    assert.equal(policy.includes("worker-src 'self'"), false);
    assert.equal(policy.includes("https://example.com/appearance/icons/custom/icon.js"), false);
    assert.equal(policy.includes("'unsafe-eval'"), false);
    assert.equal(policy.includes("comment()"), false);
    assert.equal(policy.includes("style()"), false);
});

test("remote document CSP covers the app templates and authorization page", () => {
    const documentPaths = [
        path.join(__dirname, "..", "..", "src/assets/template/app/index.tpl"),
        path.join(__dirname, "..", "..", "src/assets/template/app/window.tpl"),
        path.join(__dirname, "..", "static/remote-auth.html"),
    ];
    documentPaths.forEach((documentPath) => {
        const html = fs.readFileSync(documentPath, "utf8");
        const {eventHandlers, inlineScripts} = getRemoteDocumentInlineScriptSources(html);
        const policy = createRemoteDocumentContentSecurityPolicy(html, "https://example.com");
        const uniqueScriptSources = new Set(inlineScripts);
        assert.equal((policy.match(/'sha256-/g) || []).length, uniqueScriptSources.size);
        assert.equal(eventHandlers.some((source) => policy.includes(source)), false);
        assert.equal(policy.includes("'unsafe-hashes'"), false);
        assert.equal(policy.includes("script-src 'unsafe-inline'"), false);
        assert.equal(policy.includes("'unsafe-eval'"), false);
    });
});

test("query embed trust only enables dynamic evaluation on the selected host", () => {
    const origin = "https://example.com";
    const target = createRemoteKernelTarget(origin, ["--trust-remote-js-embeds"]);
    assert.equal(target.trustRemoteExtensions, false);
    assert.equal(createRemoteKernelTarget(origin, ["--trust-remote-js-embeds=false"]).trustRemoteJSEmbeds, false);
    const policy = createRemoteDocumentContentSecurityPolicy("", origin, target.extensionScriptNonce, target.trustRemoteJSEmbeds);
    assert.equal(policy, createRemoteDocumentContentSecurityPolicy("", origin)
        .replace("'wasm-unsafe-eval'", "'wasm-unsafe-eval' 'unsafe-eval'"));
});

test("remote iframe grants are independent, canonical HTTPS origins and never active script sources", () => {
    const kernel = "https://kernel.example";
    const option = "--allowed-iframe-origins=";
    const target = createRemoteKernelTarget(kernel, [option + "https://PLAYER.example:443/,https://player.example,https://cdn.example:8080"]);
    assert.deepEqual(target.allowedIframeOrigins, ["https://player.example", "https://cdn.example:8080"]);
    assert.equal(target.trustRemoteExtensions || target.trustRemoteJSEmbeds || target.trustRemoteAppLinks, false);
    const policy = createRemoteDocumentContentSecurityPolicy("", kernel, undefined, false, target.allowedIframeOrigins);
    assert.deepEqual(policy.split("; ").filter(entry => entry.includes("player.example")),
        ["frame-src https://player.example https://cdn.example:8080"]);
    assert.equal(allowsIframeURL("https://player.example/video?id=1", target.allowedIframeOrigins), true);
    for (const url of ["", "https://else.example", "https://player.example:8443", "https://sub.player.example",
        "http://player.example", "blob:https://player.example/1", "https://user@player.example"]) {
        assert.equal(allowsIframeURL(url, target.allowedIframeOrigins), false);
    }
    for (const value of [kernel, "http://player.example", "https://*.example", "https://player.example/path",
        "https://user@player.example", "https://x.example?y", "https://x.example#f", "", "https://x.example;"]) {
        assert.throws(() => createRemoteKernelTarget(kernel, [option + value]));
    }
    assert.throws(() => createRemoteKernelTarget(kernel, [option + "https://a.example", option + "https://b.example"]));
});

test("iframe responses keep the publisher policy and apply sandbox even to HTML error pages", async () => {
    const result = restrictIframeResponse(new Response("page", {status: 404, headers: {
        "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY",
    }}));
    assert.equal(result.status, 404);
    assert.equal(result.headers.get("X-Frame-Options"), "DENY");
    assert.match(result.headers.get("Content-Security-Policy"), /frame-ancestors 'none', sandbox allow-scripts allow-same-origin;/);
    assert.match(result.headers.get("Permissions-Policy"), /camera=\(\)/);
    assert.equal(await result.text(), "page");
});
