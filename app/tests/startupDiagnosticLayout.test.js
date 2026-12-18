const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sass = require("sass");

const compileStyles = entry => sass.compile(path.join(__dirname, "../src/assets/scss", entry + ".scss"),
    {logger: sass.Logger.silent}).css;

const checkLayout = (source, languages, {native, narrow}) => {
    const assert = require("node:assert/strict");
    const loading = document.getElementById("loading");
    const viewport = () => [document.documentElement.clientWidth, document.documentElement.clientHeight];
    const checkOverlay = () => {
        const {x, y, width, height} = loading.getBoundingClientRect();
        assert.deepEqual([x, y], [0, 0]);
        assert.deepEqual([width, height], viewport());
        assert.ok(loading.contains(document.elementFromPoint(1, 1)));
        assert.ok(loading.contains(document.elementFromPoint(width - 1, height - 1)));
    };
    checkOverlay();
    assert.equal(getComputedStyle(loading).zIndex, "10");
    if (narrow) {
        document.documentElement.style.colorScheme = "dark";
        document.documentElement.style.setProperty("--b3-font-size", "22px");
    }
    const exports = {};
    new Function("exports", "require", source)(exports, () => languages);
    let closed = 0;
    const startup = exports.installStartupError(window, "test", 30000, native ? () => closed++ : undefined);
    startup.fail(new Error("Long diagnostic line\n".repeat(500)));
    checkOverlay();
    assert.equal(loading.getAttribute("role"), "alertdialog");
    const card = loading.firstElementChild;
    const cardRect = card.getBoundingClientRect();
    const [width, height] = viewport();
    assert.ok(Math.abs(cardRect.left + cardRect.right - width) < 1);
    assert.ok(Math.abs(cardRect.top + cardRect.bottom - height) < 1);
    assert.ok(Math.abs(cardRect.width - Math.min(34 * (narrow ? 22 : 16), innerWidth * .88)) < 1);
    assert.ok(cardRect.height <= height - 32);
    const details = card.querySelector("pre");
    assert.equal(getComputedStyle(details).overflowY, "auto");
    assert.ok(details.scrollHeight > details.clientHeight);
    const buttons = Array.from(card.querySelectorAll("button"));
    assert.equal(buttons.length, native ? 3 : 2);
    for (const button of buttons) {
        const {x, y, width, height} = button.getBoundingClientRect();
        assert.ok(width > 0 && height > 0);
        assert.equal(document.elementFromPoint(x + width / 2, y + height / 2), button);
    }
    const pressTab = (shiftKey = false) => {
        const event = new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true, shiftKey});
        document.activeElement.dispatchEvent(event);
        assert.equal(event.defaultPrevented, true);
    };
    assert.equal(document.activeElement, buttons[0]);
    for (const target of [...buttons.slice(1), details, buttons[0]]) {
        pressTab();
        assert.equal(document.activeElement, target);
    }
    pressTab(true);
    assert.equal(document.activeElement, details);
    if (native) {
        buttons.at(-1).click();
        assert.equal(closed, 1);
    }
    startup.dispose();
};

if (process.versions.electron && process.type === "browser") {
    const {app, BrowserWindow} = require("electron");
    const ts = require("../src/testSupport/typescript.mts");
    app.setPath("userData", process.argv[2]);
    app.disableHardwareAcceleration();
    app.on("window-all-closed", () => {});
    app.whenReady().then(async () => {
        const css = compileStyles("startup");
        const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/boot/startupError.ts"), "utf8"), {
            compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
        }).outputText;
        const languages = require("../appearance/boot/startup-languages.json");
        for (const template of ["app", "desktop", "mobile"]) {
            const narrow = template === "mobile";
            const win = new BrowserWindow({show: false, width: narrow ? 360 : 1024, height: narrow ? 420 : 768, useContentSize: true,
                webPreferences: {nodeIntegration: true, contextIsolation: false, offscreen: true}});
            try {
                const html = fs.readFileSync(path.join(__dirname, "../src/assets/template", template, "index.tpl"), "utf8");
                await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html.replace("</head>", "<style>" + css + "</style></head>")));
                const error = await win.webContents.executeJavaScript(`try {
                    (${checkLayout.toString()})(${JSON.stringify(source)}, ${JSON.stringify(languages)}, ${JSON.stringify({
                        native: template === "app", narrow,
                    })});
                    null;
                } catch (error) { error.stack; }`);
                if (error) assert.fail(template + "\n" + error);
            } finally {
                win.destroy();
            }
        }
        console.log("Verified standalone startup layout in 3 templates");
        app.exit(0);
    }).catch(error => { console.error(error); app.exit(1); });
} else {
    const {test} = require("node:test");
    const {execFile} = require("node:child_process");
    const {promisify} = require("node:util");
    const postcss = require("postcss");
    test("startup styles do not repeat component rules from the main stylesheets", () => {
        const rules = entry => {
            const signatures = new Set();
            postcss.parse(compileStyles(entry)).walkRules(rule => {
                signatures.add(JSON.stringify([rule.selector, rule.nodes.map(node => [node.prop, node.value, Boolean(node.important)])]));
            });
            return signatures;
        };
        const startup = rules("startup");
        for (const entry of ["base", "mobile"]) {
            const shared = rules(entry);
            assert.deepEqual([...startup].filter(rule => shared.has(rule)).map(rule => JSON.parse(rule)[0]), [], entry);
        }
    });

    test("startup diagnostic covers the viewport and remains usable without the main stylesheets", {
        timeout: 45000,
        skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && !process.env.SIYUAN_ELECTRON_HEADLESS,
    }, async () => {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-startup-diagnostic-"));
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        const args = process.env.SIYUAN_ELECTRON_HEADLESS ? ["--ozone-platform=headless", __filename, profile] : [__filename, profile];
        try {
            const {stdout} = await promisify(execFile)(require("electron"), args, {env, windowsHide: true, timeout: 40000});
            assert.match(stdout, /Verified standalone startup layout in 3 templates/);
        } finally {
            assert.equal(path.dirname(profile), os.tmpdir());
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
}
