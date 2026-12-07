import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

for (const [entry, theme] of [["base", "daylight"], ["mobile", "midnight"]]) {
    test("About actions distinguish pointer and keyboard focus in " + entry, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = readFileSync("appearance/themes/" + theme + "/theme.css", "utf8") +
            compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
        const output = await runBrowserCase(async (sources, css) => {
            const exports: {registerAboutTab?: (tab: unknown) => void} = {};
            Object.assign(window, {siyuan: {config: {system: {}}, languages: {
                checkUpdate: "Check for updates", changelog: "Changelog", runtimeInfo: "Runtime information",
            }}});
            new Function("exports", "require", sources.about)(exports, (id: string) => ({
                "../../constants": {Constants: {SIYUAN_VERSION: "test"}},
                "../../util/hostCapabilities": {getHostCapabilities: () => ({ownsKernel: true})},
            })[id] || {});
            document.head.innerHTML = "<style>" + css + " * {transition: none !important}</style>";
            exports.registerAboutTab({group: () => ({
                slot: (slot: {key: string; html: () => string}) => {
                    if (slot.key === "version") document.body.innerHTML = slot.html();
                },
                select() {},
                switch() {},
            })});
            return "";
        }, browserSources({about: "src/config/tabs/aboutTab.ts"}), css, {
            interact: async (window) => {
                const contents = window.webContents;
                const read = () => contents.executeJavaScript(`
                    [...document.querySelectorAll("button")].map(button => {
                        const style = getComputedStyle(button);
                        const rect = button.getBoundingClientRect();
                        return {id: button.id, focused: document.activeElement === button,
                            visible: button.matches(":focus-visible"), background: style.backgroundColor,
                            shadow: style.boxShadow, outline: style.outlineStyle,
                            x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2)};
                    })`) as Promise<{
                        id: string; focused: boolean; visible: boolean; background: string; shadow: string;
                        outline: string; x: number; y: number;
                    }[]>;
                const initial = await read();
                if (initial.length !== 3) throw Error("Expected three About actions");
                for (const [index, action] of initial.entries()) {
                    const point = {x: action.x, y: action.y};
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...point});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x: 16, y: 250});
                    const focused = (await read())[index];
                    if (!focused.focused || focused.visible || focused.background !== action.background || focused.shadow !== action.shadow) {
                        throw Error(action.id + " keeps pointer-focus highlighting after the pointer leaves: " +
                            JSON.stringify({initial: action, afterClick: focused}));
                    }
                }
                const tab = {key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8};
                await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...tab});
                await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...tab});
                const keyboard = (await read())[1];
                if (!keyboard.focused || !keyboard.visible || keyboard.outline !== "solid") {
                    throw Error("Keyboard focus must be visible on the Changelog button");
                }
                return "About focus passed";
            },
        });
        assert.match(output, /About focus passed/);
    });
}
