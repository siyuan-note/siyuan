import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import path from "node:path";
import {test} from "node:test";
import {verifyInstalledExecutables, waitForStartup} from "./smoke-release-desktop.mjs";

test("only Windows packages require a nonempty elevation helper beside the kernel", async t => {
    const root = await mkdtemp(path.join(tmpdir(), "siyuan-smoke-"));
    t.after(() => rm(root, {recursive: true, force: true}));
    const executable = path.join(root, "SiYuan.exe");
    const kernel = path.join(root, "resources", "kernel");
    const helper = path.join(kernel, "elevator.exe");
    await mkdir(kernel, {recursive: true});
    await writeFile(executable, "app");
    await verifyInstalledExecutables("linux", executable);
    await verifyInstalledExecutables("macos", executable);
    await assert.rejects(verifyInstalledExecutables("windows", executable), {code: "ENOENT", path: helper});
    await writeFile(helper, "");
    await assert.rejects(verifyInstalledExecutables("windows", executable), /elevator\.exe/);
    await writeFile(helper, "helper");
    await verifyInstalledExecutables("windows", executable);
});

async function setup(t) {
    const server = createServer((request, response) => {
        assert.equal(request.url, "/json/list");
        response.end(JSON.stringify([
            {type: "page", url: "file:///boot.html", webSocketDebuggerUrl: `ws://${request.headers.host}/devtools/page/boot`},
            {type: "page", url: "https://127.0.0.1:6806/stage/build/app/", webSocketDebuggerUrl: "ws://192.0.2.1:80/devtools/page/other"},
            {type: "page", url: "https://127.0.0.1:6806/stage/build/app/", webSocketDebuggerUrl: `ws://${request.headers.host}/devtools/page/main`},
        ]));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return {port: server.address().port, failure: () => undefined, interval: 0, timeout: 1000};
}

test("a release is ready only when its local app main page is visible", async t => {
    const options = await setup(t);
    const observations = [
        {state: "ready", visible: false},
        {state: "loading", visible: true},
        {state: "ready", visible: true},
    ];
    await waitForStartup({...options, inspect: async url => {
        assert.equal(url, `ws://127.0.0.1:${options.port}/devtools/page/main`);
        return observations.shift();
    }});
    assert.equal(observations.length, 0);
});

test("startup diagnostics reject a package and preserve the failure detail", async t => {
    const options = await setup(t);
    await assert.rejects(waitForStartup({...options,
        inspect: async () => ({state: "failed", detail: "Could not load Lute"}),
    }), /Could not load Lute/);
});

test("a still running but unready process cannot pass the startup check", async t => {
    const options = await setup(t);
    await assert.rejects(waitForStartup({...options, timeout: 30, inspect: async () => ({state: "loading"})}), /did not reach/);
});

test("a failed process stops startup verification immediately", async () => {
    await assert.rejects(waitForStartup({failure: () => new Error("Application exited")}), /Application exited/);
});
