import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {compileString} from "sass";
import {createSourceFile, isIfStatement, ModuleKind, Node, ScriptTarget, transpileModule} from "typescript";

const browserCases = (sources: {css: string, handler: string, sizing: string, lute: string}, mobile: boolean) => {
    const check: typeof assert = require("node:assert/strict");
    const sizing = {} as typeof import("./superBlockResize");
    new Function("exports", sources.sizing)(sizing);
    new Function(sources.lute)();
    const lute = Lute.New();
    lute.SetKramdownIAL(true);
    lute.SetSuperBlock(true);
    lute.SetProtyleWYSIWYG(true);
    const style = document.createElement("style");
    style.textContent = sources.css + `
        .protyle-wysiwyg .sb[data-sb-layout="col"] { box-sizing: border-box; }
        .protyle-wysiwyg .sb.themed { width: 847.5px; padding: 4.25px; border: 1px solid; }
        .protyle-wysiwyg .sb.themed > .sb { margin-inline: 4px; padding: 4px; }
    `;
    document.head.append(style);
    const editor = document.createElement("div");
    editor.className = "protyle-wysiwyg";
    editor.contentEditable = "true";
    editor.style.width = "1120px";
    document.body.append(editor);
    const calls: {apply: IOperation[], undo: IOperation[]}[] = [];
    const handler = new Function("event", "target", "documentSelf", "protyle", "getSuperBlockColumnResize", "hideElements", "dayjs",
        "transaction", sources.handler);
    const columns = () => Array.from(editor.firstElementChild.querySelectorAll<HTMLElement>(":scope > [data-node-id]"));
    const addHandles = (themed: boolean) => {
        const block = editor.firstElementChild as HTMLElement;
        block.classList.toggle("themed", themed);
        block.querySelectorAll(":scope > .sb__resize").forEach(grip => grip.remove());
        columns().slice(0, -1).forEach(column => {
            const grip = document.createElement("span");
            grip.className = "sb__resize";
            grip.contentEditable = "false";
            column.after(grip);
        });
    };
    const open = (count: number, themed: boolean) => {
        const children = Array.from({length: count}, (_, i) => `
            <div data-node-id="2026120200000${i + 1}-column${i + 1}" data-type="NodeSuperBlock" class="sb" data-sb-layout="row">
                <div data-node-id="2026120200000${i + 4}-paragr${i + 1}" data-type="NodeParagraph" class="p">
                    <div contenteditable="true">Text ${i + 1}</div><div class="protyle-attr" contenteditable="false"></div>
                </div>
                <div class="protyle-attr" contenteditable="false"></div>
            </div>`).join("");
        editor.innerHTML = `<div data-node-id="20261202000000-super00" data-type="NodeSuperBlock" class="sb" data-sb-layout="col">${children}
            <div class="protyle-attr" contenteditable="false"></div>
        </div>`;
        calls.length = 0;
        addHandles(themed);
    };
    const mouse = (type: string, clientX: number) => new MouseEvent(type, {clientX, cancelable: true});
    const begin = (index: number) => {
        const grip = editor.querySelectorAll(".sb__resize")[index];
        const x = Math.round(grip.getBoundingClientRect().x);
        handler.call({}, mouse("mousedown", x), grip, document, {disabled: false}, sizing.getSuperBlockColumnResize, () => {},
            () => ({format: () => "20261202100000"}),
            (_protyle: unknown, apply: IOperation[], undo: IOperation[]) => calls.push({apply, undo}));
        return x;
    };
    const drag = (index: number, delta: number) => {
        const x = begin(index);
        document.onmousemove(mouse("mousemove", x + delta));
        document.onmouseup(mouse("mouseup", x + delta));
    };
    const widths = () => columns().map(col => col.getBoundingClientRect().width);
    const rightEdge = () => columns().at(-1).getBoundingClientRect().right;
    const near = (actual: number, expected: number, message: string) =>
        check.ok(Math.abs(actual - expected) < 0.1, `${message} (${actual}, ${expected})`);

    if (mobile) {
        open(2, false);
        check.equal(getComputedStyle(editor.firstElementChild).flexDirection, "column");
        begin(0);
        check.equal(document.onmousemove, null);
        return;
    }
    for (const [count, themed] of [[2, false], [2, true], [3, true]] as const) {
        open(count, themed);
        const edge = rightEdge();
        for (let i = 0; i < 64; i++) {
            const index = i % (count - 1);
            const before = widths();
            const delta = Math.floor(i / (count - 1)) % 2 === 0 ? 37 : -37;
            drag(index, delta);
            const after = widths();
            near(after[index], before[index] + delta, "the divider follows the mouse");
            near(after[index + 1], before[index + 1] - delta, "the adjacent column exchanges the same width");
            if (count === 3) {
                const other = index === 0 ? 2 : 0;
                near(after[other], before[other], "a third column keeps its width");
            }
            near(rightEdge(), edge, "repeated dragging conserves the right edge");
        }
        check.equal(calls.length, 64);
        check.deepEqual(calls[0].apply.map(operation => operation.id), calls[0].undo.map(operation => operation.id));
        check.equal(calls[0].undo.length, 2);
        const saved = columns().map(column => column.style.width);
        editor.innerHTML = lute.Md2BlockDOM(lute.BlockDOM2Md(editor.firstElementChild.outerHTML));
        addHandles(themed);
        check.deepEqual(columns().map(column => column.style.width), saved);
        near(rightEdge(), edge, "persisted styles conserve the right edge after re-render");
    }
    open(2, true);
    columns()[0].setAttribute("style", "width: calc(30% - 10px); flex: none; position: relative");
    const before = columns().map(column => column.getAttribute("style"));
    const x = begin(0);
    document.onmousemove(mouse("mousemove", x + 20));
    document.onmouseup(mouse("mouseup", x));
    check.deepEqual(columns().map(column => column.getAttribute("style")), before);
    check.equal(calls.length, 0, "returning to the starting position makes no transaction");
    const edge = rightEdge();
    drag(0, 2000);
    near(widths()[1], 20, "a column stops at its minimum width");
    near(rightEdge(), edge, "the minimum width does not change the pair's total width");
};

test("super block column dragging preserves widths across release, repeated changes and block re-render", {
    skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
    timeout: 60000,
}, async () => {
    const source = createSourceFile("index.ts", readFileSync("src/protyle/wysiwyg/index.ts", "utf8"), ScriptTarget.ES2021, true);
    const find = (node: Node): Node | undefined => {
        if (isIfStatement(node) && node.expression.getText(source) === '!protyle.disabled && target.classList.contains("sb__resize")') {
            return node;
        }
        return node.forEachChild(find);
    };
    const resize = find(source);
    assert.ok(resize);
    const compile = (code: string) => transpileModule(code, {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText;
    const css = compileString('@use "protyle/protyle"; @use "main/mobile";',
        {loadPaths: ["src/assets/scss"], logger: {warn() {}, debug() {}}}).css;
    const sources = {
        css,
        handler: compile(`function resize() { ${resize.getText(source)} }`) + "\nreturn resize.call(this);",
        sizing: compile(readFileSync("src/block/superBlockResize.ts", "utf8")),
        lute: readFileSync("stage/protyle/js/lute/lute.min.js", "utf8"),
    };
    const code = (mobile: boolean) => `(() => {
        const __name = value => value;
        try { (${browserCases.toString()})(${JSON.stringify(sources)}, ${mobile}); }
        catch (error) { return error.stack; }
    })()`;
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-super-block-resize-"));
    const script = path.join(temporary, "run.cjs");
    writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, width: 1200, height: 700,
        webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        const desktopError = await win.webContents.executeJavaScript(${JSON.stringify(code(false))});
        if (desktopError) throw new Error(desktopError);
        win.setContentSize(390, 700);
        await win.loadURL("data:text/html,<html><body></body></html>");
        const mobileError = await win.webContents.executeJavaScript(${JSON.stringify(code(true))});
        if (mobileError) throw new Error(mobileError);
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});`, "utf8");
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        await promisify(execFile)(require("electron") as unknown as string, [script], {env, windowsHide: true, timeout: 55000});
    } finally {
        if (path.dirname(path.resolve(temporary)) === path.resolve(tmpdir()) &&
            path.basename(temporary).startsWith("siyuan-super-block-resize-")) {
            rmSync(temporary, {recursive: true, force: true, maxRetries: 20, retryDelay: 100});
        }
    }
});
