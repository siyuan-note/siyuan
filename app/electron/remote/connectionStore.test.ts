import {connectionArgs, remotePartition, readConnections, writeConnections, closeConnectionWindows} from "./connectionStore";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("connection restart waits for every detached window to finish closing", async () => {
    const {EventEmitter} = require("node:events");
    const windows = [new EventEmitter(), new EventEmitter()];
    let completed = false;
    windows.forEach(window => {
        window.isDestroyed = () => false;
        window.close = () => { window.requested = true; };
    });
    const closing = closeConnectionWindows(windows).then(() => { completed = true; });
    assert.ok(windows.every(window => window.requested));
    windows[0].emit("closed");
    await Promise.resolve();
    assert.equal(completed, false);
    windows[1].emit("closed");
    await closing;
    assert.equal(completed, true);
});

test("switching removes stale connection flags and keeps unrelated launch settings", () => {
    const args = ["main.js", "--workspace=D:/notes", "--port=6806", "--safe-mode=1", "--openAsHidden",
        "--remote=https://a.example", "--trust-remote-extensions", "--trust-remote-js-embeds", "--trust-remote-app-links",
        "--ignore-certificate-errors",
        "--disable-web-security", "--no-proxy-server", "--lang=en", "siyuan://blocks/test", "--foo=bar"];
    assert.deepEqual(connectionArgs(args, {mode: "remote", origin: "https://B.example:443/", lang: "ja"},
        "https://a.example"), ["main.js", "--foo=bar", "--remote=https://b.example", "--lang=ja"]);
    assert.equal(connectionArgs(args, {mode: "local"}, "").some(arg => arg.startsWith("--remote")), false);
    assert.equal(connectionArgs(args, {mode: "remote", origin: "https://a.example"}, "https://a.example")
        .includes("--trust-remote-extensions"), true);
    assert.equal(connectionArgs(args, {mode: "remote", origin: "https://a.example", trustRemoteExtensions: false}, "https://a.example")
        .includes("--trust-remote-extensions"), false);
    assert.equal(connectionArgs(args, {mode: "remote", origin: "https://b.example", trustRemoteExtensions: true}, "https://a.example")
        .includes("--trust-remote-extensions"), true);
    assert.equal(connectionArgs(args, {mode: "remote", origin: "https://a.example", trustRemoteJSEmbeds: false},
        "https://a.example").includes("--trust-remote-js-embeds"), false);
    assert.equal(connectionArgs([], {mode: "remote", origin: "https://b.example", trustRemoteJSEmbeds: true},
        "https://a.example").includes("--trust-remote-js-embeds"), true);
    assert.equal(connectionArgs(args, {mode: "remote", origin: "https://a.example", trustRemoteAppLinks: false},
        "https://a.example").includes("--trust-remote-app-links"), false);
    assert.equal(connectionArgs([], {mode: "remote", origin: "https://b.example", trustRemoteAppLinks: true},
        "https://a.example").includes("--trust-remote-app-links"), true);
    assert.throws(() => connectionArgs(args, {mode: "remote", origin: "http://example.com"}, ""));
    assert.throws(() => connectionArgs(args, {mode: "local", path: "relative"}, ""));
    const localPath = path.join(os.tmpdir(), "notes with spaces");
    assert.ok(connectionArgs(args, {mode: "local", path: localPath}, "").includes("--workspace=" + localPath));
});

test("remote sessions isolate normalized origins including ports", () => {
    assert.equal(remotePartition("https://EXAMPLE.com:443/"), remotePartition("https://example.com"));
    assert.notEqual(remotePartition("https://example.com:8443"), remotePartition("https://example.com"));
    assert.notEqual(remotePartition("https://b.example.com"), remotePartition("https://example.com"));
    assert.match(remotePartition("https://example.com"), /^persist:siyuan-remote-[a-f0-9]{64}$/);
});

test("connection history preserves corrupt or unsupported files and writes atomically", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-connections-test-"));
    const file = path.join(directory, "connections.json");
    try {
        assert.deepEqual(readConnections(file), {version: 1, origins: [], migrated: [], trustedOrigins: [], trustedJSEmbedOrigins: [], trustedAppLinkOrigins: []});
        writeConnections(file, {version: 1, origins: ["https://EXAMPLE.com:443/", "https://example.com"], migrated: [],
            trustedOrigins: [], trustedJSEmbedOrigins: [], trustedAppLinkOrigins: []});
        assert.deepEqual(readConnections(file).origins, ["https://example.com"]);
        assert.deepEqual(readConnections(file).trustedOrigins, []);
        writeConnections(file, {...readConnections(file), trustedOrigins: ["https://EXAMPLE.com:443/", "https://example.com:8443"]});
        assert.deepEqual(readConnections(file).trustedOrigins, ["https://example.com"]);
        fs.writeFileSync(file, JSON.stringify({version: 1, origins: ["https://example.com"], trustedOrigins: ["https://example.com"]}));
        assert.deepEqual(readConnections(file).trustedJSEmbedOrigins, []);
        assert.deepEqual(readConnections(file).trustedAppLinkOrigins, []);
        const origin = "https://example.com";
        const sites = ["https://player.example"];
        const history = readConnections(file);
        assert.deepEqual(history.trustedIframeOrigins, {});
        writeConnections(file, {...history, trustedIframeOrigins: {[origin]: sites, [origin + ":8080"]: sites}});
        assert.deepEqual(readConnections(file).trustedIframeOrigins, {[origin]: sites});
        writeConnections(file, {...readConnections(file), origins: []});
        assert.deepEqual(readConnections(file).trustedIframeOrigins, {});
        assert.deepEqual(fs.readdirSync(directory), ["connections.json"]);
        for (const contents of ["corrupt", '{"version":2,"origins":[]}',
            '{"version":1,"origins":["http://example.com"]}',
            '{"version":1,"origins":[],"trustedAppLinkOrigins":true}',
            '{"version":1,"origins":[],"trustedOrigins":true}',
            '{"version":1,"origins":[],"trustedIframeOrigins":[]}',
            '{"version":1,"origins":["https://a.example"],"trustedIframeOrigins":{"https://a.example":["http://video.example"]}}',
            '{"version":1,"origins":[],"trustedOrigins":["http://example.com"]}']) {
            fs.writeFileSync(file, contents);
            assert.throws(() => readConnections(file));
            assert.equal(fs.readFileSync(file, "utf8"), contents);
        }
    } finally {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
        fs.rmSync(directory, {recursive: true, force: true});
    }
});

test("iframe grants follow exactly one remote address and clear on switches and explicit revocation", () => {
    const origin = "https://notes.example";
    const sites = ["https://player.example", "https://video.example:8443"];
    const flag = "--allowed-iframe-origins=" + sites.join(",");
    const args = ["--remote=" + origin, flag];
    assert.deepEqual(connectionArgs(args, {mode: "remote", origin}, origin), args);
    assert.deepEqual(connectionArgs(args, {mode: "remote", origin, allowedIframeOrigins: []}, origin), [args[0]]);
    assert.deepEqual(connectionArgs(args, {mode: "local"}, origin), []);
    assert.deepEqual(connectionArgs(args, {mode: "remote", origin: origin + ":8443"}, origin), [args[0] + ":8443"]);
    assert.deepEqual(connectionArgs([], {mode: "remote", origin, allowedIframeOrigins: sites}, ""), args);
});
