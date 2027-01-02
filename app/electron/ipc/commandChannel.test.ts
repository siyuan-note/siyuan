import * as assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import {mkdir, mkdtemp, realpath, rm, symlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
import type {BrowserWindow, IpcMain, MessageBoxOptions} from "electron";
import {mockElectron, resetElectronStub} from "../fixtures/electronStub";
import {Channel} from "../shared/channels";
import {configureRuntime, paths} from "../shared/runtime";
import type {Workspace} from "../shared/types";
import {addWorkspace, forgetKernelTarget, removeWorkspace, setWindowKernelTarget} from "../window/windowRegistry";

test("desktop opening confirms by default and only exempts plain folders and recognized local documents in the optional mode", async t => {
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

    const attachment = path.resolve("sample attachment.txt");
    const attachmentURL = pathToFileURL(attachment).href;
    answer = 0;
    send("openPath", attachmentURL);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prompts.at(-1)?.detail, attachment);
    assert.deepEqual(opened, [link]);

    answer = 1;
    send("openPath", attachmentURL);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, [link, attachment]);
    send("showItemInFolder", attachmentURL);
    assert.deepEqual(revealed, [link, attachment]);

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
    const docx = path.join(temp, "spaced-manifest.docx");
    const docxWithComment = path.join(temp, "with-comment.docx");
    const emptyAllowedFiles = [".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".png", ".json"].map(ext => path.join(temp, "empty" + ext));
    const emptyUnrecognizedFiles = [".exe", ".unknown"].map(ext => path.join(temp, "empty" + ext));
    const invalidDocx = path.join(temp, "invalid.docx");
    // 内容类型清单的属性使用不同引号，等号两侧有空格。
    const officeArchive = Buffer.from(
        "UEsDBBQAAAAIAEENhV3Xv4unsQAAAPUAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2POw7CMBBEr2K5oUDJBgoKlE9BDxRc" +
        "YGVvEov4I9sEuD0bkFJQrmbmzU7dvewkZorJeNfIXVnJrq1v70BJsOJSI8ecwxEgqZEsptIHcqz0PlrMfMYBAqo7DgT7qjqA" +
        "8i6Ty0VeGLKtLwyPRpO4YsxntCQaIeHpowbt1cOyt2SeFKdfcOlmywZDmIzCzH/B7PRfb+H73ihaCQsvRK8oJeMGO5WrYtG4" +
        "LQc30NbwHdZ+AFBLAwQUAAAACABBDYVdUnzWXU8AAABUAAAAEQAAAHdvcmQvZG9jdW1lbnQueG1sDcnBDYAgDADAVQwDWOLD" +
        "B1F3IYhAQlvSYnB8eV7uGO7m8GKkvnxYSd04Te69OQANOaLXlVukeQ8L+j4pCQbL3YRDVC2UsMJm7Q7oCxm4flBLAQIUABQA" +
        "AAAIAEENhV3Xv4unsQAAAPUAAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQAFAAAAAgAQQ2F" +
        "XVJ81l1PAAAAVAAAABEAAAAAAAAAAAAAAIAB4gAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAACAAIAgAAAAGABAAAAAA==",
        "base64"
    );
    const zipComment = Buffer.from("Example archive comment ".repeat(8));
    const commentedArchive = Buffer.from(officeArchive);
    commentedArchive.writeUInt16LE(zipComment.length, commentedArchive.length - 2);
    const additionalText = [
        ["records.jsonl", '{"first":1}\n{"second":2}\n'],
        ["records.ndjson", '{"first":1}\r\n{"second":2}'],
        ["captions.srt", "1\n00:00:00,000 --> 00:00:01,000\nA caption\n"],
        ["captions.vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\nA caption\n"],
    ];
    const invalidAdditionalFiles = [
        ["invalid.jsonl", '{"first":1}\ninvalid\n'],
        ["invalid.srt", "1\nNot a cue\n"],
        ["invalid.vtt", "Ordinary text\n"],
        ["invalid.qoi", "Ordinary text\n"],
    ];
    const jpeg2000Header = "ff4fff510029" + "00".repeat(39);
    const sunAudioHeader = "2e736e6400000018000000000000000300001f4000000001";
    const media = [
        [path.join(temp, "audio.aifc"), "464f524d0000002041494643"],
        [path.join(temp, "video.m4v"), "00000010667479704d34562000000000"],
        [path.join(temp, "video.mpeg"), "000001ba4400040004010000"],
        [path.join(temp, "video.mpg"), "000001b32d01e03400002000"],
        [path.join(temp, "image.j2c"), jpeg2000Header],
        [path.join(temp, "image.j2k"), jpeg2000Header],
        [path.join(temp, "image.jxl"), "0000000c4a584c200d0a870a0000001466747970"],
        [path.join(temp, "codestream.jxl"), "ff0a0000"],
        [path.join(temp, "image.qoi"), "716f696600000001000000010300c00000000000000001"],
        [path.join(temp, "audio.au"), sunAudioHeader],
        [path.join(temp, "audio.snd"), sunAudioHeader],
        [path.join(temp, "audio.caf"), "636166660001000064657363"],
        [path.join(temp, "audio.m4b"), "00000010667479704d34422000000000"],
        [path.join(temp, "audio.mka"), "1a45dfa38b4282886d6174726f736b61"],
        [path.join(temp, "audio.spx"), "4f67675300" + "00".repeat(21) + "01505370656578202020"],
        [path.join(temp, "video.3gp"), "00000010667479703367703600000000"],
        [path.join(temp, "video.3g2"), "00000010667479703367326100000000"],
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
        writeFile(docx, officeArchive),
        writeFile(docxWithComment, Buffer.concat([commentedArchive, zipComment])),
        ...[...emptyAllowedFiles, ...emptyUnrecognizedFiles].map(filePath => writeFile(filePath, "")),
        writeFile(invalidDocx, "This is not an Office archive."),
        ...[...additionalText, ...invalidAdditionalFiles].map(([name, content]) => writeFile(path.join(temp, name), content)),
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
    const folder = path.join(temp, "插件数据");
    const alias = path.join(temp, "alias");
    await mkdir(folder);
    await symlink(folder, alias, process.platform === "win32" ? "junction" : "dir");
    await saveMode();
    await check(folder, "prompt");
    await check(text, "prompt");
    await saveMode("all");
    await check(folder, "prompt");
    await check(text, "prompt");
    await check(markdown, "prompt");
    await check(sourceFiles[0], "prompt");
    await check(docx, "prompt");
    for (const filePath of emptyAllowedFiles) {
        await check(filePath, "prompt");
    }
    await saveMode("risky-or-unknown");
    await check(folder, "open");
    await check(pathToFileURL(folder + path.sep).href, "open");
    assert.equal(opened.at(-1), await realpath(folder));
    await check(alias, "prompt");
    await check(path.join(temp, "missing"), "prompt");
    if (process.platform === "darwin") {
        const bundle = path.join(temp, "Example.app");
        await mkdir(bundle);
        await check(bundle, "prompt");
        await mkdir(path.join(folder, "Contents"));
        await writeFile(path.join(folder, "Contents", "Info.plist"), "");
        await check(folder, "prompt");
    }
    await check(text, "open");
    await check(pathToFileURL(text).href, "open");
    await check(markdown, "open");
    await check(markdownLong, "open");
    await check(markdownWithHTML, "prompt");
    await check(json, "open");
    await check(badJSON, "prompt");
    await check(docx, "open");
    await check(docxWithComment, "open");
    for (const filePath of emptyAllowedFiles) {
        await check(filePath, "open");
    }
    for (const filePath of [...emptyUnrecognizedFiles, invalidDocx]) {
        await check(filePath, "prompt");
    }
    for (const filePath of sourceFiles) {
        await check(filePath, "open");
    }
    for (const filePath of [...scripts, binarySource]) {
        await check(filePath, "prompt");
    }
    for (const [name] of additionalText) {
        await check(path.join(temp, name), "open");
    }
    for (const [name] of invalidAdditionalFiles) {
        await check(path.join(temp, name), "prompt");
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
