import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {ModuleKind, transpileModule} from "../testSupport/typescript.mjs";

const source = transpileModule(readFileSync(new URL("./adaptiveWindowLayout.ts", import.meta.url), "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS},
}).outputText;

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

const setup = (options: {harmony?: boolean; layout?: "desktop" | "mobile"; override?: boolean; failSave?: boolean; href?: string} = {}) => {
    const events: string[] = [];
    const layout = options.layout ?? "mobile";
    const attribute = options.harmony ? "data-harmony-window-layout" : "data-android-foldable-layout";
    let target = "";
    const root = {getAttribute: (name: string) => name === attribute ? target : null};
    let onLayoutChanged: () => void;
    let save: () => Promise<boolean> = async () => !options.failSave;
    const window = {
        JSAndroid: options.harmony ? undefined : {},
        JSHarmony: options.harmony ? {} : undefined,
        siyuan: {dialogs: [] as unknown[], languages: {settingsPendingSaveError: "save failed"}},
        location: {
            href: options.href ?? `http://127.0.0.1:6806/stage/build/${layout}/`,
            origin: "http://127.0.0.1:6806",
            replace: (url: URL) => events.push(url.toString()),
        },
        history: {replaceState: (_state: unknown, _title: string, url: URL) => events.push(url.toString())},
    };
    const document = {documentElement: root, addEventListener: (): void => {}};
    class MutationObserver {
        constructor(callback: () => void) { onLayoutChanged = callback; }
        observe(element: unknown, config: MutationObserverInit) {
            assert.equal(element, root);
            assert.deepEqual(config.attributeFilter, [attribute]);
        }
        disconnect() {}
    }
    const dependencies = {
        "../dialog/message": {showMessage: () => events.push("save failed")},
        "../layout/getAll": {getAllEditor: () => [{
            isUploading: () => false,
            protyle: {wysiwyg: {}},
            flushPendingTransactions: () => events.push("flush editor"),
        }]},
        "../protyle/util/editorSave": {
            getEditorSaveFailureVersion: () => 0,
            flushPendingEditorSaves: () => events.push("confirm editor save"),
        },
        "./cookie": {desktopModeCookie: {hasOverride: () => !!options.override}},
    };
    const exports = {} as typeof import("./adaptiveWindowLayout");
    new Function("exports", "require", "window", "document", "MutationObserver", "HTMLElement", "console", source)(
        exports, (name: keyof typeof dependencies) => dependencies[name], window, document, MutationObserver, class {},
        {warn: (): void => {}},
    );
    exports.watchAdaptiveWindowLayout(layout, () => "20261211000000-abcdefg", () => save());
    return {
        events,
        setLayout: (layout: string) => {
            target = layout;
            onLayoutChanged();
        },
        setSave: (callback: () => Promise<boolean>) => { save = callback; },
    };
};

test("Android foldable layout saves edits before reopening the current document", async () => {
    const app = setup();
    let finishSave: (saved: boolean) => void;
    app.setSave(() => new Promise<boolean>(resolve => { finishSave = resolve; }));
    app.setLayout("desktop");
    await settle();
    assert.deepEqual(app.events, ["flush editor", "confirm editor save"]);
    finishSave(true);
    await settle();
    const destination = new URL(app.events[2]);
    assert.equal(destination.pathname, "/stage/build/desktop/");
    assert.equal(destination.searchParams.get("url"), "siyuan://blocks/20261211000000-abcdefg");
    assert.equal(destination.searchParams.get("androidFoldableLayout"), "1");
});

test("Android foldable layout respects the manual preference and keeps failed saves open", async () => {
    const manual = setup({override: true});
    const failed = setup({failSave: true});
    manual.setLayout("desktop");
    failed.setLayout("desktop");
    await settle();
    assert.deepEqual(manual.events, []);
    assert.deepEqual(failed.events, ["flush editor", "confirm editor save", "save failed"]);
});

test("Android foldable layout reopens the document on the cover screen", async () => {
    const app = setup({layout: "desktop"});
    app.setLayout("mobile");
    await settle();
    const destination = new URL(app.events[2]);
    assert.equal(destination.pathname, "/stage/build/mobile/");
    assert.equal(destination.searchParams.get("url"), "siyuan://blocks/20261211000000-abcdefg");
});

test("Android foldable layout stays on the current page if folded back before saving completes", async () => {
    const app = setup();
    let finishSave: (saved: boolean) => void;
    app.setSave(() => new Promise<boolean>(resolve => { finishSave = resolve; }));
    app.setLayout("desktop");
    await settle();
    app.setLayout("mobile");
    finishSave(true);
    await settle();
    assert.deepEqual(app.events, ["flush editor", "confirm editor save"]);
});

test("Android foldable layout removes the one-time document link after startup", () => {
    const app = setup({href: "http://127.0.0.1:6806/stage/build/mobile/?androidFoldableLayout=1&url=siyuan%3A%2F%2Fblocks%2Fdoc"});
    assert.deepEqual(app.events, ["http://127.0.0.1:6806/stage/build/mobile/"]);
});

test("Harmony tablet reopens the same document in both layouts and clears the transition URL", async () => {
    for (const layout of ["desktop", "mobile"] as const) {
        const target = layout === "mobile" ? "desktop" : "mobile";
        const app = setup({harmony: true, layout});
        app.setLayout(target);
        await settle();
        assert.deepEqual(app.events.slice(0, 2), ["flush editor", "confirm editor save"]);
        const href = app.events[2];
        const destination = new URL(href);
        assert.equal(destination.pathname, `/stage/build/${target}/`);
        assert.equal(destination.searchParams.get("harmonyWindowLayout"), "1");
        assert.equal(destination.searchParams.get("url"), "siyuan://blocks/20261211000000-abcdefg");
        assert.deepEqual(setup({harmony: true, layout: target, href}).events, [destination.origin + destination.pathname]);
    }
});

test("Harmony tablet retains manual layouts, failed saves and a window restored during save", async () => {
    const manual = setup({harmony: true, override: true});
    const failed = setup({harmony: true, failSave: true});
    const restored = setup({harmony: true});
    manual.setLayout("desktop");
    failed.setLayout("desktop");
    restored.setLayout("desktop");
    restored.setLayout("mobile");
    await settle();
    assert.deepEqual(manual.events, []);
    assert.deepEqual(failed.events, ["flush editor", "confirm editor save", "save failed"]);
    assert.deepEqual(restored.events, ["flush editor", "confirm editor save"]);
});
