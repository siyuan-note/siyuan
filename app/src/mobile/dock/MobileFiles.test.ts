import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {MobileOpenedFileSelection} from "./mobileOpenedFileSelection";
import type {DocTreeController} from "../../layout/dock/docTree/DocTreeController";
import type {IMenuSession} from "../../menus/menuToggle";
import {DocTreeModel} from "../../layout/dock/docTree/DocTreeModel";

test("mobile notebook clicks load the directory before creating and can fold nonempty notebooks", async () => {
    for (const scenario of [
        {total: 2, revision: "one", readonly: false, canceled: false, expected: 0},
        {total: 0, revision: "one", readonly: false, canceled: false, expected: 1},
        {total: 0, revision: undefined, readonly: false, canceled: false, expected: 0},
        {total: 0, revision: "one", readonly: true, canceled: false, expected: 0},
        {total: 0, revision: "one", readonly: false, canceled: true, expected: 0},
    ]) {
        let created = 0;
        let expanded = false;
        let interaction = 0;
        let release: () => void;
        const ready = new Promise<void>(resolve => { release = resolve; });
        const adapter = loadMethods(["getLeaf"], {window: {siyuan: {config: {readonly: scenario.readonly}}},
            newFileInTree: () => { created++; }}) as {
            docTree: Partial<DocTreeController>;
            getLeaf: (row: Element, notebook: string) => Promise<void>;
        };
        const model = new DocTreeModel();
        model.setRoots([{id: "box", notebookId: "box", kind: "notebook", path: "/", name: "Box", subFileCount: 0}]);
        const directory = model.directory(model.roots[0]);
        directory.total = scenario.total;
        directory.revision = scenario.revision;
        adapter.docTree = {
            get interactionVersion() { return interaction; },
            getItemFromElement: () => model.roots[0],
            toggle: async () => { interaction++; await ready; expanded = !expanded; },
            isExpanded: () => expanded,
            model,
        };
        const opening = adapter.getLeaf({} as Element, "box");
        assert.equal(created, 0, "missing summary counts must not create documents before loading");
        if (scenario.canceled) { interaction++; }
        release();
        await opening;
        assert.equal(created, scenario.expected, JSON.stringify(scenario));
        if (scenario.total > 0) {
            await adapter.getLeaf({} as Element, "box");
            assert.equal(expanded, false);
            assert.equal(created, 0);
        }
    }
});

const loadMethods = (names: string[], globals: Record<string, unknown>) => {
    const source = createSourceFile("MobileFiles.ts", readFileSync("src/mobile/dock/MobileFiles.ts", "utf8"));
    const methods = source.statements.find(isClassDeclaration).members.filter(member =>
        names.includes(getNameOfDeclaration(member)?.getText(source))).map(member => member.getText(source));
    const exports: {Adapter?: new () => object} = {};
    runInNewContext(transpileModule(`class Adapter {${methods.join("\n")}} exports.Adapter = Adapter;`, {
        compilerOptions: {target: ScriptTarget.ES2022},
    }).outputText, {...globals, exports});
    return new exports.Adapter();
};

test("mobile document drops use source notifications without an extra full-tree refresh", async () => {
    const text = readFileSync("src/mobile/dock/MobileFiles.ts", "utf8");
    const start = text.indexOf('filesElement.addEventListener("touchend", async (event: TouchEvent) => {');
    const body = start + text.slice(start).indexOf("{") + 1;
    const end = text.indexOf("\n        });", body);
    assert.ok(start >= 0 && end > body);
    for (const inside of [true, false]) {
        const calls: string[] = [];
        const row = {classList: {contains: (name: string) => name === (inside ? "dragover" : "dragover__bottom")}};
        const panel = {
            touchDragState: {isDragging: true, selectedElement: {style: {opacity: "0.5"}}, pointerX: 1, pointerY: 1},
            element: {querySelector: () => row},
            pinnedDocs: {element: {contains: () => false}},
            docTree: {
                release() {},
                getItemFromElement: () => ({id: "target", kind: "document", notebookId: "box", path: "/target.sy"}),
                reload: async () => { assert.fail("The move or sort notification already refreshes the affected directories"); },
            },
            getTouchDragSource: () => ({id: "source", kind: "document", notebookId: "box", path: "/source.sy"}),
            clearDragIndicators() {},
        };
        const compiled = transpileModule(`(async function(event) {${text.slice(body, end)}}).call(panel, {changedTouches: []});`, {
            compilerOptions: {target: ScriptTarget.ES2022},
        }).outputText;
        await runInNewContext(compiled, {panel, document: {elementFromPoint: () => row},
            stopScrollAnimation() {}, isMoveTargetAllowed: () => true,
            fetchSyncPost: async () => { calls.push("move"); },
            reorderSortedFileTree: async () => { calls.push("reorder"); },
        });
        assert.deepEqual(calls, [inside ? "move" : "reorder"]);
    }
});

test("mobile row selection precedes expansion so it cannot cancel empty-notebook creation", () => {
    const calls: string[] = [];
    const adapter = loadMethods(["toggleTreeItem"], {
        window: {siyuan: {menus: {menu: {remove() {}}}}},
    }) as {docTree: Partial<DocTreeController>; setCurrent: () => void; getLeaf: () => void;
        toggleTreeItem: (row: HTMLElement) => void};
    adapter.docTree = {getItemFromElement: () => ({notebookId: "box"}) as ReturnType<DocTreeController["getItemFromElement"]>};
    adapter.setCurrent = () => calls.push("select");
    adapter.getLeaf = () => calls.push("expand");
    adapter.toggleTreeItem({} as HTMLElement);
    assert.deepEqual(calls, ["select", "expand"]);
});

test("mobile opened-file tracking keeps an offscreen selection without querying a row", async () => {
    const adapter = loadMethods(["selectOpenedFile"], {}) as {
        docTree: {getSelectedItems: () => {notebookId: string, path: string}[]};
        openedFileSelection: MobileOpenedFileSelection;
        element: {querySelector: () => never};
        selectItem: () => never;
        selectOpenedFile: (notebook: string, path: string) => Promise<void>;
    };
    adapter.docTree = {getSelectedItems: () => [{notebookId: "box", path: "/far.sy"}]};
    adapter.openedFileSelection = new MobileOpenedFileSelection();
    adapter.element = {querySelector: () => { throw new Error("The selected row is not mounted"); }};
    adapter.selectItem = () => { throw new Error("The logical selection is already current"); };
    await adapter.selectOpenedFile("box", "/far.sy");
});

test("mobile drag targets follow recycled rows while the pointer stays at the edge", () => {
    const row = (key: string) => {
        const classes = new Set<string>();
        return {key, classes, closest() { return this; },
            classList: {add: (value: string) => classes.add(value), remove: () => classes.clear()},
            getBoundingClientRect: () => ({top: 0, bottom: 40, height: 40})};
    };
    const source = row("source");
    const first = row("first");
    const second = row("second");
    let hit = first;
    const adapter = loadMethods(["updateTouchDrop", "clearDragIndicators"], {document: {elementFromPoint: () => hit}}) as {
        element: {querySelectorAll: () => ReturnType<typeof row>[]};
        touchDragState: {selectedElement: ReturnType<typeof row>, pointerX: number, pointerY: number, overPinned?: boolean};
        docTree: {getItemFromElement: (element: ReturnType<typeof row>) => {kind: string, occurrenceKey: string}};
        pinnedDocs: {element: {contains: () => boolean}, clearDrop: () => void, previewDrop: () => void};
        getTouchDragSource: () => {kind: string, occurrenceKey: string};
        clearDragIndicators: () => void;
        updateTouchDrop: (state: object) => void;
    };
    adapter.docTree = {getItemFromElement: element => element && ({kind: "document", occurrenceKey: element.key})};
    adapter.getTouchDragSource = () => ({kind: "document", occurrenceKey: source.key});
    let pinned = false;
    let stops = 0;
    adapter.pinnedDocs = {element: {contains: () => pinned}, clearDrop() { stops++; }, previewDrop() {}};
    adapter.element = {querySelectorAll: () => [source, first, second]};
    const state = {selectedElement: source, pointerX: 12, pointerY: 39};
    adapter.touchDragState = state;
    adapter.updateTouchDrop(state);
    assert.ok(first.classes.has("dragover__bottom"));
    hit = second;
    adapter.updateTouchDrop(state);
    assert.equal(first.classes.size, 0);
    assert.ok(second.classes.has("dragover__bottom"));
    hit = source;
    adapter.updateTouchDrop(state);
    assert.equal(source.classes.size + first.classes.size + second.classes.size, 0);
    assert.equal(stops, 0, "Repainting the tree must not stop edge scrolling");
    pinned = true;
    adapter.updateTouchDrop(state);
    assert.ok(adapter.touchDragState.overPinned);
    pinned = false;
    hit = first;
    adapter.updateTouchDrop(state);
    assert.equal(stops, 1, "Leaving pinned documents must release their scroll animation");
    assert.equal(adapter.touchDragState.overPinned, false);
    assert.ok(first.classes.has("dragover__bottom"));
});

test("mobile multi-selection menus mount one anchor and reject a changed selection", async () => {
    for (const valid of [true, false]) {
        const selected = Array.from({length: 10000}, (_, index) => ({
            occurrenceKey: `box/${index}`, id: `${index}`, notebookId: "box", path: `/${index}.sy`, kind: "document",
        }));
        const calls: string[] = [];
        const adapter = loadMethods(["showMultiSelectMenu"], {
            initFileMenu: () => calls.push("menu"),
            window: {siyuan: {menus: {menu: {fullscreen: () => calls.push("show")}}}},
        }) as {docTree: Partial<DocTreeController>, showMultiSelectMenu: (session: IMenuSession) => Promise<void>};
        adapter.docTree = {
            getSelectedItems: () => selected as ReturnType<DocTreeController["getSelectedItems"]>,
            selectionVersion: 1,
            ensureRendered: async key => { assert.equal(key, "box/0"); calls.push("mount"); return {} as HTMLElement; },
            validateSelection: () => valid,
            getSelectionElements: () => { throw new Error("The toolbar must not build a complete DOM snapshot"); },
        };
        await adapter.showMultiSelectMenu({isCurrent: () => true, show: callback => callback()});
        assert.deepEqual(calls, valid ? ["mount", "menu", "show"] : ["mount"]);
    }
});

test("mobile drag sources are frozen and invalidated by selection or document changes", () => {
    const source = {id: "source", notebookId: "box", path: "/source.sy", occurrenceKey: "box/source"};
    let current: typeof source = {...source};
    const adapter = loadMethods(["getTouchDragSource"], {}) as {
        docTree: {selectionVersion: number, getItem: (key: string) => typeof source};
        getTouchDragSource: (state: {source: typeof source, selectionVersion: number}) => typeof source;
    };
    adapter.docTree = {selectionVersion: 4, getItem: () => current};
    const state = {source, selectionVersion: 4};
    assert.equal(adapter.getTouchDragSource(state), source);
    adapter.docTree.selectionVersion++;
    assert.equal(adapter.getTouchDragSource(state), undefined);
    adapter.docTree.selectionVersion = 4;
    current = {...source, path: "/moved/source.sy"};
    assert.equal(adapter.getTouchDragSource(state), undefined);
    current = undefined;
    assert.equal(adapter.getTouchDragSource(state), undefined);
});

test("mobile canceled locates leave a newer viewport and saved state alone", async () => {
    const adapter = loadMethods(["selectItem"], {}) as {
        docTree: Partial<DocTreeController>;
        getOpenPaths: () => void;
        selectItem: (box: string, path: string, data?: IFileTreeList, save?: boolean, select?: boolean) => Promise<HTMLElement>;
    };
    let interaction = 1;
    let complete: () => void;
    const pending = new Promise<void>(resolve => { complete = resolve; });
    adapter.docTree = {
        get interactionVersion() { return interaction; },
        locate: async () => { await pending; return undefined; },
        findItem: () => ({occurrenceKey: "cached"}) as ReturnType<DocTreeController["findItem"]>,
        ensureRendered: async () => { throw new Error("Canceled navigation must not scroll"); },
    };
    adapter.getOpenPaths = () => { throw new Error("Canceled navigation must not save"); };
    const result = adapter.selectItem("box", "/old.sy", undefined, true, false);
    interaction++;
    complete();
    assert.equal(await result, undefined);
});

test("mobile reference count clicks act on the tree document without navigating or expanding it", () => {
    const calls: unknown[] = [];
    const app = {};
    const adapter = loadMethods(["handleReferenceCountClick"], {
        canOpenMobileDocTreeBacklinks: (item: {unavailable?: boolean, file?: {specTooNew?: boolean}}, id: string) =>
            !!id && !item.unavailable && !item.file?.specTooNew,
        openMobileDocumentBacklinks: (...args: unknown[]) => calls.push(args),
    }) as {app: object, parentDocClick: {cancel: () => void},
        handleReferenceCountClick: (event: object, target: object, item?: object) => boolean};
    adapter.app = app;
    adapter.parentDocClick = {cancel: () => { calls.push("cancel"); }};
    const event = {preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop")};
    const row = {getAttribute: () => "tree-doc"};
    const button = {closest: () => row};
    const target = {closest: () => button};
    const item = {id: "tree-doc", notebookId: "tree-box"};
    assert.equal(adapter.handleReferenceCountClick(event, target, item), true);
    assert.deepEqual(calls, ["cancel", "prevent", "stop", [app, "tree-doc", "tree-box"]]);
    for (const stale of [undefined, {...item, id: "other"}, {...item, unavailable: true}, {...item, file: {specTooNew: true}}]) {
        calls.length = 0;
        assert.equal(adapter.handleReferenceCountClick(event, target, stale), true);
        assert.deepEqual(calls, ["cancel", "prevent", "stop"]);
    }
    calls.length = 0;
    assert.equal(adapter.handleReferenceCountClick(event, {closest: (): null => null}, item), false);
    assert.deepEqual(calls, []);
});

test("mobile live reference count updates only mounted document tree rows", () => {
    const calls: unknown[] = [];
    const file = {count: 1};
    const doc = {id: "doc", file};
    const row = {};
    const pinned = {};
    const adapter = loadMethods(["updateReferenceCount"], {
        CSS: {escape: (id: string) => id},
        canOpenMobileDocTreeBacklinks: () => true,
        updateMobileDocTreeReferenceCount: (...args: unknown[]) => calls.push(args),
    }) as {element: {querySelectorAll: (selector: string) => object[]}, docTree: {getItemFromElement: (el: object) => object},
        updateReferenceCount: (id: string, count: number) => void};
    adapter.element = {querySelectorAll: selector => {
        assert.equal(selector, 'li[data-node-id="doc"]');
        return [row, pinned];
    }};
    adapter.docTree = {getItemFromElement: el => el === row ? doc : undefined};
    adapter.updateReferenceCount("doc", 5);
    assert.equal(file.count, 5);
    assert.deepEqual(calls, [[row, 5, true]]);
});
