import * as assert from "node:assert/strict";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";

test("plugin dialog APIs use the host sheet in the mobile frontend only on opt-in", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const mobileUtilities = Object.fromEntries([
        "orientation", "visibleViewport", "mobileSheetGesture", "keyboardSheetState",
        "mobileSheetLayout", "bindBottomSheetDrag", "bindBottomSheetDialog",
    ].map(name => [name, "src/mobile/util/" + name + ".ts"]));
    const sources = browserSources({
        sheetOpen: "src/menus/sheetOpen.ts", ...mobileUtilities, dialog: "src/dialog/index.ts",
        adaptiveDialog: "src/dialog/adaptiveDialog.ts", confirmDialog: "src/dialog/confirmDialog.ts",
        inputDialog: "src/dialog/inputDialog.ts", api: "src/plugin/API.ts",
    });
    const css = compile("src/assets/scss/mobile.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (modules, css) => {
        document.head.innerHTML = "<style>" + css + "</style>";
        document.documentElement.dataset.frontend = "browser-mobile";
        document.body.innerHTML = '<div id="sidebar"></div><button id="trigger">Open</button>';
        Object.assign(window, {siyuan: {
            dialogs: [], zIndex: 1, isReady: true,
            menus: {menu: {element: document.createElement("div")}},
            mobile: {size: {isLandscape: false, portrait: {height1: innerHeight}}},
            languages: {confirm: "Confirm", cancel: "Cancel"},
        }});
        let id = 0;
        const noop = () => {};
        const fallback = {
            genUUID: () => String(++id), isAbove: () => false, moveResize: noop,
            isMobile: () => !!document.getElementById("sidebar"), isInMobileApp: () => false,
            isIOSPlatform: () => false, isIOSDevice: () => false, getTopBarHeight: () => 0, isNotCtrl: () => true,
            Constants: {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0},
            destroyDialogBlockPanels: noop, getDialogBlockPanel: noop, getAnchoredInputMask: noop,
            escapeHtml: (value: string) => value,
        };
        const loaded: Record<string, any> = {};
        for (const [name, source] of Object.entries(modules)) {
            loaded[name] = {};
            new Function("exports", "require", source)(loaded[name], (path: string) => {
                if (path === "./index" || path === "../dialog") return loaded.dialog;
                return loaded[path.split("/").at(-1)] || fallback;
            });
        }
        const api: ReturnType<typeof import("./API").getAPI> = loaded.api.getAPI();
        const sheet = (dialog: {element: HTMLElement}) => dialog.element.classList.contains("mobile-bottom-sheet-dialog");
        const until = async (condition: () => boolean, message: string) => {
            for (let attempts = 0; attempts < 60; attempts++) {
                if (condition()) return;
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            throw Error(message);
        };
        for (const dialog of [new api.Dialog({content: ""}), api.confirm("Legacy", ""),
            api.openInputDialog({title: "Legacy", value: "", onConfirm: noop})]) {
            if (sheet(dialog)) throw Error("Legacy plugin dialogs must retain regular presentation");
            dialog.destroy();
        }
        await until(() => !window.siyuan.dialogs.length, "Legacy dialogs did not close");
        const trigger = document.getElementById("trigger");
        trigger.focus();
        const custom = api.openMobileSheetDialog({content: '<div class="b3-dialog__action">' +
            '<button class="b3-button b3-button--cancel">Cancel</button><button class="b3-button b3-button--text">Save</button></div>'});
        if (!(custom instanceof api.Dialog) || !sheet(custom) ||
            !custom.element.querySelector(".mobile-sheet-action-bar .mobile-sheet-action-group .b3-button--touch.b3-button--primary")) {
            throw Error("Custom dialog did not reuse the host sheet and action styles");
        }
        const confirmation = api.confirm({title: "Confirm", text: "", mobileSheet: true});
        if (!sheet(confirmation)) throw Error("Opted-in confirmation did not use the sheet");
        confirmation.destroy();
        await until(() => !confirmation.element.isConnected, "Confirmation did not close");
        const input = api.openInputDialog({title: "Name", value: "Draft", mobileSheet: true, awaitConfirm: true,
            onConfirm: async value => value === "Draft"});
        if (!sheet(input)) throw Error("Opted-in input did not use the sheet");
        await until(() => document.activeElement === input.element.querySelector("[data-dialog-input]"), "Input was not focused");
        input.element.querySelector<HTMLButtonElement>("[data-input-confirm]").click();
        await until(() => !input.element.isConnected, "Confirmed input did not close");
        custom.destroy();
        await until(() => document.activeElement === trigger, "Closing the sheets did not restore focus");

        document.getElementById("sidebar").remove();
        document.documentElement.dataset.frontend = "browser-desktop";
        for (const dialog of [api.openMobileSheetDialog({content: "", width: "280px"}),
            api.confirm({title: "Desktop", text: "", mobileSheet: true}),
            api.openInputDialog({title: "Desktop", value: "", mobileSheet: true, onConfirm: noop})]) {
            if (sheet(dialog)) throw Error("Desktop dialog must use the regular presentation");
            dialog.destroy();
        }
        return "Plugin dialogs passed";
    }, sources, css, {width: 320, height: 640, show: false});
    assert.match(result, /Plugin dialogs passed/);
});
