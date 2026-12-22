import {describe, it} from "node:test";
import * as assert from "node:assert/strict";
import {
    canOpenRemoteAppLink, detectRemoteKernel, getJSEmbedRestriction, hasRemoteArgument, isExternalURLAllowed, resolveHostCapabilities, resolveRemoteKernel,
    type TKernelConnection,
} from "./hostCapabilities";

describe("trusted remote extension capabilities", () => {
    const connection: TKernelConnection = {
        kernelMode: "remote", ownsKernel: false, kernelOrigin: "https://example.com",
        trustRemoteExtensions: true,
    };

    it("allows document transfers without granting local paths or full data migration", () => {
        const capabilities = resolveHostCapabilities(true, undefined, connection.kernelOrigin);
        assert.equal(capabilities.documentImportExport, true);
        assert.equal(capabilities.importExport, false);
        assert.equal(capabilities.localFileSystem, false);
        assert.equal(capabilities.ownsKernel, false);
    });

    it("only enables plugins and appearance for the matching host connection", () => {
        const restricted = resolveHostCapabilities(true, undefined, connection.kernelOrigin);
        assert.equal(restricted.plugins, false);
        assert.equal(restricted.customAppearance, false);
        assert.deepEqual(resolveHostCapabilities(true, connection, connection.kernelOrigin), {
            ...restricted, plugins: true, customAppearance: true,
        });
        for (const origin of ["https://other.example.com", "https://example.com:8443", "http://example.com"]) {
            assert.deepEqual(resolveHostCapabilities(true, connection, origin), restricted);
        }
        assert.deepEqual(resolveHostCapabilities(true, {...connection, trustRemoteExtensions: false},
            connection.kernelOrigin), restricted);
        assert.deepEqual(resolveHostCapabilities(true, {...connection, kernelMode: "local"},
            connection.kernelOrigin), restricted);
    });

    it("does not grant trust from query strings or renderer command line arguments", () => {
        const remote = detectRemoteKernel("?remote=1&trustRemoteExtensions=true", ["--trust-remote-extensions"]);
        assert.equal(resolveHostCapabilities(remote, undefined, connection.kernelOrigin).plugins, false);
    });

    it("keeps query script trust independent and honors safe mode", () => {
        const trusted = {...connection, trustRemoteExtensions: false, trustRemoteJSEmbeds: true};
        const embeds = resolveHostCapabilities(true, trusted, connection.kernelOrigin);
        assert.equal(embeds.plugins, false);
        assert.equal(getJSEmbedRestriction(false, embeds), undefined);
        assert.equal(getJSEmbedRestriction(true, embeds), "safeModeJSTip");
        for (const restricted of [resolveHostCapabilities(true, connection, connection.kernelOrigin),
            resolveHostCapabilities(true, trusted, connection.kernelOrigin + ":8443"),
            resolveHostCapabilities(true, undefined, connection.kernelOrigin)]) {
            assert.equal(getJSEmbedRestriction(false, restricted), "remoteJSEmbedsDisabled");
            assert.equal(getJSEmbedRestriction(true, restricted), "safeModeJSTip");
        }
    });

    it("only opens supported app links on user activation for the opted-in origin", () => {
        const trusted = {...connection, trustRemoteExtensions: false, trustRemoteAppLinks: true};
        const capabilities = resolveHostCapabilities(true, trusted, trusted.kernelOrigin);
        assert.equal(capabilities.plugins, false);
        assert.equal(capabilities.jsEmbeds, false);
        const click = {type: "click", isTrusted: true} as MouseEvent;
        const shortcut = {type: "keydown", isTrusted: true, repeat: false} as KeyboardEvent;
        const link = "zotero://open-pdf/library/items/ABCD2345?page=7";
        for (const url of [link, "Zotero://select/library/items/ABCD2345", "vscode://file/C:/notes/a.ts:12:3",
            "vscode-insiders://file/tmp/example.ts", "obsidian://open?vault=Notes"]) {
            assert.equal(canOpenRemoteAppLink(url, click, capabilities), true);
            assert.equal(canOpenRemoteAppLink(url, shortcut, capabilities), true);
            assert.equal(isExternalURLAllowed(url, true), false);
        }
        for (const event of [undefined, {...click, isTrusted: false}, {...click, type: "mouseover"},
            {...shortcut, isTrusted: false}, {...shortcut, repeat: true}]) {
            assert.equal(canOpenRemoteAppLink(link, event, capabilities), false);
        }
        for (const restricted of [resolveHostCapabilities(true, undefined, trusted.kernelOrigin),
            resolveHostCapabilities(true, {...connection, trustRemoteJSEmbeds: true}, trusted.kernelOrigin),
            resolveHostCapabilities(true, trusted, trusted.kernelOrigin + ":8443"),
            resolveHostCapabilities(false, undefined, trusted.kernelOrigin)]) {
            assert.equal(canOpenRemoteAppLink(link, click, restricted), false);
        }
        for (const url of ["file:///tmp/a", "javascript:alert(1)", "data:text/plain,hi", "siyuan://blocks/id",
            "unknown://open", "https://example.com", "vscode:", "vscode://", "zotero://select/\nitem"]) {
            assert.equal(canOpenRemoteAppLink(url, click, capabilities), false, url);
        }
    });

    it("preserves local capabilities", () => {
        const local = resolveHostCapabilities(false, undefined, "https://127.0.0.1:6806");
        assert.equal(local.remoteKernel, false);
        for (const [name, value] of Object.entries(local)) {
            if (name !== "remoteKernel") {
                assert.equal(value, true, name);
            }
        }
    });
});

describe("remote kernel detection", () => {
    it("detects the remote query", () => {
        assert.equal(detectRemoteKernel("?remote=1", []), true);
        assert.equal(detectRemoteKernel("?remote=0", []), false);
    });

    it("detects the remote command line argument", () => {
        assert.equal(hasRemoteArgument(["SiYuan", "--remote=https://example.com"]), true);
        assert.equal(hasRemoteArgument(["SiYuan", "--remote"]), true);
        assert.equal(hasRemoteArgument(["SiYuan", "--remote-proxy=https://example.com"]), false);
    });

    it("uses the command line as a fallback", () => {
        assert.equal(detectRemoteKernel("", ["--remote=https://example.com/path?a=b"]), true);
    });

    it("uses the host connection after initialization", () => {
        assert.equal(resolveRemoteKernel({
            kernelMode: "local",
            ownsKernel: true,
            kernelOrigin: "http://127.0.0.1:6806",
        }, "?remote=1", ["--remote=https://example.com"]), false);
        assert.equal(resolveRemoteKernel({
            kernelMode: "remote",
            ownsKernel: false,
            kernelOrigin: "https://example.com",
        }, "", []), true);
    });
});

describe("external URL capabilities", () => {
    it("allows only HTTP URLs for a remote kernel", () => {
        assert.equal(isExternalURLAllowed("https://example.com/auth", true), true);
        assert.equal(isExternalURLAllowed("http://127.0.0.1:3000/auth", true), true);
        assert.equal(isExternalURLAllowed("/assets/file.pdf", true), false);
        assert.equal(isExternalURLAllowed("assets/file.pdf", true), false);
        assert.equal(isExternalURLAllowed("\\\\server\\share\\note.txt", true), false);
        assert.equal(isExternalURLAllowed("javascript:alert(1)", true), false);
        assert.equal(isExternalURLAllowed("file:///tmp/note.txt", true), false);
        assert.equal(isExternalURLAllowed("data:text/html,<script>alert(1)</script>", true), false);
        assert.equal(isExternalURLAllowed("siyuan://blocks/20260903150000-abcdefg", true), false);
        assert.equal(isExternalURLAllowed("not a URL", true), false);
    });

    it("preserves local external URL handling", () => {
        assert.equal(isExternalURLAllowed("mailto:test@example.com", false), true);
        assert.equal(isExternalURLAllowed("file:///tmp/note.txt", false), true);
    });
});
