import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {ModuleKind, transpileModule} from "typescript";

const source = transpileModule(readFileSync(new URL("./androidFoldableLayout.ts", import.meta.url), "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS},
}).outputText;

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

const setup = (options: {layout?: "desktop" | "mobile"; override?: boolean; failSave?: boolean; href?: string} = {}) => {
    const events: string[] = [];
    const layout = options.layout ?? "mobile";
    const root = {dataset: {androidFoldableLayout: ""}};
    let onLayoutChanged: () => void;
    let save: () => Promise<boolean> = async () => !options.failSave;
    const window = {
        JSAndroid: {},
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
        observe() {}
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
    const exports = {} as typeof import("./androidFoldableLayout");
    new Function("exports", "require", "window", "document", "MutationObserver", "HTMLElement", "console", source)(
        exports, (name: keyof typeof dependencies) => dependencies[name], window, document, MutationObserver, class {},
        {warn: (): void => {}},
    );
    exports.watchAndroidFoldableLayout(layout, () => "20261211000000-abcdefg", () => save());
    return {
        events,
        setLayout: (layout: string) => {
            root.dataset.androidFoldableLayout = layout;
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
