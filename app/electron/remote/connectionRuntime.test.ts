import * as assert from "node:assert/strict";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import type {App, BrowserWindow, IpcMain, MessageBoxOptions} from "electron";
import {mockElectron, resetElectronStub} from "../fixtures/electronStub";
import {SETTINGS_PAGE} from "../shared/pagePaths";
import {configureRuntime, paths, resetRuntimeState, state} from "../shared/runtime";
import type {KernelTarget} from "../shared/types";

test("safe mode requires confirmation for the active local workspace and overrides previous startup requests", async t => {
    const confDir = await mkdtemp(path.join(tmpdir(), "siyuan-restart-"));
    const previous = {...paths};
    configureRuntime({...paths, confDir, appDir: process.cwd()});
    t.after(async () => {
        resetRuntimeState();
        resetElectronStub();
        configureRuntime(previous);
        await rm(confDir, {recursive: true, force: true});
    });
    const target: KernelTarget = {mode: "local", ownsKernel: true, origin: "https://127.0.0.1:6806", port: "6806"};
    const sender = {id: 2, mainFrame: {}, getURL: () => target.origin + SETTINGS_PAGE};
    const window = {webContents: sender, isDestroyed: () => false} as unknown as BrowserWindow;
    const directory = path.join(confDir, "active workspace");
    state.workspaces.push({browserWindow: window, webContentsId: 1, port: target.port, kernelTarget: target,
        workspaceDir: directory, ownsKernel: true});
    const prompts: MessageBoxOptions[] = [];
    let response = 0;
    let quits = 0;
    mockElectron(t as Parameters<typeof mockElectron>[0], {
        app: {isPackaged: false, quit: () => quits++} as unknown as App,
        ipcMain: {handle() {}} as unknown as IpcMain,
        dialog: {showMessageBox: async (_parent: BrowserWindow, options: MessageBoxOptions) => {
            prompts.push(options);
            return {response};
        }},
    });
    const {createConnectionRuntime} = require("./connectionRuntime") as typeof import("./connectionRuntime");
    const runtime = createConnectionRuntime({
        launchArguments: ["main.js", "--lang", "en", "--workspace=old", "--safe-mode=false", "--openAsHidden",
            "--markdown", "document.md", "--markdown=another.md", "--", "--readme.md"],
        getWindowPathname: () => SETTINGS_PAGE,
        getWindowKernelTarget: () => target,
    });
    const restart = () => runtime.restartInSafeMode(window, "en");
    target.ownsKernel = false;
    await restart();
    target.ownsKernel = true;
    target.mode = "remote";
    await restart();
    assert.equal(prompts.length, 0);

    target.mode = "local";
    await restart();
    assert.equal(prompts[0].defaultId, 0);
    assert.equal(prompts[0].cancelId, 0);
    assert.ok(prompts[0].detail?.endsWith(directory));
    assert.equal(state.exit.pendingConnectionArgs, undefined);
    assert.equal(quits, 0);

    response = 1;
    const stale = restart();
    sender.mainFrame = {};
    await stale;
    assert.equal(state.exit.pendingConnectionArgs, undefined);
    assert.equal(quits, 0);

    state.markdown.lifecycle = {finish: async () => false} as NonNullable<typeof state.markdown.lifecycle>;
    await restart();
    assert.equal(state.exit.pendingConnectionArgs, undefined);
    assert.equal(quits, 0);
    state.markdown.lifecycle = undefined;

    await Promise.all([restart(), restart()]);
    await restart();
    assert.equal(prompts.length, 4);
    assert.equal(quits, 1);
    assert.deepEqual(state.exit.pendingConnectionArgs, ["main.js", "--lang", "en", "--workspace=" + directory, "--safe-mode=true"]);
});
