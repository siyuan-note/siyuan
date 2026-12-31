import {createRemoteKernelTarget, getKernelConnection, getInsecureCertificateSwitchName, getRemoteKernelRedirectDecision, getRemoteKernelRequestPolicy, getRemoteKernelWebRequestDestination, getRemoteKernelVersionStatus, getUnsafeRemoteChromiumSwitchName, insecureCertificateSwitchNames, isAllowedRemoteExternalURL, normalizeRemoteKernelOrigin, remoteKernelActiveStorageTypes, shouldBlockRemoteFrameNavigation, shouldForwardRemoteDeepLink, shouldTrustLocalKernelCertificate, unsafeRemoteChromiumSwitchNames} from "./remoteKernel";
const assert = require("node:assert/strict");
const test = require("node:test");

test("normalizeRemoteKernelOrigin accepts HTTPS origins", () => {
    assert.equal(normalizeRemoteKernelOrigin("https://example.com"), "https://example.com");
    assert.equal(normalizeRemoteKernelOrigin("https://example.com:443/"), "https://example.com");
    assert.equal(normalizeRemoteKernelOrigin("https://example.com:8443/"), "https://example.com:8443");
});

test("normalizeRemoteKernelOrigin rejects insecure or non-origin URLs", () => {
    [
        "",
        "http://example.com",
        "https://user:password@example.com",
        "https://example.com/path",
        "https://example.com/?query=value",
        "https://example.com?",
        "https://example.com/#fragment",
        "https://example.com#",
    ].forEach((value) => assert.throws(() => normalizeRemoteKernelOrigin(value)));
});

test("remote extension trust requires the exact startup flag and a valid remote origin", () => {
    for (const args of [[], ["--trust-remote-extensions=false"], ["--trust-remote-extensions=true"],
        ["--trust-remote-extensions-extra"]]) {
        const target = createRemoteKernelTarget("https://example.com", args);
        assert.equal(target.trustRemoteExtensions, false);
        assert.equal(target.extensionScriptNonce, undefined);
    }
    const args = ["--trust-remote-extensions"];
    const target = createRemoteKernelTarget("https://example.com:443/", args);
    assert.equal(target.origin, "https://example.com");
    assert.equal(target.trustRemoteExtensions, true);
    assert.equal(Buffer.from(target.extensionScriptNonce, "base64").length, 32);
    assert.notEqual(createRemoteKernelTarget(target.origin, args).extensionScriptNonce, target.extensionScriptNonce);
    assert.throws(() => createRemoteKernelTarget("http://example.com", args));
    assert.throws(() => createRemoteKernelTarget(undefined, args));
    assert.deepEqual(getKernelConnection(target), {
        kernelMode: "remote", ownsKernel: false, kernelOrigin: target.origin,
        trustRemoteExtensions: true, trustRemoteJSEmbeds: false, trustRemoteAppLinks: false, extensionScriptNonce: target.extensionScriptNonce,
    });
    assert.equal(getKernelConnection({...target, mode: "local"}).trustRemoteExtensions, false);
    assert.equal(getKernelConnection({...target, mode: "local"}).extensionScriptNonce, undefined);
    const embeds = createRemoteKernelTarget("https://example.com", ["--trust-remote-js-embeds"]);
    assert.equal(getKernelConnection(embeds).trustRemoteJSEmbeds, true);
    assert.equal(getKernelConnection({...embeds, mode: "local"}).trustRemoteJSEmbeds, false);
    const links = createRemoteKernelTarget("https://example.com", ["--trust-remote-app-links"]);
    assert.equal(getKernelConnection(links).trustRemoteAppLinks, true);
    assert.equal(getKernelConnection(links).trustRemoteExtensions, false);
    assert.equal(getKernelConnection(links).trustRemoteJSEmbeds, false);
    assert.equal(getKernelConnection({...links, mode: "local"}).trustRemoteAppLinks, false);
    assert.equal(createRemoteKernelTarget(links.origin, ["--trust-remote-app-links=false"]).trustRemoteAppLinks, false);
    assert.equal(getKernelConnection(undefined), undefined);
});

test("trusted extensions load from the selected origin without replacing the packaged frontend", () => {
    const request = {
        method: "GET", destination: "script", localResourceAvailable: false, trustRemoteExtensions: true,
    };
    for (const pathname of ["/plugins/example/index.js", "/appearance/themes/custom/theme.js",
        "/appearance/icons/custom/icon.js"]) {
        for (const destination of ["script", "style", "worker", ""]) {
            assert.equal(getRemoteKernelRequestPolicy({...request, pathname, destination}), "remote");
            assert.equal(getRemoteKernelRequestPolicy({...request, pathname, destination,
                localResourceAvailable: true}), "remote");
        }
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname, trustRemoteExtensions: false}),
            "deny-active-content");
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname, isTargetOrigin: false}), "deny-active-content");
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname, method: "POST"}), "deny-active-content");
        for (const destination of ["document", "frame", "iframe", "object", "serviceworker", "sharedworker"]) {
            assert.equal(getRemoteKernelRequestPolicy({...request, pathname, destination}), "deny-active-content");
        }
    }
    for (const pathname of ["/stage/build/app/index.js", "/appearance/icons/litheness/icon.js",
        "/appearance/themes/daylight/theme.css", "/appearance/themes/midnight/theme.css",
        "/appearance/langs/en.json", "/appearance/fonts/emoji.woff2"]) {
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname, localResourceAvailable: true}), "local");
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname}), "deny-active-content");
    }
    assert.equal(getRemoteKernelRequestPolicy({...request, pathname: "/custom-fonts/font-id", destination: "font"}),
        "remote");
    assert.equal(getRemoteKernelRequestPolicy({...request, pathname: "/plugins/example/icon.png", destination: "image"}),
        "remote");
    assert.equal(getRemoteKernelRequestPolicy({...request, pathname: "/api/petal/loadPetals", destination: "",
        method: "POST"}), "remote");
    for (const pathname of ["/assets/code.js", "/widgets/example/index.html", "/api/file/getFile",
        "/appearance/themes/%64aylight/theme.js", "/appearance/icons/%256citheness/icon.js",
        "/plugins/%252e%252e/stage/build/app/index.js", "/appearance/themes/custom/../../langs/en.json"]) {
        assert.equal(getRemoteKernelRequestPolicy({...request, pathname}), "deny-active-content");
    }
    assert.equal(getRemoteKernelRequestPolicy({...request, pathname: "/api/system/exit", destination: "",
        method: "POST"}), "deny-api");
});

// 重定向决策是判别联合：断言 action 之后需显式收窄，后续字段访问才有类型。
type FollowDecision = {action: "follow"; method: string; url: URL};

const expectFollow = (decision: {action: string}): FollowDecision => {
    assert.equal(decision.action, "follow");
    return decision as FollowDecision;
};

test("trusted extension redirects retain origin and resource restrictions", () => {
    const origin = "https://example.com";
    for (const [location, expected] of [["/plugins/example/chunk.js", "remote"],
        ["/assets/code.js", "deny-active-content"], ["/api/system/exit", "deny-api"],
        ["/widgets/example/index.html", "deny-active-content"]]) {
        const redirect = expectFollow(getRemoteKernelRedirectDecision({status: 302, location, origin, method: "GET"}));
        assert.equal(getRemoteKernelRequestPolicy({method: redirect.method, pathname: redirect.url.pathname,
            destination: "script", localResourceAvailable: false, trustRemoteExtensions: true}), expected);
    }
    assert.equal(getRemoteKernelRedirectDecision({status: 302, location: "https://other.example.com/plugins/code.js",
        origin, method: "GET"}).action, "deny");
});

test("remote kernel request policy rejects lifecycle and workspace APIs", () => {
    [
        "/api/system/exit",
        "/api/system/uiproc",
        "/api/system/setWorkspaceDir",
        "/api/system/createWorkspaceDir",
        "/api/system/removeWorkspaceDir",
        "/api/system/removeWorkspaceDirPhysically",
        "/api/system/checkUpdate",
        "/api/system/setDownloadInstallPkg",
        "/api/system/setNetworkServe",
        "/api/system/setNetworkServeTLS",
        "/api/system/setUpdateChannel",
    ].forEach((pathname) => assert.equal(getRemoteKernelRequestPolicy({
        method: "POST",
        pathname,
        destination: "",
        localResourceAvailable: false,
    }), "deny-api"));
    assert.equal(getRemoteKernelRequestPolicy({
        method: "POST",
        pathname: "/api/system/%65xit/",
        destination: "",
        localResourceAvailable: false,
    }), "deny-api");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "POST",
        pathname: "/api/system/%2565xit",
        destination: "",
        localResourceAvailable: false,
    }), "deny-api");
});

test("web request resource types map to enforceable active-content destinations", () => {
    assert.equal(getRemoteKernelWebRequestDestination("mainFrame"), "document");
    assert.equal(getRemoteKernelWebRequestDestination("subFrame"), "frame");
    assert.equal(getRemoteKernelWebRequestDestination("stylesheet"), "style");
    assert.equal(getRemoteKernelWebRequestDestination("script"), "script");
    assert.equal(getRemoteKernelWebRequestDestination("worker"), "worker");
    assert.equal(getRemoteKernelWebRequestDestination("xhr"), "");
    assert.equal(getRemoteKernelWebRequestDestination("image"), "");
});

test("remote kernel request policy rejects remotely supplied active content", () => {
    ["document", "frame", "iframe", "object", "embed", "script", "style", "worker", "sharedworker",
        "serviceworker", "audioworklet", "paintworklet", "xslt"].forEach((destination) => {
        assert.equal(getRemoteKernelRequestPolicy({
            method: "GET",
            pathname: "/untrusted/content",
            destination,
            localResourceAvailable: false,
        }), "deny-active-content");
    });
    assert.equal(getRemoteKernelRequestPolicy({
        method: "POST",
        pathname: "/stage/build/app/",
        destination: "document",
        localResourceAvailable: true,
    }), "deny-active-content");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/stage/build/%61pp/",
        destination: "document",
        localResourceAvailable: true,
    }), "deny-active-content");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/",
        destination: "document",
        localResourceAvailable: false,
    }), "deny-active-content");
});

test("remote kernel request policy serves trusted UI locally and forwards data", () => {
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/stage/build/app/",
        destination: "document",
        localResourceAvailable: true,
    }), "local");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/stage/build/app/index.js",
        destination: "script",
        localResourceAvailable: true,
    }), "local");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/appearance/themes/daylight/theme.css",
        destination: "style",
        localResourceAvailable: true,
    }), "local");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/stage/build/app/layout-worker.js",
        destination: "worker",
        localResourceAvailable: true,
    }), "local");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "POST",
        pathname: "/api/block/getBlockInfo",
        destination: "",
        localResourceAvailable: false,
    }), "remote");
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/assets/image.png",
        destination: "image",
        localResourceAvailable: false,
    }), "remote");
});

test("remote protocol only accepts active content from packaged target resources", () => {
    ["document", "frame", "iframe", "object", "embed", "script", "style", "worker", "sharedworker",
        "serviceworker", "audioworklet", "paintworklet", "xslt"].forEach((destination) => {
        assert.equal(getRemoteKernelRequestPolicy({
            method: "GET",
            pathname: "/external/content",
            destination,
            localResourceAvailable: false,
            isTargetOrigin: false,
        }), "deny-active-content");
    });
    ["image", "media", "font", ""].forEach((destination) => {
        assert.equal(getRemoteKernelRequestPolicy({
            method: "GET",
            pathname: "/external/content",
            destination,
            localResourceAvailable: false,
            isTargetOrigin: false,
        }), "remote");
    });
    assert.equal(getRemoteKernelRequestPolicy({
        method: "GET",
        pathname: "/stage/build/app/local-worker.js",
        destination: "worker",
        localResourceAvailable: true,
        isTargetOrigin: true,
    }), "local");
    ["sharedworker", "serviceworker", "audioworklet", "paintworklet"].forEach((destination) => {
        assert.equal(getRemoteKernelRequestPolicy({
            method: "GET",
            pathname: "/stage/build/app/local-worker.js",
            destination,
            localResourceAvailable: true,
            isTargetOrigin: true,
        }), "deny-active-content");
    });
});

test("certificate trust exception only applies to an owned loopback kernel", () => {
    assert.equal(shouldTrustLocalKernelCertificate("local", "127.0.0.1"), true);
    assert.equal(shouldTrustLocalKernelCertificate("local", "localhost"), true);
    assert.equal(shouldTrustLocalKernelCertificate("remote", "127.0.0.1"), false);
    assert.equal(shouldTrustLocalKernelCertificate("remote", "localhost"), false);
    assert.equal(shouldTrustLocalKernelCertificate("local", "example.com"), false);
});

test("remote mode clears only active web storage that could replace the packaged frontend", () => {
    assert.deepEqual(remoteKernelActiveStorageTypes, ["serviceworkers", "cachestorage"]);
    // 候选项故意包含未被清掉的其他存储类型，因此逐个按 string 比对。
    (["cookies", "filesystem", "indexdb", "localstorage"] as string[]).forEach((storageType) => {
        assert.equal((remoteKernelActiveStorageTypes as string[]).includes(storageType), false);
    });
});

test("remote mode recognizes Chromium switches that weaken certificate verification", () => {
    [
        "--ignore-certificate-errors",
        "--ignore-certificate-errors-spki-list=sha256/test",
        "--allow-insecure-localhost",
        "--ignore-ssl-errors",
        "--ignore-ssl-errors-with-hosts=example.com",
    ].forEach((arg) => assert.ok(getInsecureCertificateSwitchName(arg)));
    assert.equal(getInsecureCertificateSwitchName("--disable-gpu"), undefined);
    assert.equal(getInsecureCertificateSwitchName("ignore-certificate-errors"), undefined);
    assert.ok(insecureCertificateSwitchNames.includes("ignore-certificate-errors"));
    assert.ok(insecureCertificateSwitchNames.includes("allow-insecure-localhost"));
});

test("remote mode recognizes Chromium switches that weaken renderer security", () => {
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-web-security"), "disable-web-security");
    assert.equal(getUnsafeRemoteChromiumSwitchName("--allow-running-insecure-content"),
        "allow-running-insecure-content");
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-site-isolation-trials"),
        "disable-site-isolation-trials");
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-site-isolation-for-policy"),
        "disable-site-isolation-for-policy");
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-features=CalculateNativeWinOcclusion,IsolateOrigins"),
        "disable-features");
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-features=AutoupgradeMixedContent"), undefined);
    assert.ok(unsafeRemoteChromiumSwitchNames.includes("ignore-certificate-errors"));
    assert.ok(unsafeRemoteChromiumSwitchNames.includes("disable-web-security"));
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-gpu"), undefined);
});

test("remote mode recognizes isolation features with field trial suffixes", () => {
    for (const feature of ["IsolateOrigins", "site-per-process", "SitePerProcess"]) {
        assert.equal(getUnsafeRemoteChromiumSwitchName(
            `--disable-features=CacheCertVerification, ${feature}<ExampleTrial`), "disable-features");
    }
    assert.equal(getUnsafeRemoteChromiumSwitchName("--disable-features=CacheCertVerification<ExampleTrial"), undefined);
});

test("remote mode only opens web URLs through the operating system", () => {
    assert.equal(isAllowedRemoteExternalURL("https://example.com/path"), true);
    assert.equal(isAllowedRemoteExternalURL("http://example.com/path"), true);
    assert.equal(isAllowedRemoteExternalURL("zotero://select/library/items/ABCD2345"), false);
    assert.equal(isAllowedRemoteExternalURL("file:///tmp/document"), false);
    assert.equal(isAllowedRemoteExternalURL("javascript:alert(1)"), false);
    assert.equal(isAllowedRemoteExternalURL("siyuan://blocks/20200101000000-abcdefg"), false);
    assert.equal(isAllowedRemoteExternalURL("not a URL"), false);
});

test("remote mode blocks nested frames by default and checks subsequent navigations against the same grant", () => {
    const origins = ["https://video.example"];
    const url = "https://video.example/player";
    assert.equal(shouldBlockRemoteFrameNavigation({isMainFrame: false, url, origins}), false);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "subFrame", url, origins}), false);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "object", url, origins}), true);
    assert.equal(shouldBlockRemoteFrameNavigation({isMainFrame: false, url: "https://other.example", origins}), true);
    assert.equal(shouldBlockRemoteFrameNavigation({isMainFrame: true}), false);
    assert.equal(shouldBlockRemoteFrameNavigation({isMainFrame: false}), true);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "subFrame"}), true);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "object"}), true);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "image"}), false);
    assert.equal(shouldBlockRemoteFrameNavigation({resourceType: "xhr"}), false);
});

test("remote redirects stay on the configured origin and retain method semantics", () => {
    const exitRedirect = expectFollow(getRemoteKernelRedirectDecision({
        status: 307,
        location: "/api/system/exit",
        origin: "https://example.com",
        method: "POST",
    }));
    assert.equal(exitRedirect.method, "POST");
    assert.equal(getRemoteKernelRequestPolicy({
        method: exitRedirect.method,
        pathname: exitRedirect.url.pathname,
        destination: "",
        localResourceAvailable: false,
    }), "deny-api");
    assert.deepEqual(getRemoteKernelRedirectDecision({
        status: 302,
        location: "https://other.example/path",
        origin: "https://example.com",
        method: "GET",
    }), {action: "deny"});
    ["file:///tmp/payload", "data:text/html,payload", "javascript:alert(1)"].forEach((location) => {
        assert.deepEqual(getRemoteKernelRedirectDecision({
            status: 302,
            location,
            origin: "https://example.com",
            method: "GET",
        }), {action: "deny"});
    });
    assert.equal(expectFollow(getRemoteKernelRedirectDecision({
        status: 303,
        location: "/result",
        origin: "https://example.com",
        method: "POST",
    })).method, "GET");
    assert.deepEqual(getRemoteKernelRedirectDecision({
        status: 304,
        origin: "https://example.com",
        method: "GET",
    }), {action: "none"});
});

test("remote kernel version status requires an exact valid version", () => {
    assert.equal(getRemoteKernelVersionStatus({code: 0, data: "3.8.2"}, "3.8.2"), "compatible");
    assert.equal(getRemoteKernelVersionStatus({code: 0, data: "3.8.3"}, "3.8.2"), "mismatch");
    assert.equal(getRemoteKernelVersionStatus({code: -1, data: "3.8.2"}, "3.8.2"), "invalid");
    assert.equal(getRemoteKernelVersionStatus({code: 0, data: 382}, "3.8.2"), "invalid");
});

test("remote deep links only reach the matching active remote target", () => {
    const currentOrigin = "https://example.com";
    assert.equal(shouldForwardRemoteDeepLink({
        currentOrigin,
        remoteArgumentPresent: false,
        localTargetRequested: false,
    }), true);
    assert.equal(shouldForwardRemoteDeepLink({
        currentOrigin,
        requestedOrigin: currentOrigin,
        remoteArgumentPresent: true,
        localTargetRequested: false,
    }), true);
    assert.equal(shouldForwardRemoteDeepLink({
        currentOrigin,
        requestedOrigin: "https://other.example",
        remoteArgumentPresent: true,
        localTargetRequested: false,
    }), false);
    assert.equal(shouldForwardRemoteDeepLink({
        currentOrigin,
        requestedOrigin: currentOrigin,
        remoteArgumentPresent: true,
        localTargetRequested: true,
    }), false);
    assert.equal(shouldForwardRemoteDeepLink({
        requestedOrigin: currentOrigin,
        remoteArgumentPresent: true,
        localTargetRequested: false,
    }), false);
});
