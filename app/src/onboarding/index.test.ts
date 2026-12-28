import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import type {DialogCloseReason} from "../dialog/adaptiveDialog";
import type {App} from "../index";

const preprocess: (source: string, options: {MOBILE: boolean}) => string = require("ifdef-loader/preprocessor").parse;
const source = readFileSync("src/onboarding/index.ts", "utf8");

const setup = ({mobile = true, documentImportExport = true, chooseAppearance = false, activeProfile = "full", newUser = true,
    readonly = false, isPublish = false} = {}) => {
    const config = {readonly, onboarding: {newUser, dismissed: false, state: "completed", documentID: "doc", notebookID: "box", chooseAppearance},
        appearance: {entryVisibility: {active: activeProfile}}};
    const app = {} as App;
    const events = new EventTarget();
    const window = Object.assign(events, {
        siyuan: {config, user: false, isPublish, languages: {onboardingWelcome: "Welcome", onboardingDescription: "First notebook", close: "Close",
            onboardingAppearance: "Choose your interface", onboardingAppearanceTip: "Change this later",
            onboardingStart: "Get started", entrySimple: "Simple", entryFull: "Full"}},
        setTimeout: (callback: () => void) => callback(),
    });
    const entries: string[] = [];
    const dialogs: DialogFixture[] = [];
    let desktopCard: Surface;
    let finishDocument: (opened: boolean) => void;
    let returnFromSettings: () => void;
    let finishImport: () => void;
    let finishAppearanceSave: (saved: boolean) => void;
    class Surface {
        dataset: Record<string, string> = {};
        className = "";
        innerHTML = "";
        error = {hidden: true};
        current = {textContent: ""};
        pressed: Record<string, string> = {};
        details = {open: true, querySelector: (selector: string) => selector === "summary" ? {focus() {}} : this.current};
        options = ["simple", "full"].map(profile => ({
            dataset: {type: "appearance", profile},
            closest: (): typeof this.appearance => this.appearance,
            setAttribute: (_key: string, value: string) => { this.pressed[profile] = value; },
        }));
        appearance = {disabled: false, querySelector: () => this.error, closest: () => this.details,
            querySelectorAll: (): typeof this.options => this.options};
        querySelector(): null { return null; }
        private listener: (event: {target: {closest: () => {
            dataset: {type: string, profile?: string}, closest: () => typeof this.appearance,
        }}}) => void;
        addEventListener(_name: string, listener: typeof this.listener) { this.listener = listener; }
        click(type: string, profile?: string) {
            this.listener({target: {closest: () => type === "appearance" ? this.options.find(item => item.dataset.profile === profile) :
                {dataset: {type, profile}, closest: () => this.appearance}}});
        }
        remove() { desktopCard = undefined; }
    }
    class DialogFixture {
        element = new Surface();
        private closeOptions: IObject;
        constructor(public options: {title: string; content: string; destroyCallback: (options?: IObject) => void}) {
            dialogs.push(this);
        }
        async requestClose(reason: DialogCloseReason, options?: IObject) {
            entries.push(reason);
            this.destroy(options);
            return true;
        }
        destroy(options?: IObject) {
            this.element.dataset.dialogClosing = "true";
            this.closeOptions = options;
        }
        finishClose() {
            dialogs.splice(dialogs.indexOf(this), 1);
            this.options.destroyCallback(this.closeOptions);
        }
    }
    const document = {
        createElement: () => new Surface(),
        body: {append: (element: Surface) => { desktopCard = element; }},
        querySelector: (selector: string) => selector === ".onboarding" ? desktopCard : undefined,
    };
    const dependencies = {
        Constants: {CB_GET_CONTEXT: "context", CB_GET_FOCUSFIRST: "focus"}, AdaptiveDialog: DialogFixture,
        ENTRY_PROFILE_SIMPLE: "simple", ENTRY_PROFILE_FULL: "full",
        config: {set: (path: string, profile: string) => {
            entries.push(`${path}=${profile}`);
            return new Promise<void>((resolve, reject) => {
                finishAppearanceSave = saved => {
                    if (saved) {
                        config.appearance.entryVisibility.active = profile;
                        resolve();
                    } else {
                        reject(new Error("save failed"));
                    }
                };
            });
        }},
        fetchPost: (url: string) => entries.push(url), getHostCapabilities: () => ({documentImportExport}),
        isPaidUser: () => window.siyuan.user, getAllTabs: (): [] => [], parseUriInfo: () => ({}),
        openFileById: async ({id}: {id: string}) => { entries.push(id); },
        openMobileFileById: (_app: App, id: string) => new Promise<boolean>(resolve => {
            entries.push(id);
            finishDocument = resolve;
        }),
        openDataMigration: (options: {notebookID: string; onContentImportComplete: () => void}) => {
            entries.push(options.notebookID);
            finishImport = options.onContentImportComplete;
        },
        openMobileSetting: (_app: App, tab: string, back: () => void) => {
            assert.equal(dialogs.length, 0);
            entries.push(tab);
            returnFromSettings = back;
        },
        closeModel: () => entries.push("close model"), mountHelp: () => entries.push("guide"),
        syncGuide: (_app: App, openSettings: () => void) => { entries.push("sync guide"); openSettings?.(); },
    };
    const api = {} as typeof import("./index");
    const script = transpileModule(preprocess(source, {MOBILE: mobile}), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    runInNewContext(script, {exports: api, require: () => dependencies, window, document, console});
    const tick = () => new Promise<void>(resolve => setImmediate(resolve));
    return {api, app, config, entries, dialogs, window, tick, card: () => desktopCard,
        openInitial: async () => { api.openMobileOnboarding(app); finishDocument(true); await tick(); },
        openAppearance: async () => {
            if (mobile) {
                api.openMobileOnboarding(app);
                finishDocument(true);
                await tick();
                return {surface: dialogs[0].element, html: dialogs[0].options.content};
            }
            api.openDesktopOnboarding(app);
            return {surface: desktopCard, html: desktopCard.innerHTML};
        },
        finishAppearance: (saved: boolean) => finishAppearanceSave(saved),
        completeDocument: () => finishDocument(true), back: () => returnFromSettings(), importDone: () => finishImport()};
};

test("mobile onboarding waits for the first document and remembers closing the sheet once", async () => {
    for (const reason of ["drag", "back", "scrim", "cancel"] as const) {
        const f = setup();
        assert.equal(f.api.openMobileOnboarding(f.app), true);
        assert.equal(f.api.openMobileOnboarding(f.app), true);
        assert.equal(f.dialogs.length, 0);
        assert.deepEqual(f.entries, ["doc"]);
        f.completeDocument();
        await f.tick();
        const dialog = f.dialogs[0];
        assert.match(dialog.options.title, /Welcome/);
        assert.match(dialog.options.content, /b3-dialog__content/);
        if (reason === "cancel") dialog.element.click("close");
        else await dialog.requestClose(reason);
        dialog.finishClose();
        assert.equal(f.config.onboarding.dismissed, true);
        assert.equal(f.entries.filter(entry => entry === "/api/system/dismissOnboarding").length, 1);
        assert.equal(f.api.openMobileOnboarding(f.app), false);
    }
});

test("mobile onboarding hands Back to Settings and resumes until sync succeeds", async () => {
    const f = setup();
    await f.openInitial();
    const first = f.dialogs[0];
    first.element.click("sync");
    first.finishClose();
    assert.deepEqual(f.entries, ["doc", "programmatic", "sync"]);
    assert.equal(f.config.onboarding.dismissed, false);
    assert.equal(f.api.openMobileOnboarding(f.app), true);
    assert.equal(f.dialogs.length, 0);
    f.back();
    const second = f.dialogs[0];
    assert.notEqual(second, first);
    assert.equal(f.entries.filter(entry => entry === "doc").length, 1);
    second.element.click("sync");
    second.finishClose();
    f.window.siyuan.user = true;
    f.window.dispatchEvent(new Event("siyuan-login-success"));
    assert.equal(f.entries.filter(entry => entry === "sync guide").length, 1);
    f.window.dispatchEvent(new Event("siyuan-sync-success"));
    f.back();
    assert.equal(f.dialogs.length, 0);
    assert.equal(f.entries.filter(entry => entry === "/api/system/dismissOnboarding").length, 1);
});

test("onboarding keeps the import and guide actions and the desktop welcome card", async () => {
    const mobile = setup();
    await mobile.openInitial();
    const dialog = mobile.dialogs[0];
    assert.match(dialog.options.content, /data-type="import"/);
    dialog.element.click("import");
    assert.deepEqual(mobile.entries, ["doc", "box"]);
    assert.equal(mobile.config.onboarding.dismissed, false);
    mobile.importDone();
    dialog.finishClose();
    assert.equal(mobile.entries.filter(entry => entry === "/api/system/dismissOnboarding").length, 1);

    const restricted = setup({documentImportExport: false});
    await restricted.openInitial();
    assert.doesNotMatch(restricted.dialogs[0].options.content, /data-type="import"/);

    const desktop = setup({mobile: false});
    desktop.api.openDesktopOnboarding(desktop.app);
    assert.equal(desktop.card().className, "onboarding");
    assert.equal(desktop.dialogs.length, 0);
    desktop.card().click("guide");
    assert.deepEqual(desktop.entries, ["doc", "guide", "/api/system/dismissOnboarding"]);
});

test("onboarding puts sync first and returns from a profile change without closing", async () => {
    for (const mobile of [false, true]) {
        const f = setup({mobile, chooseAppearance: true});
        const {html, surface} = await f.openAppearance();
        assert.match(html, /data-profile="simple"/);
        assert.match(html, /data-profile="full"/);
        assert.match(html, /Get started/);
        assert.match(html, /data-type="sync"[\s\S]*data-type="import"[\s\S]*data-type="guide"[\s\S]*<details class="onboarding__appearance">/);
        assert.match(html, /data-profile="full" aria-pressed="true"/);
        assert.match(html, /class="onboarding__current">Full</);
        surface.click("appearance", "simple");
        surface.click("appearance", "full");
        assert.equal(surface.appearance.disabled, true);
        assert.deepEqual(f.entries, ["doc", "appearance.entryVisibility.active=simple"]);
        assert.equal(f.config.onboarding.dismissed, false);
        f.finishAppearance(true);
        await f.tick();
        assert.equal(f.config.appearance.entryVisibility.active, "simple");
        assert.equal(f.config.onboarding.dismissed, false);
        assert.equal(surface.details.open, false);
        assert.equal(surface.current.textContent, "Simple");
        assert.deepEqual(surface.pressed, {simple: "true", full: "false"});
        assert.equal(surface.appearance.disabled, false);
        surface.click("close");
        assert.deepEqual(f.entries, ["doc", "appearance.entryVisibility.active=simple", "/api/system/dismissOnboarding"]);
    }
});

test("starting directly or reselecting the current profile does not write settings", async () => {
    for (const mobile of [false, true]) {
        for (const action of ["close", "appearance"]) {
            const f = setup({mobile, chooseAppearance: true});
            const {surface} = await f.openAppearance();
            if (action === "appearance") {
                surface.click(action, "full");
                assert.equal(surface.details.open, false);
                assert.equal(f.config.onboarding.dismissed, false);
            }
            surface.click("close");
            assert.equal(f.config.appearance.entryVisibility.active, "full");
            assert.equal(f.config.onboarding.dismissed, true);
            assert.deepEqual(f.entries, ["doc", "/api/system/dismissOnboarding"]);
        }
    }
});

test("mobile onboarding keeps the chosen profile after visiting sync settings", async () => {
    const f = setup({chooseAppearance: true, activeProfile: "simple"});
    const {html, surface} = await f.openAppearance();
    assert.match(html, /data-profile="simple" aria-pressed="true"/);
    surface.click("appearance", "full");
    f.finishAppearance(true);
    await f.tick();
    assert.equal(surface.current.textContent, "Full");
    surface.click("sync");
    f.dialogs[0].finishClose();
    f.back();
    assert.match(f.dialogs[0].options.content, /data-profile="full" aria-pressed="true"/);
    assert.equal(f.config.onboarding.dismissed, false);
    assert.deepEqual(f.entries, ["doc", "appearance.entryVisibility.active=full", "programmatic", "sync", "close model"]);
});

test("a failed appearance save leaves the selection open and can be retried", async () => {
    const f = setup({mobile: false, chooseAppearance: true});
    const {surface} = await f.openAppearance();
    surface.click("appearance", "simple");
    f.finishAppearance(false);
    await f.tick();
    assert.equal(surface.error.hidden, false);
    assert.equal(surface.appearance.disabled, false);
    assert.equal(f.config.onboarding.dismissed, false);
    surface.click("appearance", "simple");
    f.finishAppearance(true);
    await f.tick();
    assert.equal(f.config.onboarding.dismissed, false);
    assert.equal(surface.details.open, false);
    assert.equal(surface.error.hidden, true);
});

test("the welcome actions stay available without offering appearance on existing or restricted workspaces", async () => {
    for (const options of [{chooseAppearance: false}, {chooseAppearance: true, readonly: true}, {chooseAppearance: true, isPublish: true}]) {
        for (const mobile of [false, true]) {
            const f = setup({...options, mobile});
            const {html} = await f.openAppearance();
            assert.doesNotMatch(html, /data-type="appearance"/);
            assert.match(html, /data-type="guide"/);
        }
    }
    const f = setup({mobile: false, newUser: false});
    f.api.openDesktopOnboarding(f.app);
    assert.equal(f.card(), undefined);
});
