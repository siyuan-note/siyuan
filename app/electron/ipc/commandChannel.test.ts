import * as assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import type {BrowserWindow, IpcMain, MessageBoxOptions} from "electron";
import {mockElectron, resetElectronStub} from "../fixtures/electronStub";
import {Channel} from "../shared/channels";
import {configureRuntime, paths} from "../shared/runtime";
import type {Workspace} from "../shared/types";
import {addWorkspace, forgetKernelTarget, removeWorkspace, setWindowKernelTarget} from "../window/windowRegistry";

test("desktop opening confirms by default and only exempts recognized local documents in the optional mode", async t => {
    t.after(resetElectronStub);
    const previousPaths = {...paths};
    configureRuntime({...paths, appDir: process.cwd()});
    t.after(() => configureRuntime(previousPaths));
    const ipcMain = new EventEmitter();
    const mainFrame = {};
    const sender = {id: 1, mainFrame};
    const window = {webContents: sender, isDestroyed: () => false};
    const action = new EventEmitter();
    const prompts: MessageBoxOptions[] = [];
    const opened: string[] = [];
    const revealed: string[] = [];
    let answer = 0;
    mockElectron(t as Parameters<typeof mockElectron>[0], {
        ipcMain: ipcMain as unknown as IpcMain,
        BrowserWindow: {getAllWindows: () => [window]} as unknown as typeof BrowserWindow,
        dialog: {showMessageBox: async (_window: unknown, options: MessageBoxOptions) => {
            prompts.push(options);
            action.emit("decision", "prompt");
            return {response: answer};
        }},
        shell: {
            openPath: async (filePath: string) => {
                opened.push(filePath);
                action.emit("decision", "open");
                return "";
            },
            showItemInFolder: (filePath: string) => revealed.push(filePath),
        },
    });
    const {registerCommandIpc} = require("./commandChannel") as typeof import("./commandChannel");
    registerCommandIpc();
    const link = path.resolve("attachment.txt");
    const send = (cmd: string, filePath: string, senderFrame: unknown = mainFrame) => {
        ipcMain.emit(Channel.SIYUAN_CMD, {sender, senderFrame}, {cmd, filePath});
    };
    send("openPath", link, {});
    send("openPath", "//example.invalid/share/attachment.txt");
    send("showItemInFolder", "//example.invalid/share/attachment.txt");
    assert.equal(prompts.length, 0);
    assert.deepEqual(revealed, []);

    send("openPath", link);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prompts[0]?.detail, link);
    assert.equal(prompts[0]?.defaultId, prompts[0]?.cancelId);
    assert.deepEqual(opened, []);

    answer = 1;
    send("openPath", link);
    assert.deepEqual(opened, []);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, [link]);
    send("showItemInFolder", link);
    assert.deepEqual(revealed, [link]);

    const temp = await mkdtemp(path.join(tmpdir(), "siyuan-local-open-"));
    t.after(() => rm(temp, {recursive: true, force: true}));
    const workspace: Workspace = {
        browserWindow: window as unknown as BrowserWindow,
        webContentsId: sender.id,
        port: 6806,
        ownsKernel: true,
        kernelTarget: {mode: "local", ownsKernel: true, port: "6806", origin: "http://127.0.0.1:6806"},
        workspaceDir: temp,
    };
    addWorkspace(workspace);
    setWindowKernelTarget(sender.id, workspace.kernelTarget);
    t.after(() => {
        forgetKernelTarget(sender.id);
        removeWorkspace(workspace);
    });
    await mkdir(path.join(temp, "conf"));
    const saveMode = async (mode?: string) => writeFile(path.join(temp, "conf", "conf.json"),
        JSON.stringify({editor: {localFileOpenConfirmation: mode}}));
    const text = path.join(temp, "attachment.txt");
    const image = path.join(temp, "attachment.png");
    const badImage = path.join(temp, "unknown.png");
    const unknown = path.join(temp, "attachment.unknown");
    await Promise.all([
        writeFile(text, "Plain text"),
        writeFile(image, Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010802000000", "hex")),
        writeFile(badImage, "The contents are not PNG"),
        writeFile(unknown, "Unknown format"),
    ]);
    answer = 0;
    const check = async (filePath: string, expected: "prompt" | "open") => {
        const pending = once(action, "decision", {signal: AbortSignal.timeout(3000)});
        send("openPath", filePath);
        assert.deepEqual(await pending, [expected]);
    };
    await saveMode();
    await check(text, "prompt");
    await saveMode("all");
    await check(text, "prompt");
    await saveMode("risky-or-unknown");
    await check(text, "open");
    await check(image, "open");
    await check(badImage, "prompt");
    await check(unknown, "prompt");
    await check(path.join(temp, "program.exe"), "prompt");
    await saveMode("all");
    await check(text, "prompt");
});
