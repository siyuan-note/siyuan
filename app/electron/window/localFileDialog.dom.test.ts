import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import * as fs from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";

const runElectron = async () => {
    const {app, BrowserWindow} = require("electron");
    const assert = require("node:assert/strict");
    const {setTimeout: wait} = require("node:timers/promises");
    const {confirmLocalFile} = require("./dialog.cjs");
    app.setPath("userData", require("node:path").join(__dirname, "profile"));
    app.disableHardwareAcceleration();
    await app.whenReady();
    const parent = new BrowserWindow({show: false, width: 680, height: 480});
    await parent.loadURL("data:text/html,workspace");
    const prompt = {message: "Open file", cancel: "Cancel", open: "Open",
        filePath: "C:\\assets\\<img src=x> & " + "long file name ".repeat(12) + ".docx"};
    const show = async (mode: string) => {
        const decision = confirmLocalFile(parent, prompt, mode, mode === "light");
        for (let attempt = 0; attempt < 100; attempt++) {
            const view = parent.contentView.children[0];
            if (view && await view.webContents.executeJavaScript("document.getElementById('path')?.textContent")) {
                return {decision, view};
            }
            await wait(30);
        }
        throw Error("Missing confirmation");
    };
    for (const mode of ["light", "dark"]) {
        const {decision, view} = await show(mode);
        const contents = view.webContents;
        assert.equal(await confirmLocalFile(parent, prompt, mode, false), false);
        assert.equal(parent.contentView.children.length, 1);
        assert.equal(contents.getURL().includes("docx"), false);
        const details = await contents.executeJavaScript(`(() => {
            const path = document.getElementById("path");
            return [document.activeElement.id, path.textContent, path.childElementCount, typeof require,
                getComputedStyle(document.querySelector(".b3-dialog__container")).backgroundColor];
        })()`);
        assert.deepEqual(details, ["cancel", prompt.filePath, 0, "undefined",
            mode === "dark" ? "rgb(43, 45, 48)" : "rgb(245, 246, 248)"]);
        parent.setContentSize(380, 360);
        await wait(100);
        assert.equal(view.getBounds().width, parent.getContentSize()[0]);
        assert.ok(await contents.executeJavaScript("document.getElementById('path').scrollWidth <= document.getElementById('path').clientWidth"));
        contents.debugger.attach("1.3");
        await contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {enabled: true});
        const dispatchKey = (type: "keyDown" | "keyUp", key: string, code: number) =>
            contents.debugger.sendCommand("Input.dispatchKeyEvent", {type, key, code: key, windowsVirtualKeyCode: code,
                text: key === "Enter" ? "\r" : ""});
        if (mode === "dark") {
            await dispatchKey("keyDown", "Tab", 9);
            await dispatchKey("keyUp", "Tab", 9);
            assert.equal(await contents.executeJavaScript("document.activeElement.id"), "open");
        }
        const destroyed = new Promise<void>(resolve => contents.once("destroyed", () => resolve()));
        contents.once("render-process-gone", (_, details) => assert.fail("Confirmation renderer exited: " + details.reason));
        // Enter can close the view before DevTools acknowledges keydown. Tolerate only that
        // acknowledgement race, and still require the expected decision and actual destruction.
        const pressed = dispatchKey("keyDown", "Enter", 13).catch(error => {
            if (!(error instanceof Error) || error.message !== "target closed while handling command") {
                throw error;
            }
        });
        const [opened] = await Promise.all([decision, pressed, destroyed]);
        assert.equal(opened, mode === "dark");
        assert.equal(parent.contentView.children.length, 0);
    }
    const dismissed = await show("light");
    // 点击会关闭视图，放到下一轮事件循环，让当前脚本先返回，避免渲染帧在答复前被销毁。
    await dismissed.view.webContents.executeJavaScript("setTimeout(() => document.getElementById('open').click(), 0)");
    assert.equal(await dismissed.decision, false);
    assert.equal(parent.contentView.children.length, 0);
    const stale = await show("dark");
    await parent.loadURL("data:text/html,another-workspace");
    assert.equal(await stale.decision, false);
    assert.equal(parent.contentView.children.length, 0);
    app.exit(0);
};

test("local file confirmation uses bundled themes, defaults to cancel and belongs to the requesting page", {
    timeout: 60000,
}, async () => {
    const directory = fs.mkdtempSync(path.join(tmpdir(), "siyuan-file-dialog-"));
    try {
        const compiler = require("webpack")({...require("../../webpack.electron.js"),
            entry: "./electron/window/localFileDialog.ts",
            output: {path: directory, filename: "dialog.cjs", library: {type: "commonjs2"}},
        });
        try {
            const stats = await promisify(compiler.run.bind(compiler))();
            assert.ok(!stats.hasErrors(), stats.toString({all: false, errors: true}));
        } finally {
            await promisify(compiler.close.bind(compiler))();
        }
        const script = path.join(directory, "run.cjs");
        fs.writeFileSync(script, `const __name = value => value; (${runElectron.toString()})().catch(error => {
            console.error(error); require("electron").app.exit(1);
        });`);
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        await promisify(execFile)(require("electron"), [script], {env, windowsHide: true, timeout: 30000});
    } finally {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()));
        fs.rmSync(directory, {recursive: true, force: true, maxRetries: 3});
    }
});
