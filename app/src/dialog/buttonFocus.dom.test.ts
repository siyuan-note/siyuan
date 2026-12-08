import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

const themeCSS = (theme: string, entry: string) =>
    readFileSync("appearance/themes/" + theme + "/theme.css", "utf8") +
    compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;

test("delete confirmation follows the input used to open and navigate the dialog", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const result = await runBrowserCase(async (sources, css) => {
        document.head.innerHTML = "<style>" + css + " * {transition: none !important; animation: none !important}</style>";
        document.body.innerHTML = '<button id="before">Before</button><button id="open">Open</button>';
        window.addEventListener("error", event => { document.body.dataset.error = event.message; });
        Object.assign(window, {siyuan: {
            dialogs: [], zIndex: 1, menus: {menu: {element: document.createElement("div")}},
            languages: {delete: "Delete", cancel: "Cancel"},
        }});
        let nextId = 0;
        const noop = () => {};
        const dependencies = {
            genUUID: () => String(++nextId), isAbove: () => false, moveResize: noop, isMobile: () => false,
            Constants: {DIALOG_CONFIRM: "confirm", TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0},
            getDialogBlockPanel: noop, destroyDialogBlockPanels: noop, getAnchoredInputMask: noop,
        };
        const dialog = {};
        new Function("exports", "require", sources.dialog)(dialog, () => dependencies);
        const confirm: {
            createDesktopConfirmDialog?: (options: {title: string; text: string; isDelete: boolean}) => {element: HTMLElement};
        } = {};
        new Function("exports", "require", sources.confirm)(confirm, (name: string) => name === "./index" ? dialog : dependencies);
        document.getElementById("open").addEventListener("click", () => {
            const opened = confirm.createDesktopConfirmDialog({title: "Delete", text: "Delete this item?", isDelete: true});
            const button = opened.element.querySelector("#confirmDialogConfirmBtn");
            const idle = button.cloneNode() as HTMLButtonElement;
            idle.id = "idleDelete";
            idle.hidden = true;
            idle.tabIndex = -1;
            idle.style.display = "none";
            button.after(idle);
        });
        return "";
    }, browserSources({dialog: "src/dialog/index.ts", confirm: "src/dialog/confirmDialog.ts"}), themeCSS("daylight", "base"), {
        interact: async (window) => {
            const contents = window.webContents;
            const look = (id: string) => contents.executeJavaScript(`
                (() => {
                    const button = document.getElementById(${JSON.stringify(id)});
                    if (!button) return {error: document.body.dataset.error, active: document.activeElement?.id};
                    const {backgroundColor, boxShadow, outlineStyle, outlineWidth} = getComputedStyle(button);
                    return {backgroundColor, boxShadow, outlineStyle, outlineWidth,
                        focused: document.activeElement === button, visible: button.matches(":focus-visible")};
                })()`);
            const trigger = await contents.executeJavaScript(`
                (() => {
                    const {x, y, width, height} = document.getElementById("open").getBoundingClientRect();
                    return {x: Math.round(x + width / 2), y: Math.round(y + height / 2)};
                })()`);
            await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...trigger});
            await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", ...trigger, button: "left", clickCount: 1});
            await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", ...trigger, button: "left", clickCount: 1});
            const mouse = await look("confirmDialogConfirmBtn");
            const idle = await look("idleDelete");
            if (!mouse.focused || mouse.visible || mouse.backgroundColor !== idle.backgroundColor ||
                mouse.boxShadow !== idle.boxShadow || mouse.outlineStyle !== idle.outlineStyle) {
                throw Error("The mouse-opened delete action must keep its normal style while focused: " + JSON.stringify({mouse, idle}));
            }
            await contents.executeJavaScript(`(async () => {
                window.siyuan.dialogs[0].destroy();
                await new Promise(resolve => setTimeout(resolve, 0));
                document.getElementById("before").focus();
            })()`);
            for (const [key, code] of [["Tab", 9], ["Enter", 13], ["Tab", 9]] as const) {
                const input = {key, code: key, windowsVirtualKeyCode: code};
                await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...input, text: key === "Enter" ? "\r" : ""});
                await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...input});
                const id = key === "Enter" ? "confirmDialogConfirmBtn" :
                    (await contents.executeJavaScript("window.siyuan.dialogs.length") ? "cancelDialogConfirmBtn" : "open");
                const keyboard = await look(id);
                if (!keyboard.focused || !keyboard.visible ||
                    (id !== "open" && (keyboard.outlineStyle !== "solid" || keyboard.outlineWidth !== "2px"))) {
                    throw Error(id + " lost keyboard focus indication: " + JSON.stringify(keyboard));
                }
            }
            return "Confirm focus passed";
        },
    });
    assert.match(result, /Confirm focus passed/);
});

for (const scheme of ["light", "dark"]) {
    test("startup and Electron window buttons distinguish pointer and keyboard focus in " + scheme, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = themeCSS(scheme === "light" ? "daylight" : "midnight", "startup") +
            readFileSync("electron/static/window.css", "utf8");
        const result = await runBrowserCase(async ({scheme}, css) => {
            document.documentElement.dataset.scheme = scheme;
            document.head.innerHTML = "<style>" + css + " * {transition: none !important}</style>";
            document.body.innerHTML = '<button id="startup" class="startup-error__button startup-error__button--outline">Copy diagnostics</button> ' +
                '<button id="preboot" class="b3-button">Open workspace</button>';
            return "";
        }, {scheme}, css, {
            interact: async (window) => {
                const contents = window.webContents;
                const scheme = await contents.executeJavaScript("document.documentElement.dataset.scheme");
                await contents.debugger.sendCommand("Emulation.setEmulatedMedia", {features: [{name: "prefers-color-scheme", value: scheme}]});
                const read = (id: string) => contents.executeJavaScript(`
                    (() => {
                        const button = document.getElementById(${JSON.stringify(id)});
                        const {backgroundColor, boxShadow, outlineStyle, outlineWidth} = getComputedStyle(button);
                        const {x, y, width, height} = button.getBoundingClientRect();
                        return {backgroundColor, boxShadow, outlineStyle, outlineWidth,
                            focused: document.activeElement === button, visible: button.matches(":focus-visible"),
                            x: Math.round(x + width / 2), y: Math.round(y + height / 2)};
                    })()`);
                for (const id of ["startup", "preboot"]) {
                    const before = await read(id);
                    const point = {x: before.x, y: before.y};
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...point});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x: 16, y: 250});
                    const after = await read(id);
                    if (!after.focused || after.visible || after.backgroundColor !== before.backgroundColor ||
                        after.boxShadow !== before.boxShadow || after.outlineStyle !== before.outlineStyle) {
                        throw Error(id + " kept its pointer focus style: " + JSON.stringify({before, after}));
                    }
                }
                for (const id of ["startup", "preboot"]) {
                    const tab = {key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: id === "startup" ? 8 : 0};
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...tab});
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...tab});
                    const button = await read(id);
                    if (!button.focused || !button.visible || button.outlineStyle !== "solid" || button.outlineWidth !== "2px") {
                        throw Error(id + " lost its keyboard focus ring: " + JSON.stringify(button));
                    }
                }
                return "Startup focus passed";
            },
        });
        assert.match(result, /Startup focus passed/);
    });
}
