import * as assert from "node:assert/strict";
import test from "node:test";
import {join} from "node:path";
import {readFileSync} from "node:fs";
import {compile} from "sass";
import {browserSources, canRunBrowser, runBrowserCase} from "./test/browser";

const browserCases = async (sources: Record<string, string>, css: string) => {
    document.documentElement.lang = "en";
    const equal = (actual: unknown, expected: unknown, message = "") => {
        if (actual !== expected) { throw new Error(`${message}: ${String(actual)} !== ${String(expected)}`); }
    };
    const ok = (value: unknown, message: string) => { if (!value) { throw new Error(message); } };
    const style = document.createElement("style"); style.textContent = css; document.head.append(style);
    document.documentElement.dataset.frontend = "browser-mobile";
    const sidebar = document.createElement("div"); sidebar.id = "sidebar"; document.body.append(sidebar);
    const modules: Record<string, any> = {};
    let uuid = 0;
    const fallback = {genUUID: () => String(++uuid), getZIndex: () => 0, isAbove: () => false,
        isMobile: () => true, isInMobileApp: () => false, isIOSPlatform: () => false, isNotCtrl: () => true, moveResize() {},
        Constants: {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0}, destroyDialogBlockPanels() {}, getDialogBlockPanel() {},
        getAnchoredInputMask() {}, callMobileAppShowKeyboard() {}, showMessage() {}, getEventName: () => "click",
        updateHotkeyTip: (value: string) => value, escapeAttr: (value: string) => value, applyMenuEntryVisibility() {},
        setPopoverMenuOpen() {}, activeBlur() {}, getTopBarHeight: () => 0, isScrollAboveMenu: () => false,
        electronUndo() {}, forEachPluginSubscriber() {}};
    const load = (name: string, deps: Record<string, unknown> = {}) => {
        const exports = modules[name] ||= {};
        new Function("exports", "require", sources[name])(exports, (path: string) => deps[path] || modules[path.split("/").at(-1)] || fallback);
        return exports;
    };
    const common = document.createElement("div"); common.className = "b3-menu fn__none";
    common.innerHTML = '<div class="b3-menu__title"><span class="b3-menu__label"></span></div><div class="b3-menu__items"></div>';
    document.body.append(common);
    const languages = {date: "Date", datePickerTime: "Time", month: "Month", year: "Year", previous: "Previous", next: "Next",
        calendarToday: "Today", clear: "Clear", confirm: "Confirm", cancel: "Cancel", invalid: "Invalid"};
    (window as any).siyuan = {dialogs: [], zIndex: 10, languages, config: {}, isReady: true,
        mobile: {size: {isLandscape: false, portrait: {height1: 900}, landscape: {height1: 900}}},
        menus: {}};
    ["overlayOwnership", "dialog", "model", "yearInput", "field", "menuPosition", "position", "runtime", "owners", "sheetOpen", "mobileSheetGesture",
        "visibleViewport", "orientation", "keyboardSheetState", "mobileSheetLayout", "bindBottomSheetDrag", "bindBottomSheetDialog"].forEach(name => load(name));
    ["menuGroup", "sheetActions", "hasClosest"].forEach(name => load(name));
    const realMenu = load("realMenu", {"../config/entryVisibility/runtime": fallback});
    (window as any).siyuan.menus.menu = new realMenu.Menu(common);
    const {AdaptiveDialog} = load("adaptiveDialog", {"./index": modules.dialog});
    modules.panel = {registerDatePickerWindow() {}}; modules.index = {};
    load("binding"); const api = load("index");
    modules.runtime.registerDatePickerRuntime(document, (options: unknown) => new AdaptiveDialog(options), () => languages);
    const {Menu} = load("pluginMenu", {"../menus/Menu": realMenu});
    const nativeSelect = load("nativeSelect", {"../../plugin/Menu": {Menu}, "../../util/escape": {escapeHtml: (value: string) => value}});
    nativeSelect.initMobileSelect();
    const tick = () => new Promise<void>(resolve => setTimeout(resolve, 80));
    const waitForSheet = async (element: HTMLElement) => {
        const panel = element.querySelector<HTMLElement>(".b3-dialog__container");
        const deadline = performance.now() + 5000;
        while (panel.style.visibility === "hidden" && performance.now() < deadline) {
            await tick();
        }
        equal(panel.style.visibility, "", "real mobile sheet becomes visible");
    };
    const trigger = document.createElement("button"); document.body.append(trigger);
    let parentClosed = 0;
    const parent = new Menu(undefined, () => parentClosed++, true);
    const input = document.createElement("input"); input.type = "datetime-local"; input.value = "2024-02-28T13:00";
    parent.element.lastElementChild.append(input); parent.open({target: trigger});
    const binding = api.bindDatePicker(input);
    binding.open();
    const dialog = (window as any).siyuan.dialogs.at(-1);
    const root = dialog.element as HTMLElement;
    equal(root.querySelector<HTMLElement>(".b3-dialog__container").style.visibility, "hidden", "real mobile sheet starts hidden");
    await waitForSheet(root);
    equal(getComputedStyle(root.querySelector(".b3-dialog__header")).display, "none", "Mobile picker has no default title bar");
    equal(root.querySelector('[role="dialog"]').getAttribute("aria-label"), "Date", "Untitled mobile sheet keeps an accessible name");
    ok(root.querySelector(".b3-menu__title--root"), "Mobile sheet keeps its independent drag handle");
    ok(root.querySelector('[data-action="cancel"].b3-button--secondary'), "Mobile cancel keeps its secondary style");
    ok(root.querySelector('[data-action="confirm"].b3-button--primary.b3-button--touch'), "Mobile confirm keeps its primary touch style");
    equal((document.activeElement as HTMLElement).dataset.date, "2024-02-28", "mobile focus waits for the sheet");
    const time = root.querySelectorAll<HTMLInputElement>(".date-picker__fields input")[1];
    time.click(); equal(parentClosed, 0, "window capturing menu dismissal respects the picker");
    root.querySelector<HTMLButtonElement>(".date-picker__month-toggle").click();
    const year = root.querySelector<HTMLInputElement>(".date-picker__year");
    year.dispatchEvent(new CompositionEvent("compositionstart"));
    ok(root.querySelector<HTMLButtonElement>('[data-action="confirm"]').disabled, "Year composition disables confirmation");
    const composingEscape = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
    year.dispatchEvent(composingEscape);
    equal(composingEscape.defaultPrevented, false, "Unmarked Escape keeps native IME handling");
    equal(root.dataset.dialogClosing, undefined, "Unmarked IME Escape does not reach mobile sheet dismissal");
    equal(root.querySelector(".date-picker__month-toggle").getAttribute("aria-expanded"), "true", "IME Escape preserves month editing");
    year.dispatchEvent(new CompositionEvent("compositionend"));
    equal(root.querySelector<HTMLButtonElement>('[data-action="confirm"]').disabled, false, "Finishing year composition restores confirmation");
    root.querySelector<HTMLButtonElement>('[data-month="3"]').click();
    equal((document.activeElement as HTMLElement).dataset.date, "2024-03-28", "Picking a month focuses the date in the mobile sheet");
    equal(nativeSelect.getMobileSelectMenuElement(), undefined, "Month picking stays within the date picker");
    const appendSelect = (picker: HTMLElement) => {
        const select = document.createElement("select"); select.className = "b3-select";
        select.innerHTML = '<option value="a">A</option><option value="b">B</option><option value="c">C</option>';
        picker.querySelector(".date-picker__fields").append(select);
        return select;
    };
    const select = appendSelect(root); select.click();
    const menu = nativeSelect.getMobileSelectMenuElement() as HTMLElement;
    ok(menu && menu !== common, "native select creates an independent derived menu");
    equal(parentClosed, 0);
    equal(modules.overlayOwnership.getMenuOwnerElement(select), parent.element);
    const tab = (shiftKey = false) => {
        const event = new KeyboardEvent("keydown", {key: "Tab", shiftKey, bubbles: true, cancelable: true});
        document.activeElement.dispatchEvent(event);
        return event;
    };
    const choices = Array.from(menu.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex], [contenteditable]"))
        .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length &&
            getComputedStyle(element).visibility === "visible");
    const middle = choices.find(button => button.textContent.trim() === "B");
    middle.focus();
    equal(tab().defaultPrevented, false, "Tab inside the select menu keeps native traversal");
    equal(document.activeElement, middle, "Tab does not steal option focus");
    equal(tab(true).defaultPrevented, false, "Shift+Tab inside the select menu keeps native traversal");
    choices.at(-1).focus(); equal(document.activeElement, choices.at(-1), "last choice receives focus");
    equal(tab().defaultPrevented, true, "Tab wraps at select menu end");
    equal(document.activeElement, choices[0], "select menu wraps to its first choice");
    equal(tab(true).defaultPrevented, true, "Shift+Tab wraps at select menu start");
    equal(document.activeElement, choices.at(-1), "select menu wraps to its last choice");
    middle.click(); await tick();
    equal(select.value, "b"); equal(parentClosed, 0); ok(root.isConnected, "a nested choice preserves the picker");
    equal(input.value, "2024-02-28T13:00", "month navigation does not commit a date");
    tab(); ok(root.contains(document.activeElement), "Tab after select menu close returns to the current picker");
    select.click(); const pendingChild = nativeSelect.getMobileSelectMenuElement() as HTMLElement;
    await dialog.requestClose("back"); await tick();
    ok(!root.isConnected && !pendingChild.isConnected, "closing picker cleans its nested select menu");
    equal(parentClosed, 0, "back only closes the date picker");
    binding.open();
    const closingPicker = (window as any).siyuan.dialogs.at(-1).element as HTMLElement;
    await waitForSheet(closingPicker);
    appendSelect(closingPicker).click();
    const closingSelect = nativeSelect.getMobileSelectMenuElement() as HTMLElement;
    parent.close(); await tick();
    equal(parentClosed, 1); ok(!closingPicker.isConnected && !closingSelect.isConnected, "closing the parent cleans both descendants");

    const owner = document.createElement("button"); const overlay = document.createElement("div");
    const nested = document.createElement("div"); document.body.append(owner, overlay, nested);
    let closed = 0;
    const release = modules.overlayOwnership.registerMenuOverlay(owner, overlay, () => closed++);
    modules.overlayOwnership.registerMenuOverlay(overlay, nested, () => closed++);
    ok(modules.overlayOwnership.isMenuOverlayTarget(owner, nested), "nested ownership follows only registered relations");
    let rejected = false;
    try { modules.overlayOwnership.registerMenuOverlay(nested, owner, () => {}); } catch { rejected = true; }
    ok(rejected, "cycles are rejected");
    const other = document.implementation.createHTMLDocument("other"); const foreign = other.createElement("div"); other.body.append(foreign);
    rejected = false;
    try { modules.overlayOwnership.registerMenuOverlay(owner, foreign, () => {}); } catch { rejected = true; }
    ok(rejected, "cross-document owners are rejected");
    modules.overlayOwnership.closeMenuOverlays(owner); equal(closed, 2, "all derived layers close synchronously");
    release(); ok(!modules.overlayOwnership.isMenuOverlayTarget(owner, nested), "release removes containment");
    return "Nested date picker and mobile host passed";
};

test("date picker uses the real mobile sheet and preserves nested menu ownership", {timeout: 45000, skip: !canRunBrowser}, async () => {
    const files = Object.fromEntries(["model", "yearInput", "field", "runtime", "owners", "binding", "position", "index"].map(name => [name, join(__dirname, name + ".ts")]));
    const mobile = Object.fromEntries(["mobileSheetGesture", "visibleViewport", "orientation", "keyboardSheetState", "mobileSheetLayout",
        "bindBottomSheetDrag", "bindBottomSheetDialog", "nativeSelect"].map(name => [name, join(__dirname, "../mobile/util", name + ".ts")]));
    const sources = browserSources({...files, menuPosition: join(__dirname, "../menus/menuPosition.ts"), ...mobile, realMenu: join(__dirname, "../menus/Menu.ts"),
        menuGroup: join(__dirname, "../menus/menuGroup.ts"), sheetActions: join(__dirname, "../menus/sheetActions.ts"),
        hasClosest: join(__dirname, "../protyle/util/hasClosest.ts"), dialog: join(__dirname, "../dialog/index.ts"),
        adaptiveDialog: join(__dirname, "../dialog/adaptiveDialog.ts"), pluginMenu: join(__dirname, "../plugin/Menu.ts"),
        overlayOwnership: join(__dirname, "../menus/overlayOwnership.ts"), sheetOpen: join(__dirname, "../menus/sheetOpen.ts")});
    const css = compile(join(__dirname, "../assets/scss/mobile.scss"), {logger: {warn() {}}}).css;
    const theme = readFileSync(join(__dirname, "../../appearance/themes/daylight/theme.css"), "utf8");
    assert.match(await runBrowserCase(browserCases, sources, theme + css, {width: 320}), /Nested date picker and mobile host passed/);
});
