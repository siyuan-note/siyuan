import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {promisify} from "node:util";
import test from "node:test";

const cases = async (source: string, css: string) => {
    const check = require("node:assert/strict");
    const style = document.createElement("style");
    style.textContent = "table{width:max-content;border-spacing:0} th,td{font:16px monospace;padding:4px 8px}" + css;
    document.head.append(style);
    const preview = document.createElement("div");
    preview.id = "preview";
    document.body.append(preview);
    const fit = new Function("previewElement", source + "; return fitTables;")(preview);
    const text = "sample ".repeat(20);
    preview.innerHTML = `<div class="table" data-type="NodeTable"><div><table>
<colgroup><col><col><col></colgroup>
<thead><tr><th>Project</th><th>Method</th><th>Result</th></tr></thead>
<tbody><tr><td>X</td><td>${text}</td><td>${"x".repeat(100)}</td></tr></tbody>
</table></div></div>`;
    const table = preview.querySelector("table");
    const block = preview.firstElementChild;
    const header = table.rows[0].cells[0];
    preview.style.width = "600px";
    check.ok(table.offsetWidth > 600);
    fit();
    check.ok(table.offsetWidth <= 600);
    check.equal(table.style.zoom, "");
    check.ok(header.offsetHeight < 40);
    preview.style.width = "140px";
    fit();
    check.ok(!header.hasAttribute("data-export-keep-header"));
    check.ok(table.getBoundingClientRect().width <= 140);
    preview.style.width = "600px";
    table.querySelector("col").style.width = "150px";
    fit();
    check.equal(header.offsetWidth, 150);
    check.equal(table.style.zoom, "");
    table.style.minWidth = "1200px";
    fit();
    check.ok(Number(table.style.zoom) > 0 && Number(table.style.zoom) <= 0.5);
    check.ok(table.getBoundingClientRect().width <= 600);
    preview.style.width = "4800px";
    fit();
    check.equal(table.style.zoom, "");
    check.ok(!table.hasAttribute("data-export-table-fit"));
    table.style.minWidth = "";
    table.style.width = "100%";
    block.setAttribute("custom-sy-table-fit-width", "true");
    table.querySelector("col").style.width = "";
    table.rows[1].cells[2].textContent = text;
    preview.style.width = "600px";
    fit();
    check.ok(header.offsetHeight < 40);
    check.equal(table.style.zoom, "");
    return "PDF layout passed";
};

test("PDF tables reflow before scaling and recover after page changes", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 30000,
}, async () => {
    const template = readFileSync(path.join(__dirname, "index.ts"), "utf8");
    const source = template.slice(template.indexOf("const originalTableZoom"), template.indexOf("const fixBlockWidth"))
        .replace("${Constants.CUSTOM_SY_TABLE_FIT_WIDTH}", "custom-sy-table-fit-width")
        .replace("${Constants.CUSTOM_SY_TABLE_HEADER_ROW}", "custom-sy-table-header-row");
    const css = template.slice(template.indexOf("#preview table[data-export-table-fit]"), template.indexOf("#preview .mindmap-view__toolbar"));
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-export-pdf-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(
        `const __name = value => value; (${cases.toString()})(${JSON.stringify(source)}, ${JSON.stringify(css)})`)}));
        win.destroy();
        app.exit(0);
    } catch (error) {
        console.error(error);
        win.destroy();
        app.exit(1);
    }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const executable = require("electron") as unknown as string;
        const result = await promisify(execFile)(executable, [script], {env, timeout: 25000, windowsHide: true});
        assert.match(result.stdout, /PDF layout passed/);
    } finally {
        rmSync(temporary, {recursive: true, force: true});
    }
});
