import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

for (const [entry, theme] of [["base", "daylight"], ["base", "midnight"], ["mobile", "daylight"], ["mobile", "midnight"]]) {
    test("settings buttons distinguish pointer and keyboard focus in " + entry + " with " + theme, {
        timeout: 45000, skip: !canRunBrowser,
    }, async () => {
        const css = readFileSync("appearance/themes/" + theme + "/theme.css", "utf8") +
            compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
        const output = await runBrowserCase(async (sources, css) => {
            const renderModule = (source: string, dependencies: object) => {
                const exports = {};
                new Function("exports", "require", source)(exports, () => dependencies);
                return exports;
            };
            const noop = () => {};
            const getSettingTabDefs = () => [{id: "about", title: "About"}, {id: "appearance", title: "Appearance"}];
            const mountMobile = (id: string) => {
                const shell = renderModule(sources.mobile, {
                    isMobile: () => true,
                    isInIOS: () => false,
                    openModel: ({html}: {html: string}) => document.body.insertAdjacentHTML("beforeend", html),
                }) as {openSettingTab: (app: unknown, tab: {id: string}) => void};
                shell.openSettingTab({}, {id});
                return document.body.lastElementChild as HTMLElement;
            };
            const mountDesktop = (id: string) => {
                const shell = renderModule(sources.desktop, {
                    Dialog: class {
                        element = document.createElement("div");
                        constructor({content}: {content: string}) {
                            this.element.innerHTML = '<div class="b3-dialog__container">' + content + "</div>";
                        }
                    },
                    Constants: {DIALOG_SETTING: "settings"},
                    escapeHtmlTextAndAttr: (value: string) => value,
                    getSettingTabDefs, closeSettingDialog: noop, initSettingDrag: noop,
                    bindSettingSaveDelegation: noop, initSettingSearch: noop, switchSettingTab: noop,
                    isSettingsWindow: () => true, fitSettingsWindowDialog: noop,
                }) as {openSettingDialog: (app: unknown, tab: string) => {element: HTMLElement}};
                const dialog = shell.openSettingDialog({}, id);
                const wrap = dialog.element.querySelector(".config__tab-wrap");
                wrap.classList.remove("config__tab-wrap");
                document.body.append(wrap);
                const tab = wrap.querySelector<HTMLElement>(".config__tab-container:not(.fn__none)");
                tab.classList.remove("config__tab-container");
                return tab;
            };
            const exports: {registerAboutTab?: (tab: unknown) => void} = {};
            Object.assign(window, {siyuan: {config: {system: {}}, languages: {
                checkUpdate: "Check for updates", changelog: "Changelog", runtimeInfo: "Runtime information",
            }}});
            new Function("exports", "require", sources.about)(exports, (id: string) => ({
                "../../constants": {Constants: {SIYUAN_VERSION: "test"}},
                "../../util/hostCapabilities": {getHostCapabilities: () => ({ownsKernel: true})},
            })[id] || {});
            document.head.innerHTML = "<style>" + css + " * {transition: none !important}</style>";
            const mount = sources.mobile ? mountMobile : mountDesktop;
            const about = mount("about");
            exports.registerAboutTab({group: () => ({
                slot: (slot: {key: string; html: () => string}) => {
                    if (slot.key === "version") about.innerHTML = slot.html();
                },
                select() {},
                switch() {},
            })});
            const appearance = mount("appearance");
            const render = renderModule(sources.render, {}) as {genButtonHtml: (id: string, label: string, icon: string) => string};
            appearance.innerHTML = render.genButtonHtml("importFont", "Import font", "iconUpload") +
                ["text", "primary", "cancel", "secondary", "remove", "white", ""].map((variant) => {
                    const variantClass = variant ? " b3-button--" + variant : "";
                    return '<button data-variant="' + variant + '" class="b3-button' + variantClass + '">' +
                        (variant || "Default") + "</button>";
                }).join("") +
                '<button id="disabledOutline" class="b3-button b3-button--outline" disabled>Disabled</button>';
            document.body.insertAdjacentHTML("beforeend",
                '<button id="otherOutline" class="b3-button b3-button--outline">Outside settings</button>');
            return "";
        }, browserSources({
            about: "src/config/tabs/aboutTab.ts",
            render: "src/config/render/render.ts",
            ...(entry === "mobile" ? {mobile: "src/mobile/menu/settingPanel.ts"} : {desktop: "src/config/index.ts"}),
        }), css, {
            width: entry === "mobile" ? 360 : 900,
            interact: async (window) => {
                const contents = window.webContents;
                const read = () => contents.executeJavaScript(`
                    [...document.querySelectorAll("button")].map(button => {
                        const style = getComputedStyle(button);
                        const rect = button.getBoundingClientRect();
                        return {id: button.id || button.dataset.variant, focused: document.activeElement === button,
                            visible: button.matches(":focus-visible"), background: style.backgroundColor,
                            shadow: style.boxShadow, outline: style.outlineStyle,
                            disabled: button.disabled,
                            x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2)};
                    })`) as Promise<{
                        id: string; focused: boolean; visible: boolean; background: string; shadow: string;
                        outline: string; disabled: boolean; x: number; y: number;
                    }[]>;
                const initial = await read();
                if (initial.length !== 13) throw Error("Expected About, appearance and unscoped actions");
                for (const [index, action] of initial.entries()) {
                    const point = {x: action.x, y: action.y};
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...point});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x: 16, y: 450});
                    const focused = (await read())[index];
                    if (action.disabled) {
                        if (focused.focused) throw Error("Disabled settings button received focus");
                        continue;
                    }
                    if (action.id === "otherOutline") {
                        if (!focused.focused || focused.background === action.background) {
                            throw Error("Unscoped button lost its existing pointer-focus style");
                        }
                        continue;
                    }
                    if (!focused.focused || focused.visible || focused.background !== action.background || focused.shadow !== action.shadow) {
                        throw Error(action.id + " keeps pointer-focus highlighting after the pointer leaves: " +
                            JSON.stringify({initial: action, afterClick: focused}));
                    }
                }
                const tab = {key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8};
                for (const action of initial.slice(0, -2).reverse()) {
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...tab});
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...tab});
                    const keyboard = (await read()).find(button => button.focused);
                    if (keyboard?.id !== action.id || !keyboard.visible || keyboard.outline !== "solid") {
                        throw Error("Keyboard focus must be visible on " + action.id + ": " + JSON.stringify(keyboard));
                    }
                }
                return "Settings focus passed";
            },
        });
        assert.match(output, /Settings focus passed/);
    });
}
