import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

for (const [entry, theme] of [["base", "daylight"], ["base", "midnight"], ["mobile", "daylight"], ["mobile", "midnight"]]) {
    test("settings distinguish selection, pointer and keyboard focus in " + entry + " with " + theme, {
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
                "../../protyle/util/compatibility": {isInIOS: () => false},
                "../../util/hostCapabilities": {getHostCapabilities: () => ({ownsKernel: true})},
            })[id] || {});
            document.head.innerHTML = "<style>" + css + "</style><style id='freeze'>* {transition: none !important}</style>";
            const mount = sources.mobile ? mountMobile : mountDesktop;
            const about = mount("about");
            exports.registerAboutTab({group: () => ({
                slot: (slot: {key: string; html: () => string}) => {
                    if (slot.key === "version") about.innerHTML = slot.html();
                },
                select() {},
                button() {},
                switch() {},
            })});
            const appearance = mount("appearance");
            const fragments = renderModule(sources.fragments, {}) as typeof import("../render/fragments");
            appearance.innerHTML = fragments.genSwitchRow("switchSpacing", "Title", "https://example.com/" + "x".repeat(120), false);
            const description = appearance.querySelector(".b3-label__text");
            if (description.scrollWidth > description.clientWidth) throw Error("Long setting URLs should wrap");
            const label = appearance.querySelector(".config-item__main").getBoundingClientRect();
            const control = appearance.querySelector(".b3-switch").getBoundingClientRect();
            if (control.left - label.right < 8 || control.top > label.bottom) {
                throw Error("Switches should stay beside their descriptions with space between them");
            }
            const render = renderModule(sources.render, {}) as {genButtonHtml: (id: string, label: string, icon: string) => string};
            appearance.innerHTML = render.genButtonHtml("importFont", "Import font", "iconUpload") +
                ["text", "primary", "cancel", "secondary", "remove", "white", ""].map((variant) => {
                    const variantClass = variant ? " b3-button--" + variant : "";
                    return '<button data-variant="' + variant + '" class="b3-button' + variantClass + '">' +
                        (variant || "Default") + "</button>";
                }).join("") +
                '<button id="disabledOutline" class="b3-button b3-button--outline" disabled>Disabled</button>';
            document.body.insertAdjacentHTML("beforeend",
                '<button id="otherOutline" class="b3-button b3-button--outline">Outside settings</button>' +
                '<div class="av__new"><button id="newRow" class="b3-button">New row</button></div>' +
                '<button id="loadMore" class="b3-button av__button">Load more</button>' +
                '<input type="number" class="b3-text-field" value="0"><input type="checkbox" class="b3-switch">' +
                '<select class="b3-select"><option>Default</option></select>' +
                '<input type="range" class="b3-slider">' +
                '<ul class="b3-list b3-list--background"><li class="b3-list-item b3-list-item--focus" role="button" tabindex="0"><mark>About</mark></li>' +
                '<li class="b3-list-item" id="hoverRow" role="button" tabindex="0">Appearance</li></ul>' +
                '<div class="b3-menu__item" role="button" tabindex="0">Action</div>' +
                '<div class="b3-card" role="button" tabindex="0">Provider</div>' +
                '<span id="focusColor" style="color:var(--b3-focus-color)"></span>' +
                '<span class="ft__primary">New cards</span>' +
                '<span id="accentText" style="color:var(--b3-font-color6)">Blue</span>' +
                '<span id="noteText" style="color:var(--b3-callout-note)">Note</span>' +
                '<div id="searchList" class="search__list b3-list b3-list--background" style="height:88px">' +
                '<div class="b3-list-item b3-list-item--focus">Result</div>' +
                '<div class="b3-list-item">More</div>'.repeat(10) + "</div>");
            appearance.style.backgroundColor = "var(--b3-theme-surface)";
            const surfaceColor = getComputedStyle(appearance).backgroundColor;
            const luminance = (color: string, backdrop = surfaceColor) => {
                const channels = color.match(/[\d.]+/g).map(Number);
                const background = backdrop.match(/[\d.]+/g).map(Number);
                const alpha = channels[3] ?? 1;
                const [r, g, b] = channels.slice(0, 3)
                    .map((channel, index) => (channel * alpha + background[index] * (1 - alpha)) / 255)
                    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
                return .2126 * r + .7152 * g + .0722 * b;
            };
            const contrast = (a: number, b: number) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
            const select = getComputedStyle(document.querySelector(".b3-select"));
            const input = getComputedStyle(document.querySelector("input.b3-text-field"));
            const ring = getComputedStyle(document.getElementById("focusColor")).color;
            for (const backdrop of [surfaceColor, input.backgroundColor]) {
                const ratio = contrast(luminance(ring, backdrop), luminance(backdrop));
                if (ratio < 3) throw Error("Focus ring contrast is too low on " + backdrop + ": " + ratio);
            }
            if (select.backgroundColor !== input.backgroundColor || select.backgroundImage === "none") {
                throw Error("Selects should match the input fill and keep their dropdown arrow");
            }
            const menu = document.createElement("div");
            menu.className = "b3-menu";
            const nested = document.querySelector(".b3-select").cloneNode(true) as HTMLElement;
            menu.append(nested);
            document.body.append(menu);
            if (getComputedStyle(nested).backgroundColor !== getComputedStyle(menu).backgroundColor ||
                getComputedStyle(nested).backgroundImage !== select.backgroundImage) {
                throw Error("Embedded selects should match the menu fill and keep their dropdown arrow");
            }
            menu.remove();
            const toggle = document.querySelector<HTMLInputElement>(".b3-switch");
            const edge = luminance(getComputedStyle(toggle).borderTopColor);
            const thumb = luminance(getComputedStyle(toggle, "::after").backgroundColor);
            const surface = luminance(surfaceColor);
            if (Math.abs(edge - surface) >= Math.abs(thumb - surface)) throw Error("The switch border should be softer than the thumb");
            toggle.checked = true;
            if (getComputedStyle(toggle).backgroundColor !== getComputedStyle(document.querySelector(".b3-button--primary")).backgroundColor) {
                throw Error("Enabled switches should use the primary button fill");
            }
            toggle.checked = false;
            for (const selector of [".b3-list mark", ".ft__primary", ".b3-button--primary", ".b3-button--text",
                ".b3-button--remove", ".b3-button--white", "#importFont", "#otherOutline", "#accentText", "#noteText"]) {
                const style = getComputedStyle(document.querySelector(selector));
                const ratio = contrast(luminance(style.color), luminance(style.backgroundColor));
                if (ratio < 4.5) throw Error(selector + " text contrast is too low: " + ratio);
            }
            return "";
        }, browserSources({
            about: "src/config/tabs/aboutTab.ts",
            fragments: "src/config/render/fragments.ts",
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
                if (initial.length !== 15) throw Error("Expected settings and database actions");
                for (const [index, action] of initial.entries()) {
                    const point = {x: action.x, y: action.y};
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...point});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mousePressed", ...point, button: "left", clickCount: 1});
                    if (action.disabled || action.id === "primary") {
                        const pressed = (await read())[index];
                        if (action.disabled && (pressed.shadow !== action.shadow || pressed.background !== action.background)) {
                            throw Error("Disabled button shows pointer feedback");
                        }
                        if (action.id === "primary" && !pressed.shadow.includes("inset")) {
                            throw Error("Pressed primary button should have an inset shadow");
                        }
                    }
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseReleased", ...point, button: "left", clickCount: 1});
                    await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x: 16, y: 450});
                    const focused = (await read())[index];
                    if (action.disabled) {
                        if (focused.focused) throw Error("Disabled settings button received focus");
                        continue;
                    }
                    if (!focused.focused || focused.visible || focused.background !== action.background || focused.shadow !== action.shadow) {
                        throw Error(action.id + " keeps pointer-focus highlighting after the pointer leaves: " +
                            JSON.stringify({initial: action, afterClick: focused}));
                    }
                }
                const pressTab = async (backward = false) => {
                    const tab = {key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: backward ? 8 : 0};
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyDown", ...tab});
                    await contents.debugger.sendCommand("Input.dispatchKeyEvent", {type: "keyUp", ...tab});
                };
                const controls = ["b3-text-field", "b3-switch", "b3-select", "b3-slider", "b3-list-item--focus", "b3-list-item", "b3-menu__item", "b3-card"];
                let numberFieldShadow = "";
                for (const control of controls) {
                    await pressTab();
                    const focus = await contents.executeJavaScript(`(() => {
                        const element = document.activeElement;
                        const style = getComputedStyle(element);
                        return {visible: element.matches(".${control}:focus-visible"), outline: style.outlineStyle,
                            width: style.outlineWidth, offset: style.outlineOffset, shadow: style.boxShadow,
                            color: style.outlineColor, expected: getComputedStyle(document.getElementById("focusColor")).color};
                    })()`);
                    if (control === "b3-text-field") numberFieldShadow = focus.shadow;
                    if (control === "b3-select" && (focus.shadow !== numberFieldShadow || focus.offset !== "-1px")) {
                        throw Error("Number and select fields should share a single focus border");
                    }
                    if (!focus.visible || focus.outline !== "solid" || focus.width !== "1px" || focus.color !== focus.expected) {
                        throw Error("Expected theme focus on " + control + ": " + JSON.stringify(focus));
                    }
                }
                await pressTab();
                const resultFocus = await contents.executeJavaScript(`(() => {
                    const list = document.getElementById("searchList");
                    const current = list.querySelector(".b3-list-item--focus");
                    return list.matches(":focus-visible") && getComputedStyle(list).outlineStyle === "none" &&
                        getComputedStyle(current).outlineStyle === "solid" &&
                        getComputedStyle(current).outlineColor === getComputedStyle(document.getElementById("focusColor")).color;
                })()`);
                if (!resultFocus) throw Error("Tab must highlight the current result without framing the scroll area");
                await pressTab(true);
                const released = await contents.executeJavaScript(
                    'getComputedStyle(document.querySelector("#searchList .b3-list-item--focus")).outlineStyle === "none"');
                if (!released) throw Error("Search focus remains after Shift+Tab");
                for (let i = 0; i < controls.length; i++) await pressTab(true);
                for (const action of initial.slice(0, -1).filter(button => !button.disabled).reverse()) {
                    await pressTab(true);
                    const keyboard = (await read()).find(button => button.focused);
                    if (keyboard?.id !== action.id || !keyboard.visible || keyboard.outline !== "solid") {
                        throw Error("Keyboard focus must be visible on " + action.id + ": " + JSON.stringify(keyboard));
                    }
                }
                await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", x: 0, y: 0});
                const {point, idle, selected} = await contents.executeJavaScript(`(() => {
                    const row = document.getElementById("hoverRow");
                    const rect = row.getBoundingClientRect();
                    return {
                        point: {x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2)},
                        idle: getComputedStyle(row).backgroundColor,
                        selected: getComputedStyle(row.previousElementSibling).backgroundColor
                    };
                })()`);
                await contents.debugger.sendCommand("Input.dispatchMouseEvent", {type: "mouseMoved", ...point});
                const hovered = await contents.executeJavaScript('getComputedStyle(document.getElementById("hoverRow")).backgroundColor');
                if (new Set([idle, selected, hovered]).size !== 3) {
                    throw Error("List states must have distinct backgrounds: " + JSON.stringify({idle, selected, hovered}));
                }
                await contents.executeJavaScript('document.getElementById("freeze").remove()');
                for (const motion of ["no-preference", "reduce"]) {
                    await contents.debugger.sendCommand("Emulation.setEmulatedMedia", {
                        features: [{name: "prefers-reduced-motion", value: motion}],
                    });
                    const states = await contents.executeJavaScript(`(() => {
                        const selector = ".b3-button--outline, .b3-text-field, .b3-select, .b3-switch";
                        const styles = Array.from(document.querySelectorAll(selector), element => getComputedStyle(element));
                        const thumb = getComputedStyle(document.querySelector(".b3-switch"), "::after");
                        return {thumb: thumb.transitionProperty, durations: [...styles, thumb].map(style => parseFloat(style.transitionDuration))};
                    })()`);
                    if (motion === "reduce" ? states.durations.some((ms: number) => ms > 0) :
                        !states.thumb.includes("transform") || states.durations.some((ms: number) => ms === 0)) {
                        throw Error("Unexpected control transitions for " + motion + ": " + JSON.stringify(states));
                    }
                }
                return "Settings focus passed";
            },
        });
        assert.match(output, /Settings focus passed/);
    });
}
