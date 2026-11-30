import * as assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import * as path from "node:path";
import {test} from "node:test";
import type {BrowserWindow, IpcMain, MessageBoxOptions} from "electron";
import {mockElectron, resetElectronStub} from "../fixtures/electronStub";
import {Channel} from "../shared/channels";
import {configureRuntime, paths} from "../shared/runtime";

test("opening a desktop path requires confirmation in the sender's main frame", async t => {
    t.after(resetElectronStub);
    const previousPaths = {...paths};
    configureRuntime({...paths, appDir: process.cwd()});
    t.after(() => configureRuntime(previousPaths));
    const ipcMain = new EventEmitter();
    const mainFrame = {};
    const sender = {id: 1, mainFrame};
    const window = {webContents: sender, isDestroyed: () => false};
    const prompts: MessageBoxOptions[] = [];
    const opened: string[] = [];
    const revealed: string[] = [];
    let answer = 0;
    mockElectron(t as Parameters<typeof mockElectron>[0], {
        ipcMain: ipcMain as unknown as IpcMain,
        BrowserWindow: {getAllWindows: () => [window]} as unknown as typeof BrowserWindow,
        dialog: {showMessageBox: async (_window: unknown, options: MessageBoxOptions) => {
            prompts.push(options);
            return {response: answer};
        }},
        shell: {
            openPath: async (filePath: string) => { opened.push(filePath); return ""; },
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
});
