import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import type {App} from "../index";
import type {IFlashcardV2RenderModel, IFlashcardV2SourceReference} from "./flashcardV2Render";

const source = transpileModule(readFileSync("src/card/flashcardV2InlineEditor.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

test("inline edits use review padding and keep the document title separate from body padding", () => {
    const paddingSource = readFileSync("src/protyle/ui/initUI.ts", "utf8");
    const start = paddingSource.indexOf("export const setPadding =");
    const end = paddingSource.indexOf("    let paddingLeft", start);
    const script = transpileModule(paddingSource.slice(start, end).replace("export const", "const") +
        "\nreturn {padding, responsivePadding};\n};\nsetPadding(protyle);",
    {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const styles = readFileSync("src/assets/scss/business/_card.scss", "utf8");
    assert.match(styles, /\.card__v2-inline-layout \{\s*padding-left: var\(--card-inline-padding-left\);\s*padding-right: var\(--card-inline-padding-right\);/);
    const cssValue = (name: string) => styles.match(new RegExp(name + ": ([0-9]+)px;"))[1];
    const getPadding = () => ({left: 180, right: 180, top: 16, bottom: 16});
    for (const [isInline, title, top] of [[true, false, 16], [true, false, 27], [true, true, 27], [false, false, 27]] as const) {
        const result = runInNewContext(script, {
            protyle: {
                options: {action: [], render: {title}}, element: {parentElement: {matches: () => isInline}},
                preview: {updatePadding() {}}, contentElement: {dataset: {paddingMode: "responsive"}},
            },
            Constants: {CB_GET_HISTORY: "history"},
            getComputedStyle: () => ({getPropertyValue: (name: string) => name === "--card-inline-padding-top" ? top + "px" : cssValue(name)}),
            getPadding,
        }) as {padding: ReturnType<typeof getPadding>, responsivePadding: boolean};
        assert.deepEqual({...result.padding}, isInline ? {left: 24, right: 16, top: title ? 0 : top, bottom: 16} : getPadding());
        assert.equal(result.responsivePadding, !isInline);
    }
});

class ElementFixture {
    readonly classes = new Set<string>();
    readonly classList = {toggle: (name: string, enabled: boolean) => enabled ? this.classes.add(name) : this.classes.delete(name)};
    readonly children = new Map<string, ElementFixture>();
    dataset: Record<string, string> = {};
    blocked = false;
    inert = false;
    disabled = false;
    onclick: () => void;
    parentElement?: ElementFixture;
    attrs = new Map<string, string>();
    style = {setProperty: (name: string, value: string) => this.attrs.set(name, value)};
    setAttribute(name: string, value: string) { this.attrs.set(name, value); }
    focus() {}
    appendChild(child: ElementFixture) { child.parentElement = this; this.children.set("child", child); }
    remove() { this.parentElement = undefined; }
    querySelector(selector: string) { return this.children.get(selector); }
    querySelectorAll() { return this.children.values(); }
    contains(target: ElementFixture) { return this === target || [...this.children.values()].includes(target); }
    closest() { return this.blocked ? this : null; }
}

const createFixture = () => {
    const calls: string[] = [];
    const surface = new ElementFixture();
    const host = new ElementFixture();
    const mount = new ElementFixture();
    const actions = new ElementFixture();
    const cover = new ElementFixture();
    const header = new ElementFixture();
    const meta = new ElementFixture();
    const info = new ElementFixture();
    const resumeButton = new ElementFixture();
    surface.children.set("[data-flashcard-inline-editor]", host);
    surface.children.set("[data-flashcard-inline-actions]", actions);
    surface.children.set("[data-flashcard-face]", cover);
    surface.children.set(".card__v2-session-header", header);
    surface.children.set(".card__v2-session-meta", meta);
    surface.children.set("[data-flashcard-info]", info);
    actions.children.set('[data-type="resume-review"]', resumeButton);
    const container = new ElementFixture();
    container.children.set(".card__v2-session", surface);
    let flush: () => Promise<void>;
    let selected = false;
    let uploaded = false;
    let openChild = false;
    let ready: () => void;
    class Protyle {
        readonly protyle = {};
        constructor(_app: unknown, _mount: unknown, options: {blockId: string, after: () => void}) {
            ready = options.after;
            calls.push(`open:${options.blockId}`);
        }
        isUploading() { return uploaded; }
        destroy() { calls.push("destroy"); }
    }
    const moduleExports = {} as typeof import("./flashcardV2InlineEditor");
    const deps: Record<string, object> = {
        "../constants": {Constants: {}},
        "../dialog/message": {showMessage: (message: string) => calls.push(message)},
        "../mobile/util/secondaryEditors": {
            flushMobileSecondaryEditor: () => { calls.push("mobile-save"); return flush(); },
            flushSecondaryEditorSave: () => { calls.push("desktop-save"); return flush(); },
            registerMobileSecondaryEditor: () => calls.push("mobile-register"),
        },
        "../protyle": {Protyle},
        "../protyle/render/av/editorSession": {hasAVEditorSession: () => openChild},
        "../protyle/util/editorSave": {registerEditorSave: () => ({dispose: () => calls.push("dispose-save")})},
        "./flashcardV2Form": {bindFlashcardV2EditorSaveKey: () => () => { calls.push("unbind-save-key"); }},
    };
    runInNewContext(source, {
        exports: moduleExports,
        require: (path: string) => deps[path],
        Element: ElementFixture,
        document: {createElement: () => mount},
        getComputedStyle: () => ({paddingTop: "27px"}),
        console: {error() {}},
        window: {getSelection: () => ({isCollapsed: !selected}),
            siyuan: {languages: {uploading: "uploading", settingsPendingSaveError: "failed"}}},
    });
    return {calls, moduleExports, mount, cover, header, meta, info, resumeButton, host, ready: () => ready(),
        setFlush: (next: typeof flush) => { flush = next; },
        setSelected: (value: boolean) => { selected = value; },
        setUploaded: (value: boolean) => { uploaded = value; },
        setOpenChild: (value: boolean) => { openChild = value; },
        getActive: () => moduleExports.getFlashcardV2InlineEditor(container as unknown as HTMLElement),
        open: (mobile: boolean) => moduleExports.openFlashcardV2InlineEditor({
            app: {} as App, surface: surface as unknown as HTMLElement, blockID: "original", mobile,
            registerEditor: () => { calls.push("register"); return () => calls.push("unregister"); },
            resume: () => calls.push("resume"),
        }),
    };
};

test("single-click editing only accepts one original block or one cloze paragraph", () => {
    const {moduleExports} = createFixture();
    const front = new ElementFixture();
    const sourceBlock = new ElementFixture();
    sourceBlock.dataset = {nodeId: "original", type: "NodeParagraph"};
    front.children.set("original", sourceBlock);
    const ref = {entityType: "block", entityID: "original", role: "content"} as IFlashcardV2SourceReference;
    const target = (source: object, references = [ref], frontReferences = [ref]) =>
        moduleExports.flashcardV2InlineSource({
            source, references, schema: {builtinType: "block-flashcard"},
        } as IFlashcardV2RenderModel, frontReferences, front as unknown as HTMLElement, "original");
    assert.equal(target({sourceType: "block"}), sourceBlock);
    assert.equal(target({sourceType: "cloze"}, [ref, ref]), sourceBlock);
    const whole = {...ref, role: "occlusion:whole"};
    assert.equal(target({sourceType: "cloze"}, [whole], [whole]), sourceBlock);
    assert.equal(target({sourceType: "ordered"}), sourceBlock);
    assert.equal(target({sourceType: "ordered"}, [whole], [whole]), sourceBlock);
    assert.equal(target({sourceType: "ordered"}, [ref, {...ref, entityID: "different"}]), undefined);
    assert.equal(target({sourceType: "block"}, [ref, {...ref, entityID: "other"}]), undefined);
    assert.equal(target({sourceType: "block", pluginNamespace: "plugin"}), undefined);
    for (const sourceType of ["image-occlusion", "typed-answer", "qa"]) {
        assert.equal(target({sourceType}), undefined);
    }
    sourceBlock.dataset.type = "NodeHeading";
    assert.equal(target({sourceType: "cloze"}), undefined);
    sourceBlock.dataset.nodeId = "different";
    assert.equal(target({sourceType: "block"}), undefined);
    const titleReference = new ElementFixture();
    titleReference.dataset.flashcardReference = "original";
    titleReference.children.set(":scope > [data-document-title]", new ElementFixture());
    front.children.set("document-title-reference", titleReference);
    assert.equal(target({sourceType: "block"}), titleReference);
    assert.equal(target({sourceType: "cloze"}), undefined);
});

test("inline editing remains unavailable while a later ordered answer is concealed", () => {
    const session = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = session.indexOf("const enableInlineSource =");
    const end = session.indexOf("const fullscreen =", start);
    const enableSource = transpileModule(session.slice(start, end) + "\nenableInlineSource();", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const obstruction of ["self", "descendant", "readonly", "none"]) {
        const inlineSource = {
            dataset: {}, tabIndex: -1, matches: () => obstruction === "self",
            querySelector: (): object | null => obstruction === "descendant" ? {} : null,
        };
        runInNewContext(enableSource, {inlineSource, window: {siyuan: {config: {readonly: obstruction === "readonly"}}}});
        assert.equal(inlineSource.tabIndex, obstruction === "none" ? 0 : -1);
        assert.equal("flashcardInlineSource" in inlineSource.dataset, obstruction === "none");
    }
});

test("inline edit leaves links, media, form controls and text selections to their existing handlers", () => {
    const f = createFixture();
    const sourceBlock = new ElementFixture();
    const target = new ElementFixture();
    sourceBlock.children.set("text", target);
    const click = (attributes = {}) => f.moduleExports.isFlashcardV2InlineEditClick(
        {target, button: 0, ...attributes} as unknown as MouseEvent, sourceBlock as unknown as HTMLElement);
    assert.equal(click(), true);
    target.blocked = true;
    assert.equal(click(), false);
    target.blocked = false;
    f.setSelected(true);
    assert.equal(click(), false);
    assert.equal(click({type: "dblclick"}), true);
    target.blocked = true;
    assert.equal(click({type: "dblclick"}), false);
    target.blocked = false;
    f.setSelected(false);
    assert.equal(click({ctrlKey: true}), false);
    assert.equal(click({button: 1}), false);
    assert.equal(click({target: new ElementFixture()}), false);
});

test("revealed question and answer wrappers resolve to their own source and exclude nested or missing references", () => {
    const {moduleExports} = createFixture();
    const model = {source: {sourceType: "multi-line"}, references: ["q", "a"].map(entityID => ({entityID, entityType: "block"}))} as IFlashcardV2RenderModel;
    const wrapper = (id: string, nested = false, loaded = true) => ({
        dataset: {flashcardReference: id}, parentElement: {closest: () => nested}, querySelector: () => loaded,
    });
    const nodes = [wrapper("q"), wrapper("a"), wrapper("q", true), wrapper("unknown"), wrapper("a", false, false)];
    const face = {querySelectorAll: () => nodes} as unknown as HTMLElement;
    const targets = moduleExports.revealedFlashcardSources(model, face);
    assert.deepEqual(Array.from(targets.values()), ["q", "a"]);
    model.source.sourceType = "anki";
    assert.equal(moduleExports.revealedFlashcardSources(model, face).size, 0);
    const session = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    assert.match(session, /if \(!rendered\.requiresReveal\) \{ enableRevealedSources\(\); \}/);
    assert.match(session, /if \(complete\) \{[^]*?enableRevealedSources\(\);[^]*?setActionsVisible\(dialog, complete\)/);
});

test("desktop and mobile keep the edit open until saving succeeds and only resume once", async () => {
    for (const mobile of [false, true]) {
        const f = createFixture();
        f.open(mobile);
        const active = f.getActive();
        assert.ok(active);
        assert.equal(f.cover.classes.has("fn__none"), false);
        assert.equal(f.cover.inert, true);
        assert.equal(f.host.attrs.get("--card-inline-padding-top"), "27px");
        assert.equal(f.host.attrs.get("aria-busy"), "true");
        f.ready();
        assert.equal(f.host.attrs.get("aria-busy"), "false");
        assert.equal(f.cover.classes.has("fn__none"), true);
        assert.equal(f.header.inert, true);
        assert.equal(f.meta.inert, true);
        assert.equal(f.info.inert, true);
        f.setOpenChild(true);
        assert.equal(await active.close(true), false);
        f.setOpenChild(false);
        f.setUploaded(true);
        assert.equal(await active.close(true), false);
        assert.ok(f.calls.includes("uploading"));
        f.setUploaded(false);
        f.setFlush(() => Promise.reject(new Error("save failed")));
        assert.equal(await active.close(true), false);
        assert.equal(f.getActive(), active);
        assert.equal(f.mount.inert, false);
        assert.equal(f.resumeButton.disabled, false);
        assert.ok(f.calls.includes("failed"));
        let acknowledge: () => void;
        f.setFlush(() => new Promise<void>(resolve => { acknowledge = resolve; }));
        const pending = active.close(true);
        assert.equal(active.close(true), pending);
        assert.equal(f.mount.inert, true);
        assert.equal(f.resumeButton.disabled, true);
        assert.ok(!f.calls.includes("destroy"));
        acknowledge();
        assert.equal(await pending, true);
        assert.equal(f.getActive(), undefined);
        assert.equal(f.cover.classes.has("fn__none"), false);
        assert.equal(f.header.inert, false);
        assert.equal(f.meta.inert, false);
        assert.equal(f.info.inert, false);
        assert.equal(f.calls.filter(call => call === "resume").length, 1);
        assert.deepEqual(f.calls.slice(-3), ["unregister", "destroy", "resume"]);
    }
});

test("an editor closed while loading cannot hide the restored card", async () => {
    const f = createFixture();
    f.open(false);
    f.setFlush(() => Promise.resolve());
    await f.getActive().close(true);
    f.ready();
    assert.equal(f.cover.inert, false);
    assert.equal(f.cover.classes.has("fn__none"), false);
});
