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
    const markdown = path.join(temp, "attachment.md");
    const markdownLong = path.join(temp, "attachment.markdown");
    const markdownWithHTML = path.join(temp, "with-html.md");
    const json = path.join(temp, "attachment.json");
    const badJSON = path.join(temp, "unknown.json");
    const sourceFiles = [".c", ".h", ".cc", ".cpp", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".h++", ".go", ".rs", ".java", ".cs"]
        .map(ext => path.join(temp, "source" + ext));
    const scripts = [".py", ".js", ".sh", ".ps1"].map(ext => path.join(temp, "script" + ext));
    const binarySource = path.join(temp, "binary.cpp");
    const media = [
        [path.join(temp, "audio.aifc"), "464f524d0000002041494643"],
        [path.join(temp, "video.m4v"), "00000010667479704d34562000000000"],
        [path.join(temp, "video.mpeg"), "000001ba4400040004010000"],
        [path.join(temp, "video.mpg"), "000001b32d01e03400002000"],
    ];
    const image = path.join(temp, "attachment.png");
    const badImage = path.join(temp, "unknown.png");
    const unknown = path.join(temp, "attachment.unknown");
    await Promise.all([
        writeFile(text, "Plain text"),
        writeFile(markdown, "<https://example.com>\n\n# Markdown"),
        writeFile(markdownLong, "# Markdown\n\nA paragraph"),
        writeFile(markdownWithHTML, "# Markdown\n\n<div>A paragraph</div>"),
        writeFile(json, '{"format":"JSON"}'),
        writeFile(badJSON, "{invalidJSON:}"),
        ...sourceFiles.map(filePath => writeFile(filePath, "// Example source\n")),
        ...scripts.map(filePath => writeFile(filePath, "Example text\n")),
        writeFile(binarySource, Buffer.from([0, 1, 2, 3])),
        ...media.map(([filePath, header]) => writeFile(filePath, Buffer.from(header, "hex"))),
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
    await check(markdown, "prompt");
    await check(sourceFiles[0], "prompt");
    await saveMode("risky-or-unknown");
    await check(text, "open");
    await check(markdown, "open");
    await check(markdownLong, "open");
    await check(markdownWithHTML, "prompt");
    await check(json, "open");
    await check(badJSON, "prompt");
    for (const filePath of sourceFiles) {
        await check(filePath, "open");
    }
    for (const filePath of [...scripts, binarySource]) {
        await check(filePath, "prompt");
    }
    for (const [filePath] of media) {
        await check(filePath, "open");
    }
    await check(image, "open");
    await check(badImage, "prompt");
    await check(unknown, "prompt");
    await check(path.join(temp, "program.exe"), "prompt");
    await saveMode("all");
    await check(text, "prompt");
});
